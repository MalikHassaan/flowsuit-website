<?php
// FBR Active Taxpayer List (ATL, income tax) for HSEC suppliers (hassan, 2026-12-11: "once we list the vendor system
// should also check either its filer or non filer ... link it with the FBR portal for the ATL listing"; "make it automatic").
// FBR has no API: it publishes the whole list as one large Excel file (about 350 MB, 8 million rows in 21 sheets:
// SR_NO, NTN, NAME, BUSINESS_NAME). Once a day the server downloads it, reads only the NTN column, and marks each
// supplier Filer / Non-filer by its NTN or CNIC. Nothing of the list is kept except the result for our own suppliers.
//  * Runs from the app (the first HSEC visit after the list is 20 hours old starts it in the background) or from a
//    cPanel cron job: php ~/flowsuit-app/erp/atl-cron.php
//  * Memory stays small: the file is read as a stream, twice (shared strings, then the NTN column of each sheet).
//  * A file that does not look like the ATL (fewer than ATL_MIN_ROWS NTNs) changes nothing, so a broken download can
//    never turn every supplier into a non-filer.
//  * The result (when, which file, how many rows, and per supplier the NTN looked up and whether it was found) is kept in
//    flowsuit-data/atl/status.json. A supplier record itself is only written when its Filer answer changes.

const ATL_URL = 'https://fbr.gov.pk/Downloads/?id=3901&Type=Docs';
const ATL_MIN_ROWS = 1000000;
const ATL_STALE = 20 * 3600;

function atl_dir(): string
{
    $d = erp_data_dir() . '/atl';
    if (!is_dir($d)) {
        mkdir($d, 0700, true);
    }
    return $d;
}

// The key an NTN or CNIC is matched on: a 13-digit CNIC as is, an NTN as its first 7 digits (with or without the check digit).
function atl_key(string $s): string
{
    $d = preg_replace('/\D+/', '', $s);
    $n = strlen($d);
    if ($n === 13) {
        return $d;
    }
    if ($n === 8 || $n === 7) {
        return substr($d, 0, 7);
    }
    return '';
}

// Reads a zip member as a stream in chunks and calls $fn for each chunk (with a small overlap so no match is cut).
function atl_stream(string $file, string $member, callable $fn): void
{
    $h = @fopen('zip://' . $file . '#' . $member, 'rb');
    if (!$h) {
        throw new RuntimeException('The ATL file could not be opened (' . $member . ').');
    }
    $tail = '';
    while (!feof($h)) {
        $chunk = fread($h, 4 << 20);
        if ($chunk === false) {
            break;
        }
        $buf = $tail . $chunk;
        $cut = strrpos($buf, '<');
        if ($cut === false || feof($h)) {
            $cut = strlen($buf);
        }
        $fn(substr($buf, 0, $cut));
        $tail = substr($buf, $cut);
    }
    if ($tail !== '') {
        $fn($tail);
    }
    fclose($h);
}

