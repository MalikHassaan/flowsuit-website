// Supplier and customer ledgers one click away (hassan, 2026-11-30: "can we make it easy like if we go to report and
// there are vendor or supplier ledger"). Reports gets two tabs right after "All reports": "Supplier ledger" (trade
// creditors 2201) and "Customer ledger" (trade debts 1203). Each is the app's own statement of account for that ledger
// (opening balance, every posted voucher with debit, credit and running balance, aging), with only the party picker
// shown. (Same day: "how can we see employee advances as well": "Employee advances ledger", advances and imprest
// 120403-04.) All reports lists them at the top. Excel and Print / PDF work as on every report.
(function () {
  /* global MODS, special, RP_FN, TAB_HOME, rpS, rpStatement, V, Store */
  var TABS = { rpsupl: ["ap", "Supplier ledger"], rpcusl: ["ar", "Customer ledger"], rpempl: ["emp", "Employee advances ledger"] };
  var safe = function (f, d) { try { return f(); } catch (e) { return d; } };

  function setKind(k) { var S = typeof rpS === "function" ? rpS() : (V.rp = V.rp || {}); if (S.kind !== k) { S.kind = k; S.party = null; } }

  // Works with whichever reports code the live app has: the tab list is MODS.rpt.tabs, the screen is drawn by the
  // app's own "Statements of account" (rpst) through special(), and the export buttons keep pointing at rpst (the kind
  // is already set) unless the app's RP_FN table exists to take the new tab names.
  var done = false;
  // A reversal is not a payment or a receipt (hassan, 2026-11-30: "whats the billed and paid i dint pay any"): on every
  // statement / ledger, a reversing voucher's amount moves out of Paid (Received) into Billed (Charged) as a minus,
  // so Billed is net of voided bills and Paid counts only real settlements. Balances do not change.
  function isRev(j) {
    return !!j && (!!j.reversalOf || /^(void|reverse)$/.test(String(j.source && j.source.ev || "")) || /^Reversal of /.test(String(j.narration || "")));
  }
  function netRev(R) {
    if (!R || !Array.isArray(R.rows) || !R.rows.length) return R;
    var J = {}; (Store.data.journals || []).forEach(function (j) { J[j.id] = j; });
    var dr = 0, cr = 0, moved = 0;
    R.rows.forEach(function (r, i) {
      if (!i || !r || !Array.isArray(r.c)) return;
      if (r.jid && isRev(J[r.jid])) {
        if (+r.c[5]) { r.c[4] = (+r.c[4] || 0) - r.c[5]; r.c[5] = 0; moved++; }
        else if (+r.c[4]) { r.c[5] = (+r.c[5] || 0) - r.c[4]; r.c[4] = 0; moved++; }
      }
      dr += +r.c[4] || 0; cr += +r.c[5] || 0;
    });
    if (!moved) return R;
    if (Array.isArray(R.foot)) { R.foot[4] = dr; R.foot[5] = cr; }
    if (Array.isArray(R.kpis) && R.kpis.length >= 3) { R.kpis[1][1] = dr; R.kpis[2][1] = cr; }
    R.note = (R.note ? R.note + " " : "") + "Reversals are shown as minus amounts in the first amount column (" + moved + " in this period), not as settlements.";
    return R;
  }
  function wrapSt() {
    if (typeof rpStatement !== "function" || rpStatement.__fsRev) return;
    var o = rpStatement;
    rpStatement = function () { var R = o.apply(this, arguments); return safe(function () { return netRev(R); }, R); };
    rpStatement.__fsRev = true;
    if (typeof RP_FN !== "undefined" && RP_FN && RP_FN.rpst === o) RP_FN.rpst = rpStatement;
  }
  function card() {
    return '<div class="card fs-ledcard" style="margin-bottom:12px"><h3>Ledgers</h3><ul style="margin:6px 0 0;padding-left:18px">'
      + '<li><a href="#rpt/rpsupl">Supplier ledger</a> <span class="pill">entries</span> <span class="muted">every posted bill, payment and adjustment per supplier, with running balance</span></li>'
      + '<li><a href="#rpt/rpcusl">Customer ledger</a> <span class="pill">entries</span> <span class="muted">every posted invoice, receipt and adjustment per customer, with running balance</span></li>'
      + '<li><a href="#rpt/rpempl">Employee advances ledger</a> <span class="pill">entries</span> <span class="muted">advances and imprest (120403-04) per person: given, recovered, balance</span></li></ul></div>';
  }
  function init() {
    if (done) return true;
    safe(wrapSt, null);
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
