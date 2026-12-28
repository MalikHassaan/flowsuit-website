<?php
// FlowSuit ERP: the customer app at flowsuit.net/erp.
// Users sign in, and each user only sees the modules an admin gave them access to.
// Data lives in an SQLite file outside the web root (~/flowsuit-data), never in the repository.

require_once __DIR__ . '/import.php';
require_once __DIR__ . '/taj-store.php';
require_once __DIR__ . '/hsec-store.php';
require_once __DIR__ . '/hsec-approvals.php';
require_once __DIR__ . '/hsec-att.php';
require_once __DIR__ . '/home.php';
require_once __DIR__ . '/hsec-qb.php';
require_once __DIR__ . '/hsec-atl.php';
require_once __DIR__ . '/hsec-atlst.php';
require_once __DIR__ . '/hsec-di.php';
require_once __DIR__ . '/hsec-mail.php';
require_once __DIR__ . '/land.php';
require_once __DIR__ . '/modusers.php';
require_once __DIR__ . '/backup.php';
require_once __DIR__ . '/auth.php';
require_once __DIR__ . '/chat.php';
require_once __DIR__ . '/zoom.php';
require_once __DIR__ . '/attendance.php';
require_once __DIR__ . '/help.php';
require_once __DIR__ . '/testenv.php';

// Signed out after 10 minutes with no mouse, keyboard or touch activity (hassan, 2026-10-31). idle.js pings the server
// while the person is active and sends them to /erp/timeout when the 10 minutes run out in every open tab.
const ERP_SESSION_IDLE = 600;           // seconds before an idle session signs out
const ERP_LOGIN_LIMIT = 8;              // failed logins per IP per 15 minutes
const ERP_ACCOUNT_LIMIT = 10;           // failed logins per account per 15 minutes, from any number of IPs
const ERP_MAX_UPLOAD = 8 * 1024 * 1024; // bytes

// Every module the ERP knows about. 'ready' modules have screens; the rest show "not set up yet".
function erp_modules(): array
{
    return [
        'receivables' => ['name' => 'TAJ Receivables', 'icon' => 'ledger', 'ready' => true, 'about' => 'TAJ Residencia receivable and recovery dashboards.', 'admin' => 'Admin of TAJ: file, audit trail, rules, hidden reports'],
        'hsec'        => ['name' => 'HSEC ERP', 'icon' => 'chart', 'ready' => true, 'about' => 'HSEC restructure finance ERP: vouchers, ledgers, payables, payroll and statements.', 'edit' => 'View and edit', 'admin' => 'Admin of HSEC: settings, approvals, file and imports'],
        'land'        => ['name' => 'Land Advances', 'icon' => 'map', 'ready' => true, 'about' => 'TAJ Residencia land purchases: dealers, deals, land, payments and transfers.', 'edit' => 'View and edit', 'admin' => 'Admin of Land: delete, load data, activity log'],
        'attendance'  => ['name' => 'Attendance', 'icon' => 'clock', 'ready' => true, 'about' => 'Check in and out, your month, leave and corrections. HR sees the whole team.',
                          'none' => 'Own attendance only', 'view' => 'See the whole team', 'edit' => 'HR: manage the team'],
        'reports'     => ['name' => 'Reports',     'icon' => 'sheet',  'ready' => true,  'about' => 'Upload Excel or CSV reports and share them with your team.'],
        'inventory'   => ['name' => 'Inventory',   'icon' => 'boxes',  'ready' => false, 'about' => 'Stock levels, purchases and reorder alerts.'],
        'finance'     => ['name' => 'Finance',     'icon' => 'chart',  'ready' => false, 'about' => 'Expenses, payables and cash flow.'],
        'sales'       => ['name' => 'Sales',       'icon' => 'cart',   'ready' => false, 'about' => 'Invoices, orders and customers.'],
    ];
}

// Modules that are switched on; the others stay hidden until they are built.
function erp_live_modules(): array
{
    return array_filter(erp_modules(), fn(array $m): bool => $m['ready']);
}

const ERP_CLIENT_NAME = 'TAJ Residencia'; // shown on the sign-in screens

// The systems a person can land on after signing in, in the order tried when none is picked for them.
const ERP_SYSTEMS = ['receivables' => 'TAJ Residencia: Receivable & Recovery ERP', 'hsec' => 'HSEC PVT. LTD: HSEC ERP', 'land' => 'TAJ Residencia: Land Advances'];

// 'admin' (hassan 2026-12-15): admin of one system only, offered on modules with an 'admin' label. Full ERP admin
// (Users and access, backups, every system) stays the Admin tick on the user.
const ERP_LEVELS = ['view' => 'View only', 'edit' => 'View and upload', 'admin' => 'Admin of this system'];

// What a level is called for one module (HSEC edits records rather than uploading files).
function erp_level_label(string $module, string $level): string
{
    return erp_modules()[$module][$level] ?? ERP_LEVELS[$level] ?? $level;
}

function erp_data_dir(): string
{
    // On the server this is ~/flowsuit-data, next to ~/flowsuit-app and ~/public_html.
    // The test site uses ~/flowsuit-test-data instead, filled with a copy of the live data the first time (testenv.php).
    static $dir = null;
    if ($dir !== null) {
        return $dir;
    }
    $d = dirname(__DIR__, 2) . (fs_is_test() ? '/flowsuit-test-data' : '/flowsuit-data');
    if (!is_dir($d)) {
        mkdir($d, 0700, true);
        file_put_contents($d . '/.htaccess', "Require all denied\n");
    }
    if (fs_is_test() && !is_file($d . '/erp.sqlite')) {
        erp_test_seed($d);
    }
    return $dir = $d;
}

function erp_db(): PDO
{
    static $db = null;
    if ($db) {
        return $db;
    }
    $db = new PDO('sqlite:' . erp_data_dir() . '/erp.sqlite');
    $db->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);
    $db->setAttribute(PDO::ATTR_DEFAULT_FETCH_MODE, PDO::FETCH_ASSOC);
    $db->exec('PRAGMA foreign_keys = ON');
    // Many requests share this file (chat and sync polls from every open page): wait for a lock instead of failing,
    // and let reads go on while one request writes (WAL). If the host's disk cannot do WAL, it stays as it was.
    $db->exec('PRAGMA busy_timeout = 5000');
    try {
        if (strtolower((string) $db->query('PRAGMA journal_mode = WAL')->fetchColumn()) === 'wal') {
            $db->exec('PRAGMA synchronous = NORMAL');
        }
    } catch (Throwable $e) {
    }
    $db->exec('CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE COLLATE NOCASE,
        password_hash TEXT NOT NULL, is_admin INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL, last_login TEXT)');
    $db->exec('CREATE TABLE IF NOT EXISTS access (
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, module TEXT NOT NULL,
        level TEXT NOT NULL, PRIMARY KEY (user_id, module))');
    $db->exec('CREATE TABLE IF NOT EXISTS reports (
        id INTEGER PRIMARY KEY, module TEXT NOT NULL, title TEXT NOT NULL, filename TEXT NOT NULL,
        columns TEXT NOT NULL, rows TEXT NOT NULL, row_count INTEGER NOT NULL,
        uploaded_by INTEGER REFERENCES users(id) ON DELETE SET NULL, uploaded_at TEXT NOT NULL)');
    $db->exec('CREATE TABLE IF NOT EXISTS login_attempts (ip TEXT NOT NULL, at INTEGER NOT NULL)');
    if (!in_array('email', array_column($db->query('PRAGMA table_info(login_attempts)')->fetchAll(), 'name'), true)) {
        $db->exec('ALTER TABLE login_attempts ADD COLUMN email TEXT');
    }
    // The system a user opens straight after signing in (empty: the first one they can open).
    if (!in_array('home', array_column($db->query('PRAGMA table_info(users)')->fetchAll(), 'name'), true)) {
        $db->exec("ALTER TABLE users ADD COLUMN home TEXT NOT NULL DEFAULT ''");
    }
    // The HSEC companies a user may see, comma separated (empty: all companies, with the consolidated view).
    if (!in_array('hsec_ents', array_column($db->query('PRAGMA table_info(users)')->fetchAll(), 'name'), true)) {
        $db->exec("ALTER TABLE users ADD COLUMN hsec_ents TEXT NOT NULL DEFAULT ''");
    }
    hsec_access_schema($db);
    erp_auth_schema($db);
    chat_schema($db);
    att_schema($db);
    return $db;
}

