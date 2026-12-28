<?php
// Staff chat: one-to-one and group conversations between ERP users, with files.
// Everything is kept: a message someone deletes is hidden from the chat but stays in the admin's Chat log.
// The chat window (chat.js) sits on every ERP page and inside the TAJ and HSEC apps, and polls /erp/chat/api.

const CHAT_MAX_FILE = 10 * 1024 * 1024; // bytes
const CHAT_BLOCKED = ['exe', 'msi', 'bat', 'cmd', 'com', 'scr', 'pif', 'vbs', 'vbe', 'js', 'jse', 'wsf', 'ps1', 'sh', 'jar',
    'php', 'phtml', 'phar', 'htm', 'html', 'xhtml', 'svg', 'shtml', 'hta', 'dll', 'reg', 'lnk'];
const CHAT_IMAGES = ['png' => 'image/png', 'jpg' => 'image/jpeg', 'jpeg' => 'image/jpeg', 'gif' => 'image/gif', 'webp' => 'image/webp'];
// Voice notes (recorded in the chat window) and other sound files play inside the chat.
const CHAT_AUDIO = ['webm' => 'audio/webm', 'ogg' => 'audio/ogg', 'oga' => 'audio/ogg', 'm4a' => 'audio/mp4', 'mp3' => 'audio/mpeg', 'wav' => 'audio/wav', 'aac' => 'audio/aac'];

function chat_schema(PDO $db): void
{
    $db->exec('CREATE TABLE IF NOT EXISTS chat_rooms (
        id INTEGER PRIMARY KEY, kind TEXT NOT NULL, name TEXT NOT NULL DEFAULT \'\', dm_key TEXT UNIQUE,
        created_by INTEGER, created_at TEXT NOT NULL)');
    $db->exec('CREATE TABLE IF NOT EXISTS chat_members (
        room_id INTEGER NOT NULL REFERENCES chat_rooms(id) ON DELETE CASCADE, user_id INTEGER NOT NULL,
        last_read INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (room_id, user_id))');
    $db->exec('CREATE TABLE IF NOT EXISTS chat_files (
        id INTEGER PRIMARY KEY, name TEXT NOT NULL, size INTEGER NOT NULL, stored TEXT NOT NULL,
        uploaded_by INTEGER, created_at TEXT NOT NULL)');
    $db->exec('CREATE TABLE IF NOT EXISTS chat_messages (
        id INTEGER PRIMARY KEY, room_id INTEGER NOT NULL REFERENCES chat_rooms(id) ON DELETE CASCADE,
        user_id INTEGER NOT NULL, body TEXT NOT NULL DEFAULT \'\', file_id INTEGER, created_at TEXT NOT NULL, deleted_at TEXT)');
    $db->exec('CREATE INDEX IF NOT EXISTS chat_messages_room ON chat_messages (room_id, id)');
    // The newest message each member's ERP has received: with last_read it gives the sent/delivered/read ticks.
    if (!in_array('last_delivered', array_column($db->query('PRAGMA table_info(chat_members)')->fetchAll(), 'name'), true)) {
        $db->exec('ALTER TABLE chat_members ADD COLUMN last_delivered INTEGER NOT NULL DEFAULT 0');
    }
    // Call set-up messages between two browsers (ring, answer, network details); kept for two minutes.
    $db->exec('CREATE TABLE IF NOT EXISTS chat_signals (
        id INTEGER PRIMARY KEY, room_id INTEGER NOT NULL, from_user INTEGER NOT NULL, to_user INTEGER NOT NULL,
        call TEXT NOT NULL, kind TEXT NOT NULL, payload TEXT NOT NULL DEFAULT \'\', at INTEGER NOT NULL)');
    $db->exec('CREATE INDEX IF NOT EXISTS chat_signals_to ON chat_signals (to_user, id)');
    // Which system a chat belongs to: 'hsec', 'taj', or '' for chats started before 2026-10-30 or on plain ERP pages.
    if (!in_array('sys', array_column($db->query('PRAGMA table_info(chat_rooms)')->fetchAll(), 'name'), true)) {
        $db->exec("ALTER TABLE chat_rooms ADD COLUMN sys TEXT NOT NULL DEFAULT ''");
    }
    // Scheduled meetings (hassan, 2026-12-28): the ERP schedules them and sends the invite, reminder and Join link;
    // the call itself runs on Zoom / Google Meet (20-30 people is too many for browser-to-browser calls).
    $db->exec('CREATE TABLE IF NOT EXISTS chat_meetings (
        id INTEGER PRIMARY KEY, room_id INTEGER NOT NULL, title TEXT NOT NULL, starts_at TEXT NOT NULL, minutes INTEGER NOT NULL,
        link TEXT NOT NULL, notes TEXT NOT NULL DEFAULT \'\', created_by INTEGER NOT NULL, created_at TEXT NOT NULL,
        cancelled_at TEXT, reminded INTEGER NOT NULL DEFAULT 0)');
    if (!in_array('zoom_id', array_column($db->query('PRAGMA table_info(chat_meetings)')->fetchAll(), 'name'), true)) {
        $db->exec("ALTER TABLE chat_meetings ADD COLUMN zoom_id TEXT NOT NULL DEFAULT ''");
    }
    // Minutes of meeting written after it (hassan, 2026-12-28: "make minutes of meeting and send it to the GM Finance").
    if (!in_array('mom', array_column($db->query('PRAGMA table_info(chat_meetings)')->fetchAll(), 'name'), true)) {
        $db->exec("ALTER TABLE chat_meetings ADD COLUMN mom TEXT NOT NULL DEFAULT ''");
    }
    $db->exec('CREATE INDEX IF NOT EXISTS chat_meetings_due ON chat_meetings (reminded, starts_at)');
    if (!in_array('meet_id', array_column($db->query('PRAGMA table_info(chat_messages)')->fetchAll(), 'name'), true)) {
        $db->exec('ALTER TABLE chat_messages ADD COLUMN meet_id INTEGER');
    }
}

