<?php
// FBR Digital Invoicing for HSEC sales invoices (hassan, 2026-12-23: "link FBR digital invoicing; in some invoices we
// deduct GST, in some we don't, we cannot send all invoices"; "we have two companies, HSEC and JPL, on whose we need GST
// invoicing"). Each company is its own taxpayer with its own IRIS token, so everything here is per company:
//  * Admin settings per company (FBR ATL check tab): token, sandbox or production, business name, province, address,
//    sandbox scenario. The token stays on the server: the browser only learns whether one is saved.
//  * An invoice is sent only when its "Send to FBR" is Yes (set by itself from the invoice's sales tax, changeable).
//    "Check with FBR" calls the validate endpoint; "Send to FBR" calls the post endpoint and saves FBR's invoice number
//    (IRN) on the invoice (field fbrDi, owned by the server).
//  * An invoice sent in production can no longer be changed or deleted here: FBR holds it; a credit or debit note is
//    the way to correct it.
// API facts from FBR's DI API guide (v1.12): gw.fbr.gov.pk/di_data/v1/di/{validate,post}invoicedata[_sb], Bearer token.

const DI_BASE = 'https://gw.fbr.gov.pk/di_data/v1/di/';
const DI_PROVINCES = ['Punjab', 'Sindh', 'Khyber Pakhtunkhwa', 'Balochistan', 'Islamabad Capital Territory', 'Gilgit Baltistan', 'Azad Jammu and Kashmir'];

function di_cfg_all(): array
{
    return json_decode((string) erp_setting('di_cfg'), true) ?: [];
}

// What the browser may see: everything but the token.
function di_cfg_public(): array
{
    $out = [];
    foreach (di_cfg_all() as $ent => $c) {
        $t = (string) ($c['token'] ?? '');
        unset($c['token']);
        $c['hasToken'] = $t !== '';
        $c['tokenEnd'] = $t !== '' ? substr($t, -4) : '';
        $out[$ent] = $c;
    }
    return $out;
}

function di_cfg_save(array $in): array
{
    $ent = trim((string) ($in['ent'] ?? ''));
    if ($ent === '' || !preg_match('/^[A-Za-z0-9 _&.-]{1,30}$/', $ent)) {
        return ['error' => 'Choose the company.'];
    }
    $all = di_cfg_all();
    $c = $all[$ent] ?? [];
    foreach (['name' => 120, 'addr' => 250, 'ntn' => 20, 'scen' => 10] as $k => $max) {
        if (array_key_exists($k, $in)) {
            $c[$k] = mb_substr(trim((string) $in[$k]), 0, $max);
        }
    }
    if (array_key_exists('prov', $in)) {
        $c['prov'] = in_array($in['prov'], DI_PROVINCES, true) ? $in['prov'] : '';
    }
    if (array_key_exists('mode', $in)) {
        $c['mode'] = $in['mode'] === 'production' ? 'production' : 'sandbox';
    }
    if (!empty($in['clearToken'])) {
        $c['token'] = '';
    } elseif (trim((string) ($in['token'] ?? '')) !== '') {
        $t = trim((string) $in['token']);
        if (strlen($t) < 20 || strlen($t) > 4000 || preg_match('/\s/', $t)) {
            return ['error' => 'That does not look like an FBR token. Copy it again from IRIS (one long line, no spaces).'];
        }
        $c['token'] = $t;
    }
    $all[$ent] = $c;
    erp_setting_set('di_cfg', json_encode($all, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES));
    return ['ok' => true, 'cfg' => di_cfg_public()];
}

// This server's own address as other sites see it: the IP to list in IRIS.
function di_my_ip(): string
{
    foreach (['https://api.ipify.org', 'https://ifconfig.me/ip', 'https://icanhazip.com'] as $u) {
        $ch = curl_init($u);
        curl_setopt_array($ch, [CURLOPT_RETURNTRANSFER => true, CURLOPT_CONNECTTIMEOUT => 8, CURLOPT_TIMEOUT => 10, CURLOPT_IPRESOLVE => CURL_IPRESOLVE_V4]);
        $ip = trim((string) curl_exec($ch));
        curl_close($ch);
        if (filter_var($ip, FILTER_VALIDATE_IP)) {
            return $ip;
        }
    }
    return '';
}

