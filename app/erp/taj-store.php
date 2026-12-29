<?php
// Shared storage for the TAJ dashboard. The dashboard saves through a small document store
// (uploads, state, settings, history, desk, audit) and JSON files of the parsed exports.
// taj-bridge.js connects it to these endpoints, so every ERP user with access sees the same data.
// Documents live in erp.sqlite; export files in ~/flowsuit-data/taj-assets. Nothing is in the repository.

const TAJ_COLLECTIONS = ['uploads', 'state', 'settings', 'history', 'desk', 'audit'];
const TAJ_MAX_DOC = 2 * 1024 * 1024;     // bytes of JSON per document
const TAJ_MAX_ASSET = 15 * 1024 * 1024;  // bytes per uploaded export, as sent
const TAJ_MAX_JSON = 80 * 1024 * 1024;   // bytes per export once unzipped
// Reports an admin can take out of the dashboard menu. Hidden for everyone; no data is deleted.
const TAJ_REPORTS = [
    'Receivables' => ['summary' => 'Summary', 'secwise' => 'Sector-wise Breakdown', 'catwise' => 'Category-wise Breakdown', 'bankday' => 'Bank-wise Daily Collection', 'till' => 'Receivables Till', 'history' => 'Balance History', 'dormant' => 'Dormant / Active',
        'overdue' => 'Overdue Instalments', 'plan' => 'Plan Completion', 'forecast' => 'Collection Forecast', 'status' => 'By Sector Status', 'property' => 'By Property', 'file' => 'File Status'],
    'Collections' => ['collection' => 'Collections', 'trend' => 'Year Trend', 'heads' => 'Account Heads', 'pace' => 'Collection Pace', 'targets' => 'Collection Targets', 'exceptions' => 'Exceptions'],
    'Recovery' => ['desk' => 'Recovery Desk', 'lookup' => 'Customer Statement'],
    'Sales' => ['sales' => 'Sales Trend'],
    'Risk' => ['top' => 'Top Outstanding', 'agents' => 'Agent Performance', 'vintage' => 'Booking Year', 'plotsize' => 'Plot Size', 'possession' => 'Possession vs Dues'],
];

function taj_db(): PDO
{
    $db = erp_db();
    $db->exec('CREATE TABLE IF NOT EXISTS taj_docs (
        path TEXT PRIMARY KEY, coll TEXT NOT NULL, data TEXT, ver INTEGER NOT NULL,
        updated_by INTEGER, updated_at TEXT NOT NULL)');
    $db->exec('CREATE INDEX IF NOT EXISTS taj_docs_ver ON taj_docs (ver)');
    return $db;
}

function taj_report_ids(): array
{
    return array_merge(...array_map('array_keys', array_values(TAJ_REPORTS)));
}

function taj_hidden(): array
{
    $v = json_decode((string) erp_setting('taj_hidden'), true);
    return is_array($v) ? array_values(array_intersect(taj_report_ids(), $v)) : [];
}

function taj_hidden_set(array $ids): void
{
    $ids = array_values(array_intersect(taj_report_ids(), $ids));
    erp_setting_set('taj_hidden', $ids ? json_encode($ids) : null);
}

// POST /api/hide {id}: an admin takes one report out of the menu from inside the dashboard.
function taj_hide(array $me): void
{
    if (!erp_can($me, 'receivables', 'admin')) {
        taj_fail(403, 'permission_denied', 'Only an admin can hide reports');
    }
    $id = (string) (json_decode((string) file_get_contents('php://input'))->id ?? '');
    if (!in_array($id, taj_report_ids(), true)) {
        taj_fail(400, 'invalid_argument', 'Unknown report');
    }
    taj_hidden_set(array_merge(taj_hidden(), [$id]));
    taj_json(['ok' => true, 'hidden' => taj_hidden()]);
}

// Order of the slideshow and the PDF export (taj-order.js): report ids, first to last. Empty means each keeps its own order.
function taj_order(): array
{
    $v = json_decode((string) erp_setting('taj_order'), true);
    return is_array($v) ? array_values(array_intersect($v, taj_report_ids())) : [];
}

// Reports that can be slides or PDF pages ([id, name]), in the saved order; the Recovery tools are neither.
function taj_slides(): array
{
    $all = [];
    foreach (TAJ_REPORTS as $group => $reports) {
        if ($group !== 'Recovery') {
            $all += $reports;
        }
    }
    $all = array_diff_key($all, array_flip(taj_hidden()));
    $out = [];
    foreach (array_merge(array_intersect(taj_order(), array_keys($all)), array_keys($all)) as $id) {
        $out[$id] ??= [$id, $all[$id]];
    }
    return array_values($out);
}

// POST /api/order {ids}: anyone with View and upload access sets the order for everyone.
function taj_order_set(array $me): void
{
    if (!erp_can($me, 'receivables', 'edit')) {
        taj_fail(403, 'permission_denied', 'Your ERP access does not allow this change');
    }
    $ids = json_decode((string) file_get_contents('php://input'), true)['ids'] ?? null;
    if (!is_array($ids)) {
        taj_fail(400, 'invalid_argument', 'Bad request');
    }
    $ids = array_values(array_unique(array_intersect(array_filter($ids, 'is_string'), taj_report_ids())));
    erp_setting_set('taj_order', $ids ? json_encode($ids) : null);
    taj_json(['ok' => true, 'order' => taj_order()]);
}

function taj_uid(array $user): string
{
    return 'u' . $user['id'];
}

// What the dashboard calls the signed-in person: their e-mail, lower case.
function taj_username(array $user): string
{
    return strtolower($user['email']);
}

// The dashboard's own access levels, matched to ERP access. User management stays in the ERP.
function taj_rights(array $user): array
{
    $rights = ['pdf' => true, 'data' => true];
    if (erp_can($user, 'receivables', 'edit')) {
        $rights += ['upload' => true, 'restore' => true];
    }
    if (erp_can($user, 'receivables', 'admin')) {
        $rights += ['audit' => true, 'users' => true];
    }
    return $rights;
}

// The dashboard checks the signed-in person against auth/users; it only needs to find itself.
function taj_users_doc(array $me): array
{
    $role = erp_can($me, 'receivables', 'admin') ? 'Admin' : (erp_can($me, 'receivables', 'edit') ? 'Editor' : 'Data viewer');
    return ['list' => [['u' => taj_username($me), 'name' => $me['name'], 'role' => $role,
        'rights' => taj_rights($me), 'active' => true]]];
}

