// FBR Active Taxpayer List check (hassan, 2026-12-11). The server downloads the ATL from FBR once a day and sets each
// supplier's "Active taxpayer (ATL)?" to Yes / No by its NTN or CNIC (hsec-atl.php). This add-on:
//  * asks the server once per page whether a check is due (it then runs in the background on the server);
//  * adds Payables › "FBR ATL check": when the list was last read, how many suppliers are filers / non-filers / have no
//    NTN, each supplier's result and the withholding rate that now applies, and a "Check now" button for admins;
//  * for people who can edit, re-saves a supplier whose stored WHT % no longer matches its filer status, so the
//    supplier form shows the right rate (payments already work it out from the filer status when they are made).
(function () {
  /* global Store, MODS, special, TAB_HOME, render, whtFor, F */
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
  function said(j) {
    if (!j || j.error) return "<span style=\"color:#c8202f\">" + esc((j && j.error) || "Could not check.") + "</span>";
    return (j.found ? "<b>" + esc(j.name || "(no name on FBR's list)") + "</b> · <span style=\"color:#0f997b;font-weight:600\">Filer (on the ATL)</span>"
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
        if (r && r.error) stepErr = r.error;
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

  function view() {
    if (!st) { load(); return "<div class=\"panel empty\" data-fsatl>Reading the last FBR ATL check…</div>"; }
    var c = st.counts || {}, card = function (l, v, cls) { return "<div class=\"kpi" + (cls ? " " + cls : "") + "\"><span>" + l + "</span><b>" + v + "</b></div>"; };
    var head = st.at
      ? "<b>Last checked " + esc(st.at) + "</b> against " + Number(st.rows || 0).toLocaleString() + " NTNs on the FBR Active Taxpayer List (" + esc(st.source || "") + ")."
      : "<b>Not checked yet.</b> The server downloads the list from FBR once a day.";
    var err = st.lastError && (!st.at || st.lastError.at > st.at)
      ? "<div class=\"panel\" style=\"border-left:4px solid #c8202f;padding:10px 14px;margin:10px 0\"><b>The last check failed (" + esc(st.lastError.at) + ").</b> " + esc(st.lastError.msg) + " Supplier statuses were left as they were.</div>" : "";
    var run = stepErr ? "<div class=\"panel\" style=\"border-left:4px solid #c8202f;padding:10px 14px;margin:10px 0\"><b>Reading the list your laptop sent stopped.</b> " + esc(stepErr) + " Send this to Claude.</div>"
      : stepping ? "<p><b>Reading the list your laptop sent.</b> Keep HSEC open (any screen) for a minute or two. " + esc(stepAt || "Starting…") + "</p>" + bar()
      : st.running ? "<p><b>A check is running on the server now.</b> It takes a few minutes; this page updates by itself.</p>" : "";
    var btn = st.admin && !st.laptop ? "<button class=\"btn\" id=\"fsAtlNow\"" + (st.running ? " disabled" : "") + ">Check now</button> " : "";
    var lap = st.admin ? "<div class=\"panel\" style=\"padding:10px 14px;margin:12px 0\"><b>Laptop download</b> " +
      (st.laptop ? "(set up; making a new script switches the old one off). " : "(not set up). ") +
      "FBR turns the hosting server away, so a laptop in Pakistan downloads the list once a day, the first time it is used, and sends it here. " +
      "<button class=\"btn\" id=\"fsAtlScript\">Download laptop script</button></div>" : "";
    var rows = [], none = [], bad = [], R = st.results || {}, V = {};
    ((Store.data && Store.data.vendors) || []).forEach(function (v) { V[v.id] = v; });
    Object.keys(R).forEach(function (id) {
      var r = R[id], v = V[id] || {};
      if (r.on === null) { var typed = r.ntn || v.ntn || ""; (typed ? bad : none).push(esc(r.name || v.name || id) + (typed ? " (<i>" + esc(typed) + "</i>)" : "")); return; }
      var rate = v.whtSec ? safe(function () { return whtFor(v); }, null) : null;
      rows.push([r.on ? 1 : 0, r.name || v.name || "", "<tr><td>" + esc(r.name || v.name || "") + "</td><td>" + esc(r.ntn) + "</td><td>" +
        (r.on ? "<span style=\"color:#0f997b;font-weight:600\">Filer</span>" : "<span style=\"color:#c8202f;font-weight:600\">Non-filer</span>") + "</td><td>" + esc(v.whtSec || "") + "</td><td class=\"num\">" +
        (rate === null || rate === undefined ? "" : rate + "%") + "</td></tr>"]);
    });
    rows.sort(function (a, b) { return a[0] - b[0] || String(a[1]).localeCompare(String(b[1])); });
    var table = rows.length ? "<h3>Suppliers</h3><div class=\"panel tw\"><table><thead><tr><th>Supplier</th><th>NTN / CNIC</th><th>FBR ATL</th><th>WHT section</th><th class=\"num\">WHT rate now</th></tr></thead><tbody>" +
      rows.map(function (r) { return r[2]; }).join("") + "</tbody></table></div>" : (st.results ? "" : "<p class=\"muted\">Supplier lines are shown to people who can edit HSEC.</p>");
    var miss = none.length ? "<div class=\"panel\" style=\"border-left:4px solid #d08a00;padding:10px 14px;margin:10px 0\"><b>" + none.length + " suppliers have no NTN or CNIC</b>, so they cannot be checked and keep their current status: " + none.join(", ") + ". Add the NTN on the supplier.</div>" : "";
    if (bad.length) miss += "<div class=\"panel\" style=\"border-left:4px solid #d08a00;padding:10px 14px;margin:10px 0\"><b>" + bad.length + " suppliers have an NTN that is not 7 digits (1234567 or 1234567-8) or a 13-digit CNIC</b>, so they cannot be checked: " + bad.join(", ") + ". Correct it on the supplier.</div>";
    return "<div data-fsatl>" + "<p>" + head + "</p>" + err + run +
      (st.at ? "<div class=\"kpis\">" + card("Filers (on the ATL)", c.filer || 0) + card("Non-filers", c.non || 0, c.non ? "warn" : "") + card("No NTN", c.none || 0, c.none ? "warn" : "") + card("Changed at the last check", c.changed || 0) + "</div>" : "") +
      "<div class=\"panel\" style=\"padding:10px 14px;margin:12px 0\"><b>Search the ATL</b> by NTN or, for a sole proprietor, CNIC: " +
      "<input id=\"fsAtlQ\" placeholder=\"1234567-8 or 35202-1234567-1\" style=\"width:220px\"> <button class=\"btn\" id=\"fsAtlFind\">Search</button>" +
      "<div id=\"fsAtlAns\" style=\"margin-top:6px\"></div></div>" +
      miss + table + "<p>" + btn + "</p>" + lap +
      "<p class=\"muted\">A supplier not found on the list is set to Non-filer, and its withholding rate becomes the section rate × the non-filer multiple in Setup › Tax rates. NTNs are matched on their first 7 digits; a CNIC on all 13.</p></div>";
  }

  function find() {
    var q = document.getElementById("fsAtlQ"), out = document.getElementById("fsAtlAns");
    if (!q || !out || !q.value.trim()) return;
    out.textContent = "Searching…";
    lookup(q.value.trim()).then(function (j) { out.innerHTML = said(j); });
  }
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
      if (nm && !nm.value.trim() && j.name) { nm.value = j.name; nm.dispatchEvent(new Event("input", { bubbles: true })); }
    });
  }
  document.addEventListener("change", function (e) { if (e.target && e.target.id === "f_ntn") formLookup(); }, true);
  document.addEventListener("focusout", function (e) { if (e.target && e.target.id === "f_ntn") formLookup(); }, true);
  new MutationObserver(function () {
    if (typeof F === "undefined" || !F || F.c !== "vendors") { lastQ = ""; return; }
    var el = document.getElementById("f_ntn");
    if (el && !document.getElementById("fsAtlHint") && el.value.trim()) formLookup(true);
  }).observe(document.documentElement, { childList: true, subtree: true });

  document.addEventListener("click", function (e) {
    if (e.target && e.target.closest && e.target.closest("#fsAtlFind")) { e.preventDefault(); find(); return; }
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
    done = true;
    // Starts the daily check on the server when it is due (the server ignores this otherwise), then reads the result.
    call("POST", {}).then(function () { setTimeout(load, 2000); });
    return true;
  }
  if (!safe(init, false)) { var n = 0, t = setInterval(function () { if (safe(init, false) || ++n > 1200) clearInterval(t); }, 250); }
})();
