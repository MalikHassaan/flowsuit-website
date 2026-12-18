// TAJ dashboard, Sector-wise Breakdown (hassan, 2026-12-10: "need this report where on maps plot segregates in sectors and
// states that in previous month how much collection came in to these sector and in current month how much").
// One row per sector, plot sectors first and file sectors after, each with its subtotal, then the grand total:
// orders, sale, invoiced, received, balance, received % of sale, and cash / non-cash collection for the month before the
// report month and for the report month. Cash and non-cash use the same bank and head lists as the Collections page.
// taj_sector_hooks() in taj-store.php wires it in; nothing changes unless every anchor is found once.
(function () {
  var BLANK = "(Blank)";
  // The user's own report layout: these sectors are files, everything else is a plot. Order as in that report.
  var PLOTS = ["Gardenia", "Marigold", "Daffodils", "Jasmine", "Lily", "Rose", "Iris", "Tulip", "Orchid", "Daisy", "Geranium", "Zinnia", "Taj Villas"];
  var FILES = ["Phase -1", "Phase -2", "Cosmos", "Cosmos-II", "Commercial Hub", "Blue Bell", "Lotus", "Lotus (Executive)", "Lavender", "Sun Flower"];
  var MN = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  var key = function (s) { return String(s || "").toLowerCase().replace(/[\s().-]+/g, ""); };
  var FKEY = {}; FILES.forEach(function (s) { FKEY[key(s)] = 1; });
  // Sale, invoiced, received and balance in millions (type "money"); the collection columns in whole rupees (type "count")
  // (hassan, 2026-12-10: "collection in full rest amount in million").
  // "Suspense" is shown as "Un-applied Receipts" (hassan, 2026-12-16); the server hook also renames it in the data.
  var disp = function (s) { return key(s) === "suspense" ? "Un-applied Receipts" : s; };
  var label = function (k) { return MN[k % 12] + " " + Math.floor(k / 12); };

  // m: orders after the page filters; heads: receipt heads after the page filters ({head, sector, month, amount});
  // cut: figures as at; cash / nc: the cash bank and non-cash head lists of the dashboard's business rules.
  function build(m, heads, cut, cash, nc) {
    m = m || [];
    var cur = cut.getFullYear() * 12 + cut.getMonth(), prev = cur - 1, by = {}, name = {};
    var row = function (s) {
      var k = key(s) || key(BLANK);
      if (!by[k]) { by[k] = { n: 0, sale: 0, inv: 0, rec: 0, bal: 0, pc: 0, pn: 0, cc: 0, cn: 0, noSale: 0 }; name[k] = s || BLANK; }
      return by[k];
    };
    m.forEach(function (o) {
      var r = row(o.sector);
      // An order only in the Paid Percentage file has no sale value; its invoiced amount stands in, as in the user's report.
      var sale = o.inN ? +o.sales || 0 : +o.invoiced || 0;
      if (!o.inN) r.noSale++;
      r.n++; r.sale += sale; r.inv += +o.invoiced || 0; r.rec += +o.received || 0; r.bal += +o.balance || 0;
    });
    (heads || []).forEach(function (h) {
      if (h.month !== cur && h.month !== prev) return;
      var isC = cash.indexOf(h.head) >= 0, isN = nc.indexOf(h.head) >= 0;
      if (!isC && !isN) return;
      var r = row(h.sector), a = +h.amount || 0;
      if (h.month === prev) { if (isC) r.pc += a; else r.pn += a; } else { if (isC) r.cc += a; else r.cn += a; }
    });
    var fixed = {}; PLOTS.concat(FILES).forEach(function (s) { fixed[key(s)] = s; });
    var extra = Object.keys(by).filter(function (k) { return !fixed[k]; }).sort(function (a, b) { return name[a] === BLANK ? 1 : name[b] === BLANK ? -1 : name[a] < name[b] ? -1 : 1; });
    var plotKeys = PLOTS.map(key).concat(extra.filter(function (k) { return !FKEY[k]; }));
    var fileKeys = FILES.map(key);
    var short = function (k) { return MN[k % 12].slice(0, 3) + " " + Math.floor(k / 12); };
    var lm = "Last month (" + short(prev) + ")", cm = "Current month (" + short(cur) + ")";
    var cols = [{ label: "Sector", type: "text" }, { label: "Category", type: "text" }, { label: "No. of orders", type: "count" },
      { label: "Sale (incl. surcharges)", type: "money" }, { label: "Invoiced", type: "money" }, { label: "Received", type: "money" },
      { label: "Balance", type: "money" }, { label: "Received % of sale", type: "pct" },
      // cash only (hassan, 2026-12-16: "only show cash, hide the non cash column and show only cash in cards as well")
      { label: lm + " Cash", type: "count", group: lm }, { label: cm + " Cash", type: "count", group: cm }];
    var zero = function () { return { n: 0, sale: 0, inv: 0, rec: 0, bal: 0, pc: 0, pn: 0, cc: 0, cn: 0, noSale: 0 }; };
    var add = function (t, r) { Object.keys(t).forEach(function (f) { t[f] += r[f]; }); };
    var cells = function (lab, cat, r) { return [lab, cat, r.n, r.sale, r.inv, r.rec, r.bal, r.sale ? r.rec / r.sale : "", r.pc, r.cc]; };
    var rows = [], grand = zero(), coll = [];
    [["PLOT", "Total plot", plotKeys], ["FILE", "Total file", fileKeys]].forEach(function (g) {
      var t = zero();
      g[2].forEach(function (k) {
        var r = by[k] || zero(), s = by[k] ? name[k] : fixed[k];
        add(t, r);
        if (r.pc || r.cc) coll.push({ s: disp(by[k] ? name[k] : fixed[k]), last: r.pc, cur: r.cc });
        rows.push({ cells: cells(disp(s), g[0], r), kind: "row", f: by[k] ? { sector: name[k] } : null });
      });
      add(grand, t);
      rows.push({ cells: cells(g[1], "", t), kind: "sub" });
    });
    rows.push({ cells: cells("Grand total", "", grand), kind: "total" });
    return { table: { cols: cols, rows: rows }, grand: grand, cur: cur, prev: prev, label: label, coll: coll, short: short };
  }

  function kpis(X, h) {
    if (!X) return [];
    var g = X.grand;
    return [{ l: "Balance, all sectors", v: h.money(g.bal), s: h.nf.format(g.n) + " orders", hero: true },
      { l: "Received % of sale", v: g.sale ? (g.rec / g.sale * 100).toFixed(1) + "%" : "-", s: h.money(g.rec) + " received" },
      { l: label(X.prev) + " cash collection", v: h.money(g.pc), s: "Receipts in the cash banks" },
      { l: label(X.cur) + " cash collection", v: h.money(g.cc), s: "Receipts in the cash banks" }];
  }

  function html(X, h) {
    if (!X) return '<p class="callout">Upload the exports under Data sources to see this report.</p>';
    var ns = X.grand.noSale;
    return h.kp + '<div class="fs-secw">' + h.card("Sector-wise breakdown", h.table(X.table),
      "Cash = receipts in the cash banks, as on the Collections page (Receipt vs Applied export); credit notes and rebates are left out. " +
      "Sale, invoiced, received and balance in millions (M); collection in full rupees. Current month = the report month. Received % = received ÷ sale." +
      (ns ? " " + h.nf.format(ns) + " orders are only in the Paid Percentage file, so their invoiced amount is used as the sale." : "")) + "</div>";
  }

  // The table must fit the page width with no scroll bar: shrink the font until it fits.
  function fit() {
    var w = document.querySelector(".fs-secw .tw"), t = w && w.querySelector("table"); // the page shows one of the two
    if (!t || !w.clientWidth) return;
    var f = 12; t.style.fontSize = f + "pt";
    while (t.scrollWidth > w.clientWidth + 1 && f > 6) { f -= 0.5; t.style.fontSize = f + "pt"; }
    // On a slide the whole table, grand total included, must also fit above the slide controls.
    if (document.body.classList.contains("present")) {
      var room = function () { return t.getBoundingClientRect().bottom <= window.innerHeight - 70; };
      while (!room() && f > 6) { f -= 0.5; t.style.fontSize = f + "pt"; }
    }
  }
  // This script runs in <head>, where document.body does not exist yet: watch the body once it does.
  function watch() { try { new MutationObserver(function () { setTimeout(fit, 300); }).observe(document.body, { attributes: true, attributeFilter: ["class"] }); } catch (e) { /* no slide fit */ } }
  if (document.body) watch(); else document.addEventListener("DOMContentLoaded", watch);

  // The All reports card has a canvas "c-secw": collection by sector, last month against this month (cash + non-cash).
  function chart(X, h) {
    fit();
    if (!X || !document.getElementById("c-secw")) return;
    var l = X.coll.slice().sort(function (a, b) { return (b.last + b.cur) - (a.last + a.cur); }).slice(0, 12);
    h.bars("c-secw", { labels: l.map(function (x) { return x.s; }), keys: [], legend: true, horizontal: true,
      sets: [{ label: X.short(X.prev), data: l.map(function (x) { return x.last; }), color: h.css("--c-inv") },
        { label: X.short(X.cur), data: l.map(function (x) { return x.cur; }), color: h.css("--c-rec") }] });
  }
  var fitT; window.addEventListener("resize", function () { clearTimeout(fitT); fitT = setTimeout(fit, 150); });

  var css = document.createElement("style");
  css.textContent = ".fs-secw table{font-size:12pt;width:100%}.fs-secw td,.fs-secw th{padding:6px 8px}.fs-secw .tw{overflow:hidden!important;max-height:none}" +
    ".fs-secw td.t{min-width:0}body.present .fs-secw td,body.present .fs-secw th{padding:2px 6px;line-height:1.15}" +
    "body.present .fs-recon{display:none!important}@media print{.fs-recon{display:none!important}}" +
    ".fs-bcs-head{display:grid;grid-template-columns:1fr auto 1fr;align-items:center;gap:16px;margin:4px 0 14px}" +
    ".fs-bcs-box{justify-self:start;border:1px solid currentColor;box-shadow:3px 3px 0 currentColor;padding:6px 14px;font-size:10pt;line-height:1.5}" +
    ".fs-bcs-title{font-size:15pt;font-weight:600;border-bottom:1px solid currentColor;padding:0 18px 2px}" +
    ".fs-bday tr.total td,.fs-bday>.card>.tw td:last-child,.fs-bday>.card>.tw th:last-child{font-weight:700}" +
    ".fs-bcs-sub{margin:18px 0 6px;font-size:11pt}.fs-bcs-two{display:flex;flex-wrap:wrap;gap:28px;align-items:flex-start}" +
    ".fs-bcs-share{flex:1 1 300px;min-width:0}.fs-bcs-share table{width:100%!important}.fs-bcs-note{font-size:8.5pt;opacity:.75;margin:6px 0 0;max-width:460px}";
  document.head.appendChild(css);

  // A saved "ticked reports" list (Export PDF > Choose dashboards, Present > Ticked) predates this page, so tick it once.
  try {
    var ps = JSON.parse(localStorage.getItem("taj-pdf3") || "null");
    if (Array.isArray(ps) && ps.indexOf("secwise") < 0 && !localStorage.getItem("taj-secw-ticked")) { ps.push("secwise"); localStorage.setItem("taj-pdf3", JSON.stringify(ps)); }
    localStorage.setItem("taj-secw-ticked", "1");
    var ps2 = JSON.parse(localStorage.getItem("taj-pdf3") || "null");
    if (Array.isArray(ps2) && ps2.indexOf("bankday") < 0 && !localStorage.getItem("taj-bday-ticked")) { ps2.splice(ps2.indexOf("secwise") + 1 || ps2.length, 0, "bankday"); localStorage.setItem("taj-pdf3", JSON.stringify(ps2)); }
    localStorage.setItem("taj-bday-ticked", "1");
  } catch (e) { /* storage blocked: nothing to fix */ }

  // ---- Bank-wise daily collection (hassan, 2026-12-16: "first sheet k sath bank wise sheet b chahiey, daily date k
  // sath", with the Bank Collection Summary print: dates down, banks across). Report month, from the Bank Collection
  // export: one row per day that has a collection, one column per bank that collected in the month, then the total.
  function bday(bank, cut, heads, cash, orders) {
    if (!bank || !bank.length || !cut) return null;
    var Y = cut.getFullYear(), M = cut.getMonth(), D = cut.getDate();
    var rows = bank.filter(function (b) { return b.date && b.date.getFullYear() === Y && b.date.getMonth() === M && b.date.getDate() <= D && +b.amount; });
    var tot = {}, byDay = {};
    rows.forEach(function (b) {
      var k = String(b.bank || "Other"), d = b.date.getDate(), a = +b.amount || 0;
      tot[k] = (tot[k] || 0) + a;
      (byDay[d] = byDay[d] || {})[k] = (byDay[d][k] || 0) + a;
    });
    // Bank order and date style as in the TAJ system's own Bank Collection Summary print (hassan, 2026-12-18:
    // "date wali sheet k shakal esi bna dy"): banks A to Z, dates "Dec 01, 2026".
    var banks = Object.keys(tot).filter(function (k) { return tot[k]; }).sort(function (a, b) { return a < b ? -1 : a > b ? 1 : 0; });
    var mon = MN[M].slice(0, 3);
    var cols = [{ label: "Date", type: "text" }].concat(banks.map(function (k) { return { label: k, type: "count" }; }), [{ label: "Total", type: "count" }]);
    var days = Object.keys(byDay).map(Number).sort(function (a, b) { return a - b; }), grand = 0;
    var out = days.map(function (d) {
      var x = byDay[d], t = 0, c = banks.map(function (k) { t += x[k] || 0; return x[k] || ""; });
      grand += t;
      return { cells: [mon + " " + ("0" + d).slice(-2) + ", " + Y].concat(c, [t]), kind: "row" };
    });
    out.push({ cells: ["Total"].concat(banks.map(function (k) { return tot[k]; }), [grand]), kind: "total" });
    // Check against Receipt vs Applied (hassan, 2026-12-16: the two pages differed by 40,000): its cash heads are the
    // bank names, so each bank's month total from both exports side by side shows where they differ.
    var recon = null;
    if (heads && heads.length && cash && cash.length) {
      var mk = Y * 12 + M, rv = {};
      heads.forEach(function (h) { if (h.month === mk && cash.indexOf(h.head) >= 0) rv[h.head] = (rv[h.head] || 0) + (+h.amount || 0); });
      var all = banks.concat(Object.keys(rv).filter(function (k) { return banks.indexOf(k) < 0 && rv[k]; }));
      var tb = 0, tr = 0, rr = all.map(function (k) { var a = tot[k] || 0, b = rv[k] || 0; tb += a; tr += b; return { cells: [k, a, b, a - b], kind: "row" }; });
      rr.push({ cells: ["Total", tb, tr, tb - tr], kind: "total" });
      recon = { cols: [{ label: "Bank", type: "text" }, { label: "Bank Collection (to " + D + " " + MN[M].slice(0, 3) + ")", type: "count" },
        { label: "Receipt vs Applied, cash (whole month)", type: "count" }, { label: "Difference", type: "count" }], rows: rr, diff: tb - tr };
    }
    // Bank-wise Summary under the daily table: each bank's month total and its share of the total.
    var share = { cols: [{ label: "Bank Account", type: "text" }, { label: "Amount (Rs)", type: "count" }, { label: "Share", type: "pct" }],
      rows: banks.map(function (k) { return { cells: [k, tot[k], grand ? tot[k] / grand : ""], kind: "row" }; }).concat([{ cells: ["Grand Total", grand, grand ? 1 : ""], kind: "total" }]) };
    // Residential / Commercial / File (hassan, 2026-12-18: "beside bank wise summary also add residential commercial and
    // file ... abi jo already data available hai us pa bna do"). Only Receipt vs Applied has sectors, and only by month,
    // so this is the report month's cash by sector. Files = the user's file sectors; a plot sector's cash is split
    // between residential and commercial by the sale value of its residential and commercial orders (an estimate where
    // a sector has both), since receipts are not given per order.
    // Never vanish silently (hassan, 2026-12-18: "mera pass bank wise me ni a rhe"): say why when there is nothing to split.
    var cats = { empty: "The Receipt vs Applied export is not uploaded, so the residential / commercial / file split cannot be made. Upload it under Data sources.", label: MN[M] + " " + Y };
    if (heads && heads.length && cash && cash.length) {
      var mk2 = Y * 12 + M, ct = { Residential: 0, Commercial: 0, File: 0, "Un-applied Receipts": 0 }, mixed = {}, w = {};
      (orders || []).forEach(function (o) {
        var k = key(o.sector); if (!k || FKEY[k]) return;
        var c = /commercial|^com$/i.test(o.property || "") && !/residential/i.test(o.property || "") ? "c" : "r";
        var v = (o.inN ? +o.sales : +o.invoiced) || 1;
        (w[k] = w[k] || { r: 0, c: 0 })[c] += v;
      });
      heads.forEach(function (h) {
        if (h.month !== mk2 || cash.indexOf(h.head) < 0) return;
        var k = key(h.sector), a = +h.amount || 0;
        if (k === "suspense" || /un-?applied/i.test(h.sector || "")) ct["Un-applied Receipts"] += a;
        else if (FKEY[k]) ct.File += a;
        else {
          var x = w[k], cs = x && x.r + x.c ? x.c / (x.r + x.c) : 0;
          if (cs > 0 && cs < 1) mixed[h.sector] = 1;
          ct.Commercial += a * cs; ct.Residential += a * (1 - cs);
        }
      });
      var ctot = 0; Object.keys(ct).forEach(function (k) { ct[k] = Math.round(ct[k]); ctot += ct[k]; });
      cats.empty = "The Receipt vs Applied export has no cash receipts for " + MN[M] + " " + Y + ". Upload a Receipt vs Applied export that includes this month under Data sources.";
      if (ctot) cats = { cols: [{ label: "Category", type: "text" }, { label: "Amount (Rs)", type: "count" }, { label: "Share", type: "pct" }],
        rows: Object.keys(ct).filter(function (k) { return ct[k] || k !== "Un-applied Receipts"; }).map(function (k) { return { cells: [k, ct[k], ct[k] / ctot], kind: "row" }; })
          .concat([{ cells: ["Grand Total", ctot, 1], kind: "total" }]), mixed: Object.keys(mixed).sort(), label: MN[M] + " " + Y };
    }
    var top = banks.slice().sort(function (a, b) { return tot[b] - tot[a]; })[0] || "";
    return { table: { cols: cols, rows: out }, share: share, cats: cats, from: mon + " 1 " + Y, to: mon + " " + D + " " + Y, recon: recon, total: grand, days: days.length, banks: banks.length, top: top, topAmt: top ? tot[top] : 0, label: MN[M] + " " + Y, upto: D };
  }
  function bkpis(B, h) {
    if (!B) return [];
    return [{ l: B.label + " collection to date", v: h.money(B.total), s: "Bank Collection export, 1 to " + B.upto, hero: true },
      { l: "Collection days", v: h.nf.format(B.days), s: B.days ? h.money(B.total / B.days) + " a day on average" : "" },
      { l: "Banks collecting", v: h.nf.format(B.banks), s: "" },
      { l: "Largest bank", v: B.top || "-", s: B.top ? h.money(B.topAmt) : "" }];
  }
  function bhtml(B, h) {
    if (!B) return '<p class="callout">No bank collections in the report month. Upload the Bank Collection export under Data sources.</p>';
    var head = '<div class="fs-bcs-head"><div class="fs-bcs-box"><b>Report:</b> By Credit Date<br><b>From:</b> ' + B.from + '<br><b>To:</b> ' + B.to +
      '</div><div class="fs-bcs-title">Bank Collection Summary</div><div class="fs-bcs-side"></div></div>';
    return '<div class="fs-secw fs-bday">' + h.card("", head + h.table(B.table) + '<div class="fs-bcs-two"><div class="fs-bcs-share"><h4 class="fs-bcs-sub">Bank-wise Summary</h4>' + h.table(B.share) + "</div>" +
      (B.cats && B.cats.empty ? '<div class="fs-bcs-share"><h4 class="fs-bcs-sub">Residential, Commercial and File (' + B.cats.label + ')</h4><p class="callout">' + B.cats.empty + "</p></div>" : "") +
      (B.cats && !B.cats.empty ? '<div class="fs-bcs-share"><h4 class="fs-bcs-sub">Residential, Commercial and File (' + B.cats.label + ")</h4>" + h.table(B.cats) +
        '<p class="fs-bcs-note">From the Receipt vs Applied export, cash heads, whole month: that export has sectors but no dates, so this table does not follow the From–To dates. Files = the file sectors of Sector-wise Breakdown.' +
        (B.cats.mixed.length ? " " + B.cats.mixed.join(", ") + (B.cats.mixed.length > 1 ? " have" : " has") + " both residential and commercial orders; their cash is split by the sale value of each, an estimate." : "") + "</p></div>" : "") + "</div>") +
      // a working check for the finance team: on screen only, never on slides (hassan, 2026-12-16); not in the PDF either
      (B.recon ? '<div class="fs-recon">' + h.card("Check against Sector-wise Breakdown", h.table(B.recon),
        "Sector-wise Breakdown counts cash from the Receipt vs Applied export; this page counts the Bank Collection export. " +
        (Math.abs(B.recon.diff) < 1 ? "They agree." : "A difference means a receipt is in one export and not the other, under another head, in another month, or the two files were exported at different times.")) + "</div>" : "") + "</div>";
  }

  window.FS_SEC = { build: build, kpis: kpis, html: html, bday: bday, bkpis: bkpis, bhtml: bhtml, fit: function () { setTimeout(fit, 0); }, chart: function (X, h) { setTimeout(function () { try { chart(X, h); } catch (e) { /* tile without chart */ } }, 0); } };
})();
