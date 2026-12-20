// TAJ dashboard, Category-wise Breakdown (hassan, 2026-12-20: "a separate report in which they are segregated as
// Commercial, Residential and Files, showing sale value, received, balance, and monthly collection as per the selection").
// Orders: File = a file sector of Sector-wise Breakdown; otherwise the order's own property type (Residential, Villas,
// Commercial, Residential Apartments, ... as in the Paid Percentage export; hassan 2026-12-20: "add villas as well, add
// all categories"). Sale / invoiced / received / balance are summed order by order, so they are exact, with each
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
  var ORDER = ["Residential", "Villas", "Commercial", "Residential Apartments", "Residential + Commercial Apartments"];
  var propOf = function (o) { var p = String(o.property || "").trim(); return !p || p === "(Blank)" ? "(Blank)" : p === "Res" ? "Residential" : p === "Com" ? "Commercial" : p; };
  var catOf = function (o) { return FKEY[key(o.sector)] ? "File" : propOf(o); };
  // categories present: the known types first, any other type next, then File, then (Blank)
  var catList = function (seen) {
    var out = ORDER.filter(function (c) { return seen[c]; });
    Object.keys(seen).sort().forEach(function (c) { if (out.indexOf(c) < 0 && c !== "File" && c !== "(Blank)") out.push(c); });
    if (seen.File) out.push("File"); if (seen["(Blank)"]) out.push("(Blank)");
    return out.length ? out : ["Residential", "File"];
  };
  var saleOf = function (o) { return o.inN ? +o.sales || 0 : +o.invoiced || 0; };
  var mlab = function (k) { return MN[k % 12] + " " + Math.floor(k / 12); };

  // m: orders after the page filters; heads: receipt heads after the page filters; all: every order (for the split
  // weights); sel: month keys picked in the period filter, or null.
  function build(m, heads, cut, cash, sel, all) {
    m = m || [];
    var zero = function () { return { n: 0, sale: 0, inv: 0, rec: 0, bal: 0 }; };
    var add = function (t, r) { Object.keys(t).forEach(function (f) { t[f] += r[f]; }); };
    var by = {}, tot = {}, grand = zero(), seen = {};
    m.forEach(function (o) { seen[catOf(o)] = 1; });
    var CATS = catList(seen);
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
      // split weights per plot sector: sale value of each category's orders in it (all orders, not only the filtered ones)
      var w = {};
      (all || m).forEach(function (o) { var kk = key(o.sector); if (!kk || FKEY[kk]) return; var c = catOf(o), x = w[kk] || (w[kk] = {}); x[c] = (x[c] || 0) + (saleOf(o) || 1); });
      var blank = function () { var b = { U: 0 }; CATS.forEach(function (c) { b[c] = 0; }); return b; };
      var inM = {}; months.forEach(function (k) { inM[k] = blank(); });
      heads.forEach(function (h) {
        var b = inM[h.month]; if (!b || cash.indexOf(h.head) < 0) return;
        var kk = key(h.sector), a = +h.amount || 0;
        if (kk === "suspense" || /un-?applied/i.test(h.sector || "")) { b.U += a; return; }
        if (FKEY[kk]) { b.File = (b.File || 0) + a; return; }
        var x = w[kk], ks = x ? Object.keys(x) : [], sw = ks.reduce(function (t, c) { return t + x[c]; }, 0);
        if (!sw) { b.Residential = (b.Residential || 0) + a; return; } // a sector with no orders: residential
        if (ks.length > 1) mixed[h.sector] = 1;
        ks.forEach(function (c) { b[c] = (b[c] || 0) + a * x[c] / sw; });
      });
      // a category that only has collection (its orders are filtered out) still gets a column
      months.forEach(function (k) { Object.keys(inM[k]).forEach(function (c) { if (c !== "U" && CATS.indexOf(c) < 0 && inM[k][c]) CATS.splice(CATS.indexOf("File") < 0 ? CATS.length : CATS.indexOf("File"), 0, c); }); });
      var T = blank(), crow = [];
      months.forEach(function (k) {
        var b = inM[k], r = CATS.map(function (c) { return Math.round(b[c] || 0); }), u = Math.round(b.U), t = r.reduce(function (q, v) { return q + v; }, 0) + u;
        CATS.forEach(function (c, i) { T[c] = (T[c] || 0) + r[i]; }); T.U += u;
        crow.push({ cells: [mlab(k)].concat(r, [u, t]), kind: "row" });
      });
      var gt = CATS.reduce(function (q, c) { return q + (T[c] || 0); }, 0) + T.U;
      crow.push({ cells: ["Total"].concat(CATS.map(function (c) { return T[c]; }), [T.U, gt]), kind: "total" });
      crow.push({ cells: ["Share"].concat(CATS.map(function (c) { return gt ? T[c] / gt : ""; }), [gt ? T.U / gt : "", gt ? 1 : ""]), kind: "sub", pct: true });
      coll = { cols: [{ label: "Month", type: "text" }].concat(CATS.map(function (c) { return { label: c, type: "count" }; }), [{ label: "Un-applied Receipts", type: "count" }, { label: "Total", type: "count" }]),
        rows: crow.slice(0, -1), total: T, grand: gt, share: crow[crow.length - 1] };
    }
    var span = months.length ? (months.length === 1 ? mlab(months[0]) : mlab(months[0]) + " to " + mlab(months[months.length - 1])) : "";
    return { cats: CATS, table: table, tot: tot, grand: grand, coll: coll, mixed: Object.keys(mixed).sort(), span: span, picked: !!(sel && sel.length) };
  }

  function kpis(X, h) {
    if (!X) return [];
    var k = function (c, hero) { var t = X.tot[c] || { n: 0, sale: 0, rec: 0, bal: 0 }; return { l: c + " balance", v: h.money(t.bal), s: h.nf.format(t.n) + (t.n === 1 ? " order · " : " orders · ") + (t.sale ? (t.rec / t.sale * 100).toFixed(1) + "% received" : "-"), hero: hero }; };
    var top = X.cats.filter(function (c) { return X.tot[c] && X.tot[c].n; }).sort(function (a, b) { return X.tot[b].bal - X.tot[a].bal; }).slice(0, 3);
    return top.map(function (c, i) { return k(c, !i); }).concat([
      { l: "Cash collection, " + (X.span || "-"), v: X.coll ? h.money(X.coll.grand) : "-", s: "Receipt vs Applied, cash banks" }]);
  }

  function html(X, h) {
    if (!X) return '<p class="callout">This report did not load. Close the tab, open TAJ again and press Ctrl + F5.</p>';
    return h.kp + '<div class="fs-secw fs-cat">' +
      h.card("Category-wise breakdown", h.table(X.table), "Files = the file sectors of Sector-wise Breakdown (villas or shops in a file sector count as File); other orders go by their property type in the Paid Percentage export. Sale, invoiced, received and balance in millions (M), order by order. Received % = received ÷ sale.") +
      h.card("Monthly cash collection by category, " + X.span, X.coll ? h.table({ cols: X.coll.cols, rows: X.coll.rows }) : '<p class="callout">Upload the Receipt vs Applied export under Data sources to see the monthly collection.</p>',
        "Cash = receipts in the cash banks (Receipt vs Applied export), full rupees. " + (X.picked ? "Months = the months picked in the period filter." : "January to the report month; pick months in the period filter to change them.") +
        (X.mixed.length ? " " + X.mixed.join(", ") + (X.mixed.length > 1 ? " have" : " has") + " orders of more than one category; that export has no order numbers, so their cash is split by the sale value of each, an estimate." : "")) + "</div>";
  }

  // tick the new page once in a saved "ticked reports" list (Export PDF > Choose dashboards, Present > Ticked)
  try {
    var ps = JSON.parse(localStorage.getItem("taj-pdf3") || "null");
    if (Array.isArray(ps) && ps.indexOf("catwise") < 0 && !localStorage.getItem("taj-cat-ticked")) { ps.splice(ps.indexOf("secwise") + 1 || ps.length, 0, "catwise"); localStorage.setItem("taj-pdf3", JSON.stringify(ps)); }
    localStorage.setItem("taj-cat-ticked", "1");
  } catch (e) { /* storage blocked */ }

  window.FS_CAT = { build: build, kpis: kpis, html: html };
})();
