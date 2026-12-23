<?php
// HSEC Finance ERP: a self-contained accounting app (built in the "HSEC restructure" project).
// Like TAJ, it was written to save through window.claude.use("db"); taj-bridge.js connects that to
// the endpoints below, so every ERP user with HSEC access shares one set of books.
// The app file lives in ~/flowsuit-data/modules/hsec.html and its records in erp.sqlite; neither is in the repository.
//
// Server rules the browser cannot get round (the same ones the app's own Supabase setup had):
//   * View only cannot change anything; settings and its Users & roles (secusers) are admin-only.
//   * A posted voucher cannot be deleted, and its date, company and lines cannot be changed.
//   * Every insert, change and delete goes to hsec_history, which nothing in the ERP edits or deletes.

const HSEC_MAX_DOC = 2 * 1024 * 1024;       // bytes of JSON per record
const HSEC_MAX_BACKUP = 60 * 1024 * 1024;   // bytes of a backup file once unzipped
const HSEC_OWNER_ONLY = ['settings', 'secusers'];

function hsec_db(): PDO
{
    $db = erp_db();
    $db->exec('CREATE TABLE IF NOT EXISTS hsec_docs (
        coll TEXT NOT NULL, id TEXT NOT NULL, data TEXT, ver INTEGER NOT NULL,
        updated_by INTEGER, updated_at TEXT NOT NULL, PRIMARY KEY (coll, id))');
    $db->exec('CREATE INDEX IF NOT EXISTS hsec_docs_ver ON hsec_docs (ver)');
    $db->exec('CREATE TABLE IF NOT EXISTS hsec_history (
        seq INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, by_user INTEGER, op TEXT NOT NULL,
        coll TEXT NOT NULL, id TEXT NOT NULL, old_data TEXT, new_data TEXT)');
    return $db;
}

// The HSEC companies this person may see, or null for all of them (admins always see all).
function hsec_allowed(array $me): ?array
{
    $ents = array_values(array_filter(explode(',', (string) ($me['hsec_ents'] ?? ''))));
    return $me['is_admin'] || !$ents ? null : $ents;
}

// False when a record belongs to a company this person may not see. Records without a company (shared
// accounts, vendors, setup) are open to everyone with HSEC access.
function hsec_visible(?array $allowed, ?array $data): bool
{
    return $allowed === null || $data === null || !isset($data['entity']) || !is_string($data['entity'])
        || $data['entity'] === '' || in_array($data['entity'], $allowed, true);
}

// AMC-only people (hassan, 2026-11-04: "the user with the AMC maintenance should only see AMC projects ... not the
// all"): a non-admin whose menu areas include AMC (amcm) but neither Projects nor Business cycle gets only the
// maintenance-contract projects from the server and may only add or change those. When they also lack every area
// that lists customer invoices (Receivables, balances, Reports, Management), they get only the AMC invoices too.
const HSEC_AMC_TYPE = 'Maintenance contract (AMC)';
// Project types an AMC-only user may see and work on (hassan, 2026-11-04: maintenance and spare parts supply).
// and one-off lift service jobs on a PO (hassan, 2026-11-23: temporary lift installation, dismantling, repair)
const HSEC_AMC_TYPES = [HSEC_AMC_TYPE, 'Supply only', 'Service job (installation / dismantling / repair)'];
function hsec_amc_scope(array $me): int
{
    if (!empty($me['is_admin'])) {
        return 0;
    }
    $mods = array_values(array_filter(explode(',', (string) ($me['hsec_mods'] ?? ''))));
    if (!$mods || !in_array('amcm', $mods, true) || array_intersect(['proj', 'pw'], $mods)) {
        return 0;
    }
    return array_intersect(['e_ar', 'r_party', 'rpt', 'mgmt'], $mods) ? 1 : 2;
}
// Which kinds of records a person's browser is sent (hassan, 2026-11-26: a sales user saw cheques due on Home; "yes" to
// sending each person only the records their ticked areas need). Only areas listed here narrow it: anyone with an area
// not listed (finance, projects, HR, Home...) still gets everything, so no screen of theirs comes up empty.
const HSEC_AREA_COLLS = [
    // Quotations: quotes and customers (customers are projects). Not its Invoices tab: without the vouchers every
    // invoice would read "Not posted" and fully outstanding, so that tab stays empty for a sales-only person.
    'sales' => ['quotes', 'projects', 'fscustomers'],
    'dashboard' => [],                                    // Home: shows figures only from the records the other areas bring
];
// Always sent: settings (companies, letterheads), names and look-up lists, no amounts.
const HSEC_BASE_COLLS = ['settings', 'secusers', 'accounts', 'items', 'liftprods', 'factcontacts', 'fsbranches', 'fsstaff'];
function hsec_coll_scope(array $me): ?array
{
    if (!empty($me['is_admin'])) {
        return null;
    }
    $mods = array_values(array_filter(explode(',', (string) ($me['hsec_mods'] ?? ''))));
    if (!$mods) {
        return null;
    }
    $colls = HSEC_BASE_COLLS;
    foreach ($mods as $m) {
        if (!isset(HSEC_AREA_COLLS[$m])) {
            return null;
        }
        $colls = array_merge($colls, HSEC_AREA_COLLS[$m]);
    }
    return array_fill_keys($colls, true);
}

// Own records only (hassan, 2026-12-22: "user k pass sirf usi ke leave and attendance ka record show hona chahiye,
// baqi kisi ka bhi nahi"). Leave requests and monthly attendance of other employees are never sent to, or saved by, a
// person who is not HR: not an ERP admin, Attendance access "own" (att_hr ''), and no Payroll or Workforce reporting
// area ticked (payroll needs everyone's unpaid leave and absences). Returns null when they see everyone, else
// [their HSEC employee id ('' = none linked), their ERP user id].
const HSEC_OWN_COLLS = ['leave' => true, 'attendance' => true];
function hsec_own_scope(array $me): ?array
{
    static $memo = [];
    $uid = (int) ($me['id'] ?? 0);
    if (array_key_exists($uid, $memo)) {
        return $memo[$uid];
    }
    $mods = hsec_user_mods($me);
    if (!empty($me['is_admin']) || !function_exists('att_hr') || att_hr($me) !== ''
        || ($mods !== null && array_intersect(['payroll', 'h_rep'], $mods))) {
        return $memo[$uid] = null;
    }
    $emp = function_exists('lf_emp_for_user') ? lf_emp_for_user($me) : null;
    return $memo[$uid] = [(string) ($emp['id'] ?? ''), $uid];
}
// False when this record is another employee's leave or attendance that $own may not see. A leave request waiting on
// them as line manager or head of department stays visible, so they can open and approve it.
function hsec_own_visible(?array $own, string $coll, ?array $data): bool
{
    if ($own === null || !isset(HSEC_OWN_COLLS[$coll]) || $data === null) {
        return true;
    }
    if ($own[0] !== '' && (string) ($data['employee'] ?? '') === $own[0]) {
        return true;
    }
    $c = $data['chain'] ?? null;
    return $coll === 'leave' && is_array($c)
        && ((int) ($c['lineUid'] ?? 0) === $own[1] || (int) ($c['hodUid'] ?? 0) === $own[1]);
}

