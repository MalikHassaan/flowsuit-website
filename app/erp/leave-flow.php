<?php
// Leave form with balances and an approval chain (hassan, 2026-12-21, with the paper "Leave form" SGC/HR/FRM-017:
// "show leave form with available leave balances so that once the user requests the leave that form moves to line
// manager then to the manager reporting line so that it approved it accordingly").
//   * Attendance › My attendance › Leave: type (Annual / Casual / Medical / Unpaid), From, To, half day, reason, and the
//     person's balances for the year (entitled, used, waiting for approval, left).
//   * The person is matched to their HSEC employee record by e-mail. Their "Line manager" on that record approves first,
//     then the line manager's own line manager (head of department), then HR (Attendance edit access). A step with no
//     one (no manager, or the manager has no ERP login) is skipped. Each approver gets a message in the ERP's
//     Attendance chat; the person hears the outcome.
//   * HR's approval writes the leave into HSEC ERP (Leave requests, status Approved), so HSEC leave balances, the month
//     sheet and the unpaid-leave deduction in payroll see it.
//   * Entitlement: from HSEC HR setup (Annual 14, Casual 10, Sick = Medical 8), Casual and Medical in proportion to the
//     months from joining, Annual only after one full year of service (as the paper form says). Days are Monday to
//     Saturday less HSEC holidays; a half day is 0.5.
//   * A printable leave form with the signatures (name and date of each approval) for the file.

const LF_TYPES = ['annual' => 'Annual', 'casual' => 'Casual', 'sick' => 'Sick', 'unpaid' => 'Unpaid'];
const LF_LABEL = ['annual' => 'Annual leave', 'casual' => 'Casual leave', 'sick' => 'Medical leave', 'unpaid' => 'Unpaid leave'];
const LF_STAGE = ['line' => 'Line manager', 'hod' => 'Head of department', 'hr' => 'HR'];

function lf_schema(PDO $db): void
{
    $have = array_column($db->query('PRAGMA table_info(att_requests)')->fetchAll(), 'name');
    foreach (['half' => 'INTEGER NOT NULL DEFAULT 0', 'days' => 'REAL', 'stage' => 'TEXT', 'emp_id' => 'TEXT', 'line_uid' => 'INTEGER',
        'line_at' => 'TEXT', 'hod_uid' => 'INTEGER', 'hod_at' => 'TEXT', 'hsec_id' => 'TEXT'] as $c => $t) {
        if (!in_array($c, $have, true)) {
            $db->exec("ALTER TABLE att_requests ADD COLUMN $c $t");
        }
    }
}

// HSEC records of one collection (id => data); nothing when HSEC is not set up.
function lf_docs(string $coll): array
{
    static $cache = [];
    if (isset($cache[$coll])) {
        return $cache[$coll];
    }
    $out = [];
    try {
        $st = erp_db()->prepare('SELECT id, data FROM hsec_docs WHERE coll = ? AND data IS NOT NULL');
        $st->execute([$coll]);
        foreach ($st->fetchAll() as $r) {
            $d = json_decode((string) $r['data'], true);
            if (is_array($d)) {
                $out[(string) $r['id']] = $d;
            }
        }
    } catch (Throwable $e) {
        $out = [];
    }
    return $cache[$coll] = $out;
}

function lf_emp_for_user(array $u): ?array
{
    $link = (string) ($u['hsec_emp'] ?? '');
    if ($link === '' && !empty($u['id'])) {
        $st = erp_db()->prepare('SELECT hsec_emp FROM users WHERE id = ?');
        $st->execute([(int) $u['id']]);
        $link = (string) $st->fetchColumn();
    }
    $emps = lf_docs('employees');
    if ($link !== '' && isset($emps[$link])) {   // linked by Employee ID under Users and access
        return $emps[$link] + ['id' => $link];
    }
    $taken = lf_linked();
    $mail = strtolower(trim((string) ($u['email'] ?? '')));
    $hit = null;
    foreach ($emps as $id => $e) {
        if ($mail !== '' && !isset($taken[$id]) && strtolower(trim((string) ($e['email'] ?? ''))) === $mail) {
            $e['id'] = $id;
            if (($e['status'] ?? 'Active') !== 'Left') {
                return $e;
            }
            $hit = $hit ?? $e;
        }
    }
    if ($hit === null && !empty($u['id']) && ($eid = array_search((int) $u['id'], lf_name_map(), true)) !== false) {
        return $emps[$eid] + ['id' => (string) $eid];   // same name as the login (hassan, 2026-12-22)
    }
    return $hit;
}

// Lower case, letters and digits only, single spaces: "Malik  M. Hassan" -> "malik m hassan".
function lf_name_key(string $s): string
{
    $k = ' ' . trim(preg_replace('/\s+/', ' ', preg_replace('/[^a-z0-9 ]+/', ' ', strtolower($s)))) . ' ';
    $k = preg_replace('/ (engr|eng|mr|mrs|ms|miss|dr|sir) /', ' ', $k);   // titles: "Engr. Hamza Ahmad" = "Hamza Ahmad"
    return trim($k);
}

