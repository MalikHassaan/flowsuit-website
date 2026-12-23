// FBR Digital Invoicing screens (server side: hsec-di.php; hassan, 2026-12-23).
//  * Payables › FBR ATL check: admin panel "FBR Digital Invoicing: settings per company" (token, sandbox / production,
//    seller name, NTN, province, address, sandbox scenario) and this server's IP to list in IRIS.
//  * Invoice form (Receivables): an "FBR Digital Invoicing" box: Send to FBR Yes / No (Yes by itself when the invoice
//    carries sales tax), buyer province and registration, HS code, unit, sale type; "Check with FBR" and "Send to FBR".
//  * Printed invoice: FBR invoice number and its QR code once FBR has accepted it.
(function () {
  /* global Store, IE, ivTotals, ivDocOf, ivBody, ENTS, settings, render, toast */
  var safe = function (f, d) { try { var v = f(); return v === undefined ? d : v; } catch (e) { return d; } };
  var B = window.FS_BRIDGE || {}, API = (B.api || "/erp/m/hsec/api") + "/di";
  var h = function (s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return "&#" + c.charCodeAt(0) + ";"; }); };
  var num = function (v) { return parseFloat(String(v == null ? "" : v).replace(/,/g, "")) || 0; };
  var r2 = function (x) { return Math.round(x * 100) / 100; };
  var CFG = null, PROV = [];
  var UOM = ["Numbers, pieces, units", "Set", "Pair", "Kilogram", "Metric ton", "Meter", "Square metre", "Cubic metre", "Litre", "KWH", "Bill of lading", "Others"];
  var SALE = ["Goods at standard rate (default)", "Goods at Reduced Rate", "Goods at zero-rate", "Exempt goods", "3rd Schedule Goods", "Services", "Services (FED in ST Mode)", "Goods (FED in ST Mode)"];

  function api(body) {
    var o = { method: body ? "POST" : "GET", credentials: "same-origin", headers: { "X-CSRF-Token": B.csrf || "" } };
    if (body) { o.headers["Content-Type"] = "application/json"; o.body = JSON.stringify(body); }
    return fetch(API, o).then(function (r) {
      return r.text().then(function (t) { try { return JSON.parse(t); } catch (e) { return { error: "The server answered " + r.status + ": " + String(t).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, 200) }; } });
    }).catch(function () { return { error: "No answer from the server." }; });
  }
  var loadedAt = 0;
  function load() { return api(null).then(function (j) { if (j && j.cfg) { CFG = Array.isArray(j.cfg) ? {} : j.cfg; PROV = j.provinces || []; loadedAt = Date.now(); } return j; }); }
  function ents() { return safe(function () { return ENTS(); }, []) || []; }
  function invCo(e) { return safe(function () { return (settings().invCo || {})[e] || {}; }, {}); }
  function dl(id, list) { return '<datalist id="' + id + '">' + list.map(function (x) { return '<option value="' + h(x) + '">'; }).join("") + "</datalist>"; }

  // ---------- 1. settings per company (admin) ----------
  function setHtml() {
    var rows = ents().map(function (e) {
      var c = (CFG && CFG[e]) || {}, ic = invCo(e);
      return '<div class="fs-di-co" data-ent="' + h(e) + '"><h4>' + h(e) + (c.hasToken ? ' <span style="color:#0f997b;font-size:12px">token saved (…' + h(c.tokenEnd) + ")</span>" : ' <span style="color:#c8202f;font-size:12px">no token yet</span>') + "</h4>" +
        '<div class="fs-di-g">' +
        '<label>Business name (as in IRIS)<input data-k="name" value="' + h(c.name || "") + '"></label>' +
        '<label>NTN / CNIC<input data-k="ntn" value="' + h(c.ntn || ic.ntn || "") + '" inputmode="numeric"></label>' +
        '<label>Province<select data-k="prov"><option value="">Choose…</option>' + PROV.map(function (p) { return "<option" + (p === c.prov ? " selected" : "") + ">" + h(p) + "</option>"; }).join("") + "</select></label>" +
        '<label>Mode<select data-k="mode"><option value="sandbox"' + (c.mode !== "production" ? " selected" : "") + '>Sandbox (testing)</option><option value="production"' + (c.mode === "production" ? " selected" : "") + ">Production (real invoices)</option></select></label>" +
        '<label class="w">Address<input data-k="addr" value="' + h(c.addr || "") + '"></label>' +
        '<label>Sandbox scenario<input data-k="scen" value="' + h(c.scen || "SN001") + '" placeholder="SN001"></label>' +
        '<label>Token from IRIS<input data-k="token" type="password" autocomplete="off" placeholder="' + (c.hasToken ? "Saved. Paste a new one to replace it" : "Paste the token here") + '"></label>' +
        "</div><button class=\"btn pri sm\" data-disave>Save " + h(e) + "</button> " + (c.hasToken ? '<button class="btn sm" data-diclear>Remove token</button> ' : "") + '<span class="fs-di-msg"></span></div>';
    }).join("");
    return '<details class="panel fs-di-set" style="padding:10px 14px;margin:12px 0"' + (CFG && Object.keys(CFG).length ? "" : " open") + "><summary><b>FBR Digital Invoicing: settings per company</b> (admin)</summary>" +
      '<p class="muted" style="font-size:12px">Each company sends with its own IRIS token. In IRIS › Digital Invoicing, list this server\'s IP for every company: <b class="fs-di-ip">…</b> <button class="btn sm" data-diip>Show this server\'s IP</button>. Start in Sandbox; switch a company to Production only with its production token. The token is kept on the server and never shown again; never paste it in a chat or e-mail.</p>' +
      rows + "</details>";
  }
  function placeSettings() {
    var tab = document.querySelector("[data-fsatl]");
    if (!tab || tab.querySelector(".fs-di-set") || !CFG || !window.FS_ADMIN) return;
    var w = document.createElement("div"); w.innerHTML = setHtml();
    var ping = [].find.call(tab.querySelectorAll(".panel"), function (p) { return /FBR Digital Invoicing/.test(p.textContent) && !p.classList.contains("fs-di-set"); });
    if (ping && ping.nextSibling) tab.insertBefore(w.firstChild, ping.nextSibling); else tab.appendChild(w.firstChild);
  }
  document.addEventListener("click", function (e) {
    var t = e.target;
    if (t.closest && t.closest("[data-diip]")) {
      var out = document.querySelector(".fs-di-ip"); if (out) out.textContent = "finding…";
      api({ act: "ip" }).then(function (j) { if (out) out.textContent = j.ip || j.error || "could not find it"; });
      return;
    }
    var sv = t.closest && (t.closest("[data-disave]") || t.closest("[data-diclear]"));
    if (!sv) return;
    var box = sv.closest(".fs-di-co"), ent = box.getAttribute("data-ent"), msg = box.querySelector(".fs-di-msg"), body = { act: "save", ent: ent };
    if (sv.hasAttribute("data-diclear")) body.clearToken = true;
    else [].forEach.call(box.querySelectorAll("[data-k]"), function (x) { body[x.getAttribute("data-k")] = x.value; });
    msg.textContent = "Saving…";
    api(body).then(function (j) {
      if (j.error) { msg.textContent = j.error; msg.style.color = "#c8202f"; return; }
      CFG = j.cfg; var set = document.querySelector(".fs-di-set"), open = set && set.open;
      if (set) { var w = document.createElement("div"); w.innerHTML = setHtml(); var n = w.firstChild; n.open = open; set.replaceWith(n);
        var m2 = n.querySelector('.fs-di-co[data-ent="' + ent + '"] .fs-di-msg'); if (m2) { m2.textContent = "Saved."; m2.style.color = "#0f997b"; } }
    });
  }, true);

  // ---------- 2. the FBR box on the invoice form ----------
  function stored() { return safe(function () { return IE && IE.id ? Store.data.receivables.find(function (r) { return r.id === IE.id; }) : null; }, null); }
  function hasTax(r) { var d = safe(function () { return ivDocOf(r); }, r.doc || {}) || {}; return !d.exempt && num(d.taxPct) > 0; }
  function sendOf(r) { return r.fbrSend || (hasTax(r) ? "Yes" : "No"); }
  function boxHtml() {
    var r = IE, s = stored() || {}, fd = s.fbrDi || r.fbrDi, inn = r.fbrDiIn || {}, c = (CFG && CFG[r.entity]) || {}, send = sendOf(r);
    var head = fd && fd.irn ? '<div style="margin:4px 0"><b style="color:#0f997b">Sent to FBR</b> · FBR invoice no. <b>' + h(fd.irn) + "</b> · " + h(fd.mode === "production" ? "Production" : "Sandbox (test only)") + " · " + h(String(fd.at || "").slice(0, 16)) + (fd.by ? " by " + h(fd.by) : "") + "</div>" : "";
    var setup = !c.hasToken ? '<div class="muted" style="font-size:12px">Not set up for ' + h(r.entity) + " yet: an admin fills it in Payables › FBR ATL check › FBR Digital Invoicing.</div>" : '<div class="muted" style="font-size:12px">' + h(r.entity) + " sends in " + (c.mode === "production" ? "<b>Production</b> (real invoices)" : "<b>Sandbox</b> (testing)") + ".</div>";
    var locked = fd && fd.irn && fd.mode === "production";
    var reg = inn.buyerReg || (num(String((r.doc || {}).buyerTax || "").replace(/\D+/g, "")) ? "Registered" : "Unregistered");
    return '<div class="fs-di-box" style="border:1px solid #d6dde6;border-radius:8px;padding:10px 12px;margin:12px 0"><b>FBR Digital Invoicing</b>' + head + setup +
      '<div class="fs-di-g" style="margin-top:6px">' +
      '<label>Send to FBR<select data-dif="fbrSend"' + (locked ? " disabled" : "") + '><option' + (send === "Yes" ? " selected" : "") + ">Yes</option><option" + (send === "No" ? " selected" : "") + ">No</option></select><small>" + (hasTax(r) ? "This invoice has sales tax." : "No sales tax on this invoice.") + "</small></label>" +
      '<label>Buyer province<select data-dif="buyerProv"><option value="">Choose…</option>' + PROV.map(function (p) { return "<option" + (p === inn.buyerProv ? " selected" : "") + ">" + h(p) + "</option>"; }).join("") + "</select></label>" +
      '<label>Buyer is<select data-dif="buyerReg"><option' + (reg === "Registered" ? " selected" : "") + ">Registered</option><option" + (reg === "Unregistered" ? " selected" : "") + ">Unregistered</option></select></label>" +
      '<label>HS code<input data-dif="hs" value="' + h(inn.hs || "") + '" placeholder="e.g. 8428.1010"></label>' +
      '<label>Unit of measure<input data-dif="uom" list="fsDiUom" value="' + h(inn.uom || "Numbers, pieces, units") + '"></label>' +
      '<label class="w">Sale type<input data-dif="saleType" list="fsDiSale" value="' + h(inn.saleType || "") + '" placeholder="As FBR names it, e.g. Goods at standard rate (default)"></label>' +
      '<label>SRO / schedule no.<input data-dif="sro" value="' + h(inn.sro || "") + '" placeholder="only if one applies"></label>' +
      "</div>" + dl("fsDiUom", UOM) + dl("fsDiSale", SALE) +
      (locked ? "" : '<div style="margin-top:8px"><button type="button" class="btn sm" data-dico="validate">Check with FBR</button> <button type="button" class="btn sm pri" data-dico="post">Send to FBR</button></div>') +
      '<div class="fs-di-ans" style="margin-top:6px"></div></div>';
  }
  function readBox(box) {
    var inn = Object.assign({}, IE.fbrDiIn || {});
    [].forEach.call(box.querySelectorAll("[data-dif]"), function (x) {
      var k = x.getAttribute("data-dif"); if (k === "fbrSend") IE.fbrSend = x.value; else inn[k] = x.value.trim();
    });
    IE.fbrDiIn = inn;
  }
  document.addEventListener("change", function (e) { var box = e.target.closest && e.target.closest(".fs-di-box"); if (box && typeof IE !== "undefined" && IE) readBox(box); }, true);
  document.addEventListener("input", function (e) { var box = e.target.closest && e.target.closest(".fs-di-box"); if (box && typeof IE !== "undefined" && IE) readBox(box); }, true);

  function itemsOf(r) {
    var d = ivDocOf(r), T = ivTotals(d), pct = d.exempt ? 0 : num(d.taxPct), inn = r.fbrDiIn || {}, left = r2(T.tax), out = [];
    T.L.forEach(function (l, i) {
      var v = r2(num(l.amount)), t = i === T.L.length - 1 ? left : r2(v * pct / 100); left = r2(left - t);
      out.push({ desc: [l.name, l.specs].map(function (x) { return String(x || "").trim(); }).filter(Boolean).join(" - ") || "As agreed", qty: num(l.qty) || 1, value: v, tax: t, rate: pct, hs: inn.hs, uom: inn.uom, saleType: inn.saleType });
    });
    return out;
  }
  var busy = false;
  document.addEventListener("click", function (e) {
    var b = e.target.closest && e.target.closest("[data-dico]"); if (!b || busy || typeof IE === "undefined" || !IE) return;
    var act = b.getAttribute("data-dico"), box = b.closest(".fs-di-box"), ans = box.querySelector(".fs-di-ans");
    if (act === "post" && !b.getAttribute("data-armed")) {
      b.setAttribute("data-armed", "1"); b.textContent = "Click again to send to FBR";
      setTimeout(function () { b.removeAttribute("data-armed"); b.textContent = "Send to FBR"; }, 6000);
      return;
    }
    readBox(box);
    var s = stored();
    if (!s) { ans.innerHTML = '<span style="color:#c8202f">Save the invoice first, then check or send it.</span>'; return; }
    if (IE.fbrSend === "No") { ans.innerHTML = '<span style="color:#c8202f">"Send to FBR" is No for this invoice.</span>'; return; }
    busy = true; ans.textContent = act === "post" ? "Sending to FBR…" : "Checking with FBR…";
    // the FBR choices are saved on the invoice first (only those fields), then the server builds and sends it
    var rec = Object.assign({}, s, { fbrSend: IE.fbrSend || sendOf(s), fbrDiIn: IE.fbrDiIn || {} });
    Promise.resolve(safe(function () { return Store.save("receivables", rec); }, null)).then(function () {
      return api({ act: act, id: s.id, items: itemsOf(rec) });
    }).then(function (j) {
      busy = false;
      if (j.error) { ans.innerHTML = '<span style="color:#c8202f">' + h(j.error) + "</span>"; return; }
      if (j.valid) {
        ans.innerHTML = '<span style="color:#0f997b;font-weight:600">' + (act === "post" ? "Accepted by FBR. FBR invoice no. " + h(j.irn) : "FBR says the invoice is valid. You can send it.") + "</span>" + (j.mode === "sandbox" ? ' <span class="muted">(sandbox: a test, not a real invoice)</span>' : "");
        if (j.data) { safe(function () { var i = Store.data.receivables.findIndex(function (x) { return x.id === s.id; }); if (i >= 0) Store.data.receivables[i] = j.data; IE.fbrDi = j.data.fbrDi; }, null); }
      } else {
        ans.innerHTML = '<span style="color:#c8202f;font-weight:600">FBR did not accept it:</span><ul style="margin:4px 0 0 18px">' + (j.errors || ["No reason given (HTTP " + j.http + ")."]).map(function (x) { return "<li>" + h(x) + "</li>"; }).join("") + "</ul>";
      }
    }).catch(function (x) { busy = false; ans.innerHTML = '<span style="color:#c8202f">' + h((x && x.message) || "Could not save the invoice.") + "</span>"; });
  }, true);

  function placeBox() {
    var ov = document.getElementById("ivOv");
    if (!ov || typeof IE === "undefined" || !IE || ov.querySelector(".fs-di-box") || !CFG) return;
    var err = ov.querySelector("#ivErr");
    var w = document.createElement("div"); w.innerHTML = boxHtml();
    if (err && err.parentNode) err.parentNode.insertBefore(w.firstChild, err); else (ov.querySelector(".modal, .sheet, form") || ov).appendChild(w.firstChild);
    if (Date.now() - loadedAt > 20000) load().then(function () { // settings may have changed since the page opened
      var old = ov.querySelector(".fs-di-box"); if (!old || typeof IE === "undefined" || !IE) return;
      var n2 = document.createElement("div"); n2.innerHTML = boxHtml(); old.replaceWith(n2.firstChild);
    });
  }

  // ---------- 3. FBR number and QR code on the printed invoice ----------
  var qrLib = false;
  (function () { var s = document.createElement("script"); s.src = "https://cdnjs.cloudflare.com/ajax/libs/qrcode-generator/1.4.4/qrcode.min.js"; s.onload = function () { qrLib = true; }; (document.head || document.documentElement).appendChild(s); })();
  function qr(irn) {
    if (!qrLib || typeof window.qrcode !== "function") return "";
    return safe(function () { var q = window.qrcode(2, "M"); q.addData(irn); q.make(); return '<img alt="FBR QR" src="' + q.createDataURL(4, 0) + '" style="width:1in;height:1in">'; }, "");
  }
  function hookPrint() {
    if (typeof ivBody !== "function" || ivBody.fsDi) return typeof ivBody === "function";
    var old = ivBody;
    ivBody = function (M) { // eslint-disable-line no-global-assign
      var out = old.apply(this, arguments), fd = M && M.r && M.r.fbrDi;
      if (!fd || !fd.irn) return out;
      return out + '<div class="fs-di-print" style="display:flex;gap:12px;align-items:center;margin-top:10px;font-size:11px">' + qr(fd.irn) +
        "<div><b>FBR Digital Invoice No.:</b> " + h(fd.irn) + (fd.mode === "production" ? "" : " (sandbox test)") + (fd.dated ? "<br>FBR date: " + h(fd.dated) : "") + "</div></div>";
    };
    ivBody.fsDi = true;
    return true;
  }

  var queued = false;
  function sweep() { hookPrint(); placeSettings(); placeBox(); }
  new MutationObserver(function () { if (queued) return; queued = true; requestAnimationFrame(function () { queued = false; safe(sweep, null); }); })
    .observe(document.documentElement, { childList: true, subtree: true });
  var tries = 0;
  (function wait() { if (typeof Store !== "undefined" && Store.data) { load().then(function () { safe(sweep, null); }); return; } if (++tries < 120) setTimeout(wait, 500); })();
  var css = document.createElement("style");
  css.textContent = ".fs-di-g{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px;margin-bottom:8px}.fs-di-g label{display:flex;flex-direction:column;gap:3px;font-size:12px}.fs-di-g label.w{grid-column:span 2}" +
    ".fs-di-co{border-top:1px solid #e3e8ee;padding:8px 0}.fs-di-co h4{margin:4px 0 6px}@media (max-width:900px){.fs-di-g{grid-template-columns:1fr 1fr}}@media print{.fs-di-box{display:none}}";
  (document.head || document.documentElement).appendChild(css);
})();