function erp_secret(string $key): ?string
{
    $file = dirname(__DIR__, 2) . '/flowsuit-secrets.php';
    if (is_file($file)) {
        $secrets = require $file;
        if (is_array($secrets) && !empty($secrets[$key])) {
            return (string) $secrets[$key];
        }
    }
    return null;
}

function erp_now(): string
{
    return date('Y-m-d H:i:s');
}

// ---- Several accounts in one browser (hassan, 2026-10-29) ----
// A tab can be signed in to another account without signing out the others, like Gmail: /erp/u/2/... to /erp/u/5/...
// is the same ERP with its own session and "remember me" cookies, scoped to that path, so each account's tabs keep
// their own sign-in and Sign out in one account leaves the others signed in. Pages served under /erp/u/N have
// every /erp link, form, redirect and API address rewritten to stay in that account, and show which account the
// tab is. "Use another account" in the name menu opens /erp/switch in a new tab, which picks a free number.

function erp_slot(?int $set = null): int
{
    static $slot = 1;
    if ($set !== null) {
        $slot = $set;
    }
    return $slot;
}

function erp_slot_base(): string
{
    return '/erp' . (fs_is_test() ? '/test' : '') . (erp_slot() > 1 ? '/u/' . erp_slot() : '');
}

// /erp addresses in a page, script or JSON (also written as \/erp) moved under this tab's account.
function erp_slot_rewrite(string $s): string
{
    $b = erp_slot_base();
    if ($b === '/erp') {
        return $s;
    }
    $s = preg_replace('#(?<=["\'(=\s,:])/erp(?!/u/)(?!/test(?=[/"\'?\#\s)<\\\\]))(?=[/"\'?\#\s)<\\\\])#', $b, $s);
    return preg_replace('#(?<=["\'])\\\\/erp(?!\\\\/u\\\\/)(?!\\\\/test(?=\\\\/|["\'?]))(?=\\\\/|["\'?])#', str_replace('/', '\\/', $b), $s);
}

// A whole HTML page for an account tab: addresses rewritten and the account shown on screen.
function erp_slot_html(string $html): string
{
    $html = erp_slot_rewrite($html);
    if (erp_slot() < 2) {
        return $html;
    }
    try {
        $u = erp_user();
    } catch (Throwable $e) {
        $u = null;
    }
    $flags = JSON_HEX_TAG | JSON_HEX_AMP | JSON_HEX_APOS | JSON_HEX_QUOT;
    $tag = '<script>(function(){var n=' . erp_slot() . ',who=' . json_encode($u ? $u['name'] : null, $flags) . ',k="fs-accounts",a={};'
        . 'try{a=JSON.parse(localStorage.getItem(k)||"{}")||{};}catch(e){}if(who){a[n]={name:who,at:Date.now()};}else{delete a[n];}'
        . 'try{localStorage.setItem(k,JSON.stringify(a));}catch(e){}'
        . 'var t=function(){if(!who)return;if(document.title.indexOf(who)<0)document.title=who+" · "+document.title;};t();setTimeout(t,1500);setTimeout(t,6000);'
        . 'function put(){if(!document.body||document.getElementById("fs-acct-tag"))return;var d=document.createElement("div");d.id="fs-acct-tag";'
        . 'd.title=who?"This tab is signed in as "+who+" (account "+n+"). Other tabs keep their own sign-in.":"";'
        . 'd.textContent=who?"Account "+n+": "+who:"Account "+n+": sign in. Your other tabs stay signed in.";'
        . 'd.style.cssText="position:fixed;left:50%;bottom:10px;transform:translateX(-50%);z-index:2147483000;padding:4px 12px;border-radius:999px;background:#b45309;color:#fff;font:600 12px system-ui,sans-serif;box-shadow:0 4px 14px rgba(0,0,0,.25);pointer-events:none";'
        . 'document.body.appendChild(d);var b=document.createElement("div");b.style.cssText="position:fixed;left:0;right:0;top:0;height:3px;background:#b45309;z-index:2147483000;pointer-events:none";document.body.appendChild(b);}'
        . 'if(document.body)put();else addEventListener("DOMContentLoaded",put);})();</script>';
    // Added at the very end: apps carry "</body>" inside their own scripts, so that text is not a safe place.
    return $html . $tag;
}

// Sends a big app page (TAJ, HSEC: about 2 MB). The browser keeps its copy and asks again on every visit: when nothing
// changed (same app file, same scripts, same person's settings) the server answers "not modified" and nothing is
// downloaded. Otherwise it is sent compressed (about 4x smaller; some hosts cut off large PHP responses), and the
// compressed copy is kept on the server so the same page is not compressed again for every visit.
function erp_send_page(string $html): void
{
    $html = erp_test_mark($html);
    $tag = '"' . md5($html) . '"';
    header('Content-Type: text/html; charset=utf-8');
    header_remove('Pragma');
    header_remove('Expires');
    header('Cache-Control: private, no-cache');
    header('Vary: Accept-Encoding');
    header('ETag: ' . $tag);
    if (trim((string) ($_SERVER['HTTP_IF_NONE_MATCH'] ?? '')) === $tag) {
        http_response_code(304);
        return;
    }
    if (function_exists('gzencode') && stripos($_SERVER['HTTP_ACCEPT_ENCODING'] ?? '', 'gzip') !== false) {
        ini_set('zlib.output_compression', '0');
        $dir = erp_data_dir() . '/page-cache';
        $file = $dir . '/' . trim($tag, '"') . '.gz';
        $gz = is_file($file) ? (string) file_get_contents($file) : '';
        if ($gz === '') {
            $gz = gzencode($html, 6);
            if (!is_dir($dir)) {
                @mkdir($dir, 0700, true);
            }
            @file_put_contents($file, $gz, LOCK_EX);
            // keep the newest 30 pages
            $old = glob($dir . '/*.gz') ?: [];
            if (count($old) > 30) {
                usort($old, fn($a, $b) => filemtime($a) <=> filemtime($b));
                foreach (array_slice($old, 0, count($old) - 30) as $f) {
                    @unlink($f);
                }
            }
        }
        $html = $gz;
        header('Content-Encoding: gzip');
    }
    header('Content-Length: ' . strlen($html));
    echo $html;
}

// Output filter for account tabs. Files and responses that set their own length or encoding are left alone
// (the pages among them are rewritten before they are compressed).
function erp_slot_output(string $buf): string
{
    $type = 'text/html';
    foreach (headers_list() as $h) {
        if (stripos($h, 'Content-Length:') === 0 || stripos($h, 'Content-Encoding:') === 0) {
            return $buf;
        }
        if (stripos($h, 'Content-Type:') === 0) {
            $type = strtolower(trim(substr($h, 13)));
        }
    }
    if (str_starts_with($type, 'text/html')) {
        return stripos($buf, '<html') !== false || stripos($buf, '</body>') !== false ? erp_slot_html($buf) : erp_slot_rewrite($buf);
    }
    return preg_match('#^(application/json|text/javascript|application/javascript|text/plain|text/css)#', $type) ? erp_slot_rewrite($buf) : $buf;
}

// /erp/switch: opens the next free account number in this tab.
function erp_switch_page(): void
{
    header('Content-Type: text/html; charset=utf-8');
    header('Cache-Control: no-store');
    echo '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Use another account · FlowSuit ERP</title>'
        . '<body style="font:16px system-ui,sans-serif;max-width:520px;margin:60px auto;padding:0 16px;color:#0f172a"><h1 style="font-size:22px">Use another account</h1><div id="l">Opening a free account slot…</div>'
        . '<script>(function(){var a={};try{a=JSON.parse(localStorage.getItem("fs-accounts")||"{}")||{};}catch(e){}var old=Date.now()-30*864e5,free=0,h="";'
        . 'for(var n=2;n<=5;n++){var x=a[n];if(x&&x.at>old){h+="<p><a href=\""+"/erp/u/"+n+"\">Account "+n+": "+String(x.name).replace(/[&<>"]/g,"")+"</a></p>";}else if(!free){free=n;}}'
        . 'if(free&&!/[?&]list/.test(location.search)){location.replace("/erp/u/"+free+"/login");return;}'
        . 'document.getElementById("l").innerHTML=(free?"":"<p>All four extra accounts are in use. Open one, or sign out of one to free it:</p>")+h+(free?"<p><a href=\"/erp/u/"+free+"/login\">Sign in to another account</a></p>":"")+"<p><a href=\"/erp\">Main account</a></p>";})();</script>';
}