// Script placed before </head>: skips the dashboard's own sign-in and connects shared storage.
function taj_inject(array $me): string
{
    $flags = JSON_HEX_TAG | JSON_HEX_AMP | JSON_HEX_APOS | JSON_HEX_QUOT | JSON_UNESCAPED_SLASHES;
    $cfg = ['api' => '/erp/m/receivables/api', 'csrf' => $_SESSION['csrf'], 'uid' => taj_uid($me),
        'edit' => erp_can($me, 'receivables', 'edit'), 'name' => $me['name'], 'admin' => erp_can($me, 'receivables', 'admin'), 'hidden' => taj_hidden(),
        'order' => taj_order(), 'reports' => taj_slides()];
    return '<script>try{sessionStorage.setItem("taj-in",' . json_encode(taj_username($me), $flags) . ')}catch(e){}'
        . 'window.FS_TAJ=' . json_encode($cfg, $flags) . ";\n"
        . file_get_contents(__DIR__ . '/taj-bridge.js') . '</script>'
        // Presentation mode: chart cards fill their row, and the charts share the space left on the slide.
        . '<style>.nav-i{position:relative}.fs-hide{position:absolute;right:6px;top:50%;transform:translateY(-50%);display:none;width:20px;height:20px;border-radius:50%;'
        . 'line-height:19px;text-align:center;font:600 15px system-ui,sans-serif;color:#b91c1c;background:#fff;box-shadow:0 1px 4px rgba(15,23,42,.25);cursor:pointer}'
        . '.nav-i:hover .fs-hide,.nav-i:focus-within .fs-hide{display:block}.fs-hide:hover{background:#b91c1c;color:#fff}body.navmin .fs-hide{display:none!important}</style>'
        . '<style>body.present .card:has(>.chart){display:flex;flex-direction:column}body.present .card>.chart{flex:1 1 auto}</style>'
        // Any screen size: the app stops at 1480px wide, so big monitors get the full width and larger text.
        . '<style>@media (min-width:1700px){.topin,.shell{max-width:min(94vw,2600px)!important}}'
        . '@media (min-width:2200px){html:not(:has(body.present)){zoom:1.15}}@media (min-width:3200px){html:not(:has(body.present)){zoom:1.45}}</style>'
        . '<script>' . file_get_contents(__DIR__ . '/taj-present.js') . '</script>'
        . '<script>' . file_get_contents(__DIR__ . '/taj-targets.js') . '</script>'
        . '<script>' . file_get_contents(__DIR__ . '/taj-order.js') . '</script>'
        . '<script>' . file_get_contents(__DIR__ . '/taj-hide.js') . '</script>'
        . '<script>' . file_get_contents(__DIR__ . '/taj-applied.js') . '</script>'
        . '<script>' . file_get_contents(__DIR__ . '/taj-year.js') . '</script>'
        . '<script>' . file_get_contents(__DIR__ . '/taj-sector.js') . '</script>'
        . '<script>' . file_get_contents(__DIR__ . '/taj-category.js') . '</script>'
        . '<script>' . file_get_contents(__DIR__ . '/taj-salesmon.js') . '</script>'
        . '<script>' . file_get_contents(__DIR__ . '/taj-forecast.js') . '</script>'
        . chat_inject($me, 'taj')
        // Sign-out and user management happen in the ERP itself.
        . '<style>#lock,[data-tab="users"],.mod:has([data-mod="admin"]){display:none!important}'
        . '#uchip{cursor:pointer}.fs-menu{position:fixed;z-index:10000;min-width:220px;padding:6px;border-radius:12px;background:#fff;box-shadow:0 18px 40px rgba(15,23,42,.25);border:1px solid #e2e8f0;font:500 14px system-ui,sans-serif}'
        . '.fs-menu[hidden]{display:none}.fs-menu p{margin:0;padding:8px 10px 10px;color:#64748b;font-size:12px;border-bottom:1px solid #eef2f7}.fs-menu p b{display:block;color:#0f172a;font-size:14px}'
        . '.fs-menu a,.fs-menu button{display:block;width:100%;text-align:left;padding:9px 10px;border:0;border-radius:8px;background:none;color:#0f172a;font:inherit;text-decoration:none;cursor:pointer}.fs-menu a:hover,.fs-menu button:hover{background:#f1f5f9}.fs-menu button{color:#b91c1c}'
        . '.fs-erp-back{position:fixed;left:16px;bottom:44px;z-index:9999;display:flex;gap:6px;font:600 13px system-ui,sans-serif}'
        . '.fs-erp-back a{background:#1F6FB8;color:#fff;text-decoration:none;padding:8px 12px;border-radius:999px;box-shadow:0 4px 14px rgba(15,23,42,.25)}'
        . '.fs-erp-back a+a{background:#fff;color:#3730a3}</style>'
        // Its own sign-in screen only shows while the data loads (the ERP already signed the person in): the opening
        // screen covers it, and hides its card until then.
        . '<style id="fs-hide-gate">#login .lcard{visibility:hidden}</style>'
        . erp_intro(['name' => 'TAJ', 'sub' => 'Residencia · Receivable & Recovery ERP', 'logo' => '/erp/brand-logo', 'theme' => 'taj',
            'wait' => 'login', 'zoom' => 'body', 'min' => erp_intro_due() ? 5000 : 300, 'steps' => ['Securing connection', 'Verifying your access', 'Loading receivables', 'Preparing your dashboard']])
        // The dashboard opens full screen, so give a way back to the ERP (not needed inside a frame).
        . '<script>addEventListener("DOMContentLoaded",function(){if(window.top!==window)return;var d=document.createElement("div");d.className="fs-erp-back";'
        . 'd.innerHTML=\'<a href="/erp">&larr; FlowSuit ERP</a>' . (erp_can($me, 'receivables', 'admin') ? '<a href="/erp/m/receivables?manage=1">Replace file</a>' : '') . '\';document.body.appendChild(d);'
        // Clicking the name in the top bar opens a menu with Sign out (signs out of the whole ERP).
        . 'var m=document.createElement("div");m.className="fs-menu";m.hidden=true;m.setAttribute("role","menu");'
        . 'm.innerHTML=\'<p><b>\'+FS_TAJ.name.replace(/[&<>"]/g,function(c){return"&#"+c.charCodeAt(0)+";"})+\'</b>Signed in to FlowSuit ERP</p><a href="/erp/account">Change password</a>' . (erp_can($me, 'receivables', 'edit') ? '<a href="/erp/m/receivables?manage=1#saved">Delete saved reports</a>' : '') . (erp_can($me, 'receivables', 'admin') ? '<a href="/erp/m/receivables/users">Users of TAJ</a><a href="/erp/m/receivables?manage=1#reports">Hidden reports</a>' : '') . '<a href="/erp">FlowSuit ERP home</a><a href="/erp/switch" target="_blank" rel="noopener">Use another account (new tab)</a>'
        . '<form method="post" action="/erp/logout"><input type="hidden" name="csrf" value="\'+FS_TAJ.csrf+\'"><button type="submit">Sign out</button></form>\';'
        . 'm.querySelector("form").addEventListener("submit",function(){try{sessionStorage.removeItem("taj-in")}catch(e){}});document.body.appendChild(m);'
        . 'var chip=document.getElementById("uchip");if(!chip){chip=document.createElement("a");chip.href="#";chip.textContent="Sign out";d.appendChild(chip);}'
        . 'chip.setAttribute("role","button");chip.setAttribute("tabindex","0");chip.title="Account and sign out";'
        . 'function open(e){e.preventDefault();e.stopPropagation();if(!m.hidden){m.hidden=true;return;}var r=chip.getBoundingClientRect();m.hidden=false;'
        . 'm.style.top=(r.bottom+8)+"px";m.style.left=Math.max(8,Math.min(r.left,innerWidth-m.offsetWidth-8))+"px";if(r.bottom+m.offsetHeight>innerHeight){m.style.top=(r.top-m.offsetHeight-8)+"px";}}'
        . 'chip.addEventListener("click",open);chip.addEventListener("keydown",function(e){if(e.key==="Enter"||e.key===" ")open(e);});'
        . 'document.addEventListener("click",function(e){if(!m.contains(e.target))m.hidden=true;});document.addEventListener("keydown",function(e){if(e.key==="Escape")m.hidden=true;});'
        . '});</script>';
}