function di_num($v): float
{
    return (float) str_replace(',', '', (string) $v);
}

function di_digits(string $s): string
{
    return (string) preg_replace('/\D+/', '', $s);
}

// FBR takes a 7-digit NTN (no check digit) or a 13-digit CNIC.
function di_ntn(string $s): string
{
    $d = di_digits($s);
    return strlen($d) === 13 ? $d : substr($d, 0, 7);
}

// The JSON FBR wants, from the saved invoice plus what the person picked on the invoice (fbrDiIn) and the lines the
// browser worked out with the app's own totals. The totals are checked against the saved invoice amount.
function di_payload(array $r, array $c, array $items, string $mode): array
{
    $d = is_array($r['doc'] ?? null) ? $r['doc'] : [];
    $in = is_array($r['fbrDiIn'] ?? null) ? $r['fbrDiIn'] : [];
    $buyerNo = di_ntn((string) ($d['buyerTax'] ?? ''));
    $to = is_array($d['to'] ?? null) ? $d['to'] : [];
    $p = [
        'invoiceType' => 'Sale Invoice',
        'invoiceDate' => substr((string) ($r['invoiceDate'] ?? ''), 0, 10),
        'sellerNTNCNIC' => di_ntn((string) ($c['ntn'] ?? '')),
        'sellerBusinessName' => (string) ($c['name'] ?? ''),
        'sellerProvince' => (string) ($c['prov'] ?? ''),
        'sellerAddress' => (string) ($c['addr'] ?? ''),
        'buyerNTNCNIC' => $buyerNo,
        'buyerBusinessName' => trim((string) ($to['name'] ?? '')) ?: (string) ($r['customer'] ?? ''),
        'buyerProvince' => in_array($in['buyerProv'] ?? '', DI_PROVINCES, true) ? $in['buyerProv'] : '',
        'buyerAddress' => trim(preg_replace('/\s+/', ' ', (string) ($to['address'] ?? ''))),
        'buyerRegistrationType' => ($in['buyerReg'] ?? '') === 'Unregistered' || $buyerNo === '' ? 'Unregistered' : 'Registered',
        'invoiceRefNo' => '',
        'items' => [],
    ];
    if ($mode === 'sandbox') {
        $p['scenarioId'] = (string) (($c['scen'] ?? '') ?: 'SN001');
    }
    foreach ($items as $it) {
        $val = round(di_num($it['value'] ?? 0), 2);
        $rate = round(di_num($it['rate'] ?? 0), 2);
        $p['items'][] = [
            'hsCode' => mb_substr(trim((string) ($it['hs'] ?? $in['hs'] ?? '')), 0, 12),
            'productDescription' => mb_substr(trim(preg_replace('/\s+/', ' ', (string) ($it['desc'] ?? ''))), 0, 300),
            'rate' => rtrim(rtrim(number_format($rate, 2, '.', ''), '0'), '.') . '%',
            'uoM' => (string) ($it['uom'] ?? $in['uom'] ?? ''),
            'quantity' => round(di_num($it['qty'] ?? 1), 4),
            'totalValues' => 0,
            'valueSalesExcludingST' => $val,
            'fixedNotifiedValueOrRetailPrice' => 0,
            'salesTaxApplicable' => round(di_num($it['tax'] ?? 0), 2),
            'salesTaxWithheldAtSource' => 0,
            'extraTax' => '',
            'furtherTax' => 0,
            'sroScheduleNo' => (string) ($in['sro'] ?? ''),
            'fedPayable' => 0,
            'discount' => 0,
            'saleType' => (string) ($it['saleType'] ?? $in['saleType'] ?? ''),
            'sroItemSerialNo' => (string) ($in['sroItem'] ?? ''),
        ];
    }
    return $p;
}

function di_call(string $url, string $token, array $payload): array
{
    $ch = curl_init($url);
    curl_setopt_array($ch, [CURLOPT_POST => true, CURLOPT_POSTFIELDS => json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES),
        CURLOPT_RETURNTRANSFER => true, CURLOPT_CONNECTTIMEOUT => 20, CURLOPT_TIMEOUT => 60,
        CURLOPT_HTTPHEADER => ['Content-Type: application/json', 'Accept: application/json', 'Authorization: Bearer ' . $token]]);
    $body = (string) curl_exec($ch);
    $code = (int) curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
    $err = curl_error($ch);
    curl_close($ch);
    return ['http' => $code, 'error' => $err, 'body' => $body, 'json' => json_decode($body, true)];
}

