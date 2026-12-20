// Group-wide positions on the organogram (hassan, 2026-12-20: "some designations are with the whole group, as Group GM
// Finance, so where it can be stated"). Every position must belong to one company, so a group post (Group CEO, Group GM
// Finance) used to sit inside one company's chart. Positions now have a tick "Group-wide position (all companies)".
// On "Whole group" the chart shows those posts (and the person in each) directly under the group card, above the
// companies, nested by their own "Reports to position"; when there is one top group post (the Group CEO) the companies
// hang under it. Company staff who reported to a group post stay at the top of their own company. One company picked
// at the top shows the chart as before. Both chart types (Structure and positions, Reporting lines) do this.
(function () {
  /* global Store, S, ogTree, posHolder */
  var safe = function (f, d) { try { var v = f(); return v === undefined ? d : v; } catch (e) { return d; } };
  var isG = function (p) { return !!(p && (p.groupWide === true || p.groupWide === 1 || p.groupWide === "1" || p.groupWide === "Yes" || p.groupWide === "true")); };

  function regroup(t, mode) {
    var D = Store.data || {}, P = (D.positions || []).filter(isG);
    if (!P.length || !t || t.t !== "g") return t;
    var pid = {}; P.forEach(function (p) { pid[p.id] = p; });
    var live = (D.employees || []).filter(function (e) { return e.status !== "Left"; });
    var keyOf = {}; // node id -> group position id
    live.forEach(function (e) { if (pid[e.position]) keyOf[e.id] = e.position; });
    if (mode !== "people") P.forEach(function (p) { keyOf["v" + p.id] = p.id; });
    var found = {}, hits = [];
    // find group nodes first (no changes while walking), then pull them out of the company trees;
    // their own non-group children go back to the top of their company
    (function walk(nd, co) {
      (nd.kids || []).forEach(function (k) {
        if (keyOf[k.id] && co) hits.push([k, nd, co]);
        walk(k, k.t === "c" ? k : co);
      });
    })(t, null);
    hits.forEach(function (h) { found[keyOf[h[0].id]] = h[0]; });
    hits.forEach(function (h) { var i = h[1].kids.indexOf(h[0]); if (i >= 0) h[1].kids.splice(i, 1); });
    hits.forEach(function (h) {
      var rest = h[0].kids.filter(function (x) { return !keyOf[x.id]; });
      h[0].kids = [];
      rest.forEach(function (x) { h[2].kids.push(x); });
    });
    var ids = Object.keys(found);
    if (!ids.length) return t;
    ids.forEach(function (id) { found[id].unit = (found[id].unit ? found[id].unit + " · " : "") + "Group-wide"; });
    var tops = [];
    ids.forEach(function (id) {
      var p = pid[id], up = p.reportsTo;
      if (up && up !== id && found[up]) found[up].kids.push(found[id]); else tops.push(found[id]);
    });
    var cos = t.kids;
    if (tops.length === 1) { tops[0].kids = tops[0].kids.concat(cos); t.kids = tops; }
    else t.kids = tops.concat(cos);
    return t;
  }

  var fieldDone = false, wrapDone = false;
  var timer = setInterval(function () {
    if (!fieldDone && typeof S !== "undefined" && S.positions && Array.isArray(S.positions.fields)) {
      var F = S.positions.fields;
      if (!F.some(function (f) { return f.k === "groupWide"; })) {
        var at = F.findIndex(function (f) { return f.k === "entity"; });
        F.splice(at < 0 ? F.length : at + 1, 0, { k: "groupWide", l: "Group-wide position (all companies)", t: "check", hint: "Tick for posts that cover the whole group, e.g. Group CEO, Group GM Finance. Pick the company that pays the salary above; the organogram shows the post under the group, above the companies." });
      }
      fieldDone = true;
    }
    if (!wrapDone && typeof ogTree === "function") {
      if (!ogTree.fsGroup) {
        var old = ogTree;
        ogTree = function (mode, scope) { var r = old.apply(this, arguments); return scope === "All" ? safe(function () { return regroup(r, mode); }, r) : r; }; // eslint-disable-line no-global-assign
        ogTree.fsGroup = 1;
      }
      wrapDone = true;
    }
    if (fieldDone && wrapDone) clearInterval(timer);
  }, 300);
  setTimeout(function () { clearInterval(timer); }, 90000);
})();