// Hidden reports (taj-hide.js): wraps the dashboard's menu, page and PDF lists so hidden reports drop out of the
// menu, All reports, the PDF and the slideshow. Each pair is changed only when both ends are found exactly once,
// so a different version of the file is left as it is instead of being broken.
function taj_hide_hooks(string $html): string
{
    $pairs = [
        ['var MODULES = [', 'var MODULES = FS_MODS([', '["admin", "Administration", "Administration", ["users"]]];', '["admin", "Administration", "Administration", ["users"]]]);'],
        ['var PAGES = [', 'var PAGES = FS_KEEP([', '"TAJ Residencia - Exceptions as at"]];', '"TAJ Residencia - Exceptions as at"]]);'],
        ['var PDF_ORDER = [', 'var PDF_ORDER = FS_KEEP([', '"pace", "exceptions"];', '"pace", "exceptions"]);'],
    ];
    foreach ($pairs as [$open, $newOpen, $close, $newClose]) {
        if (substr_count($html, $open) === 1 && substr_count($html, $close) === 1 && strpos($html, $open) < strpos($html, $close)) {
            $html = str_replace([$open, $close], [$newOpen, $newClose], $html);
        }
    }
    // Look-ups by id still find a hidden page, so links to it do not break.
    return str_replace('function P(id) { return PAGES.find(', 'function P(id) { return (window.FS_ALLPAGES || PAGES).find(', $html);
}

// Fifth export and the Account Heads report (taj-applied.js), plus the saved slide order (taj-order.js). Every
// anchor must be found exactly once, or the file is left as it is: a half-patched dashboard would break.
function taj_applied_hooks(string $html): string
{
    $ap = 'window.FS_AP';
    $pairs = [
        '    var h15 = headText(rows, 15);' => "$0\n    if ($ap && FS_AP.is(rows)) return \"applied\";",
        '    if (kind === "receipt") { out.data = parseReceipts(rows); out.printDate = printDate(rows); out.count = out.data.length; }'
            => "    if (kind === \"applied\") { out.data = FS_AP.parse(rows); out.printDate = FS_AP.printDate(rows); out.count = FS_AP.count(out.data); }\n$0",
        'paid: "Paid Percentage" };' => 'paid: "Paid Percentage", applied: "Receipts by Account Head" };',
        '    model.bank = parts.bank ? parts.bank.data : sample.bank;'
            => "$0\n    model.applied = parts.applied ? parts.applied.data : null; files.applied = parts.applied ? parts.applied.name : \"\";",
        '      pace: model.bank ? collectionPace(model.bank, cut) : null' => "$0,\n      applied: $ap ? FS_AP.build(model.applied, cut, pr, F) : null",
        '    ["pace", "Collection Pace", "Collection control",'
            => "    [\"heads\", \"Account Heads\", \"Cash\", \"Receipts by account head\", \"Account heads by month for banks \" + ($ap ? FS_AP.BANKS.join(\", \") : \"\") + \". Applied amount; where Applied is zero, the receipt amount.\", \"TAJ Residencia - Receipts by account head\"],\n$0",
        '"collection", "file", "trend", "plan"' => '"collection", "file", "trend", "heads", "plan"',
        '    pace: { charts: { "c-pace": [0, 0, 1, .55] }, tables: [[0, .6, 1, .4]] },' => "    heads: { charts: {}, tables: [[0, 0, 1, 1]] },\n$0",
        '      case "pace": {' => "      case \"heads\": return $ap ? FS_AP.kpis(r.applied, { money: money }) : [];\n$0",
        "      case \"pace\":\n        if (!r.pace)"
            => "      case \"heads\": html = $ap ? FS_AP.html(r.applied, { kp: kp, card: card, table: table, canvas: canvas }) : \"\"; break;\n$0",
        '    if (tab === "pace" && r.pace) {' => "    if (tab === \"heads\" && $ap) FS_AP.chart(r.applied, { bars: bars, css: css, money: money });\n$0",
        '      case "pace": if (r.pace) T("By bank", r.pace.table); p.noDate = true; break;'
            => "      case \"heads\": if (r.applied && r.applied.months.length) T(\"Account heads by month, banks \" + r.applied.banksLabel, r.applied.table); break;\n$0",
        'pace: "c-pace", exceptions: "c-exc" };' => 'pace: "c-pace", heads: "c-heads", exceptions: "c-exc" };',
        'var NEEDS = { collection: "collections", trend: "yearTrend", pace: "pace" };' => 'var NEEDS = { collection: "collections", trend: "yearTrend", pace: "pace", heads: "applied" };',
        '["collection", "trend", "pace", "targets", "exceptions"]' => '["collection", "trend", "heads", "pace", "targets", "exceptions"]',
        '  var KINDS = ["bank", "receipt", "installments", "paid"];' => '  var KINDS = ["bank", "receipt", "installments", "paid", "applied"];',
        '  var VIEW = {' => "$0\n    applied: $ap ? FS_AP.view : { cols: [], rows: function () { return []; } },",
        '  function presOrder() { return MODULES.filter('
            => "  function presOrder() { return (window.FS_ORDER || function (l) { return l; })(presOrder0()); }\n  function presOrder0() { return MODULES.filter(",
        '    if (tab === "pace") return "Pace for the last month of "' => "    if (tab === \"heads\") return \"Receipts credited in \" + n + \".\";\n$0",
        '" of 4 files uploaded" + (n < 4 ?' => '" of " + KINDS.length + " files uploaded" + (n < KINDS.length ?',
        '" of 4 exports loaded"' => '" of " + KINDS.length + " exports loaded"',
    ];
    foreach ($pairs as $find => $with) {
        if (substr_count($html, $find) !== 1) {
            return $html;
        }
    }
    foreach ($pairs as $find => $with) {
        $html = str_replace($find, str_replace('$0', $find, $with), $html);
    }
    return str_replace('not one of the four expected exports', 'not one of the five expected exports', $html);
}

// Reconciliation, Sales by Sector and Year, Collections by Bank and Year (taj-year.js; hassan, 2026-11-09). Runs after
// taj_applied_hooks and needs every anchor exactly once, or nothing changes.
function taj_year_hooks(string $html): string
{
    $y = 'window.FS_YR';
    $pairs = [
        '      pace: model.bank ? collectionPace(model.bank, cut) : null'
            => "$0,\n      fsyr: $y ? FS_YR.build(m, model.bank, cut, pr, CFG.reportProperties) : null",
        '    ["pace", "Collection Pace", "Collection control",'
            => "    [\"recon\", \"Reconciliation\", \"Overview\", \"Why page totals differ\", \"Each page's orders and balance against the Summary, the difference and the orders it leaves out.\", \"TAJ Residencia - Reconciliation of page totals as at\"],\n"
             . "    [\"salesyr\", \"Sales by Sector and Year\", \"Sales\", \"Sales by sector and year\", \"Sale value by sector, booking year in columns.\", \"TAJ Residencia - Sales by sector and booking year as at\"],\n"
             . "    [\"collyr\", \"Collections by Bank and Year\", \"Cash\", \"Collections by bank and year\", \"Bank collections by bank, year in columns.\", \"TAJ Residencia - Collections by bank and year till\"],\n$0",
        '["sales", "Sales", "Sales", ["sales"]]' => '["sales", "Sales", "Sales", ["sales", "salesyr"]]',
        '"pace", "targets", "exceptions"]' => '"pace", "collyr", "targets", "exceptions"]',
        '"status", "property", "file"]],' => '"status", "property", "file", "recon"]],',
        '"plan", "overdue", "sales",' => '"plan", "overdue", "sales", "salesyr", "collyr", "recon",',
        '    pace: { charts: { "c-pace": [0, 0, 1, .55] }, tables: [[0, .6, 1, .4]] },'
            => "    salesyr: { charts: { \"c-syr\": [0, 0, 1, .3] }, tables: [[0, .34, 1, .66]] },\n    collyr: { charts: { \"c-cyr\": [0, 0, 1, .3] }, tables: [[0, .34, 1, .66]] },\n    recon: { charts: {}, tables: [[0, 0, 1, 1]] },\n$0",
        '      case "pace": {' => "      case \"salesyr\": case \"collyr\": case \"recon\": return $y ? FS_YR.kpis(r, tab, { money: money, nf: nf0, last: last }) : [];\n$0",
        "      case \"pace\":\n        if (!r.pace)"
            => "      case \"salesyr\": case \"collyr\": case \"recon\": html = $y ? FS_YR.html(r, tab, { kp: kp, card: card, table: table, canvas: canvas, money: money, nf: nf0, last: last, date: dateText }) : \"\"; break;\n$0",
        '    if (tab === "pace" && r.pace) {' => "    if ((tab === \"salesyr\" || tab === \"collyr\") && $y) FS_YR.chart(r, tab, { bars: bars, css: css, money: money });\n$0",
        '      case "pace": if (r.pace) T("By bank", r.pace.table); p.noDate = true; break;'
            => "      case \"salesyr\": case \"collyr\": if ($y) FS_YR.pdf(r, tab, T); break;\n      case \"recon\": if ($y) { var rc = FS_YR.recon(r, last, money, nf0); if (rc) T(\"Balance and orders on each page against the Summary\", { cols: rc.cols, rows: rc.rows }); } break;\n$0",
        '    collection: "c-cmonth", trend: "c-trend", sales: "c-sales",' => '    collection: "c-cmonth", trend: "c-trend", sales: "c-sales", salesyr: "c-syr", collyr: "c-cyr",',
        '    if (tab === "pace") return "Pace for the last month of "'
            => "    if (tab === \"salesyr\") return \"Orders booked in \" + n + \".\";\n    if (tab === \"collyr\") return \"Bank collections in \" + n + \".\";\n$0",
    ];
    foreach ($pairs as $find => $with) {
        if (substr_count($html, $find) !== 1) {
            return $html;
        }
    }
    foreach ($pairs as $find => $with) {
        $html = str_replace($find, str_replace('$0', $find, $with), $html);
    }
    return $html;
}