// ---- Sessions, CSRF, current user ----

// $touch is false for the dashboard's background refresh, so an open tab does not keep an idle session alive.
function erp_start_session(bool $touch = true): void
{
    $https = ($_SERVER['HTTPS'] ?? '') === 'on' || ($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '') === 'https';
    session_name((fs_is_test() ? 'fs_erp_t' : 'fs_erp') . (erp_slot() > 1 ? '_u' . erp_slot() : ''));
    session_set_cookie_params(['path' => erp_slot_base(), 'secure' => $https, 'httponly' => true, 'samesite' => 'Lax']);
    session_start();
    if (isset($_SESSION['seen']) && time() - $_SESSION['seen'] > ERP_SESSION_IDLE) {
        $_SESSION = [];
        session_regenerate_id(true);
    }
    if ($touch || !isset($_SESSION['seen'])) {
        $_SESSION['seen'] = time();
    }
    $GLOBALS['erp_touched'] = $touch;   // a request the person made themselves: att_seen() notes the time
    if (empty($_SESSION['csrf'])) {
        $_SESSION['csrf'] = bin2hex(random_bytes(32));
    }
}

function erp_csrf_field(): string
{
    return '<input type="hidden" name="csrf" value="' . e($_SESSION['csrf']) . '">';
}

function erp_check_csrf(string $sub = ''): void
{
    $sent = (string) ($_POST['csrf'] ?? $_SERVER['HTTP_X_CSRF_TOKEN'] ?? '');
    if (hash_equals($_SESSION['csrf'] ?? '', $sent)) {
        return;
    }
    // A page left open past the 10-minute sign-out carries the old session's token (hassan, 2026-11-09: signing in again
    // without refreshing showed "The form expired"). Pages people submit by hand go back to a fresh form instead.
    $api = isset($_SERVER['HTTP_X_CSRF_TOKEN']) || str_contains($sub, '/api/') || stripos($_SERVER['HTTP_ACCEPT'] ?? '', 'application/json') !== false;
    if (!$api) {
        $qs = $_GET;
        unset($qs['expired'], $qs['idle']);
        $back = function (string $page) use ($qs): string {
            return $page . '?' . http_build_query($qs + ['expired' => 1]);
        };
        if (in_array($sub, ['/', '/login', '/verify', '/forgot', '/reset'], true)) {
            if (isset($_POST['email'])) {
                $_SESSION['login_email'] = substr(trim((string) $_POST['email']), 0, 200);
            }
            erp_redirect($back($sub === '/' ? '/erp/login' : '/erp' . $sub));
        }
        if (!erp_user()) {
            erp_redirect('/erp/login?idle=1');
        }
        erp_flash('That page was open too long, so nothing was saved. Please do it again.');
        $ref = (string) ($_SERVER['HTTP_REFERER'] ?? '');
        $host = (string) ($_SERVER['HTTP_HOST'] ?? '');
        $path = $host !== '' && parse_url($ref, PHP_URL_HOST) === $host ? (string) parse_url($ref, PHP_URL_PATH) : '';
        $query = (string) parse_url($ref, PHP_URL_QUERY);
        if ($path !== '' && str_starts_with($path, '/erp')) {
            header('Location: ' . $path . ($query !== '' ? '?' . $query : ''), true, 303);
            exit;
        }
        erp_redirect('/erp');
    }
    http_response_code(400);
    exit('The form expired. Go back, refresh the page and try again.');
}

function erp_user(): ?array
{
    static $user = false;
    if ($user === false) {
        $user = null;
        if (empty($_SESSION['uid'])) {
            erp_remember_login();
        }
        if (!empty($_SESSION['uid'])) {
            $st = erp_db()->prepare('SELECT * FROM users WHERE id = ? AND active = 1');
            $st->execute([$_SESSION['uid']]);
            $user = $st->fetch() ?: null;
            // A password change elsewhere signs out sessions that started with the old password.
            $pwv = $user ? hash('sha256', $user['password_hash']) : '';
            if ($user && isset($_SESSION['pwv']) && !hash_equals($_SESSION['pwv'], $pwv)) {
                $user = null;
                unset($_SESSION['uid'], $_SESSION['admin']);
            } elseif ($user) {
                $_SESSION['pwv'] = $pwv;
            }
            if ($user) {
                $user['access'] = erp_access_for((int) $user['id']);
                if (!empty($GLOBALS['erp_touched'])) {
                    att_seen($user);
                }
            }
        }
    }
    return $user;
}

// Picking up after the 10-minute sign-out (hassan, 2026-11-23: "system should save the progress of every user before
// pushing them logout and once a person relogin it should be relogin as where he left the work"). Shortly before the
// sign-out, idle.js sends the page the person is on and, on HSEC, the form or invoice they had open but not saved
// (hsec-resume.js). The next sign-in within 24 hours goes back to that page (only if they can still open it) and the
// page puts the unsaved form back. A sign-out by the person themselves saves nothing. Kept in erp.sqlite, one row per person.
const ERP_RESUME_HOURS = 24;
function erp_resume_db(): PDO
{
    $db = erp_db();
    $db->exec('CREATE TABLE IF NOT EXISTS resume (user_id INTEGER PRIMARY KEY, url TEXT NOT NULL, draft TEXT, at INTEGER NOT NULL)');
    return $db;
}
// The page saved for this person ('' when none, too old, or one they can no longer open); used once.
function erp_resume_url(int $uid, callable $can): string
{
    try {
        $db = erp_resume_db();
        $st = $db->prepare('SELECT url, at FROM resume WHERE user_id = ?');
        $st->execute([$uid]);
        $r = $st->fetch();
        if (!$r || $r['url'] === '') {
            return '';
        }
        $db->prepare("UPDATE resume SET url = '' WHERE user_id = ?")->execute([$uid]);
        if (time() - (int) $r['at'] > ERP_RESUME_HOURS * 3600) {
            $db->prepare('DELETE FROM resume WHERE user_id = ?')->execute([$uid]);
            return '';
        }
        $url = (string) $r['url'];
        if (preg_match('#^/erp/m/([a-z_]+)#', $url, $m) && !$can($m[1])) {
            return '';
        }
        return $url;
    } catch (Throwable $e) {
        return '';
    }
}
// A page address from the browser, made slot-free ('/erp/u/2/m/hsec#x' -> '/erp/m/hsec#x'); '' when it is not an ERP page
// worth going back to.
function erp_resume_clean(string $url): string
{
    $base = erp_slot_base();
    if ($base !== '/erp' && ($url === $base || str_starts_with($url, $base . '/') || str_starts_with($url, $base . '?') || str_starts_with($url, $base . '#'))) {
        $url = '/erp' . substr($url, strlen($base));
    }
    if (strlen($url) > 600 || !preg_match('~^/erp(/[A-Za-z0-9/_.\-]*)?(\?[^#\s]*)?(#\S*)?$~', $url)) {
        return '';
    }
    if (preg_match('~^/erp/(login|logout|timeout|verify|forgot|reset|switch|setup|ping|resume|account)\b~', $url)) {
        return '';
    }
    return $url;
}
function erp_resume_api(bool $post): void
{
    header('Cache-Control: no-store');
    $me = erp_user();
    if (!$me) {
        taj_json(['ok' => false], 401);
        return;
    }
    $uid = (int) $me['id'];
    $db = erp_resume_db();
    if ($post) {
        $in = json_decode((string) file_get_contents('php://input'), true);
        if (!empty($in['clear'])) { // they came back before the sign-out: nothing to go back to
            $db->prepare("DELETE FROM resume WHERE user_id = ? AND url <> ''")->execute([$uid]);
            taj_json(['ok' => true]);
            return;
        }
        $url = erp_resume_clean((string) ($in['url'] ?? ''));
        $draft = isset($in['draft']) && is_array($in['draft']) ? json_encode($in['draft'], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES) : null;
        if ($draft !== null && strlen($draft) > 400000) {
            $draft = null; // too big to keep: the page is still remembered
        }
        if ($url === '') {
            taj_json(['ok' => false]);
            return;
        }
        $db->prepare('INSERT INTO resume (user_id, url, draft, at) VALUES (?, ?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET url = excluded.url, draft = excluded.draft, at = excluded.at')
            ->execute([$uid, $url, $draft, time()]);
        taj_json(['ok' => true]);
        return;
    }
    // the page opened after signing in takes the unsaved form back (once)
    $st = $db->prepare("SELECT draft, at FROM resume WHERE user_id = ? AND url = ''");
    $st->execute([$uid]);
    $r = $st->fetch();
    $draft = null;
    if ($r) {
        $db->prepare('DELETE FROM resume WHERE user_id = ?')->execute([$uid]);
        if ($r['draft'] !== null && time() - (int) $r['at'] <= ERP_RESUME_HOURS * 3600) {
            $draft = json_decode((string) $r['draft'], true);
        }
    }
    taj_json(['ok' => true, 'draft' => $draft]);
}

