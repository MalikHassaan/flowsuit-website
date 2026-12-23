// Withholding rates for tax year 2027 (FY 2026-27) (hassan, 2026-12-23: "why it says 16%, it's 15%… update it
// automatically"). FBR publishes no rate feed, so the rates are set here once a year after the Finance Act. The app's
// built-in table (WHT_DEF) still had old figures, e.g. 153(1)(b) services 16% for individuals / AOPs. This add-on:
//  * replaces the built-in table with the FY 2026-27 rates and adds the separate 153(1)(b) service kinds;
//  * when an admin opens HSEC and Setup › Tax rates was saved before, updates each row still at the app's old default
//    (rows someone changed by hand are kept) and adds the missing rows, once (settings.whtTy = 2027).
// Sources: published FY 2026-27 rate cards (Finance Act 2026, First Schedule Part III); non-filers pay 2x (Tenth Schedule).
(function () {
  /* global WHT_DEF, S, Store, settings */
  var TY = 2027;
  var NEW = [
    { k: "153a", l: "153(1)(a) Sale / supply of goods", co: 5, oth: 5.5 },
    { k: "153b", l: "153(1)(b) Other services", co: 14, oth: 14 },
    { k: "153bp", l: "153(1)(b) Professional services (lawyer, accountant, consultant, architect, doctor)", co: 15, oth: 15 },
    { k: "153bs", l: "153(1)(b) Specified services (transport, courier, security, manpower, engineering, warehousing, car rental…)", co: 7, oth: 7 },
    { k: "153bit", l: "153(1)(b) IT and IT-enabled services", co: 4, oth: 4 },
    { k: "153bad", l: "153(1)(b) Advertising in print or electronic media", co: 1.5, oth: 1.5 },
    { k: "153c", l: "153(1)(c) Execution of contracts", co: 7.5, oth: 8 },
    { k: "155", l: "155 Rent of immovable property (company 15%; individuals by slab)", co: 15, oth: 15 },
    { k: "none", l: "Not subject to withholding / exempt", co: 0, oth: 0 }
  ];
  // the app's own defaults before this change: a saved row still equal to these was never edited by hand
  var OLD = { "153a": [5.5, 5.5], "153b": [11, 16], "153c": [7.5, 7.5], "155": [15, 15], none: [0, 0] };
  var num = function (x) { return +x || 0; };
  var safe = function (f, d) { try { return f(); } catch (e) { return d; } };

  function merged(saved) {
    var out = saved.map(function (r) { return Object.assign({}, r); }), changed = false;
    NEW.forEach(function (n) {
      var r = out.find(function (x) { return x.k === n.k; });
      if (!r) {
        var at = out.findIndex(function (x) { return x.k === "none"; });
        out.splice(at < 0 || n.k === "none" ? out.length : at, 0, Object.assign({}, n)); changed = true; return;
      }
      var o = OLD[n.k];
      if (o && num(r.co) === o[0] && num(r.oth) === o[1] && (num(r.co) !== n.co || num(r.oth) !== n.oth || r.l !== n.l)) {
        r.co = n.co; r.oth = n.oth; r.l = n.l; changed = true;
      }
    });
    return changed ? out : null;
  }
  function fieldOptions() {
    var list = safe(function () { var s = settings().whtRates; return Array.isArray(s) && s.length ? s : WHT_DEF; }, NEW);
    var vf = safe(function () { return S.vendors.fields.find(function (f) { return f.k === "whtSec"; }); }, null);
    if (vf) vf.o = [["", "Choose…"]].concat(list.map(function (s) { return [s.k, s.l]; }));
  }
  var defDone = false, saveTried = false;
  function run() {
    if (!defDone && typeof WHT_DEF !== "undefined" && Array.isArray(WHT_DEF)) {
      WHT_DEF.splice.apply(WHT_DEF, [0, WHT_DEF.length].concat(NEW.map(function (r) { return Object.assign({}, r); })));
      defDone = true;
    }
    if (!defDone) return false;
    fieldOptions();
    if (saveTried || typeof Store === "undefined" || !Store.data || typeof settings !== "function") return true;
    var st = safe(function () { return settings(); }, null);
    if (!st || !st.id) return true;
    saveTried = true;
    // settings are admin-only on the server, so only an admin's browser tries
    if (window.FS_ADMIN !== true || num(st.whtTy) >= TY || !Array.isArray(st.whtRates) || !st.whtRates.length) return true;
    var m = merged(st.whtRates);
    if (!m) return true;
    Promise.resolve(safe(function () { return Store.save("settings", Object.assign({}, st, { whtRates: m, whtTy: TY })); }, null))
      .then(function () { fieldOptions(); }).catch(function () {});
    return true;
  }
  var tries = 0, t = setInterval(function () { if (run() && saveTried || ++tries > 120) clearInterval(t); }, 500);
})();