// A meeting as the chat window shows it.
function chat_meet_out(array $g, array $names): array
{
    $end = strtotime($g['starts_at']) + 60 * (int) $g['minutes'];
    return ['id' => (int) $g['id'], 'room' => (int) $g['room_id'], 'title' => $g['title'], 'starts' => $g['starts_at'], 'ts' => strtotime($g['starts_at']), 'minutes' => (int) $g['minutes'],
        'link' => $g['link'], 'notes' => $g['notes'], 'by' => (int) $g['created_by'], 'byName' => $names[$g['created_by']] ?? '',
        'cancelled' => (bool) $g['cancelled_at'], 'over' => $end < time(), 'started' => strtotime($g['starts_at']) <= time(),
        'invited' => chat_meet_people((int) $g['room_id'], $names), 'hasMom' => ($g['mom'] ?? '') !== ''];
}

// Everyone in the meeting's chat: [[id, name], ...].
function chat_meet_people(int $room, array $names): array
{
    static $cache = [];
    if (!isset($cache[$room])) {
        $st = erp_db()->prepare('SELECT user_id FROM chat_members WHERE room_id = ?');
        $st->execute([$room]);
        $cache[$room] = array_map(fn($id) => [(int) $id, $names[$id] ?? 'Removed user'], $st->fetchAll(PDO::FETCH_COLUMN));
        usort($cache[$room], fn($a, $b) => strcasecmp($a[1], $b[1]));
    }
    return $cache[$room];
}

// Minutes as plain text, for the chat message to the meeting and to the GM Finance.
function chat_mom_text(array $g, array $mom, array $names): string
{
    $att = array_map(fn($id) => $names[$id] ?? '?', $mom['attended'] ?? []);
    $abs = array_map(fn($id) => $names[$id] ?? '?', $mom['absent'] ?? []);
    $t = '📝 Minutes of meeting: ' . $g['title'] . "\n" . chat_meet_when($g) . "\nChaired / scheduled by: " . ($names[$g['created_by']] ?? '')
        . "\nAttended (" . count($att) . '): ' . implode(', ', $att) . ($abs ? "\nAbsent (" . count($abs) . '): ' . implode(', ', $abs) : '');
    foreach (['discussion' => 'Discussion', 'decisions' => 'Decisions', 'actions' => 'Action items (who, what, by when)'] as $k => $l) {
        if (trim((string) ($mom[$k] ?? '')) !== '') {
            $t .= "\n\n" . $l . ":\n" . trim($mom[$k]);
        }
    }
    $host = preg_replace('/[^A-Za-z0-9.:-]/', '', (string) ($_SERVER['HTTP_HOST'] ?? 'flowsuit.net'));
    return $t . "\n\nPrintable copy: https://" . $host . erp_slot_base() . '/chat/api/mom/' . (int) $g['id'];
}

// The printable minutes (members of the meeting's chat and admins).
function chat_mom_page(int $id, array $me): void
{
    $g = chat_meet_get($id);
    if (!$g || $g['mom'] === '' || !chat_mom_can((int) $me['id'], (bool) $me['is_admin'], $g)) {
        http_response_code(404);
        exit('Not found');
    }
    $names = chat_names();
    $mom = json_decode($g['mom'], true) ?: [];
    $h = fn($s) => htmlspecialchars((string) $s, ENT_QUOTES);
    $list = fn(array $ids) => $h(implode(', ', array_map(fn($i) => $names[$i] ?? '?', $ids)) ?: '—');
    $blk = fn($k, $l) => trim((string) ($mom[$k] ?? '')) === '' ? '' : '<h2>' . $l . '</h2><p>' . nl2br($h(trim($mom[$k]))) . '</p>';
    header('Content-Type: text/html; charset=utf-8');
    header('Cache-Control: no-store');
    echo '<!doctype html><html><head><meta charset="utf-8"><title>Minutes: ' . $h($g['title']) . '</title><style>'
        . 'body{font:14px/1.5 "Segoe UI",Arial,sans-serif;color:#111;max-width:800px;margin:30px auto;padding:0 20px}h1{font-size:22px;margin:0 0 4px}'
        . 'h2{font-size:15px;margin:18px 0 4px;border-bottom:1px solid #ccc;padding-bottom:2px}table{border-collapse:collapse;width:100%}td{padding:4px 8px;border:1px solid #ccc;vertical-align:top}'
        . 'td:first-child{width:170px;font-weight:600;background:#f5f7fa}.bar{margin-bottom:16px}@media print{.bar{display:none}}</style></head><body>'
        . '<div class="bar"><button onclick="print()">Print / Save as PDF</button></div><h1>Minutes of meeting</h1><table>'
        . '<tr><td>Meeting</td><td>' . $h($g['title']) . '</td></tr><tr><td>Date and time</td><td>' . $h(chat_meet_when($g)) . '</td></tr>'
        . '<tr><td>Scheduled by</td><td>' . $h($names[$g['created_by']] ?? '') . '</td></tr><tr><td>Attended</td><td>' . $list($mom['attended'] ?? []) . '</td></tr>'
        . '<tr><td>Absent</td><td>' . $list($mom['absent'] ?? []) . '</td></tr><tr><td>Minutes written by</td><td>' . $h(($names[$mom['by'] ?? 0] ?? '') . ', ' . ($mom['at'] ?? '')) . '</td></tr></table>'
        . $blk('discussion', 'Discussion') . $blk('decisions', 'Decisions') . $blk('actions', 'Action items (who, what, by when)') . '</body></html>';
    exit;
}

// The Group GM Finance (Users and access › HSEC voucher role) receives every minutes of meeting.
function chat_mom_readers(): array
{
    return array_map('intval', erp_db()->query("SELECT id FROM users WHERE active = 1 AND hsec_jv = 'gmf'")->fetchAll(PDO::FETCH_COLUMN));
}

function chat_mom_reader(int $uid): bool
{
    return in_array($uid, chat_mom_readers(), true);
}

// Who may read the minutes: the Group GM Finance, the person who scheduled the meeting or wrote the minutes, admins.
function chat_mom_can(int $uid, bool $admin, array $g): bool
{
    $mom = json_decode((string) $g['mom'], true) ?: [];
    return $admin || chat_mom_reader($uid) || (int) $g['created_by'] === $uid || (int) ($mom['by'] ?? 0) === $uid;
}