// Where someone lands after signing in: the system the admin set for them under Users ("Opens after
// sign-in"), else the system of an old HSEC sign-in link, else the first system they can open.
function erp_start_page(array $row): string
{
    if (!empty($row['must_change'])) {
        return '/erp/account';
    }
    $access = erp_access_for((int) $row['id']);
    $can = fn(string $key): bool => !empty($row['is_admin']) || isset($access[$key]);
    if (($back = erp_resume_url((int) $row['id'], $can)) !== '') {
        return $back;
    }
    $order = array_keys(ERP_SYSTEMS);
    $first = $row['home'] ?? '';
    if ($first === '' && ($_SESSION['system'] ?? '') === 'hsec') {
        $first = 'hsec';
    }
    if (isset(ERP_SYSTEMS[$first])) {
        $order = array_unique(array_merge([$first], $order));
    }
    foreach ($order as $key) {
        if ($can($key)) {
            return '/erp/m/' . $key;
        }
    }
    return '/erp';
}

// The opening screen played before a client app (HSEC, TAJ) appears: see erp-intro.js for the settings.
function erp_intro(array $cfg): string
{
    return '<style>' . file_get_contents(__DIR__ . '/erp-intro.css') . '</style><script>window.FS_INTRO='
        . json_encode($cfg, JSON_HEX_TAG | JSON_HEX_AMP | JSON_HEX_APOS | JSON_HEX_QUOT | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE) . ";\n"
        . file_get_contents(__DIR__ . '/erp-intro.js') . '</script>';
}

// True once per sign-in: the first app page after signing in gets the full opening (film, minimum time); a refresh
// or another tab only gets the short loading card (hassan, 2026-11-02: "the video should only be shown on the login
// screen, not on refresh of the page or on opening a new tab").
function erp_intro_due(): bool
{
    if (empty($_SESSION['intro_due'])) {
        return false;
    }
    unset($_SESSION['intro_due']);
    // hassan, 2026-11-04: "the login video should only be shown once on first login in a day": a person's later
    // sign-ins on the same day (any browser) get the short loading card only.
    $uid = (int) ($_SESSION['uid'] ?? 0);
    if ($uid > 0) {
        try {
            $db = erp_db();
            $db->exec('CREATE TABLE IF NOT EXISTS intro_seen (user_id INTEGER PRIMARY KEY, day TEXT NOT NULL)');
            $today = date('Y-m-d');
            $st = $db->prepare('SELECT day FROM intro_seen WHERE user_id = ?');
            $st->execute([$uid]);
            if ($st->fetchColumn() === $today) {
                return false;
            }
            $db->prepare('INSERT INTO intro_seen (user_id, day) VALUES (?, ?) ON CONFLICT(user_id) DO UPDATE SET day = excluded.day')->execute([$uid, $today]);
        } catch (Throwable $e) {
            // can't tell: play it
        }
    }
    return true;
}

// Which name and crest the sign-in screens show: FlowSuit's own, unless an old system link
// (/erp/login?to=hsec or ?to=taj) asked for a client's.
function erp_system(): string
{
    $s = $_SESSION['system'] ?? '';
    return in_array($s, ['hsec', 'taj'], true) ? $s : 'flowsuit';
}

function erp_client_name(): string
{
    return ['hsec' => 'HSEC PVT. LTD', 'taj' => ERP_CLIENT_NAME][erp_system()] ?? 'FlowSuit';
}

function erp_access_for(int $userId): array
{
    $st = erp_db()->prepare('SELECT module, level FROM access WHERE user_id = ?');
    $st->execute([$userId]);
    $access = [];
    foreach ($st->fetchAll() as $row) {
        $access[$row['module']] = $row['level'];
    }
    return $access;
}

// Admins can do everything; others need the module listed in their access rows.
function erp_can(array $user, string $module, string $need = 'view'): bool
{
    if ($user['is_admin']) {
        return true;
    }
    if ($module === 'attendance' && $need === 'view') {
        // HSEC staff keep their own attendance (att_on); the level decides what they see of the team (att_hr)
        return erp_can($user, 'hsec') || in_array($user['access']['attendance'] ?? '', ['view', 'edit'], true);
    }
    $level = $user['access'][$module] ?? null;
    if ($need === 'admin') {
        return $level === 'admin';
    }
    return $level === 'edit' || $level === 'admin' || ($need === 'view' && $level === 'view');
}

function erp_redirect(string $to): void
{
    if (erp_slot_base() !== '/erp' && ($to === '/erp' || str_starts_with($to, '/erp/') || str_starts_with($to, '/erp?'))
        && !str_starts_with($to, '/erp/u/') && $to !== '/erp/test' && !preg_match('#^/erp/test[/?]#', $to)) {
        $to = erp_slot_base() . substr($to, 4);
    }
    header('Location: ' . $to, true, 303);
    exit;
}

function erp_flash(?string $message = null): ?string
{
    if ($message !== null) {
        $_SESSION['flash'] = $message;
        return null;
    }
    $msg = $_SESSION['flash'] ?? null;
    unset($_SESSION['flash']);
    return $msg;
}

function erp_render(string $view, array $data = [], int $status = 200): void
{
    http_response_code($status);
    $user = erp_user();
    $flash = erp_flash();
    extract($data);
    ob_start();
    require __DIR__ . '/views/' . $view . '.php';
    $content = ob_get_clean();
    require __DIR__ . '/views/layout.php';
}

// $enforceChange: someone who must change their password is sent to that page first.
function erp_require_user(bool $enforceChange = true): array
{
    $user = erp_user();
    if (!$user) {
        erp_redirect('/erp/login');
    }
    if ($enforceChange && $user['must_change']) {
        erp_redirect('/erp/account');
    }
    return $user;
}

function erp_forbidden(?array $module = null): void
{
    erp_render('locked', ['module' => $module], 403);
    exit;
}

// ---- Errors ----
// Any crash is written to ~/flowsuit-data/erp-errors.log and shown as a short page instead of
// the host's blank "500 Internal Server Error". Admins also see the error text, to send to support.

function erp_catch_errors(): void
{
    ini_set('display_errors', '0');
    $show = function (string $msg): void {
        @file_put_contents(erp_data_dir() . '/erp-errors.log', '[' . date('Y-m-d H:i:s') . '] ' . ($_SERVER['REQUEST_URI'] ?? '') . ' ' . $msg . "\n", FILE_APPEND);
        if (!headers_sent()) {
            http_response_code(500);
            header('Content-Type: text/html; charset=utf-8');
        }
        $detail = !empty($_SESSION['admin']) ? '<pre style="white-space:pre-wrap;background:#f1f5f9;padding:12px;border-radius:8px">' . htmlspecialchars($msg) . '</pre>' : '';
        echo '<div style="font:16px system-ui;max-width:640px;margin:60px auto;padding:0 16px"><h1>Something went wrong</h1>'
            . '<p>The error was saved to <code>flowsuit-data/erp-errors.log</code> on the server.</p>' . $detail . '<p><a href="/erp">Back to the ERP</a></p></div>';
    };
    set_exception_handler(function (Throwable $ex) use ($show): void {
        $show(get_class($ex) . ': ' . $ex->getMessage() . ' in ' . basename($ex->getFile()) . ':' . $ex->getLine());
    });
    register_shutdown_function(function () use ($show): void {
        $err = error_get_last();
        if ($err && in_array($err['type'], [E_ERROR, E_PARSE, E_CORE_ERROR, E_COMPILE_ERROR], true)) {
            $show($err['message'] . ' in ' . basename($err['file']) . ':' . $err['line']);
        }
    });
}