// FBR's answer in plain words: valid or not, the invoice number, and each error FBR gave.
function di_read(array $res): array
{
    $j = is_array($res['json']) ? $res['json'] : [];
    $v = is_array($j['validationResponse'] ?? null) ? $j['validationResponse'] : [];
    $errs = [];
    if (($v['error'] ?? '') !== '') {
        $errs[] = (string) $v['error'];
    }
    foreach ((array) ($v['invoiceStatuses'] ?? []) as $s) {
        if (is_array($s) && ($s['error'] ?? '') !== '') {
            $errs[] = 'Line ' . ($s['itemSNo'] ?? '?') . ': ' . $s['error'] . (isset($s['errorCode']) ? ' (' . $s['errorCode'] . ')' : '');
        }
    }
    $ok = ($v['statusCode'] ?? '') === '00' || strcasecmp((string) ($v['status'] ?? ''), 'Valid') === 0;
    if (!$j && $res['http'] !== 200) {
        $errs[] = $res['error'] !== '' ? 'No answer from FBR: ' . $res['error']
            : 'FBR answered ' . $res['http'] . ': ' . mb_substr(trim(strip_tags($res['body'])), 0, 300);
        if ($res['http'] === 401) {
            $errs[] = 'The token was not accepted. Check that the right company\'s token is saved, that it is a ' . 'sandbox token for sandbox (production for production), and that this server\'s IP is listed in IRIS.';
        }
    }
    return ['valid' => $ok && !$errs, 'irn' => (string) ($j['invoiceNumber'] ?? ''), 'dated' => (string) ($j['dated'] ?? ''),
        'errors' => $errs, 'http' => $res['http']];
}

