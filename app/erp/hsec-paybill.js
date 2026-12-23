// "Pay this bill" with "Group – all companies" picked opened Payments on "Choose one entity" (hassan, 2026-12-23:
// "when I click on pay this bill it is not showing in payments"). Payments work for one company at a time, so the click
// first switches the company to the bill's own, the way the app's own shortcuts do (V.ent + localStorage hsec-erp-ent).
(function () {
  /* global V, F */
  document.addEventListener("click", function (e) {
    var b = e.target && e.target.closest && e.target.closest("button, a");
    if (!b || !/^\s*Pay this bill\s*$/i.test(b.textContent || "")) return;
    try {
      if (typeof V === "undefined" || !V || V.ent !== "All") return;
      var ent = typeof F !== "undefined" && F && F.rec && F.rec.entity;
      if (!ent) return;
      V.ent = ent;
      try { localStorage.setItem("hsec-erp-ent", ent); } catch (x) { /* private mode */ }
    } catch (x) { /* app not ready */ }
  }, true);
})();