// $keys: key => true for the NTNs / CNICs we look for. Returns ['found' => key => true, 'rows' => NTN cells read].
function atl_scan(string $file, array $keys): array
{
    $found = [];
    $rows = 0;
    $head = file_get_contents($file, false, null, 0, 4);
    if ($head !== "PK\x03\x04") {
        // A plain CSV / text export: NTN is the second column.
        $h = fopen($file, 'rb');
        while (($r = fgetcsv($h, 0, ',', '"', '')) !== false) {
            $k = atl_key((string) ($r[1] ?? ''));
            if ($k === '') {
                continue;
            }
            $rows++;
            if (isset($keys[$k])) {
                $found[$k] = true;
            }
        }
        fclose($h);
        return ['found' => $found, 'rows' => $rows];
    }
    $zip = new ZipArchive();
    if ($zip->open($file) !== true) {
        throw new RuntimeException('The ATL file is not a readable Excel file.');
    }
    $sheets = [];
    $hasShared = false;
    for ($i = 0; $i < $zip->numFiles; $i++) {
        $n = (string) $zip->getNameIndex($i);
        if (preg_match('#^xl/worksheets/sheet\d+\.xml$#', $n)) {
            $sheets[] = $n;
        } elseif ($n === 'xl/sharedStrings.xml') {
            $hasShared = true;
        }
    }
    $zip->close();
    natsort($sheets);
    if (!$sheets) {
        throw new RuntimeException('The ATL file has no sheets.');
    }
    // 1. Shared strings: the position of every string that is one of our keys.
    $idx = [];
    if ($hasShared) {
        $si = 0;
        atl_stream($file, 'xl/sharedStrings.xml', function (string $c) use (&$si, &$idx, $keys) {
            if (!preg_match_all('#<si>(?:<t[^>]*>([^<]*)</t>|(.*?)</si>)#s', $c, $m)) {
                return;
            }
            foreach ($m[1] as $j => $t) {
                if ($t === '' && $m[2][$j] !== '') {
                    $t = strip_tags($m[2][$j]);
                }
                $k = atl_key($t);
                if ($k !== '' && isset($keys[$k])) {
                    $idx[$si] = $k;
                }
                $si++;
            }
        });
    }
    // 2. The NTN column (B) of every sheet: a shared-string index, a number or an inline string.
    foreach ($sheets as $s) {
        atl_stream($file, $s, function (string $c) use (&$rows, &$found, $idx, $keys) {
            if (!preg_match_all('#<c r="B\d+"([^>]*)>(?:<v>([^<]*)</v>|<is><t[^>]*>([^<]*)</t>)#', $c, $m)) {
                return;
            }
            foreach ($m[1] as $j => $attr) {
                if ($m[2][$j] !== '' && str_contains($attr, 't="s"')) {
                    $rows++;
                    $k = $idx[(int) $m[2][$j]] ?? null;
                } else {
                    $k = atl_key($m[2][$j] !== '' ? $m[2][$j] : $m[3][$j]);
                    if ($k === '') {
                        continue;
                    }
                    $rows++;
                    $k = isset($keys[$k]) ? $k : null;
                }
                if ($k !== null) {
                    $found[$k] = true;
                }
            }
        });
    }
    return ['found' => $found, 'rows' => max(0, $rows - count($sheets))];   // each sheet's heading row "NTN"
}

// Every supplier (all companies), with the key its NTN field gives.
function atl_suppliers(PDO $db): array
{
    $out = [];
    foreach ($db->query("SELECT id, data FROM hsec_docs WHERE coll = 'vendors' AND data IS NOT NULL") as $r) {
        $v = json_decode((string) $r['data'], true);
        if (!is_array($v)) {
            continue;
        }
        $out[(string) $r['id']] = ['v' => $v, 'json' => (string) $r['data'], 'key' => atl_key((string) ($v['ntn'] ?? '') . '') ?: atl_key((string) ($v['cnic'] ?? ''))];
    }
    return $out;
}

// The last result lives in flowsuit-data/atl/status.json (not in the HSEC records, so it is not sent to every browser).
function atl_status(): array
{
    $j = @file_get_contents(atl_dir() . '/status.json');
    return $j ? (json_decode($j, true) ?: []) : [];
}

function atl_save_status(array $st): void
{
    file_put_contents(atl_dir() . '/status.json.new', json_encode($st, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PRETTY_PRINT));
    rename(atl_dir() . '/status.json.new', atl_dir() . '/status.json');
}