function hsec_amc_ids(): array
{
    static $ids = null;
    if ($ids === null) {
        $ids = [];
        foreach (hsec_db()->query("SELECT id, data FROM hsec_docs WHERE coll = 'projects' AND data IS NOT NULL") as $r) {
            $d = json_decode((string) $r['data'], true);
            if (in_array($d['type'] ?? '', HSEC_AMC_TYPES, true)) {
                $ids[$r['id']] = true;
            }
        }
    }
    return $ids;
}
// Regional offices (hassan, 2026-11-13: "JSPL has regional offices in Islamabad, Karachi, Lahore, Faisalabad,
// Multan"; chose "Region tag + access"): a company's offices are listed in settings.regions {company: [names]} and
// vouchers, invoices, bills, projects and the like carry a region. A non-admin limited to some offices of a company
// (users.hsec_regions "JSPL|Karachi,JSPL|Lahore"; empty = every office) gets only those offices' records of that
// company, untagged ones included out, and may only add or change records of those offices. Other companies'
// records follow the company access as before.
const HSEC_REGION_COLLS = ['journals', 'payables', 'receivables', 'crnotes', 'requisitions', 'pos', 'projects', 'lcs', 'advances',
    'vadvances', 'custadv', 'invdocs', 'quotes', 'paydemands', 'adminExp', 'bgs', 'recexp', 'recmon'];
function hsec_region_scope(?array $me): ?array
{
    if (!$me || !empty($me['is_admin'])) {
        return null;
    }
    $out = [];
    foreach (array_filter(explode(',', (string) ($me['hsec_regions'] ?? ''))) as $x) {
        $p = explode('|', $x, 2);
        if (count($p) === 2 && $p[0] !== '' && $p[1] !== '') {
            $out[$p[0]][] = $p[1];
        }
    }
    return $out ?: null;
}
function hsec_region_hidden(?array $scope, string $coll, ?array $data): bool
{
    if (!$scope || !is_array($data) || !in_array($coll, HSEC_REGION_COLLS, true)) {
        return false;
    }
    $ent = is_string($data['entity'] ?? null) ? $data['entity'] : '';
    return $ent !== '' && isset($scope[$ent]) && !in_array((string) ($data['region'] ?? ''), $scope[$ent], true);
}
// The signed-in person's office limits (every caller of hsec_amc_hidden works for the signed-in person).
function hsec_my_regions(): ?array
{
    static $scope = false;
    if ($scope === false) {
        $scope = function_exists('erp_user') ? hsec_region_scope(erp_user()) : null;
    }
    return $scope;
}
// True when this AMC-only person (or a person limited to some offices) must not get (or change) this record.
function hsec_amc_hidden(int $scope, string $coll, ?array $data): bool
{
    if (hsec_region_hidden(hsec_my_regions(), $coll, $data)) {
        return true;
    }
    if (!$scope || $data === null) {
        return false;
    }
    if ($coll === 'projects') {
        return !in_array($data['type'] ?? '', HSEC_AMC_TYPES, true);
    }
    if ($coll === 'receivables' && $scope === 2) {
        return empty($data['amcKey']) && !isset(hsec_amc_ids()[(string) ($data['projectId'] ?? '')]);
    }
    return false;
}

function hsec_file(): string
{
    return erp_data_dir() . '/modules/hsec.html';
}

// The emblem inside the opening screen's page itself, so the centre circle is never empty while /erp/hsec-logo loads.
function hsec_logo_uri(): string
{
    $png = erp_data_dir() . '/hsec-logo.png';
    return is_file($png) && filesize($png) < 300000 ? 'data:image/png;base64,' . base64_encode((string) file_get_contents($png)) : '/erp/hsec-logo';
}

// The HSEC emblem for the sign-in screens, taken from the uploaded app file (it is not in the repository).
function hsec_logo(): void
{
    $html = hsec_file();
    $png = erp_data_dir() . '/hsec-logo.png';
    if (is_file($html) && (!is_file($png) || filemtime($png) < filemtime($html))) {
        $src = (string) file_get_contents($html);
        if (preg_match('/HSEC_ICON\s*=\s*"data:image\/png;base64,([A-Za-z0-9+\/=]+)"/', $src, $m)) {
            file_put_contents($png, base64_decode($m[1]));
        }
    }
    if (!is_file($png)) {
        header('Location: /assets/logo/hsec-mark.svg', true, 302);
        exit;
    }
    header('Content-Type: image/png');
    header('Cache-Control: public, max-age=3600');
    header('Content-Length: ' . filesize($png));
    readfile($png);
    exit;
}

