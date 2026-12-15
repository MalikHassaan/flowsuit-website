<?php
// Land Advances (TAJ Residencia land purchases from dealers: deals, land parcels, payments, transfers) inside FlowSuit
// ERP, the way HSEC and TAJ are (hassan 2026-12-15: "make it like hsec and taj is built"). It came as a stand-alone
// PHP + MySQL app (LAND-ADVANCES-GODADDY-FINAL.zip); here its screens (app/erp/land/app.js + land.css) run on the ERP
// sign-in and per-user access, and its records live in erp.sqlite (tables land_*), so they are in the ERP backups and
// the test ERP. Access: View only = viewer, View and edit = editor, Admin of Land or ERP admin = admin (deletes,
// company name, activity log, loading data).
// The records are never in the repository: an admin loads them once from the app's schema.sql at /erp/m/land?manage=1.

const LAND_TABLES = [
    'parties'   => ['name', 'phone', 'notes'],
    'deals'     => ['party_id', 'deal_no', 'name', 'status', 'notes'],
    'parcels'   => ['deal_id', 'moza', 'khasra', 'kanal', 'marla', 'sarsai', 'transferred', 'rate', 'sort'],
    'payments'  => ['deal_id', 'kind', 'amount', 'particulars', 'cheque_no', 'cheque_date', 'clearing_date', 'status', 'sort'],
    'transfers' => ['deal_id', 'moza', 'khasra', 'kanal', 'marla', 'sarsai', 'rate', 'seller', 'land_value', 'registry_no', 'intiqal_no', 'reg_date', 'reg_deal_no', 'sort'],
];
const LAND_NUMERIC = ['party_id', 'deal_id', 'kanal', 'marla', 'sarsai', 'transferred', 'rate', 'amount', 'land_value', 'sort'];

function land_db(): PDO
{
    static $done = false;
    $db = erp_db();
    if ($done) {
        return $db;
    }
    $db->exec('CREATE TABLE IF NOT EXISTS land_settings (k TEXT PRIMARY KEY, v TEXT)');
    $db->exec('CREATE TABLE IF NOT EXISTS land_parties (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, phone TEXT, notes TEXT)');
    $db->exec("CREATE TABLE IF NOT EXISTS land_deals (id INTEGER PRIMARY KEY AUTOINCREMENT, party_id INTEGER NOT NULL, deal_no TEXT, name TEXT, status TEXT DEFAULT 'Under Bayana', notes TEXT)");
    $db->exec('CREATE TABLE IF NOT EXISTS land_parcels (id INTEGER PRIMARY KEY AUTOINCREMENT, deal_id INTEGER NOT NULL, moza TEXT, khasra TEXT, kanal NUMERIC, marla NUMERIC, sarsai NUMERIC, transferred NUMERIC, rate NUMERIC, sort INTEGER DEFAULT 0)');
    $db->exec("CREATE TABLE IF NOT EXISTS land_payments (id INTEGER PRIMARY KEY AUTOINCREMENT, deal_id INTEGER NOT NULL, kind TEXT DEFAULT 'Payment', amount NUMERIC, particulars TEXT, cheque_no TEXT, cheque_date TEXT, clearing_date TEXT, status TEXT, sort INTEGER DEFAULT 0)");
    $db->exec('CREATE TABLE IF NOT EXISTS land_transfers (id INTEGER PRIMARY KEY AUTOINCREMENT, deal_id INTEGER NOT NULL, moza TEXT, khasra TEXT, kanal NUMERIC, marla NUMERIC, sarsai NUMERIC, rate NUMERIC, seller TEXT, land_value NUMERIC, registry_no TEXT, intiqal_no TEXT, reg_date TEXT, reg_deal_no TEXT, sort INTEGER DEFAULT 0)');
    $db->exec('CREATE TABLE IF NOT EXISTS land_log (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT, username TEXT, action TEXT, tbl TEXT, row_id INTEGER, summary TEXT)');
    $done = true;
    return $db;
}