// Applies a scanned list to the suppliers. Returns the counts shown to people.
function atl_apply(string $file, string $source): array
{
    $db = hsec_db();
    $sup = atl_suppliers($db);
    $keys = [];
    foreach ($sup as $s) {
        if ($s['key'] !== '') {
            $keys[$s['key']] = true;
        }
    }
    $t0 = microtime(true);
    $scan = atl_scan($file, $keys);
    if ($scan['rows'] < ATL_MIN_ROWS) {
        throw new RuntimeException('The downloaded file has only ' . number_format($scan['rows']) . ' NTNs, so it is not the full ATL. Suppliers were not changed.');
    }
    $today = date('Y-m-d');
    $res = [];
    $n = ['filer' => 0, 'non' => 0, 'none' => 0, 'changed' => 0];
    $db->exec('BEGIN IMMEDIATE');
    try {
        foreach ($sup as $id => $s) {
            if ($s['key'] === '') {
                $n['none']++;
                $res[$id] = ['name' => (string) ($s['v']['name'] ?? ''), 'ntn' => '', 'on' => null];
                continue;
            }
            $on = isset($scan['found'][$s['key']]);
            $n[$on ? 'filer' : 'non']++;
            $res[$id] = ['name' => (string) ($s['v']['name'] ?? ''), 'ntn' => (string) ($s['v']['ntn'] ?? ''), 'on' => $on];
            $want = $on ? 'Yes' : 'No';
            if (($s['v']['filer'] ?? '') !== $want) {
                $new = $s['v'];
                $was = (string) ($new['filer'] ?? '');
                $new['filer'] = $want;
                $new['atlChecked'] = $today;
                $new['atlNote'] = ($on ? 'On' : 'Not on') . ' the FBR ATL of ' . $today . ($was !== '' ? ' (was ' . $was . ')' : '');
                $v = (int) $db->query('SELECT COALESCE(MAX(ver), 0) + 1 FROM hsec_docs')->fetchColumn();
                hsec_put($db, ['id' => 0], 'vendors', (string) $id, json_encode($new, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES), $s['json'], $v);
                $n['changed']++;
            }
        }
        $db->exec('COMMIT');
        atl_save_status(['ok' => true, 'at' => date('Y-m-d H:i'), 'ts' => time(), 'source' => $source, 'rows' => $scan['rows'],
            'secs' => (int) round(microtime(true) - $t0), 'counts' => $n, 'results' => $res]);
    } catch (Throwable $ex) {
        if ($db->inTransaction()) {
            $db->exec('ROLLBACK');
        }
        throw $ex;
    }
    return $n;
}

// Downloads $url to $part. FBR's server turns some connections away (TLS errors), so a few ways are tried in turn:
// the normal one, then IPv4 with TLS 1.2 and older ciphers allowed, then plain http. Certificates are always checked.
function atl_download(string $url, string $part): void
{
    $tries = [
        'normal' => [$url, []],
        'IPv4 + TLS 1.2' => [$url, [CURLOPT_IPRESOLVE => CURL_IPRESOLVE_V4, CURLOPT_SSLVERSION => CURL_SSLVERSION_TLSv1_2,
            CURLOPT_SSL_CIPHER_LIST => 'DEFAULT@SECLEVEL=1', CURLOPT_HTTP_VERSION => CURL_HTTP_VERSION_1_1]],
        'http' => [preg_replace('#^https://#i', 'http://', $url), [CURLOPT_IPRESOLVE => CURL_IPRESOLVE_V4, CURLOPT_HTTP_VERSION => CURL_HTTP_VERSION_1_1]],
    ];
    $errs = [];
    foreach ($tries as $name => [$u, $opt]) {
        $out = fopen($part, 'wb');
        $ch = curl_init($u);
        curl_setopt_array($ch, $opt + [CURLOPT_FILE => $out, CURLOPT_FOLLOWLOCATION => true, CURLOPT_MAXREDIRS => 5,
            CURLOPT_CONNECTTIMEOUT => 30, CURLOPT_TIMEOUT => 1800, CURLOPT_FAILONERROR => true,
            CURLOPT_USERAGENT => 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36',
            CURLOPT_HTTPHEADER => ['Accept: */*', 'Accept-Language: en-US,en;q=0.9']]);
        $ok = curl_exec($ch);
        $err = curl_error($ch);
        $ip = (string) curl_getinfo($ch, CURLINFO_PRIMARY_IP);
        curl_close($ch);
        fclose($out);
        if ($ok && filesize($part) > 0) {
            return;
        }
        $errs[] = $name . ': ' . ($err ?: 'empty answer') . ($ip !== '' ? ' [' . $ip . ']' : '');
    }
    throw new RuntimeException('Could not download the ATL from FBR (' . implode('; ', $errs) . ').');
}