// Script placed before </head>: connects shared storage, restyles the loading screen and adds the account menu
// to the app's top bar.
function hsec_inject(array $me): string
{
    $flags = JSON_HEX_TAG | JSON_HEX_AMP | JSON_HEX_APOS | JSON_HEX_QUOT | JSON_UNESCAPED_SLASHES;
    $cfg = ['api' => '/erp/m/hsec/api', 'csrf' => $_SESSION['csrf'], 'uid' => taj_uid($me), 'name' => $me['name'],
        'edit' => erp_can($me, 'hsec', 'edit'), 'owner' => erp_can($me, 'hsec', 'admin'), 'erpAdmin' => (bool) $me['is_admin'], 'assets' => false,
        'erpId' => (int) $me['id'], 'attHr' => function_exists('att_hr') ? att_hr($me) : '',
        'empLogin' => function_exists('lf_login_map') ? lf_login_map() : (object) []];
    $allowed = hsec_allowed($me);
    $full = erp_intro_due();
    return '<script>window.FS_BRIDGE=' . json_encode($cfg, $flags) . ";\n"
        // The app remembers the last company picked; if that is not one of theirs, start on their companies.
        . ($allowed === null ? '' : 'try{var fsE=' . json_encode($allowed, $flags) . ',fsC=localStorage.getItem("hsec-erp-ent");'
            . 'if(fsC!=="All"&&fsE.indexOf(fsC)<0)localStorage.setItem("hsec-erp-ent",fsE.length>1?"All":fsE[0]);}catch(e){}' . "\n")
        . file_get_contents(__DIR__ . '/taj-bridge.js') . '</script>'
        . erp_intro(['name' => 'HSEC', 'sub' => 'Finance & Accounting ERP', 'logo' => hsec_logo_uri(), 'zoom' => '.app',
            // hassan, 2026-10-31: his film of a lift being built plays full screen (10 s), both emblems on a card below.
            // only right after signing in; a refresh or new tab shows just the loading card until the books are ready
            'video' => $full ? ['/assets/video/hsec-intro.webm?v=1', '/assets/video/hsec-intro.mp4?v=1'] : null, 'min' => $full ? 10000 : 300,
            'partner' => ['img' => 'data:image/png;base64,' . base64_encode((string) file_get_contents(__DIR__ . '/hsec-partner.png')), 'line' => 'SHANGHAI MITSUBISHI ELEVATOR'],
            'steps' => ['Securing connection', 'Verifying your access', 'Loading your books', 'Preparing your dashboard']])
        . '<style>' . file_get_contents(__DIR__ . '/hsec-present.css') . '</style><script>' . file_get_contents(__DIR__ . '/hsec-present.js') . '</script>'
        // Any screen size: on phones the top bar scrolls sideways and wide tables scroll inside their box; on big
        // monitors everything is drawn larger (not while presenting, which sizes itself).
        . '<style>@media (max-width:700px){.topbar{overflow-x:auto!important;scrollbar-width:none}.topbar::-webkit-scrollbar{display:none}.hd-tbl{display:block;overflow-x:auto}}'
        . '@media (min-width:2200px){html:not(:has(body.fs-present)){zoom:1.2}}@media (min-width:3200px){html:not(:has(body.fs-present)){zoom:1.5}}</style>'
        . hsec_access_inject($me)
        . chat_inject($me, 'hsec')
        . '<style>.fs-acct{display:inline-flex;align-items:center;margin-left:10px}.fs-acct>button{display:inline-flex;align-items:center;gap:8px;height:32px;padding:0 12px 0 4px;border:1px solid var(--line,#E3E6EB);border-radius:999px;background:var(--panel,#fff);color:var(--ink,#1F2328);font:600 13px Poppins,system-ui,sans-serif;cursor:pointer}'
        . '.fs-acct>button i{display:grid;place-items:center;width:24px;height:24px;border-radius:50%;background:#1F6FB8;color:#fff;font-style:normal;font-size:12px}'
        . '.fs-menu{position:fixed;z-index:10000;min-width:220px;padding:6px;border-radius:12px;background:#fff;box-shadow:0 18px 40px rgba(15,23,42,.25);border:1px solid #e2e8f0;font:500 14px system-ui,sans-serif}'
        . '.fs-menu[hidden]{display:none}.fs-menu p{margin:0;padding:8px 10px 10px;color:#64748b;font-size:12px;border-bottom:1px solid #eef2f7}.fs-menu p b{display:block;color:#0f172a;font-size:14px}'
        . '.fs-menu a,.fs-menu button{display:block;width:100%;text-align:left;padding:9px 10px;border:0;border-radius:8px;background:none;color:#0f172a;font:inherit;text-decoration:none;cursor:pointer}.fs-menu a:hover,.fs-menu button:hover{background:#f1f5f9}.fs-menu button{color:#b91c1c}</style>'
        . '<script>addEventListener("DOMContentLoaded",function(){var C=FS_BRIDGE,esc=function(s){return String(s).replace(/[&<>"]/g,function(c){return"&#"+c.charCodeAt(0)+";"})};'
        . 'var m=document.createElement("div");m.className="fs-menu";m.hidden=true;m.setAttribute("role","menu");'
        . 'm.innerHTML="<p><b>"+esc(C.name)+"</b>Signed in to FlowSuit ERP</p><a href=\"/erp/account\">Change password</a><a href=\"/erp\">FlowSuit ERP home</a><a href=\"/erp/switch\" target=\"_blank\" rel=\"noopener\">Use another account (new tab)</a>"+(C.erpAdmin?"<a href=\"/erp/users\">Users and access</a>":"")+(C.owner?"<a href=\"/erp/m/hsec/users\">Users of HSEC</a><a href=\"/erp/m/hsec?manage=1\">Replace file or import a backup</a>":"")'
        . '+"<button type=\"button\" data-fs-out>Sign out</button>";document.body.appendChild(m);'
        // The app cancels every form submit on its page, so Sign out sends its own form directly.
        . 'm.querySelector("[data-fs-out]").addEventListener("click",function(){var f=document.createElement("form");f.method="post";f.action="/erp/logout";'
        . 'var i=document.createElement("input");i.type="hidden";i.name="csrf";i.value=C.csrf;f.appendChild(i);document.body.appendChild(f);HTMLFormElement.prototype.submit.call(f);});'
        // The app redraws its top bar, so the account button is put back whenever it goes missing.
        . 'function put(){var top=document.querySelector("#topbar");if(!top||top.querySelector(".fs-acct"))return;var s=document.createElement("span");s.className="fs-acct";'
        . 's.innerHTML="<button type=\"button\" aria-haspopup=\"true\" title=\"Account and sign out\"><i>"+esc(C.name.charAt(0).toUpperCase())+"</i>"+esc(C.name.split(" ")[0])+"</button>";top.appendChild(s);}'
        . 'put();new MutationObserver(put).observe(document.body,{childList:true,subtree:true});'
        . 'document.addEventListener("click",function(e){var b=e.target.closest&&e.target.closest(".fs-acct>button");if(b){e.preventDefault();if(!m.hidden){m.hidden=true;return;}var r=b.getBoundingClientRect();m.hidden=false;'
        . 'm.style.top=(r.bottom+8)+"px";m.style.left=Math.max(8,Math.min(r.right-m.offsetWidth,innerWidth-m.offsetWidth-8))+"px";return;}if(!m.contains(e.target))m.hidden=true;});'
        . 'document.addEventListener("keydown",function(e){if(e.key==="Escape")m.hidden=true;});});</script>';
}

// The app was written for claude.ai sharing; inside the ERP, access comes from Users and access.
function hsec_wording(string $html): string
{
    return strtr($html, [
        'Anyone you share the page with as an editor sees and changes the same data.' => 'Everyone with HSEC access in FlowSuit ERP sees and changes the same data.',
        // One word for a company everywhere (hassan, 2026-10-27); forms and list columns are renamed by hsec-ux.js.
        '<th>Entity</th>' => '<th>Company</th>',
        // Users and access calls the person who prepares a voucher the Maker.
        '"Prepared by (Accounts officer)"' => '"Prepared by (Maker)"',
        // The HR menu group (hassan, 2026-12-23: "change the name as Human Resource").
        '"My workforce"' => '"Human Resources"',
    ]);
}

