<?php
// FBR Active Taxpayer List (Sales Tax): suppliers checked against FBR's sales tax list (hassan 2026-12-15:
// "make it for the STRN as well"). Input sales tax can only be claimed from a supplier active on this list. The laptop
// script downloads it together with the income tax ATL and sends it to /erp/atl-upload?kind=st. The list is far smaller
// than the income tax one, so it is read in one go into atl/lookup-st.sqlite (keyed by NTN, CNIC and STRN).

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

// Reads an uploaded sales tax list into lookup-st.sqlite and marks every supplier. FBR's file (2026-12-15) has the
// headings SR | NTN | CNIC | NAME | BUSINESSNAME and no STRN at all (a newer STRN is the NTN / CNIC itself), so a
// supplier is found by its NTN or CNIC; an STRN column, if FBR ever adds one, is also read.
// s: k = 7-digit NTN key, 13-digit CNIC or STRN digits => n (name), strn (when the file has one).
function atl_st_read(string $file): array
{
    @set_time_limit(300);
    $t0 = microtime(true);
    $newf = atl_dir() . '/lookup-st-new.sqlite';
    @unlink($newf);
    $db = new PDO('sqlite:' . $newf);
    $db->exec('PRAGMA journal_mode = OFF');
    $db->exec('PRAGMA synchronous = OFF');
    // ntn / cnic: the row's own numbers, so a search by one shows the other (hassan, 2026-12-23: "NTN should also be shown")
    $db->exec('CREATE TABLE s (k INTEGER PRIMARY KEY, n TEXT, strn TEXT, ntn TEXT, cnic TEXT)');
    $ins = $db->prepare('INSERT OR IGNORE INTO s (k, n, strn, ntn, cnic) VALUES (?, ?, ?, ?, ?)');
    $cols = null;
    $head = '';
    $rows = 0;
    $db->beginTransaction();
    atl_st_rows($file, function (array $vals) use (&$cols, &$head, &$rows, $ins, $db) {
        // a heading row (each sheet may repeat it): NTN / CNIC / STRN found by name
        $c = ['s' => -1, 'ntn' => -1, 'cnic' => -1, 'name' => -1, 'biz' => -1];
        foreach ($vals as $k => $v) {
            $v = trim((string) $v);
            if ($c['s'] < 0 && preg_match('#^(strn|s\.?t\.?r\.?n\.?|sales ?tax ?reg.*|registration ?(no|number)?\.?|reg\.? ?no\.?)$#i', $v)) {
                $c['s'] = $k;
            } elseif ($c['ntn'] < 0 && preg_match('#^ntn([ _/-]*(no|number))?\.?$#i', $v)) {
                $c['ntn'] = $k;
            } elseif ($c['cnic'] < 0 && preg_match('#^cnic([ _/-]*(no|number))?\.?$#i', $v)) {
                $c['cnic'] = $k;
            } elseif ($c['biz'] < 0 && preg_match('#^business[ _]*name$#i', $v)) {
                $c['biz'] = $k;
            } elseif ($c['name'] < 0 && preg_match('#^(name|taxpayer[ _]*name)$#i', $v)) {
                $c['name'] = $k;
            }
        }
        if ($c['s'] >= 0 || $c['ntn'] >= 0 || $c['cnic'] >= 0) {
            $cols = $c;
            if ($head === '') {
                $head = implode('|', array_slice($vals, 0, 8));
            }
            return;
        }
        if ($cols === null) {
            if ($head === '' && $vals) {
                $head = implode('|', array_slice($vals, 0, 8));
            }
            return;
        }
        $name = $cols['name'] >= 0 ? trim((string) ($vals[$cols['name']] ?? '')) : '';
        $biz = $cols['biz'] >= 0 ? trim((string) ($vals[$cols['biz']] ?? '')) : '';
        if ($biz !== '' && strcasecmp($biz, $name) !== 0) {
            $name = $name === '' ? $biz : $name . ' / ' . $biz;
        }
        $strn = $cols['s'] >= 0 ? atl_st_key((string) ($vals[$cols['s']] ?? '')) : '';
        $keys = [];
        $ntnTxt = $cols['ntn'] >= 0 ? mb_substr(trim((string) ($vals[$cols['ntn']] ?? '')), 0, 20) : '';
        $cnicTxt = $cols['cnic'] >= 0 ? mb_substr(trim((string) ($vals[$cols['cnic']] ?? '')), 0, 20) : '';
        if ($cols['ntn'] >= 0 && ($k = atl_key((string) ($vals[$cols['ntn']] ?? ''))) !== '') {
            $keys[] = $k;
        }
        if ($cols['cnic'] >= 0 && ($k = atl_key((string) ($vals[$cols['cnic']] ?? ''))) !== '' && strlen($k) === 13) {
            $keys[] = $k;
        }
        if ($strn !== '') {
            $keys[] = $strn;
        }
        if (!$keys) {
            return;
        }
        foreach (array_unique($keys) as $k) {
            $ins->execute([(int) $k, $name, $strn, $ntnTxt, $cnicTxt]);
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
        $msg = 'The sales tax list gave only ' . number_format($rows) . ' registered persons, so it is not the full list. Suppliers were not changed.'
            . ($cols === null ? ' No NTN / CNIC / STRN column was found.' : '') . ($head !== '' ? ' Headings: ' . $head . '.' : '');
        file_put_contents(atl_dir() . '/st-status.json', json_encode(array_merge(atl_st_status(), ['lastError' => ['at' => date('Y-m-d H:i'), 'msg' => $msg]])));
        throw new RuntimeException($msg);
    }
    rename($newf, atl_dir() . '/lookup-st.sqlite');
    $n = atl_st_apply();
    $st = ['ok' => true, 'at' => date('Y-m-d H:i'), 'rows' => $rows, 'secs' => (int) round(microtime(true) - $t0), 'counts' => $n];
    file_put_contents(atl_dir() . '/st-status.json', json_encode($st));
    return $st;
}

// Looks up an NTN, CNIC or STRN on the sales tax list.
function atl_st_find(string $q): array
{
    static $db = null, $wide = false;
    $f = atl_dir() . '/lookup-st.sqlite';
    if (!is_file($f)) {
        return ['error' => 'The sales tax list is read the next time the laptop sends the FBR lists.'];
    }
    if ($db === null) {
        $db = new PDO('sqlite:' . $f);
        $cs = array_column($db->query('PRAGMA table_info(s)')->fetchAll(PDO::FETCH_ASSOC), 'name');
        if (!in_array('strn', $cs, true)) {   // a list read before 2026-12-15's layout fix
            $db = null;
            return ['error' => 'The sales tax list is read again the next time the laptop sends the FBR lists.'];
        }
        $wide = in_array('ntn', $cs, true);   // lists read from 2026-12-23 also keep each row's NTN and CNIC
    }
    $out = ['listAt' => atl_st_status()['at'] ?? null];
    $tries = array_values(array_unique(array_filter([atl_key($q), atl_st_key($q)])));
    if (!$tries) {
        return $out + ['error' => 'Type an NTN, CNIC or STRN.'];
    }
    $r = $db->prepare('SELECT n, strn' . ($wide ? ', ntn, cnic' : '') . ' FROM s WHERE k = ?');
    foreach ($tries as $k) {
        $r->execute([(int) $k]);
        if ($row = $r->fetch(PDO::FETCH_NUM)) {
            return $out + ['found' => true, 'name' => (string) $row[0], 'strn' => (string) $row[1], 'ntn' => (string) ($row[2] ?? ''), 'cnic' => (string) ($row[3] ?? '')];
        }
    }
    return $out + ['found' => false];
}

// Marks every supplier stActive Yes / No: on the list by its NTN / CNIC, or by its STRN. A supplier with no STRN gets
// one only when FBR's file carries an STRN column.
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
            if ($x['key'] === '' && $strn === '') {
                $n['none']++;
                continue;
            }
            $hit = $x['key'] !== '' ? atl_st_find($x['key']) : ['found' => false];
            if (empty($hit['found']) && $strn !== '') {
                $hit = atl_st_find($strn);
            }
            if (!empty($hit['error'])) {
                throw new RuntimeException($hit['error']);
            }
            $new = $v;
            $on = !empty($hit['found']);
            $n[$on ? 'active' : 'inactive']++;
            if ($strn === '' && $on && ($hit['strn'] ?? '') !== '') {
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
