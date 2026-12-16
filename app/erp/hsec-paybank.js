// Bank chosen by hand (hassan, 2026-12-16: "while making this payment the system auto picks the bank which is wrong,
// bank should be selected manually", then "make bank selection mandatory"). The app pre-selected the default bank
// account (121004 "Bank 1") on Payables › Pay bills, on a bill's / invoice's "Record payment / receipt" form, on
// Receive payments and on Retention money release. All start on "Choose the bank or cash account" and refuse to make
// the voucher until one is picked.
(function () {
  /* global V, toast */
  var BL = "— Choose the bank or cash account —";
  function blank(sel) { if (!sel.querySelector("option[value=\"\"]")) sel.insertAdjacentHTML("afterbegin", "<option value=\"\">" + BL + "</option>"); }
  // stateful pickers: the app keeps the bank in a view state and re-defaults it when empty, so remember a hand pick
  var ST = [["pbBank", "pb"], ["rcBank", "rcp"]];
  function sweep() {
    ST.forEach(function (x) {
      var sel = document.getElementById(x[0]), P = typeof V !== "undefined" && V ? V[x[1]] : null; if (!sel || !P) return;
      var k = "fs_" + x[0];
      if (P[k + "Ent"] !== P.ent) { P[k + "Ent"] = P.ent; P[k] = false; }
      blank(sel);
      if (!P[k]) { if (sel.value !== "") sel.value = ""; P.bank = ""; }
    });
    // one-off pickers (Record payment / receipt on a bill or invoice, Retention release): blank when first drawn
    [].slice.call(document.querySelectorAll("#pay_bank, select[data-rtb]")).forEach(function (sel) {
      if (sel.hasAttribute("data-fsb")) return; sel.setAttribute("data-fsb", "1"); blank(sel); sel.value = "";
    });
  }
  document.addEventListener("change", function (e) {
    var t = e.target; if (!t || typeof V === "undefined" || !V) return;
    ST.forEach(function (x) { if (t.id === x[0] && V[x[1]]) V[x[1]]["fs_" + x[0]] = t.value !== ""; });
  }, true);
  // the buttons that make the voucher refuse while their bank is blank
  function need(e, sel, msg) {
    if (!sel || sel.value) return;
    e.preventDefault(); e.stopImmediatePropagation();
    var er = document.getElementById("docErr") || document.getElementById("pbErr");
    if (er && er.offsetParent !== null) er.textContent = msg; else if (typeof toast === "function") toast(msg);
    try { sel.focus(); } catch (x) {}
  }
  document.addEventListener("click", function (e) {
    var t = e.target && e.target.closest && e.target.closest("#docPay, [data-retgo], #rcGo, #pbGo");
    if (!t) return;
    var recv = t.id === "rcGo" || /receipt|receive|collect/i.test(t.textContent || "");
    var msg = "Choose the bank or cash account to " + (recv ? "receive into." : "pay from.");
    if (t.id === "docPay") need(e, document.getElementById("pay_bank"), msg);
    else if (t.id === "rcGo") need(e, document.getElementById("rcBank"), msg);
    else if (t.id === "pbGo") need(e, document.getElementById("pbBank"), msg);
    else need(e, document.querySelector("select[data-rtb=\"" + t.getAttribute("data-retgo") + "\"]"), msg);
  }, true);
  var due = false;
  function run() { if (due) return; due = true; requestAnimationFrame(function () { due = false; try { sweep(); } catch (x) {} }); }
  if (typeof MutationObserver === "function") new MutationObserver(run).observe(document.documentElement, { childList: true, subtree: true });
  setInterval(run, 800);
})();