function hsec_api(string $rest): void
{
    $me = erp_user();
    if (!$me) {
        taj_fail(401, 'unauthenticated', 'Your ERP session has ended. Reload the page and sign in again');
    }
    if (!erp_can($me, 'hsec')) {
        taj_fail(403, 'permission_denied', 'You do not have access to HSEC ERP');
    }
    $method = $_SERVER['REQUEST_METHOD'];
    if ($rest === '/sync' && $method === 'GET') {
        hsec_sync(max(0, (int) ($_GET['v'] ?? 0)));
    } elseif ($rest === '/doc' && $method === 'POST') {
        hsec_write($me);
    } elseif ($rest === '/hist' && $method === 'GET') {
        hsec_hist($me);
    } elseif ($rest === '/atl') {
        atl_api($me, $method);
    } elseif ($rest === '/di') {
        di_api($me, $method);
    } elseif ($rest === '/amcmail' && $method === 'POST') {
        hsec_amc_mail($me);
    } elseif (str_starts_with($rest, '/att')) {
        hsec_att_api($me, substr($rest, 4), $method);
    }
    taj_fail(404, 'not_found', 'Unknown request');
}

// Every record changed after version $since (deleted ones come back with data null).
function hsec_sync(int $since): void
{
    $db = hsec_db();
    $v = (int) $db->query('SELECT COALESCE(MAX(ver), 0) FROM hsec_docs')->fetchColumn();
    $st = $since
        ? $db->prepare('SELECT coll, id, data FROM hsec_docs WHERE ver > ? ORDER BY ver')
        : $db->prepare('SELECT coll, id, data FROM hsec_docs WHERE ver > ? AND data IS NOT NULL');
    $st->execute([$since]);
    $allowed = hsec_allowed(erp_user());
    $amc = hsec_amc_scope(erp_user());
    $scope = hsec_coll_scope(erp_user());
    $own = hsec_own_scope(erp_user());
    $docs = [];
    foreach ($st->fetchAll() as $row) {
        if ($scope !== null && !isset($scope[$row['coll']])) {
            continue;   // not needed by any area of theirs: never sent
        }
        $data = $row['data'] === null ? null : json_decode($row['data'], true);
        if (!hsec_visible($allowed, $data) || hsec_amc_hidden($amc, $row['coll'], $data) || !hsec_own_visible($own, $row['coll'], $data)) {
            // Another company's record: never sent. If it moved out of reach, the browser drops its copy.
            if ($since) {
                $docs[] = ['path' => $row['coll'] . '/' . $row['id'], 'data' => null];
            }
            continue;
        }
        if ($row['coll'] === 'settings' && $row['id'] === 'main' && is_array($data)) {
            $data = hsec_settings_override($data);
        }
        $myReg = hsec_my_regions();
        if ($myReg && $row['coll'] === 'settings' && $row['id'] === 'main' && is_array($data['regions'] ?? null)) {
            // their own offices only, for the region pickers
            foreach ($myReg as $ent => $names) {
                if (isset($data['regions'][$ent]) && is_array($data['regions'][$ent])) {
                    $data['regions'][$ent] = array_values(array_intersect($data['regions'][$ent], $names));
                }
            }
        }
        if ($allowed !== null && $row['coll'] === 'settings' && $row['id'] === 'main' && is_array($data['entities'] ?? null)) {
            // The company picker only offers their companies; "All" is then the total of those.
            $data['entities'] = array_values(array_intersect($data['entities'], $allowed));
        }
        $docs[] = ['path' => $row['coll'] . '/' . $row['id'], 'data' => $row['data'] === null ? null : json_decode(json_encode($data))];
    }
    $out = ['v' => $v, 'docs' => $docs];
    if (!$since) {
        $names = [];
        $members = [];
        foreach ($db->query('SELECT id, name, email, is_admin, active FROM users ORDER BY name') as $u) {
            $names['u' . $u['id']] = $u['name'];
            $u['access'] = erp_access_for((int) $u['id']);
            if ($u['active'] && erp_can($u, 'hsec')) {
                $members[] = ['id' => 'u' . $u['id'], 'name' => $u['name'], 'email' => $u['email']];
            }
        }
        $out['names'] = $names;
        $out['members'] = $members;
    }
    taj_json($out);
}

// /hist?k=coll/id,coll/id: who created each record and who changed its status, and when, from hsec_history (the
// purchase order's Workflow history, hassan 2026-11-03). Only the status moves are sent, never the record's figures.
function hsec_hist(array $me): void
{
    $keys = array_slice(array_values(array_unique(array_filter(explode(',', (string) ($_GET['k'] ?? ''))))), 0, 80);
    $db = hsec_db();
    $allowed = hsec_allowed($me);
    $names = [];
    foreach ($db->query('SELECT id, name FROM users') as $u) {
        $names[(int) $u['id']] = $u['name'];
    }
    $doc = $db->prepare('SELECT data FROM hsec_docs WHERE coll = ? AND id = ?');
    $st = $db->prepare('SELECT at, by_user, op, old_data, new_data FROM hsec_history WHERE coll = ? AND id = ? ORDER BY seq');
    $out = [];
    foreach ($keys as $k) {
        $p = explode('/', $k, 2);
        if (count($p) !== 2 || !preg_match('/^[A-Za-z]{1,40}$/', $p[0]) || $p[1] === '') {
            continue;
        }
        $doc->execute($p);
        $cur = $doc->fetchColumn();
        if ($cur !== false && $cur !== null && (!hsec_visible($allowed, json_decode((string) $cur, true)) || hsec_amc_hidden(hsec_amc_scope($me), $p[0], json_decode((string) $cur, true))
            || !hsec_own_visible(hsec_own_scope($me), $p[0], json_decode((string) $cur, true)))) {
            continue;
        }
        $st->execute($p);
        $ev = [];
        foreach ($st->fetchAll() as $row) {
            $o = $row['old_data'] === null ? null : json_decode((string) $row['old_data'], true);
            $n = $row['new_data'] === null ? null : json_decode((string) $row['new_data'], true);
            $s0 = is_array($o) ? (string) ($o['status'] ?? '') : '';
            $s1 = is_array($n) ? (string) ($n['status'] ?? '') : '';
            if ($row['op'] === 'UPDATE' && $s0 === $s1) {
                continue;
            }
            $ev[] = ['at' => date('c', strtotime((string) $row['at'])), 'by' => $names[(int) $row['by_user']] ?? '', 'op' => $row['op'],
                'from' => $s0, 'to' => $s1];
        }
        $out[$k] = $ev;
    }
    taj_json(['hist' => $out]);
}