// employee id => ERP user id where the login's name is the employee's name (hassan, 2026-12-22: "it should pick it by
// itself, the name is there when we make the ERP login"). Only one-to-one matches: a name shared by two employees or two
// logins is left alone. Employees and logins already linked by Employee ID are skipped.
function lf_name_map(): array
{
    static $m = null;
    if ($m !== null) {
        return $m;
    }
    $m = [];
    try {
        $linked = lf_linked();
        $emps = [];
        foreach (lf_docs('employees') as $id => $e) {
            if (!isset($linked[$id]) && ($e['status'] ?? '') !== 'Left' && ($k = lf_name_key((string) ($e['name'] ?? ''))) !== '') {
                $emps[(string) $id] = $k;
            }
        }
        // 2026-12-22 (login "SEEMA", employee "Seema Rahim" was not picked): besides the same name, a login name that is
        // the employee's first name(s), or an e-mail like seema.rahim@..., counts when it fits exactly one employee.
        $find = function (string $key, bool $loose) use ($emps): array {
            if ($key === '') {
                return [];
            }
            $hit = array_keys($emps, $key, true);
            if ($hit || !$loose || strlen($key) < 3) {
                return $hit;
            }
            $words = explode(' ', $key);
            return array_keys(array_filter($emps, function ($k) use ($words) {
                return !array_diff($words, explode(' ', $k));   // every word of the login name is in the employee name
            }));
        };
        $claims = [];
        foreach (erp_db()->query("SELECT id, name, email, hsec_emp FROM users WHERE active = 1") as $u) {
            if ((string) $u['hsec_emp'] !== '' || in_array((int) $u['id'], $linked, true)) {
                continue;
            }
            $mailKey = lf_name_key(str_replace(['.', '_', '-'], ' ', preg_replace('/\d+/', '', strstr((string) $u['email'], '@', true) ?: '')));
            foreach ([[lf_name_key((string) $u['name']), false], [$mailKey, false], [lf_name_key((string) $u['name']), true]] as [$key, $loose]) {
                $c = $find($key, $loose);
                if (count($c) === 1) {
                    $claims[$c[0]][] = (int) $u['id'];
                    break;
                }
                if (count($c) > 1) {
                    break;   // the same name twice: leave it to the admin
                }
            }
        }
        foreach ($claims as $eid => $uids) {
            if (count(array_unique($uids)) === 1) {
                $m[(string) $eid] = $uids[0];
            }
        }
    } catch (Throwable $e) {
        $m = [];
    }
    return $m;
}

 // employee id => ERP user id, for logins linked by Employee ID
function lf_linked(): array
{
    static $m = null;
    if ($m === null) {
        $m = [];
        try {
            foreach (erp_db()->query("SELECT id, hsec_emp FROM users WHERE active = 1 AND hsec_emp <> ''") as $r) {
                $m[(string) $r['hsec_emp']] = (int) $r['id'];
            }
        } catch (Throwable $e) {
            $m = [];
        }
    }
    return $m;
}

function lf_user_for_emp(?string $empId): ?int
{
    if ($empId && isset(lf_linked()[$empId])) {
        return lf_linked()[$empId];
    }
    $byName = $empId ? (lf_name_map()[$empId] ?? null) : null;
    $e = $empId ? (lf_docs('employees')[$empId] ?? null) : null;
    $mail = strtolower(trim((string) ($e['email'] ?? '')));
    if ($mail === '') {
        return $byName;
    }
    $st = erp_db()->prepare('SELECT id FROM users WHERE active = 1 AND LOWER(email) = ?');
    $st->execute([$mail]);
    $id = $st->fetchColumn();
    return $id === false ? $byName : (int) $id;
}

function lf_holidays(): array
{
    $h = [];
    foreach (lf_docs('holidays') as $d) {
        if (!empty($d['date'])) {
            $h[(string) $d['date']] = 1;
        }
    }
    return $h;
}

// Working days (Monday to Saturday, less HSEC holidays) of [from, to] inside [lo, hi]; a half day is 0.5.
function lf_days(string $from, string $to, bool $half = false, ?string $lo = null, ?string $hi = null): float
{
    if ($lo !== null && $from < $lo) {
        $from = $lo;
    }
    if ($hi !== null && $to > $hi) {
        $to = $hi;
    }
    if ($to < $from) {
        return 0.0;
    }
    $hol = lf_holidays();
    $k = 0;
    for ($t = strtotime($from); $t <= strtotime($to); $t = strtotime('+1 day', $t)) {
        if (date('w', $t) !== '0' && !isset($hol[date('Y-m-d', $t)])) {
            $k++;
        }
    }
    return $half ? min(0.5, (float) $k) : (float) $k;
}

// Entitlement per type for the year, from HSEC HR setup.
function lf_entitled(array $emp, string $type, int $year): float
{
    $hr = (lf_docs('settings')['main']['hr'] ?? []);
    $def = ['Annual' => 14, 'Casual' => 10, 'Sick' => 8];
    $T = LF_TYPES[$type] ?? '';
    if (!isset($def[$T])) {
        return 0.0;
    }
    $ent = (float) (($hr['leave'][$T] ?? '') !== '' ? $hr['leave'][$T] : $def[$T]);
    $join = (string) ($emp['joinDate'] ?? '');
    $ys = $year . '-01-01';
    $ye = $year . '-12-31';
    if ($T === 'Annual') {
        // only after one full year of service; the year it is completed, in proportion to the months left
        if ($join === '') {
            return $ent;
        }
        $done = date('Y-m-d', strtotime($join . ' +1 year'));
        if ($done > $ye) {
            return 0.0;
        }
        $months = $done > $ys ? max(0, 12 - (int) date('n', strtotime($done)) + 1) : 12;
        return round($ent * $months / 12 * 2) / 2;
    }
    $months = $join !== '' && $join > $ys ? max(0, 12 - (int) date('n', strtotime($join)) + 1) : 12;
    return round($ent * $months / 12 * 2) / 2;
}

