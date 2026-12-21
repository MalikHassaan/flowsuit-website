// Bank reconciliation, statement view (hassan, 2026-12-21, with a screen recording of the old "SGC ERP" bank
// reconciliation: "make the bank reconciliation as it is in our system, from online portal and from cheque both are
// made"). Banking › Bank statements & reconciliation opens this view; "Classic screen" goes back to the tick-box one.
//  * Bank account + "As of date". Summary: balance per bank ledger (books), less payments not yet presented, add
//    receipts not yet credited, = balance the bank statement should show. Typing the real closing balance from the
//    statement adds the check line (difference must be 0), because the expected figure alone is only books minus
//    uncleared and can never show a mistake.
//  * Uncleared cheques & payments: every posted entry on the bank up to the as-of date that has no clearing date yet,
//    cheque (with a cheque no.) and online / portal transfers alike. Put the clearing date (the date on the bank
//    statement) on a row or on the ticked rows, then Clear selected: the rows move to Period activity.
//  * Period activity: entries the bank cleared between From and To, by clearing date, with the opening and closing
//    bank balance and a running balance (the bank statement rebuilt from the books), Excel download, and Undo.
//  * Save / Mark reconciled writes the same reconciliation record as the classic screen (so history, the lock and
//    the admin-only undo keep working); entries cleared on a completed reconciliation can't be changed or undone here,
//    and no clearing date can fall on or before the last completed one ("Reconciled up to").
//  * Clearing dates are kept in their own collection "brclears", one record per company and bank account.
(function () {
  /* global Store, V, render, COLLS, LEDGER, scheduleRender, brState, brecView, sheetOpen, toast, approverName, legal */
  var C = "brclears";
  var esc = function (s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return "&#" + c.charCodeAt(0) + ";"; }); };
  var r2 = function (x) { return Math.round((+x || 0) * 100) / 100; };
  var num = function (x) { return Math.abs(r2(x)).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); };
  var drcr = function (x) { x = r2(x); return x === 0 ? "0.00" : num(x) + (x > 0 ? " Dr" : " Cr"); };
  var pad = function (x) { return ("0" + x).slice(-2); };
  var iso = function (t) { return t.getFullYear() + "-" + pad(t.getMonth() + 1) + "-" + pad(t.getDate()); };
  var today = function () { return iso(new Date()); };
  function dayBefore(d) { var t = new Date(d + "T00:00:00"); t.setDate(t.getDate() - 1); return iso(t); }
  function fd(d) { var t = new Date(String(d) + "T00:00:00"); return !d || isNaN(t) ? (d || "") : t.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }); }
  var okDate = function (d) { return /^\d{4}-\d{2}-\d{2}$/.test(String(d || "")); };
  var isOpen = function (j) { return !!j && (j.opening === "Yes" || /^\s*opening\b/i.test(String(j.narration || ""))); };
  var isAdmin = function () { return !!(window.FS_BRIDGE && window.FS_BRIDGE.owner); };
  var classic = function () { try { return localStorage.getItem("fs-brx") === "classic"; } catch (e) { return false; } };
  var setClassic = function (on) { try { if (on) localStorage.setItem("fs-brx", "classic"); else localStorage.removeItem("fs-brx"); } catch (e) {} };
  var docId = function (ent, code) { return ("brx_" + ent + "_" + code).replace(/[^A-Za-z0-9_\-.~:@+]/g, "-"); };
  // cheque or online: the voucher's "Cheque / TT / instrument no." holds either; a cheque number is digits only
  function kind(j) {
    var ref = String(j.chequeNo || "").trim();
    if (/^\d{4,12}$/.test(ref) || /cheque|chq/i.test(String(j.payMode || j.mode || ""))) return "Cheque";
    return "Online";
  }

  function state() {
    var B = V.br || {}, X = B.fx = B.fx || {};
    if (!okDate(X.asOf)) X.asOf = today();
    if (!okDate(X.to) || X.toAuto) { X.to = X.asOf; X.toAuto = true; }
    if (!okDate(X.from)) X.from = X.to.slice(0, 8) + "01";
    if (X.from > X.to) X.from = X.to;
    X.pend = X.pend || {}; X.sel = X.sel || {}; X.bal = X.bal || {};
    return X;
  }

  function model(ent, acc, X) {
    var J = (Store.data.journals || []).filter(function (j) { return j.status === "Posted" && j.entity === ent; });
    var byId = {}; J.forEach(function (j) { byId[j.id] = j; });
    var doc = (Store.data[C] || []).find(function (d) { return d.id === docId(ent, acc.code); }) || null, clr = (doc && doc.clr) || {};
    var locked = {}, upto = "";
    (Store.data.bankrecs || []).forEach(function (r) {
      if (r.entity !== ent || r.account !== acc.id || r.status !== "Reconciled") return;
      if (r.stmtDate > upto) upto = r.stmtDate;
      (r.cleared || []).forEach(function (k) { if (!locked[k] || r.stmtDate < locked[k]) locked[k] = r.stmtDate; });
    });
    var items = [];
    J.forEach(function (j) {
      (j.lines || []).forEach(function (l, i) {
        if (l.account !== acc.id) return;
        var k = j.id + ":" + i, v = r2((+l.debit || 0) - (+l.credit || 0)); if (!v) return;
        var cd = clr[k] || "", lk = !!locked[k];
        if (lk && (!cd || cd > locked[k])) cd = locked[k];
        var auto = false;
        if (!cd && isOpen(j)) { cd = j.date; auto = true; } // an opening balance is on the statement by definition
        items.push({ k: k, j: j, v: v, cd: cd, lk: lk, auto: auto, kind: kind(j) });
      });
    });
    // a voucher and its reversal both still uncleared net to nil: kept off the uncleared list
    var asOf = X.asOf, pair = {};
    items.forEach(function (x) {
      var mate = byId[x.j.reversedBy] || byId[x.j.reversalOf]; if (!mate) return;
      var other = items.find(function (y) { return y.j === mate && Math.abs(y.v + x.v) < 0.01; });
      if (other && !x.cd && !other.cd && x.j.date <= asOf && mate.date <= asOf) { pair[x.k] = 1; pair[other.k] = 1; }
    });
    items.sort(function (a, b) { return String(a.j.date).localeCompare(String(b.j.date)) || String(a.j.ref || "").localeCompare(String(b.j.ref || "")); });
    var book = 0, un = [], dit = 0, unp = 0, nPair = 0;
    items.forEach(function (x) {
      if (x.j.date > asOf) return;
      book += x.v;
      if (pair[x.k]) { nPair++; return; }
      if (x.cd && x.cd <= asOf) return;
      un.push(x); if (x.v > 0) dit += x.v; else unp -= x.v;
    });
    var exp = book - dit + unp;
    var open = 0, act = [];
    items.forEach(function (x) {
      if (!x.cd) return;
      if (x.cd < X.from) open += x.v; else if (x.cd <= X.to) act.push(x);
    });
    act.sort(function (a, b) { return String(a.cd).localeCompare(String(b.cd)) || String(a.j.date).localeCompare(String(b.j.date)); });
    return { doc: doc, clr: clr, upto: upto, items: items, un: un, book: r2(book), dit: r2(dit), unp: r2(unp), exp: r2(exp), open: r2(open), act: act, nPair: nPair };
  }

  function view() {
    var R0 = brState(V.ent), acc = R0.acc, X = state(), M = model(V.ent, acc, X);
    var recId = (V.ent + "_" + acc.code + "_" + X.asOf).replace(/[^A-Za-z0-9_\-.~:@+]/g, "-");
    var rec = (Store.data.bankrecs || []).find(function (r) { return r.id === recId; }) || null, bk = acc.id + "|" + X.asOf;
    if (X.bal[bk] == null && rec && rec.stmtBalance != null) X.bal[bk] = String(rec.stmtBalance); // the saved one for this date
    var balTxt = X.bal[bk] == null ? "" : String(X.bal[bk]), has = balTxt.trim() !== "" && !isNaN(+balTxt.replace(/,/g, ""));
    // no typing needed (hassan, 2026-12-21: "the reconciled amount should be the balance which is equal to the bank
    // statement so dont need to enter the manual amount"): left blank, the statement balance is the one the clearing
    // dates give; typing the statement's own figure over it is still the check that catches a wrong clearing date
    var auto = !has; if (auto) { has = true; balTxt = String(M.exp); }
    var stmt = r2(+balTxt.replace(/,/g, "")), diff = r2(stmt - M.exp);
    var f = X.kind || "", q = X.q || "";
    var un = M.un.filter(function (x) { return !f || x.kind === f; });
    var unTot = un.reduce(function (t, x) { return t + x.v; }, 0);
    var opts = R0.banks.map(function (a) {
      var bk = (Store.data.banks || []).find(function (b) { return b.glAcc === a.id; });
      return "<option value=\"" + esc(a.id) + "\"" + (a.id === acc.id ? " selected" : "") + ">" + esc(a.code + " " + a.name) + (bk && String(a.name).indexOf(bk.bank) < 0 ? " · " + esc(bk.bank + " " + (bk.account || "")) : "") + "</option>";
    }).join("");
    var nCh = M.un.filter(function (x) { return x.kind === "Cheque"; }).length, nOn = M.un.length - nCh;
    var nm = X.name || (typeof approverName === "function" && approverName()) || "";
    var h = "";
    h += "<div class=\"ctls fsx-top\"><label for=\"brAcc\">Account code / bank account <select id=\"brAcc\">" + opts + "</select></label>" +
      "<label for=\"fxAsOf\">As of date <input type=\"date\" id=\"fxAsOf\" value=\"" + esc(X.asOf) + "\"></label>" +
      "<label for=\"fxBal\">Closing balance on the bank statement <input type=\"text\" inputmode=\"decimal\" autocomplete=\"off\" id=\"fxBal\" class=\"num\" value=\"" + esc(balTxt) + "\" title=\"Filled from the cleared entries. Type the statement's own figure to check it.\"></label>" +
      "<span style=\"flex:1\"></span><button type=\"button\" class=\"btn\" id=\"fxPrint\">Print / PDF</button><button type=\"button\" class=\"btn\" id=\"fxClassic\" title=\"The tick-box screen with statement import\">Classic screen</button></div>";
    h += "<div class=\"fsx-badges\"><span class=\"fsx-b " + (M.upto ? "ok" : "") + "\">Reconciled up to: <b>" + (M.upto ? esc(fd(M.upto)) : "not yet") + "</b></span>" +
      (rec ? "<span class=\"fsx-b " + (rec.status === "Reconciled" ? "ok" : "warn") + "\">" + esc(fd(X.asOf)) + ": <b>" + esc(rec.status) + "</b></span>" : "") +
      "<span class=\"fsx-b\">Uncleared: <b>" + M.un.length + "</b> (" + nCh + " cheque" + (nCh === 1 ? "" : "s") + ", " + nOn + " online)</span></div>";
    // summary
    h += "<div class=\"card fsx-sum\"><h3>Bank reconciliation as of " + esc(fd(X.asOf)) + " <small>" + esc(acc.code + " " + acc.name) + "</small></h3><div class=\"tw\"><table><thead><tr><th>Narration / description</th><th class=\"num\">Amount (PKR)</th></tr></thead><tbody>" +
      "<tr><td>Balance as per bank ledger (books)</td><td class=\"num\"><b>" + drcr(M.book) + "</b></td></tr>" +
      "<tr><td>Add: payments not yet presented (uncleared cheques and transfers)</td><td class=\"num\">" + num(M.unp) + "</td></tr>" +
      "<tr><td>Less: receipts not yet credited by the bank</td><td class=\"num\">(" + num(M.dit) + ")</td></tr>" +
      "<tr class=\"subtot\"><td>Balance the bank statement should show</td><td class=\"num\"><b>" + drcr(M.exp) + "</b></td></tr>" +
      "<tr><td>Balance as per bank statement" + (auto ? " (from the cleared entries)" : " (typed above)") + "</td><td class=\"num\">" + (has ? drcr(stmt) : "<span class=\"muted\">Type it above</span>") + "</td></tr>" +
      "<tr class=\"subtot\"><td>Difference</td><td class=\"num " + (has && Math.abs(diff) >= 1 ? "neg" : "") + "\">" + (has ? (Math.abs(diff) < 1 ? "0.00 (agrees)" : drcr(diff)) : "") + "</td></tr></tbody></table></div>" +
      "<p class=\"muted fsx-n\">Bank balances are shown from the company's side: Dr = money in the bank, Cr = overdraft." + (has && Math.abs(diff) >= 1 ? " A difference means something on the statement is not in the books (bank charges, profit, a returned cheque) or a clearing date is missing or wrong." : "") + "</p>" +
      "<div class=\"actions\"><label for=\"fxName\" class=\"muted\">Prepared by <input id=\"fxName\" value=\"" + esc(nm) + "\" style=\"width:180px\"></label><button type=\"button\" class=\"btn\" id=\"fxSave\">Save draft</button><button type=\"button\" class=\"btn pri\" id=\"fxDone\"" + (has && Math.abs(diff) < 1 ? "" : " disabled title=\"Type the statement balance; the difference must be 0\"") + ">Mark reconciled</button></div><p class=\"err\" id=\"fxErr\"></p></div>";
    // uncleared
    h += "<div class=\"card\"><h3>Unpresented / uncleared cheques & payments (" + un.length + ") <small>Total " + drcr(unTot) + "</small></h3>" +
      "<div class=\"ctls fsx-tools\"><label for=\"fxKind\">Show <select id=\"fxKind\"><option value=\"\">Cheques and online</option><option value=\"Cheque\"" + (f === "Cheque" ? " selected" : "") + ">Cheques only</option><option value=\"Online\"" + (f === "Online" ? " selected" : "") + ">Online / portal only</option></select></label>" +
      "<label for=\"fxQ\">Find <input id=\"fxQ\" value=\"" + esc(q) + "\" placeholder=\"Voucher, cheque no., name, amount\" autocomplete=\"off\"></label>" +
      "<span style=\"flex:1\"></span><label for=\"fxSetD\">Clearing date for ticked rows <input type=\"date\" id=\"fxSetD\" value=\"" + esc(X.setD || "") + "\"></label><button type=\"button\" class=\"btn\" id=\"fxApply\">Set date</button><button type=\"button\" class=\"btn pri\" id=\"fxClear\">Clear selected</button></div>" +
      "<p class=\"muted fsx-n\">Put the date the entry appears on the bank statement on each row (or tick rows and use Set date), then Clear selected: cleared rows move to Period activity." + (M.nPair ? " " + M.nPair + " entries are a voucher and its reversal that cancel each other and are left out." : "") + "</p>" +
      "<div class=\"tw\"><table class=\"fsx-un\"><thead><tr><th><input type=\"checkbox\" id=\"fxAll\" aria-label=\"Tick all\"></th><th>Date</th><th>Vr no.</th><th>Narration</th><th>Reference</th><th>Type</th><th class=\"num\">Amount</th><th class=\"num\">Days</th><th>Clearing date</th><th></th></tr></thead><tbody>" +
      (un.length ? un.map(function (x) {
        var j = x.j, days = Math.max(0, Math.round((new Date(X.asOf + "T00:00:00") - new Date(j.date + "T00:00:00")) / 864e5)), p = X.pend[x.k] || (x.cd > X.asOf ? x.cd : "");
        var txt = [j.ref, j.payee, j.narration, j.chequeNo, num(x.v)].join(" ").toLowerCase();
        return "<tr data-fxrow=\"" + esc(x.k) + "\" data-fxt=\"" + esc(txt) + "\"" + (q && txt.indexOf(q.toLowerCase()) < 0 ? " style=\"display:none\"" : "") + "><td><input type=\"checkbox\" data-fxk=\"" + esc(x.k) + "\"" + (X.sel[x.k] ? " checked" : "") + " aria-label=\"Select " + esc(j.ref || "") + "\"></td><td>" + esc(fd(j.date)) + "</td><td class=\"mono\">" + esc(j.ref || "") + "</td><td>" + esc(((j.payee ? j.payee + " – " : "") + String(j.narration || "")).slice(0, 90)) + "</td><td>" + (j.chequeNo ? "<b>" + esc(j.chequeNo) + "</b>" : "<span class=\"muted\">–</span>") + "</td><td>" + esc(x.kind) + "</td><td class=\"num\">" + num(x.v) + (x.v > 0 ? " Dr" : " Cr") + "</td><td class=\"num" + (days > 180 ? " neg" : "") + "\">" + days + "</td><td><input type=\"date\" data-fxd=\"" + esc(x.k) + "\" value=\"" + esc(p) + "\"></td><td><button type=\"button\" class=\"btn sm\" data-fxone=\"" + esc(x.k) + "\" title=\"Clear this entry on the date in its row\">Clear</button></td></tr>";
      }).join("") : "<tr><td colspan=\"10\" class=\"muted\">Nothing uncleared up to " + esc(fd(X.asOf)) + ".</td></tr>") +
      "</tbody><tfoot><tr><td colspan=\"6\">Total</td><td class=\"num\">" + drcr(unTot) + "</td><td colspan=\"3\"></td></tr></tfoot></table></div></div>";
    // period activity
    var run = M.open, rin = 0, rout = 0;
    h += "<div class=\"card\"><h3>Bank statement & period activity (" + M.act.length + ")</h3>" +
      "<div class=\"ctls fsx-tools\"><label for=\"fxFrom\">Date from <input type=\"date\" id=\"fxFrom\" value=\"" + esc(X.from) + "\"></label><label for=\"fxTo\">Date to <input type=\"date\" id=\"fxTo\" value=\"" + esc(X.to) + "\"></label><span style=\"flex:1\"></span><button type=\"button\" class=\"btn\" id=\"fxCsv\">Excel</button></div>" +
      "<div class=\"tw\"><table class=\"fsx-act\"><thead><tr><th>Clearing date</th><th>Vr date</th><th>Vr no.</th><th>Narration</th><th>Reference</th><th class=\"num\">Debit</th><th class=\"num\">Credit</th><th class=\"num\">Balance</th><th></th></tr></thead><tbody>" +
      "<tr class=\"subtot\"><td>" + esc(fd(dayBefore(X.from))) + "</td><td colspan=\"6\">Opening balance on the bank statement</td><td class=\"num\">" + drcr(M.open) + "</td><td></td></tr>" +
      M.act.map(function (x) {
        var j = x.j; run += x.v; if (x.v > 0) rin += x.v; else rout -= x.v;
        var canUndo = !x.lk && !x.auto && !(M.upto && x.cd <= M.upto);
        return "<tr><td>" + esc(fd(x.cd)) + "</td><td>" + esc(fd(j.date)) + "</td><td class=\"mono\">" + esc(j.ref || "") + "</td><td>" + esc(((j.payee ? j.payee + " – " : "") + String(j.narration || "")).slice(0, 80)) + "</td><td>" + esc(j.chequeNo || "") + "</td><td class=\"num\">" + (x.v > 0 ? num(x.v) : "") + "</td><td class=\"num\">" + (x.v < 0 ? num(-x.v) : "") + "</td><td class=\"num\">" + drcr(run) + "</td><td>" + (canUndo ? "<button type=\"button\" class=\"btn sm\" data-fxun=\"" + esc(x.k) + "\">Undo</button>" : "<span class=\"muted\" title=\"" + (x.auto ? "Opening balance" : "On a completed reconciliation") + "\">" + (x.auto ? "Opening" : "Locked") + "</span>") + "</td></tr>";
      }).join("") +
      "</tbody><tfoot><tr><td colspan=\"5\">Closing balance on " + esc(fd(X.to)) + "</td><td class=\"num\">" + num(rin) + "</td><td class=\"num\">" + num(rout) + "</td><td class=\"num\">" + drcr(run) + "</td><td></td></tr></tfoot></table></div></div>";
    V.br.fxLast = { M: M, acc: acc, X: X, stmt: stmt, has: has, diff: diff, recId: recId, rec: rec, auto: auto };
    return "<div class=\"fsx\">" + h + "</div>";
  }

  async function saveClears(map, why) {
    var L = V.br && V.br.fxLast; if (!L) return;
    var cur = L.M.doc || { id: docId(V.ent, L.acc.code), entity: V.ent, account: L.acc.id, accCode: L.acc.code, clr: {} };
    var clr = Object.assign({}, cur.clr || {});
    Object.keys(map).forEach(function (k) { if (map[k]) clr[k] = map[k]; else delete clr[k]; });
    var nm = (typeof approverName === "function" && approverName()) || (window.FS_BRIDGE && window.FS_BRIDGE.name) || "";
    await Store.save(C, Object.assign({}, cur, { clr: clr, lastBy: { name: nm, at: new Date().toISOString(), what: why } }));
  }
  function err(t) { var e = document.getElementById("fxErr"); if (e) { e.textContent = t; e.scrollIntoView({ block: "nearest" }); } else if (typeof toast === "function") toast(t); }

  async function clearKeys(keys) {
    var L = V.br && V.br.fxLast; if (!L) return;
    var X = L.X, map = {}, noDate = 0, early = 0;
    keys.forEach(function (k) {
      var d = X.pend[k];
      if (!okDate(d)) { noDate++; return; }
      if (L.M.upto && d <= L.M.upto) { early++; return; }
      map[k] = d;
    });
    if (!keys.length) { toast("Tick the rows to clear first"); return; }
    if (noDate) { toast(noDate + " row" + (noDate === 1 ? " has" : "s have") + " no clearing date. Put the date from the bank statement first."); return; }
    // a completed reconciliation is locked: an entry it left uncleared can only clear after its date (hassan, 2026-12-21)
    if (early) { toast("The account is reconciled and locked up to " + fd(L.M.upto) + ", and that reconciliation counted " + (early === 1 ? "this entry" : "these entries") + " as not yet on the statement. Use a clearing date after " + fd(L.M.upto) + ". If the bank really shows it on or before " + fd(L.M.upto) + ", that reconciliation was wrong: an ERP admin undoes it in the Classic screen, then clear it and mark it reconciled again."); return; }
    try { await saveClears(map, "clear " + keys.length); keys.forEach(function (k) { delete X.pend[k]; delete X.sel[k]; }); toast(keys.length + " entr" + (keys.length === 1 ? "y" : "ies") + " cleared"); render(); }
    catch (e) { toast("Could not save. You may have view-only access."); }
  }

  function csv() {
    var L = V.br && V.br.fxLast; if (!L) return;
    var q = function (s) { s = String(s == null ? "" : s); return /[",\n]/.test(s) ? "\"" + s.replace(/"/g, "\"\"") + "\"" : s; };
    var run = L.M.open, rows = [["Clearing date", "Voucher date", "Voucher", "Narration", "Reference", "Debit", "Credit", "Balance"], [L.X.from, "", "", "Opening balance", "", "", "", r2(run)]];
    L.M.act.forEach(function (x) { run += x.v; rows.push([x.cd, x.j.date, x.j.ref || "", ((x.j.payee ? x.j.payee + " - " : "") + (x.j.narration || "")), x.j.chequeNo || "", x.v > 0 ? r2(x.v) : "", x.v < 0 ? r2(-x.v) : "", r2(run)]); });
    rows.push([]); rows.push(["Uncleared on " + L.X.asOf]); rows.push(["", "Voucher date", "Voucher", "Narration", "Reference", "Debit", "Credit", "Type"]);
    L.M.un.forEach(function (x) { rows.push(["", x.j.date, x.j.ref || "", ((x.j.payee ? x.j.payee + " - " : "") + (x.j.narration || "")), x.j.chequeNo || "", x.v > 0 ? r2(x.v) : "", x.v < 0 ? r2(-x.v) : "", x.kind]); });
    var blob = new Blob(["\ufeff" + rows.map(function (r) { return r.map(q).join(","); }).join("\r\n")], { type: "text/csv" });
    var a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = "Bank-" + L.acc.code + "-" + L.X.from + "-to-" + L.X.to + ".csv";
    document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }

  function sheet() {
    var L = V.br.fxLast, M = L.M, X = L.X, co = typeof legal === "function" ? legal(V.ent) : V.ent;
    var nm = (document.getElementById("fxName") || {}).value || "";
    var tbl = function (rows, title) {
      if (!rows.length) return "";
      var t = rows.reduce(function (s, x) { return s + Math.abs(x.v); }, 0);
      return "<h4 style=\"margin:12px 0 4px\">" + title + " (" + rows.length + ")</h4><table><thead><tr><th>Date</th><th>Vr no.</th><th>Narration</th><th>Reference</th><th class=\"num\">Amount</th></tr></thead><tbody>" +
        rows.map(function (x) { return "<tr><td>" + esc(fd(x.j.date)) + "</td><td>" + esc(x.j.ref || "") + "</td><td>" + esc(((x.j.payee ? x.j.payee + " – " : "") + String(x.j.narration || "")).slice(0, 70)) + "</td><td>" + esc(x.j.chequeNo || "") + "</td><td class=\"num\">" + num(x.v) + "</td></tr>"; }).join("") +
        "<tr><td colspan=\"4\"><b>Total</b></td><td class=\"num\"><b>" + num(t) + "</b></td></tr></tbody></table>";
    };
    return "<div class=\"co\">" + esc(co) + "</div><h2>BANK RECONCILIATION STATEMENT</h2><p style=\"text-align:center\">" + esc(L.acc.code + " " + L.acc.name) + " · as of " + esc(fd(X.asOf)) + (M.upto ? " · reconciled up to " + esc(fd(M.upto)) : "") + "</p>" +
      "<table><tbody><tr><td>Balance as per bank ledger (books)</td><td class=\"num\">" + drcr(M.book) + "</td></tr><tr><td>Add: payments not yet presented</td><td class=\"num\">" + num(M.unp) + "</td></tr><tr><td>Less: receipts not yet credited by the bank</td><td class=\"num\">(" + num(M.dit) + ")</td></tr>" +
      "<tr><td><b>Balance the bank statement should show</b></td><td class=\"num\"><b>" + drcr(M.exp) + "</b></td></tr>" +
      (L.has ? "<tr><td>Balance as per bank statement</td><td class=\"num\">" + drcr(L.stmt) + "</td></tr><tr><td><b>Difference</b></td><td class=\"num\"><b>" + (Math.abs(L.diff) < 1 ? "0.00" : drcr(L.diff)) + "</b></td></tr>" : "<tr><td>Balance as per bank statement</td><td class=\"num\">not entered</td></tr>") + "</tbody></table>" +
      tbl(M.un.filter(function (x) { return x.v < 0; }), "Unpresented cheques and payments") + tbl(M.un.filter(function (x) { return x.v > 0; }), "Receipts not yet credited by the bank") +
      "<table class=\"sig\"><tbody><tr><td><b>Prepared by</b><br>" + esc(nm) + "<div style=\"margin-top:28px;border-top:1px solid #999\">Signature</div></td><td><b>Checked by (Senior Manager Accounts)</b><div style=\"margin-top:42px;border-top:1px solid #999\">Signature</div></td><td><b>Approved by (GM Finance)</b><div style=\"margin-top:42px;border-top:1px solid #999\">Signature</div></td></tr></tbody></table>";
  }

  async function saveRec(done) {
    var L = V.br && V.br.fxLast; if (!L) return;
    var nm = ((document.getElementById("fxName") || {}).value || "").trim();
    if (!nm) { err("Enter your name (Prepared by)."); return; }
    if (!L.has) { err("Type the closing balance from the bank statement first."); return; }
    if (done && Math.abs(L.diff) >= 1) { err("The difference must be 0 first."); return; }
    if (L.rec && L.rec.status === "Reconciled" && !isAdmin()) { err("This date is already reconciled and locked. Only an ERP admin can undo it."); return; }
    if (L.M.upto && L.X.asOf < L.M.upto) { err("Reconciled up to " + fd(L.M.upto) + " already. Pick a later As of date."); return; }
    // the same record the classic screen writes: cleared = entries cleared on or before the date that no earlier
    // completed reconciliation already holds
    var prior = {};
    (Store.data.bankrecs || []).forEach(function (r) { if (r.entity === V.ent && r.account === L.acc.id && r.status === "Reconciled" && r.stmtDate < L.X.asOf) (r.cleared || []).forEach(function (k) { prior[k] = 1; }); });
    var cleared = L.M.items.filter(function (x) { return x.j.date <= L.X.asOf && x.cd && x.cd <= L.X.asOf && !prior[x.k]; }).map(function (x) { return x.k; });
    // statement balance + receipts in transit - unpresented = books (same sign rule as the classic screen)
    var adj = L.stmt + L.M.dit - L.M.unp, diff = adj - L.M.book;
    try {
      try { localStorage.setItem("hsec-erp-name", nm); } catch (e) {}
      await Store.save("bankrecs", { id: L.recId, entity: V.ent, account: L.acc.id, accCode: L.acc.code, stmtDate: L.X.asOf, stmtBalance: L.stmt, cleared: cleared, book: Math.round(L.M.book), diff: Math.round(diff), status: done ? "Reconciled" : "Draft", stmtAuto: !!L.auto, preparedBy: { name: nm, at: new Date().toISOString() }, via: "statement view" });
      toast(done ? "Reconciliation completed and locked" : "Draft saved"); render();
    } catch (e) { err("Could not save. You may have view-only access" + (L.rec && L.rec.status === "Reconciled" ? ", or this date is locked" : "") + "."); }
  }

  // ---- events ----
  document.addEventListener("click", function (e) {
    var t = e.target && e.target.closest ? e.target.closest("button, input[type=checkbox]") : null; if (!t || !t.closest(".fsx, .fsx-bar")) return;
    var X = V.br && V.br.fx; if (!X && t.id !== "fxNew") return;
    if (t.id === "fxClassic") { setClassic(true); render(); return; }
    if (t.id === "fxNew") { setClassic(false); render(); return; }
    if (t.id === "fxPrint") { if (typeof sheetOpen === "function") sheetOpen(sheet()); return; }
    if (t.id === "fxCsv") { csv(); return; }
    if (t.id === "fxSave") { saveRec(false); return; }
    if (t.id === "fxDone") { saveRec(true); return; }
    if (t.id === "fxAll") {
      document.querySelectorAll(".fsx-un tbody tr[data-fxrow]").forEach(function (tr) { if (tr.style.display === "none") return; var cb = tr.querySelector("input[data-fxk]"); cb.checked = t.checked; if (t.checked) X.sel[cb.dataset.fxk] = 1; else delete X.sel[cb.dataset.fxk]; });
      return;
    }
    if (t.dataset.fxk) { if (t.checked) X.sel[t.dataset.fxk] = 1; else delete X.sel[t.dataset.fxk]; return; }
    if (t.id === "fxApply") {
      var d = (document.getElementById("fxSetD") || {}).value || ""; if (!okDate(d)) { toast("Pick the clearing date first"); return; }
      var n = 0; Object.keys(X.sel).forEach(function (k) { var inp = document.querySelector("input[data-fxd=\"" + k.replace(/"/g, "") + "\"]"); if (inp) { inp.value = d; X.pend[k] = d; n++; } });
      toast(n ? "Date set on " + n + " row" + (n === 1 ? "" : "s") + ". Press Clear selected to save." : "Tick the rows first"); return;
    }
    if (t.id === "fxClear") { clearKeys(Object.keys(X.sel).filter(function (k) { return document.querySelector("input[data-fxk=\"" + k.replace(/"/g, "") + "\"]"); })); return; }
    if (t.dataset.fxone) { clearKeys([t.dataset.fxone]); return; }
    if (t.dataset.fxun) {
      var k = t.dataset.fxun; saveClears((function () { var m = {}; m[k] = ""; return m; })(), "undo").then(function () { toast("Moved back to uncleared"); render(); }).catch(function () { toast("Could not save. You may have view-only access."); });
    }
  }, true);
  document.addEventListener("change", function (e) {
    var t = e.target; if (!t || !t.closest || !t.closest(".fsx")) return;
    var X = V.br && V.br.fx; if (!X) return;
    if (t.id === "fxAsOf" && okDate(t.value)) { X.asOf = t.value; if (X.toAuto) { X.to = t.value; X.from = t.value.slice(0, 8) + "01"; } render(); return; }
    if (t.id === "fxFrom" && okDate(t.value)) { X.from = t.value; render(); return; }
    if (t.id === "fxTo" && okDate(t.value)) { X.to = t.value; X.toAuto = false; render(); return; }
    if (t.id === "fxBal") { var a = (V.br.fxLast || {}).acc; if (a) X.bal[a.id + "|" + X.asOf] = t.value.trim(); render(); return; }
    if (t.id === "fxKind") { X.kind = t.value; render(); return; }
    if (t.id === "fxSetD") { X.setD = t.value; return; }
    if (t.id === "fxName") { X.name = t.value.trim(); return; }
    if (t.dataset.fxd) { if (okDate(t.value)) X.pend[t.dataset.fxd] = t.value; else delete X.pend[t.dataset.fxd]; var cb = document.querySelector("input[data-fxk=\"" + t.dataset.fxd.replace(/"/g, "") + "\"]"); if (cb && okDate(t.value) && !cb.checked) { cb.checked = true; X.sel[t.dataset.fxd] = 1; } }
  }, true);
  document.addEventListener("input", function (e) {
    var t = e.target; if (!t || t.id !== "fxQ") return;
    var X = V.br && V.br.fx; if (X) X.q = t.value;
    var q = t.value.trim().toLowerCase();
    document.querySelectorAll(".fsx-un tbody tr[data-fxrow]").forEach(function (tr) { var w = !q || (tr.dataset.fxt || "").indexOf(q) >= 0 ? "" : "none"; if (tr.style.display !== w) tr.style.display = w; });
  }, true);
  document.addEventListener("keydown", function (e) { if (e.target && e.target.closest && e.target.closest(".fsx") && /^(INPUT|SELECT)$/.test(e.target.tagName)) e.stopPropagation(); }, true);

  var css = ".fsx-badges{display:flex;flex-wrap:wrap;gap:8px;margin:4px 0 12px}.fsx-b{border:1px solid var(--line,#d0d7e2);border-radius:999px;padding:3px 12px;font-size:13px;background:var(--card,#fff)}" +
    ".fsx-b.ok{border-color:#2e7d32;color:#2e7d32}.fsx-b.warn{border-color:#b26a00;color:#b26a00}.fsx .card{margin-bottom:14px}.fsx-n{margin:6px 0}" +
    ".fsx-tools{margin:6px 0}.fsx-un input[type=date]{width:140px}.fsx-un td,.fsx-act td{vertical-align:middle}.fsx-sum table{max-width:760px}" +
    ".fsx-bar{display:flex;gap:10px;align-items:center;margin:0 0 10px}@media print{.fsx-bar{display:none}}";

  function hook() {
    if (typeof Store === "undefined" || !Store.ready || typeof brecView !== "function" || typeof brState !== "function" || typeof V === "undefined" || typeof COLLS === "undefined") return false;
    if (brecView.fsX) return true;
    if (COLLS.indexOf(C) < 0) COLLS.push(C);
    if (!Array.isArray(Store.data[C])) Store.data[C] = [];
    if (Store.db) Store.db.collection(C).onSnapshot(function (s) {
      Store.data[C] = s.docs.map(function (d) { return Object.assign({ id: d.id }, d.data()); });
      if (typeof scheduleRender === "function") scheduleRender();
    });
    var st = document.createElement("style"); st.textContent = css; document.head.appendChild(st);
    var old = brecView;
    brecView = function () { // eslint-disable-line no-global-assign
      if (V.ent === "All") return old();
      if (classic()) { var h0 = old(); return /brAcc/.test(h0) ? "<div class=\"fsx-bar\"><button type=\"button\" class=\"btn\" id=\"fxNew\">Statement view (clearing dates)</button><span class=\"muted\">The tick-box screen. The statement view puts a clearing date on each cheque and transfer.</span></div>" + h0 : h0; }
      var h = old(); if (!/brAcc/.test(h)) return h; // no ledger / no bank accounts: the app's own message
      try { return view(); } catch (e) { if (window.console) console.error(e); return h; }
    };
    brecView.fsX = 1;
    if (typeof render === "function") render();
    return true;
  }
  if (!hook()) { var n = 0, iv = setInterval(function () { if (hook() || ++n > 600) clearInterval(iv); }, 100); }
  window.FS_BRX = { model: model, docId: docId };
})();
