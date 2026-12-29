// TAJ dashboard, Collection Forecast (hassan, 2026-12-29: "there is no forecasting module; in Paid Percentage there are
// plan completion dates, need to forecast accordingly, sector wise and month wise").
// Per order: Overdue now = invoiced - received (billed instalments not yet paid, as on the report date).
// Still to bill = sale value - received - overdue, spread in equal monthly parts from the month after the report date
// to the month the payment plan ends (PlanCompletionDate of the No. of Installments export). A plan that has already
// ended but still has an unbilled part puts it all in the first month. The exports carry no instalment schedule, so
// equal monthly parts is an assumption (said under the tables). Surcharges are left out.
// taj_forecast_hooks() in taj-store.php wires it in; nothing changes unless every anchor is found once.
window.FS_FC = (function () {
  var MN = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  var lab = function (k) { return MN[k % 12] + " " + Math.floor(k / 12); };
  var mk = function (d) { return d.getFullYear() * 12 + d.getMonth(); };

  function build(list, cut) {
    if (!cut || !list) return null;
    var k0 = mk(cut) + 1, k12 = k0 + 11, sec = {}, years = {}, last = 0, onPlan = 0;
    var S = function (s) { return sec[s] || (sec[s] = { od: 0, m: {}, y: {}, fut: 0, n: 0, end: 0 }); };
    list.forEach(function (o) {
      if (!o.inP) return; // no Paid Percentage row: invoiced and received unknown
      var sale = o.inN ? +o.sales || 0 : +o.invoiced || 0, rec = +o.received || 0, od = Math.max(0, (+o.invoiced || 0) - rec);
      var fut = Math.max(0, sale - rec - od), x = S(o.sector);
      x.od += od;
      if (fut < 1) return;
      var pk = o.plan ? mk(o.plan) : k0, n = Math.max(1, pk - k0 + 1), part = fut / n;
      x.fut += fut; x.n++; onPlan++; if (pk > x.end) x.end = pk; if (pk > last) last = pk;
      for (var k = k0; k < k0 + n; k++) {
        if (k <= k12) x.m[k] = (x.m[k] || 0) + part;
        var y = Math.floor(k / 12); x.y[y] = (x.y[y] || 0) + part; years[y] = 1;
      }
    });
    // sectors with nothing left to bill go into one "overdue only" row, so the tables stay short enough to print large
    // (hassan, 2026-12-29: "values are so small, adjust the page")
    var OTH = "Other sectors (overdue only)", oth = { od: 0, m: {}, y: {}, fut: 0, n: 0, end: 0 };
    Object.keys(sec).forEach(function (s) { if (sec[s].fut < 1) { oth.od += sec[s].od; delete sec[s]; } });
    var names = Object.keys(sec).sort();
    if (oth.od >= 1) { sec[OTH] = oth; names.push(OTH); }
    var YS = Object.keys(years).map(Number).sort(function (a, b) { return a - b; });
    var months = []; for (var k = k0; k <= k12; k++) months.push(k);
    var R = Math.round, add = function (a, b) { return a.map(function (v, i) { return (typeof v === "number" ? v : 0) + (typeof b[i] === "number" ? b[i] : 0); }); };
    var yLab = function (y) { var a = Math.max(k0, y * 12), b = y * 12 + 11; return a === y * 12 ? String(y) : lab(a) + " to " + lab(b); };

    // next 12 months: sectors down, months across
    var mCols = [{ label: "Sector", type: "text" }, { label: "Overdue now", type: "money" }].concat(months.map(function (k) { return { label: lab(k), type: "money" }; }))
      .concat([{ label: "Next 12 months", type: "money" }, { label: "Total incl. overdue", type: "money" }]);
    var mT = null, mRows = names.map(function (s) {
      var x = sec[s], c = months.map(function (k) { return R(x.m[k] || 0); }), t = c.reduce(function (a, v) { return a + v; }, 0);
      var cells = [R(x.od)].concat(c, [t, R(x.od) + t]); mT = mT ? add(mT, cells) : cells;
      return s === OTH ? { cells: [s].concat(cells), kind: "row" } : { cells: [s].concat(cells), kind: "row", f: { sector: s } };
    });
    mRows.push({ cells: ["Total"].concat(mT || mCols.slice(1).map(function () { return 0; })), kind: "total" });

    // whole plan: sectors down, years across
    var yCols = [{ label: "Sector", type: "text" }, { label: "Orders still on plan", type: "count" }, { label: "Overdue now", type: "money" }]
      .concat(YS.map(function (y) { return { label: yLab(y), type: "money" }; }))
      .concat([{ label: "Still to bill", type: "money" }, { label: "Total to collect", type: "money" }, { label: "Last plan ends", type: "text" }]);
    var yT = null, yRows = names.map(function (s) {
      var x = sec[s], c = YS.map(function (y) { return R(x.y[y] || 0); });
      var cells = [x.n, R(x.od)].concat(c, [R(x.fut), R(x.od + x.fut)]); yT = yT ? add(yT, cells) : cells;
      var row = { cells: [s].concat(cells, [x.end ? lab(x.end) : ""]), kind: "row" }; if (s !== OTH) row.f = { sector: s }; return row;
    });
    yRows.push({ cells: ["Total"].concat(yT || yCols.slice(1, -1).map(function () { return 0; }), [last ? lab(last) : ""]), kind: "total" });

    var mt = mT || [], yt = yT || [];
    return { from: lab(k0), to: lab(k12), months: months.map(lab), monthTot: mt.slice(1, 13), overdue: mt[0] || 0, next12: mt[13] || 0,
      fut: yt[YS.length + 2] || 0, all: yt[YS.length + 3] || 0, onPlan: onPlan, last: last ? lab(last) : "-",
      month: { cols: mCols, rows: mRows }, year: { cols: yCols, rows: yRows } };
  }

  function kpis(X, h) {
    if (!X) return [];
    return [{ l: "Total to collect", v: h.money(X.all), s: "overdue + still to bill", hero: true },
      { l: "Overdue now", v: h.money(X.overdue), s: "billed, not received" },
      { l: "Next month (" + X.from + ")", v: h.money(X.monthTot[0] || 0), s: "scheduled" },
      { l: "Next 12 months", v: h.money(X.next12), s: X.from + " to " + X.to },
      { l: "Orders still on plan", v: h.nf.format(X.onPlan), s: "last plan ends " + X.last }];
  }

  var NOTE = "Scheduled = sale value not yet billed, spread in equal monthly parts up to each order's plan completion date. Overdue now = billed but not received; when it will be paid cannot be forecast from the exports. Surcharges not included.";

  function html(X, h) {
    if (!X) return '<p class="callout">This report did not load. Close the tab, open TAJ again and press Ctrl + F5.</p>';
    // no chart (hassan, 2026-12-29: "remove the graphs")
    return h.kp + h.card("Month-wise forecast by sector, next 12 months", h.table(X.month), "Click a sector to filter") +
      h.card("Year-wise forecast by sector, to the end of every plan", h.table(X.year), "Click a sector to filter") +
      '<p class="note">' + NOTE + "</p>";
  }

  // tick the new page once in a saved "ticked reports" list (Export PDF > Choose dashboards, Present > Ticked)
  try {
    var ps = JSON.parse(localStorage.getItem("taj-pdf3") || "null");
    if (Array.isArray(ps) && ps.indexOf("forecast") < 0 && !localStorage.getItem("taj-fc-ticked")) { ps.splice(ps.indexOf("plan") + 1 || ps.length, 0, "forecast"); localStorage.setItem("taj-pdf3", JSON.stringify(ps)); }
    localStorage.setItem("taj-fc-ticked", "1");
  } catch (e) { /* storage blocked */ }

  return { build: build, kpis: kpis, html: html, note: NOTE };
})();