// Every page counts every order, so page totals match the Summary (hassan, 2026-11-09: "why amounts are changed",
// Dormant / Active, Overdue Instalments, By Sector Status, "same goes with other reports"). The Power BI copies left
// out orders with no sector group or no instalment data, orders only in the Paid Percentage file, and properties
// other than Commercial / Residential / Villas; these now show as their own (Blank) rows, and other property types count under Commercial (hassan, 2026-11-09).
// Top Outstanding still lists only orders that owe money. All anchors must be found as counted, or nothing changes.
function taj_scope_hooks(string $html): string
{
    $pairs = [
        'dorm.all = groupTable(g.filter(function (o) { return o.summaryGroup !== BLANK; }), "summaryGroup"' => 'dorm.all = groupTable(g, "summaryGroup"',
        '["Active", "Dormant"].forEach(' => '["Active", "Dormant", BLANK].forEach(',
        'return stack([["Active", r.dormant.Active, { dormant: "Active" }], ["Dormant", r.dormant.Dormant, { dormant: "Dormant" }]], "Customer status");'
            => 'var parts = [["Active", r.dormant.Active, { dormant: "Active" }], ["Dormant", r.dormant.Dormant, { dormant: "Dormant" }]]; '
             . 'if (r.dormant[BLANK] && r.dormant[BLANK].rows.some(function (x) { return x.kind === "row"; })) parts.push(["No instalment data", r.dormant[BLANK], { dormant: BLANK }]); '
             . 'return stack(parts, "Customer status");',
        'o.inN; }).length, sum(l, function (o) { return o.invoiced; })' => 'o; }).length, sum(l, function (o) { return o.invoiced; })',
        'fileStatusTable(V(["fileStatus", "sector"]).filter(function (o) { return o.inN; }))' => 'fileStatusTable(V(["fileStatus", "sector"]))',
        '["File", "Plot"].forEach(function (fs) {'
            => '["File", "Plot"].concat(Array.from(new Set(orders.map(function (o) { return o.fileStatus || BLANK; }))).filter(function (s) { return s !== "File" && s !== "Plot"; })).forEach(function (fs) {',
        'orders.filter(function (o) { return o.fileStatus === fs; })' => 'orders.filter(function (o) { return (o.fileStatus || BLANK) === fs; })',
        'return l.filter(function (o) { return o.inN && CFG.reportProperties.indexOf(o.property) >= 0; });' => 'return l;',
        'function propertyTable(orders) {'
            => "\$0\n    var propOf = function (o) { return CFG.reportProperties.indexOf(o.property) >= 0 ? o.property : \"Commercial\"; };\n"
             . "    var PROPS = CFG.reportProperties;",
        'return o.property === p; })' => 'return propOf(o) === p; })',
    ];
    $twice = ['CFG.reportProperties.forEach(function (p) {' => 'PROPS.forEach(function (p) {'];
    foreach ($pairs as $find => $with) {
        if (substr_count($html, $find) !== 1) {
            return $html;
        }
    }
    foreach ($twice as $find => $with) {
        if (substr_count($html, $find) !== 2) {
            return $html;
        }
    }
    foreach ($pairs as $find => $with) {
        $html = str_replace($find, str_replace('$0', $find, $with), $html);
    }
    return str_replace(array_keys($twice), array_values($twice), $html);
}

// Collections: the sector-by-month table and its chart count cash receipts only (hassan, 2026-10-28); credit notes and
// rebates stay in their own Non-cash collection table. All anchors must be found once, or nothing changes.
function taj_cash_hooks(string $html): string
{
    $pairs = [
        'filter(function (h) { return isCash(h) || isNC(h); }), "collectionGroup", null, last, "Sector")' => 'filter(isCash), "collectionGroup", null, last, "Sector")',
        '"Cash + non-cash receipts, "' => '"Cash receipts, "',
        'the sector-by-month table adds credit notes and rebates' => 'so does the sector-by-month table; credit notes and rebates show only under Non-cash collection',
    ];
    foreach ($pairs as $find => $with) {
        if (substr_count($html, $find) !== 1) {
            return $html;
        }
    }
    return str_replace('"Cash + non-cash receipts by sector, "', '"Cash receipts by sector, "', strtr($html, $pairs));
}

// Sector-wise Breakdown (taj-sector.js; hassan, 2026-12-10): every sector with plot / file subtotals, and last month's
// and this month's cash and non-cash collection. Runs after taj_year_hooks; every anchor must be found once, or nothing changes.
function taj_sector_hooks(string $html): string
{
    $s = 'window.FS_SEC';
    $pairs = [
        '      pace: model.bank ? collectionPace(model.bank, cut) : null'
            => "$0,\n      fssec: $s ? FS_SEC.build(m, model.heads ? filt(model.heads, F, []) : null, cut, CFG.cashBanks, CFG.nonCashHeads) : null",
        '    ["pace", "Collection Pace", "Collection control",'
            => "    [\"secwise\", \"Sector-wise Breakdown\", \"Overview\", \"Sector-wise breakdown\", \"Every sector, plots then files: orders, sale, received, balance, and last month's and this month's cash and non-cash collection.\", \"TAJ Residencia - Sector-wise breakdown as at\"],\n$0",
        '"Overview", ["summary", "till",' => '"Overview", ["summary", "secwise", "till",',
        'var PDF_ORDER = FS_KEEP(["summary", ' => 'var PDF_ORDER = FS_KEEP(["summary", "secwise", ',
        '    pace: { charts: { "c-pace": [0, 0, 1, .55] }, tables: [[0, .6, 1, .4]] },' => "    secwise: { charts: {}, tables: [[0, 0, 1, 1]] },\n$0",
        '      case "pace": {' => "      case \"secwise\": return $s ? FS_SEC.kpis(r.fssec, { money: money, nf: nf0 }) : [];\n$0",
        "      case \"pace\":\n        if (!r.pace)"
            => "      case \"secwise\": html = $s ? FS_SEC.html(r.fssec, { kp: kp, card: card, table: table, nf: nf0 }) : '<p class=\"callout\">This report did not load. Close the tab, open TAJ again and press Ctrl + F5.</p>'; break;\n$0",
        '    if (tab === "pace" && r.pace) {' => "    if (tab === \"secwise\" && $s) FS_SEC.chart(r.fssec, { bars: bars, css: css });\n$0",
        'heads: "c-heads", exceptions: "c-exc" };' => 'heads: "c-heads", secwise: "c-secw", exceptions: "c-exc" };',
        '      case "pace": if (r.pace) T("By bank", r.pace.table); p.noDate = true; break;'
            => "      case \"secwise\": if (r.fssec) T(\"Sector-wise breakdown\", r.fssec.table); break;\n$0",
    ];
    foreach ($pairs as $find => $with) {
        if (substr_count($html, $find) !== 1) {
            return $html;
        }
    }
    foreach ($pairs as $find => $with) {
        $html = str_replace($find, str_replace('$0', $find, $with), $html);
    }
    return $html;
}

