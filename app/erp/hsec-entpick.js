// Company choice on new records for admins (hassan, 2026-12-16: "for an admin user there should be a list of the company
// where it is saying hsec"). The app locks a form's Company box to the company picked at the top right; for an admin
// the box becomes a list of every company (the top-right company stays selected), so a record can be made in another
// company without switching. Everyone else keeps the locked box.
(function () {
  /* global ENTS, coLabel */
  var safe = function (f, d) { try { return f(); } catch (e) { return d; } };
  function open() {
    if (!window.FS_ADMIN) return;
    var el = document.getElementById("f_entity");
    if (!el || el.tagName !== "SELECT" || !el.disabled || el.dataset.fsEnt) return;
    var ents = safe(function () { return ENTS(); }, []) || [];
    if (ents.length < 2) return;
    var cur = el.value;
    el.dataset.fsEnt = "1";
    el.innerHTML = ents.concat(ents.indexOf(cur) < 0 && cur ? [cur] : []).map(function (o) {
      var t = safe(function () { return coLabel(o); }, o) || o;
      return "<option value=\"" + String(o).replace(/"/g, "&quot;") + "\"" + (o === cur ? " selected" : "") + ">" + String(t).replace(/[&<>]/g, function (c) { return "&#" + c.charCodeAt(0) + ";"; }) + "</option>";
    }).join("");
    el.disabled = false;
    var hint = el.parentNode && el.parentNode.querySelector(".hint");
    if (hint && /Records are created in the company/.test(hint.textContent)) hint.textContent = "Starts on the company you are in (top right). As an admin you can pick another company here.";
  }
  function start() {
    if (!document.body) return false;
    new MutationObserver(function () { if (document.getElementById("f_entity")) open(); }).observe(document.body, { childList: true, subtree: true });
    return true;
  }
  var n = 0, t = setInterval(function () { if (start() || ++n > 200) clearInterval(t); }, 300);
})();
