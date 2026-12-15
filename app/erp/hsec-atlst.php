<?php
// FBR Active Taxpayer List (Sales Tax): suppliers' STRNs checked against FBR's sales tax list (hassan 2026-12-15:
// "make it for the STRN as well"). Input sales tax can only be claimed from a supplier active on this list. The laptop
// script downloads it together with the income tax ATL and sends it to /erp/atl-upload?kind=st. The list is far smaller
// than the income tax one, so it is read in one go into atl/lookup-st.sqlite: s (STRN digits) and t (NTN key -> STRN),
// so a supplier's STRN can also be found from its NTN.

const ATL_ST_URL = 'https://fbr.gov.pk/Downloads/?id=77772&Type=Docs';
const ATL_ST_MIN_ROWS = 10000;

// The digits of an STRN (13 for the old "17-00-1234-567-89" kind; newer ones follow the NTN), '' when too short.
function atl_st_key(string $s): string
{
    $d = ltrim((string) preg_replace('/\D+/', '', $s), '0');
    return strlen($d) >= 6 && strlen($d) <= 15 ? $d : '';
}

function atl_st_status(): array
{
    return json_decode((string) @file_get_contents(atl_dir() . '/st-status.json'), true) ?: [];
}

// Every row of every sheet of an .xlsx (or the lines of a CSV) as [column number => text], to $fn.
function atl_st_rows(string $file, callable $fn): void
{
    if (file_get_contents($file, false, null, 0, 4) !== "PK\x03\x04") {
        $h = fopen($file, 'rb');
        while (($r = fgetcsv($h, 0, ',', '"', '')) !== false) {
            $fn(array_map('trim', $r));
        }
        fclose($h);
        return;
    }
    $S = atl_scan_init($file, []);
    $sst = [];
    if (($S['size']['xl/sharedStrings.xml'] ?? 0) > 0) {
        $p = preg_quote($S['ps'] ?? '', '#');
        atl_stream($file, 'xl/sharedStrings.xml', 0, '<' . ($S['ps'] ?? '') . 'si', function (string $c) use (&$sst, $p) {
            if (preg_match_all('#<' . $p . 'si(?:\s[^>]*)?(?:/>|>(.*?)</' . $p . 'si>)#s', $c, $m)) {
                foreach ($m[1] as $t) {
                    $sst[] = trim(html_entity_decode(strip_tags($t), ENT_QUOTES | ENT_XML1));
                }
            }
        });
    }
    $p = preg_quote($S['pw'] ?? '', '#');
    foreach ($S['sheets'] as $sheet) {
        atl_stream($file, $sheet, 0, '<' . ($S['pw'] ?? '') . 'row', function (string $c) use ($fn, $p, $sst) {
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
                        $val = str_contains($x[1], 't="s"') ? ($sst[(int) $v[1]] ?? '') : html_entity_decode($v[1], ENT_QUOTES | ENT_XML1);
                        if (!str_contains($x[1], 't="') && preg_match('/^\d+(\.\d+)?(E\+?\d+)?$/i', $val)) {
                            $val = sprintf('%.0f', (float) $val);
                        }
                        $vals[$col] = trim($val);
                    } elseif (preg_match_all('#<' . $p . 't[^>]*>([^<]*)</' . $p . 't>#', $in, $v)) {
                        $vals[$col] = trim(html_entity_decode(implode('', $v[1]), ENT_QUOTES | ENT_XML1));
                    }
                }
                $fn($vals);
            }
        });
    }
}

// Reads an uploaded sales tax list into lookup-st.sqlite and marks every supplier. Columns are found from the heading
// row (STRN / Registration No, NTN, Name, Business name).
function atl_st_read(string $file): array
{
    @set_time_limit(300);
    $t0 = microtime(true);
    $newf = atl_dir() . '/lookup-st-new.sqlite';
    @unlink($newf);
    $db = new PDO('sqlite:' . $newf);
    $db->exec('PRAGMA journal_mode = OFF');
    $db->exec('PRAGMA synchronous = OFF');
    $db->exec('CREATE TABLE s (k INTEGER PRIMARY KEY, ntn TEXT, n TEXT)');
    $db->exec('CREATE TABLE t (k INTEGER PRIMARY KEY, s TEXT)');
    $ins = $db->prepare('INSERT OR IGNORE INTO s (k, ntn, n) VALUES (?, ?, ?)');
    $byNtn = $db->prepare('INSERT OR IGNORE INTO t (k, s) VALUES (?, ?)');
    $cols = null;
    $head = '';
    $rows = 0;
    $db->beginTransaction();
    atl_st_rows($file, function (array $vals) use (&$cols, &$head, &$rows, $ins, $byNtn, $db) {
        if ($cols === null || $cols['s'] < 0) {
            $c = ['s' => -1, 'ntn' => -1, 'name' => -1, 'biz' => -1];
            foreach ($vals as $k => $v) {
                if ($c['s'] < 0 && preg_match('#strn|registration|reg\.? ?no#i', $v)) {
                    $c['s'] = $k;
                } elseif ($c['ntn'] < 0 && preg_match('#^ntn|\bntn\b#i', $v)) {
                    $c['ntn'] = $k;
                } elseif ($c['biz'] < 0 && preg_match('#business#i', $v)) {
                    $c['biz'] = $k;
                } elseif ($c['name'] < 0 && preg_match('#name#i', $v)) {
                    $c['name'] = $k;
                }
            }
            if ($head === '') {
                $head = implode('|', array_slice($vals, 0, 8));
            }
            if ($c['s'] >= 0) {
                $cols = $c;
            }
            return;
        }
        $s = atl_st_key((string) ($vals[$cols['s']] ?? ''));
        if ($s === '') {
            return;
        }
        $ntn = $cols['ntn'] >= 0 ? atl_key((string) ($vals[$cols['ntn']] ?? '')) : '';
        $name = $cols['name'] >= 0 ? (string) ($vals[$cols['name']] ?? '') : '';
        $biz = $cols['biz'] >= 0 ? (string) ($vals[$cols['biz']] ?? '') : '';
        if ($biz !== '' && strcasecmp($biz, $name) !== 0) {
            $name = $name === '' ? $biz : $name . ' / ' . $biz;
        }
        $ins->execute([(int) $s, $ntn, $name]);
        if ($ntn !== '') {
            $byNtn->execute([(int) $ntn, $s]);
        }
        if (++$rows % 50000 === 0) {
            $db->commit();
            $db->beginTransaction();
        }
    });
    $db->commit();
    $db = null;
    if ($rows < ATL_ST_MIN_ROWS) {
        @unlink($newf);
        $msg = 'The sales tax list gave only ' . number_format($rows) . ' STRNs, so it is not the full list. Suppliers were not changed.'
            . ($cols === null ? ' No STRN / Registration No column was found.' : '') . ($head !== '' ? ' Headings: ' . $head . '.' : '');
        file_put_contents(atl_dir() . '/st-status.json', json_encode(array_merge(atl_st_status(), ['lastError' => ['at' => date('Y-m-d H:i'), 'msg' => $msg]])));
        throw new RuntimeException($msg);
    }
    rename($newf, atl_dir() . '/lookup-st.sqlite');
    $n = atl_st_apply();
    $st = ['ok' => true, 'at' => date('Y-m-d H:i'), 'rows' => $rows, 'secs' => (int) round(microtime(true) - $t0), 'counts' => $n];
    file_put_contents(atl_dir() . '/st-status.json', json_encode($st));
    return $st;
}

