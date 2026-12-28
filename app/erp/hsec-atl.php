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
// Column letters to a 0-based number: A => 0, B => 1, AA => 26.
function atl_colno(string $l): int
{
    $n = 0;
    foreach (str_split(strtoupper($l)) as $ch) {
        $n = $n * 26 + ord($ch) - 64;
    }
    return $n - 1;
}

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

// Reads a zip member (or, with $member '', the plain file) from decompressed byte $off, in chunks that always end
// just before the last $mark (so no record is ever cut in two), and calls $fn on each. Stops after $deadline once a
// chunk is done and returns ['off' => where to go on from, 'eof' => true when the whole member was read].
function atl_stream(string $file, string $member, int $off, string $mark, callable $fn, float $deadline = INF): array
{
    $h = @fopen($member === '' ? $file : 'zip://' . $file . '#' . $member, 'rb');
    if (!$h) {
        throw new RuntimeException('The ATL file could not be opened (' . ($member ?: 'file') . ').');
    }
    if ($off > 0) {
        if ($member === '') {
            fseek($h, $off);
        } else {
            for ($left = $off; $left > 0 && !feof($h);) {
                $x = fread($h, min($left, 8 << 20));
                if ($x === false || $x === '') {
                    break;
                }
                $left -= strlen($x);
            }
        }
    }
    $tail = '';
    while (true) {
        $chunk = feof($h) ? '' : fread($h, 4 << 20);
        $end = feof($h) || $chunk === false;
        $buf = $tail . ($chunk ?: '');
        if ($end) {
            if ($buf !== '') {
                $fn($buf);
            }
            fclose($h);
            return ['off' => $off + strlen($buf), 'eof' => true];
        }
        $cut = strrpos($buf, $mark);
        if (!$cut) {
            if (strlen($buf) > (48 << 20)) {
                throw new RuntimeException('The ATL file is laid out differently than expected (no ' . $mark . ' in ' . ($member ?: 'file') . ').');
            }
            $tail = $buf;            // no whole record yet: read more
            continue;
        }
        $fn(substr($buf, 0, $cut));
        $off += $cut;
        $tail = substr($buf, $cut);
        if (microtime(true) > $deadline) {
            fclose($h);
            return ['off' => $off, 'eof' => false];
        }
    }
}

// The look-up table: every NTN / CNIC on the list with its name, so anyone can be checked by number (hassan,
// 2026-12-14). Built while the list is read into lookup-new.sqlite and swapped in once the whole list was read. Only
// FBR's own file layout carries the names next to the numbers; an Excel re-save of it gives numbers without names.
function atl_lookup_db(string $which): PDO
{
    static $h = [];
    if (!isset($h[$which])) {
        $h[$which] = new PDO('sqlite:' . atl_dir() . '/' . $which . '.sqlite');
        $h[$which]->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);
        $h[$which]->exec('PRAGMA synchronous = OFF');
        $h[$which]->exec('CREATE TABLE IF NOT EXISTS t (k INTEGER PRIMARY KEY, n TEXT NOT NULL)');
    }
    return $h[$which];
}

function atl_lookup_add(array $rows): void
{
    if (!$rows) {
        return;
    }
    $db = atl_lookup_db('lookup-new');
    $st = $db->prepare('INSERT OR IGNORE INTO t (k, n) VALUES (?, ?)');
    $db->beginTransaction();
    foreach ($rows as [$k, $n]) {
        $st->execute([$k, $n]);
    }
    $db->commit();
}

// After a full, accepted read: the new table replaces the old one.
function atl_lookup_finish(): int
{
    $new = atl_dir() . '/lookup-new.sqlite';
    if (!is_file($new)) {
        return 0;
    }
    $n = (int) atl_lookup_db('lookup-new')->query('SELECT COUNT(*) FROM t')->fetchColumn();
    if ($n >= ATL_MIN_ROWS) {
        rename($new, atl_dir() . '/lookup.sqlite');
    } else {
        @unlink($new);
    }
    return $n;
}

// One number: what the list says about it.
// A business name reduced for matching: capitals, no punctuation, without M/S, Pvt, Ltd, Company and the like.
function atl_norm(string $s): string
{
    $s = ' ' . preg_replace('/[^A-Z0-9]+/', ' ', strtoupper($s)) . ' ';
    $s = preg_replace('/ (M S|MS|MESSRS|THE|PVT|PRIVATE|LTD|LIMITED|CO|COMPANY|SMC|AND|OF) /', ' ', $s);
    $s = preg_replace('/ (PVT|PRIVATE|LTD|LIMITED|CO|COMPANY|SMC|AND|OF) /', ' ', $s);   // overlapping words
    $s = trim(preg_replace('/\s+/', ' ', $s));
    return strlen($s) >= 4 ? $s : '';
}