// Balances for the year: entitled, used (approved in HSEC), pending (waiting anywhere), left.
function lf_balances(array $emp, int $year): array
{
    $ys = $year . '-01-01';
    $ye = $year . '-12-31';
    $out = [];
    foreach (['annual', 'casual', 'sick'] as $t) {
        $out[$t] = ['entitled' => lf_entitled($emp, $t, $year), 'used' => 0.0, 'pending' => 0.0];
    }
    $rev = array_flip(LF_TYPES);
    foreach (lf_docs('leave') as $r) {
        if (($r['employee'] ?? '') !== $emp['id'] || empty($r['from']) || empty($r['to'])) {
            continue;
        }
        $t = $rev[(string) ($r['type'] ?? '')] ?? '';
        if (!isset($out[$t])) {
            continue;
        }
        $d = lf_days((string) $r['from'], (string) $r['to'], ($r['half'] ?? '') === 'Yes', $ys, $ye);
        if (($r['status'] ?? '') === 'Approved') {
            $out[$t]['used'] += $d;
        } elseif (($r['status'] ?? '') === 'Pending') {
            $out[$t]['pending'] += $d;
        }
    }
    $st = erp_db()->prepare("SELECT * FROM att_requests WHERE type = 'leave' AND status = 'pending' AND emp_id = ?");
    $st->execute([$emp['id']]);
    foreach ($st->fetchAll() as $q) {
        if (isset($out[$q['leave_type']])) {
            $out[$q['leave_type']]['pending'] += lf_days($q['day_from'], $q['day_to'], (bool) $q['half'], $ys, $ye);
        }
    }
    foreach ($out as &$b) {
        $b['left'] = $b['entitled'] - $b['used'];
    }
    return $out;
}

