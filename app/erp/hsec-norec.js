// Monthly expenses switched off (hassan, 2026-11-30: "exclude the monthly module from the system along with all the
// data"). Payables loses the "Monthly expenses", "Pay monthly expenses" and "Monthly posting report" tabs, the
// setup checklist row and the "+ New" entry, and monthly expense setups stop posting accruals (recDue returns nothing).
// Ijarah / lease months use the same pay and posting screens, so while any lease exists those two tabs stay and lease
// accruals carry on. Records are not deleted here.
(function () {
  /* global MODS, recDue, NEW_MENU, Store */
  var safe = function (f, d) { try { return f(); } catch (e) { return d; } };
  var done = false;
  function hasLeases() { return safe(function () { return (Store.data.leases || []).length > 0; }, false); }
  function prune() {
    var t = MODS.e_ap && MODS.e_ap.tabs; if (!t) return;
    var drop = hasLeases() ? ["recexp"] : ["recexp", "recpay", "reclog"];
    for (var i = t.length - 1; i >= 0; i--) if (drop.indexOf(t[i][0]) >= 0) t.splice(i, 1);
    safe(function () { NEW_MENU.forEach(function (g) { var xs = g[1]; for (var k = xs.length - 1; k >= 0; k--) if (xs[k][0] === "recexp") xs.splice(k, 1); }); }, null);
  }
  function init() {
    if (done) return true;
    if (typeof MODS === "undefined" || !MODS.e_ap || typeof recDue !== "function") return false;
    recDue = function () { return []; };
    prune(); done = true;
    // leases arrive with the data: re-check once loaded, and if someone lands on a hidden tab, go to Invoices
    var n = 0, t = setInterval(function () { safe(prune, null); if (++n > 40) clearInterval(t); }, 3000);
    window.addEventListener("hashchange", function () { if (/^#e_ap\/recexp/.test(location.hash) || (!hasLeases() && /^#e_ap\/rec(pay|log)/.test(location.hash))) location.hash = "#e_ap/payables"; });
    return true;
  }
  if (!safe(init, false)) { var k = 0, iv = setInterval(function () { if (safe(init, false) || ++k > 1200) clearInterval(iv); }, 250); }
})();
