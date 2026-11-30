// Monthly expenses switched off (hassan, 2026-11-30: "exclude the monthly module from the system along with all the
// data"). Payables loses the "Monthly expenses", "Pay monthly expenses" and "Monthly posting report" tabs, the
// setup checklist row and the "+ New" entry, and monthly expense setups stop posting accruals (recDue returns nothing).
// Ijarah / lease months use the same pay and posting screens, so while any lease exists those two tabs stay and lease
// accruals carry on.
// Same day, "delete the module including all the vouchers as well": an ERP admin gets a Payables tab "Remove monthly
// expenses" while any of its data is left. It lists every setup, month and voucher (posted or not, accruals and
// payments), and one press deletes them all; the server allows an admin to delete posted monthly-expense vouchers
// (never lease months) and its history table keeps a copy. The tab disappears once nothing is left.
(function () {
  /* global MODS, recDue, NEW_MENU, Store, special, render, esc, fmt, fdate, toast, TAB_HOME */
  var safe = function (f, d) { try { return f(); } catch (e) { return d; } };
  var done = false;
  function hasLeases() { return safe(function () { return (Store.data.leases || []).length > 0; }, false); }
  function prune() {
    var t = MODS.e_ap && MODS.e_ap.tabs; if (!t) return;
    var drop = hasLeases() ? ["recexp"] : ["recexp", "recpay", "reclog"];
    for (var i = t.length - 1; i >= 0; i--) if (drop.indexOf(t[i][0]) >= 0) t.splice(i, 1);
    safe(function () { NEW_MENU.forEach(function (g) { var xs = g[1]; for (var k = xs.length - 1; k >= 0; k--) if (xs[k][0] === "recexp") xs.splice(k, 1); }); }, null);
  }
  var isLease = function (id) { return /^rm-lease-/.test(String(id || "")); };
  function left() {
    var D = Store.data || {};
    var setups = (D.recexp || []), months = (D.recmon || []).filter(function (m) { return !isLease(m.id); });
    var jvs = (D.journals || []).filter(function (j) { return j.source && j.source.c === "recmon" && !isLease(j.source.id); });
    return { setups: setups, months: months, jvs: jvs, n: setups.length + months.length + jvs.length };
  }
  var DEL = { busy: false, sure: false, msg: "" };
  function delView() {
    if (!window.FS_ADMIN) return '<div class="panel empty"><b>Only an ERP admin can remove these records</b></div>';
    var L = left();
    if (!L.n) return '<div class="panel empty"><b>Nothing left</b>Monthly expenses has no setups, months or vouchers.</div>';
    var tot = function (j) { return (j.lines || []).reduce(function (a, l) { return a + (+l.debit || 0); }, 0); };
    var rows = L.jvs.slice().sort(function (a, b) { return String(a.date).localeCompare(String(b.date)); }).map(function (j) {
      return "<tr><td>" + fdate(j.date) + '</td><td><span class="fs-vlink">' + esc(j.ref || "") + "</span></td><td>" + esc(j.entity || "") + "</td><td>" + esc(j.source.ev === "pay" ? "Payment" : "Accrual") + "</td><td>" + esc(j.payee || j.narration || "") + "</td><td>" + esc(j.status || "") + '</td><td class="num">' + fmt(tot(j)) + "</td></tr>"; }).join("");
    var posted = L.jvs.filter(function (j) { return j.status === "Posted"; }).length, paid = L.jvs.filter(function (j) { return j.source.ev === "pay" && j.status === "Posted"; }).length;
    return '<div class="card" style="max-width:980px"><h3>Remove Monthly expenses and all its vouchers</h3>'
      + "<p>" + L.setups.length + " setup(s), " + L.months.length + " month row(s) and " + L.jvs.length + " voucher(s) (" + posted + " posted) will be deleted. The ledger changes: every amount these vouchers put in the books comes out.</p>"
      + (paid ? '<p class="note"><b>' + paid + " of them are payments out of the bank.</b> Deleting them puts that money back in the bank balance in the books. If the rent was really paid, enter it again as a bill and payment.</p>" : "")
      + '<div class="tw"><table><thead><tr><th>Date</th><th>Voucher</th><th>Company</th><th>Kind</th><th>Payee / narration</th><th>Status</th><th class="num">Amount</th></tr></thead><tbody>' + (rows || '<tr><td colspan="7" class="empty">No vouchers.</td></tr>') + "</tbody></table></div>"
      + '<div class="actions" style="margin-top:12px">' + (DEL.sure ? '<button type="button" class="btn danger" id="fsRecDelGo"' + (DEL.busy ? " disabled" : "") + ">" + (DEL.busy ? "Deleting…" : "Yes, delete all " + L.n + " records") + '</button> <button type="button" class="btn" id="fsRecDelNo">Cancel</button>'
        : '<button type="button" class="btn danger" id="fsRecDel">Delete all of this</button>') + "</div>"
      + (DEL.msg ? '<p class="err">' + esc(DEL.msg) + "</p>" : "") + "</div>";
  }
  async function delAll() {
    var L = left(), fail = [], k = 0; DEL.busy = true; render();
    var order = [["journals", L.jvs.filter(function (j) { return j.status !== "Posted"; })], ["journals", L.jvs.filter(function (j) { return j.status === "Posted"; })], ["recmon", L.months], ["recexp", L.setups]];
    for (var i = 0; i < order.length; i++) {
      var c = order[i][0], xs = order[i][1].slice();
      for (var x = 0; x < xs.length; x++) { try { await Store.remove(c, xs[x].id); k++; } catch (e) { fail.push((xs[x].ref || xs[x].name || xs[x].id) + ": " + (e.message || e)); } }
    }
    DEL.busy = false; DEL.sure = false; DEL.msg = fail.length ? fail.length + " could not be deleted: " + fail.slice(0, 5).join("; ") : "";
    safe(function () { toast(k + " Monthly expenses record(s) deleted."); }, null);
    syncTab(); render();
  }
  function syncTab() {
    var t = MODS.e_ap && MODS.e_ap.tabs; if (!t) return;
    var want = !!window.FS_ADMIN && left().n > 0, at = t.findIndex(function (x) { return x[0] === "recdel"; });
    if (want && at < 0) t.push(["recdel", "Remove monthly expenses"]);
    if (!want && at >= 0) t.splice(at, 1);
  }
  document.addEventListener("click", function (e) {
    var t = e.target; if (!t || !t.id || !/^fsRecDel/.test(t.id)) return;
    if (t.id === "fsRecDel") { DEL.sure = true; render(); }
    else if (t.id === "fsRecDelNo") { DEL.sure = false; render(); }
    else if (t.id === "fsRecDelGo" && !DEL.busy) delAll();
  });

  function init() {
    if (done) return true;
    if (typeof MODS === "undefined" || !MODS.e_ap || typeof recDue !== "function" || typeof special !== "function") return false;
    recDue = function () { return []; };
    prune(); done = true;
    if (typeof TAB_HOME !== "undefined") TAB_HOME.recdel = "e_ap";
    var oldSp = special;
    special = function (tab) { return tab === "recdel" ? safe(delView, "") : oldSp.apply(this, arguments); };
    // leases arrive with the data: re-check once loaded, and if someone lands on a hidden tab, go to Invoices
    var n = 0, t = setInterval(function () { safe(prune, null); safe(syncTab, null); if (++n > 40) clearInterval(t); }, 3000);
    window.addEventListener("hashchange", function () { if (/^#e_ap\/recexp/.test(location.hash) || (!hasLeases() && /^#e_ap\/rec(pay|log)/.test(location.hash))) location.hash = "#e_ap/payables"; });
    return true;
  }
  if (!safe(init, false)) { var k = 0, iv = setInterval(function () { if (safe(init, false) || ++k > 1200) clearInterval(iv); }, 250); }
})();