// Downloads the list from FBR (or the address saved in the ERP setting atl_url) and applies it.
function atl_run(string $why): array
{
    @set_time_limit(0);
    @ini_set('memory_limit', '256M');
    $dir = atl_dir();
    $lock = fopen($dir . '/run.lock', 'c');
    if (!$lock || !flock($lock, LOCK_EX | LOCK_NB)) {
        return ['busy' => true];
    }
    $url = erp_setting('atl_url') ?: ATL_URL;
    $part = $dir . '/atl.download';
    try {
        atl_download($url, $part);
        $n = atl_apply($part, 'FBR download, ' . number_format(filesize($part) / 1048576, 0) . ' MB (' . $why . ')');
        return ['ok' => true] + $n;
    } catch (Throwable $ex) {
        $st = atl_status();
        $st['lastError'] = ['at' => date('Y-m-d H:i'), 'ts' => time(), 'msg' => $ex->getMessage()];
        $st['ok'] = $st['ok'] ?? false;
        atl_save_status($st);
        @file_put_contents(erp_data_dir() . '/erp-errors.log', '[' . date('Y-m-d H:i:s') . '] ATL ' . $ex->getMessage() . "\n", FILE_APPEND);
        return ['error' => $ex->getMessage()];
    } finally {
        @unlink($part);
        flock($lock, LOCK_UN);
        fclose($lock);
    }
}

// Is a fresh check due? (last good or failed attempt older than ATL_STALE, and none running)
function atl_due(): bool
{
    $st = atl_status();
    // Once the laptop sends the list, the server stops trying FBR itself unless the laptop has missed two days.
    if (str_starts_with((string) ($st['source'] ?? ''), 'Laptop') && time() - (strtotime((string) ($st['at'] ?? '')) ?: 0) < 48 * 3600) {
        return false;
    }
    $last = max(strtotime((string) ($st['at'] ?? '')) ?: 0, strtotime((string) ($st['lastError']['at'] ?? '')) ?: 0,
        (int) @filemtime(atl_dir() . '/started'));
    return time() - $last > ATL_STALE;
}

// GET /erp/m/hsec/api/atl: the last result (per-supplier lines for people who can edit HSEC).
// POST {"force": true}: start a check now (admins); POST {}: start one only if due (anyone with HSEC access).
// The answer comes first and the work goes on in the background where the server allows it.
function atl_api(array $me, string $method): void
{
    if ($method === 'GET') {
        $st = atl_status();
        if (!erp_can($me, 'hsec', 'edit')) {
            unset($st['results']);
        }
        $sf = atl_dir() . '/started';
        $done = max((int) ($st['ts'] ?? 0) ?: (strtotime((string) ($st['at'] ?? '')) ?: 0) + 59,
            (int) ($st['lastError']['ts'] ?? 0) ?: (strtotime((string) ($st['lastError']['at'] ?? '')) ?: 0) + 59);
        clearstatcache();
        $st['running'] = is_file($sf) && time() - filemtime($sf) < 3600 && $done < filemtime($sf);
        $st['due'] = atl_due();
        $st['admin'] = (bool) $me['is_admin'];
        $st['laptop'] = erp_setting('atl_key') !== null;
        taj_json($st);
    }
    $in = json_decode((string) file_get_contents('php://input'), true) ?: [];
    if (!empty($in['script'])) {
        if (!$me['is_admin']) {
            taj_json(['error' => 'Only an admin can make the laptop script.']);
        }
        $key = bin2hex(random_bytes(24));
        erp_setting_set('atl_key', hash('sha256', $key));
        taj_json(['ok' => true, 'name' => 'flowsuit-fbr-atl.ps1', 'b64' => base64_encode(atl_script($key))]);   // base64: no path rewriting
    }
    $force = !empty($in['force']) && $me['is_admin'];
    if (!$force && !atl_due()) {
        taj_json(['ok' => true, 'started' => false]);
    }
    touch(atl_dir() . '/started');
    if (function_exists('session_write_close')) {
        session_write_close();
    }
    ignore_user_abort(true);
    $body = json_encode(['ok' => true, 'started' => true]);
    header('Content-Type: application/json; charset=utf-8');
    header('Content-Length: ' . strlen($body));
    header('Connection: close');
    echo $body;
    if (function_exists('fastcgi_finish_request')) {
        fastcgi_finish_request();
    } elseif (function_exists('litespeed_finish_request')) {
        litespeed_finish_request();
    } else {
        @ob_end_flush();
        flush();
    }
    atl_run($force ? 'checked now by ' . $me['name'] : 'daily check');
    exit;
}