// The app's own role, from the person's ERP access.
function land_role(array $me): string
{
    return erp_can($me, 'land', 'admin') ? 'admin' : (erp_can($me, 'land', 'edit') ? 'editor' : 'viewer');
}

function land_log(array $me, string $action, string $tbl, int $id, string $summary): void
{
    land_db()->prepare('INSERT INTO land_log (at, username, action, tbl, row_id, summary) VALUES (?, ?, ?, ?, ?, ?)')
        ->execute([date('Y-m-d H:i:s'), (string) $me['name'], $action, $tbl, $id, mb_substr($summary, 0, 2000)]);
}

function land_counts(): array
{
    $db = land_db();
    $n = [];
    foreach (array_keys(LAND_TABLES) as $t) {
        $n[$t] = (int) $db->query("SELECT COUNT(*) FROM land_$t")->fetchColumn();
    }
    return $n;
}

// /erp/m/land: the app full screen; ?manage=1 (admin): load the records from the app's schema.sql.
function land_module(bool $post): void
{
    $me = erp_require_user();
    $module = erp_modules()['land'] + ['key' => 'land'];
    if (!erp_can($me, 'land')) {
        erp_forbidden($module);
    }
    $counts = land_counts();
    $empty = array_sum($counts) === 0;
    if ($post || isset($_GET['manage']) || ($empty && erp_can($me, 'land', 'admin'))) {
        if (!erp_can($me, 'land', 'admin')) {
            erp_forbidden($module);
        }
        $errors = [];
        if ($post && ($_POST['action'] ?? '') === 'import') {
            try {
                $f = $_FILES['sql'] ?? null;
                if (!$f || $f['error'] !== UPLOAD_ERR_OK) {
                    throw new RuntimeException('Choose the schema.sql file (or the LAND-ADVANCES zip it came in).');
                }
                if (!$empty && trim((string) ($_POST['confirm'] ?? '')) !== 'REPLACE') {
                    throw new RuntimeException('Land Advances already has records. Type REPLACE in the box to replace them all with the file.');
                }
                $n = land_import(land_sql_text($f['tmp_name'], (string) $f['name']), $me);
                erp_flash('Loaded ' . $n['parties'] . ' dealers, ' . $n['deals'] . ' deals, ' . $n['parcels'] . ' land lines, ' . $n['payments'] . ' payments and ' . $n['transfers'] . ' transfers.');
                erp_redirect('/erp/m/land?manage=1');
            } catch (RuntimeException $ex) {
                $errors[] = $ex->getMessage();
            }
        }
        erp_render('land-host', ['me' => $me, 'counts' => $counts, 'empty' => $empty, 'errors' => $errors]);
        return;
    }
    if ($empty) {
        erp_render('land-host', ['me' => $me, 'counts' => $counts, 'empty' => true, 'errors' => []]);
        return;
    }
    $flags = JSON_HEX_TAG | JSON_HEX_AMP | JSON_HEX_APOS | JSON_HEX_QUOT | JSON_UNESCAPED_SLASHES;
    // Sent gzip-compressed with its length, like HSEC and TAJ: the host drops large plain PHP responses (a white page).
    erp_send_page(erp_slot_html('<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
        . '<meta name="robots" content="noindex,nofollow"><title>Land Advances · FlowSuit ERP</title>'
        . '<style>' . file_get_contents(__DIR__ . '/land/land.css') . '</style></head><body><div id="app"></div>'
        . '<script>window.APP_MODE="php";window.LAND_API="/erp/m/land/api";window.LAND_CSRF=' . json_encode($_SESSION['csrf'], $flags) . ';</script>'
        . '<script>' . file_get_contents(__DIR__ . '/land/app.js') . '</script>'
        . chat_inject($me, 'taj')
        . '</body></html>'));
}

