// Monthly sales for the current year on the Sales Trend page (hassan, 2026-12-23: "need monthly of current year only").
// Same orders and rule as the app's "Sales by quarter and sector" (sale value of orders booked, by booking date), one
// row per month from January to the report month, sectors across. Wired in by taj_salesmon_hooks in taj-store.php.
window.FS_SMON = (function () {
  var MN = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  function build(list, rd) {
    if (!rd || !list) return null;
    var y = rd.getFullYear();
    var d = list.filter(function (o) { return o.inN && o.booking && o.booking.getFullYear() === y && o.booking <= rd; });
    var sectors = Array.from(new Set(d.filter(function (o) { return o.sales; }).map(function (o) { return o.sector; }))).sort();
    var add = function (l) {
      var c = sectors.map(function (s) { var v = 0; l.forEach(function (o) { if (o.sector === s) v += +o.sales || 0; }); return v || null; });
      var t = 0; l.forEach(function (o) { t += +o.sales || 0; }); c.push(t); return c;
    };
    var t = { cols: [{ label: "Month", type: "text" }].concat(sectors.map(function (s) { return { label: s, type: "money", f: { sector: s } }; })).concat([{ label: "Total", type: "money" }]), rows: [] };
    for (var m = 0; m <= rd.getMonth(); m++) {
      t.rows.push({ cells: [MN[m] + " " + y].concat(add(d.filter(function (o) { return o.booking.getMonth() === m; }))), kind: "row" });
    }
    t.rows.push({ cells: ["Total " + y].concat(add(d)), kind: "total" });
    return { year: y, table: t };
  }
  return { build: build };
})();