// Why a change is refused, or null when it is allowed. $old and $new are decoded records (null = none).
function hsec_refusal(array $me, string $coll, ?array $old, ?array $new): ?string
{
    if (in_array($coll, HSEC_OWNER_ONLY, true) && !erp_can($me, 'hsec', 'admin')) {
        return 'Only an ERP admin can change the HSEC setup and its users and roles';
    }
    if (!erp_can($me, 'hsec', 'edit')) {
        return 'Your ERP access to HSEC ERP is view only';
    }
    $allowed = hsec_allowed($me);
    if (!hsec_visible($allowed, $old) || !hsec_visible($allowed, $new)) {
        return 'Your access is limited to ' . implode(', ', $allowed ?? []) . '. This record belongs to another company.';
    }
    $own = hsec_own_scope($me);
    if (!hsec_own_visible($own, $coll, $old) || !hsec_own_visible($own, $coll, $new)) {
        return 'You can only see and change your own ' . ($coll === 'leave' ? 'leave requests' : 'attendance') . '.';
    }
    $reg = hsec_region_scope($me);
    if (hsec_region_hidden($reg, $coll, $old) || hsec_region_hidden($reg, $coll, $new)) {
        $ent = (string) (($new ?? $old)['entity'] ?? '');
        return 'Your access is limited to the ' . implode(', ', $reg[$ent] ?? []) . ' office' . (count($reg[$ent] ?? []) === 1 ? '' : 's') . ' of ' . $ent . '. Choose your region on the record.';
    }
    $amc = hsec_amc_scope($me);
    if (hsec_amc_hidden($amc, $coll, $old) || hsec_amc_hidden($amc, $coll, $new)) {
        return $coll === 'projects' ? 'You can only add or change maintenance contracts (AMC), spare parts supply and service jobs. Set the type to "' . implode('" or "', HSEC_AMC_TYPES) . '".'
            : 'You can only work on invoices of AMC and spare parts supply projects.';
    }
    // A completed bank reconciliation is locked (hassan, 2026-11-21, QuickBooks-style): only an ERP admin can change or
    // undo it, so the entries cleared on it cannot be unticked and its statement balance cannot move.
    if ($coll === 'bankrecs' && $old !== null && ($old['status'] ?? '') === 'Reconciled' && !erp_can($me, 'hsec', 'admin')) {
        return 'This bank reconciliation is completed and locked. Only an ERP admin can undo it.';
    }
    if ($coll === 'journals' && $old !== null && ($old['status'] ?? '') === 'Posted') {
        // An unpaid payment demand is deleted with its demand JV by an ERP admin (hassan, 2026-11-23: "only when the JV is
        // made [delete]; if the BPV is made then it will get reversed"). The JV never touched a bank; the history table
        // still keeps it. A paid demand's vouchers are reversed, never deleted.
        $src = is_array($old['source'] ?? null) ? $old['source'] : [];
        if ($new === null && erp_can($me, 'hsec', 'admin') && ($src['c'] ?? '') === 'paydemands' && ($src['ev'] ?? '') === 'accrue') {
            return null;
        }
        // Monthly expenses removed with all its vouchers by an ERP admin (hassan, 2026-11-30: "delete the module including
        // all the vouchers as well"). Lease (Ijarah) months share the collection and are never deleted this way.
        if ($new === null && erp_can($me, 'hsec', 'admin') && ($src['c'] ?? '') === 'recmon' && strpos((string) ($src['id'] ?? ''), 'rm-lease-') !== 0) {
            return null;
        }
        if ($new === null) {
            return 'A posted voucher cannot be deleted. Post a reversing voucher instead.';
        }
        foreach (['lines', 'date', 'entity'] as $k) {
            if (($new[$k] ?? null) != ($old[$k] ?? null)) {
                return 'A posted voucher cannot be changed. Post a reversing voucher instead.';
            }
        }
    }
    return null;
}

// Payment demands are paid only after the GM approves them (hassan, 2026-11-16: "once the demand is created the GM has
// the option which demands should be paid and approved ... once it's approved by the GM, date and comments should be
// shown to the maker"). The decision is demand.gm = {status: Approved | Not approved, note, name, uid, at}. Only a
// person with the Group GM Finance approval role, or an ERP admin, can set or change it; the name and time come from
// the sign-in. Anyone else saving the demand keeps the decision the server already has.
function hsec_is_gm(array $me): bool
{
    return erp_can($me, 'hsec', 'admin') || (string) ($me['hsec_jv'] ?? '') === 'gmf';
}

function hsec_pd_gm(array $me, ?array $old, array &$new): void
{
    $was = is_array($old['gm'] ?? null) ? $old['gm'] : null;
    $keep = function () use (&$new, $was) {
        if ($was === null) {
            unset($new['gm']);
        } else {
            $new['gm'] = $was;
        }
    };
    $want = $new['gm'] ?? null;
    $st = is_array($want) ? (string) ($want['status'] ?? '') : '';
    if (!hsec_is_gm($me) || !in_array($st, ['Approved', 'Not approved'], true)) {
        $keep();
        return;
    }
    $note = mb_substr(trim((string) ($want['note'] ?? '')), 0, 500);
    if ($was !== null && ($was['status'] ?? '') === $st && (string) ($was['note'] ?? '') === $note) {
        $keep();
        return;
    }
    $new['gm'] = ['status' => $st, 'note' => $note, 'name' => $me['name'], 'uid' => 'u' . $me['id'], 'at' => gmdate('Y-m-d\TH:i:s.000\Z')];
}

