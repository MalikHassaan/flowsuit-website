// Employee codes per company (hassan, 2026-12-16: "employee codes are not working properly, in HSEC there should be HSEC
// and employee id, JPL staff JPL and employee id and JSPL staff JSPL and employee id"). Codes are COMPANY-number:
// HSEC-12, JPL-7, JSPL-31. A new employee gets the next number of their company; the number can be typed (e.g. the
// staff number already in use: type 45 and it is saved as JPL-45). An ERP admin can change the old codes (EMP-12,
// EMP-HSEC-0003) to the new form in one go from the Employees list; the number part is kept.
(function () {
  /* global Store, S, V, toast */
  var safe = function (f, d) { try { return f(); } catch (e) { return d; } };
  var pre = function (ent) { return String(ent || "").replace(/[^A-Za-z0-9]/g, "").toUpperCase(); };
  var digits = function (code) { var m = String(code || "").match(/(\d+)\s*$/); return m ? m[1] : ""; };
  function emps() { return (Store.data && Store.data.employees) || []; }
  function next(ent, skipId) {
    var p = pre(ent), mx = 0;
    emps().forEach(function (e) { if (e.id === skipId || pre(e.entity) !== p) return; var d = digits(e.code); if (d && +d > mx) mx = +d; });
    return p + "-" + (mx + 1);
  }
  function taken(code, id) { var c = String(code).toUpperCase(); return emps().some(function (e) { return e.id !== id && String(e.code || "").toUpperCase() === c; }); }
  // the code this record should carry
  function codeFor(rec, isNew) {
    var p = pre(rec.entity); if (!p) return rec.code;
    var c = String(rec.code || "").trim().toUpperCase();
    if (!c) return next(rec.entity, rec.id);
    if (new RegExp("^" + p + "-\\d+$").test(c)) return c;
    if (/^\d+$/.test(c)) return p + "-" + String(+c);                               // typed staff number
    if (isNew && /^EMP-([A-Z0-9]+-)?\d+$/.test(c)) return next(rec.entity, rec.id);     // the app's own suggestion
    // moved to another company, or an old code made under another company (hassan, 2026-12-20: JPL payroll showed
    // EMP-HSEC-0038): give it this company's prefix, keeping the number when it is free
    var m = c.match(/^(?:EMP-)?([A-Z0-9]+)-(\d+)$/), cos = {};
    emps().forEach(function (e) { if (pre(e.entity)) cos[pre(e.entity)] = 1; });
    if (m && m[1] !== p && (cos[m[1]] || /^EMP-/.test(c))) { var k = p + "-" + String(+m[2]); return taken(k, rec.id) ? next(rec.entity, rec.id) : k; }
    return rec.code;                                                                  // anything else typed is kept
  }
  function hook() {
    if (typeof Store === "undefined" || typeof Store.save !== "function" || !Store.data || !Store.data.employees || typeof S === "undefined" || !S.employees) return false;
    if (Store.save.fsEmpCode) return true;
    var old = Store.save;
    Store.save = function (c, rec) {
      if (c === "employees" && rec && rec.entity && !rec.fsKeepCode) {
        var isNew = !rec.id || !emps().some(function (x) { return x.id === rec.id; });
        var want = codeFor(rec, isNew);
        if (want && taken(want, rec.id)) return Promise.reject(new Error("Code " + want + " is already used by another employee. Type a different number, or leave it blank for the next one."));
        rec.code = want;
      }
      if (rec) delete rec.fsKeepCode;
      return old.apply(this, arguments);
    };
    Store.save.fsEmpCode = 1;
    var f = (S.employees.fields || []).find(function (x) { return x.k === "code"; });
    if (f) { f.ro = 0; f.l = "Employee code"; f.hint = "Company and number, e.g. JPL-45. Leave blank for the next number, or type the staff number (45) and the company is added."; }
    return true;
  }
  // admin: change old codes to the company form
  function plan() {
    var out = [], seen = {};
    emps().forEach(function (e) { seen[String(e.code || "").toUpperCase()] = e.id; });
    emps().forEach(function (e) {
      var p = pre(e.entity), c = String(e.code || "").toUpperCase(), d = digits(c);
      if (!p || !d || new RegExp("^" + p + "-\\d+$").test(c)) return;
      var want = p + "-" + String(+d);
      if (seen[want] && seen[want] !== e.id) { out.push({ e: e, want: want, clash: true }); return; }
      seen[want] = e.id; out.push({ e: e, want: want });
    });
    return out;
  }
  var armed = 0;
  function button() {
    var row = document.querySelector("#main tr[data-edit=\"employees\"]"), panel = row && row.closest(".panel, .tw, table");
    var on = window.FS_ADMIN && panel && !document.getElementById("ov");
    var b = document.getElementById("fsEmpCodes");
    if (!on) { if (b) b.parentNode.remove(); return; }
    var P = plan(), ok = P.filter(function (x) { return !x.clash; }).length;
    if (!ok) { if (b) b.parentNode.remove(); return; }
    var txt = armed ? "Click again to change " + ok + " code" + (ok === 1 ? "" : "s") : "Change " + ok + " old code" + (ok === 1 ? "" : "s") + " to company form (e.g. EMP-12 → JPL-12)";
    if (!b || b.parentNode.nextElementSibling !== panel) {
      if (b) b.parentNode.remove();
      var w = document.createElement("div"); w.style.margin = "0 0 8px";
      b = document.createElement("button"); b.type = "button"; b.className = "btn sm"; b.id = "fsEmpCodes"; w.appendChild(b);
      panel.parentNode.insertBefore(w, panel);
    }
    if (b.textContent !== txt) b.textContent = txt;
  }
  document.addEventListener("click", function (e) {
    var b = e.target && e.target.closest && e.target.closest("#fsEmpCodes"); if (!b) return;
    e.preventDefault(); e.stopImmediatePropagation();
    if (!armed) { armed = 1; button(); setTimeout(function () { armed = 0; button(); }, 6000); return; }
    armed = 0; b.disabled = true;
    var P = plan(), done = 0, clash = P.filter(function (x) { return x.clash; }).length;
    (async function () {
      for (var i = 0; i < P.length; i++) {
        if (P[i].clash) continue;
        try { await Store.save("employees", Object.assign({}, P[i].e, { code: P[i].want, fsKeepCode: 1 })); done++; } catch (x) { clash++; }
      }
      if (typeof toast === "function") toast(done + " employee code" + (done === 1 ? "" : "s") + " changed" + (clash ? "; " + clash + " left as they were because the new code was already taken" : "") + ".");
      if (typeof window.render === "function") window.render();
    })();
  }, true);
  var due = false;
  function tick() { if (due) return; due = true; requestAnimationFrame(function () { due = false; safe(button, null); }); }
  var n = 0, t = setInterval(function () {
    if (safe(hook, false)) { clearInterval(t); if (typeof MutationObserver === "function") new MutationObserver(tick).observe(document.body, { childList: true, subtree: true }); tick(); }
    else if (++n > 200) clearInterval(t);
  }, 300);
})();