// Suppliers with no NTN / CNIC matched by name against the FBR list (hassan 2026-12-15: "add the same for the
// existing suppliers"). The list (lookup.sqlite, ~8M names) is read in steps of a few seconds; the answer is a list of
// candidates per supplier for a person to confirm, never applied by itself (many businesses share a name). When the
// read is complete, suppliers that already have an NTN get their FBR name.
function atl_namematch(bool $restart): array
{
    $lf = atl_dir() . '/lookup.sqlite';
    if (!is_file($lf)) {
        return ['error' => 'The search list is made the next time the laptop sends the FBR list.'];
    }
    $sf = atl_dir() . '/namematch.json';
    $S = $restart ? null : json_decode((string) @file_get_contents($sf), true);
    $db = new PDO('sqlite:' . $lf);
    if (!$S || ($S['list'] ?? 0) !== filemtime($lf)) {
        $want = [];
        foreach (atl_suppliers(hsec_db()) as $id => $x) {
            $n = atl_norm((string) ($x['v']['name'] ?? ''));
            if ($x['key'] === '' && $n !== '') {
                $want[$n][] = (string) $id;
            }
        }
        $S = ['list' => filemtime($lf), 'want' => $want, 'last' => -1, 'seen' => 0, 'total' => (int) $db->query('SELECT COUNT(*) FROM t')->fetchColumn(), 'hits' => [], 'done' => false];
    }
    $t0 = microtime(true);
    $q = $db->prepare('SELECT k, n FROM t WHERE k > ? ORDER BY k LIMIT 50000');
    while (!$S['done'] && microtime(true) - $t0 < 8) {
        $q->execute([$S['last']]);
        $rows = $q->fetchAll(PDO::FETCH_NUM);
        if (!$rows) {
            $S['done'] = true;
            break;
        }
        foreach ($rows as [$k, $n]) {
            $parts = array_unique(array_filter(array_map('atl_norm', preg_split('#\s*[/,]\s*#', (string) preg_replace('#\bM\s*/\s*S\b#i', ' ', (string) $n)))));
            foreach ($parts as $pn) {
                foreach ($S['want'][$pn] ?? [] as $vid) {
                    if (count($S['hits'][$vid] ?? []) < 6) {
                        $S['hits'][$vid][] = [(string) $k, (string) $n];
                    }
                }
            }
        }
        $S['seen'] += count($rows);
        $S['last'] = (int) end($rows)[0];
    }
    $filled = 0;
    if ($S['done'] && empty($S['filled'])) {
        $hdb = hsec_db();
        foreach (atl_suppliers($hdb) as $id => $x) {
            if ($x['key'] === '' || trim((string) ($x['v']['fbrName'] ?? '')) !== '') {
                continue;
            }
            $nm = atl_name_of($x['key']) ?: 'Not on the FBR ATL';
            $new = $x['v'];
            $new['fbrName'] = $nm;
            $new['atlChecked'] = $new['atlChecked'] ?? date('Y-m-d');
            $v = (int) $hdb->query('SELECT COALESCE(MAX(ver), 0) + 1 FROM hsec_docs')->fetchColumn();
            hsec_put($hdb, ['id' => 0], 'vendors', (string) $id, json_encode($new, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES), $x['json'], $v);
            $filled++;
        }
        $S['filled'] = true;
    }
    file_put_contents($sf, json_encode($S));
    return ['done' => $S['done'], 'pct' => $S['total'] ? (int) min(100, floor($S['seen'] / $S['total'] * 100)) : 100,
        'hits' => $S['hits'], 'asked' => array_sum(array_map('count', $S['want'])), 'filled' => $filled];
}

// The name on the FBR list for a key, '' when there is no search list yet.
function atl_name_of(string $k): string
{
    static $db = null;
    if ($db === null) {
        if (!is_file(atl_dir() . '/lookup.sqlite')) {
            return '';
        }
        $db = new PDO('sqlite:' . atl_dir() . '/lookup.sqlite');
    }
    $r = $db->prepare('SELECT n FROM t WHERE k = ?');
    $r->execute([(int) $k]);
    return (string) ($r->fetchColumn() ?: '');
}

// Name search on the FBR list (hassan, 2026-12-28: "search by name also"). The ~8.5M names are not indexed, so the
// list is read in slices of 200,000 rows for up to ~7 seconds per request; the page asks again with ?after= until it is
// done or has enough matches. Every typed word must appear, in that order (LIKE %W1%W2%).
function atl_name_search(string $q, int $after): array
{
    $lf = atl_dir() . '/lookup.sqlite';
    if (!is_file($lf)) {
        return ['error' => 'The search list is made the next time the laptop sends the FBR list.'];
    }
    preg_match_all('/[A-Z0-9]+/', strtoupper($q), $m);
    $words = array_values(array_filter($m[0], fn($w) => !in_array($w, ['M', 'S', 'MS', 'PVT', 'LTD', 'PRIVATE', 'LIMITED', 'THE', 'CO', 'AND', 'OF'], true)));
    if (strlen(implode('', $words)) < 3) {
        return ['error' => 'Type at least 3 letters of the name (words like Pvt, Ltd and M/S are left out).'];
    }
    $like = '%' . implode('%', $words) . '%';
    $db = new PDO('sqlite:' . $lf);
    $cf = atl_dir() . '/lookup-count.json';
    $c = json_decode((string) @file_get_contents($cf), true);
    if (($c['at'] ?? 0) !== filemtime($lf)) {
        $c = ['at' => filemtime($lf), 'n' => (int) $db->query('SELECT COUNT(*) FROM t')->fetchColumn(),
            'min' => (int) $db->query('SELECT MIN(k) FROM t')->fetchColumn(), 'max' => (int) $db->query('SELECT MAX(k) FROM t')->fetchColumn()];
        @file_put_contents($cf, json_encode($c));
    }
    $edge = $db->prepare('SELECT k FROM t WHERE k > ? ORDER BY k LIMIT 1 OFFSET 199999');
    $find = $db->prepare('SELECT k, n FROM t WHERE k > ? AND k <= ? AND n LIKE ? LIMIT 60');
    $below = $db->prepare('SELECT COUNT(*) FROM t WHERE k <= ?');
    $hits = [];
    $t0 = microtime(true);
    $done = false;
    while (microtime(true) - $t0 < 7 && count($hits) < 50) {
        $edge->execute([$after]);
        $to = $edge->fetchColumn();
        $to = $to === false ? PHP_INT_MAX : (int) $to;
        $find->execute([$after, $to, $like]);
        foreach ($find->fetchAll(PDO::FETCH_NUM) as [$k, $n]) {
            $hits[] = [(string) $k, (string) $n];
        }
        $after = $to;
        if ($to === PHP_INT_MAX) {
            $done = true;
            break;
        }
    }
    $pct = 100;
    if (!$done) {
        $below->execute([$after]);
        $pct = $c['n'] ? (int) min(99, floor($below->fetchColumn() / $c['n'] * 100)) : 0;
    }
    return ['hits' => array_slice($hits, 0, 60), 'next' => $done ? null : $after, 'pct' => $pct, 'listAt' => atl_status()['at'] ?? null];
}