// One cheque is paid once (hassan, 2026-11-17, cheques issued register): a new voucher that pays out of a bank with a
// cheque number already on another live voucher of the same company and bank is refused. Only real cheque numbers
// (5 digits or more) are checked, and reversals and rejected or reversed vouchers do not count. One cheque paying
// several demands in separate vouchers is allowed unless the amounts are the same or the register is involved.
function hsec_dup_cheque(PDO $db, string $id, array $new): ?string
{
    $no = preg_replace('/\s+/', '', (string) ($new['chequeNo'] ?? ''));
    if (!preg_match('/^\d{5,}$/', $no) || !empty($new['reversalOf'])) {
        return null;
    }
    $banks = [];
    $mine = 0.0;
    foreach (($new['lines'] ?? []) as $l) {
        if ((float) ($l['credit'] ?? 0) > 0 && !empty($l['account'])) {
            $banks[(string) $l['account']] = true;
            $mine += (float) $l['credit'];
        }
    }
    if (!$banks) {
        return null;
    }
    $st = $db->prepare("SELECT id, data FROM hsec_docs WHERE coll = 'journals' AND id <> ? AND data IS NOT NULL AND data LIKE ?");
    $st->execute([$id, '%' . $no . '%']);
    foreach ($st as $row) {
        $j = json_decode((string) $row['data'], true);
        if (!is_array($j) || preg_replace('/\s+/', '', (string) ($j['chequeNo'] ?? '')) !== $no || ($j['entity'] ?? '') !== ($new['entity'] ?? '')
            || ($j['status'] ?? '') === 'Rejected' || !empty($j['reversalOf']) || !empty($j['reversedBy'])) {
            continue;
        }
        $out = 0.0;
        foreach (($j['lines'] ?? []) as $l) {
            if (isset($banks[(string) ($l['account'] ?? '')])) {
                $out += (float) ($l['credit'] ?? 0);
            }
        }
        // one cheque may pay several demands in separate vouchers; the same cheque from the register twice, or the
        // same amount again, is a duplicate
        $reg = ($j['source']['c'] ?? '') === 'chqissued' || ($new['source']['c'] ?? '') === 'chqissued';
        if ($out > 0 && ($reg || abs($out - $mine) < 0.5)) {
            return 'Cheque ' . $no . ' is already paid out of this bank in voucher ' . ($j['ref'] ?? '') . '. A cheque can be paid only once; if that voucher is wrong, reject or reverse it first.';
        }
    }
    return null;
}

// A bank payment voucher for a demand is made only once the GM has approved that demand.
function hsec_pd_paycheck(PDO $db, string $id): ?string
{
    $raw = $id === '' ? null : hsec_old($db, 'paydemands', $id);
    $d = $raw === null ? null : json_decode($raw, true);
    if (!is_array($d)) {
        return null;
    }
    $st = (string) ($d['gm']['status'] ?? '');
    if ($st === 'Approved') {
        return null;
    }
    $no = (string) ($d['demandNo'] ?? 'This demand');
    return $st === 'Not approved' ? $no . ' was not approved by the GM, so it cannot be paid.'
        : $no . ' is waiting for the GM\'s approval. It can be paid once the GM approves it.';
}