function chat_meet_get(int $id): ?array
{
    static $cache = [];
    if (!array_key_exists($id, $cache)) {
        $st = erp_db()->prepare('SELECT * FROM chat_meetings WHERE id = ?');
        $st->execute([$id]);
        $cache[$id] = $st->fetch() ?: null;
    }
    return $cache[$id];
}

function chat_meet_when(array $g): string
{
    $t = strtotime($g['starts_at']);
    return date('D j M Y, g:i A', $t) . ' (' . (int) $g['minutes'] . ' min)';
}

// Ten minutes before a meeting, FlowSuit ERP posts a reminder with the Join link in its chat (once).
function chat_meet_remind(): void
{
    $db = erp_db();
    $st = $db->prepare('SELECT * FROM chat_meetings WHERE reminded = 0 AND cancelled_at IS NULL AND starts_at <= ? AND starts_at >= ?');
    $st->execute([date('Y-m-d H:i', time() + 600), date('Y-m-d H:i', time() - 1800)]);
    foreach ($st->fetchAll() as $g) {
        $up = $db->prepare('UPDATE chat_meetings SET reminded = 1 WHERE id = ? AND reminded = 0');
        $up->execute([$g['id']]);
        if ($up->rowCount() !== 1) {
            continue; // another request posted it
        }
        $mins = max(0, (int) ceil((strtotime($g['starts_at']) - time()) / 60));
        $db->prepare('INSERT INTO chat_messages (room_id, user_id, body, created_at, meet_id) VALUES (?, 0, ?, ?, ?)')
            ->execute([$g['room_id'], '⏰ ' . ($mins ? 'Starts in ' . $mins . ' minutes' : 'Starting now') . ': ' . $g['title'] . "\nJoin: " . $g['link'], erp_now(), $g['id']]);
    }
}

// The system the page is in ('hsec', 'taj'), or '' on plain ERP pages, where every chat and person shows.
function chat_sys(): string
{
    $s = (string) ($_SERVER['HTTP_X_FS_SYS'] ?? '');
    return in_array($s, ['hsec', 'taj'], true) ? $s : '';
}

// Whether a chat shows in the system the page is in (hassan, 2026-10-30: TAJ shows only TAJ chats and people).
// A chat started in a system shows only there; an older chat shows where everyone else in it has access;
// the Attendance chat shows everywhere.
function chat_room_shows(array $r, array $members, int $uid): bool
{
    $sys = chat_sys();
    if ($sys === '' || $r['kind'] === 'system') {
        return true;
    }
    if ((string) $r['sys'] !== '') {
        return $r['sys'] === $sys;
    }
    // Chat was used in HSEC before TAJ had it, so an older chat whose people all have HSEC access belongs to HSEC
    // (hassan, 2026-10-30: "staff chat should also be seprated").
    $others = array_diff($members, [$uid]);
    $all = fn(string $module) => !array_diff($others, array_keys(chat_people_in($module)));
    return $sys === 'hsec' ? $all('hsec') : $all('receivables') && !$all('hsec');
}

function chat_files_dir(): string
{
    $dir = erp_data_dir() . '/chat-files';
    if (!is_dir($dir)) {
        mkdir($dir, 0700, true);
    }
    return $dir;
}