// A new leave request: checks, the approvers, and who is told.
function lf_submit(array $me, array $p): ?string
{
    $from = (string) ($p['from'] ?? '');
    $to = (string) ($p['to'] ?? '');
    $type = (string) ($p['leave_type'] ?? '');
    $half = !empty($p['half']);
    $reason = trim(mb_substr((string) ($p['reason'] ?? ''), 0, 500));
    $ok = fn($d) => preg_match('/^\d{4}-\d{2}-\d{2}$/', $d) && strtotime($d);
    if (!isset(LF_TYPES[$type])) {
        return 'Choose the type of leave.';
    }
    if (!$ok($from) || !$ok($to) || $to < $from) {
        return 'Pick valid dates.';
    }
    if ($half && $to !== $from) {
        return 'A half day is for one date: put the same date in From and To.';
    }
    if (substr($from, 0, 4) !== substr($to, 0, 4)) {
        return 'Leave across the new year: send one request up to 31 December and another from 1 January.';
    }
    if ($reason === '') {
        return 'Write a short reason.';
    }
    $emp = lf_emp_for_user($me);
    $days = $emp ? lf_days($from, $to, $half) : ($half ? 0.5 : (float) (count(range(strtotime($from), strtotime($to), 86400))));
    if ($days <= 0) {
        return 'Those dates are Sundays or holidays: no leave is needed.';
    }
    if ($emp && $type !== 'unpaid') {
        $b = lf_balances($emp, (int) substr($from, 0, 4))[$type];
        $avail = $b['left'] - $b['pending'];
        if ($days > $avail + 0.001) {
            return LF_LABEL[$type] . ': ' . lf_n($days) . ' day' . ($days == 1 ? '' : 's') . ' asked, ' . lf_n(max(0, $avail)) . ' available'
                . ($b['pending'] ? ' (' . lf_n($b['pending']) . ' already waiting for approval)' : '') . '. Ask for the rest as Unpaid leave.';
        }
    }
    $line = $emp ? lf_user_for_emp((string) ($emp['manager'] ?? '')) : null;
    $mgr = $emp && !empty($emp['manager']) ? (lf_docs('employees')[$emp['manager']] ?? null) : null;
    $hod = $mgr ? lf_user_for_emp((string) ($mgr['manager'] ?? '')) : null;
    if ($line === (int) $me['id']) {
        $line = null;
    }
    if ($hod === (int) $me['id'] || $hod === $line) {
        $hod = null;
    }
    if (($p['send_to'] ?? '') === 'hod' && $hod) {
        $line = null;   // the person chose to send it straight to the head of department (hassan, 2026-12-22)
    }
    $stage = $line ? 'line' : ($hod ? 'hod' : 'hr');
    $db = erp_db();
    $db->prepare('INSERT INTO att_requests (user_id, type, day_from, day_to, leave_type, reason, created_at, half, days, stage, emp_id, line_uid, hod_uid)
        VALUES (?, \'leave\', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        ->execute([$me['id'], $from, $to, $type, $reason, erp_now(), $half ? 1 : 0, $days, $stage, $emp['id'] ?? null, $line, $hod]);
    $id = (int) $db->lastInsertId();
    if ($emp) {
        // also a Pending record in HSEC Leave requests at once (hassan, 2026-12-21: the notice box should show the
        // pending approval as soon as leave is applied); HR's approval later marks this same record Approved
        $hid = 'att-leave-' . $id;
        $rec = ['employee' => $emp['id'], 'entity' => (string) ($emp['entity'] ?? ''), 'type' => LF_TYPES[$type], 'from' => $from, 'to' => $to,
            'reason' => $reason, 'status' => 'Pending', 'approvedBy' => '', 'half' => $half ? 'Yes' : 'No', 'days' => $days,
            'chain' => lf_chain_field(lf_get($id)), 'createdAt' => date('c'), 'updatedAt' => date('c')];
        $hdb = hsec_db();
        $v = (int) $hdb->query('SELECT COALESCE(MAX(ver), 0) + 1 FROM hsec_docs')->fetchColumn();
        hsec_put($hdb, $me, 'leave', $hid, json_encode($rec, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES), hsec_old($hdb, 'leave', $hid), $v);
        $db->prepare('UPDATE att_requests SET hsec_id = ? WHERE id = ?')->execute([$hid, $id]);
    }
    lf_notify($id);
    return null;
}

function lf_n(float $x): string
{
    return rtrim(rtrim(number_format($x, 1), '0'), '.');
}

function lf_get(int $id): ?array
{
    $st = erp_db()->prepare("SELECT * FROM att_requests WHERE id = ? AND type = 'leave'");
    $st->execute([$id]);
    $r = $st->fetch();
    return $r ?: null;
}

// Tell whoever has to act now.
function lf_notify(int $id): void
{
    $q = lf_get($id);
    if (!$q || $q['status'] !== 'pending' || !function_exists('att_tell')) {
        return;
    }
    $who = $q['stage'] === 'line' ? (int) $q['line_uid'] : ($q['stage'] === 'hod' ? (int) $q['hod_uid'] : 0);
    if ($who) {
        $name = chat_names()[$q['user_id']] ?? 'Someone';
        att_tell($who, $name . ' asked for ' . strtolower(LF_LABEL[$q['leave_type']] ?? 'leave') . ', ' . lf_span($q) . '. Approve or reject it under Attendance › My attendance › Waiting for my approval.');
    }
}

function lf_span(array $q): string
{
    $d = (float) ($q['days'] ?? 0);
    return date('j M Y', strtotime($q['day_from'])) . ($q['day_to'] !== $q['day_from'] ? ' to ' . date('j M Y', strtotime($q['day_to'])) : '')
        . ($q['half'] ? ' (half day)' : '') . ($d ? ', ' . lf_n($d) . ' day' . ($d == 1 ? '' : 's') : '');
}

// Can this person act on the request at its current step?
function lf_can_act(array $me, array $q, string $hr): bool
{
    if ($q['status'] !== 'pending') {
        return false;
    }
    if ($me['is_admin']) {
        return true;
    }
    $stage = $q['stage'] ?: 'hr';
    return ($stage === 'line' && (int) $q['line_uid'] === (int) $me['id'])
        || ($stage === 'hod' && (int) $q['hod_uid'] === (int) $me['id'])
        || ($stage === 'hr' && $hr === 'edit' && (int) $q['user_id'] !== (int) $me['id']);
}

// Approve (moves to the next step, or completes it) or reject. Returns the message for the screen.
function lf_decide(array $me, int $id, bool $approve, string $hr): string
{
    $q = lf_get($id);
    if (!$q || !lf_can_act($me, $q, $hr)) {
        return 'This leave request is not waiting for your approval.';
    }
    $db = erp_db();
    $stage = $q['stage'] ?: 'hr';
    $now = erp_now();
    // an ERP admin who is not the named approver of this step approves it outright (a manager who has left, or is away)
    $named = ($stage === 'line' && (int) $q['line_uid'] === (int) $me['id']) || ($stage === 'hod' && (int) $q['hod_uid'] === (int) $me['id']);
    if ($me['is_admin'] && $stage !== 'hr' && !$named) {
        $stage = 'hr';
    }
    if (!$approve) {
        $db->prepare("UPDATE att_requests SET status = 'rejected', decided_by = ?, decided_at = ? WHERE id = ?")->execute([$me['id'], $now, $id]);
        att_tell((int) $q['user_id'], 'Your ' . strtolower(LF_LABEL[$q['leave_type']] ?? 'leave') . ', ' . lf_span($q) . ', was not approved by ' . $me['name'] . ' (' . LF_STAGE[$stage] . ').');
        lf_sync_doc($me, $id);
        return 'Rejected.';
    }
    if ($stage === 'line') {
        $next = $q['hod_uid'] ? 'hod' : 'hr';
        $db->prepare('UPDATE att_requests SET stage = ?, line_at = ?, line_uid = ? WHERE id = ?')->execute([$next, $now, $me['id'], $id]);
        lf_notify($id);
        lf_sync_doc($me, $id);
        return 'Approved. It goes to ' . LF_STAGE[$next] . ' next.';
    }
    if ($stage === 'hod') {
        $db->prepare("UPDATE att_requests SET stage = 'hr', hod_at = ?, hod_uid = ? WHERE id = ?")->execute([$now, $me['id'], $id]);
        lf_sync_doc($me, $id);
        return 'Approved. It goes to HR next.';
    }
    $db->beginTransaction();
    $db->prepare("UPDATE att_requests SET status = 'approved', decided_by = ?, decided_at = ? WHERE id = ?")->execute([$me['id'], $now, $id]);
    $hid = lf_to_hsec($me, lf_get($id));
    if ($hid) {
        $db->prepare('UPDATE att_requests SET hsec_id = ? WHERE id = ?')->execute([$hid, $id]);
    }
    $db->commit();
    att_tell((int) $q['user_id'], 'Your ' . strtolower(LF_LABEL[$q['leave_type']] ?? 'leave') . ', ' . lf_span($q) . ', is approved.');
    return 'Approved' . ($hid ? ' and added to HSEC Leave requests.' : '. (No HSEC employee record matched this person\'s e-mail, so it is not in HSEC leave balances.)');
}

// The approved leave as an HSEC "Leave request" record, so HSEC balances and payroll count it.
function lf_to_hsec(array $me, array $q): ?string
{
    $emps = lf_docs('employees');
    $e = $q['emp_id'] ? ($emps[$q['emp_id']] ?? null) : null;
    if (!$e) {
        return null;
    }
    $names = chat_names();
    $by = array_values(array_filter([
        $q['line_at'] ? ($names[$q['line_uid']] ?? '') . ' (line manager)' : '',
        $q['hod_at'] ? ($names[$q['hod_uid']] ?? '') . ' (head of department)' : '',
        $me['name'] . ' (HR)']));
    $db = hsec_db();
    $linked = !empty($q['hsec_id']) ? hsec_old($db, 'leave', (string) $q['hsec_id']) : null;
    if ($linked !== null) {   // made on the HSEC Leave request form: that record is marked Approved
        $rec = json_decode($linked, true) ?: [];
        $rec['status'] = 'Approved';
        $rec['approvedBy'] = implode(', ', $by);
        $rec['chain'] = lf_chain_field(array_merge($q, ['status' => 'approved']));
        $rec['updatedAt'] = date('c');
        $v = (int) $db->query('SELECT COALESCE(MAX(ver), 0) + 1 FROM hsec_docs')->fetchColumn();
        hsec_put($db, $me, 'leave', (string) $q['hsec_id'], json_encode($rec, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES), $linked, $v);
        return (string) $q['hsec_id'];
    }
    $id = 'att-leave-' . (int) $q['id'];
    $rec = ['employee' => $q['emp_id'], 'entity' => (string) ($e['entity'] ?? ''), 'type' => LF_TYPES[$q['leave_type']] ?? 'Other',
        'from' => $q['day_from'], 'to' => $q['day_to'], 'reason' => $q['reason'], 'status' => 'Approved', 'approvedBy' => implode(', ', $by),
        'half' => $q['half'] ? 'Yes' : 'No', 'days' => (float) $q['days'], 'source' => ['c' => 'attendance', 'id' => (int) $q['id']],
        'createdAt' => date('c'), 'updatedAt' => date('c')];
    $json = json_encode($rec, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    $v = (int) $db->query('SELECT COALESCE(MAX(ver), 0) + 1 FROM hsec_docs')->fetchColumn();
    hsec_put($db, $me, 'leave', $id, $json, hsec_old($db, 'leave', $id), $v);
    return $id;
}

// Requests waiting for this person as line manager or head of department.
function lf_waiting(array $me): array
{
    $st = erp_db()->prepare("SELECT * FROM att_requests WHERE type = 'leave' AND status = 'pending'
        AND ((stage = 'line' AND line_uid = ?) OR (stage = 'hod' AND hod_uid = ?)) ORDER BY day_from");
    $st->execute([$me['id'], $me['id']]);
    return $st->fetchAll();
}

// The printable leave form. Seen by the person, their approvers and HR.
function lf_print(array $me, int $id, string $hr): void
{
    $blank = $id === 0;   // ?leaveform=blank: an empty form to print and fill by hand (hassan, 2026-12-22)
    $q = $blank ? ['id' => 0, 'user_id' => 0, 'leave_type' => '', 'half' => 0, 'day_from' => '', 'day_to' => '', 'days' => 0, 'status' => 'blank',
        'stage' => '', 'reason' => '', 'created_at' => '', 'line_uid' => 0, 'hod_uid' => 0, 'line_at' => '', 'hod_at' => '', 'decided_by' => 0,
        'decided_at' => '', 'emp_id' => ''] : lf_get($id);
    if (!$blank && (!$q || !((int) $q['user_id'] === (int) $me['id'] || $hr !== '' || in_array((int) $me['id'], [(int) $q['line_uid'], (int) $q['hod_uid']], true)))) {
        erp_flash('That leave form is not yours to see.');
        erp_redirect('/erp/m/attendance');
    }
    $names = chat_names();
    $emps = lf_docs('employees');
    $e = $q['emp_id'] ? ($emps[$q['emp_id']] ?? []) : [];
    $legal = lf_docs('settings')['main']['legal'] ?? [];
    $co = (string) ($legal[$e['entity'] ?? ''] ?? ($e['entity'] ?? ''));
    if ($blank) {
        $ent = (string) ($_GET['co'] ?? '');
        $co = (string) ($legal[$ent] ?? $ent);
    }
    $year = $blank ? (int) date('Y') : (int) substr($q['day_from'], 0, 4);
    $bal = $e ? lf_balances($e + ['id' => $q['emp_id']], $year) : [];
    $pos = !empty($e['position']) ? (lf_docs('positions')[$e['position']]['title'] ?? lf_docs('positions')[$e['position']]['name'] ?? '') : '';
    $mgrName = !empty($e['manager']) ? (string) ($emps[$e['manager']]['name'] ?? '') : '';
    $h = fn($s) => htmlspecialchars((string) $s, ENT_QUOTES, 'UTF-8');
    $fd = fn($d) => $d ? date('d M Y', strtotime((string) $d)) : '';
    $sig = function (string $role, ?int $uid, ?string $at, bool $done) use ($names, $h, $fd) {
        return '<td><div class="sl">' . $h($role) . '</div><div class="sn">' . ($done && $uid ? $h($names[$uid] ?? '') . '<br><small>Approved in the ERP ' . $h($fd($at)) . '</small>' : '&nbsp;') . '</div><div class="ln">Signature</div></td>';
    };
    $final = $q['status'] === 'approved';
    header('Content-Type: text/html; charset=utf-8');
    echo '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Leave form</title><style>
body{font:13px/1.45 "Segoe UI",Arial,sans-serif;color:#111;margin:0;background:#eef1f5}.pg{max-width:800px;margin:20px auto;background:#fff;padding:32px 38px;box-shadow:0 2px 12px #0002}
h1{text-align:center;font-size:22px;letter-spacing:2px;margin:4px 0 14px}.co{text-align:center;font-weight:700;font-size:15px}.doc{display:flex;justify-content:space-between;font-size:11px;color:#555}
table{width:100%;border-collapse:collapse;margin:8px 0}td,th{border:1px solid #444;padding:6px 8px;vertical-align:top;text-align:left}th{background:#f1f3f6;font-weight:600}.num{text-align:right}
.k{color:#555;width:18%}.sl{font-weight:600}.sn{min-height:44px;padding-top:6px}.ln{border-top:1px solid #777;margin-top:8px;font-size:11px;color:#555}.note{font-size:11px;color:#333}
.st{display:inline-block;padding:2px 10px;border-radius:12px;border:1px solid #888;font-size:12px}.bar{text-align:right;max-width:800px;margin:12px auto 0}.bar button{padding:7px 16px;font:inherit;cursor:pointer}
@media print{body{background:#fff}.pg{box-shadow:none;margin:0;max-width:none;padding:0}.bar{display:none}}
</style></head><body><div class="bar"><button onclick="window.print()">Print</button></div><div class="pg">
<div class="doc"><span>Leave form</span><span>Request no. ' . ($blank ? '________' : 'LV-' . (int) $q['id']) . '</span></div>
<div class="co">' . $h($co) . '</div><h1>LEAVE FORM</h1>
<table><tr><td class="k">Employee ID</td><td>' . $h($e['code'] ?? '') . '</td><td class="k">Employee name</td><td>' . $h($e['name'] ?? ($names[$q['user_id']] ?? '')) . '</td></tr>
<tr><td class="k">Department</td><td>' . $h($e['dept'] ?? '') . '</td><td class="k">Designation</td><td>' . $h($e['designation'] ?? $pos) . '</td></tr>
<tr><td class="k">Date of joining</td><td>' . $h($fd($e['joinDate'] ?? '')) . '</td><td class="k">Line manager</td><td>' . $h($mgrName) . '</td></tr></table>
<table><tr><th>Leave applied for</th><th>From</th><th>To</th><th class="num">No. of days</th><th>Status</th></tr>
<tr><td>' . ($blank ? implode('<br>', array_map(fn($t) => '&#9744; ' . $h($t), LF_LABEL)) . '<br>&#9744; Half day' : $h(LF_LABEL[$q['leave_type']] ?? 'Leave') . ($q['half'] ? ' (half day)' : '')) . '</td><td>' . $h($fd($q['day_from'])) . '</td><td>' . $h($fd($q['day_to'])) . '</td><td class="num">' . ($blank ? '' : $h(lf_n((float) $q['days']))) . '</td><td><span class="st">'
    . $h($blank ? '' : ($q['status'] === 'pending' ? 'Waiting for ' . (LF_STAGE[$q['stage'] ?: 'hr']) : ucfirst($q['status']))) . '</span></td></tr>
<tr><td colspan="5"><b>Reason:</b> ' . ($blank ? '<br><br><br>' : $h($q['reason'])) . '</td></tr></table>';
    if ($blank) {
        echo '<table><tr><th>Entitlement ' . $year . '</th><th class="num">Entitled</th><th class="num">Availed</th><th class="num">Balance</th></tr>';
        foreach (LF_LABEL as $t => $l) {
            echo $t === 'unpaid' ? '' : '<tr><td>' . $h($l) . '</td><td></td><td></td><td></td></tr>';
        }
        echo '</table>';
    }
    if ($bal) {
        echo '<table><tr><th>Entitlement ' . $year . '</th><th class="num">Entitled</th><th class="num">Availed</th><th class="num">Balance</th></tr>';
        foreach ($bal as $t => $b) {
            echo '<tr><td>' . $h(LF_LABEL[$t]) . '</td><td class="num">' . $h(lf_n($b['entitled'])) . '</td><td class="num">' . $h(lf_n($b['used'])) . '</td><td class="num">' . $h(lf_n($b['left'])) . '</td></tr>';
        }
        echo '</table>';
    }
    echo '<p class="note"><b>Types of leave and entitlement:</b> Annual leave on completion of one year of service; Casual and Medical leave from the date of joining in proportion. Sick leave over 2 days needs a doctor\'s note. Annual leave should be requested 3 weeks in advance. Casual or sick leave applications after 2 days of availing leave are not accepted; inform the line manager and HR before taking leave. Leave taken during probation is unpaid.</p>
<table><tr>' . '<td><div class="sl">Applicant</div><div class="sn">' . ($blank ? '&nbsp;' : $h($names[$q['user_id']] ?? '') . '<br><small>Applied ' . $h($fd($q['created_at'])) . '</small>') . '</div><div class="ln">Signature</div></td>'
        . $sig('Line manager', $q['line_uid'] ? (int) $q['line_uid'] : null, $q['line_at'], (bool) $q['line_at'])
        . $sig('Approver (HOD)', $q['hod_uid'] ? (int) $q['hod_uid'] : null, $q['hod_at'], (bool) $q['hod_at'])
        . $sig('HR', $final ? (int) $q['decided_by'] : null, $q['decided_at'], $final) . '</tr></table>
</div></body></html>';
    exit;
}

// ---- The HSEC "Leave request" form (Time & absences) uses the same chain ----
// hassan, 2026-12-21 (screenshot of HSEC Edit leave request: "IT STILL APPEARS LIKE THIS"): a leave request saved there
// as Pending, for an employee whose line manager (or that manager's manager) has an ERP login, goes through line manager
// -> head of department -> HR like the Attendance form. The record carries a read-only "chain" (who approved, when, who
// is next); its Status can only be moved by the Approve / Reject buttons on the form (an ERP admin may still set it).

// What the HSEC record shows about its approvals.
function lf_chain_field(array $q): array
{
    $n = chat_names();
    return ['no' => (int) $q['id'], 'stage' => $q['status'] === 'pending' ? ($q['stage'] ?: 'hr') : (string) $q['status'],
        'line' => $q['line_uid'] ? (string) ($n[$q['line_uid']] ?? '') : '', 'lineUid' => (int) $q['line_uid'], 'lineAt' => (string) ($q['line_at'] ?? ''),
        'hod' => $q['hod_uid'] ? (string) ($n[$q['hod_uid']] ?? '') : '', 'hodUid' => (int) $q['hod_uid'], 'hodAt' => (string) ($q['hod_at'] ?? ''),
        'hrBy' => $q['status'] !== 'pending' && $q['decided_by'] ? (string) ($n[$q['decided_by']] ?? '') : '', 'hrAt' => (string) ($q['decided_at'] ?? ''),
        'by' => (int) $q['user_id']];
}

// Bring a linked HSEC record in step with its request (after a line manager / HOD step, a rejection or a cancel).
function lf_sync_doc(array $me, int $id, ?array $q = null, bool $cancelled = false): void
{
    $q = $q ?? lf_get($id);
    if (!$q || empty($q['hsec_id'])) {
        return;
    }
    $db = hsec_db();
    $oldJson = hsec_old($db, 'leave', (string) $q['hsec_id']);
    $rec = $oldJson === null ? null : json_decode($oldJson, true);
    if (!is_array($rec) || empty($rec['chain'])) {
        return;   // an approved Attendance request written as att-leave-N: lf_to_hsec owns it
    }
    $rec['chain'] = lf_chain_field($q);
    if ($cancelled) {
        $rec['chain']['stage'] = 'cancelled';
    }
    if ($q['status'] === 'rejected' || $cancelled) {
        $rec['status'] = 'Rejected';
        $rec['approvedBy'] = $cancelled ? 'Cancelled by the employee' : 'Not approved by ' . $me['name'];
    }
    $rec['updatedAt'] = date('c');
    $v = (int) $db->query('SELECT COALESCE(MAX(ver), 0) + 1 FROM hsec_docs')->fetchColumn();
    hsec_put($db, $me, 'leave', (string) $q['hsec_id'], json_encode($rec, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES), $oldJson, $v);
}

const LF_FROM_HSEC = ['Annual' => 'annual', 'Casual' => 'casual', 'Sick' => 'sick', 'Medical' => 'sick', 'Unpaid' => 'unpaid'];

// Called by hsec_write (inside its transaction) for every save or delete of an HSEC leave record. May change $new
// (the chain is the server's); returns why the save is refused, or null.
function lf_hsec_write(array $me, string $id, ?array $old, ?array &$new): ?string
{
    $db = erp_db();
    lf_schema($db);
    $q = !empty($old['chain']['no']) ? lf_get((int) $old['chain']['no']) : null;
    $pending = $q && $q['status'] === 'pending' && (string) $q['hsec_id'] === $id;
    if ($new === null) {   // deleted: the request goes too
        if ($pending) {
            $db->prepare('DELETE FROM att_requests WHERE id = ?')->execute([(int) $q['id']]);
        }
        return null;
    }
    if (isset($old['chain'])) {
        $new['chain'] = $old['chain'];   // never from the browser
    } else {
        unset($new['chain']);
    }
    if ($pending) {
        $st = (string) ($new['status'] ?? 'Pending');
        if ($st !== 'Pending') {
            if (!$me['is_admin']) {
                $stg = $q['stage'] ?: 'hr';
                $nm = $stg === 'line' ? (string) ($new['chain']['line'] ?? '') : ($stg === 'hod' ? (string) ($new['chain']['hod'] ?? '') : '');
                return 'This leave request is going through approval (waiting for ' . LF_STAGE[$stg] . ($nm !== '' ? ': ' . $nm : '')
                    . '). Use the Approve or Reject button on the form; Status changes by itself.';
            }
            // an ERP admin decides it outright, as on the Attendance screen
            $approve = $st === 'Approved';
            $db->prepare('UPDATE att_requests SET status = ?, decided_by = ?, decided_at = ? WHERE id = ?')
                ->execute([$approve ? 'approved' : 'rejected', $me['id'], erp_now(), $q['id']]);
            $q = lf_get((int) $q['id']);
            $new['chain'] = lf_chain_field($q);
            if ($approve && trim((string) ($new['approvedBy'] ?? '')) === '') {
                $new['approvedBy'] = $me['name'];
            }
            att_tell((int) $q['user_id'], 'Your ' . strtolower(LF_LABEL[$q['leave_type']] ?? 'leave') . ', ' . lf_span($q) . ($approve ? ', is approved.' : ', was not approved by ' . $me['name'] . '.'));
            return null;
        }
        // still waiting: keep the request's dates and type in step with the record
        $type = LF_FROM_HSEC[$new['type'] ?? ''] ?? strtolower((string) ($new['type'] ?? 'leave'));
        $half = ($new['half'] ?? '') === 'Yes';
        $from = (string) ($new['from'] ?? $q['day_from']);
        $to = (string) ($new['to'] ?? $q['day_to']);
        $db->prepare('UPDATE att_requests SET day_from = ?, day_to = ?, leave_type = ?, reason = ?, half = ?, days = ? WHERE id = ?')
            ->execute([$from, $to, $type, (string) ($new['reason'] ?? ''), $half ? 1 : 0, lf_days($from, $to, $half), $q['id']]);
        return null;
    }
    // A Pending request saved (new, an older one saved again, or one sent back to Pending after its chain ended) starts the chain.
    if (($new['status'] ?? 'Pending') !== 'Pending' || !empty($new['source'])) {
        return null;
    }
    $emps = lf_docs('employees');
    $empId = (string) ($new['employee'] ?? '');
    $emp = $emps[$empId] ?? null;
    $from = (string) ($new['from'] ?? '');
    $to = (string) ($new['to'] ?? '');
    if (!$emp || !preg_match('/^\d{4}-\d{2}-\d{2}$/', $from) || !preg_match('/^\d{4}-\d{2}-\d{2}$/', $to) || $to < $from) {
        return null;
    }
    $who = lf_user_for_emp($empId);
    $line = lf_user_for_emp((string) ($emp['manager'] ?? ''));
    $mgr = !empty($emp['manager']) ? ($emps[$emp['manager']] ?? null) : null;
    $hod = $mgr ? lf_user_for_emp((string) ($mgr['manager'] ?? '')) : null;
    if ($who !== null && $line === $who) {
        $line = null;
    }
    if (($who !== null && $hod === $who) || $hod === $line) {
        $hod = null;
    }
    if (($new['sendTo'] ?? '') === 'hod' && $hod) {
        $line = null;   // "Send for approval to: Head of department" on the form (hassan, 2026-12-22)
    }
    if (!$line && !$hod) {
        return null;   // no one to approve before HR: HR sets Status on the form as before
    }
    $type = LF_FROM_HSEC[$new['type'] ?? ''] ?? strtolower((string) ($new['type'] ?? 'leave'));
    $half = ($new['half'] ?? '') === 'Yes';
    $db->prepare('INSERT INTO att_requests (user_id, type, day_from, day_to, leave_type, reason, created_at, half, days, stage, emp_id, line_uid, hod_uid, hsec_id)
        VALUES (?, \'leave\', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        ->execute([$who ?? (int) $me['id'], $from, $to, $type, (string) ($new['reason'] ?? ''), erp_now(), $half ? 1 : 0, lf_days($from, $to, $half),
            $line ? 'line' : 'hod', $empId, $line, $hod, $id]);
    $rid = (int) $db->lastInsertId();
    $new['chain'] = lf_chain_field(lf_get($rid));
    lf_notify($rid);
    return null;
}

// HSEC employee id => name of the ERP login it belongs to (linked by Employee ID, else same e-mail), so the leave form
// can say why an approval chain will or will not start.
function lf_login_map(): object
{
    $out = [];
    try {
        $byMail = [];
        $names = [];
        foreach (erp_db()->query('SELECT id, name, email FROM users WHERE active = 1') as $u) {
            $byMail[strtolower(trim((string) $u['email']))] = (int) $u['id'];
            $names[(int) $u['id']] = (string) $u['name'];
        }
        $linked = lf_linked();
        foreach (lf_docs('employees') as $id => $e) {
            $mail = strtolower(trim((string) ($e['email'] ?? '')));
            $uid = $linked[$id] ?? ($mail !== '' ? ($byMail[$mail] ?? null) : null) ?? (lf_name_map()[$id] ?? null);
            if ($uid !== null && isset($names[$uid])) {
                $out[(string) $id] = $names[$uid];
            }
        }
    } catch (Throwable $e) {
        $out = [];
    }
    return (object) $out;
}

// The line manager and head of department of an employee who have ERP logins: ['line' => [uid, name], 'hod' => [uid, name]].
function lf_approvers(?array $emp): array
{
    $out = [];
    if (!$emp) {
        return $out;
    }
    $emps = lf_docs('employees');
    $names = chat_names();
    $m = !empty($emp['manager']) ? ($emps[$emp['manager']] ?? null) : null;
    if ($m && ($u = lf_user_for_emp((string) $emp['manager']))) {
        $out['line'] = [$u, (string) ($m['name'] ?? $names[$u] ?? '')];
    }
    $h = $m && !empty($m['manager']) ? ($emps[$m['manager']] ?? null) : null;
    if ($h && ($u = lf_user_for_emp((string) $m['manager']))) {
        $out['hod'] = [$u, (string) ($h['name'] ?? $names[$u] ?? '')];
    }
    return $out;
}

// The next employee code of a company, as the HSEC form gives it (hsec-empcode.js): HSEC-13, JPL-8.
function lf_next_code(string $ent): string
{
    $p = strtoupper(preg_replace('/[^A-Za-z0-9]/', '', $ent));
    $mx = 0;
    foreach (lf_docs('employees') as $e) {
        if (strtoupper(preg_replace('/[^A-Za-z0-9]/', '', (string) ($e['entity'] ?? ''))) === $p && preg_match('/(\d+)\s*$/', (string) ($e['code'] ?? ''), $m)) {
            $mx = max($mx, (int) $m[1]);
        }
    }
    return $p . '-' . ($mx + 1);
}

// A new HSEC employee record for an ERP login made under Users and access (hassan, 2026-12-22: "generate the employee
// ID here for new ones"). Returns its id.
function lf_new_employee(array $me, string $ent, string $name, string $email): string
{
    $db = hsec_db();
    $id = 'emp-' . bin2hex(random_bytes(6));
    $rec = ['name' => $name, 'email' => $email, 'entity' => $ent, 'code' => lf_next_code($ent), 'status' => 'Active',
        'createdAt' => date('c'), 'updatedAt' => date('c'), 'source' => ['c' => 'users']];
    $v = (int) $db->query('SELECT COALESCE(MAX(ver), 0) + 1 FROM hsec_docs')->fetchColumn();
    hsec_put($db, $me, 'employees', $id, json_encode($rec, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES), null, $v);
    return $id;
}