// Writes one record and its history row; the caller holds the transaction.
function hsec_put(PDO $db, array $me, string $coll, string $id, ?string $json, ?string $oldJson, int $v): void
{
    $db->prepare('INSERT INTO hsec_docs (coll, id, data, ver, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(coll, id) DO UPDATE SET data = excluded.data, ver = excluded.ver,
        updated_by = excluded.updated_by, updated_at = excluded.updated_at')
        ->execute([$coll, $id, $json, $v, $me['id'], erp_now()]);
    $op = $json === null ? 'DELETE' : ($oldJson === null ? 'INSERT' : 'UPDATE');
    $db->prepare('INSERT INTO hsec_history (at, by_user, op, coll, id, old_data, new_data) VALUES (?, ?, ?, ?, ?, ?, ?)')
        ->execute([erp_now(), $me['id'], $op, $coll, $id, $oldJson, $json]);
}

function hsec_old(PDO $db, string $coll, string $id): ?string
{
    $st = $db->prepare('SELECT data FROM hsec_docs WHERE coll = ? AND id = ? AND data IS NOT NULL');
    $st->execute([$coll, $id]);
    $old = $st->fetchColumn();
    return $old === false ? null : $old;
}

// A voucher sent for approval or posted must balance, and every amount needs an account (hassan, 2026-11-17: an
// opening BRV could be saved with the debit line only). Drafts may stay unbalanced while being typed. Checked only when
// the status moves on or the lines change, so an old voucher can still be reversed or marked.
function hsec_jv_balance(?array $old, array $new): ?string
{
    $st = (string) ($new['status'] ?? '');
    if (!in_array($st, ['Pending approval', 'Approved', 'Posted'], true)) {
        return null;
    }
    if ($old !== null && (string) ($old['status'] ?? '') === $st && ($old['lines'] ?? null) == ($new['lines'] ?? null)) {
        return null;
    }
    $dr = 0.0;
    $cr = 0.0;
    $n = 0;
    foreach (($new['lines'] ?? []) as $l) {
        $d = (float) ($l['debit'] ?? 0);
        $c = (float) ($l['credit'] ?? 0);
        if (($d != 0 || $c != 0) && empty($l['account'])) {
            return 'A line has an amount but no account. Choose the account (and sub account) on every line, or remove the line.';
        }
        if ($d != 0 || $c != 0) {
            $n++;
        }
        $dr += $d;
        $cr += $c;
    }
    if ($n < 2 || $dr <= 0) {
        return 'A voucher needs at least one debit line and one credit line. Add the other side of the entry before sending it.';
    }
    if (abs($dr - $cr) >= 0.5) {
        return 'Debits (' . number_format($dr, 2) . ') and credits (' . number_format($cr, 2) . ') do not match; the difference is '
            . number_format(abs($dr - $cr), 2) . '. Make the difference zero before sending or posting. You can still save it as a draft.';
    }
    return null;
}

function hsec_write(array $me): void
{
    $in = json_decode((string) file_get_contents('php://input'));
    $op = $in->op ?? '';
    $path = (string) ($in->path ?? '');
    if (!in_array($op, ['set', 'update', 'delete'], true) || !preg_match('#^([A-Za-z]{1,40})/([A-Za-z0-9_.:-]{1,100})$#', $path, $m)) {
        taj_fail(400, 'invalid_argument', 'Bad request');
    }
    [, $coll, $id] = $m;
    $data = $in->data ?? null;
    if ($op !== 'delete' && !($data instanceof stdClass)) {
        taj_fail(400, 'invalid_argument', 'Expected an object');
    }

    $db = hsec_db();
    $db->exec('BEGIN IMMEDIATE');
    try {
        $oldJson = hsec_old($db, $coll, $id);
        $old = $oldJson === null ? null : json_decode($oldJson, true);
        if ($op === 'update') {
            if ($old === null) {
                $db->exec('ROLLBACK');
                taj_fail(400, 'invalid_argument', 'No record to update');
            }
            $data = (object) array_merge($old, json_decode(json_encode($data), true));
        }
        $json = $op === 'delete' ? null : json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
        if ($json !== null && strlen($json) > HSEC_MAX_DOC) {
            $db->exec('ROLLBACK');
            taj_fail(400, 'resource_exhausted', 'This record is too large to save');
        }
        $new = $json === null ? null : json_decode($json, true);
        $renumbered = false;
        $why = hsec_refusal($me, $coll, $old, $new);
        if ($why === null && $coll !== 'audit') {   // the app writes an audit row with every save
            $sc = hsec_coll_scope($me);
            if ($sc !== null && !isset($sc[$coll])) {
                $why = 'Your areas in Users and access do not include these records.';   // they are not sent to this person either
            }
        }
        if ($why === null && $coll === 'paydemands' && $new !== null) {
            // The GM's decision on a payment demand: only the GM (or an admin) sets it, under their own name and time.
            $before = $new;
            hsec_pd_gm($me, $old, $new);
            if ($new !== $before) {
                $json = json_encode($new, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
            }
        }
        if ($why === null && $coll === 'journals' && $old === null && $new !== null) {
            $why = hsec_dup_cheque($db, $id, $new);
        }
        if ($why === null && $coll === 'journals' && $old === null && $new !== null
            && ($new['source']['c'] ?? '') === 'paydemands' && ($new['source']['ev'] ?? '') === 'pay') {
            $why = hsec_pd_paycheck($db, (string) ($new['source']['id'] ?? ''));
        }
        if ($why === null && $coll === 'journals' && $new !== null) {
            $why = hsec_jv_balance($old, $new);
        }
        if ($why === null && $coll === 'journals') {
            // Approval rules; the check also writes the signed-in name, id and time onto the voucher.
            $before = $new;
            $why = hsec_jv_check($me, $old, $new);
            if ($new !== $before) {
                $json = json_encode($new, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
            }
        }
        if ($why === null && $coll === 'journals' && $new !== null && ($old['ref'] ?? null) !== ($new['ref'] ?? null) && hsec_unique_ref($db, $id, $new)) {
            $json = json_encode($new, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
            $renumbered = true;
        }
        if ($why === null && $coll === 'receivables' && function_exists('di_hsec_write')) {
            // FBR Digital Invoicing (hsec-di.php): the FBR invoice number is the server's; a sent invoice is locked
            $before = $new;
            $why = di_hsec_write($old, $new);
            if ($new !== $before) {
                $json = $new === null ? null : json_encode($new, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
                $chained = true;
            }
        }
        if ($why === null && $coll === 'leave' && function_exists('lf_hsec_write')) {
            // the leave approval chain (leave-flow.php): starts it, keeps it in step, guards its Status
            $before = $new;
            $why = lf_hsec_write($me, $id, $old, $new);
            if ($new !== $before) {
                $json = json_encode($new, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
                $chained = true;
            }
        }
        if ($why !== null) {
            $db->exec('ROLLBACK');
            taj_fail(403, 'permission_denied', $why);
        }
        if ($op === 'delete' && $old === null) {
            $db->exec('ROLLBACK');
            taj_json(['ok' => true]);
        }
        $v = (int) $db->query('SELECT COALESCE(MAX(ver), 0) + 1 FROM hsec_docs')->fetchColumn();
        hsec_put($db, $me, $coll, $id, $json, $oldJson, $v);
        $db->exec('COMMIT');
    } catch (Throwable $ex) {
        if ($db->inTransaction()) {
            $db->exec('ROLLBACK');
        }
        throw $ex;
    }
    // A renumbered voucher goes back to the browser that saved it, so the maker sees the number it really has.
    taj_json($renumbered || !empty($chained) ? ['ok' => true, 'v' => $v, 'data' => $new] : ['ok' => true, 'v' => $v]);
}

// Two makers saving at the same moment can both be given the same voucher number, because each browser numbers from
// the records it has. The server holds the write lock here, so a number already used by another voucher is replaced
// by the next free one in the same series (BPV-HSEC-0029 -> BPV-HSEC-0030) and the browser picks it up on its next sync.
// Only a new or changed number is checked, so older vouchers keep theirs.
function hsec_unique_ref(PDO $db, string $id, array &$new): bool
{
    $ref = trim((string) ($new['ref'] ?? ''));
    if ($ref === '' || !preg_match('/^(.*?)(\d+)$/', $ref, $m)) {
        return false;
    }
    $taken = function (string $r) use ($db, $id): bool {
        $st = $db->prepare("SELECT 1 FROM hsec_docs WHERE coll = 'journals' AND id <> ? AND data IS NOT NULL AND json_extract(data, '$.ref') = ? LIMIT 1");
        $st->execute([$id, $r]);
        return (bool) $st->fetchColumn();
    };
    if (!$taken($ref)) {
        return false;
    }
    [, $prefix, $digits] = $m;
    $st = $db->prepare("SELECT json_extract(data, '$.ref') FROM hsec_docs WHERE coll = 'journals' AND data IS NOT NULL AND json_extract(data, '$.ref') LIKE ?");
    $st->execute([$prefix . '%']); // codes are letters, digits and dashes; the pattern below checks each match
    $max = (int) $digits;
    foreach ($st->fetchAll(PDO::FETCH_COLUMN) as $r) {
        if (preg_match('/^' . preg_quote($prefix, '/') . '(\d+)$/', (string) $r, $x)) {
            $max = max($max, (int) $x[1]);
        }
    }
    do {
        $max++;
        $next = $prefix . str_pad((string) $max, strlen($digits), '0', STR_PAD_LEFT);
    } while ($taken($next));
    $new['ref'] = $next;
    return true;
}

function hsec_counts(): array
{
    $out = ['records' => 0, 'journals' => 0];
    foreach (hsec_db()->query('SELECT coll, COUNT(*) AS n FROM hsec_docs WHERE data IS NOT NULL GROUP BY coll') as $r) {
        $out['records'] += (int) $r['n'];
        if ($r['coll'] === 'journals') {
            $out['journals'] = (int) $r['n'];
        }
    }
    return $out;
}

// Loads a backup downloaded from the app (Setup › Security & audit › Backup & restore) in one go.
// Records come back with their original ids; a posted voucher that already differs here is left alone.
function hsec_import(array $me, string $path, string $name): array
{
    $ext = strtolower(pathinfo($name, PATHINFO_EXTENSION));
    if ($ext === 'zip') {
        if (!class_exists('ZipArchive')) {
            throw new RuntimeException('This server cannot open .zip files. Upload the .json file itself.');
        }
        $zip = new ZipArchive();
        if ($zip->open($path) !== true) {
            throw new RuntimeException('This is not a valid .zip file.');
        }
        $raw = null;
        for ($i = 0; $i < $zip->numFiles; $i++) {
            $st = $zip->statIndex($i);
            if (preg_match('/\.json$/i', $st['name']) && $st['size'] < HSEC_MAX_BACKUP) {
                $raw = $zip->getFromIndex($i);
                break;
            }
        }
        $zip->close();
        if (!is_string($raw)) {
            throw new RuntimeException('No backup .json file found inside the .zip.');
        }
    } elseif ($ext === 'json') {
        $raw = file_get_contents($path);
    } else {
        throw new RuntimeException('Upload the backup as .json (or a .zip holding it).');
    }
    $j = json_decode((string) $raw, true);
    if (!is_array($j) || ($j['app'] ?? '') !== 'HSEC Finance ERP' || !is_array($j['data'] ?? null)) {
        throw new RuntimeException('This is not an HSEC Finance ERP backup file.');
    }

    $db = hsec_db();
    $done = 0;
    $kept = 0;
    $db->exec('BEGIN IMMEDIATE');
    try {
        $v = (int) $db->query('SELECT COALESCE(MAX(ver), 0) FROM hsec_docs')->fetchColumn();
        foreach ($j['data'] as $coll => $rows) {
            if (!is_string($coll) || !preg_match('/^[A-Za-z]{1,40}$/', $coll) || !is_array($rows)) {
                continue;
            }
            foreach ($rows as $row) {
                $id = is_array($row) ? ($row['id'] ?? null) : null;
                if (!is_string($id) || !preg_match('/^[A-Za-z0-9_.:-]{1,100}$/', $id)) {
                    continue;
                }
                unset($row['id']);
                $json = json_encode((object) $row, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
                $oldJson = hsec_old($db, $coll, $id);
                if ($oldJson === $json) {
                    continue;
                }
                if (strlen($json) > HSEC_MAX_DOC
                    || hsec_refusal($me, $coll, $oldJson === null ? null : json_decode($oldJson, true), $row) !== null) {
                    $kept++;
                    continue;
                }
                hsec_put($db, $me, $coll, $id, $json, $oldJson, ++$v);
                $done++;
            }
        }
        $db->exec('COMMIT');
    } catch (Throwable $ex) {
        if ($db->inTransaction()) {
            $db->exec('ROLLBACK');
        }
        throw $ex;
    }
    return ['done' => $done, 'kept' => $kept, 'at' => (string) ($j['at'] ?? '')];
}

// /erp/m/hsec opens the app full screen; admins add or replace its file and import backups with ?manage=1.
function hsec_module(bool $raw, bool $post): void
{
    $me = erp_require_user();
    $module = erp_modules()['hsec'] + ['key' => 'hsec'];
    if (!erp_can($me, 'hsec')) {
        erp_forbidden($module);
    }
    $file = hsec_file();

    if ($raw) {
        if (!is_file($file)) {
            erp_redirect('/erp/m/hsec');
        }
        $html = hsec_app_hooks(hsec_wording(file_get_contents($file)));
        if (hsec_allowed($me) !== null) {
            // Someone limited to some companies: "All" is the total of their companies, not the whole group.
            $html = strtr($html, ['"Group – all companies (consolidated)"' => '"All my companies (consolidated)"',
                '"Group – all companies"' => '"All my companies"', '"Consolidated view, intercompany eliminated"' => '"Your companies added together"']);
        }
        $add = hsec_inject($me);
        $pos = stripos($html, '</head>');
        // The bridge must run before the app's own scripts, so it goes straight after <head>.
        $head = stripos($html, '<head>');
        $html = $head !== false ? substr_replace($html, $add, $head + 6, 0) : ($pos !== false ? substr_replace($html, $add, $pos, 0) : $add . $html);
        header('X-Frame-Options: SAMEORIGIN', true);
        erp_send_page(erp_slot_html($html));
        return;
    }

    $errors = [];
    $action = $_POST['action'] ?? '';
    if ($post && in_array($action, ['clear', 'qb_check', 'qb_cancel', 'qb_import'], true)) {
        if (!erp_can($me, 'hsec', 'admin')) {
            erp_forbidden($module);
        }
        try {
            $done = hsec_qb_action($me, $action);
            if ($done !== null) {
                erp_flash($done);
            }
            erp_redirect('/erp/m/hsec?manage=1' . ($action === 'qb_check' ? '#qb-check' : ''));
        } catch (RuntimeException $ex) {
            $errors[] = $ex->getMessage();
        }
    } elseif ($post && in_array($action, ['app', 'import'], true)) {
        if (!erp_can($me, 'hsec', 'admin')) {
            erp_forbidden($module);
        }
        $field = $action === 'app' ? 'app' : 'backup';
        $up = $_FILES[$field] ?? null;
        if (!$up || $up['error'] !== UPLOAD_ERR_OK) {
            $errors[] = $up && in_array($up['error'], [UPLOAD_ERR_INI_SIZE, UPLOAD_ERR_FORM_SIZE], true)
                ? 'The file is larger than this server accepts. Put it in a .zip and upload that.'
                : ($action === 'app' ? 'Choose the HSEC file (.html or the .zip it came in).' : 'Choose the backup file (.json).');
        } else {
            try {
                if ($action === 'app') {
                    $html = erp_dashboard_html($up['tmp_name'], (string) $up['name']);
                    if (stripos($html, 'HSEC') === false) {
                        throw new RuntimeException('That does not look like the HSEC ERP file.');
                    }
                    if (!is_dir(dirname($file))) {
                        mkdir(dirname($file), 0700, true);
                    }
                    file_put_contents($file . '.new', $html);
                    rename($file . '.new', $file);
                    erp_flash('HSEC file updated.');
                } else {
                    $r = hsec_import($me, $up['tmp_name'], (string) $up['name']);
                    erp_flash('Imported ' . number_format($r['done']) . ' records' . ($r['kept'] ? ', kept ' . number_format($r['kept']) . ' posted vouchers as they are here' : '') . '.');
                }
                erp_redirect('/erp/m/hsec?manage=1');
            } catch (RuntimeException $ex) {
                $errors[] = $ex->getMessage();
            }
        }
    }
    if (!$post && is_file($file) && !isset($_GET['manage'])) {
        erp_redirect('/erp/m/hsec/app');
    }
    $check = erp_can($me, 'hsec', 'admin') ? hsec_qb_unstash() : null;
    $posting = $check ? hsec_posting_accounts() : [];
    erp_render('hsec-host', ['me' => $me, 'module' => $module, 'hasFile' => is_file($file),
        'updated' => is_file($file) ? filemtime($file) : null, 'counts' => hsec_counts(), 'errors' => $errors,
        'companies' => erp_can($me, 'hsec', 'admin') ? hsec_companies() : [], 'check' => $check, 'posting' => $posting,
        'suggest' => $check ? hsec_qb_suggest(array_keys($check['accounts']), $posting) : [],
        'hints' => $check ? hsec_qb_hints(array_keys($check['accounts']), $posting, $check['txns']) : [],
        'qbNames' => $check ? hsec_qb_names($check['txns']) : [],
        'projOpts' => $check ? hsec_qb_projopts((string) $check['entity']) : [],
        'projPick' => $check ? hsec_qb_projpick((string) $check['entity'], hsec_qb_names($check['txns'])) : []]);
}
