// Salaries and wages as two accounts (hassan, 2026-12-20: "in COA use Salary and wages as separate account and same
// should be shown in Financial report as well"). Each employee gets a "Pay type": Salary (monthly staff, the default)
// or Wages (workers on wages). On the payroll voucher the pay of Wages employees whose department posts to the
// general salaries account (Posting profiles › salaries, 610101) goes to the "Wages" account instead; departments
// charged to cost of sales (installation, service) keep their own accounts. The Wages account is an ordinary account in
// the chart of accounts, so the trial balance, P&L and notes show it on its own line. An ERP admin creates it once with
// the button on Reports › Salary structure (FS_WAGES.create), which also renames "Salaries and wages" to "Salaries".
// Runs before hsec-payone.js, so its one-line-per-account merge comes after this split.
(function () {
  /* global Store, S, payrollLines, deptSalAcc, ppCode, PAYCOMP, toast, render */
  var safe = function (f, d) { try { return f(); } catch (e) { return d; } };
  var num = function (x) { return +x || 0; };
  var accs = function () { return (Store.data && Store.data.accounts) || []; };
  function wagesAcc() {
    return accs().find(function (a) { return /^wages$/i.test(String(a.name || "").trim()) && a.posting !== "Header" && a.hidden !== "Yes"; }) || null;
  }
  function isWages(id) { var e = ((Store.data && Store.data.employees) || []).find(function (x) { return x.id === id; }); return !!(e && e.payType === "Wages"); }

  // move the regular pay of Wages employees from the salaries account line to the Wages account
  function split(r, ls) {
    var W = wagesAcc(); if (!W || !r || !(r.slips || []).length) return ls;
    var sal = ppCode("salaries"), by = {};
    r.slips.forEach(function (x) {
      if (!isWages(x.emp) || deptSalAcc(x.dept) !== sal) return;
      var reg = PAYCOMP.reduce(function (t, p) { return t + num((x.earn || {})[p[0]]); }, 0) + num(x.ot);
      if (reg) by[x.dept || ""] = (by[x.dept || ""] || 0) + reg;
    });
    var out = ls.map(function (l) { return Object.assign({}, l); });
    Object.keys(by).forEach(function (d) {
      var a = Math.round(by[d]);
      var l = out.find(function (y) { return y.code === sal && num(y.debit) > 0 && (y.dept || "") === d; }) || out.find(function (y) { return y.code === sal && num(y.debit) > 0; });
      if (!l || !a) return;
      var take = Math.min(a, Math.round(num(l.debit)));
      l.debit = Math.round(num(l.debit)) - take;
      var w = out.find(function (y) { return y.account === W.id && (y.dept || "") === (l.dept || ""); });
      if (!w) { w = { account: W.id, code: W.code, debit: 0, credit: 0, desc: "Wages" }; if (l.dept) w.dept = l.dept; out.splice(out.indexOf(l) + 1, 0, w); }
      w.debit = Math.round(num(w.debit)) + take;
    });
    return out.filter(function (l) { return num(l.debit) || num(l.credit); });
  }

  // admin: create the Wages account next to the salaries account, and call that one "Salaries"
  async function create() {
    if (wagesAcc()) return "The Wages account already exists.";
    var sal = accs().find(function (a) { return a.code === ppCode("salaries"); });
    if (!sal) throw new Error("The salaries account " + ppCode("salaries") + " is not in the chart of accounts.");
    var pre = String(sal.code).slice(0, 4), used = {}, code = "";
    accs().forEach(function (a) { used[a.code] = 1; });
    for (var i = 1; i < 100 && !code; i++) { var c = pre + ("0" + i).slice(-2); if (!used[c]) code = c; }
    if (!code) throw new Error("No free code left under " + pre + ".");
    var rec = Object.assign({}, sal, { code: code, name: "Wages" });
    delete rec.id; delete rec.ver; delete rec.updated_at; delete rec.updated_by; delete rec.created_at;
    await Store.save("accounts", rec);
    if (/salar(y|ies)\s*(and|&)\s*wages/i.test(sal.name || "")) await Store.save("accounts", Object.assign({}, sal, { name: "Salaries" }));
    return "Wages account " + code + " created" + (/salar(y|ies)\s*(and|&)\s*wages/i.test(sal.name || "") ? "; " + sal.code + " is now called Salaries" : "") + ".";
  }
  window.FS_WAGES = { acc: wagesAcc, create: create, isWages: isWages, count: function () { return ((Store.data && Store.data.employees) || []).filter(function (e) { return e.payType === "Wages"; }).length; } };

  var fieldDone = false, wrapDone = false;
  var t = setInterval(function () {
    if (!fieldDone && typeof S !== "undefined" && S.employees && Array.isArray(S.employees.fields)) {
      var F = S.employees.fields;
      if (!F.some(function (f) { return f.k === "payType"; })) {
        var at = F.findIndex(function (f) { return f.k === "designation"; });
        F.splice(at < 0 ? F.length : at + 1, 0, { k: "payType", l: "Pay type", t: "select", o: ["Salary", "Wages"], hint: "Wages: the monthly pay is booked to the Wages account instead of Salaries." });
      }
      fieldDone = true;
    }
    if (!wrapDone && typeof payrollLines === "function") {
      if (!payrollLines.fsWages) {
        var old = payrollLines;
        payrollLines = function (r) { var ls = old.apply(this, arguments); return safe(function () { return split(r, ls); }, ls); }; // eslint-disable-line no-global-assign
        payrollLines.fsWages = 1;
      }
      wrapDone = true;
    }
    if (fieldDone && wrapDone) clearInterval(t);
  }, 300);
  setTimeout(function () { clearInterval(t); }, 90000);
})();
