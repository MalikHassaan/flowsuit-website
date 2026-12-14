// Professional look (hassan, 2026-12-14: "make it look like a professional ERP, keep the colour theme").
// One stylesheet over the whole HSEC app: a plain business font, sentence-case headings instead of SPACED CAPITALS,
// compact tables with aligned figures, flat summary cards, quieter buttons and forms. Colours come from the app's own
// theme variables, so every colour theme (light and dark) keeps working. Printed / PDF sheets are left as they are.
// The account menu has "Switch to classic look" to go back (remembered per browser).
(function () {
  var KEY = "fs-look", root = document.documentElement;
  var on = function () { try { return localStorage.getItem(KEY) !== "classic"; } catch (e) { return true; } };
  var F = '"Segoe UI", system-ui, -apple-system, "Helvetica Neue", Roboto, Arial, sans-serif';
  var P = "html.fs-pro body ", M = P + "#main ", L = P + "#layer ";
  var css = [
    // type
    "html.fs-pro{--f-body:" + F + ";--f-display:" + F + ";--f-mono:" + F + "}",
    P + "{font-family:" + F + "!important;font-size:13.5px;letter-spacing:0;-webkit-font-smoothing:antialiased;text-rendering:optimizeLegibility}",
    P + "#topbar," + P + "#rail," + P + "#main," + P + "#layer," + P + "button," + P + "input," + P + "select," + P + "textarea{font-family:" + F + "!important}",
    // no SPACED CAPITALS on screen (the print sheets keep their own style)
    P + "#rail *," + M + "*:not(.sheet):not(.sheet *)," + L + "*:not(.sheet):not(.sheet *)," + P + "#topbar *{text-transform:none!important;letter-spacing:normal!important}",
    // page titles and section headings
    M + "h1{font-size:22px!important;font-weight:600!important;letter-spacing:-.005em!important}",
    M + "h2{font-size:18px!important;font-weight:600!important}",
    M + "h3," + L + "h3{font-size:15px!important;font-weight:600!important}",
    M + ".top .sub," + M + ".muted{color:var(--muted)}",
    // side menu
    P + "#rail a{font-weight:500!important;font-size:13.5px!important}",
    P + "#rail .grp," + P + "#rail .nsec," + P + "#rail .mph{font-size:12px!important;font-weight:600!important;color:var(--rail-dim,inherit)!important;opacity:.85}",
    // tables: compact rows, light rules, figures right-aligned in even columns
    M + "table:not(.kv)," + L + "table:not(.kv){font-size:13px!important}",
    M + "th:not(.sheet th)," + L + "th:not(.sheet th){font-size:12.5px!important;font-weight:600!important;color:var(--muted)!important;background:var(--panel)!important;padding:9px 12px!important;border-bottom:1px solid var(--line)!important;box-shadow:inset 0 -1px 0 var(--line)}",
    M + "td:not(.sheet td)," + L + "td:not(.sheet td){padding:8px 12px!important;vertical-align:middle!important;border-bottom:1px solid var(--line)!important}",
    M + "tbody tr:hover td:not(.sheet td){background:var(--hover)!important}",
    M + "tfoot td:not(.sheet td){font-weight:600!important;border-top:1px solid var(--ink)!important}",
    P + ".num," + P + "td.num," + P + "th.num{font-variant-numeric:tabular-nums lining-nums!important;font-feature-settings:'tnum' 1,'lnum' 1}",
    // summary cards: flat white cards, label above, figure below
    M + ".kpi{background:var(--panel)!important;background-image:none!important;border:1px solid var(--line)!important;border-radius:8px!important;box-shadow:none!important;padding:14px 16px!important}",
    M + ".kpi > span," + M + ".kpi .l{font-size:12.5px!important;font-weight:500!important;color:var(--muted)!important}",
    M + ".kpi > b," + M + ".kpi .v{font-size:22px!important;font-weight:600!important;font-variant-numeric:tabular-nums}",
    M + ".kpi.warn{border-left:3px solid #d08a00!important}",
    M + ".kpi.bad," + M + ".kpi.neg{border-left:3px solid #c8202f!important}",
    // panels and cards
    M + ".panel," + M + ".card{border-radius:8px!important;box-shadow:0 1px 2px rgba(16,24,40,.05)!important;background-image:none!important}",
    // buttons
    P + ".btn{border-radius:6px!important;font-weight:600!important;font-size:13px!important;padding:6px 14px!important;box-shadow:none!important}",
    P + ".btn.sm{padding:4px 10px!important;font-size:12.5px!important}",
    // forms
    L + ".form label," + L + ".f > label," + L + ".f > span:first-child{font-size:12.5px!important;font-weight:600!important;color:var(--muted)!important}",
    L + "input:not([type=checkbox]):not([type=radio])," + L + "select," + L + "textarea," + M + "input:not([type=checkbox]):not([type=radio])," + M + "select{border-radius:6px!important;font-size:13.5px!important}",
    L + ".drawer h2{font-size:20px!important;font-weight:600!important}",
    // the account menu entry added below
    ".fs-menu a[data-fs-look]{color:#0f172a}"
  ].join("\n");

  function style() {
    if (document.getElementById("fsLook")) return;
    var s = document.createElement("style"); s.id = "fsLook"; s.textContent = css;
    (document.head || root).appendChild(s);
  }
  function apply() { root.classList.toggle("fs-pro", on()); }
  // Keep this stylesheet last, so it wins over styles other add-ons add later.
  function last() { var s = document.getElementById("fsLook"); if (s && s.parentNode && s !== s.parentNode.lastElementChild) s.parentNode.appendChild(s); }

  function menu() {
    var m = document.querySelector(".fs-menu"); if (!m) return;
    var a = m.querySelector("[data-fs-look]");
    if (!a) {
      a = document.createElement("a"); a.href = "#"; a.setAttribute("data-fs-look", "1");
      var out = m.querySelector("[data-fs-out]"); m.insertBefore(a, out || null);
      a.addEventListener("click", function (e) {
        e.preventDefault();
        try { localStorage.setItem(KEY, on() ? "classic" : "pro"); } catch (x) {}
        apply(); menu();
      });
    }
    a.textContent = on() ? "Switch to classic look" : "Switch to professional look";
  }

  style(); apply();
  var n = 0, t = setInterval(function () { menu(); last(); if (document.querySelector("[data-fs-look]") || ++n > 240) clearInterval(t); }, 500);
  addEventListener("load", last);
  setTimeout(last, 8000);
})();