// Bank-wise daily collection page after Sector-wise Breakdown (hassan, 2026-12-16), from FS_SEC.bday in taj-sector.js.
// Runs after taj_sector_hooks (its anchors include "secwise"); nothing changes unless every anchor is found once.
function taj_bankday_hooks(string $html): string
{
    $s = 'window.FS_SEC && FS_SEC.bday';
    $pairs = [
        '      fssec: window.FS_SEC ? FS_SEC.build(' => "      fsbday: $s ? FS_SEC.bday(model.bank, cut, model.heads, CFG.cashBanks, model.orders) : null,\n$0",
        '    ["pace", "Collection Pace", "Collection control",'
            => "    [\"bankday\", \"Bank-wise Daily Collection\", \"Overview\", \"Bank-wise daily collection\", \"Each day of the report month down, each bank across, from the Bank Collection export.\", \"TAJ Residencia - Bank Collection Summary as at\"],\n$0",
        '"Overview", ["summary", "secwise", "till",' => '"Overview", ["summary", "secwise", "bankday", "till",',
        'var PDF_ORDER = FS_KEEP(["summary", "secwise", ' => 'var PDF_ORDER = FS_KEEP(["summary", "secwise", "bankday", ',
        '    secwise: { charts: {}, tables: [[0, 0, 1, 1]] },' => "$0\n    bankday: { charts: {}, tables: [[0, 0, 1, .6], [0, .64, .47, .36]] },",
        '      case "secwise": return ' => "      case \"bankday\": return [];\n$0",
        '      case "secwise": html = ' => "      case \"bankday\": html = $s ? FS_SEC.bhtml(r.fsbday, { kp: kp, card: card, table: table, nf: nf0 }) : '<p class=\"callout\">This report did not load. Close the tab, open TAJ again and press Ctrl + F5.</p>'; break;\n$0",
        '    if (tab === "secwise" && window.FS_SEC) ' => "    if (tab === \"bankday\" && $s) FS_SEC.fit();\n$0",
        '      case "secwise": if (r.fssec) T(' => "      case \"bankday\": if (r.fsbday) { var fb = r.fsbday, fc = fb.cats && !fb.cats.empty ? fb.cats : null; T(\"\", fb.table); T(\"Bank-wise Summary\", fb.share); } break;\n$0",
    ];
    foreach ($pairs as $find => $with) {
        if (substr_count($html, $find) !== 1) {
            return $html;
        }
    }
    foreach ($pairs as $find => $with) {
        $html = str_replace($find, str_replace('$0', $find, $with), $html);
    }
    return $html;
}

// PDF export has no charts on this page (hassan, 2026-12-29: "remove this in category wise report on export").
// Category-wise Breakdown after Sector-wise Breakdown (taj-category.js; hassan, 2026-12-20): Residential, Commercial and
// File with sale, invoiced, received, balance, and monthly cash collection for the picked period. Runs after
// taj_bankday_hooks (its anchors include "bankday"); nothing changes unless every anchor is found once.
function taj_category_hooks(string $html): string
{
    $c = 'window.FS_CAT';
    $pairs = [
        '      fssec: window.FS_SEC ? FS_SEC.build(' => "      fscat: $c ? FS_CAT.build(m, model.heads ? filt(model.heads, F, []) : null, cut, CFG.cashBanks, sel, model.orders) : null,\n$0",
        '    ["pace", "Collection Pace", "Collection control",'
            => "    [\"catwise\", \"Category-wise Breakdown\", \"Overview\", \"Category-wise breakdown\", \"Residential, commercial and files: orders, sale, received, balance, and monthly cash collection for the picked months.\", \"TAJ Residencia - Category-wise breakdown as at\"],\n$0",
        '"Overview", ["summary", "secwise", "bankday", "till",' => '"Overview", ["summary", "secwise", "catwise", "bankday", "till",',
        'var PDF_ORDER = FS_KEEP(["summary", "secwise", "bankday", ' => 'var PDF_ORDER = FS_KEEP(["summary", "secwise", "catwise", "bankday", ',
        '    secwise: { charts: {}, tables: [[0, 0, 1, 1]] },' => "$0\n    catwise: { charts: {}, tables: [[0, 0, 1, .36], [0, .4, 1, .6]] },",
        '      case "secwise": return ' => "      case \"catwise\": return $c ? FS_CAT.kpis(r.fscat, { money: money, nf: nf0 }) : [];\n$0",
        '      case "secwise": html = ' => "      case \"catwise\": html = $c ? FS_CAT.html(r.fscat, { kp: kp, card: card, table: table, nf: nf0, row: row, canvas: canvas }) : '<p class=\"callout\">This report did not load. Close the tab, open TAJ again and press Ctrl + F5.</p>'; break;\n$0",
        '    if (tab === "secwise" && window.FS_SEC) ' => "    if (tab === \"catwise\" && $c) FS_CAT.chart(r.fscat, { bars: bars, donut: donut, palette: palette, css: css, money: money });\n$0",
        '      case "secwise": if (r.fssec) T(' => "      case \"catwise\": if (r.fscat) { T(\"Category-wise breakdown\", r.fscat.table); if (r.fscat.coll) T(\"Monthly cash collection by category, \" + r.fscat.span, { cols: r.fscat.coll.cols, rows: r.fscat.coll.rows }); } break;\n$0",
    ];
    foreach ($pairs as $find => $with) {
        if (substr_count($html, $find) !== 1) {
            return $html;
        }
    }
    foreach ($pairs as $find => $with) {
        $html = str_replace($find, str_replace('$0', $find, $with), $html);
    }
    return $html;
}

