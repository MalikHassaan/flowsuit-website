// Reporting lines check (hassan, 2026-12-07: "check the organogram is it working correct ... for all the companies as per
// the reporting lines"; "Ghuffran is the CEO of all the companies"). Organisation gets a tab "Reporting lines check" that
// reads every company's positions (whatever company is picked at the top) and lists:
//  * the top of the chart: positions with no "Reports to position" (there should be one, the group CEO);
//  * problems: a "Reports to" that points at a deleted position, a loop (A reports to B reports to A), a position
//    reporting to itself, staff with no position, two people in one position;
//  * the whole reporting tree across HSEC, JPL and JSPL, each line with company, position, the person in it, and how
//    many report to it, so the chart can be checked line by line or printed.
(function () {
  /* global Store, MODS, special, TAB_HOME */
  var esc = function (s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return "&#" + c.charCodeAt(0) + ";"; }); };
  var safe = function (f, d) { try { var v = f(); return v === undefined ? d : v; } catch (e) { return d; } };
  var TAB = "orgcheck";

  function data() {
    var D = Store.data || {}, P = (D.positions || []).filter(function (p) { return p.status !== "Closed"; }), byId = {};
    P.forEach(function (p) { byId[p.id] = p; });
    var staff = (D.employees || []).filter(function (e) { return e.status !== "Left"; }), held = {};
    staff.forEach(function (e) { if (e.position) (held[e.position] = held[e.position] || []).push(e); });
    var kids = {}, tops = [], bad = [];
    P.forEach(function (p) {
      var r = p.reportsTo;
      if (!r) { tops.push(p); return; }
      if (r === p.id) { bad.push([p, "reports to itself"]); tops.push(p); return; }
      if (!byId[r]) { bad.push([p, "reports to a position that no longer exists"]); tops.push(p); return; }
      (kids[r] = kids[r] || []).push(p);
    });
    // loops: walk up from each position
    P.forEach(function (p) {
      var seen = {}, x = p, n = 0;
      while (x && x.reportsTo && byId[x.reportsTo] && n < 500) { if (seen[x.id]) { bad.push([p, "is in a loop of reporting lines"]); break; } seen[x.id] = 1; x = byId[x.reportsTo]; n++; }
    });
    Object.keys(held).forEach(function (pid) { if (held[pid].length > 1 && byId[pid]) bad.push([byId[pid], "has " + held[pid].length + " people in it: " + held[pid].map(function (e) { return e.name; }).join(", ")]); });
    var noPos = staff.filter(function (e) { return !e.position || !byId[e.position]; });
    var order = function (a, b) { return String(a.entity || "").localeCompare(String(b.entity || "")) || String(a.code || "").localeCompare(String(b.code || "")); };
    tops.sort(order); Object.keys(kids).forEach(function (k) { kids[k].sort(order); });
    return { P: P, kids: kids, tops: tops, bad: bad, noPos: noPos, held: held };
  }
  function who(R, p) { var h = R.held[p.id]; return h && h.length ? h.map(function (e) { return esc(e.name); }).join(", ") : (p.status === "Frozen" ? "<span class=\"muted\">Frozen</span>" : "<span class=\"warn\">Vacant</span>"); }
  function count(R, id) { var n = 0, st = [id]; while (st.length) { var k = R.kids[st.pop()] || []; n += k.length; k.forEach(function (c) { st.push(c.id); }); } return n; }
  function view() {
    var R = data();
    if (!R.P.length) return "<div class=\"panel empty\"><b>No positions yet</b>Add positions under Organisation › Positions.</div>";
    var rows = [], seen = {};
    var walk = function (p, depth) {
      if (seen[p.id]) return; seen[p.id] = 1;
      var k = R.kids[p.id] || [];
      rows.push("<tr><td><span style=\"display:inline-block;width:" + (depth * 22) + "px\"></span>" + (depth ? "└ " : "") + "<b>" + esc(p.title || "") + "</b> <span class=\"muted\">" + esc(p.code || "") + "</span></td><td>" + esc(p.entity || "") + "</td><td>" + who(R, p) + "</td><td class=\"num\">" + (k.length || "") + "</td><td class=\"num\">" + (count(R, p.id) || "") + "</td></tr>");
      k.forEach(function (c) { walk(c, depth + 1); });
    };
    R.tops.forEach(function (t) { walk(t, 0); });
    R.P.forEach(function (p) { if (!seen[p.id]) walk(p, 0); }); // positions only reachable through a loop
    var topOk = R.tops.length === 1;
    var card = function (l, v, cls) { return "<div class=\"kpi" + (cls ? " " + cls : "") + "\"><span>" + l + "</span><b>" + v + "</b></div>"; };
    var issues = [];
    if (!topOk) issues.push("<li><b>" + R.tops.length + " positions have no \"Reports to position\"</b>, so they all sit at the top of the chart. Only the group CEO's position should be blank; set the rest to report to the right position: " +
      R.tops.map(function (p) { return esc((p.title || "") + " (" + (p.entity || "") + ")"); }).join(", ") + ".</li>");
    R.bad.forEach(function (b) { issues.push("<li><b>" + esc((b[0].title || "") + " (" + (b[0].entity || "") + ")") + "</b> " + esc(b[1]) + ".</li>"); });
    if (R.noPos.length) issues.push("<li><b>" + R.noPos.length + " staff have no position</b>, so they are not on the chart: " + R.noPos.slice(0, 40).map(function (e) { return esc(e.name + " (" + (e.entity || "") + ")"); }).join(", ") + (R.noPos.length > 40 ? " …" : "") + ". Give each a position on their employee record.</li>");
    return "<div class=\"kpis\">" + card("Positions (all companies)", R.P.length) + card("Top of the chart", R.tops.length, topOk ? "" : "warn") + card("Problems", R.bad.length + (topOk ? 0 : 1), R.bad.length || !topOk ? "warn" : "") + card("Staff without a position", R.noPos.length, R.noPos.length ? "warn" : "") + "</div>" +
      (issues.length ? "<div class=\"panel\" style=\"border-left:4px solid #c8202f;padding:10px 14px;margin-bottom:12px\"><h3 style=\"margin:0 0 6px\">To fix</h3><ul style=\"margin:0;padding-left:18px\">" + issues.join("") + "</ul></div>"
        : "<div class=\"panel\" style=\"border-left:4px solid #0f997b;padding:10px 14px;margin-bottom:12px\"><b>Reporting lines are complete.</b> One position at the top, no loops, every active person in a position.</div>") +
      "<h3>Reporting tree, all companies</h3><div class=\"panel tw\"><table><thead><tr><th>Position</th><th>Company</th><th>Held by</th><th class=\"num\">Direct reports</th><th class=\"num\">Everyone under</th></tr></thead><tbody>" + rows.join("") + "</tbody></table></div>" +
      "<p class=\"muted\">Reads every company's positions whatever company is picked at the top. Change a line under Organisation › Positions › Reports to position.</p>";
  }
  var done = false;
  function init() {
    if (done) return true;
    if (typeof MODS === "undefined" || typeof special !== "function" || typeof Store === "undefined") return false;
    var M = MODS.h_om || Object.keys(MODS).map(function (k) { return MODS[k]; }).find(function (m) { return m && Array.isArray(m.tabs) && m.tabs.some(function (t) { return t[0] === "orgchart"; }); });
    if (!M || !Array.isArray(M.tabs)) return false;
    var home = Object.keys(MODS).find(function (k) { return MODS[k] === M; });
    if (!M.tabs.some(function (t) { return t[0] === TAB; })) {
      var at = M.tabs.findIndex(function (t) { return t[0] === "orgchart"; });
      M.tabs.splice(at >= 0 ? at + 1 : M.tabs.length, 0, [TAB, "Reporting lines check"]);
    }
    if (typeof TAB_HOME !== "undefined") TAB_HOME[TAB] = home;
    var old = special;
    special = function (tab) { return tab === TAB ? safe(view, "<div class=\"panel empty\">Could not read the positions.</div>") : old.apply(this, arguments); };
    done = true; return true;
  }
  if (!safe(init, false)) { var n = 0, t = setInterval(function () { if (safe(init, false) || ++n > 1200) clearInterval(t); }, 250); }
})();