// POST {"di": {...}} through /erp/m/hsec/api/di.
function di_api(array $me, string $method): void
{
    if ($method === 'GET') {
        $out = ['cfg' => di_cfg_public(), 'provinces' => DI_PROVINCES, 'admin' => erp_can($me, 'hsec', 'admin')];
        taj_json($out);
    }
    $in = json_decode((string) file_get_contents('php://input'), true) ?: [];
    $act = (string) ($in['act'] ?? '');
    if ($act === 'ip' || $act === 'save') {
        if (!erp_can($me, 'hsec', 'admin')) {
            taj_json(['error' => 'Only an ERP admin can change the FBR Digital Invoicing settings.']);
        }
        taj_json($act === 'ip' ? ['ip' => di_my_ip()] : di_cfg_save($in));
    }
    if ($act !== 'validate' && $act !== 'post') {
        taj_json(['error' => 'Unknown request.']);
    }
    if (!erp_can($me, 'hsec', 'edit')) {
        taj_json(['error' => 'Your ERP access to HSEC ERP is view only.']);
    }
    $id = (string) ($in['id'] ?? '');
    $db = hsec_db();
    $oldJson = hsec_old($db, 'receivables', $id);
    $r = $oldJson === null ? null : json_decode($oldJson, true);
    if (!is_array($r)) {
        taj_json(['error' => 'Save the invoice first.']);
    }
    if (!hsec_visible(hsec_allowed($me), $r)) {
        taj_json(['error' => 'This invoice belongs to a company outside your access.']);
    }
    if (($r['fbrSend'] ?? '') === 'No') {
        taj_json(['error' => 'This invoice is set to "Send to FBR: No".']);
    }
    $ent = (string) ($r['entity'] ?? '');
    $c = di_cfg_all()[$ent] ?? [];
    $mode = ($c['mode'] ?? '') === 'production' ? 'production' : 'sandbox';
    $miss = [];
    foreach (['token' => 'token', 'ntn' => 'NTN', 'name' => 'business name', 'prov' => 'province', 'addr' => 'address'] as $k => $l) {
        if (trim((string) ($c[$k] ?? '')) === '') {
            $miss[] = $l;
        }
    }
    if ($miss) {
        taj_json(['error' => 'FBR Digital Invoicing is not set up for ' . $ent . ': ' . implode(', ', $miss) . ' missing. An admin fills them in Payables › FBR ATL check › FBR Digital Invoicing.']);
    }
    $prev = is_array($r['fbrDi'] ?? null) ? $r['fbrDi'] : [];
    if ($act === 'post' && ($prev['irn'] ?? '') !== '' && ($prev['mode'] ?? '') === $mode) {
        taj_json(['error' => 'Already sent to FBR (' . $prev['irn'] . ').']);
    }
    $items = is_array($in['items'] ?? null) ? array_slice($in['items'], 0, 200) : [];
    if (!$items) {
        taj_json(['error' => 'The invoice has no lines.']);
    }
    $sum = 0.0;
    foreach ($items as $it) {
        $sum += di_num($it['value'] ?? 0) + di_num($it['tax'] ?? 0);
    }
    $amt = di_num($r['amount'] ?? 0);
    if ($amt > 0 && abs($sum - $amt) > 1) {
        taj_json(['error' => 'The lines add up to ' . number_format($sum, 2) . ' but the saved invoice is ' . number_format($amt, 2) . '. Save the invoice and try again.']);
    }
    $p = di_payload($r, $c, $items, $mode);
    foreach ($p['items'] as $i => $it) {
        if ($it['hsCode'] === '' || $it['uoM'] === '' || $it['saleType'] === '') {
            taj_json(['error' => 'Line ' . ($i + 1) . ': fill the HS code, unit of measure and sale type in the FBR box on the invoice.']);
        }
    }
    if ($p['buyerProvince'] === '') {
        taj_json(['error' => 'Choose the buyer\'s province in the FBR box on the invoice.']);
    }
    $url = DI_BASE . ($act === 'post' ? 'postinvoicedata' : 'validateinvoicedata') . ($mode === 'sandbox' ? '_sb' : '');
    $ans = di_read(di_call($url, (string) $c['token'], $p));
    $ans['mode'] = $mode;
    if ($act === 'post' && $ans['valid'] && $ans['irn'] !== '') {
        // saved on the invoice by the server, so it cannot be typed or removed in the browser
        $db->exec('BEGIN IMMEDIATE');
        $cur = hsec_old($db, 'receivables', $id);
        $rr = $cur === null ? null : json_decode($cur, true);
        if (is_array($rr)) {
            $rr['fbrDi'] = ['irn' => $ans['irn'], 'dated' => $ans['dated'], 'mode' => $mode, 'at' => erp_now(), 'by' => (string) ($me['name'] ?? ''),
                'value' => round($sum, 2)];
            $v = (int) $db->query('SELECT COALESCE(MAX(ver), 0) + 1 FROM hsec_docs')->fetchColumn();
            hsec_put($db, $me, 'receivables', $id, json_encode($rr, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES), $cur, $v);
            $ans['data'] = $rr;
        }
        $db->exec('COMMIT');
    }
    taj_json($ans);
}

// Called from hsec_write for receivables: fbrDi only comes from the server, and an invoice FBR holds (production)
// keeps its number, date, company, customer, lines and tax.
function di_hsec_write(?array $old, ?array &$new): ?string
{
    $sent = is_array($old['fbrDi'] ?? null) ? $old['fbrDi'] : null;
    if ($new !== null) {
        if ($sent) {
            $new['fbrDi'] = $sent;
        } else {
            unset($new['fbrDi']);
        }
    }
    if (!$sent || ($sent['mode'] ?? '') !== 'production') {
        return null;
    }
    $why = 'Invoice ' . ($old['invoiceNo'] ?? '') . ' was sent to FBR Digital Invoicing (' . ($sent['irn'] ?? '') . '). Correct it with a credit or debit note.';
    if ($new === null) {
        return $why;
    }
    foreach (['invoiceNo', 'invoiceDate', 'entity', 'customer', 'amount'] as $k) {
        if (($old[$k] ?? null) != ($new[$k] ?? null)) {
            return $why;
        }
    }
    $od = is_array($old['doc'] ?? null) ? $old['doc'] : [];
    $nd = is_array($new['doc'] ?? null) ? $new['doc'] : [];
    foreach (['lines', 'taxPct', 'buyerTax', 'pct'] as $k) {
        if (json_encode($od[$k] ?? null) !== json_encode($nd[$k] ?? null)) {
            return $why;
        }
    }
    return null;
}