// The text of schema.sql, from the .sql itself or from the zip it came in (also the zip inside that zip).
function land_sql_text(string $tmp, string $name): string
{
    $head = (string) file_get_contents($tmp, false, null, 0, 4);
    if ($head !== "PK\x03\x04") {
        return (string) file_get_contents($tmp);
    }
    $z = new ZipArchive();
    if ($z->open($tmp) !== true) {
        throw new RuntimeException('The zip file could not be opened.');
    }
    for ($i = 0; $i < $z->numFiles; $i++) {
        $n = (string) $z->getNameIndex($i);
        if (preg_match('#(^|/)schema\.sql$#i', $n)) {
            $s = (string) $z->getFromIndex($i);
            $z->close();
            return $s;
        }
    }
    $z->close();
    throw new RuntimeException('No schema.sql was found in the zip.');
}

// The rows of every "INSERT INTO table (cols) VALUES (...),(...);" in a MySQL dump, as table => list of col => value.
function land_sql_rows(string $sql): array
{
    $out = [];
    $len = strlen($sql);
    if (!preg_match_all('#INSERT\s+INTO\s+`?(\w+)`?\s*\(([^)]*)\)\s*VALUES\s*#i', $sql, $mm, PREG_OFFSET_CAPTURE | PREG_SET_ORDER)) {
        return $out;
    }
    foreach ($mm as $m) {
        $t = strtolower($m[1][0]);
        $cols = array_map(fn($c) => trim($c, " `\t\r\n"), explode(',', $m[2][0]));
        $i = $m[0][1] + strlen($m[0][0]);
        while ($i < $len) {
            while ($i < $len && ctype_space($sql[$i])) {
                $i++;
            }
            if ($i >= $len || $sql[$i] !== '(') {
                break;
            }
            $i++;
            $vals = [];
            while ($i < $len) {
                while ($i < $len && ctype_space($sql[$i])) {
                    $i++;
                }
                if ($sql[$i] === "'") {
                    $v = '';
                    $i++;
                    while ($i < $len) {
                        $c = $sql[$i];
                        if ($c === '\\' && $i + 1 < $len) {
                            $e = $sql[$i + 1];
                            $v .= ['n' => "\n", 'r' => "\r", 't' => "\t", '0' => "\0", 'Z' => "\x1a"][$e] ?? $e;
                            $i += 2;
                        } elseif ($c === "'" && ($sql[$i + 1] ?? '') === "'") {
                            $v .= "'";
                            $i += 2;
                        } elseif ($c === "'") {
                            $i++;
                            break;
                        } else {
                            $v .= $c;
                            $i++;
                        }
                    }
                    $vals[] = $v;
                } else {
                    $j = $i;
                    while ($i < $len && $sql[$i] !== ',' && $sql[$i] !== ')') {
                        $i++;
                    }
                    $raw = trim(substr($sql, $j, $i - $j));
                    $vals[] = strcasecmp($raw, 'NULL') === 0 ? null : $raw;
                }
                while ($i < $len && ctype_space($sql[$i])) {
                    $i++;
                }
                if (($sql[$i] ?? '') === ',') {
                    $i++;
                    continue;
                }
                if (($sql[$i] ?? '') === ')') {
                    $i++;
                    break;
                }
                throw new RuntimeException('The file could not be read near row ' . (count($out[$t] ?? []) + 1) . ' of ' . $t . '.');
            }
            if (count($vals) !== count($cols)) {
                throw new RuntimeException('A row of ' . $t . ' has ' . count($vals) . ' values for ' . count($cols) . ' columns.');
            }
            $out[$t][] = array_combine($cols, $vals);
            while ($i < $len && ctype_space($sql[$i])) {
                $i++;
            }
            if (($sql[$i] ?? '') === ',') {
                $i++;
                continue;
            }
            break;   // ';' ends the statement
        }
    }
    return $out;
}

