// Leave approval chain on the HSEC Leave request form (Time & absences), hassan 2026-12-21 ("IT STILL APPEARS LIKE
// THIS"): the server (leave-flow.php) starts the chain when a Pending request is saved for an employee whose line
// manager has an ERP login. Here the form shows who has approved and who is next, the Approve / Reject buttons for the
// person whose turn it is, and a link to the printable leave form. Status is locked while the chain runs.
(function () {
  /* global F, S, V, Store, FS_BRIDGE, toast, closeForm, mnActions, renderRail */
  var B = window.FS_BRIDGE || {}, busy = false;
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) { return "&#" + c.charCodeAt(0) + ";"; }); }
  function url(p) { return String(B.api || "/erp/m/hsec/api").replace(/m\/hsec\/api$/, p); }
  function fd(s) { if (!s) return ""; var d = new Date(String(s).replace(" ", "T")); return isNaN(d) ? "" : d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }); }
  function chainOf() {
    var live = F.rec.id && Store.data.leave ? Store.data.leave.find(function (r) { return r.id === F.rec.id; }) : null;
    return (live && live.chain) || F.rec.chain || null;
  }
  function canAct(c) {
    if (B.erpAdmin) return true;
    if (c.stage === "line") return c.lineUid === B.erpId;
    if (c.stage === "hod") return c.hodUid === B.erpId;
    return c.stage === "hr" && B.attHr === "edit" && c.by !== B.erpId;
  }
  function row(role, name, at, state) {
    return "<tr><td>" + esc(role) + "</td><td>" + esc(name || "—") + "</td><td>" + state + "</td></tr>";
  }
  function html() {
    var c = chainOf(), st = document.querySelector("#f_status");
    if (!c) {
      if (!st || st.value !== "Pending") return "";
      var ev = document.querySelector("#f_employee"), emps = Store.data.employees || [];
      var e = ev && emps.find(function (x) { return x.id === ev.value; });
      var m = e && e.manager && emps.find(function (x) { return x.id === e.manager; });
      if (!e) return "<div class='fs-lc'><b>Approval chain:</b> pick the employee to see their line manager and head of department, and who this request goes to.</div>";
      // hassan, 2026-12-22 ("it still shows the old view"): always say whether the chain will start, and if not, why
      var LG = B.empLogin || {}, off = "<div class='fs-lc'><b>Approval chain: off for " + esc(e.name) + ".</b> ", fix = " Until then HR sets Status by hand, as before.</div>";
      if (!m) return off + "Their employee record has no <b>Line manager</b>. Fill it in HSEC › Employees, then open this request and Save again." + fix;
      var h = m.manager && emps.find(function (x) { return x.id === m.manager; });
      var lineOk = !!LG[m.id], hodOk = !!(h && LG[h.id]), to = document.querySelector("#f_sendTo");
      if (to && to.value === "hod" && hodOk) lineOk = false;   // sent straight to the head of department
      if (!lineOk && !hodOk) return off + "The line manager <b>" + esc(m.name) + "</b>" + (h ? " and head of department <b>" + esc(h.name) + "</b> have" : " has")
        + " no ERP login linked. In Users and access, open their login and pick their record under <b>HSEC employee record</b>, then Save this request again." + fix;
      return "<div class='fs-lc'><b>Approval chain: on.</b> " + (F.rec.id ? "Save again and this request goes to " : "On Save this request goes to ")
        + (lineOk ? "<b>" + esc(m.name) + "</b> (line manager, login " + esc(LG[m.id]) + ")" : "")
        + (lineOk && hodOk ? ", then " : "") + (hodOk ? "<b>" + esc(h.name) + "</b> (head of department, login " + esc(LG[h.id]) + ")" : "")
        + ", then HR." + (!lineOk && to && to.value === "hod" && hodOk ? "" : !lineOk ? " The line manager " + esc(m.name) + " has no ERP login linked, so that step is skipped." : "")
        + (h && !hodOk ? " The head of department " + esc(h.name) + " has no ERP login linked, so that step is skipped." : "") + "</div>";
    }
    var p = c.stage === "line" || c.stage === "hod" || c.stage === "hr", ok = "<span class='ok'>Approved", wait = "<span class='wt'>Waiting</span>";
    var lineS = !c.line ? "Skipped" : c.lineAt ? ok + " " + esc(fd(c.lineAt)) + "</span>" : c.stage === "line" ? wait : p ? "" : "—";
    var hodS = !c.hod ? "Skipped" : c.hodAt ? ok + " " + esc(fd(c.hodAt)) + "</span>" : c.stage === "hod" ? wait : p ? "" : "—";
    var hrS = c.stage === "approved" ? ok + " " + esc(fd(c.hrAt)) + "</span>" : c.stage === "rejected" ? "<span class='no'>Not approved " + esc(fd(c.hrAt)) + "</span>"
      : c.stage === "cancelled" ? "Cancelled" : c.stage === "hr" ? wait : "";
    return "<div class='fs-lc'><div class='hd'><b>Approval</b> <span>" + esc(c.stage === "approved" ? "Approved" : c.stage === "rejected" ? "Not approved" : c.stage === "cancelled" ? "Cancelled"
      : "Waiting for " + ({ line: "line manager", hod: "head of department", hr: "HR" })[c.stage]) + "</span>"
      + "<a href='" + esc(url("m/attendance?leaveform=" + c.no)) + "' target='_blank' rel='noopener'>Print leave form</a></div>"
      + "<table>" + row("Line manager", c.line, c.lineAt, lineS) + row("Head of department", c.hod, c.hodAt, hodS) + row("HR", c.hrBy, c.hrAt, hrS) + "</table>"
      + (p && canAct(c) ? "<div class='bt'><button type='button' class='btn primary' data-lc='1'>Approve</button> <button type='button' class='btn' data-lc='0'>Reject</button>"
        + (B.erpAdmin && !((c.stage === "line" && c.lineUid === B.erpId) || (c.stage === "hod" && c.hodUid === B.erpId)) && c.stage !== "hr" ? " <small>As ERP admin your approval is final.</small>" : "") + "</div>" : "")
      + (p ? "<div class='nt'>Status changes by itself as each person approves.</div>" : "") + "</div>";
  }
  // "Send for approval to" (hassan, 2026-12-22: show the line manager, and let the request go to the line manager or
  // straight to the head of department). The server reads rec.sendTo when the chain starts.
  function field() {
    if (typeof S === "undefined" || !S.leave || !Array.isArray(S.leave.fields) || S.leave.fields.some(function (f) { return f.k === "sendTo"; })) return;
    var at = S.leave.fields.findIndex(function (f) { return f.k === "employee"; });
    S.leave.fields.splice(at < 0 ? 0 : at + 1, 0, { k: "sendTo", l: "Send for approval to", t: "select", o: [["line", "Line manager"], ["hod", "Head of department"]] });
  }
  function names() {
    var to = document.querySelector("#f_sendTo"), ev = document.querySelector("#f_employee"); if (!to) return;
    var emps = Store.data.employees || [], LG = B.empLogin || {}, c = chainOf();
    var e = ev && emps.find(function (x) { return x.id === ev.value; }), m = e && e.manager && emps.find(function (x) { return x.id === e.manager; });
    var h = m && m.manager && emps.find(function (x) { return x.id === m.manager; });
    var t1 = "Line manager: " + (m ? m.name + (LG[m.id] ? "" : " (no ERP login)") : "not set"), t2 = "Head of department: " + (h ? h.name + (LG[h.id] ? "" : " (no ERP login)") : "not set");
    if (to.options[0] && to.options[0].text !== t1) to.options[0].text = t1;
    if (to.options[1] && to.options[1].text !== t2) to.options[1].text = t2;
    if (to.options[1]) to.options[1].disabled = !(h && LG[h.id]);
    if (to.options[1] && to.options[1].disabled && to.value === "hod") to.value = "line";
    var lock = !!(c && c.no);
    if (to.disabled !== lock) { to.disabled = lock; to.title = lock ? "Already sent for approval" : ""; }
  }
  function draw() {
    field();
    if (typeof F === "undefined" || !F || F.c !== "leave") return;
    names();
    var st = document.querySelector("#f_status"); if (!st) return;
    var box = st.closest(".f"); if (!box) return;
    var c = chainOf(), p = c && (c.stage === "line" || c.stage === "hod" || c.stage === "hr");
    if (p && !B.erpAdmin && !st.disabled) { st.disabled = true; st.title = "Changes by itself as each person approves"; }
    var h = html(), el = box.parentNode.querySelector(".fs-lcw");
    if (!h) { if (el) el.remove(); return; }
    if (!el) { el = document.createElement("div"); el.className = "fs-lcw f w"; box.parentNode.insertBefore(el, box.nextSibling); }
    if (el.getAttribute("data-h") !== h) { el.innerHTML = h; el.setAttribute("data-h", h); }
  }
  document.addEventListener("click", function (e) {
    var b = e.target.closest && e.target.closest("[data-lc]"); if (!b || busy) return;
    var c = chainOf(); if (!c) return;
    e.preventDefault(); busy = true; b.disabled = true;
    var body = new FormData(); body.append("id", c.no); body.append("ok", b.getAttribute("data-lc"));
    fetch(url("attendance/api/leave-decide"), { method: "POST", credentials: "same-origin", headers: { "X-CSRF-Token": B.csrf }, body: body })
      .then(function (r) { return r.json(); })
      .then(function (j) { busy = false; toast(j.msg || j.error || "Done."); if (j.chain && /^Approved|^Rejected/.test(j.msg || "")) closeForm(); else b.disabled = false; })
      .catch(function () { busy = false; b.disabled = false; toast("Could not reach the server. Try again."); });
  });
  var css = document.createElement("style");
  css.textContent = ".fs-lc{border:1px solid var(--line,#E3E6EB);border-radius:10px;padding:10px 12px;background:var(--soft,#F7F9FB);font-size:13px}"
    + ".fs-lc .hd{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:6px}.fs-lc .hd a{margin-left:auto}.fs-lc table{width:100%;border-collapse:collapse}"
    + ".fs-lc td{padding:4px 6px;border-top:1px solid var(--line,#E3E6EB)}.fs-lc .ok{color:#15803d}.fs-lc .wt{color:#b45309;font-weight:600}.fs-lc .no{color:#b91c1c}"
    + ".fs-lc .bt{margin-top:8px}.fs-lc .nt{margin-top:6px;color:#64748b;font-size:12px}";
  document.head.appendChild(css);
  // The bell / "Needs action" list (hassan, 2026-12-21: "as soon as leave is applied, a notice should come in the notice
  // box that leave approval is pending"): leave waiting for me, and my own leave still waiting for approval.
  var w = setInterval(function () {
    if (typeof mnActions !== "function" || mnActions.fsLeave) return;
    var old = mnActions;
    mnActions = function () { // eslint-disable-line no-global-assign
      var a = old.apply(this, arguments);
      try {
        var L = (Store.data && Store.data.leave) || [], mine = 0, wait = 0, plain = 0;
        L.forEach(function (r) {
          var c = r.chain;
          if (c && (c.stage === "line" || c.stage === "hod" || c.stage === "hr")) {
            if (c.by === B.erpId) mine++;
            else if (canAct(c)) wait++;
          } else if (!c && r.status === "Pending" && (B.erpAdmin || B.attHr === "edit")) plain++;
        });
        var x = [];
        if (wait) x.push([wait, "Leave waiting for my approval", "h_time/leave"]);
        if (plain) x.push([plain, "Leave requests pending", "h_time/leave"]);
        if (mine) x.push([mine, "My leave: approval pending", "h_time/leave"]);
        return x.concat(a);
      } catch (e) { return a; }
    };
    mnActions.fsLeave = 1;
    clearInterval(w);
    try { if (typeof renderRail === "function") renderRail(); } catch (e) { /* ignore */ }
  }, 300);
  // "Print blank leave form" beside New leave request (hassan, 2026-12-22: a blank leave form to print)
  function blankBtn() {
    var b = Array.prototype.find.call(document.querySelectorAll("#main button, #main .btn"), function (x) { return /^\s*New leave request\s*$/.test(x.textContent); });
    if (!b || (b.nextElementSibling && b.nextElementSibling.classList.contains("fs-lfb"))) return;
    var ent = typeof V !== "undefined" && V.ent && V.ent !== "All" ? V.ent : "";
    var a = document.createElement("a");
    a.className = "btn fs-lfb"; a.target = "_blank"; a.rel = "noopener"; a.textContent = "Print blank leave form";
    a.href = url("m/attendance?leaveform=blank" + (ent ? "&co=" + encodeURIComponent(ent) : "")); a.style.marginLeft = "8px";
    b.insertAdjacentElement("afterend", a);
  }
  setInterval(function () { try { draw(); blankBtn(); } catch (x) { /* never break the page */ } }, 400);
})();
