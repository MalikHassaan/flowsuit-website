// TAJ dashboard: one numbered order for the slideshow and the PDF export (hassan, 2026-10-28). The order is an ERP
// setting (taj_order, sent in FS_TAJ.order) so everyone sees the same sequence. FS_ORDER sorts the dashboard's own
// lists (presOrder() for slides, PDF_ORDER through FS_KEEP); reports not in the saved order keep their place at the end.
// People with View and upload access get "Change the order" in the Present dialog and in the Export PDF panel.
(function () {
  var T = window.FS_TAJ || {}, O = T.order || [];
  window.FS_ORDER = function (list) {
    if (!O.length) return list;
    var pos = function (t) { var i = O.indexOf(t); return i < 0 ? 1e6 : i; };
    return list.map(function (t, i) { return [t, i]; }).sort(function (a, b) { return pos(a[0]) - pos(b[0]) || a[1] - b[1]; }).map(function (x) { return x[0]; });
  };
  // Page order for this user's own PDF (hassan, 2026-12-18: "page wise export ko b order me krna hai"): under the
  // ticked dashboards in Export PDF > Choose dashboards, a number box per ticked page. Kept in this browser only
  // (taj-exorder), so it changes nobody else's PDF; pages without a saved place follow the shared order above.
  var EK = "taj-exorder";
  var exGet = function () { try { var v = JSON.parse(localStorage.getItem(EK) || "[]"); return Array.isArray(v) ? v : []; } catch (e) { return []; } };
  window.FS_EXORD = function (list) {
    var o = exGet(); if (!o.length) return list;
    var pos = function (t) { var i = o.indexOf(t); return i < 0 ? 1e6 : i; };
    return list.map(function (t, i) { return [t, i]; }).sort(function (a, b) { return pos(a[0]) - pos(b[0]) || a[1] - b[1]; }).map(function (x) { return x[0]; });
  };
  var exEsc = function (s) { return String(s).replace(/[&<>"]/g, function (c) { return "&#" + c.charCodeAt(0) + ";"; }); };
  function exList() {
    var ck = document.getElementById("checks"); if (!ck) return [];
    var name = {}, ids = [].filter.call(ck.querySelectorAll("input[type=checkbox]"), function (i) { return i.checked; })
      .map(function (i) { name[i.value] = (i.parentNode.textContent || i.value).trim(); return i.value; });
    return window.FS_EXORD(window.FS_ORDER(ids)).map(function (t) { return [t, name[t]]; });
  }
  function exDraw() {
    var ck = document.getElementById("checks"); if (!ck) return;
    var box = document.getElementById("fsExOrd");
    if (!box) { box = document.createElement("div"); box.id = "fsExOrd"; ck.parentNode.insertBefore(box, ck.nextSibling); }
    var l = exList(), html = l.length < 2 ? "" : '<b>Page order in this PDF</b> <span class="note">Type a number to move a page. Only your PDF changes.</span><ol>' +
      l.map(function (x, i) { return '<li><input type="number" min="1" max="' + l.length + '" value="' + (i + 1) + '" data-x="' + exEsc(x[0]) + '" aria-label="Page of ' + exEsc(x[1]) + '"><span>' + exEsc(x[1]) + "</span></li>"; }).join("") +
      '</ol>' + (exGet().length ? '<button type="button" class="btn line small" data-xreset>Use the shared order</button>' : "");
    if (box.getAttribute("data-h") !== html) { box.innerHTML = html; box.setAttribute("data-h", html); }
  }
  function exRefresh() { exDraw(); var m = document.getElementById("exMode"); if (m) m.dispatchEvent(new Event("change")); }
  document.addEventListener("change", function (e) {
    var t = e.target;
    if (t.matches && t.matches("#fsExOrd input[data-x]")) {
      var ids = exList().map(function (x) { return x[0]; }), i = ids.indexOf(t.dataset.x);
      var to = Math.max(1, Math.min(ids.length, Math.round(+t.value) || 1)) - 1;
      if (i >= 0 && to !== i) { ids.splice(i, 1); ids.splice(to, 0, t.dataset.x); }
      var rest = exGet().filter(function (x) { return ids.indexOf(x) < 0; });
      try { localStorage.setItem(EK, JSON.stringify(ids.concat(rest))); } catch (x) { /* storage blocked */ }
      exRefresh();
    } else if (t.closest && t.closest("#checks")) exDraw();
  });
  document.addEventListener("keydown", function (e) { if (e.key === "Enter" && e.target.matches && e.target.matches("#fsExOrd input[data-x]")) { e.preventDefault(); e.target.dispatchEvent(new Event("change", { bubbles: true })); } });
  document.addEventListener("click", function (e) {
    if (e.target.closest && e.target.closest("[data-xreset]")) { try { localStorage.removeItem(EK); } catch (x) { /* storage blocked */ } exRefresh(); }
    else if (e.target.closest && e.target.closest("#selAll,#selNone,#exp")) setTimeout(exDraw, 0);
  });
  var exCss = document.createElement("style");
  exCss.textContent = "#fsExOrd{margin:10px 0 4px}#fsExOrd ol{list-style:none;margin:6px 0;padding:0;display:flex;flex-wrap:wrap;gap:6px 18px}" +
    "#fsExOrd li{display:flex;align-items:center;gap:8px}#fsExOrd input{width:52px;padding:3px 6px;font:inherit;border:1px solid var(--line,#cbd5e1);border-radius:6px;background:var(--panel,#fff);color:var(--ink,#0f172a)}";
  document.head.appendChild(exCss);
  addEventListener("DOMContentLoaded", function () { exDraw(); new MutationObserver(function () { exDraw(); }).observe(document.getElementById("checks") || document.body, { childList: true }); });

  // Preview before saving (hassan, 2026-12-18: "before downloading always show preview first"): the built PDF opens
  // in a full-screen viewer; "Download PDF" saves it as before, "Close" saves nothing.
  // Pages are drawn with pdf.js (same CDN as the dashboard's other libraries), so the preview works in every browser
  // and is not blocked by the page's object-src rule; if pdf.js cannot load, the browser's own viewer is tried.
  var PJ = "https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/", pjP = null;
  function pdfjs() {
    if (window.pdfjsLib) return Promise.resolve(window.pdfjsLib);
    return pjP || (pjP = new Promise(function (ok, no) {
      var sc = document.createElement("script"); sc.src = PJ + "pdf.min.js";
      sc.onload = function () { if (!window.pdfjsLib) { pjP = null; no(new Error("pdf.js")); return; } window.pdfjsLib.GlobalWorkerOptions.workerSrc = PJ + "pdf.worker.min.js"; ok(window.pdfjsLib); };
      sc.onerror = function () { pjP = null; no(new Error("pdf.js")); };
      document.head.appendChild(sc);
    }));
  }
  window.FS_PDFPREV = function (blob, name, go) {
    var url = URL.createObjectURL(blob), d = document.createElement("div"), live = true;
    d.className = "fs-pdfprev"; d.setAttribute("role", "dialog"); d.setAttribute("aria-label", "PDF preview");
    d.innerHTML = '<div class="fs-pp-bar"><b>Preview: ' + exEsc(name) + '</b><span class="fs-pp-n">Loading preview...</span><span class="fs-pp-sp"></span>' +
      '<button type="button" class="btn" data-pp="save">Download PDF</button><button type="button" class="btn line" data-pp="close">Close</button></div>' +
      '<div class="fs-pp-pages"></div>';
    var pages = d.querySelector(".fs-pp-pages"), note = d.querySelector(".fs-pp-n");
    function shut() { live = false; d.remove(); document.removeEventListener("keydown", key); setTimeout(function () { URL.revokeObjectURL(url); }, 60000); }
    function key(e) { if (e.key === "Escape") shut(); }
    d.addEventListener("click", function (e) {
      var b = e.target.closest && e.target.closest("[data-pp]"); if (!b) return;
      shut(); if (b.getAttribute("data-pp") === "save") go();
    });
    document.addEventListener("keydown", key);
    document.body.appendChild(d);
    var sb = d.querySelector('[data-pp="save"]'); if (sb) sb.focus();
    pdfjs().then(function (lib) { return blob.arrayBuffer().then(function (buf) { return lib.getDocument({ data: buf }).promise; }); }).then(function (doc) {
      note.textContent = doc.numPages + (doc.numPages === 1 ? " page" : " pages");
      var n = 0;
      (function next() {
        if (!live || ++n > doc.numPages) return;
        doc.getPage(n).then(function (pg) {
          var w = Math.max(200, pages.clientWidth - 24), v0 = pg.getViewport({ scale: 1 }), sc = w / v0.width, dpr = Math.min(2, window.devicePixelRatio || 1);
          var v = pg.getViewport({ scale: sc * dpr }), c = document.createElement("canvas");
          c.width = Math.floor(v.width); c.height = Math.floor(v.height); c.style.width = Math.floor(v.width / dpr) + "px";
          c.setAttribute("aria-label", "Page " + n); pages.appendChild(c);
          return pg.render({ canvasContext: c.getContext("2d"), viewport: v }).promise;
        }).then(next, next);
      })();
    }).catch(function () {
      note.textContent = "";
      pages.innerHTML = '<iframe title="PDF preview" src="' + url + '#view=FitH"></iframe>';
    });
  };
  var ppCss = document.createElement("style");
  ppCss.textContent = ".fs-pdfprev{position:fixed;inset:0;z-index:2147483000;background:rgba(15,23,42,.72);display:flex;flex-direction:column;padding:14px;gap:10px}" +
    ".fs-pp-bar{display:flex;align-items:center;gap:10px;background:var(--panel,#fff);color:var(--ink,#0f172a);border-radius:10px;padding:10px 14px}" +
    ".fs-pp-bar b{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.fs-pp-n{opacity:.7;white-space:nowrap}.fs-pp-sp{flex:1}" +
    ".fs-pp-pages{flex:1;overflow:auto;display:flex;flex-direction:column;align-items:center;gap:12px;padding:0 0 12px}" +
    ".fs-pp-pages canvas{background:#fff;box-shadow:0 2px 12px rgba(0,0,0,.35);max-width:100%}.fs-pp-pages iframe{flex:1;width:100%;min-height:70vh;border:0;border-radius:10px;background:#fff}";
  document.head.appendChild(ppCss);

  if (!T.edit || !T.reports) return;
  var esc = function (s) { return String(s).replace(/[&<>"]/g, function (c) { return "&#" + c.charCodeAt(0) + ";"; }); };

  function open() {
    var pd = document.getElementById("presDlg"); if (pd) pd.remove();
    var list = T.reports.slice(), d = document.createElement("div");
    d.className = "pdlg fs-ord"; d.setAttribute("role", "dialog"); d.setAttribute("aria-label", "Order of slides and PDF pages");
    function draw(focus) {
      d.innerHTML = '<div class="pdlg-in"><h3>Order of slides and PDF pages</h3>' +
        '<p class="note">Type a number to move a report to that place. The slideshow and the PDF export both follow this order, for everyone.</p><ol>' +
        list.map(function (r, i) { return '<li><input type="number" min="1" max="' + list.length + '" value="' + (i + 1) + '" data-i="' + i + '" aria-label="Place of ' + esc(r[1]) + '"><span>' + esc(r[1]) + "</span></li>"; }).join("") +
        '</ol><p class="note fs-ordmsg" role="status"></p><div class="exfoot"><button class="btn" type="button" data-a="save">Save order</button>' +
        '<button class="btn line" type="button" data-a="reset">Back to the standard order</button><button class="btn line" type="button" data-a="cancel">Cancel</button></div></div>';
      if (focus !== undefined) { var f = d.querySelector('input[data-i="' + focus + '"]'); if (f) { f.focus(); f.select(); } }
    }
    function move(i, to) {
      to = Math.max(1, Math.min(list.length, Math.round(to) || 1)) - 1;
      if (to === i) { draw(); return; }
      var x = list.splice(i, 1)[0]; list.splice(to, 0, x); draw(to);
    }
    function save(ids, msg) {
      var m = d.querySelector(".fs-ordmsg"); m.textContent = "Saving...";
      fetch(T.api + "/order", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json", "X-CSRF-Token": T.csrf }, body: JSON.stringify({ ids: ids }) })
        .then(function (r) { if (!r.ok) throw new Error(r.status); m.textContent = msg; setTimeout(function () { location.reload(); }, 600); })
        .catch(function () { m.textContent = "Could not save the order. Reload the page and try again."; });
    }
    draw();
    document.body.appendChild(d);
    d.addEventListener("change", function (e) { var t = e.target; if (t.matches("input[data-i]")) move(+t.dataset.i, +t.value); });
    d.addEventListener("keydown", function (e) { var t = e.target; if (e.key === "Enter" && t.matches("input[data-i]")) { e.preventDefault(); move(+t.dataset.i, +t.value); } if (e.key === "Escape") d.remove(); });
    d.addEventListener("click", function (e) {
      var a = e.target.closest && e.target.closest("[data-a]");
      if (e.target === d || (a && a.dataset.a === "cancel")) { d.remove(); return; }
      if (!a) return;
      if (a.dataset.a === "save") save(list.map(function (r) { return r[0]; }), "Saved. Reloading...");
      if (a.dataset.a === "reset") save([], "Standard order restored. Reloading...");
    });
  }

  function button() { var b = document.createElement("button"); b.type = "button"; b.className = "btn line small fs-ordbtn"; b.textContent = "Change the order"; b.addEventListener("click", open); return b; }
  function add() {
    var pd = document.getElementById("presDlg");
    if (pd && !pd.querySelector(".fs-ordbtn")) {
      var row = document.createElement("div"); row.className = "pdrow";
      row.innerHTML = '<span class="lbl">Order</span>'; row.appendChild(button());
      var foot = pd.querySelector(".exfoot"); if (foot) foot.parentNode.insertBefore(row, foot);
    }
    var ex = document.querySelector("#exportPanel .exhead");
    if (ex && !ex.querySelector(".fs-ordbtn")) ex.appendChild(button());
  }
  var css = document.createElement("style");
  css.textContent = ".fs-ord ol{list-style:none;margin:8px 0;padding:0;max-height:55vh;overflow:auto}.fs-ord li{display:flex;align-items:center;gap:10px;padding:4px 0;border-bottom:1px solid var(--line,#e2e8f0)}" +
    ".fs-ord li input{width:58px;padding:4px 6px;font:inherit;border:1px solid var(--line,#cbd5e1);border-radius:6px;background:var(--panel,#fff);color:var(--ink,#0f172a)}" +
    "#exportPanel .exhead{display:flex;align-items:center;justify-content:space-between;gap:10px}";
  document.head.appendChild(css);
  addEventListener("DOMContentLoaded", function () { add(); new MutationObserver(add).observe(document.body, { childList: true, subtree: true }); });
})();
