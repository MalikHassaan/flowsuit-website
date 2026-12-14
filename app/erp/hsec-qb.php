<?php
// Moving HSEC's books from QuickBooks: clear the old records, then load the QuickBooks
// Journal report (Reports › Accountant & Taxes › Journal, inception to date) one company at a time.
// Each QuickBooks account is matched once to an account in the HSEC chart; the match is remembered.
// Every QuickBooks transaction becomes one posted voucher, so the trial balance matches QuickBooks.

const HSEC_QB_MAX_ROWS = 300000;

function hsec_qb_db(): PDO
{
    $db = hsec_db();
    $db->exec('CREATE TABLE IF NOT EXISTS hsec_qbmap (qb_name TEXT PRIMARY KEY, account_id TEXT NOT NULL)');
    // The project chosen for each QuickBooks name (Customer:Job) per company; '' = chosen "No project".
    $db->exec('CREATE TABLE IF NOT EXISTS hsec_qbproj (entity TEXT NOT NULL, qb_name TEXT NOT NULL, project_id TEXT NOT NULL, PRIMARY KEY (entity, qb_name))');
    return $db;
}

// Names and groups for the "Clear old records" tick list (hassan, 2026-12-14: choose what to delete, e.g. keep
// suppliers, AMC, projects and HR). A kind of record not named here is shown by its own name under "Other".
const HSEC_CLEAR_NAMES = [
    'journals' => 'Vouchers (journal, bank, cash)', 'payables' => 'Supplier invoices / bills', 'receivables' => 'Customer invoices',
    'crnotes' => 'Credit / debit notes', 'bankrecs' => 'Bank reconciliations', 'adminExp' => 'Admin expenses', 'advances' => 'Advances',
    'vadvances' => 'Supplier advances', 'custadv' => 'Customer advances', 'paydemands' => 'Payment demands', 'chqissued' => 'Cheques issued',
    'pcfunds' => 'Petty cash funds', 'pcslips' => 'Petty cash slips', 'pcclaims' => 'Petty cash claims', 'fatrs' => 'Fixed asset transfers',
    'fatrpays' => 'Fixed asset payments', 'budgets' => 'Budgets', 'forecasts' => 'Forecasts', 'tbsets' => 'Trial balance sets', 'tbmaps' => 'Trial balance maps',
    'fsnotes' => 'Financial statement notes', 'taxes' => 'Tax records', 'leases' => 'Leases', 'assets' => 'Fixed assets', 'banks' => 'Bank accounts',
    'vendors' => 'Suppliers', 'fscustomers' => 'Customers', 'projects' => 'Projects', 'quotes' => 'Quotations', 'pos' => 'Purchase orders',
    'requisitions' => 'Purchase requisitions', 'lcs' => 'Letters of credit', 'items' => 'Stock items', 'whs' => 'Warehouses', 'invdocs' => 'Stock documents (GRN / issues)',
    'employees' => 'Employees', 'payroll' => 'Payroll', 'leave' => 'Leave', 'attendance' => 'Attendance', 'holidays' => 'Holidays', 'payinputs' => 'Payroll inputs',
    'loans' => 'Staff loans', 'hractions' => 'HR actions', 'vacancies' => 'Vacancies', 'applicants' => 'Applicants', 'appraisals' => 'Appraisals', 'training' => 'Training',
    'positions' => 'Positions', 'orgunits' => 'Departments / org units', 'fsstaff' => 'Staff', 'fsbranches' => 'Branches', 'fsrectypes' => 'Monthly expense types',
];
const HSEC_CLEAR_NEVER = ['settings', 'secusers', 'accounts', 'audit'];

function hsec_clear_group(string $c): string
{
    if (preg_match('/^amc|amc$|^units?$|visit|contract/i', $c)) {
        return 'AMC';
    }
    if (in_array($c, ['vendors', 'fscustomers', 'projects', 'quotes', 'pos', 'requisitions', 'lcs', 'items', 'whs', 'invdocs', 'banks', 'assets', 'leases', 'fsbranches'], true)) {
        return 'Suppliers, customers, projects and stock';
    }
    if (in_array($c, ['employees', 'payroll', 'leave', 'attendance', 'holidays', 'payinputs', 'loans', 'hractions', 'vacancies', 'applicants', 'appraisals', 'training', 'positions', 'orgunits', 'fsstaff'], true)) {
        return 'HR and payroll';
    }
    if (isset(HSEC_CLEAR_NAMES[$c])) {
        return 'Accounting entries';
    }
    return 'Other';
}

// Where each kind of record shows in the ERP ("Payables › Suppliers"), and its form's name, read from the HSEC app
// file (its NAV menu, MODS tabs and form titles) plus the screens FlowSuit's add-ons add.
function hsec_clear_where(): array
{
    static $out = null;
    if ($out !== null) {
        return $out;
    }
    $out = ['where' => [], 'title' => []];
    $file = hsec_file();
    $src = is_file($file) ? (string) file_get_contents($file) : '';
    $area = [];
    foreach (hsec_nav_full() as [$group, $items]) {
        foreach ($items as [$k, $label]) {
            $area[$k] = preg_replace('/^Financials · /', '', $group) . ' › ' . $label;
        }
    }
    if (preg_match_all('/\b(\w+):\{sub:"[^"]*",\s*tabs:\[((?:\["\w+","[^"]+"\],?)+)\]/', $src, $mods, PREG_SET_ORDER)) {
        foreach ($mods as $m) {
            preg_match_all('/\["(\w+)","([^"]+)"\]/', $m[2], $tabs, PREG_SET_ORDER);
            foreach ($tabs as $t) {
                if (!isset($out['where'][$t[1]])) {
                    $base = $area[$m[1]] ?? $m[1];
                    $out['where'][$t[1]] = str_ends_with($base, ' › ' . $t[2]) ? $base : $base . ' › ' . $t[2];
                }
            }
        }
    }
    if (preg_match_all('/\b(\w+):\s*\{\s*title:\s*"([^"]+)"/', $src, $ts, PREG_SET_ORDER)) {
        foreach ($ts as $t) {
            $out['title'][$t[1]] ??= $t[2];
        }
    }
    $out['where'] += [
        'pcfunds' => 'Cash advances › Petty cash', 'pcslips' => 'Cash advances › Petty cash', 'pcclaims' => 'Cash advances › Petty cash',
        'paydemands' => 'Payables › Payment demands', 'chqissued' => 'Payables › Cheques issued', 'fsrectypes' => 'Expenses › Monthly expenses (types)',
        'custadv' => 'Receivables › Customer advances', 'quotes' => 'Sales › Quotations', 'fscustomers' => 'Receivables › Customers', 'audit' => 'Setup › Audit log',
    ];
    foreach ($out['where'] as $k => $w) {
        if (preg_match('/^amc/i', $k)) {
            $out['where'][$k] = 'Projects › AMC (maintenance contracts)';
        }
    }
    return $out;
}

