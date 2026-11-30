// Supplier and customer ledgers one click away (hassan, 2026-11-30: "can we make it easy like if we go to report and
// there are vendor or supplier ledger"). Reports gets two tabs right after "All reports": "Supplier ledger" (trade
// creditors 2201) and "Customer ledger" (trade debts 1203). Each is the app's own statement of account for that ledger
// (opening balance, every posted voucher with debit, credit and running balance, aging), with only the party picker
// shown. (Same day: "how can we see employee advances as well": "Employee advances ledger", advances and imprest
// 120403-04.) All reports lists them at the top. Excel and Print / PDF work as on every report.
(function () {
  /* global MODS, special, RP_FN, TAB_HOME, rpS, rpStatement, V */
  var TABS = { rpsupl: ["ap", "Supplier ledger"], rpcusl: ["ar", "Customer ledger"], rpempl: ["emp", "Employee advances ledger"] };
  var safe = function (f, d) { try { return f(); } catch (e) { return d; } };

  function setKind(k) { var S = typeof rpS === "function" ? rpS() : (V.rp = V.rp || {}); if (S.kind !== k) { S.kind = k; S.party = null; } }

  // Works with whichever reports code the live app has: the tab list is MODS.rpt.tabs, the screen is drawn by the
  // app's own "Statements of account" (rpst) through special(), and the export buttons keep pointing at rpst (the kind
  // is already set) unless the app's RP_FN table exists to take the new tab names.
  var done = false;
  function card() {
    return '<div class="card fs-ledcard" style="margin-bottom:12px"><h3>Ledgers</h3><ul style="margin:6px 0 0;padding-left:18px">'
      + '<li><a href="#rpt/rpsupl">Supplier ledger</a> <span class="pill">entries</span> <span class="muted">every posted bill, payment and adjustment per supplier, with running balance</span></li>'
      + '<li><a href="#rpt/rpcusl">Customer ledger</a> <span class="pill">entries</span> <span class="muted">every posted invoice, receipt and adjustment per customer, with running balance</span></li>'
      + '<li><a href="#rpt/rpempl">Employee advances ledger</a> <span class="pill">entries</span> <span class="muted">advances and imprest (120403-04) per person: given, recovered, balance</span></li></ul></div>';
  }
  function init() {
    if (done) return true;
    if (typeof MODS === "undefined" || !MODS.rpt || !Array.isArray(MODS.rpt.tabs) || typeof special !== "function") return false;
    var tabs = MODS.rpt.tabs;
    if (!tabs.some(function (t) { return t[0] === "rpsupl"; })) {
      var at = tabs.findIndex(function (t) { return t[0] === "rpidx"; }) + 1;
      tabs.splice(at, 0, ["rpsupl", TABS.rpsupl[1]], ["rpcusl", TABS.rpcusl[1]], ["rpempl", TABS.rpempl[1]]);
    }
    var hasFn = typeof RP_FN !== "undefined" && RP_FN && typeof rpStatement === "function";
    Object.keys(TABS).forEach(function (t) {
      if (typeof TAB_HOME !== "undefined") TAB_HOME[t] = "rpt";
      if (hasFn) RP_FN[t] = function () { setKind(TABS[t][0]); var R = rpStatement(); R.title = TABS[t][1] + (R.party ? ": " + R.party : ""); return R; };
    });
    var old = special;
    special = function (tab) {
      if (tab === "rpidx") { var h0 = old.apply(this, arguments); return String(h0).indexOf("fs-ledcard") >= 0 ? h0 : String(h0).replace('<div class="rpidx">', card() + '<div class="rpidx">'); }
      if (!TABS[tab]) return old.apply(this, arguments);
      setKind(TABS[tab][0]);
      var h = String(old.call(this, "rpst"));
      return h.replace(/<label for="rpKind">[\s\S]*?<\/select><\/label>/, "")
        .replace(/data-rt="rpst"/g, 'data-rt="' + (hasFn ? tab : "rpst") + '"')
        .replace(/(<h3[^>]*>)Statement of account/, "$1" + TABS[tab][1]);
    };
    done = true;
    return true;
  }
  if (!safe(init, false)) { var n = 0, t = setInterval(function () { if (safe(init, false) || ++n > 1200) clearInterval(t); }, 250); }
  window.addEventListener("load", function () { safe(init, false); });
})();