// Replaces every Land Advances record with the file's (one transaction: all or nothing).
function land_import(string $sql, array $me): array
{
    $rows = land_sql_rows($sql);
    if (empty($rows['parties'])) {
        throw new RuntimeException('No dealers (INSERT INTO parties) were found in the file. Upload the schema.sql that came with Land Advances.');
    }
    $db = land_db();
    $db->beginTransaction();
    try {
        $n = [];
        foreach (LAND_TABLES as $t => $cols) {
            $db->exec("DELETE FROM land_$t");
            $all = array_merge(['id'], $cols);
            $st = $db->prepare("INSERT INTO land_$t (" . implode(',', $all) . ') VALUES (' . implode(',', array_fill(0, count($all), '?')) . ')');
            $n[$t] = 0;
            foreach ($rows[$t] ?? [] as $r) {
                $st->execute(array_map(function (string $c) use ($r) {
                    $v = $r[$c] ?? null;
                    return $v !== null && ($c === 'id' || in_array($c, LAND_NUMERIC, true)) ? ($v === '' ? null : $v + 0) : $v;
                }, $all));
                $n[$t]++;
            }
        }
        foreach ($rows['settings'] ?? [] as $r) {
            if (($r['k'] ?? '') === 'company') {
                $db->prepare('INSERT INTO land_settings (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v')->execute(['company', (string) $r['v']]);
            }
        }
        land_log($me, 'import', 'all', 0, json_encode($n));
        $db->commit();
    } catch (Throwable $ex) {
        $db->rollBack();
        throw $ex instanceof RuntimeException ? $ex : new RuntimeException('The file could not be loaded: ' . $ex->getMessage());
    }
    return $n;
}

// gzip + Content-Length (taj_json), like every other large ERP answer: the host drops big plain responses.
function land_out($x, int $code = 200): void
{
    taj_json($x, $code);
}

