// Speed (hassan, 2026-12-16: "ERP is working slow, make it fast and optimise it to the maximum"). The app formats every
// amount and date with toLocaleString / toLocaleDateString, which builds a new Intl formatter on each call: a voucher
// list of a few thousand rows spent a large part of each redraw on that alone. Same output, formatter built once per
// locale and options and then reused.
(function () {
  if (typeof Intl === "undefined" || Number.prototype.toLocaleString.fsFast) return;
  var NT = Number.prototype.toLocaleString, DT = Date.prototype.toLocaleDateString, nf = {}, df = {};
  function key(l, o) { try { return l + "|" + (o ? JSON.stringify(o) : ""); } catch (e) { return null; } }
  var fastN = function (l, o) {
    if (typeof l !== "string" || !o || typeof o !== "object") return NT.apply(this, arguments); // the browser already caches the plain case
    var k = key(l, o); if (k === null) return NT.apply(this, arguments);
    var f = nf[k];
    if (!f) { try { f = nf[k] = new Intl.NumberFormat(l, o); } catch (e) { return NT.apply(this, arguments); } }
    return f.format(Number(this));
  };
  fastN.fsFast = 1; Number.prototype.toLocaleString = fastN; // eslint-disable-line no-extend-native
  Date.prototype.toLocaleDateString = function (l, o) { // eslint-disable-line no-extend-native
    // only the plain case is cached: a string locale and options that name a date part (otherwise the browser adds defaults)
    if (typeof l !== "string" || !o || typeof o !== "object" || !(o.day || o.month || o.year || o.weekday) || o.hour || o.minute || o.timeStyle || o.dateStyle) return DT.apply(this, arguments);
    var t = this.getTime(); if (t !== t) return DT.apply(this, arguments); // Invalid Date keeps the browser's text
    var k = key(l, o); if (k === null) return DT.apply(this, arguments);
    var f = df[k];
    if (!f) { try { f = df[k] = new Intl.DateTimeFormat(l, o); } catch (e) { return DT.apply(this, arguments); } }
    return f.format(this);
  };
  // Two endless animations of the app kept the browser repainting 60 times a second while nothing moved (2026-12-22,
  // "optimize it overall"): the loading bar's shine ran forever after the bar had faded out, and the page heading's
  // colour drift repainted the whole band. The bar now shines once while it loads; the heading keeps its colours, still.
  // Idle CPU on an open page went from ~4.5% to ~1% in a local test.
  var st = document.createElement("style");
  st.textContent = "#t72bar.go{animation:t72load .7s var(--ease,cubic-bezier(.22,.61,.36,1)) forwards,t72shine 1s linear 1!important}html body .top{animation:none!important}";
  (document.head || document.documentElement).appendChild(st);
})();
