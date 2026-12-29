// Hover feedback (hassan, 2026-12-29: "while we move the cursor it should zoom in or lightly highlight the space").
// Side menu items light up and grow a little; summary cards, quick-action buttons and dashboard cards lift with a soft
// glow. Screen only: printed / PDF sheets are left alone, and people who ask their system for less motion get the
// highlight without the movement.
(function () {
  var R = "html body #rail ", M = "html body #main ";
  var item = R + "a," + R + "button:not(#nsWrap *)," + R + "[role=button]";
  var lift = M + ".kpi:not(.sheet *)," + M + ".btn:not(.sheet *)," + M + "button.chip:not(.sheet *)," + M + ".qa button:not(.sheet *)";
  var card = M + ".card:not(.sheet *):not(.sheet)";
  var css = "@media screen and (hover:hover){" +
    item + "{transition:background-color .15s ease,transform .15s ease,box-shadow .15s ease!important;transform-origin:left center}" +
    item.split(",").map(function (s) { return s + ":hover"; }).join(",") +
      "{background-color:rgba(255,255,255,.14)!important;box-shadow:inset 3px 0 0 var(--accent,#2dd4bf)!important;transform:scale(1.04)}" +
    lift + "{transition:transform .15s ease,box-shadow .15s ease!important}" +
    lift.split(",").map(function (s) { return s + ":hover"; }).join(",") +
      "{transform:translateY(-2px) scale(1.03);box-shadow:0 8px 22px rgba(15,23,42,.14)!important;z-index:1}" +
    card + "{transition:box-shadow .18s ease,outline-color .18s ease!important;outline:2px solid transparent;outline-offset:-1px}" +
    card + ":hover{box-shadow:0 10px 28px rgba(15,23,42,.12)!important;outline-color:color-mix(in srgb,var(--accent,#0d9488) 35%,transparent)}" +
    "}" +
    "@media (prefers-reduced-motion:reduce){" + item + "," + lift + "{transform:none!important}}";
  var st = document.createElement("style"); st.id = "fs-hover"; st.textContent = css;
  (document.head || document.documentElement).appendChild(st);
})();