// What chat.js needs on the page.
function chat_inject(array $me, string $system = 'erp'): string
{
    if ($me['must_change']) {
        return '';
    }
    $flags = JSON_HEX_TAG | JSON_HEX_AMP | JSON_HEX_APOS | JSON_HEX_QUOT | JSON_UNESCAPED_SLASHES;
    // Calls connect directly between browsers; a TURN relay (optional, in ~/flowsuit-secrets.php) helps on strict mobile networks.
    $ice = [['urls' => ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302']]];
    if ($turn = erp_secret('turn_url')) {
        $ice[] = ['urls' => array_map('trim', explode(',', $turn)), 'username' => (string) erp_secret('turn_user'), 'credential' => (string) erp_secret('turn_pass')];
    }
    $cfg = ['api' => '/erp/chat/api', 'sys' => $system, 'csrf' => $_SESSION['csrf'], 'uid' => (int) $me['id'], 'admin' => (bool) $me['is_admin'], 'max' => CHAT_MAX_FILE, 'ice' => $ice];
    $idle = ['ping' => '/erp/ping', 'out' => '/erp/timeout', 'limit' => ERP_SESSION_IDLE, 'slot' => erp_slot(), 'save' => '/erp/resume', 'csrf' => $_SESSION['csrf']];
    return '<script>window.FS_IDLE=' . json_encode($idle, $flags) . ";\n" . file_get_contents(__DIR__ . '/idle.js') . '</script>'
        . '<style>' . file_get_contents(__DIR__ . '/chat.css') . '</style><script>window.FS_CHAT=' . json_encode($cfg, $flags) . ";\n"
        . file_get_contents(__DIR__ . '/chat.js') . '</script>' . att_inject($me, $system) . help_inject($system)
        . ($me['is_admin'] ? '' : '<script>' . file_get_contents(__DIR__ . '/nosource.js') . '</script>');
}

function chat_json($data, int $status = 200): void
{
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

function chat_member(int $room, int $uid): bool
{
    $st = erp_db()->prepare('SELECT 1 FROM chat_members WHERE room_id = ? AND user_id = ?');
    $st->execute([$room, $uid]);
    return (bool) $st->fetchColumn();
}

function chat_names(): array
{
    return array_column(erp_db()->query('SELECT id, name FROM users')->fetchAll(), 'name', 'id');
}

// Who can be picked for a new chat or group: inside HSEC ERP the people with HSEC access, inside TAJ the people with
// TAJ Receivables access, and admins (hassan, 2026-10-29 and 2026-10-30: "as now i moved in taj so only taj people
// should be shown"). Elsewhere in the ERP, everyone active. The page says which system it is in (X-FS-Sys).
// Chats already started stay as they are.
function chat_people(): array
{
    return chat_people_in(['hsec' => 'hsec', 'taj' => 'receivables'][chat_sys()] ?? null);
}

// Active people with access to a module (and admins), or everyone active when no module is given.
function chat_people_in(?string $module): array
{
    static $cache = [];
    $out = &$cache[(string) $module];
    if ($out === null) {
        $out = [];
        $st = erp_db()->prepare('SELECT id, name FROM users u WHERE active = 1'
            . ($module ? ' AND (is_admin = 1 OR EXISTS (SELECT 1 FROM access a WHERE a.user_id = u.id AND a.module = ? AND a.level IN (\'view\', \'edit\')))' : '')
            . ' ORDER BY name COLLATE NOCASE');
        $st->execute($module ? [$module] : []);
        foreach ($st as $p) {
            $out[(int) $p['id']] = $p;
        }
    }
    return $out;
}

// A message as the chat window shows it. Deleted text is only kept for the Chat log.
function chat_out(array $m, array $names, bool $withDeleted = false): array
{
    $file = null;
    if ($m['file_id'] && (!$m['deleted_at'] || $withDeleted)) {
        $ext = strtolower(pathinfo($m['fname'], PATHINFO_EXTENSION));
        $file = ['id' => (int) $m['file_id'], 'name' => $m['fname'], 'size' => (int) $m['fsize'], 'image' => isset(CHAT_IMAGES[$ext]),
            'audio' => isset(CHAT_AUDIO[$ext])];
    }
    $meet = !empty($m['meet_id']) && ($g = chat_meet_get((int) $m['meet_id'])) ? chat_meet_out($g, $names) : null;
    return ['meet' => $meet, 'id' => (int) $m['id'], 'room' => (int) $m['room_id'], 'uid' => (int) $m['user_id'], 'name' => (int) $m['user_id'] === 0 ? 'FlowSuit ERP' : ($names[$m['user_id']] ?? 'Removed user'),
        'body' => $m['deleted_at'] && !$withDeleted ? '' : $m['body'], 'file' => $file, 'at' => $m['created_at'], 'del' => (bool) $m['deleted_at']];
}

const CHAT_MSG_SQL = 'SELECT m.*, f.name AS fname, f.size AS fsize FROM chat_messages m LEFT JOIN chat_files f ON f.id = m.file_id';

// The person's conversations, newest activity first, with unread counts.
function chat_rooms_for(int $uid, array $names): array
{
    $st = erp_db()->prepare('SELECT r.id, r.kind, r.name, r.sys, cm.last_read,
            (SELECT MAX(id) FROM chat_messages WHERE room_id = r.id) AS last_id,
            (SELECT COUNT(*) FROM chat_messages WHERE room_id = r.id AND id > cm.last_read AND user_id <> cm.user_id) AS unread
        FROM chat_rooms r JOIN chat_members cm ON cm.room_id = r.id AND cm.user_id = ? ORDER BY COALESCE(last_id, 0) DESC, r.id DESC');
    $st->execute([$uid]);
    $rooms = $st->fetchAll();
    $mem = erp_db()->prepare('SELECT user_id FROM chat_members WHERE room_id = ?');
    $seen = erp_db()->prepare('SELECT MIN(last_delivered) AS d, MIN(last_read) AS r FROM chat_members WHERE room_id = ? AND user_id <> ?');
    $last = erp_db()->prepare(CHAT_MSG_SQL . ' WHERE m.id = ?');
    $out = [];
    foreach ($rooms as $r) {
        $mem->execute([$r['id']]);
        $members = array_map('intval', $mem->fetchAll(PDO::FETCH_COLUMN));
        if (!chat_room_shows($r, $members, $uid)) {
            continue;
        }
        $name = $r['name'];
        if ($r['kind'] === 'dm') {
            $other = array_values(array_diff($members, [$uid]))[0] ?? $uid;
            $name = $names[$other] ?? 'Removed user';
        }
        $preview = null;
        if ($r['last_id']) {
            $last->execute([$r['last_id']]);
            $preview = chat_out($last->fetch(), $names);
        }
        $seen->execute([$r['id'], $uid]);
        $sr = $seen->fetch();
        $out[] = ['id' => (int) $r['id'], 'kind' => $r['kind'], 'name' => $name, 'members' => $members,
            'unread' => (int) $r['unread'], 'last' => $preview, 'seen' => ['d' => (int) $sr['d'], 'r' => max((int) $sr['r'], 0)]];
    }
    return $out;
}

function chat_api(string $sub): void
{
    $me = erp_user();
    if (!$me || $me['must_change']) {
        chat_json(['error' => 'Signed out'], 401);
    }
    $uid = (int) $me['id'];
    $db = erp_db();
    session_write_close(); // polling must not hold the session lock while other tabs load
    $post = $_SERVER['REQUEST_METHOD'] === 'POST';
    $in = $post && str_starts_with((string) ($_SERVER['CONTENT_TYPE'] ?? ''), 'application/json')
        ? (json_decode((string) file_get_contents('php://input'), true) ?: []) : $_POST;
    $names = chat_names();

    if ($sub === '/poll') {
        att_reminders_maybe();
        chat_meet_remind();
        // New messages in this person's conversations since the last poll; the first poll only learns where "now" is.
        $after = (int) ($_GET['after'] ?? 0);
        $max = (int) $db->query('SELECT COALESCE(MAX(id), 0) FROM chat_messages')->fetchColumn();
        $msgs = [];
        if ($after > 0) {
            $st = $db->prepare(CHAT_MSG_SQL . ' JOIN chat_members cm ON cm.room_id = m.room_id AND cm.user_id = ? WHERE m.id > ? ORDER BY m.id LIMIT 300');
            $st->execute([$uid, $after]);
            $msgs = array_map(fn($m) => chat_out($m, $names), $st->fetchAll());
            // Deletions since the last poll, so open windows hide them too.
            $st = $db->prepare(CHAT_MSG_SQL . ' JOIN chat_members cm ON cm.room_id = m.room_id AND cm.user_id = ? WHERE m.deleted_at >= ? AND m.id <= ?');
            $st->execute([$uid, date('Y-m-d H:i:s', time() - 60), $after]);
            foreach ($st->fetchAll() as $m) {
                $msgs[] = chat_out($m, $names);
            }
        }
        // Everything in this person's chats has now reached their ERP ("delivered").
        // Written only when something new arrived, since a write locks the database for every other request.
        $lag = $db->prepare('SELECT 1 FROM chat_members WHERE user_id = ? AND last_delivered < (SELECT COALESCE(MAX(id), 0) FROM chat_messages WHERE room_id = chat_members.room_id) LIMIT 1');
        $lag->execute([$uid]);
        if ($lag->fetchColumn()) {
            $db->prepare('UPDATE chat_members SET last_delivered = (SELECT COALESCE(MAX(id), 0) FROM chat_messages WHERE room_id = chat_members.room_id) WHERE user_id = ?')
                ->execute([$uid]);
        }
        $people = chat_people();
        $rooms = chat_rooms_for($uid, $names);
        // messages in chats that belong to the other system do not ring or show here
        $shown = array_flip(array_column($rooms, 'id'));
        $msgs = array_values(array_filter($msgs, fn($m) => isset($shown[$m['room']])));
        chat_json(['max' => $max, 'msgs' => $msgs, 'rooms' => $rooms,
            'people' => array_values(array_filter(array_map(fn($p) => ['id' => (int) $p['id'], 'name' => $p['name']], $people), fn($p) => $p['id'] !== $uid))]);
    }

    if ($sub === '/history') {
        $room = (int) ($_GET['room'] ?? 0);
        if (!chat_member($room, $uid)) {
            chat_json(['error' => 'Not in this chat'], 403);
        }
        $before = (int) ($_GET['before'] ?? 0) ?: PHP_INT_MAX;
        $st = $db->prepare(CHAT_MSG_SQL . ' WHERE m.room_id = ? AND m.id < ? ORDER BY m.id DESC LIMIT 60');
        $st->execute([$room, $before]);
        chat_json(['msgs' => array_reverse(array_map(fn($m) => chat_out($m, $names), $st->fetchAll()))]);
    }

    if ($sub === '/sig') {
        // Call set-up messages for this person, polled every few seconds so a call rings quickly.
        $after = (int) ($_GET['after'] ?? -1);
        if ($after < 0) { // first look: only learn where "now" is, so old signals are never replayed
            chat_json(['last' => (int) $db->query('SELECT COALESCE(MAX(id), 0) FROM chat_signals')->fetchColumn(), 'sigs' => []]);
        }
        $st = $db->prepare('SELECT * FROM chat_signals WHERE to_user = ? AND id > ? ORDER BY id');
        $st->execute([$uid, $after]);
        $sigs = array_map(fn($g) => ['id' => (int) $g['id'], 'room' => (int) $g['room_id'], 'from' => (int) $g['from_user'], 'name' => $names[$g['from_user']] ?? '',
            'call' => $g['call'], 'kind' => $g['kind'], 'payload' => $g['payload']], $st->fetchAll());
        chat_json(['last' => $sigs ? end($sigs)['id'] : $after, 'sigs' => $sigs]);
    }

    if ($sub === '/meetings') {
        // Meetings in this person's chats (shown in this system): upcoming first, then the last 30 days.
        $rooms = array_column(chat_rooms_for($uid, $names), null, 'id');
        $st = $db->prepare('SELECT g.* FROM chat_meetings g JOIN chat_members cm ON cm.room_id = g.room_id AND cm.user_id = ? WHERE g.starts_at >= ? ORDER BY g.starts_at');
        $st->execute([$uid, date('Y-m-d H:i', time() - 30 * 86400)]);
        $out = [];
        foreach ($st->fetchAll() as $g) {
            if (isset($rooms[$g['room_id']])) {
                $o = chat_meet_out($g, $names);
                $o['roomName'] = $rooms[$g['room_id']]['name'];
                $o['people'] = count($rooms[$g['room_id']]['members']);
                $out[] = $o;
            }
        }
        chat_json(['meetings' => $out, 'now' => date('Y-m-d H:i'), 'zoom' => function_exists('zoom_ready') && zoom_ready()]);
    }

    if (preg_match('#^/mom/(\d+)$#', $sub, $m)) {
        chat_mom_page((int) $m[1], $me);
    }

    if (preg_match('#^/file/(\d+)$#', $sub, $m)) {
        chat_send_file((int) $m[1], $me);
    }

    if (!$post) {
        chat_json(['error' => 'Not found'], 404);
    }

    if ($sub === '/open') {
        // A one-to-one chat with someone, created the first time.
        $other = (int) ($in['user'] ?? 0);
        if ($other === $uid || !isset(chat_people()[$other])) {
            chat_json(['error' => 'Pick someone to chat with.'], 400);
        }
        // One chat per pair in each system; an older chat between the two is reused while it shows here.
        $sys = chat_sys();
        $pair = min($uid, $other) . '-' . max($uid, $other);
        $key = $sys === '' ? $pair : $sys . ':' . $pair;
        $st = $db->prepare('SELECT * FROM chat_rooms WHERE dm_key = ?');
        $st->execute([$key]);
        $found = $st->fetch();
        if (!$found && $sys !== '') {
            $st->execute([$pair]);
            $old = $st->fetch();
            $found = $old && chat_room_shows($old, [$uid, $other], $uid) ? $old : null;
        }
        $room = $found ? (int) $found['id'] : 0;
        if (!$room) {
            $db->beginTransaction();
            $db->prepare("INSERT INTO chat_rooms (kind, dm_key, sys, created_by, created_at) VALUES ('dm', ?, ?, ?, ?)")->execute([$key, $sys, $uid, erp_now()]);
            $room = (int) $db->lastInsertId();
            $add = $db->prepare('INSERT INTO chat_members (room_id, user_id) VALUES (?, ?)');
            $add->execute([$room, $uid]);
            $add->execute([$room, $other]);
            $db->commit();
        }
        chat_json(['room' => $room]);
    }

    if ($sub === '/group') {
        $name = trim(mb_substr((string) ($in['name'] ?? ''), 0, 60));
        $members = array_values(array_unique(array_filter(array_map('intval', (array) ($in['members'] ?? [])), fn($id) => isset(chat_people()[$id]) && $id !== $uid)));
        if ($name === '' || !$members) {
            chat_json(['error' => 'Give the group a name and pick at least one person.'], 400);
        }
        $db->beginTransaction();
        $db->prepare("INSERT INTO chat_rooms (kind, name, sys, created_by, created_at) VALUES ('group', ?, ?, ?, ?)")->execute([$name, chat_sys(), $uid, erp_now()]);
        $room = (int) $db->lastInsertId();
        $add = $db->prepare('INSERT INTO chat_members (room_id, user_id) VALUES (?, ?)');
        foreach (array_merge([$uid], $members) as $id) {
            $add->execute([$room, $id]);
        }
        $db->commit();
        chat_json(['room' => $room]);
    }

    if ($sub === '/meet') {
        $title = trim(mb_substr((string) ($in['title'] ?? ''), 0, 100));
        $starts = (string) ($in['starts'] ?? '');
        // the browser sends the moment it means (ts, seconds), so a laptop on another time zone still gets it right
        $t = (int) ($in['ts'] ?? 0) ?: (preg_match('/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}$/', $starts) ? strtotime(str_replace('T', ' ', $starts)) : false);
        $minutes = (int) ($in['minutes'] ?? 0);
        $link = trim((string) ($in['link'] ?? ''));
        $notes = trim(mb_substr((string) ($in['notes'] ?? ''), 0, 1000));
        if ($title === '') {
            chat_json(['error' => 'Give the meeting a title.'], 400);
        }
        if (!$t || $t < time() - 300) {
            chat_json(['error' => 'Pick a date and time that has not passed yet.'], 400);
        }
        if ($minutes < 5 || $minutes > 600) {
            chat_json(['error' => 'Pick how long the meeting is.'], 400);
        }
        $zoomId = '';
        if ($link === '' && function_exists('zoom_ready') && zoom_ready()) {
            // no link typed: the ERP makes the Zoom meeting (zoom.php)
            try {
                [$link, $zoomId] = zoom_create($title, $t, $minutes, $notes);
            } catch (Throwable $e) {
                chat_json(['error' => $e->getMessage() . ' You can also paste a link yourself.'], 400);
            }
        }
        if (!preg_match('#^https://[^\s<>"\']{4,500}$#', $link)) {
            chat_json(['error' => 'Paste the meeting link from Zoom or Google Meet (it starts with https://).'], 400);
        }
        $room = (int) ($in['room'] ?? 0);
        $db->beginTransaction();
        if ($room) {
            $st = $db->prepare('SELECT kind FROM chat_rooms WHERE id = ?');
            $st->execute([$room]);
            if (!chat_member($room, $uid) || $st->fetchColumn() === 'system') {
                $db->rollBack();
                if ($zoomId !== '') {
                    zoom_delete($zoomId);
                }
                chat_json(['error' => 'Pick the chat or the people to invite.'], 400);
            }
        } else {
            $members = array_values(array_unique(array_filter(array_map('intval', (array) ($in['members'] ?? [])), fn($id) => isset(chat_people()[$id]) && $id !== $uid)));
            if (!$members) {
                $db->rollBack();
                if ($zoomId !== '') {
                    zoom_delete($zoomId);
                }
                chat_json(['error' => 'Tick at least one person to invite.'], 400);
            }
            $db->prepare("INSERT INTO chat_rooms (kind, name, sys, created_by, created_at) VALUES ('group', ?, ?, ?, ?)")->execute([mb_substr('Meeting: ' . $title, 0, 60), chat_sys(), $uid, erp_now()]);
            $room = (int) $db->lastInsertId();
            $add = $db->prepare('INSERT INTO chat_members (room_id, user_id) VALUES (?, ?)');
            foreach (array_merge([$uid], $members) as $id) {
                $add->execute([$room, $id]);
            }
        }
        $at = date('Y-m-d H:i', $t);
        $db->prepare('INSERT INTO chat_meetings (room_id, title, starts_at, minutes, link, notes, created_by, created_at, reminded, zoom_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
            ->execute([$room, $title, $at, $minutes, $link, $notes, $uid, erp_now(), $t <= time() + 600 ? 1 : 0, $zoomId]);
        $mid = (int) $db->lastInsertId();
        $g = ['starts_at' => $at, 'minutes' => $minutes];
        $db->prepare('INSERT INTO chat_messages (room_id, user_id, body, created_at, meet_id) VALUES (?, ?, ?, ?, ?)')
            ->execute([$room, $uid, '📅 Meeting: ' . $title . "\n" . chat_meet_when($g) . "\nJoin: " . $link . ($notes !== '' ? "\n" . $notes : ''), erp_now(), $mid]);
        $db->commit();
        chat_json(['room' => $room, 'meeting' => $mid]);
    }

    $room = (int) ($in['room'] ?? 0);
    if (!chat_member($room, $uid)) {
        chat_json(['error' => 'Not in this chat'], 403);
    }

    if ($sub === '/minutes') {
        // After the meeting: the person who scheduled it (or an admin) writes the minutes; they go to the meeting's
        // chat and, one to one, to the Group GM Finance.
        $g = chat_meet_get((int) ($in['id'] ?? 0));
        if (!$g || (int) $g['room_id'] !== $room || $g['cancelled_at']) {
            chat_json(['error' => 'That meeting is not there any more.'], 400);
        }
        if ((int) $g['created_by'] !== $uid && !$me['is_admin']) {
            chat_json(['error' => 'Only ' . ($names[$g['created_by']] ?? 'the person who scheduled it') . ' or an admin can write the minutes.'], 403);
        }
        if (strtotime($g['starts_at']) > time()) {
            chat_json(['error' => 'Minutes can be written once the meeting has started.'], 400);
        }
        $ids = array_column(chat_meet_people($room, $names), 0);
        $att = array_values(array_intersect($ids, array_map('intval', (array) ($in['attended'] ?? []))));
        $mom = ['attended' => $att, 'absent' => array_values(array_diff($ids, $att)), 'by' => $uid, 'at' => erp_now()];
        foreach (['discussion', 'decisions', 'actions'] as $k) {
            $mom[$k] = trim(mb_substr((string) ($in[$k] ?? ''), 0, 6000));
        }
        if ($mom['discussion'] === '' && $mom['decisions'] === '' && $mom['actions'] === '') {
            chat_json(['error' => 'Write the discussion, decisions or action items.'], 400);
        }
        $again = $g['mom'] !== '';
        $db->beginTransaction();
        $db->prepare('UPDATE chat_meetings SET mom = ? WHERE id = ?')->execute([json_encode($mom, JSON_UNESCAPED_UNICODE), $g['id']]);
        $text = ($again ? "(Corrected)\n" : '') . chat_mom_text($g, $mom, $names);
        // only the Group GM Finance gets them (hassan, 2026-12-28: "personally only to the GM Finance"), not the meeting chat
        $put = $db->prepare('INSERT INTO chat_messages (room_id, user_id, body, created_at) VALUES (?, ?, ?, ?)');
        $sent = [];
        foreach (chat_mom_readers() as $gm) {
            if ($gm === $uid) {
                continue;
            }
            // their one-to-one chat with the writer (created if needed), in HSEC
            $pair = min($uid, $gm) . '-' . max($uid, $gm);
            $st = $db->prepare('SELECT id FROM chat_rooms WHERE dm_key IN (?, ?) ORDER BY dm_key = ? DESC LIMIT 1');
            $st->execute(['hsec:' . $pair, $pair, 'hsec:' . $pair]);
            $dm = (int) $st->fetchColumn();
            if (!$dm) {
                $db->prepare("INSERT INTO chat_rooms (kind, dm_key, sys, created_by, created_at) VALUES ('dm', ?, 'hsec', ?, ?)")->execute(['hsec:' . $pair, $uid, erp_now()]);
                $dm = (int) $db->lastInsertId();
                $add = $db->prepare('INSERT INTO chat_members (room_id, user_id) VALUES (?, ?)');
                $add->execute([$dm, $uid]);
                $add->execute([$dm, $gm]);
            }
            $put->execute([$dm, $uid, $text, erp_now()]);
            $sent[] = $names[$gm] ?? '';
        }
        $db->commit();
        chat_json(['ok' => true, 'sentTo' => $sent]);
    }

    if ($sub === '/meetcancel') {
        // The person who scheduled it, or an admin; the chat is told.
        $g = chat_meet_get((int) ($in['id'] ?? 0));
        if (!$g || (int) $g['room_id'] !== $room || $g['cancelled_at']) {
            chat_json(['error' => 'That meeting is not there any more.'], 400);
        }
        if ((int) $g['created_by'] !== $uid && !$me['is_admin']) {
            chat_json(['error' => 'Only ' . ($names[$g['created_by']] ?? 'the person who scheduled it') . ' or an admin can cancel this meeting.'], 403);
        }
        $db->prepare('UPDATE chat_meetings SET cancelled_at = ? WHERE id = ?')->execute([erp_now(), $g['id']]);
        if (($g['zoom_id'] ?? '') !== '' && function_exists('zoom_delete')) {
            zoom_delete($g['zoom_id']);   // the Zoom meeting goes too
        }
        $db->prepare('INSERT INTO chat_messages (room_id, user_id, body, created_at) VALUES (?, ?, ?, ?)')
            ->execute([$room, $uid, '❌ Meeting cancelled: ' . $g['title'] . "\n" . chat_meet_when($g), erp_now()]);
        chat_json(['ok' => true]);
    }

    if ($sub === '/send') {
        $st = $db->prepare('SELECT kind FROM chat_rooms WHERE id = ?');
        $st->execute([$room]);
        if ($st->fetchColumn() === 'system') {
            chat_json(['error' => 'This chat only shows messages from the ERP.'], 400);
        }
        $body = trim(mb_substr((string) ($in['body'] ?? ''), 0, 4000));
        $fileId = null;
        if (!empty($_FILES['file']) && $_FILES['file']['error'] !== UPLOAD_ERR_NO_FILE) {
            $f = $_FILES['file'];
            if ($f['error'] === UPLOAD_ERR_INI_SIZE || $f['error'] === UPLOAD_ERR_FORM_SIZE || $f['size'] > CHAT_MAX_FILE) {
                chat_json(['error' => 'That file is too big. The limit is ' . (CHAT_MAX_FILE >> 20) . ' MB.'], 400);
            }
            if ($f['error'] !== UPLOAD_ERR_OK || !is_uploaded_file($f['tmp_name'])) {
                chat_json(['error' => 'The file did not upload. Try again.'], 400);
            }
            $fname = mb_substr(preg_replace('/[\x00-\x1f"\\\\\/]/u', '', basename((string) $f['name'])) ?: 'file', -120);
            if (in_array(strtolower(pathinfo($fname, PATHINFO_EXTENSION)), CHAT_BLOCKED, true)) {
                chat_json(['error' => 'Programs and web pages cannot be sent in the chat. Zip the file first if it is safe.'], 400);
            }
            $stored = bin2hex(random_bytes(16));
            if (!move_uploaded_file($f['tmp_name'], chat_files_dir() . '/' . $stored)) {
                chat_json(['error' => 'The server could not save the file.'], 500);
            }
            $db->prepare('INSERT INTO chat_files (name, size, stored, uploaded_by, created_at) VALUES (?, ?, ?, ?, ?)')
                ->execute([$fname, (int) $f['size'], $stored, $uid, erp_now()]);
            $fileId = (int) $db->lastInsertId();
        }
        if ($body === '' && !$fileId) {
            chat_json(['error' => 'Type a message or attach a file.'], 400);
        }
        $db->prepare('INSERT INTO chat_messages (room_id, user_id, body, file_id, created_at) VALUES (?, ?, ?, ?, ?)')
            ->execute([$room, $uid, $body, $fileId, erp_now()]);
        $id = (int) $db->lastInsertId();
        $db->prepare('UPDATE chat_members SET last_read = ? WHERE room_id = ? AND user_id = ?')->execute([$id, $room, $uid]);
        $st = $db->prepare(CHAT_MSG_SQL . ' WHERE m.id = ?');
        $st->execute([$id]);
        chat_json(['msg' => chat_out($st->fetch(), $names)]);
    }

    if ($sub === '/signal') {
        // Calls are one-to-one only: the signal goes to the other person in this chat.
        $st = $db->prepare("SELECT cm.user_id FROM chat_members cm JOIN chat_rooms r ON r.id = cm.room_id AND r.kind = 'dm' WHERE cm.room_id = ? AND cm.user_id <> ?");
        $st->execute([$room, $uid]);
        $to = (int) $st->fetchColumn();
        $kind = (string) ($in['kind'] ?? '');
        if (!$to || !in_array($kind, ['ring', 'accept', 'decline', 'busy', 'offer', 'answer', 'ice', 'hangup'], true)) {
            chat_json(['error' => 'Calls work in one-to-one chats only.'], 400);
        }
        // old call set-up messages are cleared here, when a call is made, so the frequent /sig polls only read
        $db->prepare('DELETE FROM chat_signals WHERE at < ?')->execute([time() - 120]);
        $db->prepare('INSERT INTO chat_signals (room_id, from_user, to_user, call, kind, payload, at) VALUES (?, ?, ?, ?, ?, ?, ?)')
            ->execute([$room, $uid, $to, mb_substr((string) ($in['call'] ?? ''), 0, 40), $kind, mb_substr((string) ($in['payload'] ?? ''), 0, 20000), time()]);
        chat_json(['ok' => true]);
    }

    if ($sub === '/read') {
        $db->prepare('UPDATE chat_members SET last_read = MAX(last_read, ?) WHERE room_id = ? AND user_id = ?')
            ->execute([(int) ($in['upto'] ?? 0), $room, $uid]);
        chat_json(['ok' => true]);
    }

    if ($sub === '/delete') {
        // Only your own messages, and only hidden: the Chat log keeps the original.
        $db->prepare('UPDATE chat_messages SET deleted_at = ? WHERE id = ? AND room_id = ? AND user_id = ? AND deleted_at IS NULL')
            ->execute([erp_now(), (int) ($in['id'] ?? 0), $room, $uid]);
        chat_json(['ok' => true]);
    }

    chat_json(['error' => 'Not found'], 404);
}

// Members of the chat can open its files; admins can open every file (from the Chat log).
function chat_send_file(int $id, array $me): void
{
    $st = erp_db()->prepare('SELECT f.*, m.room_id, m.deleted_at FROM chat_files f JOIN chat_messages m ON m.file_id = f.id WHERE f.id = ?');
    $st->execute([$id]);
    $f = $st->fetch();
    if (!$f || (!$me['is_admin'] && ($f['deleted_at'] || !chat_member((int) $f['room_id'], (int) $me['id'])))) {
        chat_json(['error' => 'File not found'], 404);
    }
    $path = chat_files_dir() . '/' . $f['stored'];
    if (!is_file($path)) {
        chat_json(['error' => 'File not found'], 404);
    }
    $ext = strtolower(pathinfo($f['name'], PATHINFO_EXTENSION));
    $types = CHAT_IMAGES + CHAT_AUDIO;
    $inline = isset($types[$ext]) && empty($_GET['dl']);
    header('Content-Type: ' . ($inline ? $types[$ext] : 'application/octet-stream'));
    header('X-Content-Type-Options: nosniff');
    header("Content-Security-Policy: default-src 'none'; sandbox");
    header('Content-Disposition: ' . ($inline ? 'inline' : 'attachment') . "; filename*=UTF-8''" . rawurlencode($f['name']));
    header('Content-Length: ' . filesize($path));
    header('Cache-Control: private, max-age=86400');
    readfile($path);
    exit;
}

// Admin: every conversation, including deleted messages, with a CSV download.
function chat_log_page(): void
{
    $me = erp_require_admin();
    $db = erp_db();
    $names = chat_names();
    $room = (int) ($_GET['room'] ?? 0);
    if ($room) {
        $st = $db->prepare('SELECT * FROM chat_rooms WHERE id = ?');
        $st->execute([$room]);
        $r = $st->fetch();
        if (!$r) {
            erp_render('notfound', [], 404);
            return;
        }
        $mem = $db->prepare('SELECT user_id FROM chat_members WHERE room_id = ?');
        $mem->execute([$room]);
        $members = array_map(fn($id) => $names[$id] ?? 'Removed user', $mem->fetchAll(PDO::FETCH_COLUMN));
        $st = $db->prepare(CHAT_MSG_SQL . ' WHERE m.room_id = ? ORDER BY m.id');
        $st->execute([$room]);
        $msgs = array_map(fn($m) => chat_out($m, $names, true) + ['deleted_at' => $m['deleted_at']], $st->fetchAll());
        $title = $r['kind'] === 'dm' ? implode(' and ', $members) : $r['name'];
        if (($_GET['csv'] ?? '') === '1') {
            header('Content-Type: text/csv; charset=utf-8');
            header('Content-Disposition: attachment; filename="chat-' . $room . '-' . date('Y-m-d') . '.csv"');
            $out = fopen('php://output', 'w');
            fwrite($out, "\xEF\xBB\xBF");
            fputcsv($out, ['Sent', 'From', 'Message', 'File', 'Deleted']);
            foreach ($msgs as $m) {
                fputcsv($out, array_map(fn($v) => preg_match('/^[=+\-@\t\r]/', (string) $v) ? "'" . $v : $v, // no spreadsheet formulas
                    [$m['at'], $m['name'], $m['body'], $m['file']['name'] ?? '', $m['deleted_at'] ?? '']));
            }
            exit;
        }
        erp_render('chat-log', ['me' => $me, 'room' => $r, 'roomTitle' => $title, 'members' => $members, 'msgs' => $msgs]);
        return;
    }
    $rooms = $db->query('SELECT r.*, (SELECT COUNT(*) FROM chat_messages WHERE room_id = r.id) AS n,
            (SELECT MAX(created_at) FROM chat_messages WHERE room_id = r.id) AS last_at
        FROM chat_rooms r ORDER BY COALESCE(last_at, r.created_at) DESC')->fetchAll();
    $mem = $db->prepare('SELECT user_id FROM chat_members WHERE room_id = ?');
    foreach ($rooms as &$r) {
        $mem->execute([$r['id']]);
        $r['members'] = array_map(fn($id) => $names[$id] ?? 'Removed user', $mem->fetchAll(PDO::FETCH_COLUMN));
    }
    unset($r);
    erp_render('chat-log', ['me' => $me, 'rooms' => $rooms]);
}