// ---- Login throttling ----

function erp_ip(): string
{
    return $_SERVER['REMOTE_ADDR'] ?? 'unknown';
}

// Too many failures from this IP, or (when $email is given) against this account from anywhere: the
// account limit stops a password guesser that spreads its tries over many addresses.
function erp_too_many_attempts(string $email = ''): bool
{
    $db = erp_db();
    $db->prepare('DELETE FROM login_attempts WHERE at < ?')->execute([time() - 900]);
    $st = $db->prepare('SELECT COUNT(*) FROM login_attempts WHERE ip = ?');
    $st->execute([erp_ip()]);
    if ((int) $st->fetchColumn() >= ERP_LOGIN_LIMIT) {
        return true;
    }
    if ($email === '') {
        return false;
    }
    $st = $db->prepare('SELECT COUNT(*) FROM login_attempts WHERE email = ?');
    $st->execute([strtolower($email)]);
    return (int) $st->fetchColumn() >= ERP_ACCOUNT_LIMIT;
}

function erp_failed_attempt(string $email = ''): void
{
    erp_db()->prepare('INSERT INTO login_attempts (ip, at, email) VALUES (?, ?, ?)')
        ->execute([erp_ip(), time(), $email === '' ? null : strtolower($email)]);
}

// ---- Router ----

function erp_handle(string $path): void
{
    header('X-Robots-Tag: noindex, nofollow');
    header('X-Frame-Options: DENY');
    header('Referrer-Policy: same-origin');
    date_default_timezone_set('Asia/Karachi');
    erp_catch_errors();
    if (preg_match('#^/erp/test(/.*)?$#', $path, $m)) {
        fs_is_test(true);   // test copy: its own data folder, cookies and addresses (testenv.php)
        $path = '/erp' . ($m[1] ?? '');
    }
    if (!fs_is_test() && preg_match('#^/erp(/u/[2-5])?/switch$#', $path)) {
        erp_switch_page();
        return;
    }
    if (preg_match('#^/erp/u/([2-5])(/.*)?$#', $path, $m)) {
        erp_slot((int) $m[1]);
        $path = '/erp' . ($m[2] ?? '');
        ob_start('erp_slot_output');
    } elseif (preg_match('#^/erp/u/#', $path)) {
        erp_redirect('/erp/switch');
    } elseif (fs_is_test()) {
        ob_start('erp_slot_output');
    }

    if (!class_exists('PDO') || !in_array('sqlite', PDO::getAvailableDrivers(), true)) {
        http_response_code(500);
        exit('FlowSuit ERP needs the PHP "pdo_sqlite" extension. Turn it on in cPanel > Select PHP Version > Extensions.');
    }

    $sub = substr($path, strlen('/erp')) ?: '/';
    if ($sub === '/addons/hsec.js') {
        hsec_addons_send();   // code only, the same for everyone: no session needed
        return;
    }
    if ($sub === '/atl-upload') {
        atl_upload();         // the laptop's daily FBR ATL upload: its own key instead of a session
        return;
    }
    erp_start_session(!in_array($sub, ['/m/receivables/api/sync', '/m/hsec/api/sync', '/chat/api/poll', '/chat/api/sig', '/attendance/api/state', '/resume'], true));
    $post = $_SERVER['REQUEST_METHOD'] === 'POST';
    if ($post) {
        erp_check_csrf($sub);
    }

    $hasUsers = (int) erp_db()->query('SELECT COUNT(*) FROM users')->fetchColumn() > 0;
    if (!$hasUsers && $sub !== '/setup') {
        erp_redirect('/erp/setup');
    }

    if ($sub === '/setup') {
        erp_setup($hasUsers, $post);
    } elseif ($sub === '/login') {
        erp_login($post);
    } elseif ($sub === '/ping') {
        // idle.js: the person is still working, so the session stays alive (erp_start_session above touched it).
        header('Cache-Control: no-store');
        if (!erp_user()) {
            http_response_code(401);
        }
        taj_json(['ok' => (bool) erp_user(), 'idle' => ERP_SESSION_IDLE]);
    } elseif ($sub === '/resume') {
        erp_resume_api($post);
    } elseif ($sub === '/timeout') {
        erp_remember_clear();
        $_SESSION = [];
        session_regenerate_id(true);
        erp_redirect('/erp/login?idle=1');
    } elseif ($sub === '/logout' && $post) {
        if (!empty($_SESSION['uid'])) {
            // Signing out is the last activity: it becomes the check-out time if they do not come back (att_auto_out).
            erp_db()->prepare('UPDATE users SET last_seen = ? WHERE id = ?')->execute([erp_now(), (int) $_SESSION['uid']]);
        }
        erp_remember_clear();
        $_SESSION = [];
        session_regenerate_id(true);
        erp_redirect('/erp');
    } elseif ($sub === '/') {
        // Signed out: one sign-in screen for every system; the account decides where it lands.
        if (!erp_user()) {
            erp_login($post);
        } else {
            $me = erp_require_user();
            erp_render('dashboard', ['me' => $me, 'data' => erp_home_data($me)]);
        }
    } elseif ($sub === '/help/api/ask' && $post) {
        help_api();
    } elseif ($sub === '/help-notes') {
        help_notes_page($post);
    } elseif (str_starts_with($sub, '/attendance/api/')) {
        att_api(substr($sub, strlen('/attendance/api')));
    } elseif ($sub === '/m/attendance') {
        att_page($post);
    } elseif (str_starts_with($sub, '/chat/api/')) {
        chat_api(substr($sub, strlen('/chat/api')));
    } elseif ($sub === '/chat-log') {
        chat_log_page();
    } elseif ($sub === '/zoom') {
        zoom_page($post);
    } elseif (str_starts_with($sub, '/m/receivables/api/')) {
        taj_api(substr($sub, strlen('/m/receivables/api')));
    } elseif (str_starts_with($sub, '/m/hsec/api/')) {
        hsec_api(substr($sub, strlen('/m/hsec/api')));
    } elseif (preg_match('#^/m/(hsec|receivables|land)/users$#', $sub, $m)) {
        erp_mod_users($m[1], $post);
    } elseif ($sub === '/m/land/api') {
        land_api($post);
    } elseif ($sub === '/m/land') {
        land_module($post);
    } elseif ($sub === '/m/hsec' || $sub === '/m/hsec/app') {
        hsec_module($sub === '/m/hsec/app', $post);
    } elseif ($sub === '/m/receivables' || $sub === '/m/receivables/dashboard') {
        erp_dashboard_module($sub === '/m/receivables/dashboard', $post);
    } elseif (preg_match('#^/m/([a-z]+)$#', $sub, $m) && isset(erp_modules()[$m[1]])) {
        erp_module($m[1], $post);
    } elseif ($sub === '/verify') {
        erp_verify($post);
    } elseif ($sub === '/security') {
        erp_security($post);
    } elseif ($sub === '/forgot') {
        erp_forgot($post);
    } elseif ($sub === '/reset') {
        erp_reset($post);
    } elseif ($sub === '/account') {
        erp_account($post);
    } elseif ($sub === '/brand-logo') {
        erp_brand_logo();
    } elseif ($sub === '/hsec-logo') {
        hsec_logo();
    } elseif ($sub === '/backup') {
        erp_backup_download();
    } elseif ($sub === '/test-reset') {
        erp_test_reset($post);
    } elseif ($sub === '/backups') {
        erp_backups_page($post);
    } elseif ($sub === '/analytics') {
        $days = in_array((int) ($_GET['days'] ?? 30), [7, 30, 90, 365], true) ? (int) ($_GET['days'] ?? 30) : 30;
        erp_render('analytics', ['me' => erp_require_admin(), 'days' => $days, 'r' => stats_report($days)]);
    } elseif (preg_match('#^/m/hsec/sig/(\d+)$#', $sub, $m)) {
        hsec_sig_serve((int) $m[1]);
    } elseif ($sub === '/users') {
        erp_users_list($post);
    } elseif ($sub === '/users/new' || preg_match('#^/users/(\d+)$#', $sub, $m)) {
        erp_user_form(isset($m[1]) ? (int) $m[1] : null, $post);
    } else {
        erp_render('notfound', [], 404);
    }
}

