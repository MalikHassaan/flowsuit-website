// Leave rules shared with the Attendance leave form (leave-flow.php, hassan 2026-12-21):
//  * a half-day leave request (half = "Yes", made from Attendance) counts 0.5 day;
//  * Annual leave is earned only after one full year of service; in the year the year is completed, in proportion to the
//    months left (Casual and Sick stay in proportion from joining, as before).
(function () {
  /* global leaveDays, leaveBal, Store, HR, dt, n */
  var n0 = 0, t = setInterval(function () {
    try {
      if (typeof leaveDays === "function" && !leaveDays.fsHalf) {
        var oldD = leaveDays;
        leaveDays = function (r) { var d = oldD.apply(this, arguments); return r && r.half === "Yes" ? Math.min(0.5, d) : d; }; // eslint-disable-line no-global-assign
        leaveDays.fsHalf = 1;
      }
      if (typeof leaveBal === "function" && !leaveBal.fsYear) {
        var oldB = leaveBal;
        leaveBal = function (empId, type, year) { // eslint-disable-line no-global-assign
          var b = oldB.apply(this, arguments);
          try {
            if (type !== "Annual") return b;
            var e = (Store.data.employees || []).find(function (x) { return x.id === empId; }) || {};
            if (!e.joinDate) return b;
            var j = new Date(e.joinDate + "T00:00:00"); if (isNaN(j)) return b;
            var done = new Date(j.getFullYear() + 1, j.getMonth(), j.getDate()), ent = +(HR().leave || {}).Annual || 0, months;
            if (done.getFullYear() > year) months = 0; else if (done.getFullYear() === year) months = 12 - done.getMonth(); else months = 12;
            var en = Math.round(ent * months / 12 * 2) / 2;
            return Object.assign({}, b, { entitled: en, bal: en - b.used });
          } catch (x) { return b; }
        };
        leaveBal.fsYear = 1;
      }
    } catch (x) { /* never break the page */ }
    if ((typeof leaveDays === "function" && leaveDays.fsHalf && typeof leaveBal === "function" && leaveBal.fsYear) || ++n0 > 600) clearInterval(t);
  }, 100);
})();
