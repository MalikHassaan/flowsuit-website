// "Are you sure?" in the middle of the screen (hassan, 2026-12-22: after pressing Delete you had to scroll back down to
// the same place to press "Confirm delete"). The app asks twice by turning the button itself into "Confirm delete" /
// "Click again to ..." and redrawing, which can move the page. After a real click turns a button into such a second
// step, this shows a centred box: OK presses the second step for you, Cancel puts the button back. Buttons that already
// ask with the browser's own box (window.confirm) never change their text, so they are not asked twice.
(function () {
  "use strict";
  var ARMED = /^\s*(Confirm\b|Click again\b)/i;
  var box = null, busy = false;

  function css() {
    if (document.getElementById("fs-delask-css")) return;
    var s = document.createElement("style");
    s.id = "fs-delask-css";
    s.textContent =
      "#fs-delask{position:fixed;inset:0;z-index:2147483000;display:flex;align-items:center;justify-content:center;background:rgba(15,23,42,.45);padding:16px}" +
      "#fs-delask .dk{background:#fff;color:#0f172a;border-radius:12px;box-shadow:0 20px 50px rgba(0,0,0,.3);max-width:420px;width:100%;padding:22px 22px 18px;font:14px/1.5 'Segoe UI',system-ui,sans-serif}" +
      "#fs-delask .dk-ic{width:44px;height:44px;border-radius:50%;background:#fee2e2;color:#b91c1c;display:flex;align-items:center;justify-content:center;font-size:24px;font-weight:700;margin-bottom:10px}" +
      "#fs-delask h3{margin:0 0 6px;font-size:17px}" +
      "#fs-delask p{margin:0 0 18px;color:#475569}" +
      "#fs-delask .dk-b{display:flex;gap:10px;justify-content:flex-end}" +
      "#fs-delask button{border:1px solid #cbd5e1;background:#fff;color:#0f172a;border-radius:8px;padding:8px 18px;font:inherit;font-weight:600;cursor:pointer}" +
      "#fs-delask button.ok{background:#dc2626;border-color:#dc2626;color:#fff}" +
      "#fs-delask button:focus-visible{outline:2px solid #2563eb;outline-offset:2px}";
    document.head.appendChild(s);
  }

  // A way to find the same button again after the app redraws it.
  function keyOf(b) {
    if (b.id) return "#" + CSS.escape(b.id);
    var parts = [];
    for (var i = 0; i < b.attributes.length; i++) {
      var a = b.attributes[i];
      if (a.name.indexOf("data-") === 0 && a.name !== "data-ask" && a.name !== "data-sure") parts.push("[" + a.name + '="' + CSS.escape(a.value) + '"]');
    }
    return parts.length ? "button" + parts.join("") : null;
  }

  // "Confirm delete" -> "delete this", "Click again to discard forecast edits" -> "discard forecast edits"
  function what(t) {
    t = t.replace(/\s+/g, " ").trim();
    var m = t.match(/^Click again to (.+)$/i);
    if (m) return m[1];
    m = t.match(/^Confirm (.+)$/i);
    if (m) return /^(delete|remove|void|reverse|post)$/i.test(m[1]) ? m[1].toLowerCase() + " this" : m[1];
    return "continue";
  }

  function disarm(b, before) {
    try { if (typeof V !== "undefined" && V && V.arm) V.arm = null; } catch (x) { /* app global missing */ }
    try { if (typeof F !== "undefined" && F && F.del) F.del = false; } catch (x) { /* app global missing */ }
    try { if (typeof QE !== "undefined" && QE && QE.del) QE.del = false; } catch (x) { /* not on this screen */ }
    try { if (typeof IE !== "undefined" && IE && IE.del) IE.del = false; } catch (x) { /* not on this screen */ }
    if (b && b.isConnected) {
      delete b.dataset.ask; delete b.dataset.sure;
      b.textContent = before;
    }
  }

  function ask(b, before) {
    if (box) return;
    css();
    var verb = what(b.textContent), del = /delete|remove|void|discard|clear/i.test(verb);
    box = document.createElement("div");
    box.id = "fs-delask";
    box.innerHTML = '<div class="dk" role="alertdialog" aria-modal="true" aria-labelledby="fs-dk-h"><div class="dk-ic">!</div>' +
      '<h3 id="fs-dk-h"></h3><p></p><div class="dk-b"><button type="button" class="no">Cancel</button><button type="button" class="ok"></button></div></div>';
    box.querySelector("h3").textContent = "Are you sure you want to " + verb + "?";
    box.querySelector("p").textContent = del ? "This cannot be undone." : "Press OK to go ahead.";
    box.querySelector(".ok").textContent = del ? "OK, " + verb.replace(/ this$/, "") : "OK";
    document.body.appendChild(box);
    var ok = box.querySelector(".ok"), no = box.querySelector(".no");
    function close() { document.removeEventListener("keydown", key, true); if (box) box.remove(); box = null; }
    function yes() {
      close();
      var k = keyOf(b), cur = b.isConnected ? b : (k && document.querySelector(k));
      if (cur && ARMED.test(cur.textContent)) { busy = true; try { cur.click(); } finally { busy = false; } }
    }
    function cancel() { close(); var k = keyOf(b); disarm(b.isConnected ? b : (k && document.querySelector(k)), before); }
    function key(e) {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); cancel(); }
      else if (e.key === "Enter" && document.activeElement !== no) { e.preventDefault(); e.stopPropagation(); yes(); }
    }
    ok.addEventListener("click", yes);
    no.addEventListener("click", cancel);
    box.addEventListener("click", function (e) { if (e.target === box) cancel(); });
    document.addEventListener("keydown", key, true);
    setTimeout(function () { ok.focus({ preventScroll: true }); }, 0);
  }

  window.addEventListener("click", function (e) {
    if (busy || !e.isTrusted || box) return;
    var b = e.target.closest && e.target.closest("button");
    if (!b || b.closest("#fs-delask")) return;
    var before = b.textContent;
    if (ARMED.test(before)) return;   // pressing the second step on the button itself still works as before
    var k = keyOf(b);   // null: only the same element can be watched
    var tries = [0, 50, 150, 350, 700], i = 0;
    (function look() {
      var cur = b.isConnected ? b : (k && document.querySelector(k));
      if (cur && ARMED.test(cur.textContent) && !ARMED.test(before)) { ask(cur, before); return; }
      if (++i < tries.length) setTimeout(look, tries[i] - tries[i - 1]);
    })();
  }, true);
})();