function erp_setup(bool $hasUsers, bool $post): void
{
    if ($hasUsers) {
        erp_redirect('/erp/login');
    }
    $code = erp_secret('erp_setup_code');
    $errors = [];
    if ($post && $code !== null) {
        $name = trim((string) ($_POST['name'] ?? ''));
        $email = trim((string) ($_POST['email'] ?? ''));
        $password = (string) ($_POST['password'] ?? '');
        if (erp_too_many_attempts()) {
            $errors[] = 'Too many tries. Wait 15 minutes and try again.';
        } elseif (!hash_equals($code, (string) ($_POST['code'] ?? ''))) {
            erp_db()->prepare('INSERT INTO login_attempts (ip, at) VALUES (?, ?)')->execute([erp_ip(), time()]);
            $errors[] = 'The setup code is wrong.';
        }
        $errors = array_merge($errors, erp_validate_user($name, $email, $password, true));
        if (!$errors) {
            erp_db()->prepare('INSERT INTO users (name, email, password_hash, is_admin, created_at, last_login) VALUES (?, ?, ?, 1, ?, ?)')
                ->execute([$name, $email, password_hash($password, PASSWORD_DEFAULT), erp_now(), erp_now()]);
            session_regenerate_id(true);
            $_SESSION['uid'] = (int) erp_db()->lastInsertId();
            $_SESSION['admin'] = true;
            erp_flash('Your admin account is ready. Add your team under Users.');
            erp_redirect('/erp');
        }
    }
    erp_render('setup', ['hasCode' => $code !== null && strlen($code) >= 12, 'errors' => $errors]);
}

function erp_validate_user(string $name, string $email, string $password, bool $passwordRequired, ?int $id = null): array
{
    $errors = [];
    if ($name === '' || mb_strlen($name) > 80) {
        $errors[] = 'Enter a name (up to 80 characters).';
    }
    if (!filter_var($email, FILTER_VALIDATE_EMAIL)) {
        $errors[] = 'Enter a valid email address.';
    } else {
        $st = erp_db()->prepare('SELECT id FROM users WHERE email = ? AND id IS NOT ?');
        $st->execute([$email, $id]);
        if ($st->fetch()) {
            $errors[] = 'Another user already has this email.';
        }
    }
    if (($passwordRequired || $password !== '') && mb_strlen($password) < 10) {
        $errors[] = 'The password needs at least 10 characters.';
    }
    return $errors;
}

function erp_login(bool $post): void
{
    if (!$post) {
        $to = (string) ($_GET['to'] ?? '');
        $_SESSION['system'] = in_array($to, ['hsec', 'taj'], true) ? $to : '';
    }
    if ($u = erp_user()) {
        erp_redirect($u['must_change'] ? '/erp/account' : erp_start_page($u));
    }
    $error = null;
    $email = (string) ($_SESSION['login_email'] ?? '');
    unset($_SESSION['login_email']);
    if ($post) {
        $email = trim((string) ($_POST['email'] ?? ''));
        if (erp_too_many_attempts($email)) {
            $error = 'Too many failed sign-ins. Wait 15 minutes and try again.';
        } else {
            $st = erp_db()->prepare('SELECT * FROM users WHERE email = ? AND active = 1');
            $st->execute([$email]);
            $row = $st->fetch();
            if ($row && password_verify((string) ($_POST['password'] ?? ''), $row['password_hash'])) {
                if (erp_otp_on()) {
                    // Password is right; the e-mailed code is the second step.
                    if (erp_otp_send('otp_login', $row, 'to sign in', ['remember' => !empty($_POST['remember'])])) {
                        erp_redirect('/erp/verify');
                    }
                    erp_render('login', ['error' => 'We could not send your sign-in code. Ask your admin.', 'email' => $email]);
                    return;
                }
                erp_sign_in($row);
                if (!empty($_POST['remember'])) {
                    erp_remember_set((int) $row['id']);
                }
                erp_redirect(erp_start_page($row));
            }
            erp_failed_attempt($email);
            $error = 'That email and password do not match an active account.';
        }
    }
    erp_render('login', ['error' => $error, 'email' => $email]);
}

