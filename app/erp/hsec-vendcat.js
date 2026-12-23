// Supplier categories can be added (hassan, 2026-12-23: "there should be an add button so that we can add that in the
// category"). The app's supplier Category list was fixed. A "+ Add" button now sits under it: type a name, press Add,
// and it is picked for this supplier. The list on every supplier form is the app's own list plus every category already
// saved on a supplier, so a new category shows for everyone once one supplier is saved with it. No setup rights needed.
(function () {
  /* global S, Store, F */
  function field() {
    var f = typeof S !== "undefined" && S && S.vendors && S.vendors.fields;
    return f ? f.find(function (x) { return x.k === "category"; }) : null;
  }
  var base = null;
  function norm(s) { return String(s || "").replace(/\s+/g, " ").trim(); }
  function refresh(extra) {
    var f = field(); if (!f || !Array.isArray(f.o)) return null;
    if (!base) base = f.o.slice();
    var seen = {}, list = [];
    function add(c) { c = norm(c); var k = c.toLowerCase(); if (c && !seen[k]) { seen[k] = 1; list.push(c); } }
    base.forEach(function (c) { if (c !== "Other") add(c); });
    var used = ((typeof Store !== "undefined" && Store.data && Store.data.vendors) || []).map(function (v) { return v.category; });
    if (extra) used.push(extra);
    used.filter(function (c) { return norm(c) && base.indexOf(norm(c)) < 0; }).sort(function (a, b) { return norm(a).localeCompare(norm(b)); }).forEach(add);
    if (base.indexOf("Other") >= 0) add("Other");
    f.o = list;
    return list;
  }
  function onVendor() { return typeof F !== "undefined" && F && F.c === "vendors"; }
  function hook() {
    if (typeof openForm !== "function" || !field()) return false;   // eslint-disable-line no-undef
    if (window.__fsVendCat) return true;
    window.__fsVendCat = 1;
    refresh();
    return true;
  }
  var lastF = null;
  function sweep() {
    if (!hook() || !onVendor()) return;
    var sel = document.getElementById("f_category");
    if (!sel) return;
    if (lastF !== F) { lastF = F; refresh(F.rec && F.rec.category); }
    // options drawn before refresh: add what is missing
    var f = field(), have = [].map.call(sel.options, function (o) { return o.value; });
    if (f.o.some(function (c) { return have.indexOf(c) < 0; })) {
      var v = sel.value;
      sel.innerHTML = f.o.map(function (c) { var o = document.createElement("option"); o.value = c; o.textContent = c; return o.outerHTML; }).join("");
      sel.value = v;
    }
    if (sel.parentNode.querySelector(".fs-vcat")) return;
    var box = document.createElement("div");
    box.className = "fs-vcat";
    box.style.cssText = "margin-top:6px;display:flex;gap:6px;align-items:center;flex-wrap:wrap";
    box.innerHTML = '<button type="button" class="btn sm fs-vcat-open">+ Add category</button>'
      + '<span class="fs-vcat-row" hidden style="display:flex;gap:6px;align-items:center"><input type="text" class="fs-vcat-in" maxlength="60" placeholder="New category name" style="width:200px">'
      + '<button type="button" class="btn sm pri fs-vcat-ok">Add</button><button type="button" class="btn sm fs-vcat-no">Cancel</button></span>'
      + '<small class="fs-vcat-msg" style="color:#b42318"></small>';
    sel.insertAdjacentElement("afterend", box);
  }
  function show(box, on) {
    box.querySelector(".fs-vcat-open").hidden = on;
    var row = box.querySelector(".fs-vcat-row"); row.hidden = !on; row.style.display = on ? "flex" : "none";
    box.querySelector(".fs-vcat-msg").textContent = "";
    if (on) { var i = box.querySelector(".fs-vcat-in"); i.value = ""; i.focus(); }
  }
  function addIt(box) {
    var inp = box.querySelector(".fs-vcat-in"), msg = box.querySelector(".fs-vcat-msg"), name = norm(inp.value);
    if (!name) { msg.textContent = "Type the category name."; inp.focus(); return; }
    var sel = document.getElementById("f_category"), f = field();
    var hit = (f.o || []).find(function (c) { return c.toLowerCase() === name.toLowerCase(); });
    if (!hit) { refresh(name); hit = name; }
    var have = [].map.call(sel.options, function (o) { return o.value; });
    if (have.indexOf(hit) < 0) {
      sel.innerHTML = f.o.map(function (c) { var o = document.createElement("option"); o.value = c; o.textContent = c; return o.outerHTML; }).join("");
    }
    sel.value = hit;
    if (F && F.rec) F.rec.category = hit;
    sel.dispatchEvent(new Event("input", { bubbles: true }));
    sel.dispatchEvent(new Event("change", { bubbles: true }));
    show(box, false);
  }
  document.addEventListener("click", function (e) {
    var t = e.target, box = t && t.closest && t.closest(".fs-vcat");
    if (!box) return;
    if (t.closest(".fs-vcat-open")) show(box, true);
    else if (t.closest(".fs-vcat-no")) show(box, false);
    else if (t.closest(".fs-vcat-ok")) addIt(box);
  }, true);
  document.addEventListener("keydown", function (e) {
    if (!e.target || !e.target.classList || !e.target.classList.contains("fs-vcat-in")) return;
    var box = e.target.closest(".fs-vcat");
    if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); addIt(box); }
    else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); show(box, false); }
  }, true);
  var queued = false;
  new MutationObserver(function () {
    if (queued) return; queued = true;
    requestAnimationFrame(function () { queued = false; sweep(); });
  }).observe(document.documentElement, { childList: true, subtree: true });
})();