function atl_lookup(string $q): array
{
    $k = atl_key($q);
    if ($k === '') {
        return ['error' => 'Type an NTN (7 digits, or 7 digits and the check digit) or a 13-digit CNIC.'];
    }
    $out = ['key' => $k];
    $st = atl_status();
    $out['listAt'] = $st['at'] ?? null;
    if (!is_file(atl_dir() . '/lookup.sqlite')) {
        return $out + ['error' => 'The search list is made the next time the laptop sends the FBR list.'];
    }
    $db = new PDO('sqlite:' . atl_dir() . '/lookup.sqlite');
    $r = $db->prepare('SELECT n FROM t WHERE k = ?');
    $r->execute([(int) $k]);
    $n = $r->fetchColumn();
    return $out + ['found' => $n !== false, 'name' => $n === false ? '' : (string) $n];
}

// A fresh scan of $file for $keys (key => true for the NTNs / CNICs we look for). Scanned in steps by atl_scan_step.
function atl_scan_init(string $file, array $keys): array
{
    @unlink(atl_dir() . '/lookup-new.sqlite');
    $S = ['keys' => $keys, 'phase' => 'csv', 'sheets' => [], 'sheet' => 0, 'off' => 0, 'si' => 0, 'sst' => null, 'idx' => [], 'rows' => 0, 'found' => []];
    if (file_get_contents($file, false, null, 0, 4) !== "PK\x03\x04") {
        return $S;                   // a plain CSV / text export: NTN is the second column
    }
    $zip = new ZipArchive();
    if ($zip->open($file) !== true) {
        throw new RuntimeException('The ATL file is not a readable Excel file.');
    }
    $shared = false;
    $S['size'] = [];
    for ($i = 0; $i < $zip->numFiles; $i++) {
        $n = (string) $zip->getNameIndex($i);
        $S['size'][$n] = (int) ($zip->statIndex($i)['size'] ?? 0);
        if (preg_match('#^xl/worksheets/sheet\d+\.xml$#', $n)) {
            $S['sheets'][] = $n;
        } elseif ($n === 'xl/sharedStrings.xml') {
            $shared = true;
        }
    }
    $zip->close();
    natsort($S['sheets']);
    $S['sheets'] = array_values($S['sheets']);
    if (!$S['sheets']) {
        throw new RuntimeException('The ATL file has no sheets.');
    }
    $S['phase'] = $shared ? 'strings' : 'sheets';
    // Tag prefixes (some programs write <x:row> instead of <row>) and, for error messages, the tag names in use.
    $S['ps'] = $S['pw'] = '';
    $S['tags'] = '';
    foreach (array_filter([$shared ? 'xl/sharedStrings.xml' : '', $S['sheets'][0]]) as $mem) {
        $h = @fopen('zip://' . $file . '#' . $mem, 'rb');
        $head = $h ? (string) fread($h, 1 << 16) : '';
        if ($h) {
            fclose($h);
        }
        if (preg_match('#<(\w+:)?(sst|worksheet)\b#', $head, $m)) {
            $S[$m[2] === 'sst' ? 'ps' : 'pw'] = $m[1] ?? '';
        }
        preg_match_all('#<([\w:]+)#', $head, $m);
        $S['tags'] .= basename($mem) . ': ' . implode(' ', array_slice(array_unique($m[1]), 0, 12)) . '. ';
    }
    return $S;
}

// How far a step-wise scan has got, 0-100 (texts count as half the work when the file has them).
function atl_progress(array $S): int
{
    $sz = $S['size'] ?? [];
    $sheets = $S['sheets'] ?? [];
    if (($S['phase'] ?? '') === 'done') {
        return 100;
    }
    $hasStr = isset($sz['xl/sharedStrings.xml']);
    $done = 0.0;
    if (($S['phase'] ?? '') === 'strings') {
        $done = ($S['off'] ?? 0) / max(1, $sz['xl/sharedStrings.xml'] ?? 1) * 0.5;
    } elseif (($S['phase'] ?? '') === 'sheets' && $sheets) {
        $cur = $sheets[$S['sheet']] ?? '';
        $part = (($S['sheet'] ?? 0) + ($S['off'] ?? 0) / max(1, $sz[$cur] ?? 1)) / count($sheets);
        $done = $hasStr ? 0.5 + $part * 0.5 : $part;
    }
    return (int) max(0, min(99, floor($done * 100)));
}