function atl_st_find(string $q): array
{
    static $db = null;
    $f = atl_dir() . '/lookup-st.sqlite';
    if (!is_file($f)) {
        return ['error' => 'The sales tax list is read the next time the laptop sends the FBR lists.'];
    }
    $db = $db ?? new PDO('sqlite:' . $f);
    $s = atl_st_key($q);
    $out = ['listAt' => atl_st_status()['at'] ?? null];
    if ($s === '') {
        return $out + ['error' => 'Type an STRN (13 digits, e.g. 17-00-1234-567-89).'];
    }
    $r = $db->prepare('SELECT k, ntn, n FROM s WHERE k = ?');
    $r->execute([(int) $s]);
    $row = $r->fetch(PDO::FETCH_NUM);
    if (!$row && ($k = atl_key($q)) !== '' && strlen($k) === 7) {
        // an NTN: the STRN registered against it
        $t = $db->prepare('SELECT s FROM t WHERE k = ?');
        $t->execute([(int) $k]);
        if (($sv = $t->fetchColumn()) !== false) {
            $r->execute([(int) $sv]);
            $row = $r->fetch(PDO::FETCH_NUM);
        }
    }
    return $out + ($row ? ['found' => true, 'strn' => (string) $row[0], 'ntn' => (string) $row[1], 'name' => (string) $row[2]] : ['found' => false, 'strn' => $s]);
}

// Marks every supplier: stActive Yes / No by its STRN; a supplier with no STRN whose NTN is on the list gets its STRN.
function atl_st_apply(): array
{
    $db = hsec_db();
    $n = ['active' => 0, 'inactive' => 0, 'filled' => 0, 'none' => 0];
    $today = date('Y-m-d');
    $db->exec('BEGIN IMMEDIATE');
    try {
        foreach (atl_suppliers($db) as $id => $x) {
            $v = $x['v'];
            $strn = trim((string) ($v['strn'] ?? ''));
            $hit = null;
            if ($strn !== '') {
                $hit = atl_st_find($strn);
            } elseif ($x['key'] !== '' && strlen($x['key']) === 7) {
                $hit = atl_st_find($x['key']);
                if (empty($hit['found'])) {
                    $n['none']++;
                    continue;
                }
            } else {
                $n['none']++;
                continue;
            }
            $new = $v;
            $on = !empty($hit['found']);
            $n[$on ? 'active' : 'inactive']++;
            if ($strn === '' && $on) {
                $new['strn'] = atl_st_fmt($hit['strn']);
                $n['filled']++;
            }
            $new['stActive'] = $on ? 'Yes' : 'No';
            $new['stChecked'] = $today;
            if (($v['stActive'] ?? '') === $new['stActive'] && ($v['strn'] ?? '') === ($new['strn'] ?? '')) {
                continue;
            }
            $ver = (int) $db->query('SELECT COALESCE(MAX(ver), 0) + 1 FROM hsec_docs')->fetchColumn();
            hsec_put($db, ['id' => 0], 'vendors', (string) $id, json_encode($new, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES), $x['json'], $ver);
        }
        $db->exec('COMMIT');
    } catch (Throwable $ex) {
        if ($db->inTransaction()) {
            $db->exec('ROLLBACK');
        }
        throw $ex;
    }
    return $n;
}

// 1700123456789 => 17-00-1234-567-89; other lengths as they are.
function atl_st_fmt(string $d): string
{
    return strlen($d) === 13 ? substr($d, 0, 2) . '-' . substr($d, 2, 2) . '-' . substr($d, 4, 4) . '-' . substr($d, 8, 3) . '-' . substr($d, 11) : $d;
}
