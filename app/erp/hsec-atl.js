// FBR Active Taxpayer List check (hassan, 2026-12-11). The server downloads the ATL from FBR once a day and sets each
// supplier's "Active taxpayer (ATL)?" to Yes / No by its NTN or CNIC (hsec-atl.php). This add-on:
//  * asks the server once per page whether a check is due (it then runs in the background on the server);
//  * adds Payables › "FBR ATL check": when the list was last read, how many suppliers are filers / non-filers / have no
//    NTN, each supplier's result and the withholding rate that now applies, and a "Check now" button for admins;
//  * for people who can edit, re-saves a supplier whose stored WHT % no longer matches its filer status, so the
//    supplier form shows the right rate (payments already work it out from the filer status when they are made).
(function () {
  /* global Store, MODS, special, TAB_HOME, render, whtFor, F, S, openForm */
  var esc = function (s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return "&#" + c.charCodeAt(0) + ";"; }); };
  var safe = function (f, d) { try { var v = f(); return v === undefined ? d : v; } catch (e) { return d; } };
  var TAB = "atlcheck", B = window.FS_BRIDGE || {}, API = (B.api || "/erp/m/hsec/api") + "/atl";
  var st = null, loading = false, poll = null;

  function call(method, body) {
    var o = { method: method, credentials: "same-origin", headers: { "X-CSRF-Token": B.csrf || "" } };
    if (body) { o.headers["Content-Type"] = "application/json"; o.body = JSON.stringify(body); }
    return fetch(API, o).then(function (r) {
      if (r.ok) return r.json();
      return r.text().then(function (t) { return method === "POST" ? { error: "The server answered " + r.status + ": " + String(t).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, 200) } : null; });
    }).catch(function (e) { return method === "POST" ? { error: "No answer from the server (" + (e && e.message || "network") + ")." } : null; });
  }
  // Look one NTN / CNIC up on the ATL search list the server builds from the last full read.
  function lookup(q) {
    return fetch(API + "?q=" + encodeURIComponent(q), { credentials: "same-origin" })
      .then(function (r) { return r.json(); }).catch(function () { return { error: "No answer from the server." }; });
  }
  // Dashes go in as the number is typed: NTN 1234567-8, CNIC 35202-1234567-1.
  var qt = "name";
  function dash(v, t) {
    var d = String(v || "").replace(/\D+/g, "");
    if (t === "cnic") { d = d.slice(0, 13); return d.length > 12 ? d.slice(0, 5) + "-" + d.slice(5, 12) + "-" + d.slice(12) : d.length > 5 ? d.slice(0, 5) + "-" + d.slice(5) : d; }
    d = d.slice(0, 8); return d.length > 7 ? d.slice(0, 7) + "-" + d.slice(7) : d;
  }
  // FBR repeats the name in its business-name column ("X / X,X"): show each part once.
  function nameOf(n) {
    var seen = {}, out = [];
    String(n || "").split(/\s*\/\s*|\s*,\s*/).forEach(function (p) { var k = p.trim().toUpperCase(); if (k && !seen[k]) { seen[k] = 1; out.push(p.trim()); } });
    return out.join(" / ");
  }
  function said(j) {
    if (!j || j.error) return "<span style=\"color:#c8202f\">" + esc((j && j.error) || "Could not check.") + "</span>";
    return (j.found ? "<b>" + esc(nameOf(j.name) || "(no name on FBR's list)") + "</b> · <span style=\"color:#0f997b;font-weight:600\">Filer (on the ATL)</span>"
      : "<span style=\"color:#c8202f;font-weight:600\">Non-filer: not on the ATL</span>") + " <span class=\"muted\">(" + esc(j.key) + ", list of " + esc(j.listAt || "?") + ")</span>";
  }
  function onTab() { return /(^#|\/)atlcheck\b/.test(location.hash) || !!document.querySelector("[data-fsatl]"); }
  function load() {
    if (loading) return; loading = true;
    call("GET").then(function (j) {
      loading = false; if (!j) return; st = j;
      fixRates();
      if (j.pending) stepOn();
      if (onTab()) safe(function () { render(); });
      if (j.running && !poll) poll = setInterval(function () { load(); }, 15000);
      if (!j.running && poll) { clearInterval(poll); poll = null; }
    });
  }

  // A list the laptop sent but did not finish reading (the laptop went off, or an older script): read it from here.
  var stepping = false, stepAt = "", stepErr = "", busyN = 0, pct = 0;
  // A thin bar across the top of every HSEC screen while the list is read, with the percentage.
  function topBar() {
    var b = document.getElementById("fsAtlBar");
    if (!stepping) { if (b) b.remove(); return; }
    if (!b) {
      b = document.createElement("div"); b.id = "fsAtlBar";
      b.style.cssText = "position:fixed;top:0;left:0;right:0;height:22px;z-index:99999;background:#e6eef7;font:600 12px/22px system-ui,sans-serif;color:#13304f;text-align:center;box-shadow:0 1px 3px rgba(0,0,0,.15)";
      b.innerHTML = "<div style=\"position:absolute;left:0;top:0;bottom:0;background:#1F6FB8;opacity:.35;transition:width .4s\"></div><span style=\"position:relative\"></span>";
      (document.body || document.documentElement).appendChild(b);
    }
    b.firstChild.style.width = pct + "%";
    b.lastChild.textContent = "FBR ATL: reading the list your laptop sent, " + pct + "% (keep HSEC open)";
  }
  function bar() {
    return "<div style=\"margin:8px 0 4px;height:18px;border-radius:9px;background:#e6eef7;overflow:hidden;max-width:640px;position:relative\">" +
      "<div style=\"height:100%;width:" + pct + "%;background:#1F6FB8;transition:width .4s\"></div>" +
      "<span style=\"position:absolute;inset:0;text-align:center;font:600 12px/18px system-ui,sans-serif;color:#13304f\">" + pct + "%</span></div>";
  }
  function stepOn() {
    if (stepping || stepErr) return; stepping = true; pct = 0; topBar();
    var go = function () {
      call("POST", { step: true }).then(function (r) {
        if (r && r.more) {
          busyN = r.busy ? busyN + 1 : 0;
          if (typeof r.pct === "number") pct = r.pct;
          topBar();
          stepAt = r.busy ? "Waiting: another read is running on the server (" + busyN + ")." : r.at ? "Now at " + r.at + ", " + Number(r.rows || 0).toLocaleString() + " NTNs so far." : stepAt;
          if (onTab()) safe(function () { render(); });
          setTimeout(go, r.busy ? 5000 : 200); return;
        }
        stepping = false; stepAt = ""; pct = 100; topBar();
        // "No uploaded list is waiting" right after a step means the laptop (or another open page) finished reading
        // it first: not a failure (hassan, 2026-12-16 screenshot showed it next to a fresh successful check).
        if (r && r.error && !/No uploaded list is waiting/.test(r.error)) stepErr = r.error;
        load();
      });
    };
    go();
  }

  // Stored WHT % on suppliers whose filer status changed (editors only, a few at a time).
  var fixing = false;
  function fixRates() {
    if (fixing || !B.edit || typeof whtFor !== "function" || !Store.data || !Store.data.vendors) return;
    var todo = Store.data.vendors.filter(function (v) {
      if (!v.atlChecked || !v.whtSec) return false;
      var r = safe(function () { return whtFor(v); }, null);
      return r !== null && r !== undefined && Math.abs((+v.whtPct || 0) - r) > 0.001;
    }).slice(0, 50);
    if (!todo.length) return;
    fixing = true;
    var go = function (i) {
      if (i >= todo.length) { fixing = false; return; }
      var v = Object.assign({}, todo[i]); v.whtPct = whtFor(v);
      Promise.resolve(safe(function () { return Store.save("vendors", v); }, null)).catch(function () {}).then(function () { go(i + 1); });
    };
    go(0);
  }

  var flt = "", fq = "";
  // Name match for suppliers with no NTN / CNIC: candidates from the FBR list, confirmed one by one with "Use".
  var nm = null, nmBusy = false, nmPct = 0, nmMsg = "";
  function nameMatch(restart) {
    nmBusy = true; nmMsg = ""; safe(function () { render(); });
    call("POST", { namematch: true, restart: !!restart }).then(function (j) {
      if (!j || j.error) { nmBusy = false; nmMsg = (j && j.error) || "No answer from the server."; safe(function () { render(); }); return; }
      nm = j.hits || {}; nmPct = j.pct || 0;
      if (!j.done) { safe(function () { render(); }); nameMatch(false); return; }
      nmBusy = false;
      var found = Object.keys(nm).length;
      nmMsg = found + " of " + (j.asked || 0) + " suppliers without an NTN have a name on the FBR list. Check each match and press Use." + (j.filled ? " FBR names added to " + j.filled + " suppliers that already had an NTN." : "");
      safe(function () { render(); });
    });
  }
  function nmFmt(k) { return k.length === 13 ? k.slice(0, 5) + "-" + k.slice(5, 12) + "-" + k.slice(12) : k; }
  var FLT = { all: "All suppliers", filer: "Filers", non: "Non-filers", fix: "NTN / CNIC missing or wrong", wait: "Not checked yet" };
  var TYPE_L = { "Company": "Company (Pvt Ltd)", "Individual or AOP": "Sole proprietor / AOP" };
  function canEdit() { return safe(function () { return !!(Store.data && Store.data.vendors); }, false); }
  function keyOf(t) { var d = String(t || "").replace(/\D+/g, ""); return d.length === 13 ? d : d.length === 7 || d.length === 8 ? d.slice(0, 7) : ""; }
  function vendList() {
    return ((Store.data && Store.data.vendors) || []).map(function (v) {
      var t = String(v.ntn || "").trim(), k = keyOf(t);
      return { v: v, st: !t ? "none" : !k ? "bad" : v.filer === "Yes" ? "filer" : v.filer === "No" ? "non" : "wait" };
    }).sort(function (a, b) { return String(a.v.name || "").localeCompare(String(b.v.name || "")); });
  }
  function view() {
    if (!st) { load(); return "<div class=\"panel empty\" data-fsatl>Reading the last FBR ATL check…</div>"; }
    var head = st.at
      ? "<b>Last checked " + esc(st.at) + "</b> against " + Number(st.rows || 0).toLocaleString() + " NTNs on the FBR Active Taxpayer List (" + esc(st.source || "") + ")."
      : "<b>Not checked yet.</b> The server downloads the list from FBR once a day.";
    var sx = st.st || {};
    head += sx.at ? "<br>Sales tax list: <b>" + esc(sx.at) + "</b>, " + Number(sx.rows || 0).toLocaleString() + " registered persons." : "";
    if (sx.lastError && (!sx.at || sx.lastError.at > sx.at)) head += "<br><span style=\"color:#c8202f\">Sales tax list failed (" + esc(sx.lastError.at) + "): " + esc(sx.lastError.msg) + "</span>";
    var err = st.lastError && (!st.at || st.lastError.at > st.at)
      ? "<div class=\"panel\" style=\"border-left:4px solid #c8202f;padding:10px 14px;margin:10px 0\"><b>The last check failed (" + esc(st.lastError.at) + ").</b> " + esc(st.lastError.msg) + " Supplier statuses were left as they were.</div>" : "";
    var run = stepErr ? "<div class=\"panel\" style=\"border-left:4px solid #c8202f;padding:10px 14px;margin:10px 0\"><b>Reading the list your laptop sent stopped.</b> " + esc(stepErr) + " Run the laptop script again. If it stops again, tell your ERP administrator.</div>"
      : stepping ? "<p><b>Reading the list your laptop sent.</b> Keep HSEC open (any screen) for a minute or two. " + esc(stepAt || "Starting…") + "</p>" + bar()
      : st.running ? "<p><b>A check is running on the server now.</b> It takes a few minutes; this page updates by itself.</p>" : "";
    var btn = st.admin && !st.laptop ? "<button class=\"btn\" id=\"fsAtlNow\"" + (st.running ? " disabled" : "") + ">Check now</button> " : "";
    var lap = st.admin ? "<div class=\"panel\" style=\"padding:10px 14px;margin:12px 0\"><b>Laptop download</b> " +
      (st.laptop ? "(set up; making a new script switches the old one off). " : "(not set up). ") +
      "FBR turns the hosting server away, so a laptop in Pakistan downloads the list once a day, the first time it is used, and sends it here. " +
      "<button class=\"btn\" id=\"fsAtlScript\">Download laptop script</button></div>" +
      "<div class=\"panel\" style=\"padding:10px 14px;margin:12px 0\"><b>FBR Digital Invoicing</b> Can this server reach FBR's invoicing gateway? " +
      "<button class=\"btn\" id=\"fsDiPing\">Test FBR connection</button><div id=\"fsDiAns\" style=\"margin-top:6px\"></div></div>" : "";
    var list = vendList(), n = { all: list.length, filer: 0, non: 0, none: 0, bad: 0, wait: 0 };
    list.forEach(function (x) { n[x.st]++; });
    if (!flt) flt = n.none + n.bad ? "fix" : "all";
    var cardB = function (key, l, v, cls) {
      return "<button type=\"button\" class=\"kpi fsAtlCard" + (cls ? " " + cls : "") + "\" data-flt=\"" + key + "\" style=\"text-align:left;cursor:pointer;font:inherit;" +
        (flt === key ? "outline:2px solid #1F6FB8;outline-offset:-2px" : "") + "\"><span>" + l + "</span><b>" + v + "</b></button>";
    };
    var cards = "<div class=\"kpis\">" + cardB("all", "All suppliers", n.all) + cardB("filer", "Filers (on the ATL)", n.filer) +
      cardB("non", "Non-filers", n.non, n.non ? "warn" : "") + cardB("fix", "NTN / CNIC missing or wrong", n.none + n.bad, n.none + n.bad ? "warn" : "") +
      (n.wait ? cardB("wait", "Not checked yet", n.wait) : "") + "</div>";
    var shown = list.filter(function (x) { return flt === "all" || x.st === flt || (flt === "fix" && (x.st === "none" || x.st === "bad")); });
    var ql = String(fq || "").toLowerCase();
    if (ql) shown = shown.filter(function (x) { return (x.v.name + " " + (x.v.fbrName || "") + " " + (x.v.ntn || "") + " " + (x.v.entity || "")).toLowerCase().indexOf(ql) >= 0; });
    var badge = { filer: ["Filer", "#0f997b"], non: ["Non-filer", "#c8202f"], none: ["No NTN / CNIC", "#b07600"], bad: ["NTN / CNIC not valid", "#b07600"], wait: ["Not checked yet", "#5b6b7f"] };
    var table = "<div style=\"display:flex;gap:10px;align-items:center;margin:14px 0 6px\"><h3 style=\"margin:0\">" + esc(FLT[flt] || "Suppliers") + " (" + shown.length + ")</h3>" +
      "<input id=\"fsAtlF\" placeholder=\"Filter by name or NTN\" value=\"" + esc(fq) + "\" style=\"margin-left:auto;width:220px\"></div>" +
      "<div class=\"panel tw\"><table><thead><tr><th>Supplier</th><th>Company</th><th>Type</th><th>NTN / CNIC</th><th>FBR ATL</th><th>WHT section</th><th class=\"num\">WHT rate</th><th></th></tr></thead><tbody>" +
      (shown.length ? shown.map(function (x) {
        var v = x.v, bd = badge[x.st], rate = v.whtSec ? safe(function () { return whtFor(v); }, null) : null;
        var cand = x.st === "none" && nm && nm[v.id] ? "<div style=\"margin-top:4px\">" + nm[v.id].map(function (h) {
          return "<div style=\"font-size:12px\">FBR: <b>" + esc(nmFmt(h[0])) + "</b> " + esc(nameOf(h[1])) + (canEdit() ? " <button class=\"btn sm\" data-fsatluse=\"" + esc(v.id + "|" + h[0] + "|" + h[1]) + "\">Use</button>" : "") + "</div>";
        }).join("") + "</div>" : "";
        return "<tr><td>" + esc(v.name || "") + cand + (v.fbrName && nameOf(v.fbrName).toLowerCase() !== String(v.name || "").toLowerCase() ? "<div class=\"muted\" style=\"font-size:12px\">FBR: " + esc(nameOf(v.fbrName)) + "</div>" : "") + "</td><td>" + esc(v.entity || "") + "</td><td>" + esc(TYPE_L[v.vtype] || v.vtype || "") + "</td><td>" + esc(v.ntn || "") + "</td><td><span style=\"color:" + bd[1] + ";font-weight:600\">" + bd[0] + "</span></td><td>" +
          esc(v.whtSec || "") + "</td><td class=\"num\">" + (rate === null || rate === undefined ? "" : rate + "%") + "</td><td>" +
          (st.admin || canEdit() ? "<button class=\"btn sm\" data-fsatledit=\"" + esc(v.id) + "\">Edit</button>" : "") + "</td></tr>";
      }).join("") : "<tr><td colspan=\"8\" class=\"muted\">No suppliers here.</td></tr>") + "</tbody></table></div>";
    return "<div data-fsatl>" + "<p>" + head + "</p>" + err + run +
      cards +
      "<div class=\"panel\" style=\"padding:10px 14px;margin:12px 0\"><b>Search the ATL</b> by name, NTN, CNIC (sole proprietor) or STRN: " +
      "<select id=\"fsAtlT\" style=\"width:auto\"><option value=\"name\"" + (qt === "name" ? " selected" : "") + ">Name</option><option value=\"ntn\"" + (qt === "ntn" ? " selected" : "") + ">NTN</option><option value=\"cnic\"" + (qt === "cnic" ? " selected" : "") + ">CNIC (sole proprietor)</option><option value=\"strn\"" + (qt === "strn" ? " selected" : "") + ">STRN (sales tax)</option></select> " +
      "<input id=\"fsAtlQ\" inputmode=\"" + (qt === "name" ? "text" : "numeric") + "\" placeholder=\"" + qPh(qt) + "\" maxlength=\"" + qMax(qt) + "\" style=\"width:" + (qt === "name" ? 260 : 170) + "px\"> <button class=\"btn\" id=\"fsAtlFind\">Search</button>" +
      "<div id=\"fsAtlAns\" style=\"margin-top:6px\"></div></div>" +
      (n.none && canEdit() ? "<div class=\"panel\" style=\"padding:10px 14px;margin:12px 0\"><b>Suppliers without an NTN / CNIC (" + n.none + ")</b>: find them on the FBR list by name. " +
        "<button class=\"btn\" id=\"fsAtlNm\"" + (nmBusy ? " disabled" : "") + ">" + (nmBusy ? "Searching… " + nmPct + "%" : nm ? "Search again" : "Find NTNs by supplier name") + "</button>" +
        (nmMsg ? "<div style=\"margin-top:6px\">" + esc(nmMsg) + "</div>" : "") +
        "<div class=\"muted\" style=\"font-size:12px;margin-top:4px\">Many businesses share a name, so nothing is changed until you press Use on the right match. Matches show under each supplier in the list below (card \"No NTN\").</div></div>" : "") +
      table + "<p>" + btn + "</p>" + lap +
      "<p class=\"muted\">A company (Pvt Ltd) is checked by its 7-digit NTN; a sole proprietor by the 13-digit CNIC. A supplier not on the list is a Non-filer, and its withholding rate becomes the section rate × the non-filer multiple in Setup › Tax rates.</p></div>";
  }

  function qPh(t) { return t === "name" ? "Company or person, e.g. Jeewajee" : t === "cnic" ? "35202-1234567-1" : t === "strn" ? "17-00-1234-567-89" : "1234567-8"; }
  function qMax(t) { return t === "name" ? 80 : t === "cnic" ? 15 : t === "strn" ? 17 : 9; }
  // Whatever is searched (NTN, CNIC or STRN), the answer also shows the other numbers known for that taxpayer
  // (hassan, 2026-12-23: "NTN should also be shown"): from FBR's sales tax list (its rows carry NTN and CNIC) and from
  // HSEC suppliers saved with that number, with their income tax filer status.
  function digits(v) { return String(v || "").replace(/\D+/g, "").replace(/^0+/, ""); }
  function sameNo(a, b) { a = digits(a); b = digits(b); if (!a || !b) return false; if (a.length <= 8 && b.length <= 8) return a.slice(0, 7) === b.slice(0, 7); return a === b; }
  function supMatch(nos) {
    return ((typeof Store !== "undefined" && Store.data && Store.data.vendors) || []).filter(function (v) {
      return nos.some(function (n) { return sameNo(v.ntn, n) || sameNo(v.cnic, n) || sameNo(v.strn, n); });
    });
  }
  function numsLine(ntn, cnic, strn) {
    var p = [];
    p.push("NTN: <b>" + (ntn ? esc(ntn) : "<span class=\"muted\">not known</span>") + "</b>");
    if (cnic) p.push("CNIC: " + esc(cnic));
    if (strn) p.push("STRN: " + esc(strn));
    return "<div style=\"margin-top:4px\">" + p.join(" · ") + "</div>";
  }
  function supLines(mine, t) {
    if (!mine.length) return "<div class=\"muted\" style=\"margin-top:4px\">No HSEC supplier is saved with this " + (t === "strn" ? "STRN" : t === "cnic" ? "CNIC" : "NTN") + ".</div>";
    return "<div style=\"margin-top:4px\">" + mine.map(function (v) {
      return "<div>Supplier: <b>" + esc(v.name || "") + "</b> (" + esc(v.entity || "") + ")" + (v.ntn ? " · NTN / CNIC " + esc(v.ntn) : " · no NTN saved") + (v.strn ? " · STRN " + esc(v.strn) : "") +
        " · Income tax ATL: " + (v.filer === "Yes" ? "<b style=\"color:#0f997b\">Filer</b>" : v.filer === "No" ? "<b style=\"color:#c8202f\">Non-filer</b>" : "not checked") +
        (canEdit() ? " <button class=\"btn sm\" data-fsatledit=\"" + esc(v.id) + "\">Edit</button>" : "") + "</div>";
    }).join("") + "</div>";
  }
  function stLine(j) {
    if (!j || j.error) return "<div class=\"muted\" style=\"margin-top:4px\">Sales tax list: " + esc((j && j.error) || "could not check.") + "</div>";
    return "<div style=\"margin-top:4px\">Sales tax ATL: " + (j.found ? "<b style=\"color:#0f997b\">Active</b>" + (j.name ? " · " + esc(nameOf(j.name)) : "") : "<b style=\"color:#c8202f\">not found by this number</b>") + " <span class=\"muted\">(list of " + esc(j.listAt || "?") + ")</span></div>";
  }
  function answer(q, t, out, first) {
    stLookup(q).then(function (sj) {
      var ok = sj && !sj.error && sj.found;
      var ntn = t === "ntn" ? q : ok && sj.ntn ? sj.ntn : "", cnic = t === "cnic" ? q : ok && sj.cnic && digits(sj.cnic).length === 13 ? sj.cnic : "", strn = t === "strn" ? q : ok && sj.strn ? sj.strn : "";
      var mine = supMatch([q, ntn, cnic].filter(Boolean));
      if (!ntn) { var sv = mine.find(function (v) { var d = digits(v.ntn); return d.length === 7 || d.length === 8; }); if (sv) ntn = sv.ntn; }
      if (!cnic) { var sc = mine.find(function (v) { return digits(v.ntn).length === 13; }); if (sc) cnic = sc.ntn; }
      if (!strn) { var ss = mine.find(function (v) { return v.strn; }); if (ss) strn = ss.strn; }
      var head = t === "strn" ? (!sj || sj.error ? "<span style=\"color:#c8202f\">" + esc((sj && sj.error) || "Could not check.") + "</span>"
        : sj.found ? "<b>" + esc(nameOf(sj.name) || "(no name on FBR's list)") + "</b> · <span style=\"color:#0f997b;font-weight:600\">Active on the sales tax ATL</span> <span class=\"muted\">(list of " + esc(sj.listAt || "?") + ")</span>"
        : "<span style=\"color:#c8202f;font-weight:600\">Not found on the sales tax ATL by this number</span> <span class=\"muted\">(list of " + esc(sj.listAt || "?") + "). FBR's list has no STRN column, so an old 13-digit STRN is found only through the supplier's NTN / CNIC.</span>") : first;
      out.innerHTML = head + numsLine(ntn, cnic, strn) + (t === "strn" ? "" : stLine(sj)) + supLines(mine, t) +
        (!ntn && t !== "ntn" ? "<div class=\"muted\" style=\"font-size:12px;margin-top:4px\">FBR's income tax list has no separate NTN for a CNIC (a sole proprietor's NTN is often the CNIC itself); the NTN shows when the person is on the sales tax list or saved on a supplier.</div>" : "");
    });
  }
  function findStrn(q, out) {
    var d = digits(q);
    if (d.length < 6 || d.length > 13) { out.innerHTML = "<span style=\"color:#c8202f\">An STRN has 13 digits (17-00-1234-567-89); a newer one is the NTN or CNIC itself.</span>"; return; }
    out.textContent = "Searching…";
    answer(q, "strn", out, "");
  }
  // Name search (hassan, 2026-12-28): the server reads the 8.5M names in slices; the page keeps asking until the whole
  // list is read or 50 matches are found. "Details" shows that taxpayer as an NTN / CNIC search does.
  var nameRun = 0;
  function noFmt(k) { k = String(k); if (k.length < 7) k = ("0000000" + k).slice(-7); return k.length === 13 ? k.slice(0, 5) + "-" + k.slice(5, 12) + "-" + k.slice(12) : k; }
  function findName(q, out) {
    var run = ++nameRun, hits = [];
    function draw(j, busy) {
      var h = busy ? "<div class=\"muted\">Searching FBR's list… " + (j.pct || 0) + "%" + (hits.length ? " · " + hits.length + " found so far" : "") + "</div>" : "";
      if (!busy) h += hits.length ? "<div>" + (hits.length >= 50 ? "50+ matches (first 50 shown; type more of the name to narrow it)" : hits.length + (hits.length === 1 ? " match" : " matches")) + " on the FBR Active Taxpayer List <span class=\"muted\">(list of " + esc(j.listAt || "?") + ")</span></div>"
        : "<span style=\"color:#c8202f;font-weight:600\">No name on the FBR Active Taxpayer List contains these words.</span> <span class=\"muted\">A business not on the list is a non-filer, or is listed under another spelling.</span>";
      if (hits.length) h += "<div style=\"max-height:360px;overflow:auto;margin-top:6px\"><table><thead><tr><th>NTN / CNIC</th><th>Name on the FBR list</th><th></th></tr></thead><tbody>" + hits.slice(0, 50).map(function (x) {
        return "<tr><td style=\"white-space:nowrap\">" + esc(noFmt(x[0])) + "<div class=\"muted\" style=\"font-size:11px\">" + (String(x[0]).length === 13 ? "CNIC" : "NTN") + "</div></td><td>" + esc(nameOf(x[1])) + "<div data-fsatlnd=\"" + esc(x[0]) + "\"></div></td><td><button class=\"btn sm\" data-fsatlnm=\"" + esc(x[0]) + "\">Details</button></td></tr>";
      }).join("") + "</tbody></table></div>";
      out.innerHTML = h;
    }
    function step(after) {
      fetch(API + "?name=" + encodeURIComponent(q) + "&after=" + after, { credentials: "same-origin" }).then(function (r) { return r.json(); }).catch(function () { return { error: "No answer from the server." }; }).then(function (j) {
        if (run !== nameRun) return;
        if (!j || j.error) { out.innerHTML = "<span style=\"color:#c8202f\">" + esc((j && j.error) || "Could not search.") + "</span>"; return; }
        hits = hits.concat(j.hits || []);
        if (j.next !== null && j.next !== undefined && hits.length < 50) { draw(j, true); step(j.next); } else draw(j, false);
      });
    }
    out.innerHTML = "<div class=\"muted\">Searching FBR's list…</div>";
    step(-1);
  }
  document.addEventListener("click", function (e) {
    var b = e.target && e.target.closest ? e.target.closest("[data-fsatlnm]") : null; if (!b) return;
    var k = b.getAttribute("data-fsatlnm"), t = k.length === 13 ? "cnic" : "ntn", box = document.querySelector("[data-fsatlnd=\"" + k + "\"]");
    if (!box) return;
    box.innerHTML = "<span class=\"muted\">Checking…</span>";
    var qv = noFmt(k);
    lookup(qv).then(function (j) { box.innerHTML = said(j); answer(qv, t, box, said(j)); });
  });
  function find() {
    var q = document.getElementById("fsAtlQ"), out = document.getElementById("fsAtlAns");
    if (!q || !out || !q.value.trim()) return;
    if (qt === "strn") { findStrn(q.value.trim(), out); return; }
    if (qt === "name") { findName(q.value.trim(), out); return; }
    var d = q.value.replace(/\D+/g, "");
    if (qt === "cnic" ? d.length !== 13 : d.length !== 7 && d.length !== 8) { out.innerHTML = "<span style=\"color:#c8202f\">" + (qt === "cnic" ? "A CNIC has 13 digits." : "An NTN has 7 digits, or 8 with the check digit.") + "</span>"; return; }
    out.textContent = "Searching…";
    var qv = q.value.trim();
    lookup(qv).then(function (j) { out.innerHTML = said(j); answer(qv, qt, out, said(j)); });
  }
  document.addEventListener("input", function (e) {
    if (e.target && e.target.id === "fsAtlQ" && qt === "name") return;
    if (e.target && e.target.id === "fsAtlQ") { e.target.value = qt === "strn" ? strnDash(e.target.value) : dash(e.target.value, qt); return; }
    if (!e.target || e.target.id !== "fsAtlF") return;
    fq = e.target.value; var pos = e.target.selectionStart;
    safe(function () { render(); });
    var f = document.getElementById("fsAtlF"); if (f) { f.focus(); try { f.setSelectionRange(pos, pos); } catch (x) {} }
  });
  document.addEventListener("change", function (e) {
    if (!e.target || e.target.id !== "fsAtlT") return;
    qt = e.target.value;
    var q = document.getElementById("fsAtlQ"), out = document.getElementById("fsAtlAns");
    if (q) { q.value = ""; q.placeholder = qPh(qt); q.maxLength = qMax(qt); q.inputMode = qt === "name" ? "text" : "numeric"; q.style.width = (qt === "name" ? 260 : 170) + "px"; q.focus(); }
    if (out) out.innerHTML = "";
  });
  document.addEventListener("keydown", function (e) { if (e.key === "Enter" && e.target && e.target.id === "fsAtlQ") { e.preventDefault(); find(); } });

  // Supplier form: when an NTN / CNIC is typed, show the FBR name and status, set "Active taxpayer (ATL)?" and fill an
  // empty name, so the supplier is saved with the right filer status (and so the right withholding rate).
  var lastQ = "", memo = {};
  function formLookup(force) {
    if (typeof F === "undefined" || !F || F.c !== "vendors") return;
    var el = document.getElementById("f_ntn"); if (!el) return;
    var v = el.value.trim(), hint = document.getElementById("fsAtlHint");
    if (!hint) { hint = document.createElement("div"); hint.id = "fsAtlHint"; hint.className = "hint"; hint.style.marginTop = "4px"; hint.setAttribute("aria-live", "polite"); el.parentNode.appendChild(hint); }
    if (!v) { hint.innerHTML = ""; lastQ = ""; return; }
    if (v === lastQ && !force) return; lastQ = v;
    hint.textContent = "Checking the FBR Active Taxpayer List…";
    (memo[v] ? Promise.resolve(memo[v]) : lookup(v)).then(function (j) {
      if (j && !j.error) memo[v] = j;
      if ((document.getElementById("f_ntn") || {}).value !== el.value) return;
      hint.innerHTML = said(j);
      if (!j || j.error) return;
      var fl = document.getElementById("f_filer"), nm = document.getElementById("f_name");
      if (fl && fl.value !== (j.found ? "Yes" : "No")) { fl.value = j.found ? "Yes" : "No"; fl.dispatchEvent(new Event("change", { bubbles: true })); }
      var ty = document.getElementById("f_vtype"), want = j.key.length === 13 ? "Individual or AOP" : /\b(PVT|PRIVATE|LTD|LIMITED)\b/i.test(j.name || "") ? "Company" : "";
      if (ty && want && ty.value !== want) { ty.value = want; ty.dispatchEvent(new Event("change", { bubbles: true })); }
      if (nm && !nm.value.trim() && j.name) { nm.value = nameOf(j.name); nm.dispatchEvent(new Event("input", { bubbles: true })); }
      // the FBR answer is saved with the supplier (hassan 2026-12-15), so bills and payments can show it
      var set = function (id, val) { var x = document.getElementById(id); if (x && x.value !== val) { x.value = val; x.dispatchEvent(new Event("input", { bubbles: true })); x.dispatchEvent(new Event("change", { bubbles: true })); } };
      set("f_fbrName", j.found ? nameOf(j.name) : "Not on the FBR ATL");
      set("f_atlChecked", new Date().toISOString().slice(0, 10));
    });
  }
  document.addEventListener("change", function (e) { if (e.target && e.target.id === "f_ntn") formLookup(); }, true);
  function stLookup(q) {
    return fetch(API + "?st=" + encodeURIComponent(q), { credentials: "same-origin" })
      .then(function (r) { return r.json(); }).catch(function () { return { error: "No answer from the server." }; });
  }
  function stSet(id, val) { var x = document.getElementById(id); if (x && x.value !== val) { x.value = val; x.dispatchEvent(new Event("input", { bubbles: true })); x.dispatchEvent(new Event("change", { bubbles: true })); } }
  function stHint(html) {
    var el = document.getElementById("f_strn"); if (!el) return;
    var h = document.getElementById("fsStHint");
    if (!h) { h = document.createElement("div"); h.id = "fsStHint"; h.className = "hint"; h.style.marginTop = "4px"; el.parentNode.appendChild(h); }
    h.innerHTML = html;
  }
  function stShow(j) {
    if (!j || j.error) { stHint("<span style=\"color:#c8202f\">" + esc((j && j.error) || "Could not check.") + "</span>"); return; }
    stHint(j.found ? "<b style=\"color:#0f997b\">Active on the sales tax ATL</b>" + (j.name ? " · " + esc(nameOf(j.name)) : "") + " <span class=\"muted\">(list of " + esc(j.listAt || "?") + ")</span>"
      : "<b style=\"color:#c8202f\">Not on the sales tax ATL</b>: input tax on this supplier's bills is not claimable. <span class=\"muted\">(list of " + esc(j.listAt || "?") + ")</span>");
    if (j.listAt) { stSet("f_stActive", j.found ? "Yes" : "No"); stSet("f_stChecked", new Date().toISOString().slice(0, 10)); }
  }
  // FBR's sales tax list has NTN and CNIC but no STRN column, so the NTN / CNIC decides; a typed STRN is checked
  // only when the NTN / CNIC is empty or not on the list.
  document.addEventListener("change", function (e) {
    if (!e.target || typeof F === "undefined" || !F || F.c !== "vendors") return;
    var id = document.getElementById("f_ntn"), s = document.getElementById("f_strn");
    var idv = id ? id.value.replace(/\D+/g, "") : "", ok = idv.length === 7 || idv.length === 8 || idv.length === 13;
    if (e.target.id === "f_ntn" && ok) {
      stHint("Checking the sales tax list…");
      stLookup(idv).then(function (j) {
        if (j && !j.found && !j.error && s && s.value.trim()) { stLookup(s.value).then(stShow); return; }
        if (j && j.found && j.strn && s && !s.value.trim()) s.value = strnDash(j.strn);
        stShow(j);
      });
    }
    if (e.target.id === "f_strn" && e.target.value.trim()) {
      stHint("Checking the sales tax list…");
      (ok ? stLookup(idv) : Promise.resolve({ found: false })).then(function (j) { return j && j.found ? j : stLookup(e.target.value); }).then(stShow);
    }
  }, true);
  // Supplier form: STRN (sales tax registration, 13 digits) gets FBR's dashes as it is typed: 17-00-1234-567-89.
  function strnDash(v) {
    var d = String(v || "").replace(/\D+/g, "").slice(0, 13), cut = [2, 2, 4, 3, 2], out = [], i = 0;
    if (d.length && d.length < 10 && !/^\d{2}-/.test(String(v))) return d;   // a newer STRN that follows the NTN
    cut.forEach(function (n) { if (i < d.length) { out.push(d.slice(i, i + n)); i += n; } });
    return out.join("-");
  }
  document.addEventListener("input", function (e) {
    if (!e.target || e.target.id !== "f_strn" || typeof F === "undefined" || !F || F.c !== "vendors") return;
    e.target.value = strnDash(e.target.value);
  }, true);
  new MutationObserver(function () {
    if (typeof F === "undefined" || !F || F.c !== "vendors") return;
    var el = document.getElementById("f_strn");
    if (!el || el.getAttribute("data-fsst")) return;
    el.setAttribute("data-fsst", "1"); el.placeholder = "17-00-1234-567-89"; el.maxLength = 17; el.inputMode = "numeric";
    if (el.value) el.value = strnDash(el.value);
  }).observe(document.documentElement, { childList: true, subtree: true });
  // Supplier form: dashes by the chosen type, NTN 1234567-8 or CNIC 35202-1234567-1.
  function idKind() { var t = document.getElementById("f_idType"); return t && t.value === "CNIC" ? "cnic" : "ntn"; }
  function idShape() {
    var el = document.getElementById("f_ntn"); if (!el) return;
    var k = idKind();
    el.placeholder = k === "cnic" ? "35202-1234567-1" : "1234567-8"; el.maxLength = 15; el.inputMode = "numeric";
    if (el.value) el.value = dash(el.value, k);
  }
  document.addEventListener("input", function (e) {
    if (!e.target || e.target.id !== "f_ntn" || typeof F === "undefined" || !F || F.c !== "vendors") return;
    var d = e.target.value.replace(/\D+/g, "").length;
    var t = document.getElementById("f_idType");
    if (t && t.value !== "CNIC" && d > 8) { t.value = "CNIC"; t.dispatchEvent(new Event("change", { bubbles: true })); }   // typed a CNIC under NTN
    e.target.value = dash(e.target.value, idKind());
  }, true);
  document.addEventListener("change", function (e) {
    if (!e.target || e.target.id !== "f_idType") return;
    idShape();
    var ty = document.getElementById("f_vtype");
    if (ty && e.target.value === "CNIC" && ty.value === "Company") { ty.value = "Individual or AOP"; ty.dispatchEvent(new Event("change", { bubbles: true })); }
    var el = document.getElementById("f_ntn"); if (el && el.value) formLookup(true);
  }, true);
  new MutationObserver(function () {
    if (typeof F === "undefined" || !F || F.c !== "vendors") return;
    var t = document.getElementById("f_idType"), el = document.getElementById("f_ntn");
    if (!t || !el || t.getAttribute("data-fsid")) return;
    t.setAttribute("data-fsid", "1");
    if (!t.value || (t.value === "NTN" && el.value.replace(/\D+/g, "").length === 13)) t.value = el.value.replace(/\D+/g, "").length === 13 ? "CNIC" : "NTN";
    idShape();
  }).observe(document.documentElement, { childList: true, subtree: true });

  // Bills, payments and other forms: under a supplier pick, the supplier's NTN, FBR name and filer status.
  function vendHint(sel) {
    if (!sel || !/^(SELECT|INPUT)$/.test(sel.tagName) || typeof F === "undefined" || !F || F.c === "vendors" || typeof Store === "undefined") return;
    var vs = (Store.data && Store.data.vendors) || [], val = String(sel.value || "").trim(), byName = /^f_(vendor|supplier|payee)/.test(sel.id || "");
    if (sel.tagName === "INPUT" && !byName) return;
    // supplier picks hold the supplier's id, or (vendor bills) its name; the same name can exist in each company
    var ent = (document.getElementById("f_entity") || {}).value || "";
    var v = vs.find(function (x) { return x.id === val; }) || (byName && val ? vs.filter(function (x) { return String(x.name || "").trim().toLowerCase() === val.toLowerCase(); })
      .sort(function (a, b) { return (b.entity === ent) - (a.entity === ent); })[0] : null);
    var id = "fsVH_" + (sel.id || sel.name || ""), h = document.getElementById(id);
    if (!v) { if (h) h.textContent = ""; return; }
    if (!h) { h = document.createElement("div"); h.id = id; h.className = "hint"; h.style.marginTop = "4px"; sel.parentNode.appendChild(h); }
    var fl = v.filer === "Yes" ? "<b style=\"color:#0f997b\">Filer</b>" : v.filer === "No" ? "<b style=\"color:#c8202f\">Non-filer</b>" : "<b style=\"color:#b07600\">Not checked</b>";
    h.innerHTML = (v.ntn ? "NTN / CNIC " + esc(v.ntn) : "<b style=\"color:#b07600\">No NTN / CNIC</b>") + " · " + fl +
      (v.fbrName ? " · FBR: " + esc(nameOf(v.fbrName)) : "") + (v.strn ? " · STRN " + esc(v.strn) : "") + (v.stActive === "Yes" ? " · Sales tax <b style=\"color:#0f997b\">active</b>" : v.stActive === "No" ? " · Sales tax <b style=\"color:#c8202f\">not active (no input tax)</b>" : "") + (v.atlChecked ? " <span class=\"muted\">(checked " + esc(v.atlChecked) + ")</span>" : "");
  }
  document.addEventListener("change", function (e) { vendHint(e.target); }, true);
  document.addEventListener("input", function (e) { if (e.target && /^f_(vendor|supplier|payee)/.test(e.target.id || "")) vendHint(e.target); }, true);
  var vhDue = false; // once per frame
  new MutationObserver(function () {
    if (vhDue || typeof F === "undefined" || !F || F.c === "vendors" || typeof Store === "undefined") return;
    vhDue = true;
    requestAnimationFrame(function () {
      vhDue = false;
      try { document.querySelectorAll("select[id^=\"f_\"], input[id^=\"f_vendor\"], input[id^=\"f_supplier\"]").forEach(function (sel) { if (sel.value && !document.getElementById("fsVH_" + sel.id)) vendHint(sel); }); } catch (e) { /* never break the form */ }
    });
  }).observe(document.documentElement, { childList: true, subtree: true });
  document.addEventListener("focusout", function (e) { if (e.target && e.target.id === "f_ntn") formLookup(); }, true);
  new MutationObserver(function () {
    if (typeof F === "undefined" || !F || F.c !== "vendors") { lastQ = ""; return; }
    var el = document.getElementById("f_ntn");
    if (el && !document.getElementById("fsAtlHint") && el.value.trim()) formLookup(true);
  }).observe(document.documentElement, { childList: true, subtree: true });

  document.addEventListener("click", function (e) {
    if (e.target && e.target.closest && e.target.closest("#fsAtlFind")) { e.preventDefault(); find(); return; }
    var dp = e.target && e.target.closest ? e.target.closest("#fsDiPing") : null;
    if (dp) {
      e.preventDefault(); dp.disabled = true;
      var out = document.getElementById("fsDiAns"); if (out) out.textContent = "Testing (up to a minute)…";
      call("POST", { diping: true }).then(function (j) {
        dp.disabled = false; if (!out) return;
        if (!j || j.error) { out.innerHTML = "<span style=\"color:#c8202f\">" + esc((j && j.error) || "No answer.") + "</span>"; return; }
        var t = (j.tries || []).map(function (x) { return esc(x.how) + ": " + (x.http ? "HTTP " + x.http : esc(x.error || "no answer")) + (x.ip ? " [" + esc(x.ip) + "]" : "") + " " + x.ms + " ms" + (x.answer ? " — " + esc(x.answer) : ""); }).join("<br>");
        out.innerHTML = (j.reachable ? "<b style=\"color:#0f997b\">Reachable.</b> FBR's gateway answered this server, so invoices can be sent from here once FBR gives the token and lists this server's IP."
          : "<b style=\"color:#c8202f\">Not reachable.</b> FBR turns this server away, so invoices would have to go through a computer in Pakistan.") +
          "<div class=\"muted\" style=\"font-size:12px;margin-top:4px\">" + t + "</div>";
      });
      return;
    }
    if (e.target && e.target.closest && e.target.closest("#fsAtlNm")) { e.preventDefault(); if (!nmBusy) nameMatch(true); return; }
    var us = e.target && e.target.closest ? e.target.closest("[data-fsatluse]") : null;
    if (us) {
      e.preventDefault(); us.disabled = true;
      var p = us.getAttribute("data-fsatluse").split("|"), v = (Store.data.vendors || []).find(function (x) { return x.id === p[0]; });
      if (!v) return;
      var nv = Object.assign({}, v, { ntn: nmFmt(p[1]), fbrName: nameOf(p.slice(2).join("|")), filer: "Yes", atlChecked: new Date().toISOString().slice(0, 10),
        atlNote: "Matched by name on the FBR ATL" });
      if (p[1].length === 13) nv.vtype = "Individual or AOP"; else if (/\b(PVT|PRIVATE|LTD|LIMITED)\b/i.test(p[2] || "")) nv.vtype = "Company";
      Promise.resolve(Store.save("vendors", nv)).then(function () { delete nm[v.id]; safe(function () { render(); }); }, function (er) { us.disabled = false; us.textContent = "Could not save"; console.warn(er); });
      return;
    }
    var cd = e.target && e.target.closest ? e.target.closest(".fsAtlCard") : null;
    if (cd) { e.preventDefault(); flt = cd.getAttribute("data-flt"); safe(function () { render(); }); return; }
    var ed = e.target && e.target.closest ? e.target.closest("[data-fsatledit]") : null;
    if (ed) { e.preventDefault(); var id = ed.getAttribute("data-fsatledit"); safe(function () { openForm("vendors", id); }); return; }
    var sb = e.target && e.target.closest ? e.target.closest("#fsAtlScript") : null;
    if (sb) {
      e.preventDefault(); e.stopPropagation(); sb.disabled = true;
      call("POST", { script: true }).then(function (j) {
        sb.disabled = false;
        if (!j || !j.b64) { sb.textContent = (j && j.error) || "Could not make the script"; return; }
        var bin = atob(j.b64), u = new Uint8Array(bin.length); for (var i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
        var a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([u], { type: "text/plain" })); a.download = j.name;
        document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
        if (st) st.laptop = true; sb.textContent = "Downloaded";
      });
      return;
    }
    var t = e.target && e.target.closest ? e.target.closest("#fsAtlNow") : null;
    if (!t) return;
    e.preventDefault(); e.stopPropagation(); t.disabled = true; t.textContent = "Starting…";
    call("POST", { force: true }).then(function () { st = st || {}; st.running = true; safe(function () { render(); }); setTimeout(load, 3000); });
  }, true);

  var done = false;
  // Supplier form: "Supplier is a" sits just above the NTN and reads Company (Pvt Ltd) / Sole proprietor; the NTN box
  // takes a CNIC for a sole proprietor. Stored values stay "Company" / "Individual or AOP", which the WHT rates use.
  function formFields() {
    var f = S.vendors.fields, ty = f.findIndex(function (x) { return x.k === "vtype"; }), nt = f.findIndex(function (x) { return x.k === "ntn"; });
    if (nt < 0) return;
    f[nt].l = "NTN, or CNIC for a sole proprietor";
    f[nt].hint = "Company (Pvt Ltd): 7-digit NTN, e.g. 1234567-8. Sole proprietor: 13-digit CNIC, e.g. 35202-1234567-1. The name and filer status are fetched from the FBR Active Taxpayer List.";
    if (ty >= 0) {
      var t = f.splice(ty, 1)[0];
      t.o = [["Company", "Company (Pvt Ltd / Ltd)"], ["Individual or AOP", "Sole proprietor / individual / AOP (partnership)"]];
      nt = f.findIndex(function (x) { return x.k === "ntn"; });
      f.splice(nt, 0, t);
    }
    // NTN or CNIC chosen first, so the number gets its dashes as it is typed (hassan 2026-12-15). Not taken from
    // "Supplier is a": an AOP / partnership has an NTN although it is not a company.
    if (!f.some(function (x) { return x.k === "idType"; })) {
      nt = f.findIndex(function (x) { return x.k === "ntn"; });
      f.splice(nt, 0, { k: "idType", l: "Tax number type", t: "select", o: [["NTN", "NTN (company, AOP / partnership)"], ["CNIC", "CNIC (sole proprietor / individual)"]] });
    }
    // sales tax: the STRN's answer from FBR's sales tax ATL, just after the STRN
    if (!f.some(function (x) { return x.k === "stActive"; })) {
      var si = f.findIndex(function (x) { return x.k === "strn"; });
      if (si >= 0) {
        f[si].hint = "Sales tax registration no. from the supplier's sales tax invoice (newer ones are the NTN / CNIC itself).";
        f.splice(si + 1, 0, { k: "stActive", l: "Active on the sales tax ATL?", t: "select", o: ["Yes", "No", "Not checked"], hint: "Set from FBR's sales tax Active Taxpayer List by the NTN / CNIC. Input sales tax is claimable only from a supplier active on this list." },
          { k: "stChecked", l: "Sales tax ATL checked on", t: "date" });
      }
    }
    // the FBR answer kept with the supplier, just below the NTN
    if (!f.some(function (x) { return x.k === "fbrName"; })) {
      nt = f.findIndex(function (x) { return x.k === "ntn"; });
      f.splice(nt + 1, 0, { k: "fbrName", l: "Name on the FBR ATL", t: "text", hint: "Filled from the FBR Active Taxpayer List when the NTN / CNIC is entered." },
        { k: "atlChecked", l: "Checked on the FBR ATL on", t: "date" });
    }
  }
  function init() {
    if (done) return true;
    if (typeof MODS === "undefined" || typeof special !== "function" || typeof Store === "undefined") return false;
    var M = MODS.e_ap || Object.keys(MODS).map(function (k) { return MODS[k]; }).find(function (m) { return m && Array.isArray(m.tabs) && m.tabs.some(function (t) { return t[0] === "vendors"; }); });
    if (!M || !Array.isArray(M.tabs)) return false;
    var home = Object.keys(MODS).find(function (k) { return MODS[k] === M; });
    if (!M.tabs.some(function (t) { return t[0] === TAB; })) {
      var at = M.tabs.findIndex(function (t) { return t[0] === "vendors"; });
      M.tabs.splice(at >= 0 ? at + 1 : M.tabs.length, 0, [TAB, "FBR ATL check"]);
    }
    if (typeof TAB_HOME !== "undefined") TAB_HOME[TAB] = home;
    var old = special;
    special = function (tab) { return tab === TAB ? safe(view, "<div class=\"panel empty\">Could not show the ATL check.</div>") : old.apply(this, arguments); };
    safe(formFields);
    done = true;
    // Starts the daily check on the server when it is due (the server ignores this otherwise), then reads the result.
    call("POST", {}).then(function () { setTimeout(load, 2000); });
    return true;
  }
  if (!safe(init, false)) { var n = 0, t = setInterval(function () { if (safe(init, false) || ++n > 1200) clearInterval(t); }, 250); }
})();
