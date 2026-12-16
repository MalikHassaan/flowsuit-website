// Financial statements: note numbers and amounts open their note (hassan, 2026-12-16: "while clicking on notes it should
// move to that particular note, or clicking the amount it should show the working of it in notes"). On the financial
// position, profit or loss and the other statements, a row with a note number is clickable (the number and both
// amounts): it opens Notes on that note, highlighted, with a "Back to the statement" button.
(function () {
  /* global nl, V, render */
  var safe = function (f, d) { try { return f(); } catch (e) { return d; } };
  var back = "";
  function modNow() { return (location.hash || "#r_fs").slice(1).split("/")[0] || "r_fs"; }
  function goTab(mod, tab) { // the app keeps the open page per area in V.tab; set it and draw (as the app's own links do)
    if (typeof V !== "undefined" && V && V.tab) V.tab[mod] = tab;
    if (location.hash !== "#" + mod) location.hash = "#" + mod; else if (typeof render === "function") render();
  }
  function keyOf(no) { var N = safe(function () { return nl(); }, {}) || {}; for (var k in N) if (String(N[k]) === String(no)) return k; return ""; }
  function noteCell(td) {
    var tr = td && td.closest && td.closest(".fs tr"); if (!tr || tr.closest(".fnote")) return null;
    var nt = tr.querySelector("td.nt"); var no = nt && nt.textContent.trim();
    return no && /^\d+(\.\d+)?$/.test(no) ? no : null;
  }
  function show(k) {
    var tries = 0;
    (function go() {
      var el = document.getElementById("note-" + k);
      if (!el) { if (++tries < 40) setTimeout(go, 100); return; }
      el.scrollIntoView({ block: "start", behavior: "smooth" });
      el.classList.remove("fs-noteflash"); void el.offsetWidth; el.classList.add("fs-noteflash");
      var h = el.querySelector("h4");
      if (back && h && !h.querySelector(".fs-noteback")) {
        var b = document.createElement("button"); b.type = "button"; b.className = "btn sm fs-noteback"; b.textContent = "← Back to the statement";
        b.setAttribute("data-fsback", back); h.insertBefore(b, h.querySelector(".sp") || null);
      }
    })();
  }
  document.addEventListener("click", function (e) {
    var t = e.target; if (!t || !t.closest) return;
    var bk = t.closest("[data-fsback]");
    if (bk) { e.preventDefault(); e.stopImmediatePropagation(); var x = bk.getAttribute("data-fsback").split("/"); goTab(x[0], x[1] || "sofp"); return; }
    var td = t.closest(".fs td.nt, .fs td.num"); if (!td || td.closest("#printLayer")) return;
    var no = noteCell(td); if (!no) return;
    var k = keyOf(no); if (!k) return;
    e.preventDefault(); e.stopImmediatePropagation();
    var mod = modNow(), cur = (typeof V !== "undefined" && V && V.tab && V.tab[mod]) || "sofp";
    if (cur === "notes") { show(k); return; }
    back = mod + "/" + cur;
    goTab(mod, "notes");
    show(k);
  }, true);
  var css = document.createElement("style");
  css.textContent = "#main .fs tr:has(td.nt:not(:empty)) td.nt,#main .fs tr:has(td.nt:not(:empty)) td.num{cursor:pointer}" +
    "#main .fs tr:has(td.nt:not(:empty)) td.nt{color:var(--accent,#1F6FB8);text-decoration:underline;font-weight:600}" +
    "#main .fs tr:has(td.nt:not(:empty)):hover td{background:color-mix(in srgb,var(--accent,#1F6FB8) 7%,transparent)}" +
    "#main .fnote .fnote tr td,#main .fnote tr td{cursor:auto}" +
    ".fs-noteflash{animation:fsNoteFlash 2.2s ease}@keyframes fsNoteFlash{0%,40%{box-shadow:0 0 0 3px color-mix(in srgb,var(--accent,#1F6FB8) 55%,transparent);border-radius:6px}100%{box-shadow:none}}" +
    ".fs-noteback{margin-left:10px}@media print{.fs-noteback{display:none!important}}";
  (document.head || document.documentElement).appendChild(css);
})();
