// HR reports in the Reports module (hassan, 2026-12-20: "a complete salary report in the report module and all reports
// related to HR in a separate HR reporting head; if there are pending salaries, from which month the salary is pending,
// and the salary structure as well"). Three reports join the Reports list, with its usual From / To dates, Excel (CSV)
// and Print / PDF, and an "HR reports" card heads the All reports page with them and the existing payroll / HR screens:
//  * Salary report: every payslip of the payroll runs in the period: earnings, tax, deductions, net, paid, pending.
//  * Pending salaries: per employee, the net pay of posted payroll runs not yet paid, the months and since when.
//  * Salary structure: each employee's current monthly pay, component by component.
// Paid and in approval come from Payroll › Salary payments (FS_SALPAY in hsec-salpay.js). Shown only to people who can
// open Payroll (salaries are confidential).
(function () {
  /* global Store, V, MODS, RP_FN, RP_TABS, TAB_HOME, special, byEnt, empPay, PAYCOMP, coName, fdate, todayStr */
  var safe = function (f, d) { try { return f(); } catch (e) { return d; } };
  var num = function (x) { return +x || 0; };
  var esc = function (s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return "&#" + c.charCodeAt(0) + ";"; }); };
  var MN = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  var mon = function (m) { return /^\d{4}-\d{2}/.test(m || "") ? MN[+m.slice(5, 7) - 1] + " " + m.slice(0, 4) : (m || ""); };
  var C = function (l, n, f) { return { l: l, num: !!n, f: f }; };
  var D = function (c) { return (Store.data && Store.data[c]) || []; };
  var mine = function (c) { return safe(function () { return byEnt(D(c)); }, D(c)); };
  var co = function (x) { return safe(function () { return coName(x); }, x); };
  var rp = function () { return (V.rp = V.rp || {}); };
  var today = function () { return safe(todayStr, new Date().toISOString().slice(0, 10)); };
  var toM = function () { return String(rp().to || today()).slice(0, 7); };
  var fromM = function () { return String(rp().from || (toM().slice(0, 4) + "-01")).slice(0, 7); };
  function allowed() { var m = window.FS_MODS; return !Array.isArray(m) || m.indexOf("payroll") >= 0 || window.FS_ADMIN === true; }
  var empOf = function (id) { return D("employees").find(function (e) { return e.id === id; }) || {}; };
  var payType = function (id) { return empOf(id).payType === "Wages" ? "Wages" : "Salary"; };

  // every payroll run with payslips; posted ones carry what was paid
  function runsAll() { return mine("payroll").filter(function (r) { return (r.slips || []).length; }); }
  function posted() { return safe(function () { return window.FS_SALPAY.runs(); }, []); }
  function paidMap(run) { var m = {}; safe(function () { window.FS_SALPAY.rows(run).forEach(function (x) { m[x.emp] = x; }); }, null); return m; }
  function slipNums(x) {
    var earn = x.earn || {}, basic = num(earn.basic), allow = PAYCOMP.reduce(function (t, p) { return p[0] === "basic" ? t : t + num(earn[p[0]]); }, 0);
    var extra = num(x.ot) + (x.plus || []).reduce(function (t, p) { return t + num(p.amt); }, 0), gross = basic + allow + extra, net = Math.round(num(x.net)), tax = Math.round(num(x.tax));
    return { basic: basic, allow: allow, extra: extra, gross: gross, tax: tax, ded: Math.max(0, Math.round(gross) - net - tax), net: net };
  }
  function denied(title) { return { title: title, sub: "", cols: [C("")], rows: [], note: "This report shows salaries, so it needs access to Payroll. Ask an ERP admin." }; }

  function salaryReport() {
    if (!allowed()) return denied("Salary report");
    var f = fromM(), t = toM(), P = {}; posted().forEach(function (r) { P[r.id] = 1; });
    var rows = [], T = { gross: 0, tax: 0, ded: 0, net: 0, paid: 0, appr: 0, left: 0 }, people = {};
    runsAll().filter(function (r) { return r.month >= f && r.month <= t; }).sort(function (a, b) { return String(a.month).localeCompare(String(b.month)) || String(a.entity).localeCompare(String(b.entity)); }).forEach(function (r) {
      var pm = P[r.id] ? paidMap(r) : null;
      (r.slips || []).slice().sort(function (a, b) { return String(a.code || "").localeCompare(String(b.code || ""), undefined, { numeric: true }); }).forEach(function (x) {
        var s = slipNums(x), p = pm ? pm[x.emp] || { paid: 0, appr: 0, left: s.net } : null;
        var paid = p ? p.paid : 0, appr = p ? p.appr : 0, left = p ? p.left : s.net;
        var st = !p ? "Payroll not posted" : left <= 0 && !appr ? "Paid" : left <= 0 ? "In approval" : paid || appr ? "Part paid" : "Not paid";
        rows.push({ c: [mon(r.month), co(r.entity), x.code || "", x.name || "", x.dept || "", payType(x.emp), s.basic, s.allow, s.extra, s.gross, s.tax, s.ded, s.net, paid, appr, left, st] });
        T.gross += s.gross; T.tax += s.tax; T.ded += s.ded; T.net += s.net; T.paid += paid; T.appr += appr; T.left += left; people[x.emp] = 1;
      });
    });
    return { title: "Salary report", sub: mon(f) + " to " + mon(t) + " · every payslip of the payroll runs in these months",
      cols: [C("Month"), C("Company"), C("Code"), C("Employee"), C("Department"), C("Pay type"), C("Basic", 1), C("Allowances", 1), C("Overtime and other earnings", 1), C("Gross", 1), C("Income tax", 1), C("Other deductions", 1), C("Net salary", 1), C("Paid", 1), C("In approval", 1), C("Pending", 1), C("Status")],
      rows: rows, foot: ["Total", "", "", rows.length + " payslip(s)", "", "", "", "", "", T.gross, T.tax, T.ded, T.net, T.paid, T.appr, T.left, ""],
      kpis: [["Employees paid in the period", String(Object.keys(people).length)], ["Gross salaries", T.gross], ["Net salaries", T.net], ["Paid", T.paid], ["Still to pay", T.left]],
      note: "Paid and in approval come from Payroll › Salary payments. A salary paid with a voucher made by hand, outside Salary payments, still shows as pending here. Other deductions = EOBI, provident fund, loan recoveries and other deductions on the payslip." };
  }

  function pendingReport() {
    if (!allowed()) return denied("Pending salaries");
    var t = toM(), by = {};
    posted().filter(function (r) { return r.month <= t; }).forEach(function (r) {
      var pm = paidMap(r);
      (r.slips || []).forEach(function (x) {
        var p = pm[x.emp]; if (!p || (p.left <= 0 && !p.appr)) return;
        var k = r.entity + "|" + x.emp, o = by[k] || (by[k] = { code: x.code || "", name: x.name || "", dept: x.dept || "", ent: r.entity, months: [], left: 0, appr: 0 });
        if (p.left > 0) o.months.push(r.month); o.left += p.left; o.appr += p.appr;
      });
    });
    var now = new Date(today() + "T00:00:00");
    var rows = Object.keys(by).map(function (k) {
      var o = by[k]; o.months.sort();
      var since = o.months[0] || "", age = since ? (now.getFullYear() * 12 + now.getMonth()) - (+since.slice(0, 4) * 12 + +since.slice(5, 7) - 1) : 0;
      return { age: age, c: [o.code, o.name, co(o.ent), o.dept, o.months.length, since ? mon(since) : "", o.months.map(mon).join(", "), o.left, o.appr] };
    }).filter(function (r) { return r.c[7] > 0 || r.c[8] > 0; }).sort(function (a, b) { return b.age - a.age || b.c[7] - a.c[7]; });
    var tot = rows.reduce(function (s, r) { return s + r.c[7]; }, 0), ap = rows.reduce(function (s, r) { return s + r.c[8]; }, 0), old = rows.length ? rows[0].c[5] : "";
    return { title: "Pending salaries", sub: "Posted payroll runs up to " + mon(t) + " · net pay not yet paid",
      cols: [C("Code"), C("Employee"), C("Company"), C("Department"), C("Months pending", 1, "i"), C("Pending since"), C("Months"), C("Pending amount", 1), C("In approval", 1)],
      rows: rows.map(function (r) { return { c: r.c }; }), foot: ["Total", rows.length + " employee(s)", "", "", "", "", "", tot, ap],
      kpis: [["Employees with salary pending", String(rows.length)], ["Pending amount", tot], ["In approval", ap], ["Oldest pending month", old || "-"]],
      note: "A posted payroll run books every employee's net pay to Net salaries payable; Salary payments clears it person by person. What is pending here is the part of that payable still open, and Pending since is the oldest month not fully paid. Runs not yet posted are not counted (see Salary report)." };
  }

  function structureReport() {
    if (!allowed()) return denied("Salary structure");
    var keys = PAYCOMP.map(function (p) { return p[0]; }), T = { gross: 0 }; keys.forEach(function (k) { T[k] = 0; });
    var act = function (e) { return !/left|resign|inactive|terminat|former/i.test(e.status || ""); };
    var rows = mine("employees").filter(act).sort(function (a, b) { return String(a.entity || "").localeCompare(String(b.entity || "")) || String(a.code || "").localeCompare(String(b.code || ""), undefined, { numeric: true }); }).map(function (e) {
      var p = safe(function () { return empPay(e); }, { gross: num(e.grossSalary) });
      keys.forEach(function (k) { T[k] += Math.round(num(p[k])); }); T.gross += Math.round(num(p.gross));
      return { c: [e.code || "", e.name || "", co(e.entity), e.dept || "", e.designation || "", e.payType === "Wages" ? "Wages" : "Salary", e.joinDate ? safe(function () { return fdate(e.joinDate); }, e.joinDate) : ""].concat(keys.map(function (k) { return Math.round(num(p[k])); }), [Math.round(num(p.gross))]) };
    });
    return { title: "Salary structure", sub: "Current monthly pay of each active employee, from the employee records",
      cols: [C("Code"), C("Employee"), C("Company"), C("Department"), C("Designation"), C("Pay type"), C("Joined")].concat(PAYCOMP.map(function (p) { return C(p[1], 1); }), [C("Gross salary", 1)]),
      rows: rows, foot: ["Total", rows.length + " employee(s)", "", "", "", "", ""].concat(keys.map(function (k) { return T[k]; }), [T.gross]),
      kpis: [["Active employees", String(rows.length)], ["Monthly gross payroll", T.gross], ["On wages", String(rows.filter(function (r) { return r.c[5] === "Wages"; }).length)]],
      note: "Where an employee record has only a gross salary, the split into basic and allowances follows HR settings. Pay type Wages books the pay to the Wages account on the payroll voucher." };
  }

  var REPS = [["hrsal", "Salary report", salaryReport], ["hrpend", "Pending salaries", pendingReport], ["hrstruct", "Salary structure", structureReport]];
  function card() {
    var has = function (m, t) { return MODS[m] && (MODS[m].tabs || []).some(function (x) { return x[0] === t; }); };
    var lab = function (m, t) { return ((MODS[m].tabs || []).find(function (x) { return x[0] === t; }) || [])[1]; };
    var items = REPS.map(function (r) { return ["rpt", r[0], r[1]]; }).concat([["payroll", "salpay"], ["payroll", "preg"], ["payroll", "hcost"], ["h_rep", "hrrep"]].filter(function (x) { return has(x[0], x[1]); }));
    var w = window.FS_WAGES, setup = w && window.FS_ADMIN === true && !w.acc() ? '<li><button type="button" class="btn sm" id="fsWagesMk">Create the Wages account</button> <span class="muted">so Wages employees post apart from Salaries</span></li>' : "";
    return '<div class="card fs-hrcard"><h3>HR reports</h3><ul>' + items.map(function (x) { return '<li><a href="#' + x[0] + "/" + x[1] + '">' + esc(x[2] || lab(x[0], x[1])) + "</a></li>"; }).join("") + setup + "</ul></div>";
  }

  var hooked = false;
  function hook() {
    if (hooked) return true;
    if (typeof RP_FN === "undefined" || typeof MODS === "undefined" || !MODS.rpt || typeof special !== "function" || typeof Store === "undefined" || !Store.data) return false;
    hooked = true;
    if (!allowed()) return true;
    REPS.forEach(function (r) {
      RP_FN[r[0]] = r[2];
      if (!MODS.rpt.tabs.some(function (t) { return t[0] === r[0]; })) MODS.rpt.tabs.push([r[0], r[1]]);
      safe(function () { if (RP_TABS !== MODS.rpt.tabs && !RP_TABS.some(function (t) { return t[0] === r[0]; })) RP_TABS.push([r[0], r[1]]); }, null);
      safe(function () { TAB_HOME[r[0]] = "rpt"; }, null);
    });
    special = (function (old) { // eslint-disable-line no-global-assign
      return function (tab) {
        var h = old.apply(this, arguments);
        if (tab === "rpidx" && typeof h === "string" && h.indexOf('<div class="rpidx">') >= 0) h = h.replace('<div class="rpidx">', '<div class="rpidx">' + safe(card, ""));
        return h;
      };
    })(special);
    document.addEventListener("click", function (e) {
      var b = e.target && e.target.closest && e.target.closest("#fsWagesMk"); if (!b) return;
      e.preventDefault(); b.disabled = true;
      window.FS_WAGES.create().then(function (m) { safe(function () { toast(m); }); safe(function () { window.render(); }); })
        .catch(function (x) { b.disabled = false; safe(function () { toast("Could not create the account: " + (x.message || x)); }); });
    });
    var css = document.createElement("style");
    css.textContent = ".fs-hrcard{border-top:3px solid #1F6FB8}";
    document.head.appendChild(css);
    safe(function () { window.render(); }, null);
    return true;
  }
  (function wait(n) { if (safe(hook, false)) return; if (n < 600) setTimeout(function () { wait(n + 1); }, 200); })(0);
})();
