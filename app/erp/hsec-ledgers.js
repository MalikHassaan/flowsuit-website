// Supplier and customer ledgers one click away (hassan, 2026-11-30: "can we make it easy like if we go to report and
// there are vendor or supplier ledger"). Reports gets two tabs right after "All reports": "Supplier ledger" (trade
// creditors 2201) and "Customer ledger" (trade debts 1203). Each is the app's own statement of account for that ledger
// (opening balance, every posted voucher with debit, credit and running balance, aging), with only the party picker
// shown. (Same day: "how can we see employee advances as well": "Employee advances ledger", advances and imprest
// 120403-04.) All reports lists them at the top. Excel and Print / PDF work as on every report.
(function () {
  /* global MODS, special, RP_FN, TAB_HOME, rpS, rpStatement, V, Store, esc, fmt, fdate, sheetOpen, rpTo, tbLib, toast */
  var TABS = { rpsupl: ["ap", "Supplier ledger"], rpcusl: ["ar", "Customer ledger"], rpempl: ["emp", "Employee advances ledger"] };
  var safe = function (f, d) { try { return f(); } catch (e) { return d; } };

  function setKind(k) { var S = typeof rpS === "function" ? rpS() : (V.rp = V.rp || {}); if (S.kind !== k) { S.kind = k; S.party = null; } }

  // Works with whichever reports code the live app has: the tab list is MODS.rpt.tabs, the screen is drawn by the
  // app's own "Statements of account" (rpst) through special(), and the export buttons keep pointing at rpst (the kind
  // is already set) unless the app's RP_FN table exists to take the new tab names.
  var done = false;
  // A reversal is not a payment or a receipt (hassan, 2026-11-30: "whats the billed and paid i dint pay any"): on every
  // statement / ledger, a reversing voucher's amount moves out of Paid (Received) into Billed (Charged) as a minus,
  // so Billed is net of voided bills and Paid counts only real settlements. Balances do not change.
  function isRev(j) {
    return !!j && (!!j.reversalOf || /^(void|reverse)$/.test(String(j.source && j.source.ev || "")) || /^Reversal of /.test(String(j.narration || "")));
  }
  function netRev(R) {
    if (!R || !Array.isArray(R.rows) || !R.rows.length) return R;
    var J = {}; (Store.data.journals || []).forEach(function (j) { J[j.id] = j; });
    var dr = 0, cr = 0, moved = 0;
    R.rows.forEach(function (r, i) {
      if (!i || !r || !Array.isArray(r.c)) return;
      if (r.jid && isRev(J[r.jid])) {
        if (+r.c[5]) { r.c[4] = (+r.c[4] || 0) - r.c[5]; r.c[5] = 0; moved++; }
        else if (+r.c[4]) { r.c[5] = (+r.c[5] || 0) - r.c[4]; r.c[4] = 0; moved++; }
      }
      dr += +r.c[4] || 0; cr += +r.c[5] || 0;
    });
    if (!moved) return R;
    if (Array.isArray(R.foot)) { R.foot[4] = dr; R.foot[5] = cr; }
    if (Array.isArray(R.kpis) && R.kpis.length >= 3) { R.kpis[1][1] = dr; R.kpis[2][1] = cr; }
    R.note = (R.note ? R.note + " " : "") + "Reversals are shown as minus amounts in the first amount column (" + moved + " in this period), not as settlements.";
    return R;
  }
  function wrapSt() {
    if (typeof rpStatement !== "function" || rpStatement.__fsRev) return;
    var o = rpStatement;
    rpStatement = function () { var R = o.apply(this, arguments); return safe(function () { return netRev(R); }, R); };
    rpStatement.__fsRev = true;
    if (typeof RP_FN !== "undefined" && RP_FN && RP_FN.rpst === o) RP_FN.rpst = rpStatement;
  }
  // AMC-style layout (hassan, 2026-11-30: "make ledger on a template same as it is in AMC"): party information box, a
  // table of bills / invoices / advances with what was settled against each (oldest first) and when, then the running
  // ledger (Date, Type, Description, Ref, Debit, Credit, Balance). Print opens it as a sheet on the company letterhead.
  var LAB = {
    ap: { who: "Supplier", items: "Bills", amt: "Bill amount", set: "Paid", on: "Paid on", acc: "Trade creditors (2201)" },
    ar: { who: "Customer", items: "Invoices", amt: "Invoice amount", set: "Received", on: "Received on", acc: "Trade debts (1203)" },
    emp: { who: "Employee", items: "Advances given", amt: "Amount", set: "Recovered", on: "Recovered on", acc: "Advances and imprest (120403-04)" }
  };
  var hh = function (x) { return safe(function () { return esc(x); }, String(x == null ? "" : x)); };
  var mo = function (v) { return Math.abs(v) >= 0.5 ? safe(function () { return fmt(Math.round(v)); }, String(Math.round(v))) : "–"; };
  var fd = function (d) { return d ? safe(function () { return fdate(d); }, d) : ""; };
  var ACODE = null;
  function whtOf(j, kind) {
    if (!j || !j.lines || kind === "emp") return 0;
    if (!ACODE || ACODE.n !== (Store.data.accounts || []).length) { ACODE = { n: (Store.data.accounts || []).length, m: {} }; (Store.data.accounts || []).forEach(function (a) { ACODE.m[a.id] = String(a.code || ""); }); }
    return j.lines.reduce(function (t, l) { var c = ACODE.m[l.account] || "";
      return t + (kind === "ap" && /^220302/.test(c) ? (+l.credit || 0) - (+l.debit || 0) : kind === "ar" && /^120901/.test(c) ? (+l.debit || 0) - (+l.credit || 0) : 0); }, 0);
  }
  function amcView(tab) {
    if (typeof rpStatement !== "function") return null;
    var kind = TABS[tab][0], L = LAB[kind], R = rpStatement(); if (!R || !R.party || !Array.isArray(R.rows)) return null;
    var J = {}; (Store.data.journals || []).forEach(function (j) { J[j.id] = j; });
    var dr = kind !== "ap"; // the side that raises the balance: debit for customers and staff, credit for suppliers
    var op = +(R.rows[0] && R.rows[0].c[6]) || 0, from = R.rows[0] && R.rows[0].c[0], items = [], led = [], run = op;
    if (Math.abs(op) >= 0.5) items.push({ date: from, ref: "Opening balance", desc: "Brought forward", amt: op, set: 0, on: [], rev: false });
    var settle = function (a, date) { for (var i = 0; i < items.length && a > 0.005; i++) { var it = items[i], open = it.amt - it.set; if (open <= 0.005) continue; var t = Math.min(open, a); it.set += t; a -= t; if (it.on.indexOf(date) < 0) it.on.push(date); } };
    led.push({ d: from, t: "Opening", desc: "Opening balance", ref: "", up: 0, dn: 0, bal: op });
    R.rows.slice(1).forEach(function (r) {
      var c = r.c, j = J[r.jid] || {}, b = +c[4] || 0, s = +c[5] || 0, rev = isRev(j);
      var up = Math.max(b, 0) + Math.max(-s, 0), dn = Math.max(s, 0) + Math.max(-b, 0); run += up - dn;
      var vt = String(j.vtype || ""), t = rev ? "Reversal" : /payment|receipt/i.test(vt) ? (kind === "ar" ? "Receipt" : "Payment") : up ? (kind === "ap" ? "Bill" : kind === "ar" ? "Invoice" : "Advance") : (vt || "Adjustment");
      var tx = whtOf(j, kind); // tax withheld at payment / deducted by the customer is part of the settlement: say how much
      led.push({ d: c[0], t: t, desc: c[2] + (tx && dn ? " (tax withheld " + mo(tx) + ", net paid " + mo(dn - tx) + ")" : ""), ref: c[1], up: up, dn: dn, bal: run });
      if (up && !rev) { items.push({ date: c[0], ref: c[1], desc: c[2], amt: up, set: 0, on: [], rev: false, jid: r.jid }); return; }
      if (dn && rev) { // a reversal clears the entry it reverses, else the oldest open one
        var m = String(j.narration || "").match(/^Reversal of (\S+?):/), tgt = items.filter(function (it) { return (j.reversalOf && it.jid === j.reversalOf) || (m && it.ref === m[1]); })[0];
        if (tgt) { var t2 = Math.min(dn, tgt.amt - tgt.set); tgt.set += t2; tgt.rev = true; dn -= t2; }
      }
      if (dn) settle(dn, c[0]);
      if (up && rev) items.push({ date: c[0], ref: c[1], desc: c[2], amt: up, set: 0, on: [], rev: false, jid: r.jid });
    });
    var party = R.party, P = kind === "ap" ? (Store.data.vendors || []).find(function (v) { return String(v.name || "").trim() === party; }) || {} : {};
    var ent = safe(function () { return V.ent && V.ent !== "All" ? V.ent : ""; }, "");
    var ti = 0, ts = 0, tb = 0;
    var itRows = items.map(function (it) { var bal = it.amt - it.set; ti += it.amt; ts += it.set; tb += bal;
      return "<tr><td>" + hh(fd(it.date)) + "</td><td class=\"mono\">" + hh(it.ref) + "</td><td style=\"white-space:normal;min-width:220px\">" + hh(it.desc) + "</td><td class=\"num\">" + mo(it.amt) + "</td><td class=\"num\">" + mo(it.set) + "</td><td>" + hh(it.rev ? "Reversed" : it.on.map(fd).join(", ") || "–") + "</td><td class=\"num\">" + mo(bal) + "</td></tr>"; }).join("");
    var ledRows = led.map(function (e) { var d1 = dr ? e.up : e.dn, c1 = dr ? e.dn : e.up;
      return "<tr><td style=\"white-space:nowrap\">" + hh(fd(e.d)) + "</td><td>" + hh(e.t) + "</td><td style=\"white-space:normal;min-width:240px\">" + hh(e.desc) + "</td><td class=\"mono\">" + hh(e.ref) + "</td><td class=\"num\">" + (d1 ? mo(d1) : "") + "</td><td class=\"num\">" + (c1 ? mo(c1) : "") + "</td><td class=\"num\">" + mo(e.bal) + "</td></tr>"; }).join("");
    var tu = led.reduce(function (a, e) { return a + e.up; }, 0) - led[0].up, tdn = led.reduce(function (a, e) { return a + e.dn; }, 0);
    var nb = led.reduce(function (a, e) { return a + (e.t === "Reversal" ? -e.dn : e.up); }, 0), ns = led.reduce(function (a, e) { return a + (e.t === "Reversal" ? -e.up : e.dn); }, 0); // net of reversals
    var info = [[L.who, party], ["Account", L.acc], ["Company", ent || "All companies"], ["Period", fd(from) + " to " + fd(R.rows.length ? safe(function () { return rpTo(); }, "") : "")]]
      .concat(kind === "ap" ? [["NTN", P.ntn], ["STRN", P.strn], ["Contact", [P.contact, P.phone].filter(Boolean).join(", ")], ["Address", P.address]] : [])
      .concat([["Opening balance", "PKR " + mo(op)], [kind === "ap" ? "Billed in the period" : kind === "ar" ? "Charged in the period" : "Given in the period", "PKR " + mo(nb)], [L.set + " in the period", "PKR " + mo(ns)], ["Closing balance", "PKR " + mo(run)]]);
    var html = "<div class=\"fs-amcr-info\"><h4>" + hh(L.who) + " information</h4><div class=\"fs-amcr-g\">" + info.map(function (x) { return "<div><small>" + hh(x[0]) + "</small><b>" + hh(x[1] || "–") + "</b></div>"; }).join("") + "</div></div>" +
      "<h4>" + hh(L.items) + "</h4><table class=\"fs-amcr-t\"><thead><tr><th>Date</th><th>Voucher</th><th>Details</th><th class=\"num\">" + hh(L.amt) + "</th><th class=\"num\">" + hh(L.set) + "</th><th>" + hh(L.on) + "</th><th class=\"num\">Balance</th></tr></thead><tbody>" +
      (itRows || "<tr><td colspan=\"7\" class=\"muted\">No records</td></tr>") + "</tbody><tfoot><tr><td colspan=\"3\">Total</td><td class=\"num\">" + mo(ti) + "</td><td class=\"num\">" + mo(ts) + "</td><td></td><td class=\"num\">" + mo(tb) + "</td></tr></tfoot></table>" +
      "<h4>Ledger</h4><table class=\"fs-amcr-t\"><thead><tr><th>Date</th><th>Type</th><th>Description</th><th>Ref</th><th class=\"num\">Debit</th><th class=\"num\">Credit</th><th class=\"num\">Balance</th></tr></thead><tbody>" + ledRows +
      "</tbody><tfoot><tr><td colspan=\"4\">Closing balance</td><td class=\"num\">" + mo(dr ? tu : tdn) + "</td><td class=\"num\">" + mo(dr ? tdn : tu) + "</td><td class=\"num\">" + mo(run) + "</td></tr></tfoot></table>" +
      "<p class=\"muted\" style=\"margin-top:8px\">" + hh(kind === "ap" ? "A positive balance is owed by the company to the supplier." : kind === "ar" ? "A positive balance is owed to the company by the customer." : "A positive balance is still to be recovered or accounted for.") + " Settlements are matched to the oldest open entry; a reversal clears the entry it reverses.</p>";
    LAST = { title: TABS[tab][1] + " – " + party, ent: ent, html: html, info: info, items: items, led: led, L: L, dr: dr,
      tot: { ti: ti, ts: ts, tb: tb, d: dr ? tu : tdn, c: dr ? tdn : tu, run: run } };
    return html;
  }
  var LAST = null;
  function printLed() {
    if (!LAST) return;
    safe(function () { sheetOpen("<div class=\"sheetwrap\"><div class=\"sheet fs-amcr-sheet\"" + (LAST.ent ? " data-fsco=\"" + hh(LAST.ent) + "\"" : "") + "><div class=\"bar\"><button class=\"btn pri\" id=\"printSheet\">Print</button><button class=\"btn\" id=\"closeSheet\">Close</button></div><h2>" + hh(LAST.title) + "</h2><p class=\"muted\">" + hh(LAST.ent || "HSEC Group") + " · Generated on " + hh(new Date().toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })) + "</p><div class=\"fs-amcr\">" + LAST.html + "</div></div></div>"); }, null);
  }
  document.addEventListener("click", function (e) { var b = e.target && e.target.closest && e.target.closest("#fsLedPrint"); if (b) { e.preventDefault(); printLed(); } });
  // Excel in the same layout as the screen (hassan, 2026-11-30: "while exporting in excel the template should be same
  // as it is previewed"): title, information block, the bills table with totals and the ledger with its closing row.
  var XP = null;
  function xlib() {
    if (typeof tbLib === "function") return tbLib();
    return XP || (XP = new Promise(function (res, rej) { if (window.XLSX) return res(window.XLSX); var sc = document.createElement("script"); sc.src = "https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js"; sc.onload = function () { res(window.XLSX); }; sc.onerror = function () { XP = null; rej(new Error("Could not load the Excel writer. Check the connection.")); }; document.head.appendChild(sc); }));
  }
  function ledAoa(T) {
    var r2 = function (v) { return Math.round(v * 100) / 100; }, A = [], M = [];
    var row = function (x) { A.push(x); return A.length - 1; };
    M.push({ s: { r: row([T.title]), c: 0 }, e: { r: 0, c: 6 } });
    row([(T.ent || "HSEC Group") + " · Generated on " + new Date().toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })]); M.push({ s: { r: 1, c: 0 }, e: { r: 1, c: 6 } });
    row([]); row([T.L.who + " information"]);
    for (var i = 0; i < T.info.length; i += 2) { var a = T.info[i], b = T.info[i + 1] || ["", ""]; row([a[0], a[1] || "–", "", b[0], b[1] || "–"]); }
    row([]); row([T.L.items]);
    row(["Date", "Voucher", "Details", T.L.amt, T.L.set, T.L.on, "Balance"]);
    T.items.forEach(function (it) { row([fd(it.date), it.ref, it.desc, r2(it.amt), r2(it.set), it.rev ? "Reversed" : it.on.map(fd).join(", ") || "–", r2(it.amt - it.set)]); });
    row(["Total", "", "", r2(T.tot.ti), r2(T.tot.ts), "", r2(T.tot.tb)]);
    row([]); row(["Ledger"]);
    row(["Date", "Type", "Description", "Ref", "Debit", "Credit", "Balance"]);
    T.led.forEach(function (e) { var d1 = T.dr ? e.up : e.dn, c1 = T.dr ? e.dn : e.up; row([fd(e.d), e.t, e.desc, e.ref, d1 ? r2(d1) : "", c1 ? r2(c1) : "", r2(e.bal)]); });
    row(["Closing balance", "", "", "", r2(T.tot.d), r2(T.tot.c), r2(T.tot.run)]);
    return { aoa: A, merges: M };
  }
  // borders, shading and bold need ExcelJS (SheetJS community writes no styles); SheetJS stays as the fallback
  var EP = null;
  function xjs() {
    if (window.ExcelJS) return Promise.resolve(window.ExcelJS);
    var load = function (src) { return new Promise(function (res, rej) { var sc = document.createElement("script"); sc.src = src; sc.onload = function () { window.ExcelJS ? res(window.ExcelJS) : rej(new Error("no ExcelJS")); }; sc.onerror = function () { sc.remove(); rej(new Error("load")); }; document.head.appendChild(sc); }); };
    return EP || (EP = load("https://cdnjs.cloudflare.com/ajax/libs/exceljs/4.4.0/exceljs.min.js").catch(function () { return load("https://cdn.jsdelivr.net/npm/exceljs@4.4.0/dist/exceljs.min.js"); }).catch(function (e) { EP = null; throw e; }));
  }
  function fileName() { return LAST.title.replace(/[^\w\- ]+/g, "").replace(/\s+/g, " ").trim() + ".xlsx"; }
  async function styledXlsx(E, T) {
    var wb = new E.Workbook(), ws = wb.addWorksheet("Ledger", { pageSetup: { orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0, paperSize: 9 }, views: [{ showGridLines: false }] });
    ws.columns = [{ width: 16 }, { width: 22 }, { width: 62 }, { width: 22 }, { width: 18 }, { width: 18 }, { width: 18 }];
    var NAVY = "FF13304F", HEAD = "FFEEF1F5", FOOT = "FFF6F8FA", LINE = { style: "thin", color: { argb: "FFB8C2CE" } }, BOX = { top: LINE, left: LINE, bottom: LINE, right: LINE };
    var NUM = "#,##0;(#,##0);\"–\"", r2 = function (v) { return Math.round(v * 100) / 100; };
    var fill = function (c, argb) { c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: argb } }; };
    var add = function (vals) { return ws.addRow(vals); };
    var r = add([T.title]); ws.mergeCells(r.number, 1, r.number, 7); r.font = { bold: true, size: 15, color: { argb: NAVY } }; r.height = 22;
    r = add([(T.ent || "HSEC Group") + " · Generated on " + new Date().toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })]); ws.mergeCells(r.number, 1, r.number, 7); r.font = { italic: true, color: { argb: "FF556677" } };
    add([]);
    var band = function (text) { var b = add([text]); ws.mergeCells(b.number, 1, b.number, 7); var c = b.getCell(1); fill(c, NAVY); c.font = { bold: true, color: { argb: "FFFFFFFF" }, size: 12 }; b.height = 18; };
    band(T.L.who + " information");
    for (var i = 0; i < T.info.length; i += 2) {
      var a = T.info[i], b2 = T.info[i + 1] || ["", ""], x = add([a[0], a[1] || "–", "", b2[0], b2[1] || "–"]);
      ws.mergeCells(x.number, 2, x.number, 3); ws.mergeCells(x.number, 5, x.number, 7);
      [1, 4].forEach(function (k) { var c = x.getCell(k); c.font = { color: { argb: "FF556677" }, bold: true }; fill(c, HEAD); });
      [2, 5].forEach(function (k) { x.getCell(k).font = { bold: true }; });
      for (var k = 1; k <= 7; k++) x.getCell(k).border = BOX;
    }
    var table = function (title, head, rows, foot, numCols) {
      add([]); band(title);
      var h = add(head); h.eachCell(function (c, n) { fill(c, HEAD); c.font = { bold: true }; c.border = BOX; c.alignment = { vertical: "middle", horizontal: numCols.indexOf(n) >= 0 ? "right" : "left", wrapText: true }; });
      rows.forEach(function (v) { var w = add(v); for (var k = 1; k <= 7; k++) { var c = w.getCell(k); c.border = BOX; c.alignment = { vertical: "top", wrapText: k === 3 }; if (numCols.indexOf(k) >= 0) { c.numFmt = NUM; c.alignment = { vertical: "top", horizontal: "right" }; } } });
      var f = add(foot); for (var k2 = 1; k2 <= 7; k2++) { var c2 = f.getCell(k2); c2.border = { top: { style: "medium", color: { argb: NAVY } }, left: LINE, bottom: { style: "double", color: { argb: NAVY } }, right: LINE }; c2.font = { bold: true }; fill(c2, FOOT); if (numCols.indexOf(k2) >= 0) { c2.numFmt = NUM; c2.alignment = { horizontal: "right" }; } }
    };
    table(T.L.items, ["Date", "Voucher", "Details", T.L.amt, T.L.set, T.L.on, "Balance"],
      T.items.map(function (it) { return [fd(it.date), it.ref, it.desc, r2(it.amt), r2(it.set), it.rev ? "Reversed" : it.on.map(fd).join(", ") || "–", r2(it.amt - it.set)]; }),
      ["Total", "", "", r2(T.tot.ti), r2(T.tot.ts), "", r2(T.tot.tb)], [4, 5, 7]);
    table("Ledger", ["Date", "Type", "Description", "Ref", "Debit", "Credit", "Balance"],
      T.led.map(function (e) { var d1 = T.dr ? e.up : e.dn, c1 = T.dr ? e.dn : e.up; return [fd(e.d), e.t, e.desc, e.ref, d1 ? r2(d1) : null, c1 ? r2(c1) : null, r2(e.bal)]; }),
      ["Closing balance", "", "", "", r2(T.tot.d), r2(T.tot.c), r2(T.tot.run)], [5, 6, 7]);
    var note = add([]); note = add([T.dr === false ? "A positive balance is owed by the company to the supplier." : "A positive balance is owed to the company."]); ws.mergeCells(note.number, 1, note.number, 7); note.font = { italic: true, color: { argb: "FF556677" } };
    var buf = await wb.xlsx.writeBuffer();
    var a2 = document.createElement("a"); a2.href = URL.createObjectURL(new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" })); a2.download = fileName();
    document.body.appendChild(a2); a2.click(); setTimeout(function () { URL.revokeObjectURL(a2.href); a2.remove(); }, 1000);
  }
  async function xlsLed(btn) {
    if (!LAST) return;
    var was = btn.textContent; btn.disabled = true; btn.textContent = "Making Excel…";
    try {
      var E = null; try { E = await xjs(); } catch (e0) { E = null; }
      if (E) await styledXlsx(E, LAST);
      else {
        var X = await xlib(), D = ledAoa(LAST), ws = X.utils.aoa_to_sheet(D.aoa), wb = X.utils.book_new();
        ws["!merges"] = D.merges; ws["!cols"] = [{ wch: 18 }, { wch: 22 }, { wch: 60 }, { wch: 22 }, { wch: 22 }, { wch: 20 }, { wch: 16 }];
        Object.keys(ws).forEach(function (k) { if (k[0] !== "!" && ws[k].t === "n") ws[k].z = "#,##0;(#,##0);-"; });
        X.utils.book_append_sheet(wb, ws, "Ledger"); X.writeFile(wb, fileName());
      }
    } catch (er) { safe(function () { toast((er && er.message) || "Could not make the Excel file."); }, null); }
    btn.disabled = false; btn.textContent = was;
  }
  document.addEventListener("click", function (e) {
    var b = e.target && e.target.closest && e.target.closest("#rpCsv"); if (!b || !TABS[b.getAttribute("data-fsled") || ""] || !LAST) return;
    e.preventDefault(); e.stopImmediatePropagation(); xlsLed(b);
  }, true);
  function card() {
    return '<div class="card fs-ledcard" style="margin-bottom:12px"><h3>Ledgers</h3><ul style="margin:6px 0 0;padding-left:18px">'
      + '<li><a href="#rpt/rpsupl">Supplier ledger</a> <span class="pill">entries</span> <span class="muted">every posted bill, payment and adjustment per supplier, with running balance</span></li>'
      + '<li><a href="#rpt/rpcusl">Customer ledger</a> <span class="pill">entries</span> <span class="muted">every posted invoice, receipt and adjustment per customer, with running balance</span></li>'
      + '<li><a href="#rpt/rpempl">Employee advances ledger</a> <span class="pill">entries</span> <span class="muted">advances and imprest (120403-04) per person: given, recovered, balance</span></li></ul></div>';
  }
  function init() {
    if (done) return true;
    safe(wrapSt, null);
    if (typeof MODS === "undefined" || !MODS.rpt || !Array.isArray(MODS.rpt.tabs) || typeof special !== "function") return false;
    var tabs = MODS.rpt.tabs;
    if (!tabs.some(function (t) { return t[0] === "rpsupl"; })) {
      var at = tabs.findIndex(function (t) { return t[0] === "rpidx"; }) + 1;
      tabs.splice(at, 0, ["rpsupl", TABS.rpsupl[1]], ["rpcusl", TABS.rpcusl[1]], ["rpempl", TABS.rpempl[1]]);
    }
    var hasFn = typeof RP_FN !== "undefined" && RP_FN && typeof rpStatement === "function";
    Object.keys(TABS).forEach(function (t) {
      if (typeof TAB_HOME !== "undefined") TAB_HOME[t] = "rpt";
      if (hasFn) RP_FN[t] = function () { setKind(TABS[t][0]); var R = rpStatement(); R.title = TABS[t][1] + (R.party ? ": " + R.party : ""); return R; };
    });
    var old = special;
    special = function (tab) {
      if (tab === "rpidx") { var h0 = old.apply(this, arguments); return String(h0).indexOf("fs-ledcard") >= 0 ? h0 : String(h0).replace('<div class="rpidx">', card() + '<div class="rpidx">'); }
      if (!TABS[tab]) return old.apply(this, arguments);
      setKind(TABS[tab][0]);
      var h = String(old.call(this, "rpst"));
      var body = safe(function () { return amcView(tab); }, null), cut = h.search(/<h3[^>]*>Statement of account/);
      if (body && cut > 0) {
        h = h.replace(/(<button[^>]*id="rpCsv"[^>]*)>Excel \(CSV\)</, '$1 data-fsled="' + tab + '">Excel<');
        cut = h.search(/<h3[^>]*>Statement of account/);
        h = h.slice(0, cut) + "<div class=\"actions\" style=\"margin:6px 0\"><button type=\"button\" class=\"btn pri\" id=\"fsLedPrint\">Print ledger</button></div>"
          + "<h3 style=\"margin:4px 0 2px\">Statement of account</h3><div class=\"panel tw fs-amcr\">" + body + "</div>";
      }
      return h.replace(/<label for="rpKind">[\s\S]*?<\/select><\/label>/, "")
        .replace(/data-rt="rpst"/g, 'data-rt="' + (hasFn ? tab : "rpst") + '"')
        .replace(/(<h3[^>]*>)Statement of account/, "$1" + TABS[tab][1]);
    };
    done = true;
    return true;
  }
  if (!safe(init, false)) { var n = 0, t = setInterval(function () { if (safe(init, false) || ++n > 1200) clearInterval(t); }, 250); }
  window.addEventListener("load", function () { safe(init, false); });
})();