function erp_module(string $key, bool $post): void
{
    $me = erp_require_user();
    $module = erp_modules()[$key] + ['key' => $key];
    if (!erp_can($me, $key)) {
        erp_forbidden($module);
    }
    if (!$module['ready']) {
        erp_render('coming', ['module' => $module]);
        return;
    }

    $db = erp_db();
    $errors = [];
    if ($post && ($_POST['action'] ?? '') === 'upload') {
        if (!erp_can($me, $key, 'edit')) {
            erp_forbidden($module);
        }
        $file = $_FILES['report'] ?? null;
        $title = trim((string) ($_POST['title'] ?? ''));
        try {
            if (!$file || $file['error'] !== UPLOAD_ERR_OK) {
                throw new RuntimeException('Choose a file to upload (Excel .xlsx or .csv).');
            }
            if ($file['size'] > ERP_MAX_UPLOAD) {
                throw new RuntimeException('The file is larger than 8 MB.');
            }
            $table = erp_read_table($file['tmp_name'], (string) $file['name']);
            $db->prepare('INSERT INTO reports (module, title, filename, columns, rows, row_count, uploaded_by, uploaded_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
                ->execute([$key, $title !== '' ? mb_substr($title, 0, 120) : pathinfo((string) $file['name'], PATHINFO_FILENAME),
                    mb_substr(basename((string) $file['name']), 0, 160), json_encode($table['columns']), json_encode($table['rows']),
                    count($table['rows']), $me['id'], erp_now()]);
            erp_flash('Uploaded ' . count($table['rows']) . ' rows.');
            erp_redirect('/erp/m/' . $key);
        } catch (RuntimeException $ex) {
            $errors[] = $ex->getMessage();
        }
    } elseif ($post && ($_POST['action'] ?? '') === 'delete') {
        if (!erp_can($me, $key, 'edit')) {
            erp_forbidden($module);
        }
        $db->prepare('DELETE FROM reports WHERE id = ? AND module = ?')->execute([(int) ($_POST['report'] ?? 0), $key]);
        erp_flash('Report deleted.');
        erp_redirect('/erp/m/' . $key);
    }

    $list = $db->prepare('SELECT r.id, r.title, r.filename, r.row_count, r.uploaded_at, u.name AS uploader
        FROM reports r LEFT JOIN users u ON u.id = r.uploaded_by WHERE r.module = ? ORDER BY r.id DESC LIMIT 50');
    $list->execute([$key]);
    $reports = $list->fetchAll();

    $current = null;
    $wanted = isset($_GET['report']) ? (int) $_GET['report'] : ($reports[0]['id'] ?? 0);
    if ($wanted) {
        $st = $db->prepare('SELECT * FROM reports WHERE id = ? AND module = ?');
        $st->execute([$wanted, $key]);
        if ($current = $st->fetch()) {
            $current['columns'] = json_decode($current['columns'], true);
            $current['rows'] = json_decode($current['rows'], true);
            $current['summary'] = erp_receivables_summary($current['columns'], $current['rows']);
        }
    }
    erp_render('reports', ['me' => $me, 'module' => $module, 'reports' => $reports, 'current' => $current,
        'canEdit' => erp_can($me, $key, 'edit'), 'errors' => $errors]);
}

function erp_require_admin(): array
{
    $me = erp_require_user();
    if (!$me['is_admin']) {
        erp_forbidden(['name' => 'Users', 'icon' => 'users', 'key' => 'users']);
    }
    return $me;
}

function erp_users_list(bool $post = false): void
{
    $me = erp_require_admin();
    if ($post && in_array($_POST['action'] ?? '', ['hsec_approvals_on', 'hsec_approvals_off'], true)) {
        $on = $_POST['action'] === 'hsec_approvals_on';
        erp_setting_set('hsec_approvals', $on ? 'on' : null);
        hsec_touch_settings($me);
        erp_flash($on ? 'HSEC vouchers are now approved in the system: Maker, then Senior Manager, then Group GM Finance.'
            : 'HSEC voucher approval in the system is off. Vouchers go back to paper signatures.');
        erp_redirect('/erp/users#hsec-approvals');
    }
    $users = erp_db()->query('SELECT * FROM users ORDER BY is_admin DESC, name')->fetchAll();
    // When and by whom each switched-off account was switched off (hassan, 2026-10-27).
    $offs = [];
    foreach (erp_db()->query("SELECT user_id, at, by_name FROM user_events WHERE what = 'Account switched off' ORDER BY id") as $ev) {
        $offs[(int) $ev['user_id']] = $ev;
    }
    foreach ($users as &$u) {
        $u['off'] = !$u['active'] ? ($offs[(int) $u['id']] ?? null) : null;
    }
    unset($u);
    foreach ($users as &$u) {
        $u['access'] = erp_access_for((int) $u['id']);
    }
    unset($u);
    $share = $_SESSION['share_link'] ?? null;
    unset($_SESSION['share_link']);
    erp_render('users', ['me' => $me, 'users' => $users, 'share' => $share, 'jvOn' => hsec_approvals_on(), 'jvPeople' => hsec_jv_people()]);
}

function erp_user_form(?int $id, bool $post): void
{
    $me = erp_require_admin();
    $db = erp_db();
    $target = ['id' => null, 'name' => '', 'email' => '', 'is_admin' => 0, 'active' => 1, 'access' => [], 'must_change' => 1, 'home' => '', 'hsec_ents' => '', 'hsec_mods' => '', 'hsec_jv' => '', 'hsec_title' => '', 'hsec_regions' => '', 'hsec_emp' => ''];
    if ($id !== null) {
        $st = $db->prepare('SELECT * FROM users WHERE id = ?');
        $st->execute([$id]);
        $found = $st->fetch();
        if (!$found) {
            erp_render('notfound', [], 404);
            return;
        }
        $target = $found + ['access' => erp_access_for($id)];
    }
    $isSelf = $id !== null && $id === (int) $me['id'];
    $errors = [];

    if ($post) {
        $name = trim((string) ($_POST['name'] ?? ''));
        $email = trim((string) ($_POST['email'] ?? ''));
        $password = (string) ($_POST['password'] ?? '');
        // New users get an e-mailed link to choose their own password, unless the admin sets one.
        $invite = $id === null && ($_POST['pw_mode'] ?? 'invite') === 'invite';
        $sendLink = $id !== null && ($_POST['action'] ?? '') === 'send_link';
        $mustChange = (int) !empty($_POST['must_change']);
        if ($invite) {
            $password = '';
        }
        // An admin cannot remove their own admin rights or switch themselves off, so nobody gets locked out.
        $isAdmin = $isSelf ? 1 : (int) !empty($_POST['is_admin']);
        $active = $isSelf ? 1 : (int) !empty($_POST['active']);
        $home = (string) ($_POST['home'] ?? '');
        $home = isset(ERP_SYSTEMS[$home]) ? $home : '';
        $companies = array_keys(hsec_companies());
        $ents = ($_POST['hsec_scope'] ?? 'all') === 'some'
            ? array_values(array_intersect($companies, (array) ($_POST['hsec_ents'] ?? []))) : [];
        // HSEC menu areas (empty: all of them) and voucher approval role.
        $mods = ($_POST['hsec_mod_scope'] ?? 'all') === 'some'
            ? array_values(array_intersect(hsec_nav_keys(), (array) ($_POST['hsec_mods'] ?? []))) : [];
        $jv = isset(HSEC_JV_ROLES[$_POST['hsec_jv'] ?? '']) ? $_POST['hsec_jv'] : '';
        $offices = [];
        foreach (hsec_offices() as $oEnt => $oNames) {
            foreach ($oNames as $o) {
                $offices[] = $oEnt . '|' . $o;
            }
        }
        $regions = array_values(array_intersect($offices, (array) ($_POST['hsec_regions'] ?? [])));
        // Designation printed beside the name on HSEC vouchers (hassan, 2026-10-29).
        $title = mb_substr(trim((string) ($_POST['hsec_title'] ?? '')), 0, 80);
        // The HSEC employee record of this login, by employee ID (hassan, 2026-12-21: "link it with IDs, not e-mail").
        $hemp = (string) ($_POST['hsec_emp'] ?? '');
        $hnew = preg_match('/^new:(.+)$/', $hemp, $hm) && isset(hsec_companies()[$hm[1]]) ? $hm[1] : '';   // create one
        $hemp = $hnew === '' && $hemp !== '' && isset(lf_docs('employees')[$hemp]) ? $hemp : '';
        $sigUp = $_FILES['hsec_sig'] ?? null;
        $sigUp = $sigUp && $sigUp['error'] !== UPLOAD_ERR_NO_FILE ? $sigUp : null;
        $access = [];
        foreach (array_keys(erp_modules()) as $key) {
            $level = $_POST['access'][$key] ?? '';
            if (isset(ERP_LEVELS[$level]) && ($level !== 'admin' || isset(erp_modules()[$key]['admin']))) {
                $access[$key] = $level;
            }
        }
        $errors = erp_validate_user($name, $email, $password, $id === null && !$invite, $id);
        if (($_POST['hsec_scope'] ?? 'all') === 'some' && !$ents && !$isAdmin && isset($access['hsec'])) {
            $errors[] = 'Tick at least one HSEC company, or choose All companies.';
        }
        if (($_POST['hsec_mod_scope'] ?? 'all') === 'some' && !$mods && !$isAdmin && isset($access['hsec'])) {
            $errors[] = 'Tick at least one HSEC menu area, or choose All menu areas.';
        }
        if ($hemp !== '') {
            $st = $db->prepare('SELECT name FROM users WHERE hsec_emp = ? AND id <> ?');
            $st->execute([$hemp, (int) $id]);
            if (($other = $st->fetchColumn()) !== false) {
                $errors[] = 'That employee record is already linked to the login of ' . $other . '. One employee, one login.';
            }
        }
        if ($sigUp && !$errors) {
            try {
                // Checked before saving the rest; written once the user exists.
                $probe = @getimagesize($sigUp['tmp_name']);
                if ($sigUp['error'] !== UPLOAD_ERR_OK || $sigUp['size'] > HSEC_SIG_MAX || !$probe || !in_array($probe[2], [IMAGETYPE_PNG, IMAGETYPE_JPEG], true)) {
                    throw new RuntimeException('The signature must be a PNG or JPG picture under 1 MB.');
                }
            } catch (RuntimeException $ex) {
                $errors[] = $ex->getMessage();
            }
        }
        if (!$errors) {
            $db->beginTransaction();
            if ($id === null) {
                $hash = password_hash($invite ? bin2hex(random_bytes(32)) : $password, PASSWORD_DEFAULT);
                $db->prepare('INSERT INTO users (name, email, password_hash, is_admin, active, created_at, must_change, home, hsec_ents) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
                    ->execute([$name, $email, $hash, $isAdmin, $active, erp_now(), $invite ? 0 : $mustChange, $home, implode(',', $ents)]);
                $id = (int) $db->lastInsertId();
                erp_user_event($id, 'Account created', $me['name']);
                if (!$invite) {
                    $db->prepare('UPDATE users SET pw_changed_at = ?, pw_how = ? WHERE id = ?')->execute([erp_now(), 'Set by admin', $id]);
                    erp_user_event($id, 'Password: set by admin', $me['name']);
                }
            } else {
                $st = $db->prepare('SELECT active FROM users WHERE id = ?');
                $st->execute([$id]);
                $wasActive = (int) $st->fetchColumn();
                if ($wasActive !== $active) {
                    erp_user_event($id, $active ? 'Account switched back on' : 'Account switched off', $me['name']);
                }
                $db->prepare('UPDATE users SET name = ?, email = ?, is_admin = ?, active = ?, must_change = ?, home = ?, hsec_ents = ? WHERE id = ?')
                    ->execute([$name, $email, $isAdmin, $active, $mustChange, $home, implode(',', $ents), $id]);
                $st = $db->prepare('SELECT hsec_jv FROM users WHERE id = ?');
                $st->execute([$id]);
                if ((string) $st->fetchColumn() !== $jv) {
                    erp_user_event($id, 'HSEC approval role: ' . (HSEC_JV_ROLES[$jv] ?? 'none'), $me['name']);
                }
                if ($password !== '') {
                    erp_set_password($id, $password, (bool) $mustChange, 'Set by admin', $me['name']);
                }
                if (!$active) {
                    $db->prepare('DELETE FROM auth_tokens WHERE user_id = ?')->execute([$id]);
                }
            }
            if ($hnew !== '') {
                $madeCode = lf_next_code($hnew);
                $hemp = lf_new_employee($me, $hnew, $name, $email);
            }
            $db->prepare('UPDATE users SET hsec_mods = ?, hsec_jv = ?, hsec_title = ?, hsec_regions = ?, hsec_emp = ? WHERE id = ?')->execute([implode(',', $mods), $jv, $title, implode(',', $regions), $hemp, $id]);
            $db->prepare('DELETE FROM access WHERE user_id = ?')->execute([$id]);
            $ins = $db->prepare('INSERT INTO access (user_id, module, level) VALUES (?, ?, ?)');
            foreach ($access as $key => $level) {
                $ins->execute([$id, $key, $level]);
            }
            $db->commit();
            if ($sigUp) {
                try {
                    hsec_sig_save($id, $sigUp);
                    erp_user_event($id, 'Signature uploaded', $me['name']);
                } catch (RuntimeException $ex) {
                    erp_flash('Saved ' . $name . ', but not the signature: ' . $ex->getMessage());
                    erp_redirect('/erp/users/' . $id);
                }
            } elseif (!empty($_POST['hsec_sig_remove']) && is_file(hsec_sig_file($id))) {
                unlink(hsec_sig_file($id));
                erp_user_event($id, 'Signature removed', $me['name']);
            }
            erp_flash('Saved ' . $name . '.' . (!empty($madeCode) ? ' New HSEC employee record ' . $madeCode . ' made and linked; fill its department, line manager and joining date in HSEC › Employees.' : ''));
            if ($invite || $sendLink) {
                $res = erp_send_password_link(['id' => $id, 'name' => $name, 'email' => $email], $invite ? 'invite' : 'reset');
                // Shown once on the users page, so the admin can share it if the e-mail does not arrive.
                $_SESSION['share_link'] = $res + ['name' => $name, 'email' => $email, 'invite' => $invite];
            }
            erp_redirect('/erp/users');
        }
        $target = ['id' => $id, 'name' => $name, 'email' => $email, 'is_admin' => $isAdmin, 'active' => $active, 'access' => $access, 'must_change' => $mustChange, 'home' => $home, 'hsec_ents' => implode(',', $ents), 'hsec_mods' => implode(',', $mods), 'hsec_jv' => $jv, 'hsec_title' => $title, 'hsec_regions' => implode(',', $regions), 'hsec_emp' => $hemp];
    }
    erp_render('user-form', ['me' => $me, 'target' => $target, 'isSelf' => $isSelf, 'errors' => $errors,
        'events' => $target['id'] ? erp_user_events((int) $target['id']) : []]);
}

// ---- TAJ receivables dashboard ----
// A self-contained HTML dashboard (built in the "BI reporting" project). It is kept in
// ~/flowsuit-data, not in the public repository, and only signed-in users with access can load it.

function erp_dashboard_file(): string
{
    return erp_data_dir() . '/modules/taj-receivables.html';
}

function erp_dashboard_module(bool $raw, bool $post): void
{
    $me = erp_require_user();
    $module = erp_modules()['receivables'] + ['key' => 'receivables'];
    if (!erp_can($me, 'receivables')) {
        erp_forbidden($module);
    }
    $file = erp_dashboard_file();

    if ($raw) {
        if (!is_file($file)) {
            erp_redirect('/erp/m/receivables');
            return;
        }
        // The ERP has already checked who this is: skip the dashboard's own sign-in and connect shared storage.
        $html = taj_wording(file_get_contents($file));
        $skip = taj_inject($me);
        $pos = stripos($html, '</head>');
        $html = $pos !== false ? substr_replace($html, $skip, $pos, 0) : $skip . $html;
        if (isset($_GET['probe'])) {
            // Quick check that PHP can read the file, without sending the whole page.
            header('Content-Type: text/plain; charset=utf-8');
            echo 'ok: ' . strlen($html) . ' bytes, gzip ' . (function_exists('gzencode') ? 'available' : 'missing');
            return;
        }
        header('X-Frame-Options: SAMEORIGIN', true);
        erp_send_page(erp_slot_html($html));
        return;
    }

    $errors = [];
    if ($post && ($_POST['action'] ?? '') === 'dashboard') {
        if (!erp_can($me, 'receivables', 'admin')) {
            erp_forbidden($module);
        }
        $up = $_FILES['dashboard'] ?? null;
        if (!$up || $up['error'] !== UPLOAD_ERR_OK) {
            $errors[] = 'Choose the dashboard file (.html or the .zip it came in).';
        } elseif ($up['size'] > 20 * 1024 * 1024) {
            $errors[] = 'The file is larger than 20 MB.';
        } else {
            try {
                $html = erp_dashboard_html($up['tmp_name'], (string) $up['name']);
                if (!is_dir(dirname($file))) {
                    mkdir(dirname($file), 0700, true);
                }
                file_put_contents($file . '.new', $html);
                rename($file . '.new', $file);
                erp_flash('Dashboard file updated.');
                erp_redirect('/erp/m/receivables?manage=1');
            } catch (RuntimeException $ex) {
                $errors[] = $ex->getMessage();
            }
        }
    }
    if ($post && ($_POST['action'] ?? '') === 'delete_uploads') {
        if (!erp_can($me, 'receivables', 'edit')) {
            erp_forbidden($module);
        }
        $n = taj_uploads_delete($me, (array) ($_POST['uploads'] ?? []));
        erp_flash($n ? 'Deleted ' . $n . ' saved ' . ($n === 1 ? 'report' : 'reports') . '. Open dashboards update within a few seconds.' : 'Nothing was selected.');
        erp_redirect('/erp/m/receivables?manage=1#saved');
    }
    if ($post && ($_POST['action'] ?? '') === 'report_menu') {
        if (!erp_can($me, 'receivables', 'admin')) {
            erp_forbidden($module);
        }
        $shown = (array) ($_POST['shown'] ?? []);
        taj_hidden_set(array_diff(taj_report_ids(), $shown));
        $n = count(taj_hidden());
        erp_flash($n ? $n . ' ' . ($n === 1 ? 'report is' : 'reports are') . ' hidden from the dashboard menu.' : 'Every report is in the dashboard menu.');
        erp_redirect('/erp/m/receivables?manage=1#reports');
    }
    // The module opens full screen; admins reach this page with ?manage=1 to replace the file.
    if (!$post && is_file($file) && !isset($_GET['manage'])) {
        erp_redirect('/erp/m/receivables/dashboard');
    }
    erp_render('dashboard-host', ['me' => $me, 'module' => $module, 'hasFile' => is_file($file),
        'updated' => is_file($file) ? filemtime($file) : null, 'errors' => $errors,
        'uploads' => erp_can($me, 'receivables', 'edit') ? taj_uploads_list() : null,
        'hidden' => erp_can($me, 'receivables', 'admin') ? taj_hidden() : null]);
}

// Accepts the .html itself or a .zip holding one .html file.
function erp_dashboard_html(string $path, string $name): string
{
    $ext = strtolower(pathinfo($name, PATHINFO_EXTENSION));
    if ($ext === 'zip') {
        if (!class_exists('ZipArchive')) {
            throw new RuntimeException('This server cannot open .zip files. Unzip it on your computer and upload the index.html inside.');
        }
        $zip = new ZipArchive();
        if ($zip->open($path) !== true) {
            throw new RuntimeException('This is not a valid .zip file.');
        }
        $html = null;
        for ($i = 0; $i < $zip->numFiles; $i++) {
            $st = $zip->statIndex($i);
            if (preg_match('/\.html?$/i', $st['name']) && $st['size'] < 30 * 1024 * 1024) {
                $html = $zip->getFromIndex($i);
                break;
            }
        }
        $zip->close();
        if ($html === null || $html === false) {
            throw new RuntimeException('No .html file found inside the .zip.');
        }
    } elseif ($ext === 'html' || $ext === 'htm') {
        $html = file_get_contents($path);
    } else {
        throw new RuntimeException('Upload the dashboard as .html or .zip.');
    }
    if (stripos($html, '<html') === false) {
        throw new RuntimeException('That file does not look like a web page.');
    }
    return $html;
}
