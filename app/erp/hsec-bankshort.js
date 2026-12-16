// Short name on the bank form (hassan, 2026-12-15: "add short form ... when we add bank and posting it to entry it shows
// like this JS-464"; "add short name when bank is being opened"). Bank account / facility form gets "Short name", filled
// as the bank's initials and the account's last 3 digits (JSBL-464, the same rule as Import bank list) and editable.
// On save the bank's ledger account is named by it, so voucher lines, the ledger and bank reconciliation show
// "121016 JSBL-464". The full bank name and account no. stay on the account (bankName, bankAccNo). A short name can be
// used once per company. The register shows it as its own column.
(function () {
  /* global S, Store, F, toast */
  var safe = function (f, d) { try { return f(); } catch (e) { return d; } };
  var str = function (v) { return v === null || v === undefined ? "" : String(v).replace(/\s+/g, " ").trim(); };
  var NOGL = ["LC / LG limit", "Lease / fleet finance limit"];

  function suggest(bank, acc) {
    if (!str(bank)) return ""; // no bank chosen yet: leave the box empty (it showed "BANK")
    var d = str(acc).replace(/\D/g, ""), ab = safe(function () { return window.FS_BANKABBR(bank, acc); }, "");
    if (!ab) ab = str(bank).split(/\s+/).filter(function (w) { return !/^(bank|limited|ltd|the|of)$/i.test(w); }).map(function (w) { return w[0]; }).join("").toUpperCase().slice(0, 5);
    return ab ? ab + (d ? "-" + d.slice(-3) : "") : "";
  }

  function addField() {
    var B = S && S.banks, FL = B && B.fields; if (!FL) return false;
    if (!FL.some(function (f) { return f.k === "short"; })) {
      var at = FL.findIndex(function (f) { return f.k === "account"; });
      FL.splice(at < 0 ? 1 : at + 1, 0, { k: "short", l: "Short name", hint: "Shown in vouchers and the ledger, e.g. JSBL-464. Filled from the bank and account no.; change it if you like." });
    }
    if (Array.isArray(B.cols) && !B.cols.some(function (c) { return c[0] === "short"; })) {
      B.cols.splice(1, 0, ["short", "Short name", function (r) { return "<span class=\"mono\">" + String(r.short || "").replace(/[&<>"]/g, function (c) { return "&#" + c.charCodeAt(0) + ";"; }) + "</span>"; }]);
    }
    return true;
  }

  // the form: fill the box while it is empty or still holds our suggestion
  function fill() {
    var f = safe(function () { return F; }, null); if (!f || f.c !== "banks") return;
    var el = document.getElementById("f_short"); if (!el) return;
    var b = document.getElementById("f_bank"), a = document.getElementById("f_account");
    var s = suggest(b ? b.value : f.rec.bank, a ? a.value : f.rec.account);
    if (!el.dataset.fsInit) {
      el.dataset.fsInit = "1"; el.setAttribute("maxlength", "24"); el.placeholder = "e.g. JSBL-464";
      if (!el.value) { el.value = s; el.dataset.fsAuto = s; }
      return;
    }
    if (!el.value || el.value === el.dataset.fsAuto) { el.value = s; el.dataset.fsAuto = s; }
  }

  function wrap() {
    if (typeof Store === "undefined" || Store.__fsBankShort) return;
    Store.__fsBankShort = true;
    var save = Store.save;
    Store.save = async function (c, rec) {
      if (c === "banks" && rec && !rec.sample) {
        rec.short = str(rec.short).toUpperCase();
        if (!rec.short && NOGL.indexOf(rec.type) < 0) rec.short = suggest(rec.bank, rec.account);
        var dup = rec.short && (Store.data.banks || []).find(function (x) { return x.id !== rec.id && x.entity === rec.entity && str(x.short).toUpperCase() === rec.short; });
        if (dup) {
          var msg = "Short name " + rec.short + " is already used by " + dup.bank + (dup.account ? " " + dup.account : "") + " in " + rec.entity + ". Choose another, e.g. with the last 4 digits.";
          setTimeout(function () { var e = document.getElementById("ferr"); if (e) e.textContent = msg; }, 0);
          throw new Error(msg);
        }
      }
      var id = await save.apply(this, arguments);
      if (c === "banks" && rec && rec.short && rec.glAcc && !rec.sample) {
        var acc = (Store.data.accounts || []).find(function (x) { return x.id === rec.glAcc; });
        if (acc && acc.name !== rec.short) {
          var n = Object.assign({}, acc, { name: rec.short });
          if (!n.bankName && rec.bank) n.bankName = rec.bank;
          if (!n.bankAccNo && rec.account) n.bankAccNo = rec.account;
          try { await save.call(this, "accounts", n); Object.assign(acc, n); safe(function () { LEDGER = null; }); }
          catch (e) { console.warn("bank short name", e); safe(function () { toast("Bank saved, but its ledger account was not renamed to " + rec.short + ": " + (e.message || e)); }); }
        }
      }
      return id;
    };
  }

  function start() {
    if (typeof S === "undefined" || typeof Store === "undefined" || !addField()) return false;
    wrap();
    document.addEventListener("input", function (e) { if (e.target && /^f_(bank|account)$/.test(e.target.id)) fill(); }, true);
    document.addEventListener("change", function (e) { if (e.target && /^f_(bank|account)$/.test(e.target.id)) fill(); }, true);
    new MutationObserver(function () { var el = document.getElementById("f_short"); if (el && !el.dataset.fsInit) fill(); }).observe(document.body, { childList: true, subtree: true });
    return true;
  }
  var n = 0, t = setInterval(function () { if (safe(start, false) || ++n > 300) clearInterval(t); }, 300);
})();