// Scans on until done or past $deadline. Returns true when the whole file has been read.
function atl_scan_step(string $file, array &$S, float $deadline = INF): bool
{
    $keys = $S['keys'];
    if ($S['phase'] === 'csv') {
        $r = atl_stream($file, '', $S['off'], "\n", function (string $c) use (&$S, $keys) {
            foreach (explode("\n", $c) as $line) {
                $k = atl_key((string) (str_getcsv($line, ',', '"', '')[1] ?? ''));
                if ($k !== '') {
                    $S['rows']++;
                    if (isset($keys[$k])) {
                        $S['found'][$k] = true;
                    }
                }
            }
        }, $deadline);
        $S['off'] = $r['off'];
        if ($r['eof']) {
            $S['phase'] = 'done';
        }
        return $r['eof'];
    }
    // 1. Shared strings: the position of every string that is one of our keys.
    if ($S['phase'] === 'strings') {
        $p = preg_quote($S['ps'] ?? '', '#');
        $r = atl_stream($file, 'xl/sharedStrings.xml', $S['off'], '<' . ($S['ps'] ?? '') . 'si', function (string $c) use (&$S, $keys, $p) {
            if ($S['sst'] === null && preg_match('#<' . $p . 'sst[^>]*\buniqueCount="(\d+)"#', $c, $m)) {
                $S['sst'] = (int) $m[1];
            }
            if (!preg_match_all('#<' . $p . 'si(?:\s[^>]*)?(?:/>|>(.*?)</' . $p . 'si>)#s', $c, $m)) {
                return;
            }
            foreach ($m[1] as $t) {
                if ($t !== '' && strlen($t) < 80) {
                    $k = atl_key(strip_tags($t));
                    if ($k !== '' && isset($keys[$k])) {
                        $S['idx'][$S['si']] = $k;
                    }
                }
                $S['si']++;
            }
        }, $deadline);
        $S['off'] = $r['off'];
        if (!$r['eof']) {
            return false;
        }
        if ($S['sst'] !== null && $S['si'] !== $S['sst']) {
            throw new RuntimeException('The ATL file was not read correctly (' . $S['si'] . ' of ' . $S['sst'] . ' texts). Suppliers were not changed.');
        }
        $S['phase'] = 'sheets';
        $S['off'] = 0;
        if (microtime(true) > $deadline) {
            return false;
        }
    }
    // 2. The NTN column (B) of every sheet: a shared-string index, a number or an inline string.
    while ($S['phase'] === 'sheets') {
        $p = preg_quote($S['pw'] ?? '', '#');
        $r = atl_stream($file, $S['sheets'][$S['sheet']], $S['off'], '<' . ($S['pw'] ?? '') . 'row', function (string $c) use (&$S, $keys, $p) {
            // Each row's cells in column order (from r="B5" when Excel wrote addresses, else by position). The NTN
            // column is found from the heading row ("NTN"), so a file with its columns moved still reads (hassan
            // 2026-12-15: FBR's new file gave 0 NTNs with the fixed second column); without a heading it is column B.
            $cells = [];
            preg_match_all('#<' . $p . 'row\b[^>]*>(.*?)</' . $p . 'row>#s', $c, $rows);
            foreach ($rows[1] as $row) {
                if (!preg_match_all('#<' . $p . 'c\b([^>]*?)(?:/>|>(.*?)</' . $p . 'c>)#s', $row, $m, PREG_SET_ORDER)) {
                    continue;
                }
                $vals = [];
                foreach ($m as $i => $x) {
                    $col = preg_match('#\br=["\']([A-Z]+)\d+#', $x[1], $rc) ? atl_colno($rc[1]) : $i;
                    $in = $x[2] ?? '';
                    if (preg_match('#<' . $p . 'v>([^<]*)</' . $p . 'v>#', $in, $v)) {
                        $vals[$col] = [$x[1], $v[1], true];
                    } elseif (preg_match_all('#<' . $p . 't[^>]*>([^<]*)</' . $p . 't>#', $in, $v)) {
                        $vals[$col] = [$x[1], implode('', $v[1]), false];
                    }
                }
                $txt = fn($k) => isset($vals[$k]) && !($vals[$k][2] && str_contains($vals[$k][0], 't="s"'))
                    ? trim(html_entity_decode($vals[$k][1], ENT_QUOTES | ENT_XML1)) : '';
                if (!isset($S['cols'][$S['sheet']])) {
                    foreach ($vals as $k => $_) {
                        if (preg_match('#^(ntn|ntn[ _/-]*(no|number|cnic)?|registration[ _]*no|cnic[ _/-]*ntn)$#i', $txt($k))) {
                            $nc = ['ntn' => $k, 'name' => -1, 'biz' => -1];
                            foreach ($vals as $j => $_x) {
                                $h = $txt($j);
                                if ($nc['name'] < 0 && preg_match('#^(taxpayer[ _]*)?name$#i', $h)) {
                                    $nc['name'] = $j;
                                } elseif ($nc['biz'] < 0 && preg_match('#business#i', $h)) {
                                    $nc['biz'] = $j;
                                }
                            }
                            $S['cols'][$S['sheet']] = $nc;
                            if (empty($S['head'])) {
                                $S['head'] = implode('|', array_map($txt, array_keys($vals)));
                            }
                            continue 2;
                        }
                    }
                    if (empty($S['head'])) {
                        $S['head'] = implode('|', array_map($txt, array_slice(array_keys($vals), 0, 8)));
                    }
                    if ($vals) {
                        $S['cols'][$S['sheet']] = ['ntn' => 1, 'name' => 2, 'biz' => 3];   // no heading row: column B
                    }
                }
                $nc = $S['cols'][$S['sheet']] ?? ['ntn' => 1, 'name' => 2, 'biz' => 3];
                if (!isset($vals[$nc['ntn']])) {
                    if (empty($S['shape']) && $vals) {
                        // the layout of one data row, letters and digits masked, for the error message
                        $S['shape'] = implode('|', array_map(fn($k) => preg_replace(['/[A-Za-z]/', '/\d/'], ['a', '9'], mb_substr($txt($k), 0, 15)), array_slice(array_keys($vals), 0, 6)));
                    }
                    continue;
                }
                $name = $nc['name'] >= 0 ? $txt($nc['name']) : '';
                $biz = $nc['biz'] >= 0 ? $txt($nc['biz']) : '';
                if ($biz !== '' && strcasecmp($biz, $name) !== 0) {
                    $name = $name === '' ? $biz : $name . ' / ' . $biz;
                }
                [$attr, $val, $isV] = $vals[$nc['ntn']];
                // numbers Excel stored as 1234567.0 or 1.2345671E+7
                if ($isV && !str_contains($attr, 't="s"') && preg_match('/^\d+(\.\d+)?(E\+?\d+)?$/i', $val)) {
                    $val = sprintf('%.0f', (float) $val);
                }
                $cells[] = [$attr, $val, $isV, $name];
                if (empty($S['shape']) && atl_key(html_entity_decode($val, ENT_QUOTES | ENT_XML1)) === '' && !str_contains($attr, 't="s"')) {
                    $S['shape'] = implode('|', array_map(fn($k) => preg_replace(['/[A-Za-z]/', '/\d/'], ['a', '9'], mb_substr($txt($k), 0, 15)), array_slice(array_keys($vals), 0, 6)));
                }
            }
            $add = [];
            foreach ($cells as [$attr, $val, $isV, $name]) {
                if ($isV && str_contains($attr, 't="s"')) {
                    $S['rows']++;
                    $k = $S['idx'][(int) $val] ?? null;
                } else {
                    $k = atl_key(html_entity_decode($val, ENT_QUOTES | ENT_XML1));
                    if ($k === '') {
                        continue;
                    }
                    $S['rows']++;
                    $add[] = [(int) $k, $name];
                    $k = isset($keys[$k]) ? $k : null;
                }
                if ($k !== null) {
                    $S['found'][$k] = true;
                }
            }
            atl_lookup_add($add);
        }, $deadline);
        $S['off'] = $r['off'];
        if (!$r['eof']) {
            return false;
        }
        if (!empty($S['idx']) || ($S['size']['xl/sharedStrings.xml'] ?? 0) > 0) {
            $S['rows'] = max(0, $S['rows'] - 1);   // the sheet's heading row "NTN" (a text, so only counted when shared)
        }
        $S['sheet']++;
        $S['off'] = 0;
        if ($S['sheet'] >= count($S['sheets'])) {
            $S['phase'] = 'done';
            return true;
        }
        if (microtime(true) > $deadline) {
            return false;
        }
    }
    return $S['phase'] === 'done';
}

