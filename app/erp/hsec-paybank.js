// Supplier payments: the bank is chosen by hand (hassan, 2026-12-16: "while making this payment the system auto picks
// the bank which is wrong, bank should be selected manually"). The app pre-selected the default bank account (121004
// "Bank 1") on Payables › Pay bills and on a bill's / invoice's "Record payment / receipt" form. Both now start on
// "Choose the bank or cash account" and refuse to make the voucher until one is picked.
(function () {
  /* global V */
  var BL = "— Choose the bank or cash account —";
  function blank(sel) { if (!sel.querySelector("option[value=\"\"]")) sel.insertAdjacentHTML("afterbegin", "<option value=\"\">" + BL + "</option>"); }
  function sweep() {
    var pb = document.getElementById("pbBank");
    if (pb && typeof V !== "undefined" && V && V.pb) {
      if (V.pb.fsEnt !== V.pb.ent) { V.pb.fsEnt = V.pb.ent; V.pb.fsPicked = false; }
      blank(pb);
      if (!V.pb.fsPicked) { if (pb.value !== "") pb.value = ""; V.pb.bank = ""; }
    }
    var py = document.getElementById("pay_bank");
    if (py && !py.hasAttribute("data-fsb")) { py.setAttribute("data-fsb", "1"); blank(py); py.value = ""; }
  }
  document.addEventListener("change", function (e) {
    var t = e.target; if (t && t.id === "pbBank" && typeof V !== "undefined" && V && V.pb) V.pb.fsPicked = t.value !== "";
  }, true);
  document.addEventListener("click", function (e) {
    var b = e.target && e.target.closest && e.target.closest("#docPay"); if (!b) return;
    var s = document.getElementById("pay_bank"); if (!s || s.value) return;
    e.preventDefault(); e.stopImmediatePropagation();
    var er = document.getElementById("docErr"); if (er) er.textContent = "Choose the bank or cash account to " + (/receipt/i.test(b.textContent) ? "receive into." : "pay from.");
    s.focus();
  }, true);
  var busy = 0;
  function run() { if (busy) return; busy = 1; try { sweep(); } catch (x) {} busy = 0; }
  if (typeof MutationObserver === "function") new MutationObserver(run).observe(document.documentElement, { childList: true, subtree: true });
  setInterval(run, 800);
})();
