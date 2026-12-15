<?php
// "Users of <system>" inside each system (hassan 2026-12-15: "show user management in each module so that admin can
// do it from their system"). An admin of that system (or a full ERP admin) sets who can open it and at what level,
// and can add a person with access to that system only. Everything else about a person (other systems, full admin,
// HSEC companies / menu areas / approval role, switching an account off) stays on the full Users and access page.

const ERP_MOD_USERS = ['hsec' => '/erp/m/hsec/app', 'receivables' => '/erp/m/receivables/dashboard', 'land' => '/erp/m/land'];

// Levels this admin may give in a system: a system admin gives view / edit; only a full ERP admin makes system admins.
function erp_mod_levels(array $me, string $key): array
{
    $module = erp_modules()[$key];
    $levels = ['' => $module['none'] ?? 'No access', 'view' => erp_level_label($key, 'view'), 'edit' => erp_level_label($key, 'edit')];
    if ($me['is_admin']) {
        $levels['admin'] = erp_level_label($key, 'admin');
    }
    return $levels;
}

// Every active person with their level in this system and whether this admin may change it: not a full admin, not
// themselves, and (for a system admin) not another system admin.
function erp_mod_people(array $me, string $key): array
{
    $db = erp_db();
    $cur = [];
    foreach ($db->query('SELECT user_id, level FROM access WHERE module = ' . $db->quote($key)) as $r) {
        $cur[(int) $r['user_id']] = $r['level'];
    }
    $out = [];
    foreach ($db->query('SELECT id, name, email, is_admin, last_login FROM users WHERE active = 1 ORDER BY name COLLATE NOCASE') as $u) {
        $id = (int) $u['id'];
        $lvl = $u['is_admin'] ? 'full' : ($cur[$id] ?? '');
        $out[] = ['id' => $id, 'name' => (string) $u['name'], 'email' => (string) $u['email'], 'level' => $lvl, 'last_login' => $u['last_login'],
            'me' => $id === (int) $me['id'], 'editable' => !$u['is_admin'] && $id !== (int) $me['id'] && ($me['is_admin'] || $lvl !== 'admin')];
    }
    return $out;
}

// Sets one person's level in this system. Returns false when nothing changed.
function erp_mod_set(array $me, string $key, int $id, string $new): bool
{
    $levels = erp_mod_levels($me, $key);
    if (!isset($levels[$new])) {
        throw new RuntimeException('That access level is not allowed.');
    }
    foreach (erp_mod_people($me, $key) as $p) {
        if ($p['id'] !== $id) {
            continue;
        }
        if (!$p['editable']) {
            throw new RuntimeException('Only a full ERP admin can change this person.');
        }
        if ($p['level'] === $new) {
            return false;
        }
        $db = erp_db();
        $db->prepare('DELETE FROM access WHERE user_id = ? AND module = ?')->execute([$id, $key]);
        if ($new !== '') {
            $db->prepare('INSERT INTO access (user_id, module, level) VALUES (?, ?, ?)')->execute([$id, $key, $new]);
        }
        erp_user_event($id, erp_modules()[$key]['name'] . ' access: ' . $levels[$new], $me['name']);
        return true;
    }
    throw new RuntimeException('That person was not found, or their account is switched off.');
}

// Adds a person who can open only this system; returns the invite (link, sent) to pass on.
function erp_mod_add(array $me, string $key, string $name, string $email, string $level): array
{
    $levels = erp_mod_levels($me, $key);
    $errors = erp_validate_user(trim($name), trim($email), '', false, null);
    if ($level === '' || !isset($levels[$level])) {
        $errors[] = 'Pick what they can do.';
    }
    if ($errors) {
        throw new RuntimeException(implode(' ', $errors));
    }
    $db = erp_db();
    $db->beginTransaction();
    $db->prepare('INSERT INTO users (name, email, password_hash, is_admin, active, created_at, must_change, home, hsec_ents) VALUES (?, ?, ?, 0, 1, ?, 0, ?, ?)')
        ->execute([trim($name), trim($email), password_hash(bin2hex(random_bytes(32)), PASSWORD_DEFAULT), erp_now(), $key, '']);
    $id = (int) $db->lastInsertId();
    $db->prepare('INSERT INTO access (user_id, module, level) VALUES (?, ?, ?)')->execute([$id, $key, $level]);
    erp_user_event($id, 'Account created (' . erp_modules()[$key]['name'] . ': ' . $levels[$level] . ')', $me['name']);
    $db->commit();
    return erp_send_password_link(['id' => $id, 'name' => trim($name), 'email' => trim($email)], 'invite') + ['id' => $id];
}