// The whole scan in one go. Returns ['found' => key => true, 'rows' => NTNs read].
function atl_scan(string $file, array $keys): array
{
    $S = atl_scan_init($file, $keys);
    while (!atl_scan_step($file, $S)) {
    }
    return ['found' => $S['found'], 'rows' => $S['rows'], 'tags' => $S['tags'] ?? '', 'head' => $S['head'] ?? '', 'shape' => $S['shape'] ?? ''];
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
function atl_keys(): array
{
    $keys = [];
    foreach (atl_suppliers(hsec_db()) as $s) {
        if ($s['key'] !== '') {
            $keys[$s['key']] = true;
        }
    }
    return $keys;
}

function atl_apply(string $file, string $source): array
{
    $t0 = microtime(true);
    return atl_apply_found(atl_scan($file, atl_keys()), $source, $t0);
}

// Sets every supplier's Filer answer from a finished scan.
function atl_apply_found(array $scan, string $source, float $t0): array
{
    $db = hsec_db();
    $sup = atl_suppliers($db);
    $lookup = $scan['rows'] >= ATL_MIN_ROWS ? atl_lookup_finish() : 0;
    if ($scan['rows'] < ATL_MIN_ROWS) {
        throw new RuntimeException('The downloaded file has only ' . number_format($scan['rows']) . ' NTNs, so it is not the full ATL. Suppliers were not changed.' . (!empty($scan['tags']) ? ' (' . trim($scan['tags']) . ')' : '') . (!empty($scan['head']) ? ' Headings: ' . $scan['head'] . '.' : '') . (!empty($scan['shape']) ? ' A row looks like: ' . $scan['shape'] . '.' : ''));
    }
    $today = date('Y-m-d');
    $res = [];
    $n = ['filer' => 0, 'non' => 0, 'none' => 0, 'changed' => 0];
    $db->exec('BEGIN IMMEDIATE');
    try {
        foreach ($sup as $id => $s) {
            if ($s['key'] === '') {
                $n['none']++;
                $res[$id] = ['name' => (string) ($s['v']['name'] ?? ''), 'ntn' => trim((string) ($s['v']['ntn'] ?? '')), 'on' => null];
                continue;
            }
            $on = isset($scan['found'][$s['key']]);
            $n[$on ? 'filer' : 'non']++;
            $res[$id] = ['name' => (string) ($s['v']['name'] ?? ''), 'ntn' => (string) ($s['v']['ntn'] ?? ''), 'on' => $on];
            $want = $on ? 'Yes' : 'No';
            // the name on the FBR list is kept with the supplier (hassan 2026-12-15)
            $fbr = $on ? atl_name_of($s['key']) : 'Not on the FBR ATL';
            if ($fbr !== '' && ($s['v']['fbrName'] ?? '') !== $fbr && ($s['v']['filer'] ?? '') === $want) {
                $new = $s['v'];
                $new['fbrName'] = $fbr;
                $new['atlChecked'] = $today;
                $v = (int) $db->query('SELECT COALESCE(MAX(ver), 0) + 1 FROM hsec_docs')->fetchColumn();
                hsec_put($db, ['id' => 0], 'vendors', (string) $id, json_encode($new, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES), $s['json'], $v);
            }
            if (($s['v']['filer'] ?? '') !== $want) {
                $new = $s['v'];
                if ($fbr !== '') {
                    $new['fbrName'] = $fbr;
                }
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
            'secs' => (int) round(microtime(true) - $t0), 'counts' => $n, 'results' => $res,
            'lookup' => $lookup ?: (int) (atl_status()['lookup'] ?? 0)]);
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

// Can this server reach FBR's Digital Invoicing gateway (hassan, 2026-12-14, before linking invoices)? Sends the
// sandbox "validate" call with no token and no invoice: an HTTP answer (401 / 403 / 400) means the gateway is reachable,
// a connection or TLS error means FBR turns this server away (as fbr.gov.pk does for the ATL download).
function atl_di_ping(): array
{
    $url = 'https://gw.fbr.gov.pk/di_data/v1/di/validateinvoicedata_sb';
    $out = ['url' => $url, 'tries' => []];
    foreach (['normal' => [], 'IPv4 + TLS 1.2' => [CURLOPT_IPRESOLVE => CURL_IPRESOLVE_V4, CURLOPT_SSLVERSION => CURL_SSLVERSION_TLSv1_2,
        CURLOPT_SSL_CIPHER_LIST => 'DEFAULT@SECLEVEL=1', CURLOPT_HTTP_VERSION => CURL_HTTP_VERSION_1_1]] as $name => $opt) {
        $ch = curl_init($url);
        curl_setopt_array($ch, $opt + [CURLOPT_POST => true, CURLOPT_POSTFIELDS => '{}', CURLOPT_RETURNTRANSFER => true,
            CURLOPT_CONNECTTIMEOUT => 20, CURLOPT_TIMEOUT => 30, CURLOPT_HTTPHEADER => ['Content-Type: application/json', 'Accept: application/json']]);
        $body = curl_exec($ch);
        $code = (int) curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
        $err = curl_error($ch);
        $ip = (string) curl_getinfo($ch, CURLINFO_PRIMARY_IP);
        $ms = (int) round(curl_getinfo($ch, CURLINFO_TOTAL_TIME) * 1000);
        curl_close($ch);
        $out['tries'][] = ['how' => $name, 'http' => $code, 'error' => $err, 'ip' => $ip, 'ms' => $ms,
            'answer' => mb_substr(trim(strip_tags((string) $body)), 0, 160)];
        if ($code > 0) {
            $out['reachable'] = true;
            break;
        }
    }
    $out['reachable'] = $out['reachable'] ?? false;
    $out['at'] = date('Y-m-d H:i');
    return $out;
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
    // FBR turns the hosting server away, so once a laptop script is set up the server never tries FBR by itself.
    if (erp_setting('atl_key') !== null) {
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
    if ($method === 'GET' && isset($_GET['st'])) {
        taj_json(atl_st_find((string) $_GET['st']));
    }
    if ($method === 'GET' && isset($_GET['name'])) {
        taj_json(atl_name_search(mb_substr((string) $_GET['name'], 0, 80), max(-1, (int) ($_GET['after'] ?? -1))));
    }
    if ($method === 'GET' && isset($_GET['q'])) {
        taj_json(atl_lookup((string) $_GET['q']));
    }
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
        $st['admin'] = erp_can($me, 'hsec', 'admin');
        $st['laptop'] = erp_setting('atl_key') !== null;
        $st['pending'] = is_file(atl_dir() . '/scan.json') && is_file(atl_dir() . '/atl.upload');
        $st['st'] = atl_st_status();
        taj_json($st);
    }
    $in = json_decode((string) file_get_contents('php://input'), true) ?: [];
    if (!empty($in['step'])) {
        taj_json(atl_upload_step());
    }
    if (!empty($in['namematch'])) {
        if (!erp_can($me, 'hsec', 'edit')) {
            taj_json(['error' => 'Only users who can edit HSEC can do this.']);
        }
        taj_json(atl_namematch(!empty($in['restart'])));
    }
    if (!empty($in['diping'])) {
        if (!erp_can($me, 'hsec', 'admin')) {
            taj_json(['error' => 'Only an admin can test the FBR connection.']);
        }
        taj_json(atl_di_ping());
    }
    if (!empty($in['script'])) {
        if (!erp_can($me, 'hsec', 'admin')) {
            taj_json(['error' => 'Only an admin can make the laptop script.']);
        }
        $key = bin2hex(random_bytes(24));
        erp_setting_set('atl_key', hash('sha256', $key));
        taj_json(['ok' => true, 'name' => 'flowsuit-fbr-atl.ps1', 'b64' => base64_encode(atl_script($key))]);   // base64: no path rewriting
    }
    $force = !empty($in['force']) && erp_can($me, 'hsec', 'admin');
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
    if (isset($_GET['step'])) {
        taj_json(atl_upload_step());
    }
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
    if (($_GET['kind'] ?? '') === 'st') {
        // the sales tax list: small enough to read in this request
        @unlink($cnt);
        rename($part, $dir . '/st.upload');
        try {
            $r = atl_st_read($dir . '/st.upload');
            taj_json(['ok' => true, 'done' => true] + $r);
        } catch (Throwable $ex) {
            taj_json(['error' => $ex->getMessage()]);
        } finally {
            @unlink($dir . '/st.upload');
        }
    }
    // Last piece: the list is read in steps of a few seconds, each its own request (?step=1), so no server time
    // limit can stop it half way. The laptop calls ?step=1 until it answers done.
    @unlink($cnt);
    rename($part, $dir . '/atl.upload');
    $S = atl_scan_init($dir . '/atl.upload', atl_keys());
    $S['mb'] = number_format(filesize($dir . '/atl.upload') / 1048576, 0);
    $S['t0'] = microtime(true);
    file_put_contents($dir . '/scan.json', json_encode($S));
    taj_json(['ok' => true, 'done' => true, 'mb' => $S['mb']]);
}

// One step of reading an uploaded list (see atl_upload). Answers {more: true} until done, then the counts.
// The laptop script drives it; an open FBR ATL check page also does, so a list is finished even if the laptop stops.
function atl_upload_step(): array
{
    $dir = atl_dir();
    $file = $dir . '/atl.upload';
    $S = json_decode((string) @file_get_contents($dir . '/scan.json'), true);
    if (!is_array($S) || !is_file($file)) {
        return ['error' => 'No uploaded list is waiting. Run the laptop script again.'];
    }
    $lock = fopen($dir . '/run.lock', 'c');
    if (!$lock || !flock($lock, LOCK_EX | LOCK_NB)) {
        return ['ok' => true, 'more' => true, 'busy' => true];
    }
    @set_time_limit(120);
    @ini_set('memory_limit', '256M');
    touch($dir . '/started');
    // A host limit (time or memory) stops PHP without an exception: record it so the page can say what happened.
    register_shutdown_function(function () use ($S) {
        $e = error_get_last();
        if ($e && in_array($e['type'], [E_ERROR, E_CORE_ERROR, E_COMPILE_ERROR], true)) {
            $st = atl_status();
            $st['lastError'] = ['at' => date('Y-m-d H:i'), 'ts' => time(), 'msg' => 'Laptop upload: the server stopped while reading (' . $e['message'] . ') at ' . ($S['phase'] ?? '') . ' ' . ($S['sheet'] ?? '') . '.'];
            atl_save_status($st);
        }
    });
    try {
        if (!isset($S['tags']) || !isset($S['size'])) {    // a list sent before tag prefixes were looked for: start its reading again
            $S = atl_scan_init($file, atl_keys()) + ['mb' => $S['mb'] ?? '?', 't0' => $S['t0'] ?? microtime(true)];
        }
        $S['keys'] = array_map(fn () => true, $S['keys']);
        $S['found'] = array_map(fn () => true, $S['found']);
        $S['idx'] = $S['idx'] ?: [];
        $done = atl_scan_step($file, $S, microtime(true) + 12);
        if (!$done) {
            file_put_contents($dir . '/scan.json.new', json_encode($S));
            rename($dir . '/scan.json.new', $dir . '/scan.json');
            $step = $S['phase'] === 'strings' ? 'texts' : 'sheet ' . ($S['sheet'] + 1) . ' of ' . count($S['sheets']);
            return ['ok' => true, 'more' => true, 'at' => $step, 'rows' => $S['rows'], 'pct' => atl_progress($S)];
        }
        $n = atl_apply_found(['found' => $S['found'], 'rows' => $S['rows'], 'tags' => $S['tags'] ?? '', 'head' => $S['head'] ?? '', 'shape' => $S['shape'] ?? ''], 'Laptop download, ' . $S['mb'] . ' MB', (float) $S['t0']);
        @unlink($file);
        @unlink($dir . '/scan.json');
        return ['ok' => true, 'more' => false, 'rows' => $S['rows']] + $n;
    } catch (Throwable $ex) {
        @unlink($file);
        @unlink($dir . '/scan.json');
        $st = atl_status();
        $st['lastError'] = ['at' => date('Y-m-d H:i'), 'ts' => time(), 'msg' => 'Laptop upload: ' . $ex->getMessage()];
        atl_save_status($st);
        @file_put_contents(erp_data_dir() . '/erp-errors.log', '[' . date('Y-m-d H:i:s') . '] ATL upload ' . $ex->getMessage() . "\n", FILE_APPEND);
        return ['error' => $ex->getMessage()];
    } finally {
        flock($lock, LOCK_UN);
        fclose($lock);
    }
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
$fbrSt = '{FBRST}'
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
    # Every 30 minutes while the laptop is on (hassan 2026-12-14: the 9:00 AM-only task never ran); the script itself
    # works only once a day, so in practice it runs soon after the laptop is first used each day.
    $every = New-ScheduledTaskTrigger -Once -At (Get-Date).Date -RepetitionInterval (New-TimeSpan -Minutes 30) -RepetitionDuration (New-TimeSpan -Days 3650)
    $trg = @((New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME), $every)
    try {
        $cls = Get-CimClass -Namespace 'Root/Microsoft/Windows/TaskScheduler' -ClassName 'MSFT_TaskSessionStateChangeTrigger'
        $trg += New-CimInstance -CimClass $cls -Property @{ StateChange = 8 } -ClientOnly
    } catch { }
    $set = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -RunOnlyIfNetworkAvailable -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 15) -ExecutionTimeLimit (New-TimeSpan -Hours 2)
    # Sign-in and unlock triggers need administrator rights; without them the task keeps the 30-minute check and a
    # shortcut in the Startup folder runs it at every sign-in.
    try {
        Register-ScheduledTask -TaskName 'FlowSuit FBR ATL' -Description 'Downloads the FBR ATL and sends it to FlowSuit HSEC, once a day when the laptop is first used' -Action $act -Trigger $trg -Settings $set -Force -ErrorAction Stop | Out-Null
    } catch {
        Register-ScheduledTask -TaskName 'FlowSuit FBR ATL' -Description 'Downloads the FBR ATL and sends it to FlowSuit HSEC, once a day when the laptop is first used' -Action $act -Trigger $every -Settings $set -Force | Out-Null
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
$tried = Join-Path $folder 'last-try.txt'
if ($Run -and (Test-Path $tried) -and ((Get-Item $tried).LastWriteTime -gt (Get-Date).AddHours(-2))) { exit 0 }   # failed less than 2 hours ago: wait
Set-Content -Path $tried -Value (Get-Date -Format 'yyyy-MM-dd HH:mm')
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
    if (-not $Run) { Write-Host ('Sent ' + [math]::Round($len / 1MB) + ' MB. FlowSuit is now reading the list...') }
    $bad = 0
    do {
        try {
            $res = Invoke-RestMethod -Method Post -Uri ($up + '?step=1') -Headers $h -UseBasicParsing -TimeoutSec 300
            $bad = 0
            if ($res.error) { throw ('FlowSuit could not use the list: ' + $res.error) }
            if ($res.more -and -not $Run -and $res.at) { Write-Host ('  reading ' + $res.at + ' (' + $res.rows + ' NTNs so far)') }
        } catch {
            if ("$_" -like 'FlowSuit could not*') { throw }
            $bad++
            if ($bad -ge 5) { throw ('FlowSuit stopped answering while reading the list: ' + $_.Exception.Message) }
            Start-Sleep -Seconds 15
            $res = @{ more = $true }
        }
    } while ($res.more)
    # The sales tax list, on its own: a failure here is noted but does not undo the income tax check.
    $stFile = Join-Path $folder 'ATL-ST.xlsx'
    try {
        Invoke-WebRequest -Uri $fbrSt -OutFile $stFile -UseBasicParsing -TimeoutSec 1800 -UserAgent 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36'
        $slen = (Get-Item $stFile).Length
        $rd = [IO.File]::OpenRead($stFile); $sh = New-Object byte[] 2; [void]$rd.Read($sh, 0, 2); $rd.Close()
        if ($slen -lt 100KB -or $sh[0] -ne 80 -or $sh[1] -ne 75) { throw ('FBR did not send the sales tax Excel list (got ' + [math]::Round($slen / 1KB) + ' KB).') }
        $sid = [guid]::NewGuid().ToString('N')
        $sof = [int][math]::Ceiling($slen / $chunk)
        $fs = [IO.File]::OpenRead($stFile)
        try {
            $buf = New-Object byte[] $chunk
            for ($n = 0; $n -lt $sof; $n++) {
                $got = 0
                while ($got -lt $chunk) { $r = $fs.Read($buf, $got, $chunk - $got); if ($r -le 0) { break }; $got += $r }
                if ($got -eq $chunk) { $body = $buf } else { $body = New-Object byte[] $got; [Array]::Copy($buf, $body, $got) }
                $sres = Invoke-RestMethod -Method Post -Uri ($up + '?kind=st&id=' + $sid + '&n=' + $n + '&of=' + $sof) -Headers $h -Body $body -ContentType 'application/octet-stream' -UseBasicParsing -TimeoutSec 900
            }
        } finally { $fs.Close() }
        if ($sres.error) { throw $sres.error }
        Note ('OK sales tax: ' + $sres.rows + ' registered persons read. Suppliers: ' + $sres.counts.active + ' active, ' + $sres.counts.inactive + ' not active, ' + $sres.counts.none + ' without NTN / CNIC / STRN.')
        if (-not $Run) { Write-Host ('Sales tax list: ' + $sres.rows + ' registered persons read.') }
    } catch {
        Note ('FAILED sales tax list: ' + $_.Exception.Message)
        if (-not $Run) { Write-Host ('Sales tax list failed: ' + $_.Exception.Message) }
    } finally {
        Remove-Item $stFile -ErrorAction SilentlyContinue
    }
    Set-Content -Path $done -Value $today
    Note ('OK: ' + $res.rows + ' NTNs read. Suppliers: ' + $res.filer + ' filers, ' + $res.non + ' non-filers, ' + $res.none + ' without NTN, ' + $res.changed + ' changed.')
} catch {
    Note ('FAILED: ' + $_.Exception.Message)
    if (-not $Run) { Read-Host 'Press Enter to close' }
    exit 1
} finally {
    Remove-Item $file -ErrorAction SilentlyContinue
}
if (-not $Run) { Read-Host 'Done. Press Enter to close' }
PS;
    $ps = strtr($ps, ['{MADE}' => erp_now(), '{KEY}' => $key, '{HOST}' => $host, '{FBR}' => str_replace("'", "''", erp_setting('atl_url') ?: ATL_URL), '{FBRST}' => str_replace("'", "''", erp_setting('atl_st_url') ?: ATL_ST_URL)]);
    return str_replace("\n", "\r\n", $ps) . "\r\n";
}