// What could be cleared: group => [[coll, label, count, where], ...]
function hsec_clear_list(): array
{
    $out = ['Accounting entries' => [], 'Suppliers, customers, projects and stock' => [], 'AMC' => [], 'HR and payroll' => [], 'Other' => []];
    foreach (hsec_db()->query('SELECT coll, COUNT(*) AS n FROM hsec_docs WHERE data IS NOT NULL GROUP BY coll ORDER BY coll') as $r) {
        $c = (string) $r['coll'];
        if (in_array($c, HSEC_CLEAR_NEVER, true)) {
            continue;
        }
        $w = hsec_clear_where();
        $where = $w['where'][$c] ?? (preg_match('/^amc/i', $c) ? 'Projects › AMC (maintenance contracts)' : '');
        $label = HSEC_CLEAR_NAMES[$c] ?? $w['title'][$c] ?? ucfirst(trim((string) preg_replace('/(?<=[a-z])(?=[A-Z])/', ' ', $c)));
        $out[hsec_clear_group($c)][] = [$c, $label, (int) $r['n'], $where ?: 'No screen of its own (used inside other forms)'];
    }
    return array_filter($out);
}

// Deletes the chosen kinds of HSEC record. The chart of accounts, company setup, users & roles and the audit log
// are never deleted. Each deletion is still written to hsec_history, so nothing is lost for good.
function hsec_clear(array $me, array $colls): int
{
    $colls = array_values(array_diff(array_unique(array_map('strval', $colls)), HSEC_CLEAR_NEVER));
    if (!$colls) {
        return 0;
    }
    $db = hsec_db();
    $db->exec('BEGIN IMMEDIATE');
    try {
        $v = (int) $db->query('SELECT COALESCE(MAX(ver), 0) FROM hsec_docs')->fetchColumn();
        $marks = implode(',', array_fill(0, count($colls), '?'));
        $st = $db->prepare("SELECT coll, id, data FROM hsec_docs WHERE data IS NOT NULL AND coll IN ($marks)");
        $st->execute($colls);
        $n = 0;
        foreach ($st->fetchAll() as $r) {
            hsec_put($db, $me, $r['coll'], $r['id'], null, $r['data'], ++$v);
            $n++;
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

function hsec_doc(string $coll, string $id): ?array
{
    $old = hsec_old(hsec_db(), $coll, $id);
    return $old === null ? null : json_decode($old, true);
}

// Companies from HSEC's own setup: code => "Legal name (CODE)".
function hsec_companies(): array
{
    $s = hsec_doc('settings', 'main') ?? [];
    $codes = is_array($s['entities'] ?? null) && $s['entities'] ? $s['entities'] : ['ENT1', 'ENT2', 'ENT3', 'ENT4', 'ENT5'];
    $out = [];
    foreach ($codes as $c) {
        $legal = $s['legal'][$c] ?? '';
        $out[(string) $c] = $legal !== '' && $legal !== $c ? $legal . ' (' . $c . ')' : (string) $c;
    }
    return $out;
}

// Each company's regional offices, as set with "+ Add an office" in the app: ['JSPL' => ['Karachi', ...]].
function hsec_offices(): array
{
    $s = hsec_doc('settings', 'main') ?? [];
    $out = [];
    foreach ((array) ($s['regions'] ?? []) as $ent => $names) {
        $names = array_values(array_filter((array) $names, fn ($x) => is_string($x) && $x !== ''));
        if ($names) {
            $out[(string) $ent] = $names;
        }
    }
    return $out;
}

// Posting accounts of the HSEC chart: id => ['code', 'name', 'type'].
function hsec_posting_accounts(): array
{
    $out = [];
    foreach (hsec_db()->query("SELECT id, data FROM hsec_docs WHERE coll = 'accounts' AND data IS NOT NULL") as $r) {
        $a = json_decode($r['data'], true);
        if (($a['posting'] ?? 'Posting') === 'Posting') {
            $out[$r['id']] = ['code' => (string) ($a['code'] ?? ''), 'name' => (string) ($a['name'] ?? ''), 'type' => (string) ($a['type'] ?? '')];
        }
    }
    uasort($out, fn($a, $b) => strcmp($a['code'], $b['code']));
    return $out;
}

function hsec_qb_date(string $v, string $order): ?string
{
    $v = trim($v);
    if ($v === '') {
        return null;
    }
    if (is_numeric($v) && $v > 20000 && $v < 80000) {
        return gmdate('Y-m-d', (int) round(((float) $v - 25569) * 86400));
    }
    if (preg_match('/^(\d{4})-(\d{1,2})-(\d{1,2})/', $v, $m)) {
        return checkdate((int) $m[2], (int) $m[3], (int) $m[1]) ? sprintf('%04d-%02d-%02d', $m[1], $m[2], $m[3]) : null;
    }
    if (preg_match('#^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$#', $v, $m)) {
        [$a, $b, $y] = [(int) $m[1], (int) $m[2], (int) $m[3]];
        $y += $y < 100 ? 2000 : 0;
        [$mo, $d] = $order === 'dmy' ? [$b, $a] : [$a, $b];
        return checkdate($mo, $d, $y) ? sprintf('%04d-%02d-%02d', $y, $mo, $d) : null;
    }
    $t = strtotime($v . ' 00:00 UTC');   // "May 1, 2025", "01-May-2025", "1 May 2025"
    return $t ? gmdate('Y-m-d', $t) : null;
}

// Day/month order of slash dates: 'dmy' or 'mdy' when the file shows it, null when every date is ambiguous.
function hsec_qb_date_order(array $values): ?string
{
    foreach ($values as $v) {
        if (preg_match('#^(\d{1,2})[/.-](\d{1,2})[/.-]\d{2,4}$#', trim($v), $m)) {
            if ((int) $m[1] > 12) {
                return 'dmy';
            }
            if ((int) $m[2] > 12) {
                return 'mdy';
            }
        }
    }
    return null;
}

// "1010 · Bank:HBL Current" -> "Bank:HBL Current"; the account number is kept apart.
function hsec_qb_account(string $v): array
{
    $v = trim(preg_replace('/\s+/', ' ', $v));
    $num = '';
    if (preg_match('/^(\d[\d.-]*)\s*[·•\-]\s*(.+)$/u', $v, $m)) {
        [$num, $v] = [$m[1], trim($m[2])];
    }
    return [$v, $num];
}

// Reads the Journal report into transactions. Works with QuickBooks Desktop (Trans #, Type, Date,
// Num, Name, Memo, Account, Debit, Credit) and QuickBooks Online (Date, Transaction Type, Num, Name,
// Memo/Description, Account, Debit, Credit) exports, as .xlsx or .csv.
function hsec_qb_parse(string $path, string $name, string $dateOrder, string $upto = ''): array
{
    $ext = strtolower(pathinfo($name, PATHINFO_EXTENSION));
    if ($ext === 'xlsx') {
        // QuickBooks Desktop puts a "QuickBooks Desktop Export Tips" sheet first and the report on the next one:
        // use the first sheet that has the Account / Debit / Credit heading.
        $grid = [];
        for ($n = 0; $n < 10; $n++) {
            $g = erp_read_xlsx($path, HSEC_QB_MAX_ROWS, $n);
            if ($g === null) {
                break;
            }
            $hit = false;
            foreach (array_slice($g, 0, 40) as $row) {
                $h = array_map(fn($v) => strtolower(trim((string) $v)), $row);
                if (in_array('account', $h, true) && in_array('debit', $h, true)) {
                    $hit = true;
                    break;
                }
            }
            if ($n === 0 || $hit) {
                $grid = $g;
            }
            if ($hit) {
                break;
            }
        }
    } elseif ($ext === 'csv') {
        $grid = erp_read_csv($path, HSEC_QB_MAX_ROWS);
    } else {
        throw new RuntimeException('Upload the Journal report as Excel (.xlsx) or .csv. An old .xls: open it in Excel and "Save as" .xlsx first.');
    }
    if (count($grid) >= HSEC_QB_MAX_ROWS) {
        throw new RuntimeException('The report has more than ' . number_format(HSEC_QB_MAX_ROWS) . ' rows. Export it in two date ranges and upload each.');
    }

    $col = null;
    foreach ($grid as $i => $row) {
        $h = array_map(fn($v) => strtolower(trim(preg_replace('/\s+/', ' ', (string) $v))), $row);
        $find = function (array $names) use ($h): ?int {
            foreach ($names as $n) {
                $k = array_search($n, $h, true);
                if ($k !== false) {
                    return $k;
                }
            }
            return null;
        };
        $acc = $find(['account', 'account full name', 'account name', 'full name']);
        $dr = $find(['debit', 'debits']);
        $cr = $find(['credit', 'credits']);
        if ($acc !== null && $dr !== null && $cr !== null) {
            $col = ['acc' => $acc, 'dr' => $dr, 'cr' => $cr, 'head' => $i,
                'trans' => $find(['trans #', 'trans#', 'transaction id', 'trans no', 'trans no.']),
                'type' => $find(['type', 'transaction type']),
                'date' => $find(['date', 'transaction date']),
                'num' => $find(['num', 'no.', 'number', 'ref no.', 'ref no']),
                'name' => $find(['name', 'payee', 'customer/vendor']),
                'job' => $find(['customer:job', 'customer: job', 'customer', 'job', 'project', 'customer/project']),
                'memo' => $find(['memo', 'memo/description', 'description', 'line description'])];
            break;
        }
        if ($i > 40) {
            break;
        }
    }
    if ($col === null || $col['date'] === null) {
        throw new RuntimeException('This does not look like a QuickBooks Journal report: no heading row with Date, Account, Debit and Credit.');
    }

    $cell = fn(array $row, ?int $k): string => $k === null ? '' : trim((string) ($row[$k] ?? ''));
    $body = array_slice($grid, $col['head'] + 1);
    if ($dateOrder === 'auto') {
        $dateOrder = hsec_qb_date_order(array_map(fn($r) => $cell($r, $col['date']), $body)) ?? '';
        $slash = false;
        foreach ($body as $r) {
            if (preg_match('#^\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}$#', $cell($r, $col['date']))) {
                $slash = true;
                break;
            }
        }
        if ($slash && $dateOrder === '') {
            throw new RuntimeException('Every date in the file could be read two ways (like 05/06/2025). Choose the date format and upload again.');
        }
    }

    $txns = [];
    $cur = null;
    $close = function () use (&$cur, &$txns): void {
        if ($cur && $cur['lines']) {
            $txns[] = $cur;
        }
        $cur = null;
    };
    $last = ['trans' => '', 'type' => '', 'date' => null, 'num' => ''];
    foreach ($body as $r) {
        [$acct, $acctNum] = hsec_qb_account($cell($r, $col['acc']));
        $dr = erp_number($cell($r, $col['dr'])) ?? 0.0;
        $cr = erp_number($cell($r, $col['cr'])) ?? 0.0;
        $trans = $cell($r, $col['trans']);
        $dateRaw = $cell($r, $col['date']);
        $first = $cell($r, 0) . $cell($r, 1);
        if ($acct === '') {
            // A total row (amounts with no account) or a blank or title row ends the transaction.
            $close();
            continue;
        }
        if (preg_match('/^total\b/i', $first)) {
            $close();
            continue;
        }
        $date = $dateRaw !== '' ? hsec_qb_date($dateRaw, $dateOrder) : null;
        if ($dateRaw !== '' && $date === null) {
            throw new RuntimeException('Could not read the date "' . mb_substr($dateRaw, 0, 30) . '". Choose the date format and upload again.');
        }
        $type = $cell($r, $col['type']);
        $num = $cell($r, $col['num']);
        $starts = $cur === null
            || ($col['trans'] !== null && $trans !== '' && $trans !== $cur['trans'])
            || ($col['trans'] === null && $date !== null && ($date !== $cur['date'] || $type !== $cur['type'] || $num !== $cur['num']));
        if ($starts) {
            $close();
            $cur = ['trans' => $trans !== '' ? $trans : $last['trans'], 'type' => $type !== '' ? $type : $last['type'],
                'date' => $date ?? $last['date'], 'num' => $num !== '' ? $num : ($date === null ? $last['num'] : ''), 'lines' => []];
        }
        if (!$cur['date']) {
            throw new RuntimeException('A transaction near account "' . mb_substr($acct, 0, 40) . '" has no date.');
        }
        $last = ['trans' => $cur['trans'], 'type' => $cur['type'], 'date' => $cur['date'], 'num' => $cur['num']];
        if (abs($dr) < 0.005 && abs($cr) < 0.005) {
            continue;
        }
        // A negative debit is a credit, and the other way round.
        if ($dr < 0 || $cr < 0) {
            [$dr, $cr] = [max($dr, 0) + max(-$cr, 0), max($cr, 0) + max(-$dr, 0)];
        }
        $cur['lines'][] = ['qb' => $acct, 'qbNum' => $acctNum, 'debit' => round($dr, 2), 'credit' => round($cr, 2),
            'name' => $cell($r, $col['name']), 'job' => $cell($r, $col['job']), 'memo' => mb_substr($cell($r, $col['memo']), 0, 300)];
    }
    $close();
    if (!$txns) {
        throw new RuntimeException('Found the headings but no transactions under them.');
    }

    // "Import up to": QuickBooks history stops the day before HSEC's own entries begin (hassan, 2026-12-14),
    // so later transactions in the file are left out instead of being booked twice.
    $cut = 0;
    if ($upto !== '') {
        $all = count($txns);
        $txns = array_values(array_filter($txns, fn($t) => $t['date'] <= $upto));
        $cut = $all - count($txns);
        if (!$txns) {
            throw new RuntimeException('No transactions in the file are on or before ' . $upto . '.');
        }
    }

    $sum = ['debit' => 0.0, 'credit' => 0.0, 'lines' => 0, 'from' => null, 'to' => null, 'cut' => $cut, 'upto' => $upto];
    $accounts = [];
    $unbalanced = [];
    foreach ($txns as $k => $t) {
        $d = $c = 0.0;
        foreach ($t['lines'] as $l) {
            $d += $l['debit'];
            $c += $l['credit'];
            $accounts[$l['qb']] = ($accounts[$l['qb']] ?? 0) + 1;
        }
        $sum['debit'] += $d;
        $sum['credit'] += $c;
        $sum['lines'] += count($t['lines']);
        $sum['from'] = min($sum['from'] ?? $t['date'], $t['date']);
        $sum['to'] = max($sum['to'] ?? $t['date'], $t['date']);
        if (abs($d - $c) >= 0.01) {
            $unbalanced[] = ['n' => $k, 'date' => $t['date'], 'num' => $t['num'], 'type' => $t['type'], 'diff' => round($d - $c, 2)];
        }
    }
    ksort($accounts, SORT_NATURAL | SORT_FLAG_CASE);
    return ['txns' => $txns, 'sum' => $sum, 'accounts' => $accounts, 'unbalanced' => $unbalanced];
}

// The HSEC account to suggest for a QuickBooks account: the remembered match, else the same name.
function hsec_qb_suggest(array $qbNames, array $posting): array
{
    $map = [];
    foreach (hsec_qb_db()->query('SELECT qb_name, account_id FROM hsec_qbmap') as $r) {
        $map[$r['qb_name']] = $r['account_id'];
    }
    $byName = [];
    foreach ($posting as $id => $a) {
        $byName[mb_strtolower($a['name'])] = $id;
    }
    $out = [];
    foreach ($qbNames as $qb) {
        $leaf = mb_strtolower(trim((string) preg_replace('/^.*:/', '', $qb)));
        $id = $map[$qb] ?? $byName[mb_strtolower($qb)] ?? $byName[$leaf] ?? '';
        $out[$qb] = isset($posting[$id]) ? $id : '';
    }
    return $out;
}

// Suggestions for QuickBooks accounts that have no remembered or same-name match (hassan, 2026-12-14: "give a
// suggestion if it's a supplier etc."). Uses the names of HSEC suppliers, employees and projects, keywords (bank,
// cash, tax, salary, rent ...) and word overlap with the HSEC account names. Returns qb => ['id', 'why'].
// A suggestion is only a pre-filled choice: the admin sees "Suggested" and can change it before importing.
function hsec_qb_hints(array $qbNames, array $posting, array $txns): array
{
    $words = function (string $v): array {
        $v = mb_strtolower((string) preg_replace('/[^\p{L}\p{N}]+/u', ' ', $v));
        return array_values(array_filter(explode(' ', $v), fn($w) => mb_strlen($w) >= 3 && !in_array($w, ['the', 'and', 'for', 'pvt', 'ltd', 'limited', 'private', 'co'], true)));
    };
    $find = function (string $re) use ($posting): string {
        foreach ($posting as $id => $a) {
            if (preg_match($re, $a['name'])) {
                return (string) $id;
            }
        }
        return '';
    };
    // Accrued, prepaid, unearned and suspense accounts only when the QuickBooks name says so (hassan's file: "Building
    // Rent" went to Accrued rent, "Insurance Expenses" to Prepaid insurance); an expense-looking name only to expense
    // and cost accounts (codes 5-8).
    $hold = '/accrued|prepaid|unearned|suspense|deposit|clearing|in transit/i';
    $leafNow = '';
    $best = function (array $w, ?string $only = null) use ($posting, $words, $hold, &$leafNow): string {
        $top = ''; $score = 0.0;
        $isExp = (bool) preg_match('/expen|\bexp\b|charges|\bcost\b|fee\b|rent\b/i', $leafNow);
        foreach ($posting as $id => $a) {
            if ($only !== null && !preg_match($only, $a['name'])) {
                continue;
            }
            if (preg_match($hold, $a['name'], $hm) && stripos($leafNow, $hm[0]) === false) {
                continue;
            }
            if ($isExp && $only === null && !preg_match('/^[5-8]/', $a['code'])) {
                continue;
            }
            $aw = $words($a['name']);
            if (!$aw || !$w) {
                continue;
            }
            $hit = count(array_intersect($w, $aw));
            $sc = $hit / max(count($w), 1) + $hit / max(count($aw), 1) / 4;
            if ($hit && $sc > $score) {
                [$top, $score] = [(string) $id, $sc];
            }
        }
        return $score >= 0.5 || ($only !== null && $top !== '') ? $top : '';
    };
    $pick = function (string $re, string $codes = '', string $not = '') use ($posting): string {
        foreach ($posting as $id => $a) {
            if (preg_match($re, $a['name']) && ($codes === '' || preg_match('/^[' . $codes . ']/', $a['code'])) && ($not === '' || !preg_match($not, $a['name']))) {
                return (string) $id;
            }
        }
        return '';
    };
    // Names that need a fixed kind of account, checked before the bank and name rules: [QB name, HSEC account name,
    // code digits, HSEC name to avoid, why].
    $rules = [
        ['/\bfatr\b|trust receipt/i', '/fatr|trust receipt/i', '2', '', 'FATR loan'],
        ['/interest|mark-?up/i', '/mark-?up|interest|finance cost/i', '8', '', 'mark-up / finance cost'],
        ['/income tax.*payable|wht.*payable|tax.*withh/i', '/income tax.*(withh|payable)|withh.*payable/i', '2', '/sales tax/i', 'income tax withheld payable'],
        ['/\bclp\b|clearing|customs|port charges|ex.?bond|\blc\b.*insurance/i', '/customs|clearing/i', '5', '/landed/i', 'import clearing (project cost)'],
        ['/\blc\b.*(charges|commission|opening)|commission/i', '/commission/i', '58', '', 'LC / bank commission'],
        ['/\blc\b.*(equipment|cost)|cost of imports|\bcif\b/i', '/import/i', '5', '', 'imported equipment (project cost)'],
        ['/bank charges|\bfed\b/i', '/bank charges/i', '8', '', 'bank charges'],
        ['/loading|offloading|unloading|freight|cartage|carriage|transport/i', '/freight|delivery|carriage/i', '5', '', 'freight / delivery to site (project cost)'],
        ['/car rent|vehicle rent|hotel|tour|travel/i', '/travel/i', '6', '', 'travelling'],
        ['/rent/i', '/rent/i', '6', '/accrued|car|vehicle/i', 'rent expense'],
        ['/insurance/i', '/^insurance/i', '6', '', 'insurance expense'],
        ['/insurance/i', '/insurance/i', '6', '/prepaid/i', 'insurance expense'],
        ['/contract receipts|revenue|\bsales\b/i', '/lift|install|revenue|sales|contract/i', '4', '', 'revenue'],
        ['/(bike|car|vehicle|motor).*(repair|mainten)|(repair|mainten).*(bike|car|vehicle)/i', '/vehicle/i', '6', '/fuel/i', 'vehicle repairs'],
        ['/laptop|computer|printer\b/i', '/computer|it equipment/i', '1', '/depreciation/i', 'IT equipment (fixed asset)'],
        ['/consult|legal|professional|audit/i', '/legal|professional/i', '6', '', 'legal and professional'],
        ['/lift.*(repair|mainten|maintin)/i', '/mainten|amc|repair/i', '5', '/unearned/i', 'lift maintenance cost (AMC)'],
        ['/installation/i', '/installation/i', '5', '', 'installation cost'],
        ['/mainten|maintin|repair/i', '/repair|mainten/i', '6', '/unearned|vehicle/i', 'repairs and maintenance'],
        ['/electric/i', '/electric/i', '6', '', 'electricity'],
    ];
    $ents = [];
    foreach (hsec_companies() as $code => $label) {
        $ents[mb_strtolower((string) $code)] = (string) $code;
        $ents[mb_strtolower(trim((string) preg_replace('/\s*\(.*$/', '', $label)))] = (string) $code;
    }
    $names = function (string $coll): array {
        $out = [];
        foreach (hsec_db()->query("SELECT data FROM hsec_docs WHERE coll = " . hsec_db()->quote($coll) . " AND data IS NOT NULL") as $r) {
            $n = mb_strtolower(trim((string) (json_decode($r['data'], true)['name'] ?? '')));
            if ($n !== '') {
                $out[$n] = true;
            }
        }
        return $out;
    };
    $vendors = $names('vendors');
    $staff = $names('employees');
    $projects = $names('projects');
    $side = [];
    foreach ($txns as $t) {
        foreach ($t['lines'] as $l) {
            $side[$l['qb']] = ($side[$l['qb']] ?? 0) + $l['debit'] - $l['credit'];
        }
    }
    $creditors = $find('/trade creditors|creditors|accounts payable|trade payable|payable.*suppl/i');
    $staffAdv = $find('/advances? (to|against) (employees?|staff)|(employee|staff) advances?|loans? to (employees?|staff)/i');
    $receivable = $find('/trade (debtors|receivables?)|accounts receivable|debtors/i');
    $out = [];
    foreach ($qbNames as $qb) {
        $leaf = trim((string) preg_replace('/^.*:/', '', $qb));
        $low = mb_strtolower($leaf);
        $w = $words($leaf);
        $id = ''; $why = '';
        $leafNow = $leaf;
        $d0 = $side[$qb] ?? 0;
        $ent = $ents[$low] ?? '';
        $rule = null;
        foreach ($rules as $r) {
            if (preg_match($r[0], $leaf) && ($rid = $pick($r[1], $r[2], $r[3])) !== '') {
                $rule = [$rid, $r[4]];
                break;
            }
        }
        $supplierish = '/contractor|carpenter|travels|traders?|enterprises?|motors?|printers?|services|solutions|engineering|works|hardware|logistics|agency|shipping|furniture|paints?|associates|\blaw\b|company|\bco\b/i';
        if ($ent !== '' && ($id = $pick('/due (from|to)|inter-?company|current account/i', '12', '')) !== '') {
            // a group company: its "Due from / Due to <company>" account
            $id = $pick('/(due (from|to)|inter-?company|current account).*' . preg_quote($ent, '/') . '|' . preg_quote($ent, '/') . '.*(due|inter-?company|current account)/i', $d0 >= 0 ? '1' : '2', '') ?: $pick('/(due (from|to)|inter-?company|current account).*' . preg_quote($ent, '/') . '/i', '12', '') ?: $id;
            $why = 'group company: due from / due to ' . $ent;
        } elseif (isset($vendors[$low]) && $creditors !== '') {
            [$id, $why] = [$creditors, 'same name as an HSEC supplier'];
        } elseif (isset($staff[$low]) && $staffAdv !== '') {
            [$id, $why] = [$staffAdv, 'same name as an HSEC employee'];
        } elseif (preg_match('/receivable|debtor/i', $leaf) && $receivable !== '') {
            [$id, $why] = [$receivable, 'receivable'];
        } elseif (preg_match('/payable|creditor/i', $leaf) && ($id = $best($w, '/payable|creditor/i')) !== '') {
            $why = 'payable';
        } elseif ($rule !== null) {
            [$id, $why] = $rule;
        } elseif (abs($d0) < 0.5 && preg_match($supplierish, $leaf) && $creditors !== '') {
            [$id, $why] = [$creditors, 'supplier ledger (nets to zero)'];
        } elseif (preg_match('/\b(bank|hbl|mcb|ubl|abl|meezan|alfalah|askari|allied|faysal|habib|soneri|js)\b/i', $leaf) && !preg_match('/charges|loan|\blc\b/i', $leaf) && ($id = $best($w, '/bank/i')) !== '') {
            $why = 'bank account';
        } elseif (preg_match('/petty|cash/i', $leaf) && ($id = $find('/petty cash|cash in hand|cash/i')) !== '') {
            $why = 'cash';
        } elseif (preg_match('/tax|wht|gst|fed\b/i', $leaf) && ($id = $best($w, '/tax/i')) !== '') {
            $why = 'tax';
        } elseif (preg_match('/salar|wage|payroll/i', $leaf) && ($id = $best($w, '/salar|wage/i')) !== '') {
            $why = 'salaries';
        } elseif (($id = $best($w)) !== '') {
            $why = 'similar name';
        } elseif (isset($projects[$low]) || preg_match('/project/i', $leaf)) {
            $why = 'looks like a project: its receivable, revenue or cost account';
        } elseif (preg_match($supplierish, $leaf) && $creditors !== '') {
            [$id, $why] = [$creditors, 'looks like a supplier'];
        } else {
            $why = 'a person or business: supplier → creditors, staff → employee advances';
        }
        $d = $side[$qb] ?? 0;
        $out[$qb] = ['id' => $id, 'why' => $why, 'side' => abs($d) < 0.5 ? 'nets to zero' : ($d > 0 ? 'mostly debit' : 'mostly credit')];
    }
    return $out;
}

// HSEC voucher type for a QuickBooks transaction type.
function hsec_qb_vtype(string $type, array $lines): array
{
    $t = strtolower($type);
    $cash = false;
    foreach ($lines as $l) {
        if (preg_match('/\bcash\b|petty/i', $l['qb'])) {
            $cash = true;
        }
    }
    if (preg_match('/check|cheque|bill pmt|bill payment|expense|paycheck|liability|payment to|transfer out|credit card/', $t)) {
        return $cash ? ['Cash payment voucher', 'CPV'] : ['Bank payment voucher', 'BPV'];
    }
    if (preg_match('/deposit|receive payment|^payment$|sales receipt|receipt/', $t)) {
        return $cash ? ['Cash receipt voucher', 'CRV'] : ['Bank receipt voucher', 'BRV'];
    }
    if (preg_match('/^invoice$/', $t)) {
        return ['Sales invoice', 'SINV'];
    }
    return ['Journal voucher', 'JV'];
}

// The company's projects, for linking QuickBooks lines to them: [['id', 'name', 'code', 'customer'], ...].
function hsec_qb_projects(PDO $db, string $entity): array
{
    $out = [];
    foreach ($db->query("SELECT id, data FROM hsec_docs WHERE coll = 'projects' AND data IS NOT NULL") as $r) {
        $p = json_decode($r['data'], true) ?: [];
        if (($p['entity'] ?? '') === $entity && trim((string) ($p['name'] ?? '')) !== '') {
            $out[] = ['id' => $r['id'], 'name' => mb_strtolower(trim((string) $p['name'])), 'code' => mb_strtolower(trim((string) ($p['code'] ?? ''))),
                'customer' => mb_strtolower(trim((string) ($p['customer'] ?? '')))];
        }
    }
    return $out;
}

// The project a QuickBooks name (Customer:Job, job or customer) belongs to: the same name or code, the last part of
// "Customer:Job", a name that contains exactly one project's name, or a customer with exactly one project. Same
// rules as FS_QBP.match in hsec-qbproj.js, which links vouchers imported before this existed.
function hsec_qb_match(array $projects, string $name): ?string
{
    $s = mb_strtolower(trim($name));
    if ($s === '' || !$projects) {
        return null;
    }
    $parts = array_values(array_filter(array_map('trim', explode(':', $s)), 'strlen'));
    foreach ([$s, end($parts) ?: $s] as $k) {
        foreach ($projects as $p) {
            if ($k === $p['name'] || ($p['code'] !== '' && $k === $p['code'])) {
                return $p['id'];
            }
        }
    }
    $in = array_values(array_filter($projects, fn($p) => mb_strlen($p['name']) > 3 && mb_strpos($s, $p['name']) !== false));
    if (count($in) === 1) {
        return $in[0]['id'];
    }
    $cu = array_values(array_filter($projects, fn($p) => $p['customer'] !== '' && in_array($p['customer'], [$s, $parts[0] ?? ''], true)));
    return count($cu) === 1 ? $cu[0]['id'] : null;
}

// The name shown on a voucher line: the last part of QuickBooks' "Customer:Job" without a leading code such as
// "HSEC - 007 ", so "HSEC - 007 PUNJAB TRANSPORT" shows as "PUNJAB TRANSPORT".
function hsec_qb_short(string $name): string
{
    $parts = array_values(array_filter(array_map('trim', explode(':', $name)), 'strlen'));
    $s = (string) (end($parts) ?: trim($name));
    $t = trim((string) preg_replace('/^[\p{L}&.]{2,10}\s*-\s*\d+\s*[-:.]?\s*/u', '', $s));
    return $t !== '' ? $t : $s;
}

// The QuickBooks name a line is matched to a project by (its Customer:Job, else its Name).
function hsec_qb_key(array $l): string
{
    return ($l['job'] ?? '') !== '' ? (string) $l['job'] : (string) ($l['name'] ?? '');
}

// Every QuickBooks name in the report with its number of lines, in a fixed order (the check page's rows follow it).
function hsec_qb_names(array $txns): array
{
    $out = [];
    foreach ($txns as $t) {
        foreach ($t['lines'] as $l) {
            $k = hsec_qb_key($l);
            if ($k !== '') {
                $out[$k] = ($out[$k] ?? 0) + 1;
            }
        }
    }
    ksort($out, SORT_NATURAL | SORT_FLAG_CASE);
    return $out;
}

// The company's projects for the check page: id => "code name".
function hsec_qb_projopts(string $entity): array
{
    $out = [];
    foreach (hsec_db()->query("SELECT id, data FROM hsec_docs WHERE coll = 'projects' AND data IS NOT NULL") as $r) {
        $p = json_decode($r['data'], true) ?: [];
        if (($p['entity'] ?? '') === $entity && trim((string) ($p['name'] ?? '')) !== '') {
            $out[$r['id']] = trim(trim((string) ($p['code'] ?? '')) . ' ' . trim((string) $p['name']));
        }
    }
    natcasesort($out);
    return $out;
}

// The project each QuickBooks name goes to on the check page: remembered choice first, else the name match.
// qb => ['id' => project id or '', 'how' => 'saved' | 'match' | ''].
function hsec_qb_projpick(string $entity, array $names): array
{
    $saved = [];
    $st = hsec_qb_db()->prepare('SELECT qb_name, project_id FROM hsec_qbproj WHERE entity = ?');
    $st->execute([$entity]);
    foreach ($st->fetchAll(PDO::FETCH_NUM) as [$q, $id]) {
        $saved[$q] = $id;
    }
    $projects = hsec_qb_projects(hsec_db(), $entity);
    $out = [];
    foreach (array_keys($names) as $q) {
        if (array_key_exists($q, $saved)) {
            $out[$q] = ['id' => $saved[$q], 'how' => 'saved'];
        } else {
            $id = hsec_qb_match($projects, (string) $q);
            $out[$q] = ['id' => $id ?? '', 'how' => $id === null ? '' : 'match'];
        }
    }
    return $out;
}

// Writes the parsed transactions as posted vouchers for one company. Ids come from the QuickBooks
// transaction, so loading the same report again changes nothing.
function hsec_qb_import(array $me, array $parsed, string $entity, array $mapping, ?array $projMap = null): array
{
    $db = hsec_qb_db();
    $now = gmdate('Y-m-d\TH:i:s.000\Z');
    $s = hsec_doc('settings', 'main') ?? [];
    $dept = is_array($s['departments'] ?? null) && $s['departments'] ? (string) $s['departments'][0] : '';
    $txns = $parsed['txns'];
    usort($txns, fn($a, $b) => [$a['date'], $a['trans']] <=> [$b['date'], $b['trans']]);

    $db->exec('BEGIN IMMEDIATE');
    try {
        $saveMap = $db->prepare('INSERT INTO hsec_qbmap (qb_name, account_id) VALUES (?, ?) ON CONFLICT(qb_name) DO UPDATE SET account_id = excluded.account_id');
        foreach ($mapping as $qb => $id) {
            $saveMap->execute([$qb, $id]);
        }
        if ($projMap !== null) {
            $saveProj = $db->prepare('INSERT INTO hsec_qbproj (entity, qb_name, project_id) VALUES (?, ?, ?) ON CONFLICT(entity, qb_name) DO UPDATE SET project_id = excluded.project_id');
            foreach ($projMap as $q => $pid) {
                $saveProj->execute([$entity, $q, $pid]);
            }
        }
        // Voucher numbers continue from the highest one already used for this company.
        $next = [];
        $st = $db->prepare("SELECT data FROM hsec_docs WHERE coll = 'journals' AND data IS NOT NULL");
        $st->execute();
        foreach ($st->fetchAll(PDO::FETCH_COLUMN) as $json) {
            $ref = (string) (json_decode($json, true)['ref'] ?? '');
            if (preg_match('/^([A-Z]+)-' . preg_quote($entity, '/') . '-(\d+)$/', $ref, $m)) {
                $next[$m[1]] = max($next[$m[1]] ?? 0, (int) $m[2]);
            }
        }
        $posting = hsec_posting_accounts();
        $merged = [];
        foreach ($mapping as $qb => $aid) {
            $leaf = trim((string) preg_replace('/^.*:/', '', $qb));
            if (mb_strtolower($leaf) !== mb_strtolower((string) ($posting[$aid]['name'] ?? ''))) {
                $merged[$qb] = $leaf;
            }
        }
        $v = (int) $db->query('SELECT COALESCE(MAX(ver), 0) FROM hsec_docs')->fetchColumn();
        $done = $same = $kept = $linked = 0;
        $seen = [];
        $projects = hsec_qb_projects($db, $entity);
        foreach ($txns as $i => $t) {
            $key = $t['trans'] !== '' ? $t['trans'] : $t['date'] . '-' . ($i + 1);
            $id = 'qb-' . $entity . '-' . preg_replace('/[^A-Za-z0-9_.:-]/', '', $key);
            $id = isset($seen[$id]) ? $id . '-' . ($i + 1) : $id;
            $seen[$id] = true;
            $id = substr($id, 0, 100);
            $oldJson = hsec_old($db, 'journals', $id);
            [$vtype, $prefix] = hsec_qb_vtype($t['type'], $t['lines']);
            $old = $oldJson === null ? null : json_decode($oldJson, true);
            // When a QuickBooks account kept per person or job (e.g. "Ali Carpenter") is matched to a general HSEC
            // account (e.g. Trade creditors), the line keeps that QuickBooks name as its party, so the detail survives.
            $lines = array_map(fn($l) => ['account' => $mapping[$l['qb']], 'debit' => hsec_qb_amount($l['debit']),
                'credit' => hsec_qb_amount($l['credit']), 'desc' => $l['memo'],
                'party' => $l['name'] !== '' ? hsec_qb_short($l['name']) : ($merged[$l['qb']] ?? '')], $t['lines']);
            $memo = '';
            $payee = '';
            foreach ($t['lines'] as $l) {
                $memo = $memo !== '' ? $memo : $l['memo'];
                $payee = $payee !== '' ? $payee : hsec_qb_short($l['name']);
            }
            // the voucher goes to a project when its lines name exactly one project: the one chosen for that
            // QuickBooks name on the check page, else the name match
            $pids = [];
            $chosen = false;
            foreach ($t['lines'] as $l) {
                $k = hsec_qb_key($l);
                if ($projMap !== null && array_key_exists($k, $projMap)) {
                    $chosen = true;
                    $pid = $projMap[$k] !== '' ? $projMap[$k] : null;
                } else {
                    $pid = hsec_qb_match($projects, $k);
                }
                if ($pid !== null) {
                    $pids[$pid] = true;
                }
            }
            $cc = count($pids) === 1 ? (string) array_key_first($pids) : ($chosen ? '' : (string) ($old['costCentre'] ?? ''));
            $ref = $old['ref'] ?? sprintf('%s-%s-%04d', $prefix, $entity, $next[$prefix] = ($next[$prefix] ?? 0) + 1);
            $rec = ['approvals' => [], 'createdAt' => $old['createdAt'] ?? $now, 'date' => $t['date'], 'dept' => $dept, 'entity' => $entity,
                'lines' => $lines, 'maker' => ['at' => $now, 'name' => 'QuickBooks import'], 'narration' => $memo !== '' ? $memo : trim($t['type'] . ' ' . $t['num']),
                'opening' => 'No', 'payee' => $payee, 'qbProjSet' => $chosen, 'postedBy' => ['at' => $now, 'auto' => true, 'name' => 'QuickBooks import'],
                'qbNum' => $t['num'], 'qbTrans' => $t['trans'], 'qbType' => $t['type'], 'ref' => $ref,
                'source' => ['c' => 'qbimport', 'id' => 'QB-' . $entity . '-' . $key], 'status' => 'Posted', 'updatedAt' => $now, 'vtype' => $vtype];
            if ($cc !== '') {
                $rec['costCentre'] = $cc;
                $linked++;
            }
            if ($old !== null) {
                $rec['maker'] = $old['maker'] ?? $rec['maker'];
                $rec['postedBy'] = $old['postedBy'] ?? $rec['postedBy'];
                $rec['updatedAt'] = $old['updatedAt'] ?? $now;
                if (json_encode($old['lines'] ?? null) === json_encode($lines) && ($old['date'] ?? '') === $t['date'] && (string) ($old['costCentre'] ?? '') === $cc) {
                    $same++;
                    continue;
                }
                if (hsec_refusal($me, 'journals', $old, $rec) !== null) {
                    $kept++;
                    continue;
                }
            }
            $json = json_encode($rec, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
            hsec_put($db, $me, 'journals', $id, $json, $oldJson, ++$v);
            $done++;
        }
        $db->exec('COMMIT');
    } catch (Throwable $ex) {
        if ($db->inTransaction()) {
            $db->exec('ROLLBACK');
        }
        throw $ex;
    }
    return ['done' => $done, 'same' => $same, 'kept' => $kept, 'linked' => $linked];
}

// Whole rupees stay whole numbers, the way the rest of the HSEC books store them.
function hsec_qb_amount(float $v)
{
    return abs($v - round($v)) < 0.005 ? (int) round($v) : round($v, 2);
}

// Parsed reports wait on the server between "Check" and "Import", tied to this session.
function hsec_qb_stash(array $parsed, string $entity, string $file): string
{
    $dir = erp_data_dir() . '/tmp';
    if (!is_dir($dir)) {
        mkdir($dir, 0700, true);
    }
    foreach (glob($dir . '/qb-*.json') ?: [] as $f) {
        if (filemtime($f) < time() - 86400) {
            @unlink($f);
        }
    }
    $token = bin2hex(random_bytes(16));
    file_put_contents($dir . '/qb-' . $token . '.json', json_encode($parsed + ['entity' => $entity, 'file' => $file], JSON_UNESCAPED_UNICODE));
    $_SESSION['hsec_qb'] = $token;
    return $token;
}

function hsec_qb_unstash(): ?array
{
    $token = (string) ($_SESSION['hsec_qb'] ?? '');
    $f = erp_data_dir() . '/tmp/qb-' . $token . '.json';
    if (!preg_match('/^[a-f0-9]{32}$/', $token) || !is_file($f)) {
        return null;
    }
    return json_decode((string) file_get_contents($f), true);
}

function hsec_qb_drop(): void
{
    $token = (string) ($_SESSION['hsec_qb'] ?? '');
    if (preg_match('/^[a-f0-9]{32}$/', $token)) {
        @unlink(erp_data_dir() . '/tmp/qb-' . $token . '.json');
    }
    unset($_SESSION['hsec_qb']);
}

// The admin page actions for the QuickBooks move: clear, check a report, import it.
function hsec_qb_action(array $me, string $action): ?string
{
    if ($action === 'clear') {
        if (trim((string) ($_POST['confirm'] ?? '')) !== 'CLEAR') {
            throw new RuntimeException('Type CLEAR to confirm.');
        }
        $pick = array_filter((array) ($_POST['colls'] ?? []), 'is_string');
        if (!$pick) {
            throw new RuntimeException('Tick at least one kind of record to delete. Nothing was deleted.');
        }
        $names = [];
        foreach (hsec_clear_list() as $items) {
            foreach ($items as [$c, $label]) {
                if (in_array($c, $pick, true)) {
                    $names[] = $label;
                }
            }
        }
        $n = hsec_clear($me, $pick);
        return 'Deleted ' . number_format($n) . ' records (' . implode(', ', $names) . '). Everything else is kept.';
    }
    if ($action === 'qb_check') {
        $companies = hsec_companies();
        $entity = (string) ($_POST['entity'] ?? '');
        if (!isset($companies[$entity])) {
            throw new RuntimeException('Choose the company this report belongs to.');
        }
        $up = $_FILES['journal'] ?? null;
        if (!$up || $up['error'] !== UPLOAD_ERR_OK) {
            throw new RuntimeException($up && in_array($up['error'], [UPLOAD_ERR_INI_SIZE, UPLOAD_ERR_FORM_SIZE], true)
                ? 'The file is larger than this server accepts. Save it as .xlsx (smaller than .csv), or export it in two date ranges.'
                : 'Choose the Journal report file (.xlsx or .csv).');
        }
        $order = in_array($_POST['dates'] ?? '', ['dmy', 'mdy'], true) ? $_POST['dates'] : 'auto';
        hsec_qb_drop();
        $upto = trim((string) ($_POST['upto'] ?? ''));
        if ($upto !== '' && !preg_match('/^\d{4}-\d{2}-\d{2}$/', $upto)) {
            throw new RuntimeException('Choose a proper "Import up to" date, or leave it empty.');
        }
        hsec_qb_stash(hsec_qb_parse($up['tmp_name'], (string) $up['name'], $order, $upto), $entity, mb_substr(basename((string) $up['name']), 0, 120));
        return null;
    }
    if ($action === 'qb_cancel') {
        hsec_qb_drop();
        return null;
    }
    if ($action === 'qb_import') {
        $p = hsec_qb_unstash();
        if (!$p) {
            throw new RuntimeException('That report check has expired. Upload the report again.');
        }
        if ($p['unbalanced']) {
            throw new RuntimeException('Some transactions do not balance. Fix them in QuickBooks and export again.');
        }
        $posting = hsec_posting_accounts();
        $mapping = [];
        $missing = 0;
        foreach (array_keys($p['accounts']) as $i => $qb) {
            $id = (string) ($_POST['map'][$i] ?? '');
            if (!isset($posting[$id])) {
                $missing++;
                continue;
            }
            $mapping[$qb] = $id;
        }
        if ($missing) {
            // Keep what was picked so far, so the admin does not have to choose again.
            hsec_qb_db();
            $save = hsec_db()->prepare('INSERT INTO hsec_qbmap (qb_name, account_id) VALUES (?, ?) ON CONFLICT(qb_name) DO UPDATE SET account_id = excluded.account_id');
            foreach ($mapping as $qb => $id) {
                $save->execute([$qb, $id]);
            }
            throw new RuntimeException('Choose an HSEC account for every QuickBooks account (' . $missing . ' left).');
        }
        $projs = hsec_qb_projopts((string) $p['entity']);
        $projMap = [];
        foreach (array_keys(hsec_qb_names($p['txns'])) as $i => $q) {
            if (!isset($_POST['proj'][$i])) {
                continue;
            }
            $pid = (string) $_POST['proj'][$i];
            $projMap[(string) $q] = isset($projs[$pid]) ? $pid : '';
        }
        $r = hsec_qb_import($me, $p, (string) $p['entity'], $mapping, $projMap);
        hsec_qb_drop();
        return 'Imported ' . number_format($r['done']) . ' vouchers for ' . $p['entity']
            . ($r['same'] ? ', ' . number_format($r['same']) . ' were already here' : '')
            . ($r['kept'] ? ', ' . number_format($r['kept']) . ' posted vouchers kept as they are' : '')
            . ($r['linked'] ? '; ' . number_format($r['linked']) . ' linked to a project' : '') . '.';
    }
    return null;
}