function erp_mod_users(string $key, bool $post): void
{
    $me = erp_require_user();
    $module = erp_modules()[$key] + ['key' => $key];
    if (!isset(ERP_MOD_USERS[$key]) || !erp_can($me, $key, 'admin')) {
        erp_forbidden($module);
    }
    $db = erp_db();
    $full = (bool) $me['is_admin'];
    // Levels this admin may give: a system admin gives view / edit; only a full ERP admin makes system admins.
    $levels = ['' => $module['none'] ?? 'No access', 'view' => erp_level_label($key, 'view'), 'edit' => erp_level_label($key, 'edit')];
    if ($full) {
        $levels['admin'] = erp_level_label($key, 'admin');
    }
    $errors = [];
    $share = null;
    $users = $db->query('SELECT id, name, email, is_admin, active, last_login FROM users WHERE active = 1 ORDER BY name COLLATE NOCASE')->fetchAll();
    $cur = [];
    foreach ($db->query('SELECT user_id, level FROM access WHERE module = ' . $db->quote($key)) as $r) {
        $cur[(int) $r['user_id']] = $r['level'];
    }
    // A row this admin may change: not a full admin, not themselves, and (for a system admin) not another system admin.
    $editable = fn(array $u): bool => !$u['is_admin'] && (int) $u['id'] !== (int) $me['id'] && ($full || ($cur[(int) $u['id']] ?? '') !== 'admin');

    if ($post && ($_POST['action'] ?? '') === 'levels') {
        $set = (array) ($_POST['lvl'] ?? []);
        $changed = 0;
        $db->beginTransaction();
        foreach ($users as $u) {
            $id = (int) $u['id'];
            if (!$editable($u) || !array_key_exists((string) $id, $set)) {
                continue;
            }
            $new = (string) $set[(string) $id];
            if (!isset($levels[$new]) || $new === ($cur[$id] ?? '')) {
                continue;
            }
            $db->prepare('DELETE FROM access WHERE user_id = ? AND module = ?')->execute([$id, $key]);
            if ($new !== '') {
                $db->prepare('INSERT INTO access (user_id, module, level) VALUES (?, ?, ?)')->execute([$id, $key, $new]);
            }
            erp_user_event($id, $module['name'] . ' access: ' . $levels[$new], $me['name']);
            $changed++;
        }
        $db->commit();
        erp_flash($changed ? 'Saved ' . $changed . ' change' . ($changed === 1 ? '' : 's') . '.' : 'Nothing was changed.');
        erp_redirect('/erp/m/' . $key . '/users');
    }
    if ($post && ($_POST['action'] ?? '') === 'add') {
        $name = trim((string) ($_POST['name'] ?? ''));
        $email = trim((string) ($_POST['email'] ?? ''));
        $level = (string) ($_POST['level'] ?? 'view');
        $errors = erp_validate_user($name, $email, '', false, null);
        if (!isset($levels[$level]) || $level === '') {
            $errors[] = 'Pick what they can do.';
        }
        if (!$errors) {
            $db->beginTransaction();
            $db->prepare('INSERT INTO users (name, email, password_hash, is_admin, active, created_at, must_change, home, hsec_ents) VALUES (?, ?, ?, 0, 1, ?, 0, ?, ?)')
                ->execute([$name, $email, password_hash(bin2hex(random_bytes(32)), PASSWORD_DEFAULT), erp_now(), $key, '']);
            $id = (int) $db->lastInsertId();
            $db->prepare('INSERT INTO access (user_id, module, level) VALUES (?, ?, ?)')->execute([$id, $key, $level]);
            erp_user_event($id, 'Account created (' . $module['name'] . ': ' . $levels[$level] . ')', $me['name']);
            $db->commit();
            $res = erp_send_password_link(['id' => $id, 'name' => $name, 'email' => $email], 'invite');
            $_SESSION['mod_share'] = $res + ['name' => $name, 'email' => $email, 'invite' => true];
            erp_flash('Added ' . $name . '.');
            erp_redirect('/erp/m/' . $key . '/users');
        }
    }
    $share = $_SESSION['mod_share'] ?? null;
    unset($_SESSION['mod_share']);
    erp_render('mod-users', ['me' => $me, 'module' => $module, 'key' => $key, 'users' => $users, 'cur' => $cur, 'levels' => $levels,
        'editable' => $editable, 'errors' => $errors, 'share' => $share, 'back' => ERP_MOD_USERS[$key]]);
}
