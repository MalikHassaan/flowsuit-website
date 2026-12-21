// Medical allowance only for the employees it is given to (hassan, 2026-12-21: "10% medical allowance is not for all the
// staff, only for Malik Muhammad Hassan and Seema, rest this is not applicable"). Employee form gets "Medical allowance
// applies?" (Yes / No, blank = No). When the gross is split by the HR setup percentages and the answer is not Yes, the
// medical share is moved to Other allowances: the gross stays the same, Medical shows 0, and the medical tax exemption
// (up to the HR setup % of basic) no longer applies to that employee. Salaries with typed components are not touched.
(function () {
  /* global S, empPay */
  var num = function (x) { return +x || 0; };
  var KS = ["basic", "hra", "utilities", "medical", "conveyance", "otherAllow"];
  var fieldDone = false, n = 0;
  var t = setInterval(function () {
    try {
      if (!fieldDone && typeof S !== "undefined" && S.employees && Array.isArray(S.employees.fields)) {
        var F = S.employees.fields;
        if (!F.some(function (f) { return f.k === "medAllow"; })) {
          var at = F.findIndex(function (f) { return f.k === "grossSalary"; });
          F.splice(at < 0 ? F.length : at + 1, 0, { k: "medAllow", l: "Medical allowance applies?", t: "select", o: ["No", "Yes"],
            hint: "No (or blank): the medical share of the gross goes to Other allowances. Only employees entitled to the medical allowance get Yes." });
        }
        fieldDone = true;
      }
      if (typeof empPay === "function" && !empPay.fsMed) {
        var old = empPay;
        empPay = function (e) { // eslint-disable-line no-global-assign
          var o = old.apply(this, arguments);
          try {
            if (!o || !e || e.medAllow === "Yes" || KS.some(function (k) { return num(e[k]); }) || !num(o.medical)) return o;
            o.otherAllow = num(o.otherAllow) + num(o.medical); o.medical = 0;
          } catch (x) { /* keep the app's split */ }
          return o;
        };
        empPay.fsMed = 1;
      }
    } catch (x) { /* never break the page */ }
    if ((fieldDone && typeof empPay === "function" && empPay.fsMed) || ++n > 600) clearInterval(t);
  }, 100);
})();