// /erp/m/land/api: the stand-alone app's api.php, on the ERP session.
function land_api(bool $post): void
{
    $me = erp_user();
    if (!$me) {
        land_out(['login' => true], 401);
    }
    if (!erp_can($me, 'land')) {
        land_out(['error' => 'You do not have access to Land Advances. Ask the admin.'], 403);
    }
    $role = land_role($me);
    $need = function (string $what) use ($role): void {
        $ok = $what === 'edit' ? in_array($role, ['admin', 'editor'], true) : $role === 'admin';
        if (!$ok) {
            land_out(['error' => $what === 'edit' ? 'Your access is view only. Ask the admin.' : 'Only an ERP admin can do this.'], 403);
        }
    };
    $in = json_decode((string) file_get_contents('php://input'), true) ?: [];
    $action = $_GET['action'] ?? ($in['action'] ?? '');
    if ($action !== 'all' && !$post) {
        land_out(['error' => 'Unknown action'], 400);
    }
    $db = land_db();
    $text = fn(array $r): string => json_encode(array_intersect_key($r, array_flip(['name', 'deal_no', 'moza', 'kanal', 'marla', 'sarsai', 'rate', 'amount', 'cheque_no', 'status', 'clearing_date', 'land_value', 'registry_no'])), JSON_UNESCAPED_UNICODE);
    try {
        if ($action === 'all') {
            $data = ['settings' => []];
            foreach ($db->query('SELECT k, v FROM land_settings') as $r) {
                $data['settings'][$r['k']] = $r['v'];
            }
            foreach (array_keys(LAND_TABLES) as $t) {
                $data[$t] = $db->query("SELECT * FROM land_$t ORDER BY id")->fetchAll();
            }
            $data['me'] = ['username' => $me['email'], 'full_name' => $me['name'], 'role' => $role];
            land_out($data);
        }
        if ($action === 'save') {
            $need('edit');
            $t = (string) ($in['table'] ?? '');
            if (!isset(LAND_TABLES[$t])) {
                throw new RuntimeException('Unknown table');
            }
            $row = is_array($in['row'] ?? null) ? $in['row'] : [];
            $vals = [];
            foreach (LAND_TABLES[$t] as $c) {
                $v = $row[$c] ?? null;
                $vals[$c] = in_array($c, LAND_NUMERIC, true) ? (($v === '' || $v === null) ? null : (float) $v) : ($v === null ? '' : mb_substr(trim((string) $v), 0, 4000));
            }
            $id = (int) ($row['id'] ?? 0);
            if ($id > 0) {
                $set = implode(', ', array_map(fn($c) => "$c = ?", array_keys($vals)));
                $db->prepare("UPDATE land_$t SET $set WHERE id = ?")->execute([...array_values($vals), $id]);
            } else {
                $cols = array_keys($vals);
                $db->prepare("INSERT INTO land_$t (" . implode(',', $cols) . ') VALUES (' . implode(',', array_fill(0, count($cols), '?')) . ')')->execute(array_values($vals));
                $id = (int) $db->lastInsertId();
            }
            land_log($me, empty($row['id']) ? 'add' : 'edit', $t, $id, $text($vals));
            land_out(['ok' => true, 'id' => $id]);
        }
        if ($action === 'delete') {
            $need('delete');
            $t = (string) ($in['table'] ?? '');
            $id = (int) ($in['id'] ?? 0);
            if (!isset(LAND_TABLES[$t])) {
                throw new RuntimeException('Unknown table');
            }
            $db->beginTransaction();
            $deals = [];
            if ($t === 'parties') {
                $st = $db->prepare('SELECT id FROM land_deals WHERE party_id = ?');
                $st->execute([$id]);
                $deals = $st->fetchAll(PDO::FETCH_COLUMN);
                $db->prepare('DELETE FROM land_deals WHERE party_id = ?')->execute([$id]);
            }
            if ($t === 'deals') {
                $deals = [$id];
            }
            foreach ($deals as $d) {
                foreach (['parcels', 'payments', 'transfers'] as $c) {
                    $db->prepare("DELETE FROM land_$c WHERE deal_id = ?")->execute([$d]);
                }
            }
            $old = $db->prepare("SELECT * FROM land_$t WHERE id = ?");
            $old->execute([$id]);
            $old = $old->fetch() ?: [];
            $db->prepare("DELETE FROM land_$t WHERE id = ?")->execute([$id]);
            $db->commit();
            land_log($me, 'delete', $t, $id, $text($old));
            land_out(['ok' => true]);
        }
        if ($action === 'setting') {
            $need('admin');
            if (($in['key'] ?? '') !== 'company') {
                throw new RuntimeException('Unknown setting');
            }
            $db->prepare('INSERT INTO land_settings (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v')->execute(['company', mb_substr((string) ($in['value'] ?? ''), 0, 200)]);
            land_out(['ok' => true]);
        }
        if ($action === 'log') {
            $need('admin');
            land_out(['log' => $db->query('SELECT * FROM land_log ORDER BY id DESC LIMIT 500')->fetchAll()]);
        }
        // Users of Land, inside the app (hassan 2026-12-15: "user management should open here only for the land"):
        // the same ERP access records as Users and access, but only the Land row of each person.
        if ($action === 'users') {
            $need('admin');
            land_out(['users' => erp_mod_people($me, 'land'), 'levels' => erp_mod_levels($me, 'land')]);
        }
        if ($action === 'user_save') {
            $need('admin');
            $u = is_array($in['user'] ?? null) ? $in['user'] : [];
            if (!empty($u['id'])) {
                erp_mod_set($me, 'land', (int) $u['id'], (string) ($u['level'] ?? ''));
                land_out(['ok' => true]);
            }
            $inv = erp_mod_add($me, 'land', (string) ($u['name'] ?? ''), (string) ($u['email'] ?? ''), (string) ($u['level'] ?? ''));
            land_out(['ok' => true, 'invite' => ['link' => $inv['link'], 'sent' => (bool) $inv['sent']]]);
        }
        if ($action === 'my_password') {
            throw new RuntimeException('Change your password from your FlowSuit account page.');
        }
        throw new RuntimeException('Unknown action');
    } catch (Throwable $ex) {
        if ($db->inTransaction()) {
            $db->rollBack();
        }
        land_out(['error' => $ex instanceof RuntimeException ? $ex->getMessage() : 'Could not save. Please try again.'], $ex instanceof RuntimeException ? 400 : 500);
    }
}
