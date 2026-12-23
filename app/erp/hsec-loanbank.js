// Staff loan: the bank is picked by hand (hassan, 2026-12-23: "when the loan is booked, when we go to post to the
// ledger the bank was auto selected; it should not be auto selected"). The app's "Post loan disbursement voucher" put
// the default bank account (ppId("bank"), e.g. 121004) on the credit line without asking. A "Paid from" select, blank at
// first, now sits beside that button; the button refuses until a bank or cash account is chosen, and the voucher's
// credit line uses that account. Same rule as hsec-paybank.js for bills and receipts.
(function () {
  /* global POSTERS, Store, F, isPost */
  var BL = "— Choose the bank or cash account —";
  function banks(ent) {
    var ok = typeof isPost === "function" ? isPost : function () { return true; };
    return Store.data.accounts.filter(function (a) { return ok(a) && /^1210/.test(String(a.code || "")) && (!ent || !a.entity || a.entity === ent) && a.hidden !== "Yes"; })
      .sort(function (a, b) { return String(a.code).localeCompare(String(b.code)); });
  }
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;" }[c]; }); }
  function onLoan() { return typeof F !== "undefined" && F && F.c === "loans"; }
  function empEnt() {
    var e = onLoan() && F.rec && Store.data.employees.find(function (x) { return x.id === F.rec.employee; });
    return (e && e.entity) || "";
  }
  var pick = "";   // the hand pick, kept across the app's redraws of the form
  var pickFor = null;
  function hook() {
    if (typeof POSTERS === "undefined" || !POSTERS.loans || !POSTERS.loans.disburse || typeof Store === "undefined" || !Store.data || !Store.data.accounts) return false;
    var P = POSTERS.loans.disburse;
    if (P.fsBank) return true;
    var build = P.build;
    P.build = function (r) {
      var j = build.apply(this, arguments);
      if (pick && j && Array.isArray(j.lines)) {
        j.lines.forEach(function (l) { if (Number(l.credit) > 0 && !Number(l.debit)) l.account = pick; });
      }
      return j;
    };
    P.fsBank = 1;
    return true;
  }
  function sweep() {
    if (!onLoan()) { pick = ""; pickFor = null; return; }
    var id = F.rec && F.rec.id;
    if (pickFor !== id) { pickFor = id; pick = ""; }
    var btn = document.querySelector('#frm [data-gpost="disburse"]');
    if (!btn || btn.previousElementSibling && btn.previousElementSibling.classList.contains("fs-lnbank")) {
      var s0 = document.getElementById("fsLnBank"); if (s0 && s0.value) pick = s0.value; else if (s0 && pick) s0.value = pick;
      return;
    }
    var list = banks(empEnt());
    var w = document.createElement("label");
    w.className = "fs-lnbank"; w.style.cssText = "display:inline-flex;align-items:center;gap:6px;margin-right:8px";
    w.innerHTML = 'Paid from <select id="fsLnBank"><option value="">' + BL + "</option>" +
      list.map(function (a) { return '<option value="' + esc(a.id) + '">' + esc(a.code + " " + a.name) + "</option>"; }).join("") + "</select>";
    btn.insertAdjacentElement("beforebegin", w);
    w.querySelector("select").value = pick;
  }
  ["change", "input"].forEach(function (ev) { document.addEventListener(ev, function (e) { if (e.target && e.target.id === "fsLnBank") pick = e.target.value; }, true); });
  document.addEventListener("click", function (e) {
    var b = e.target && e.target.closest && e.target.closest('[data-gpost="disburse"]');
    if (!b || !onLoan()) return;
    hook();
    var sel = document.getElementById("fsLnBank"); if (sel) pick = sel.value;
    if (!pick) {
      e.preventDefault(); e.stopImmediatePropagation();
      var er = document.getElementById("docErr"); if (er) er.textContent = "Choose the bank or cash account the loan is paid from.";
      var s = document.getElementById("fsLnBank"); if (s) try { s.focus(); } catch (x) { /* ignore */ }
    }
  }, true);
  var due = false;
  function run() { if (due) return; due = true; requestAnimationFrame(function () { due = false; try { hook(); sweep(); } catch (x) { /* never break the page */ } }); }
  function start() {
    if (!document.body) return setTimeout(start, 100);
    new MutationObserver(run).observe(document.body, { childList: true, subtree: true });
    run();
  }
  start();
})();
