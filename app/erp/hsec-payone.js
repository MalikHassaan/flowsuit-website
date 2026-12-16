// Payroll voucher: one line per account (hassan, 2026-12-16: "why are salaries divided into three entries ... there
// should be one entry of salary and wages and respective to that, all other as well"). The app wrote one line per
// account AND department (Salaries 593,400 Finance + 525,000 Operations + ...). Lines are now merged per account; the
// department split is kept in the line description so the cost per department can still be read off the voucher.
(function () {
  /* global payrollLines */
  var num = function (x) { return +x || 0; };
  var fmt = function (v) { return Math.round(v).toLocaleString("en-US"); };
  function merge(ls) {
    var by = {}, order = [];
    (ls || []).forEach(function (l) {
      var k = l.account || l.code; if (!by[k]) { by[k] = { l: Object.assign({}, l), net: 0, depts: {}, descs: [] }; order.push(k); }
      var g = by[k], v = num(l.debit) - num(l.credit); g.net += v;
      if (l.dept) g.depts[l.dept] = (g.depts[l.dept] || 0) + v;
      if (l.desc && g.descs.indexOf(l.desc) < 0) g.descs.push(l.desc);
    });
    return order.map(function (k) {
      var g = by[k], o = g.l, net = Math.round(g.net), ds = Object.keys(g.depts).filter(function (d) { return Math.round(g.depts[d]); });
      delete o.dept; o.debit = net > 0 ? net : 0; o.credit = net < 0 ? -net : 0;
      o.desc = g.descs.join(", ") + (ds.length > 1 ? " (" + ds.map(function (d) { return d + " " + fmt(Math.abs(g.depts[d])); }).join("; ") + ")" : "");
      if (ds.length === 1) o.dept = ds[0];
      return o;
    }).filter(function (o) { return o.debit || o.credit; });
  }
  var n = 0, t = setInterval(function () {
    if (typeof payrollLines === "function" && !payrollLines.fsOne) {
      var old = payrollLines;
      payrollLines = function () { return merge(old.apply(this, arguments)); }; // eslint-disable-line no-global-assign
      payrollLines.fsOne = 1; clearInterval(t);
    } else if (++n > 200) clearInterval(t);
  }, 300);
})();