// Monthly sales of the current year under "Sales by quarter and sector" on the Sales Trend page, screen and PDF
// (taj-salesmon.js; hassan, 2026-12-23). The quarter bar chart is gone from the page and its PDF (hassan, same day:
// "remove the graphs"); the small chart on the All reports tile stays. Unchanged unless every anchor is found once.
function taj_salesmon_hooks(string $html): string
{
    $m = 'window.FS_SMON';
    $pairs = [
        '      salesTrend: salesTrend(V(["bookYear", "bookQuarter", "sector"]), cut, !!pr), bankOnly: !!bankOnly,'
            => "$0\n      fssmon: $m ? FS_SMON.build(V([\"bookYear\", \"bookQuarter\", \"sector\"]), cut) : null,",
        '        html = kp + card("Sales by booking quarter", canvas("c-sales"), "Dark: this year. Light: last year. Click to filter") + '
            => '        html = kp + ',
        'card("Sales by quarter and sector", table(r.salesTrend, { pivot: 1 }), "Click a row or sector heading to filter");'
            => "card(\"Sales by quarter and sector\", table(r.salesTrend, { pivot: 1 }), \"Click a row or sector heading to filter\") + (r.fssmon ? card(\"Monthly sales, \" + r.fssmon.year, table(r.fssmon.table), \"Sale value of orders booked in each month of \" + r.fssmon.year + \". Click a sector heading to filter\") : \"\");",
        'case "sales": T("Sales by booking quarter", r.salesTrend, 1); break;'
            => 'case "sales": T("Sales by booking quarter", r.salesTrend, 1); if (r.fssmon) T("Monthly sales, " + r.fssmon.year, r.fssmon.table); break;',
        '    sales: { charts: { "c-sales": [0, 0, 1, .36] }, tables: [[0, .4, 1, .6]] },'
            => '    sales: { charts: {}, tables: [[0, 0, 1, .48], [0, .52, 1, .48]] },',
    ];
    foreach ($pairs as $find => $with) {
        if (substr_count($html, $find) !== 1) {
            return $html;
        }
    }
    foreach ($pairs as $find => $with) {
        $html = str_replace($find, str_replace('$0', $find, $with), $html);
    }
    return $html;
}

// Collection Forecast after Plan Completion (taj-forecast.js; hassan, 2026-12-29): what is still to come in, month
// wise and sector wise, from each order's plan completion date. Unchanged unless every anchor is found once.
function taj_forecast_hooks(string $html): string
{
    $f = 'window.FS_FC';
    $pairs = [
        '      plan: planCompleted(filt(planAll, F, ["sector", "bucket"]), cut), '
            => "      fsfc: $f ? FS_FC.build(filt(model.orders, F, []), cut) : null,\n$0",
        '    ["plan", "Plan Completion", "Customers",'
            => "    [\"forecast\", \"Collection Forecast\", \"Customers\", \"Collection forecast\", \"What is still to come in, month by month and sector by sector, up to each order's plan completion date.\", \"TAJ Residencia - Collection forecast from\"],\n$0",
        '"overdue", "plan", "status"' => '"overdue", "plan", "forecast", "status"',
        '"heads", "plan", "overdue",' => '"heads", "plan", "forecast", "overdue",',
        '    plan: { charts: { "c-plan": [0, 0, 1, .24] }, ' => "    forecast: { charts: {}, tables: [[0, 0, 1, .5], [0, .53, 1, .47]] },\n$0",
        '      case "plan": {' => "      case \"forecast\": return $f ? FS_FC.kpis(r.fsfc, { money: money, nf: nf0 }) : [];\n$0",
        "      case \"plan\":\n        html = kp + " => "      case \"forecast\": html = $f ? FS_FC.html(r.fsfc, { kp: kp, card: card, table: table, canvas: canvas }) : '<p class=\"callout\">This report did not load. Close the tab, open TAJ again and press Ctrl + F5.</p>'; break;\n$0",
        "      case \"plan\":\n        T(\"Number of orders" => "      case \"forecast\": if (r.fsfc) { T(\"Month-wise forecast by sector, next 12 months\", r.fsfc.month); T(\"Year-wise forecast by sector\", r.fsfc.year); } break;\n$0",
    ];
    foreach ($pairs as $find => $with) {
        if (substr_count($html, $find) !== 1) {
            return $html;
        }
    }
    foreach ($pairs as $find => $with) {
        $html = str_replace($find, str_replace('$0', $find, $with), $html);
    }
    return $html;
}

// PDF table font (hassan, 2026-12-29: "on export all files should have same font size and template", then the same day:
// "data is in page breaks, make it on one page"). Every table is 9 pt, smaller only when it is too wide or would not fit
// on its report's page: the last table in a column may use the page down to the footer. Each report stays on one page;
// should a table still run over, it continues on the next page with its heading and the page background. Unchanged unless every anchor is found once.
function taj_pdffont_hooks(string $html): string
{
    $pairs = [
        '        var fs = Math.max(4, Math.min(11, (g.h - (ty - g.y)) / nrows / 1.68, g.w / need));'
            => '        var fsH = lay.tables.slice(ti + 1).some(function (b) { var q = R(b); return q.x < g.x + g.w - 1 && q.x + q.w > g.x + 1; }) ? g.h : H - 40 - (p.note ? 14 : 0) - g.y;' . "\n"
             . '        var fs = Math.max(4, Math.min(9, g.w / need, (fsH - (ty - g.y)) / nrows / 1.68)); // 9 pt, smaller only to keep the report on one page',
        '      p.tables.forEach(function (tt, ti) {' => "      var FSP = [], FSP0 = 0;\n$0",
        '        var g = R(f), ty = g.y, matrix = t.cols.some(function (c) { return c.group; });'
            => "$0\n        (function () { var pg = FSP0 || (FSP0 = doc.getNumberOfPages()), sy = g.y;\n"
             . "          FSP.forEach(function (q) { if (q.x1 < g.x + g.w - 1 && q.x2 > g.x + 1 && (q.page > pg || (q.page === pg && q.y + 14 > sy))) { pg = q.page; sy = q.y + 14; } });\n"
             . "          if (sy > H - 90) { doc.setPage(doc.getNumberOfPages()); doc.addPage(); paint(); pg = doc.getNumberOfPages(); sy = 40; }\n"
             . "          doc.setPage(pg); g = { x: g.x, y: sy, w: g.w, h: g.h }; ty = sy; })();",
        '          startY: ty, margin: { left: g.x, right: W - g.x - g.w, top: 34, bottom: 8 }, theme: "plain", tableWidth: g.w,'
            => '          startY: ty, margin: { left: g.x, right: W - g.x - g.w, top: 40, bottom: 40 }, theme: "plain", tableWidth: g.w, willDrawPage: function (d) { if (d.pageNumber > 1) paint(); },',
        "        });\n      });\n      if (p.note) {"
            => "        });\n        FSP.push({ page: doc.internal.getCurrentPageInfo().pageNumber, y: doc.lastAutoTable.finalY, x1: g.x, x2: g.x + g.w });\n      });\n      if (p.note) {",
    ];
    foreach ($pairs as $find => $with) {
        if (substr_count($html, $find) !== 1) {
            return $html;
        }
    }
    foreach ($pairs as $find => $with) {
        $html = str_replace($find, str_replace('$0', $find, $with), $html);
    }
    return $html;
}

// "Suspense" sector shown as "Un-applied Receipts" everywhere in TAJ (hassan, 2026-12-16): renamed as orders and
// receipt heads are prepared, so pages, filters and exports all use the new name.
function taj_unapplied_hooks(string $html): string
{
    $r = 'if (String(%s.sector || "").trim().toLowerCase() === "suspense") %s.sector = "Un-applied Receipts";';
    $pairs = [
        "  function derive(o) {\n" => "$0    " . sprintf($r, 'o', 'o') . "\n",
        "  function deriveHead(h, statusOf) {\n" => "$0    " . sprintf($r, 'h', 'h') . "\n",
    ];
    foreach ($pairs as $find => $with) {
        if (substr_count($html, $find) !== 1) {
            return $html;
        }
    }
    foreach ($pairs as $find => $with) {
        $html = str_replace($find, str_replace('$0', $find, $with), $html);
    }
    return $html;
}

