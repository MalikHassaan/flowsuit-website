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
  // villas are Villas wherever they are, Sun Flower included (hassan, 2026-12-20: "add sunflower villas in villas")
  var UA = "Un-applied Receipts", isUA = function (sec) { return key(sec) === "suspense" || /un-?applied/i.test(sec || ""); };
  var catOf = function (o) { if (isUA(o.sector)) return UA; var p = propOf(o); return p === "Villas" ? p : FKEY[key(o.sector)] ? "File" : p; };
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
    var tot = {}, grand = zero(), seen = {};
    m.forEach(function (o) { var c = catOf(o); if (c !== UA) seen[c] = 1; });
    var CATS = catList(seen);
    tot[UA] = zero();
    CATS.forEach(function (c) { tot[c] = zero(); });
    m.forEach(function (o) {
      var x = { n: 1, sale: saleOf(o), inv: +o.invoiced || 0, rec: +o.received || 0, bal: +o.balance || 0 };
      add(tot[catOf(o)], x); add(grand, x);
    });
    // categories only, no sector detail (hassan, 2026-12-20: "just need the categories not the detail")
    // monthly cash collection by category
    var cur = cut.getFullYear() * 12 + cut.getMonth(), months = [];
    if (sel && sel.length) months = sel.slice(); else for (var k = cut.getFullYear() * 12; k <= cur; k++) months.push(k);
    var coll = null, mixed = {}, prev = cur - 1, pc = {}, cc = {};
    if (heads && heads.length && cash && cash.length) {
      // split weights per plot sector: sale value of each category's orders in it (all orders, not only the filtered ones)
      var w = {};
      (all || m).forEach(function (o) { var kk = key(o.sector); if (!kk || isUA(o.sector)) return; var c = catOf(o), x = w[kk] || (w[kk] = {}); x[c] = (x[c] || 0) + (saleOf(o) || 1); });
      var blank = function () { var b = { U: 0 }; CATS.forEach(function (c) { b[c] = 0; }); return b; };
      var inM = {}; months.concat([prev, cur]).forEach(function (k) { inM[k] = inM[k] || blank(); });
      heads.forEach(function (h) {
        var b = inM[h.month]; if (!b || cash.indexOf(h.head) < 0) return;
        var kk = key(h.sector), a = +h.amount || 0;
        if (kk === "suspense" || /un-?applied/i.test(h.sector || "")) { b.U += a; return; }
        var x = w[kk], ks = x ? Object.keys(x) : [], sw = ks.reduce(function (t, c) { return t + x[c]; }, 0);
        if (!sw) { var d = FKEY[kk] ? "File" : "Residential"; b[d] = (b[d] || 0) + a; return; } // a sector with no orders
        if (ks.length > 1) mixed[h.sector] = 1;
        ks.forEach(function (c) { b[c] = (b[c] || 0) + a * x[c] / sw; });
      });
      // a category that only has collection (its orders are filtered out) still gets a column
      [prev, cur].forEach(function (k) { Object.keys(inM[k]).forEach(function (c) { (k === cur ? cc : pc)[c] = Math.round(inM[k][c] || 0); }); });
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
    // categories only, with last month's and the report month's cash, as on Sector-wise Breakdown
    // (hassan, 2026-12-20: "just the categories ... last month collection and current month collection like that")
    var short = function (k) { return MN[k % 12].slice(0, 3) + " " + Math.floor(k / 12); };
    var lm = "Last month (" + short(prev) + ")", cm = "Current month (" + short(cur) + ")", hasC = !!coll;
    var cells = function (a, r, c) { return [a, r.n, r.sale, r.inv, r.rec, r.bal, r.sale ? r.rec / r.sale : ""].concat(hasC ? [pc[c] || 0, cc[c] || 0] : []); };
    CATS.forEach(function (c) { tot[c] = tot[c] || zero(); });
    var rows = CATS.filter(function (c) { return tot[c].n || pc[c] || cc[c]; }).map(function (c) { return { cells: cells(c, tot[c], c), kind: "row" }; });
    // Un-applied Receipts as a category of its own, always shown (hassan, 2026-12-20: "add un applied receipt as category")
    var ua = tot[UA];
    rows.push({ cells: [UA, ua.n, ua.sale, ua.inv, ua.rec, ua.bal, ua.sale ? ua.rec / ua.sale : ""].concat(hasC ? [pc.U || 0, cc.U || 0] : []), kind: "row" });
    var sumc = function (o) { return Object.keys(o).reduce(function (q, k) { return q + (o[k] || 0); }, 0); };
    rows.push({ cells: [ "Grand total", grand.n, grand.sale, grand.inv, grand.rec, grand.bal, grand.sale ? grand.rec / grand.sale : ""].concat(hasC ? [sumc(pc), sumc(cc)] : []), kind: "total" });
    var table = { cols: [{ label: "Category", type: "text" }, { label: "No. of orders", type: "count" },
      { label: "Sale value", type: "money" }, { label: "Invoiced", type: "money" }, { label: "Received", type: "money" },
      { label: "Balance", type: "money" }, { label: "Received % of sale", type: "pct" }].concat(hasC ? [{ label: lm + " Cash", type: "count", group: lm }, { label: cm + " Cash", type: "count", group: cm }] : []), rows: rows };
    var span = months.length ? (months.length === 1 ? mlab(months[0]) : mlab(months[0]) + " to " + mlab(months[months.length - 1])) : "";
    return { cats: CATS, table: table, last: sumc(pc), now: sumc(cc), lm: short(prev), cm: short(cur), tot: tot, grand: grand, coll: coll, mixed: Object.keys(mixed).sort(), span: span, picked: !!(sel && sel.length) };
  }

  function kpis(X, h) {
    if (!X) return [];
    var k = function (c, hero) { var t = X.tot[c] || { n: 0, sale: 0, rec: 0, bal: 0 }; return { l: c + " balance", v: h.money(t.bal), s: h.nf.format(t.n) + (t.n === 1 ? " order · " : " orders · ") + (t.sale ? (t.rec / t.sale * 100).toFixed(1) + "% received" : "-"), hero: hero }; };
    var top = X.cats.filter(function (c) { return X.tot[c] && X.tot[c].n; }).sort(function (a, b) { return X.tot[b].bal - X.tot[a].bal; }).slice(0, 2);
    return top.map(function (c, i) { return k(c, !i); }).concat([
      { l: X.lm + " cash collection", v: X.coll ? h.money(X.last) : "-", s: "Receipt vs Applied, cash banks" },
      { l: X.cm + " cash collection", v: X.coll ? h.money(X.now) : "-", s: "Receipt vs Applied, cash banks" }]);
  }

  // charts: balance share (donut), sale / received / balance per category (bars), monthly cash by category (stacked bars)
  function chart(X, h) {
    if (!X) return;
    var pal = h.palette().concat([h.css("--c-sur") || "#999", h.css("--c-inv") || "#777"]);
    var cs = X.cats.filter(function (c) { return X.tot[c] && X.tot[c].n; }), col = cs.map(function (c, i) { return pal[i % pal.length]; });
    var pos = cs.filter(function (c) { return X.tot[c].bal > 0; });
    h.donut("c-catb", pos, pos.map(function (c) { return X.tot[c].bal; }), pos.map(function (c) { return col[cs.indexOf(c)]; }));
    h.bars("c-cats", { labels: cs, keys: [], legend: true, fmt: function (v, ds) { return ds.label === "Sale value" ? h.money(v) : ""; },
      sets: [["Sale value", "sale", "--c-sales"], ["Received", "rec", "--c-rec"], ["Balance", "bal", "--c-bal"]].map(function (m) { return { label: m[0], data: cs.map(function (c) { return X.tot[c][m[1]]; }), color: h.css(m[2]) }; }) });
    if (X.coll) {
      var mc = X.coll.cols.slice(1, -1).map(function (c) { return c.label; }), mr = X.coll.rows.filter(function (r) { return r.kind === "row"; });
      h.bars("c-catm", { labels: mr.map(function (r) { return r.cells[0].replace(/^(\w{3})\w* (\d{4})$/, "$1 $2"); }), keys: [], legend: true, stacked: true,
        sets: mc.map(function (c, i) { var j = cs.indexOf(c); return { label: c, data: mr.map(function (r) { return r.cells[i + 1]; }), color: j >= 0 ? col[j] : c === "Un-applied Receipts" ? h.css("--line") || "#bbb" : pal[(cs.length + i) % pal.length] }; }) });
    }
  }

  function html(X, h) {
    if (!X) return '<p class="callout">This report did not load. Close the tab, open TAJ again and press Ctrl + F5.</p>';
    return h.kp + '<div class="fs-secw fs-cat">' +
      h.row(h.card("Balance by category", h.canvas("c-catb")), h.card("Sale value, received and balance", h.canvas("c-cats"))) +
      h.card("Category-wise breakdown", h.table(X.table), "Files = the file sectors of Sector-wise Breakdown; villas count as Villas wherever they are, Sun Flower included; other orders go by their property type in the Paid Percentage export. Sale, invoiced, received and balance in millions (M), order by order. Received % = received ÷ sale. Last and current month cash in full rupees; current month = the report month.") +
      (X.coll ? h.card("Monthly cash collection by category, " + X.span + " (chart)", h.canvas("c-catm")) : "") +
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

  window.FS_CAT = { build: build, kpis: kpis, html: html, chart: function (X, h) { try { chart(X, h); } catch (e) { /* page without charts */ } } };
})();
