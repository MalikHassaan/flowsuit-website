// Bank reconciliation lists only the banks that are open in Banking › Bank accounts & facilities (hassan, 2026-12-16:
// "some banks got removed but still it shows in reconciliation; link it only with the banks which are opened").
// The app lists every 1210 ledger account. This keeps accounts linked to a bank record; an unlinked account that
// still has posted entries stays at the end, marked, so its balance can still be reconciled; the rest are removed.
(function () {
  /* global Store */
  var safe = function (f, d) { try { return f(); } catch (e) { return d; } };
  var cache = { n: -1, set: null };
  function used() {
    var J = (Store.data && Store.data.journals) || [];
    if (cache.n === J.length && cache.set) return cache.set;
    var s = {};
    J.forEach(function (j) { if (j.status === "Posted") (j.lines || []).forEach(function (l) { if (l.account) s[l.account] = 1; }); });
    cache = { n: J.length, set: s };
    return s;
  }
  function sweep() {
    var el = document.getElementById("brAcc");
    if (!el || el.dataset.fsBanks === String(el.options.length) + el.value) return;
    var banks = safe(function () { return Store.data.banks; }, null); if (!Array.isArray(banks)) return;
    var linked = {}; banks.forEach(function (b) { if (b.glAcc && b.hiddenPh !== "Yes") linked[b.glAcc] = 1; });
    var u = used(), was = el.value, extra = [];
    Array.prototype.slice.call(el.options).forEach(function (o) {
      if (linked[o.value]) return;
      if (u[o.value]) { extra.push(o); return; }
      o.remove();
    });
    if (extra.length) {
      var g = document.createElement("optgroup"); g.label = "Not in Bank accounts & facilities (has posted entries)";
      extra.forEach(function (o) { g.appendChild(o); }); el.appendChild(g);
    }
    if (!el.options.length) return;
    if (el.value !== was || !Array.prototype.some.call(el.options, function (o) { return o.value === was; })) {
      el.value = el.options[0].value;
      el.dataset.fsBanks = String(el.options.length) + el.value;
      el.dispatchEvent(new Event("change", { bubbles: true }));
      return;
    }
    el.dataset.fsBanks = String(el.options.length) + el.value;
  }
  function start() {
    if (!document.body || typeof Store === "undefined") return false;
    new MutationObserver(function () { if (document.getElementById("brAcc")) sweep(); }).observe(document.body, { childList: true, subtree: true });
    return true;
  }
  var n = 0, t = setInterval(function () { if (safe(start, false) || ++n > 200) clearInterval(t); }, 300);
})();