// Each user's own page order for "Choose dashboards" (FS_EXORD in taj-order.js; hassan, 2026-12-18). Unchanged when
// the anchor is not found exactly once.
function taj_exorder_hooks(string $html): string
{
    $find = "    return all.filter(function (t) { return state.pdfSel.indexOf(t) >= 0; });\n  }\n  function exportSummary() {";
    if (substr_count($html, $find) !== 1) {
        return $html;
    }
    // Preview first (FS_PDFPREV in taj-order.js): the save runs only when "Download PDF" is pressed in the preview.
    $s1 = "    state.downloads.save({ filename: name, data: blob }).then(function () { exMsg(\"PDF saved: \"";
    $s2 = "\"Could not save the PDF (\" + ((e && e.code) || \"error\") + \").\"); });\n  }";
    if (substr_count($html, $s1) === 1 && substr_count($html, $s2) === 1) {
        $html = str_replace($s1, "    exMsg(\"PDF ready: check the preview, then press Download PDF.\");\n    (window.FS_PDFPREV || function (b, n, go) { go(); })(blob, name, function () {\n" . $s1, $html);
        $html = str_replace($s2, "\"Could not save the PDF (\" + ((e && e.code) || \"error\") + \").\"); });\n    });\n  }", $html);
    }
    return str_replace($find, "    return (window.FS_EXORD || function (l) { return l; })(all.filter(function (t) { return state.pdfSel.indexOf(t) >= 0; }));\n  }\n  function exportSummary() {", $html);
}

// The dashboard was written for claude.ai sharing; inside the ERP, access comes from Users and access.
function taj_wording(string $html): string
{
    $html = taj_exorder_hooks($html);
    $html = taj_pdffont_hooks(taj_forecast_hooks(taj_salesmon_hooks(taj_scope_hooks(taj_cash_hooks(taj_unapplied_hooks(taj_category_hooks(taj_bankday_hooks(taj_sector_hooks(taj_year_hooks(taj_applied_hooks(taj_hide_hooks($html))))))))))));
    return strtr($html, [
        'ask the report owner to raise your access in the Share menu.' => 'ask an ERP admin for View and upload access.',
        '>claude.ai account</th>' => '>ERP account</th>',
        '"claude.ai account: "' => '"ERP account: "',
        '", on a claude.ai Editor account,"' => '", as an ERP admin,"',
        '" on a claude.ai Editor account"' => '" as an ERP admin"',
        '" and claude.ai Editor access"' => '" and View and upload access in the ERP"',
    ]);
}

function taj_json($data, int $status = 200): void
{
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: private, no-store');
    $body = erp_slot_rewrite(json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES));
    if (strlen($body) > 32768 && function_exists('gzencode') && stripos($_SERVER['HTTP_ACCEPT_ENCODING'] ?? '', 'gzip') !== false) {
        ini_set('zlib.output_compression', '0');
        $body = gzencode($body, 6);
        header('Content-Encoding: gzip');
        header('Vary: Accept-Encoding');
    }
    header('Content-Length: ' . strlen($body));
    echo $body;
    exit;
}

function taj_fail(int $status, string $code, string $message): void
{
    taj_json(['code' => $code, 'error' => $message], $status);
}

function taj_api(string $rest): void
{
    $me = erp_user();
    if (!$me) {
        taj_fail(401, 'unauthenticated', 'Your ERP session has ended. Reload the page and sign in again');
    }
    if (!erp_can($me, 'receivables')) {
        taj_fail(403, 'permission_denied', 'You do not have access to TAJ Receivables');
    }
    $method = $_SERVER['REQUEST_METHOD'];
    if ($rest === '/sync' && $method === 'GET') {
        taj_sync($me, max(0, (int) ($_GET['v'] ?? 0)));
    } elseif ($rest === '/doc' && $method === 'POST') {
        taj_write($me);
    } elseif ($rest === '/hide' && $method === 'POST') {
        taj_hide($me);
    } elseif ($rest === '/order' && $method === 'POST') {
        taj_order_set($me);
    } elseif ($rest === '/asset' && $method === 'POST') {
        taj_asset_upload($me);
    } elseif (preg_match('#^/blob/([a-f0-9]{32})$#', $rest, $m) && $method === 'GET') {
        taj_asset_send($m[1]);
    }
    taj_fail(404, 'not_found', 'Unknown request');
}

// Every document changed after version $since (deleted ones come back with data null).
function taj_sync(array $me, int $since): void
{
    $db = taj_db();
    $v = (int) $db->query('SELECT COALESCE(MAX(ver), 0) FROM taj_docs')->fetchColumn();
    $st = $since
        ? $db->prepare('SELECT path, coll, data FROM taj_docs WHERE ver > ? ORDER BY ver')
        : $db->prepare('SELECT path, coll, data FROM taj_docs WHERE ver > ? AND data IS NOT NULL');
    $st->execute([$since]);
    $own = 'audit/' . taj_uid($me);
    $docs = [];
    foreach ($st->fetchAll() as $row) {
        // Only admins read everyone's audit trail; others see their own entries.
        if ($row['coll'] === 'audit' && !erp_can($me, 'receivables', 'admin') && $row['path'] !== $own) {
            continue;
        }
        $docs[] = ['path' => $row['path'], 'data' => $row['data'] === null ? null : json_decode($row['data'])];
    }
    $out = ['v' => $v, 'docs' => $docs];
    if (!$since) {
        $out['docs'][] = ['path' => 'auth/users', 'data' => taj_users_doc($me)];
        $names = [];
        foreach ($db->query('SELECT id, name FROM users') as $u) {
            $names['u' . $u['id']] = $u['name'];
        }
        $out['names'] = $names;
    }
    taj_json($out);
}

