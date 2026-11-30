// Supplier and customer ledgers one click away (hassan, 2026-11-30: "can we make it easy like if we go to report and
// there are vendor or supplier ledger"). Reports gets two tabs right after "All reports": "Supplier ledger" (trade
// creditors 2201) and "Customer ledger" (trade debts 1203). Each is the app's own statement of account for that ledger
// (opening balance, every posted voucher with debit, credit and running balance, aging), with only the party picker
// shown. (Same day: "how can we see employee advances as well": "Employee advances ledger", advances and imprest
// 120403-04.) All reports lists them at the top. Excel and Print / PDF work as on every report.
(function () {
  /* global RP_TABS, RP_FN, TAB_HOME, rpS, rpStatement, rpView, rpIndex, esc */
  var TABS = { rpsupl: ["ap", "Supplier ledger"], rpcusl: ["ar", "Customer ledger"], rpempl: ["emp", "Employee advances ledger"] };
  var safe = function (f, d) { try { return f(); } catch (e) { return d; } };

  function setKind(k) { var S = rpS(); if (S.kind !== k) { S.kind = k; S.party = null; } }

  function init() {
    if (typeof RP_TABS === "undefined" || typeof RP_FN === "undefined" || typeof rpView !== "function") return false;
    if (RP_FN.rpsupl) return true;
    var at = RP_TABS.findIndex(function (t) { return t[0] === "rpidx"; }) + 1;
    RP_TABS.splice(at, 0, ["rpsupl", TABS.rpsupl[1]], ["rpcusl", TABS.rpcusl[1]], ["rpempl", TABS.rpempl[1]]);
    Object.keys(TABS).forEach(function (t) {
      TAB_HOME[t] = "rpt";
      RP_FN[t] = function () { setKind(TABS[t][0]); var R = rpStatement(); R.title = TABS[t][1] + (R.party ? ": " + R.party : ""); return R; };
    });
    var oldView = rpView;
    rpView = function (tab) {
      if (!TABS[tab]) return oldView.apply(this, arguments);
      setKind(TABS[tab][0]);
      var h = oldView.call(this, "rpst");
      return String(h)
        .replace(/<label for="rpKind">[\s\S]*?<\/select><\/label>/, "")
        .replace(/data-rt="rpst"/g, 'data-rt="' + tab + '"')
        .replace(/(<h3 style="margin:4px 0 2px">)Statement of account/, "$1" + TABS[tab][1]);
    };
    if (typeof rpIndex === "function") {
      var oldIdx = rpIndex;
      rpIndex = function () {
        var h = oldIdx.apply(this, arguments);
        var card = '<div class="card" style="margin-bottom:12px"><h3>Ledgers</h3><ul style="margin:6px 0 0;padding-left:18px">'
          + '<li><a href="#rpt/rpsupl">Supplier ledger</a> <span class="pill">entries</span> <span class="muted">every posted bill, payment and adjustment per supplier, with running balance</span></li>'
          + '<li><a href="#rpt/rpcusl">Customer ledger</a> <span class="pill">entries</span> <span class="muted">every posted invoice, receipt and adjustment per customer, with running balance</span></li>'
          + '<li><a href="#rpt/rpempl">Employee advances ledger</a> <span class="pill">entries</span> <span class="muted">advances and imprest (120403-04) per person: given, recovered, balance</span></li></ul></div>';
        return String(h).replace('<div class="rpidx">', card + '<div class="rpidx">');
      };
    }
    return true;
  }
  if (!safe(init, false)) { var n = 0, t = setInterval(function () { if (safe(init, false) || ++n > 100) clearInterval(t); }, 200); }
})();