// POST /erp/atl-upload: the laptop script sends the list it downloaded from FBR in pieces (FBR turns the hosting
// server away; hassan chose the laptop route 2026-12-11). Header X-ATL-Key; ?info=1 gives the piece size, then
// ?id=<run>&n=<0..of-1>&of=<count> with the raw bytes. After the last piece the list is checked and applied.
function atl_upload(): void
{
    $sent = (string) ($_SERVER['HTTP_X_ATL_KEY'] ?? '');
    $hash = erp_setting('atl_key');
    if ($sent === '' || erp_too_many_attempts() || !$hash || !hash_equals($hash, hash('sha256', $sent))) {
        erp_db()->prepare('INSERT INTO login_attempts (ip, at) VALUES (?, ?)')->execute([erp_ip(), time()]);
        taj_json(['error' => 'Key not accepted. Make a new laptop script in HSEC > Payables > FBR ATL check.'], 403);
    }
    $bytes = function (string $v): int {
        $n = (int) $v;
        $u = strtolower(substr(trim($v), -1));
        return $u === 'g' ? $n << 30 : ($u === 'm' ? $n << 20 : ($u === 'k' ? $n << 10 : $n));
    };
    if (isset($_GET['info'])) {
        $lim = min(array_filter([$bytes((string) ini_get('post_max_size')), 32 << 20]));
        taj_json(['ok' => true, 'chunk' => max(1 << 20, min(16 << 20, $lim - (256 << 10)))]);
    }
    $id = preg_replace('/[^a-f0-9]/', '', strtolower((string) ($_GET['id'] ?? '')));
    $n = (int) ($_GET['n'] ?? -1);
    $of = (int) ($_GET['of'] ?? 0);
    if (strlen($id) < 16 || $of < 1 || $of > 2000 || $n < 0 || $n >= $of || ($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') {
        taj_json(['error' => 'Bad request.'], 400);
    }
    $dir = atl_dir();
    foreach (glob($dir . '/up-*') ?: [] as $old) {
        if (filemtime($old) < time() - 86400) {
            @unlink($old);
        }
    }
    $part = $dir . '/up-' . $id . '.part';
    $cnt = $dir . '/up-' . $id . '.n';
    $have = is_file($cnt) ? (int) file_get_contents($cnt) : 0;
    if ($n < $have) {
        taj_json(['ok' => true, 'have' => $have]);   // a piece sent again after a lost answer
    }
    if ($n !== $have) {
        taj_json(['error' => 'Piece ' . $n . ' came before piece ' . $have . '.', 'have' => $have], 409);
    }
    $in = fopen('php://input', 'rb');
    $out = fopen($part, $n === 0 ? 'wb' : 'ab');
    $len = stream_copy_to_stream($in, $out);
    fclose($in);
    fclose($out);
    if (!$len) {
        taj_json(['error' => 'Piece ' . $n . ' arrived empty (too big for the server?).'], 400);
    }
    file_put_contents($cnt, (string) ($n + 1));
    if ($n + 1 < $of) {
        taj_json(['ok' => true, 'have' => $n + 1]);
    }
    // Last piece: answer the laptop, then check and apply the list.
    @unlink($cnt);
    $file = $dir . '/atl.upload';
    rename($part, $file);
    touch($dir . '/started');
    $mb = number_format(filesize($file) / 1048576, 0);
    $body = json_encode(['ok' => true, 'done' => true, 'mb' => $mb]);
    header('Content-Type: application/json; charset=utf-8');
    header('Content-Length: ' . strlen($body));
    header('Connection: close');
    ignore_user_abort(true);
    echo $body;
    if (function_exists('fastcgi_finish_request')) {
        fastcgi_finish_request();
    } elseif (function_exists('litespeed_finish_request')) {
        litespeed_finish_request();
    } else {
        @ob_end_flush();
        flush();
    }
    @set_time_limit(0);
    @ini_set('memory_limit', '256M');
    $lock = fopen($dir . '/run.lock', 'c');
    if ($lock && flock($lock, LOCK_EX)) {
        try {
            atl_apply($file, 'Laptop download, ' . $mb . ' MB');
        } catch (Throwable $ex) {
            $st = atl_status();
            $st['lastError'] = ['at' => date('Y-m-d H:i'), 'ts' => time(), 'msg' => $ex->getMessage()];
            atl_save_status($st);
            @file_put_contents(erp_data_dir() . '/erp-errors.log', '[' . date('Y-m-d H:i:s') . '] ATL upload ' . $ex->getMessage() . "\n", FILE_APPEND);
        } finally {
            flock($lock, LOCK_UN);
            fclose($lock);
        }
    }
    @unlink($file);
    exit;
}

// The Windows script: downloads the ATL from FBR once a day, the first time the laptop is used (sign-in, unlock, or 9 AM) and sends it
// to the server. Run once by hand to set up the task; the task runs it with -Run.
function atl_script(string $key): string
{
    $host = $_SERVER['HTTP_HOST'] ?? 'flowsuit.net';
    $ps = <<<'PS'
# FlowSuit: FBR Active Taxpayer List (ATL) for HSEC suppliers, once a day the first time the laptop is used.
# Downloads the ATL from FBR on this laptop and sends it to FlowSuit, which marks each supplier Filer / Non-filer.
# Keep this file private. Made {MADE}. Making a new script in HSEC switches this one off.
# First time: right-click this file and choose "Run with PowerShell". That sets up the daily task and runs it now.
param([switch]$Run)
$key = '{KEY}'
$fbr = '{FBR}'
$up = 'https://{HOST}/erp/atl-upload'
$folder = Join-Path $env:LOCALAPPDATA 'FlowSuit ATL'
New-Item -ItemType Directory -Force -Path $folder | Out-Null
$log = Join-Path $folder 'atl-log.txt'
function Note($t) { Add-Content -Path $log -Value ((Get-Date -Format 'yyyy-MM-dd HH:mm') + '  ' + $t); if (-not $Run) { Write-Host $t } }

if (-not $Run) {
    $me = $MyInvocation.MyCommand.Path
    $act = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument ('-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "' + $me + '" -Run')
    # Runs at sign-in and when the laptop is unlocked or woken, plus a daily time as a fallback; the script itself
    # does the work only once per day.
    $trg = @((New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME), (New-ScheduledTaskTrigger -Daily -At '9:00 AM'))
    try {
        $cls = Get-CimClass -Namespace 'Root/Microsoft/Windows/TaskScheduler' -ClassName 'MSFT_TaskSessionStateChangeTrigger'
        $trg += New-CimInstance -CimClass $cls -Property @{ StateChange = 8 } -ClientOnly
    } catch { }
    $set = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -RunOnlyIfNetworkAvailable -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 15) -ExecutionTimeLimit (New-TimeSpan -Hours 2)
    # Sign-in and unlock triggers need administrator rights; without them the task keeps the 9:00 AM time and a
    # shortcut in the Startup folder runs it at every sign-in.
    try {
        Register-ScheduledTask -TaskName 'FlowSuit FBR ATL' -Description 'Downloads the FBR ATL and sends it to FlowSuit HSEC, once a day when the laptop is first used' -Action $act -Trigger $trg -Settings $set -Force -ErrorAction Stop | Out-Null
    } catch {
        Register-ScheduledTask -TaskName 'FlowSuit FBR ATL' -Description 'Downloads the FBR ATL and sends it to FlowSuit HSEC, once a day when the laptop is first used' -Action $act -Trigger (New-ScheduledTaskTrigger -Daily -At '9:00 AM') -Settings $set -Force | Out-Null
        $lnk = Join-Path ([Environment]::GetFolderPath('Startup')) 'FlowSuit FBR ATL.lnk'
        $sc = (New-Object -ComObject WScript.Shell).CreateShortcut($lnk)
        $sc.TargetPath = 'powershell.exe'
        $sc.Arguments = '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "' + $me + '" -Run'
        $sc.WindowStyle = 7
        $sc.Save()
    }
    Write-Host 'Daily ATL check is set up (task "FlowSuit FBR ATL"): once a day, the first time the laptop is used. Running it now; the download is about 350 MB...'
}

[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$ProgressPreference = 'SilentlyContinue'
$file = Join-Path $folder 'ATL.xlsx'
$done = Join-Path $folder 'last-ok.txt'
$today = Get-Date -Format 'yyyy-MM-dd'
if ($Run -and (Test-Path $done) -and ((Get-Content $done -ErrorAction SilentlyContinue) -eq $today)) { exit 0 }   # already sent today
try {
    $ok = $false
    for ($try = 1; $try -le 3 -and -not $ok; $try++) {
        try {
            Invoke-WebRequest -Uri $fbr -OutFile $file -UseBasicParsing -TimeoutSec 3600 -UserAgent 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36'
            $ok = $true
        } catch {
            $last = $_.Exception.Message
            if ($try -lt 3) { Start-Sleep -Seconds 300 }
        }
    }
    if (-not $ok) { throw ('FBR download failed: ' + $last) }
    $len = (Get-Item $file).Length
    $rd = [IO.File]::OpenRead($file); $head = New-Object byte[] 2; [void]$rd.Read($head, 0, 2); $rd.Close()
    if ($len -lt 50MB -or $head[0] -ne 80 -or $head[1] -ne 75) { throw ('FBR did not send the Excel list (got ' + [math]::Round($len / 1MB, 1) + ' MB). The FBR link may have changed.') }
    $h = @{ 'X-ATL-Key' = $key }
    $chunk = [int](Invoke-RestMethod -Uri ($up + '?info=1') -Headers $h -UseBasicParsing -TimeoutSec 60).chunk
    $id = [guid]::NewGuid().ToString('N')
    $of = [int][math]::Ceiling($len / $chunk)
    $fs = [IO.File]::OpenRead($file)
    try {
        $buf = New-Object byte[] $chunk
        for ($n = 0; $n -lt $of; $n++) {
            $got = 0
            while ($got -lt $chunk) { $r = $fs.Read($buf, $got, $chunk - $got); if ($r -le 0) { break }; $got += $r }
            if ($got -eq $chunk) { $body = $buf } else { $body = New-Object byte[] $got; [Array]::Copy($buf, $body, $got) }
            $sent = $false
            for ($t = 1; $t -le 4 -and -not $sent; $t++) {
                try {
                    $res = Invoke-RestMethod -Method Post -Uri ($up + '?id=' + $id + '&n=' + $n + '&of=' + $of) -Headers $h -Body $body -ContentType 'application/octet-stream' -UseBasicParsing -TimeoutSec 600
                    $sent = $true
                } catch {
                    $last = $_.Exception.Message
                    Start-Sleep -Seconds (20 * $t)
                }
            }
            if (-not $sent) { throw ('Sending piece ' + ($n + 1) + ' of ' + $of + ' failed: ' + $last) }
        }
    } finally { $fs.Close() }
    Set-Content -Path $done -Value $today
    Note ('OK: ' + [math]::Round($len / 1MB) + ' MB sent to FlowSuit in ' + $of + ' pieces. Results: HSEC > Payables > FBR ATL check.')
} catch {
    Note ('FAILED: ' + $_.Exception.Message)
    if (-not $Run) { Read-Host 'Press Enter to close' }
    exit 1
} finally {
    Remove-Item $file -ErrorAction SilentlyContinue
}
if (-not $Run) { Read-Host 'Done. Press Enter to close' }
PS;
    $ps = strtr($ps, ['{MADE}' => erp_now(), '{KEY}' => $key, '{HOST}' => $host, '{FBR}' => str_replace("'", "''", erp_setting('atl_url') ?: ATL_URL)]);
    return str_replace("\n", "\r\n", $ps) . "\r\n";
}