function taj_write(array $me): void
{
    $in = json_decode((string) file_get_contents('php://input'));
    $op = $in->op ?? '';
    $path = (string) ($in->path ?? '');
    if (!in_array($op, ['set', 'update', 'delete'], true) || !preg_match('#^([a-z]+)/([A-Za-z0-9_-]{1,64})$#', $path, $m)) {
        taj_fail(400, 'invalid_argument', 'Bad request');
    }
    $coll = $m[1];
    if ($coll === 'auth') {
        taj_fail(403, 'permission_denied', 'Users are managed in the ERP under Users and access');
    }
    if (!in_array($coll, TAJ_COLLECTIONS, true)) {
        taj_fail(400, 'invalid_argument', 'Unknown collection');
    }
    $allowed = match ($coll) {
        'audit' => $path === 'audit/' . taj_uid($me),
        'settings' => erp_can($me, 'receivables', 'admin'),
        default => erp_can($me, 'receivables', 'edit'),
    };
    if (!$allowed) {
        taj_fail(403, 'permission_denied', 'Your ERP access does not allow this change');
    }
    $data = $in->data ?? null;
    if ($op !== 'delete' && !($data instanceof stdClass)) {
        taj_fail(400, 'invalid_argument', 'Expected an object');
    }

    $db = taj_db();
    $db->exec('BEGIN IMMEDIATE');
    try {
        if ($op === 'update') {
            $st = $db->prepare('SELECT data FROM taj_docs WHERE path = ? AND data IS NOT NULL');
            $st->execute([$path]);
            $old = $st->fetchColumn();
            if ($old === false) {
                $db->exec('ROLLBACK');
                taj_fail(400, 'invalid_argument', 'No document to update');
            }
            $merged = json_decode($old);
            foreach (get_object_vars($data) as $k => $val) {
                $merged->$k = $val;
            }
            $data = $merged;
        }
        $json = $op === 'delete' ? null : json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
        if ($json !== null && strlen($json) > TAJ_MAX_DOC) {
            $db->exec('ROLLBACK');
            taj_fail(400, 'resource_exhausted', 'This record is too large to save');
        }
        $v = (int) $db->query('SELECT COALESCE(MAX(ver), 0) + 1 FROM taj_docs')->fetchColumn();
        $db->prepare('INSERT INTO taj_docs (path, coll, data, ver, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?)
            ON CONFLICT(path) DO UPDATE SET data = excluded.data, ver = excluded.ver,
            updated_by = excluded.updated_by, updated_at = excluded.updated_at')
            ->execute([$path, $coll, $json, $v, $me['id'], erp_now()]);
        $db->exec('COMMIT');
    } catch (Throwable $ex) {
        if ($db->inTransaction()) {
            $db->exec('ROLLBACK');
        }
        throw $ex;
    }
    taj_json(['ok' => true, 'v' => $v]);
}

function taj_asset_dir(): string
{
    $dir = erp_data_dir() . '/taj-assets';
    if (!is_dir($dir)) {
        mkdir($dir, 0700, true);
    }
    return $dir;
}

// One parsed export, sent by the dashboard as JSON (gzipped by the browser when it can).
function taj_asset_upload(array $me): void
{
    if (!erp_can($me, 'receivables', 'edit')) {
        taj_fail(403, 'permission_denied', 'Your ERP access is View only');
    }
    $body = (string) file_get_contents('php://input', false, null, 0, TAJ_MAX_ASSET + 1);
    if ($body === '' || strlen($body) > TAJ_MAX_ASSET) {
        taj_fail(400, 'resource_exhausted', 'The export is empty or larger than 15 MB');
    }
    $json = ($_SERVER['HTTP_X_BODY_GZIP'] ?? '') === '1' ? @gzdecode($body, TAJ_MAX_JSON) : $body;
    if ($json === false || json_decode($json) === null) {
        taj_fail(400, 'invalid_argument', 'The export could not be read');
    }
    $id = bin2hex(random_bytes(16));
    file_put_contents(taj_asset_dir() . '/' . $id . '.json.gz', gzencode($json, 6));
    taj_json(['id' => $id, 'sizeBytes' => strlen($json)]);
}

function taj_asset_send(string $id): void
{
    $file = taj_asset_dir() . '/' . $id . '.json.gz';
    if (!is_file($file)) {
        taj_fail(404, 'not_found', 'Saved file not found');
    }
    $gz = file_get_contents($file);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: private, max-age=31536000, immutable');
    if (stripos($_SERVER['HTTP_ACCEPT_ENCODING'] ?? '', 'gzip') !== false) {
        ini_set('zlib.output_compression', '0');
        header('Content-Encoding: gzip');
        header('Vary: Accept-Encoding');
    } else {
        $gz = gzdecode($gz);
    }
    header('Content-Length: ' . strlen($gz));
    echo $gz;
    exit;
}

const TAJ_KIND_NAMES = ['bank' => 'Bank Collection', 'receipt' => 'Receipt vs Applied',
    'installments' => 'No. of Installments', 'paid' => 'Paid Percentage', 'applied' => 'Receipts by Account Head'];

function taj_doc(string $path): ?array
{
    $st = taj_db()->prepare('SELECT data FROM taj_docs WHERE path = ? AND data IS NOT NULL');
    $st->execute([$path]);
    $json = $st->fetchColumn();
    return $json === false ? null : json_decode($json, true);
}

// Saved exports for the manage page, newest first, with who uploaded them and whether the dashboard uses them now.
function taj_uploads_list(): array
{
    $current = taj_doc('state/current') ?? [];
    $names = [];
    foreach (erp_db()->query('SELECT id, name FROM users') as $u) {
        $names['u' . $u['id']] = $u['name'];
    }
    $out = [];
    foreach (taj_db()->query("SELECT path, data FROM taj_docs WHERE coll = 'uploads' AND data IS NOT NULL") as $row) {
        $d = json_decode($row['data'], true) ?: [];
        $id = substr($row['path'], strlen('uploads/'));
        $kind = (string) ($d['kind'] ?? '');
        $out[] = ['id' => $id, 'kind' => TAJ_KIND_NAMES[$kind] ?? ($kind ?: 'Unknown'), 'file' => (string) ($d['fileName'] ?? ''),
            'rows' => (int) ($d['rows'] ?? 0), 'by' => $names[$d['by'] ?? ''] ?? 'Unknown',
            'at' => (int) ($d['at'] ?? 0), 'inUse' => ($current[$kind] ?? null) === $id];
    }
    usort($out, fn($a, $b) => $b['at'] <=> $a['at']);
    return $out;
}

// Deletes saved exports: the uploads record, its stored file, and the dashboard's pointer if it was in use.
// Each dashboard drops them on its next sync. Returns how many were deleted.
function taj_uploads_delete(array $me, array $ids): int
{
    $db = taj_db();
    $done = [];
    $db->exec('BEGIN IMMEDIATE');
    try {
        $v = (int) $db->query('SELECT COALESCE(MAX(ver), 0) FROM taj_docs')->fetchColumn();
        $put = $db->prepare('UPDATE taj_docs SET data = ?, ver = ?, updated_by = ?, updated_at = ? WHERE path = ?');
        $current = taj_doc('state/current');
        foreach (array_unique($ids) as $id) {
            $id = (string) $id;
            $d = preg_match('/^[A-Za-z0-9_-]{1,64}$/', $id) ? taj_doc('uploads/' . $id) : null;
            if ($d === null) {
                continue;
            }
            $put->execute([null, ++$v, $me['id'], erp_now(), 'uploads/' . $id]);
            $kind = (string) ($d['kind'] ?? '');
            if ($current !== null && ($current[$kind] ?? null) === $id) {
                unset($current[$kind]);
                $current['updatedBy'] = taj_uid($me);
                $current['updatedAt'] = (int) (microtime(true) * 1000);
                $put->execute([json_encode($current, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES), ++$v, $me['id'], erp_now(), 'state/current']);
            }
            $done[] = $d;
        }
        if ($done) {
            // Same audit trail the dashboard keeps: one list of events per person.
            $audit = taj_doc('audit/' . taj_uid($me)) ?? [];
            $events = $audit['events'] ?? [];
            foreach ($done as $d) {
                $events[] = ['at' => (int) (microtime(true) * 1000), 'action' => 'Delete', 'user' => taj_username($me),
                    'detail' => mb_substr((TAJ_KIND_NAMES[$d['kind'] ?? ''] ?? 'Export') . ': ' . ($d['fileName'] ?? '') . ' (' . (int) ($d['rows'] ?? 0) . ' rows)', 0, 300)];
            }
            $json = json_encode(['events' => array_slice($events, -1000), 'last' => (int) (microtime(true) * 1000)], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
            $db->prepare('INSERT INTO taj_docs (path, coll, data, ver, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?)
                ON CONFLICT(path) DO UPDATE SET data = excluded.data, ver = excluded.ver, updated_by = excluded.updated_by, updated_at = excluded.updated_at')
                ->execute(['audit/' . taj_uid($me), 'audit', $json, ++$v, $me['id'], erp_now()]);
        }
        $db->exec('COMMIT');
    } catch (Throwable $ex) {
        if ($db->inTransaction()) {
            $db->exec('ROLLBACK');
        }
        throw $ex;
    }
    // Remove stored files nothing points to any more.
    $used = [];
    foreach ($db->query("SELECT data FROM taj_docs WHERE coll = 'uploads' AND data IS NOT NULL") as $row) {
        $used[(string) (json_decode($row['data'], true)['assetId'] ?? '')] = true;
    }
    foreach ($done as $d) {
        $asset = (string) ($d['assetId'] ?? '');
        if (preg_match('/^[a-f0-9]{32}$/', $asset) && !isset($used[$asset])) {
            @unlink(taj_asset_dir() . '/' . $asset . '.json.gz');
        }
    }
    return count($done);
}
