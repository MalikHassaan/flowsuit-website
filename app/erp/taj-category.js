// TAJ dashboard, Category-wise Breakdown (hassan, 2026-12-20: "a separate report in which they are segregated as
// Commercial, Residential and Files, showing sale value, received, balance, and monthly collection as per the selection").
// Orders: File = a file sector of Sector-wise Breakdown; otherwise Commercial when the order's property is commercial,
// else Residential. Sale / invoiced / received / balance are summed order by order, so they are exact, with each
// category's sectors listed under it. Monthly cash collection comes from the Receipt vs Applied export, which has
// sector and month but no order: file sectors go to File, Suspense to Un-applied Receipts, and a plot sector that has both
// residential and commercial orders is split by the sale value of each (an estimate, named under the table).
// Months: the months picked in the period filter, or January to the report month when no period is picked.
// taj_category_hooks() in taj-store.php wires it in; nothing changes unless every anchor is found once.
(function () {
  var FILES = ["Phase -1", "Phase -2", "Cosmos", "Cosmos-II", "Commercial Hub", "Blue Bell", "Lotus", "Lotus (Executive)", "Lavender", "Sun Flower"];
  var MN = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  var key = function (s) { return String(s || "").toLowerCase().replace(/[\s().-]+/g, ""); };
  var FKEY = {}; FILES.forEach(function (s) { FKEY[key(s)] = 1; });
  var CATS = ["Residential", "Commercial", "File"];
  var isCom = function (o) { return /commercial|^com$/i.test(o.property || "") && !/residential/i.test(o.property || ""); };
  var catOf = function (o) { return FKEY[key(o.sector)] ? "File" : isCom(o) ? "Commercial" : "Residential"; };
  var saleOf = function (o) { return o.inN ? +o.sales || 0 : +o.invoiced || 0; };
  var mlab = function (k) { return MN[k % 12] + " " + Math.floor(k / 12); };

  // m: orders after the page filters; heads: receipt heads after the page filters; all: every order (for the split
  // weights); sel: month keys picked in the period filter, or null.
  function build(m, heads, cut, cash, sel, all) {
    m = m || [];
    var zero = function () { return { n: 0, sale: 0, inv: 0, rec: 0, bal: 0 }; };
    var add = function (t, r) { Object.keys(t).forEach(function (f) { t[f] += r[f]; }); };
    var by = {}, tot = {}, grand = zero();
    CATS.forEach(function (c) { by[c] = {}; tot[c] = zero(); });
    m.forEach(function (o) {
      var c = catOf(o), s = o.sector || "(Blank)", r = by[c][s] || (by[c][s] = zero());
      var x = { n: 1, sale: saleOf(o), inv: +o.invoiced || 0, rec: +o.received || 0, bal: +o.balance || 0 };
      add(r, x); add(tot[c], x); add(grand, x);
    });
    var cells = function (a, b, r) { return [a, b, r.n, r.sale, r.inv, r.rec, r.bal, r.sale ? r.rec / r.sale : ""]; };
    var rows = [];
    CATS.forEach(function (c) {
      Object.keys(by[c]).sort(function (a, b) { return by[c][b].sale - by[c][a].sale; }).forEach(function (s) { rows.push({ cells: cells(s, c, by[c][s]), kind: "row", f: { sector: s } }); });
      rows.push({ cells: cells("Total " + c.toLowerCase(), "", tot[c]), kind: "sub" });
    });
    rows.push({ cells: cells("Grand total", "", grand), kind: "total" });
    var table = { cols: [{ label: "Sector", type: "text" }, { label: "Category", type: "text" }, { label: "No. of orders", type: "count" },
      { label: "Sale value", type: "money" }, { label: "Invoiced", type: "money" }, { label: "Received", type: "money" },
      { label: "Balance", type: "money" }, { label: "Received % of sale", type: "pct" }], rows: rows };

    // monthly cash collection by category
    var cur = cut.getFullYear() * 12 + cut.getMonth(), months = [];
    if (sel && sel.length) months = sel.slice(); else for (var k = cut.getFullYear() * 12; k <= cur; k++) months.push(k);
    var coll = null, mixed = {};
    if (heads && heads.length && cash && cash.length) {
      var w = {};
      (all || m).forEach(function (o) { var kk = key(o.sector); if (!kk || FKEY[kk]) return; (w[kk] = w[kk] || { r: 0, c: 0 })[isCom(o) ? "c" : "r"] += saleOf(o) || 1; });
      var inM = {}; months.forEach(function (k) { inM[k] = { Residential: 0, Commercial: 0, File: 0, U: 0 }; });
      heads.forEach(function (h) {
        var b = inM[h.month]; if (!b || cash.indexOf(h.head) < 0) return;
        var kk = key(h.sector), a = +h.amount || 0;
        if (kk === "suspense" || /un-?applied/i.test(h.sector || "")) b.U += a;
        else if (FKEY[kk]) b.File += a;
        else { var x = w[kk], cs = x && x.r + x.c ? x.c / (x.r + x.c) : 0; if (cs > 0 && cs < 1) mixed[h.sector] = 1; b.Commercial += a * cs; b.Residential += a * (1 - cs); }
      });
      var T = { Residential: 0, Commercial: 0, File: 0, U: 0 }, crow = [];
      months.forEach(function (k) {
        var b = inM[k], r = CATS.map(function (c) { return Math.round(b[c]); }), u = Math.round(b.U), t = r[0] + r[1] + r[2] + u;
        CATS.forEach(function (c, i) { T[c] += r[i]; }); T.U += u;
        crow.push({ cells: [mlab(k)].concat(r, [u, t]), kind: "row" });
      });
      var gt = T.Residential + T.Commercial + T.File + T.U;
      crow.push({ cells: ["Total"].concat(CATS.map(function (c) { return T[c]; }), [T.U, gt]), kind: "total" });
      crow.push({ cells: ["Share"].concat(CATS.map(function (c) { return gt ? T[c] / gt : ""; }), [gt ? T.U / gt : "", gt ? 1 : ""]), kind: "sub", pct: true });
      coll = { cols: [{ label: "Month", type: "text" }].concat(CATS.map(function (c) { return { label: c, type: "count" }; }), [{ label: "Un-applied Receipts", type: "count" }, { label: "Total", type: "count" }]),
        rows: crow.slice(0, -1), total: T, grand: gt, share: crow[crow.length - 1] };
    }
    var span = months.length ? (months.length === 1 ? mlab(months[0]) : mlab(months[0]) + " to " + mlab(months[months.length - 1])) : "";
    return { table: table, tot: tot, grand: grand, coll: coll, mixed: Object.keys(mixed).sort(), span: span, picked: !!(sel && sel.length) };
  }

  function kpis(X, h) {
    if (!X) return [];
    var k = function (c, hero) { var t = X.tot[c]; return { l: c + " balance", v: h.money(t.bal), s: h.nf.format(t.n) + (t.n === 1 ? " order · " : " orders · ") + (t.sale ? (t.rec / t.sale * 100).toFixed(1) + "% received" : "-"), hero: hero }; };
    return [k("Residential", true), k("Commercial"), k("File"),
      { l: "Cash collection, " + (X.span || "-"), v: X.coll ? h.money(X.coll.grand) : "-", s: "Receipt vs Applied, cash banks" }];
  }

  function html(X, h) {
    if (!X) return '<p class="callout">This report did not load. Close the tab, open TAJ again and press Ctrl + F5.</p>';
    return h.kp + '<div class="fs-secw fs-cat">' +
      h.card("Category-wise breakdown", h.table(X.table), "Files = the file sectors of Sector-wise Breakdown; other orders are Commercial when their property is commercial, else Residential. Sale, invoiced, received and balance in millions (M), order by order. Received % = received ÷ sale.") +
      h.card("Monthly cash collection by category, " + X.span, X.coll ? h.table({ cols: X.coll.cols, rows: X.coll.rows }) : '<p class="callout">Upload the Receipt vs Applied export under Data sources to see the monthly collection.</p>',
        "Cash = receipts in the cash banks (Receipt vs Applied export), full rupees. " + (X.picked ? "Months = the months picked in the period filter." : "January to the report month; pick months in the period filter to change them.") +
        (X.mixed.length ? " " + X.mixed.join(", ") + (X.mixed.length > 1 ? " have" : " has") + " both residential and commercial orders; that export has no order numbers, so their cash is split by the sale value of each, an estimate." : "")) + "</div>";
  }

  // tick the new page once in a saved "ticked reports" list (Export PDF > Choose dashboards, Present > Ticked)
  try {
    var ps = JSON.parse(localStorage.getItem("taj-pdf3") || "null");
    if (Array.isArray(ps) && ps.indexOf("catwise") < 0 && !localStorage.getItem("taj-cat-ticked")) { ps.splice(ps.indexOf("secwise") + 1 || ps.length, 0, "catwise"); localStorage.setItem("taj-pdf3", JSON.stringify(ps)); }
    localStorage.setItem("taj-cat-ticked", "1");
  } catch (e) { /* storage blocked */ }

  window.FS_CAT = { build: build, kpis: kpis, html: html };
})();
