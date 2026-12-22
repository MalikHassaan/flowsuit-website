// Leave approval chain on the HSEC Leave request form (Time & absences), hassan 2026-12-21 ("IT STILL APPEARS LIKE
// THIS"): the server (leave-flow.php) starts the chain when a Pending request is saved for an employee whose line
// manager has an ERP login. Here the form shows who has approved and who is next, the Approve / Reject buttons for the
// person whose turn it is, and a link to the printable leave form. Status is locked while the chain runs.
(function () {
  /* global F, S, V, Store, IV_LH, legal, sheetOpen, leaveDays, leaveBal, FS_BRIDGE, toast, closeForm, mnActions, renderRail */
  var B = window.FS_BRIDGE || {}, busy = false;
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) { return "&#" + c.charCodeAt(0) + ";"; }); }
  function url(p) { return String(B.api || "/erp/m/hsec/api").replace(/m\/hsec\/api$/, p); }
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
      if (!st || st.value !== "Pending") return F.rec.id ? "<div class='fs-lc'><b>Leave form</b> <button type='button' class='btn sm' data-lfp>Print leave form</button></div>" : "";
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
      + "<button type='button' class='btn sm' data-lfp>Print leave form</button></div>"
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
    var a = document.createElement("button");
    a.type = "button"; a.className = "btn fs-lfb"; a.textContent = "Print blank leave form"; a.setAttribute("data-lfb", ent); a.style.marginLeft = "8px";
    b.insertAdjacentElement("afterend", a);
  }
  // ---- The printed leave form (hassan, 2026-12-22: "no company logo, it looks simple; make it eye catching and
  // professional with the logo of the employee's company, or their letterhead"). Uses the company's letterhead as its
  // invoices and vouchers do (IV_LH, including letterheads imported per company); a company without one gets its name.
  function lh(ent) {
    try { var L = typeof IV_LH !== "undefined" && IV_LH[ent]; if (L && typeof L.head === "function") return { head: L.head(), foot: typeof L.foot === "function" ? L.foot() : "" }; } catch (e) { /* fall through */ }
    return null;
  }
  function coName(ent) { try { return typeof legal === "function" ? legal(ent) : ent; } catch (e) { return ent; } }
  function lfSheet(r, ent) {
    var blank = !r, emps = Store.data.employees || [], e = blank ? {} : (emps.find(function (x) { return x.id === r.employee; }) || {});
    ent = ent || e.entity || r && r.entity || "";
    var m = e.manager && emps.find(function (x) { return x.id === e.manager; });
    var pos = e.position && (Store.data.positions || []).find(function (x) { return x.id === e.position; });
    var c = (r && r.chain) || {}, L = lh(ent), yr = blank ? new Date().getFullYear() : +String(r.from).slice(0, 4);
    var days = blank ? "" : (function () { try { return leaveDays(r); } catch (x) { return r.days || ""; } })();
    var st = blank ? "" : (r.status === "Approved" ? "Approved" : r.status === "Rejected" ? (c.stage === "cancelled" ? "Cancelled" : "Not approved")
      : c.stage === "line" ? "Waiting for line manager" : c.stage === "hod" ? "Waiting for head of department" : "Waiting for HR");
    var stc = /^Approved/.test(st) ? "ok" : /^Not|^Canc/.test(st) ? "no" : "wt";
    var T = [["Annual", "Annual leave"], ["Casual", "Casual leave"], ["Sick", "Medical leave"], ["Unpaid", "Unpaid leave"]];
    var cell = function (k, v) { return "<td class='k'>" + esc(k) + "</td><td class='v'>" + (blank ? "" : esc(v || "")) + "</td>"; };
    var bal = T.slice(0, 3).map(function (t) {
      var b = blank ? null : (function () { try { return leaveBal(r.employee, t[0], yr); } catch (x) { return null; } })();
      return "<tr><td>" + esc(t[1]) + "</td><td class='n'>" + (b ? esc(String(b.entitled)) : "") + "</td><td class='n'>" + (b ? esc(String(b.used)) : "") + "</td><td class='n'>" + (b ? esc(String(b.pend || 0)) : "") + "</td><td class='n b'>" + (b ? esc(String(b.bal)) : "") + "</td></tr>";
    }).join("");
    var sig = function (role, name, at, done, no) {
      return "<div class='sg'><div class='sr'>" + esc(role) + "</div><div class='sn'>" + (name ? esc(name) : "&nbsp;") + "</div>"
        + (done ? "<div class='stamp" + (no ? " x" : "") + "'>" + (no ? "Not approved" : "Approved") + (at ? " · " + esc(fd(at)) : "") + "</div>" : "<div class='stamp e'>&nbsp;</div>")
        + "<div class='sl'>Signature &amp; date</div></div>";
    };
    var rej = r && r.status === "Rejected" && c.stage === "rejected";
    var css = "<style>.lfx{font:12.5px/1.45 'Segoe UI',Arial,sans-serif;color:#1b2533}.lfx .band{display:flex;justify-content:space-between;align-items:center;background:#13304f;color:#fff;padding:12px 16px;border-radius:6px 6px 0 0;margin-top:6px}"
      + ".lfx .band h1{margin:0;font-size:19px;letter-spacing:3px;font-weight:700}.lfx .band .rq{text-align:right;font-size:11px;opacity:.9}.lfx .band .rq b{display:block;font-size:14px;opacity:1}"
      + ".lfx .sub{background:#e9f1fa;border:1px solid #c9d9ea;border-top:0;padding:6px 16px;font-size:11px;color:#36506b;display:flex;justify-content:space-between;border-radius:0 0 6px 6px}"
      + ".lfx h3{font-size:11px;letter-spacing:1.5px;text-transform:uppercase;color:#1f6fb8;margin:16px 0 6px;padding-left:8px;border-left:4px solid #f7941d}"
      + ".lfx table{width:100%;border-collapse:collapse}.lfx td,.lfx th{border:1px solid #c9d3de;padding:7px 9px;vertical-align:top}.lfx td.k{background:#f4f7fb;color:#55667a;width:17%;font-size:11.5px}.lfx td.v{font-weight:600}"
      + ".lfx th{background:#1f6fb8;color:#fff;font-weight:600;text-align:left;font-size:11.5px}.lfx .n{text-align:right}.lfx .b{font-weight:700;color:#13304f}.lfx tr:nth-child(even) td:not(.k){background:#fafcfe}"
      + ".lfx .chip{display:inline-block;padding:3px 12px;border-radius:12px;font-size:11.5px;font-weight:600}.lfx .chip.ok{background:#dcf5e3;color:#15803d}.lfx .chip.wt{background:#fff1dc;color:#b45309}.lfx .chip.no{background:#fde2e2;color:#b91c1c}"
      + ".lfx .tick{display:inline-block;margin:2px 14px 2px 0}.lfx .tick i{display:inline-block;width:12px;height:12px;border:1.5px solid #13304f;border-radius:2px;margin-right:5px;vertical-align:-2px;font-style:normal;font-size:10px;line-height:11px;text-align:center}"
      + ".lfx .pol{font-size:10.5px;color:#46586c;background:#f7f9fc;border:1px dashed #c9d3de;border-radius:6px;padding:8px 10px;margin-top:12px}"
      + ".lfx .sgs{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin-top:8px}.lfx .sg{border:1px solid #c9d3de;border-radius:6px;padding:8px 9px;min-height:112px;display:flex;flex-direction:column}"
      + ".lfx .sr{font-size:10.5px;text-transform:uppercase;letter-spacing:1px;color:#1f6fb8;font-weight:700}.lfx .sn{font-weight:600;margin-top:4px;min-height:18px}"
      + ".lfx .stamp{margin-top:6px;align-self:flex-start;border:1.5px solid #15803d;color:#15803d;border-radius:4px;padding:1px 7px;font-size:10.5px;font-weight:700;transform:rotate(-3deg)}.lfx .stamp.x{border-color:#b91c1c;color:#b91c1c}.lfx .stamp.e{border:0}"
      + ".lfx .sl{margin-top:auto;border-top:1px solid #9aa8b7;padding-top:3px;font-size:10px;color:#6b7b8c}.lfx .ft{margin-top:12px;font-size:9.5px;color:#8a97a5;text-align:center}"
      + "@media print{.lfx .band,.lfx th,.lfx .chip,.lfx .sub,.lfx td.k{-webkit-print-color-adjust:exact;print-color-adjust:exact}}</style>";
    var typeCell = blank ? T.map(function (t) { return "<span class='tick'><i></i>" + esc(t[1]) + "</span>"; }).join("") + "<span class='tick'><i></i>Half day</span>"
      : esc((T.find(function (t) { return t[0] === r.type; }) || [0, r.type])[1]) + (r.half === "Yes" ? " (half day)" : "");
    return css + "<div class='lfx'>" + (L ? L.head : "<div class='iv-lh c iv-name'>" + esc(coName(ent)) + "</div>")
      + "<div class='band'><h1>LEAVE APPLICATION FORM</h1><div class='rq'>Request no.<b>" + (blank ? "____________" : esc(c.no ? "LV-" + c.no : String(r.id).slice(-8).toUpperCase())) + "</b></div></div>"
      + "<div class='sub'><span>" + esc(coName(ent)) + "</span><span>" + (blank ? "Date: ____________" : "Applied " + esc(fd(String(r.createdAt || "").slice(0, 10) || r.from))) + "</span></div>"
      + "<h3>Employee</h3><table><tr>" + cell("Employee ID", e.code) + cell("Employee name", e.name) + "</tr><tr>" + cell("Department", e.dept) + cell("Designation", e.designation || pos && (pos.title || pos.name)) + "</tr><tr>"
      + cell("Date of joining", e.joinDate ? fd(e.joinDate) : "") + cell("Line manager", m && m.name) + "</tr></table>"
      + "<h3>Leave requested</h3><table><tr><th style='width:34%'>Type of leave</th><th>From</th><th>To</th><th class='n'>Working days</th><th>Status</th></tr><tr><td>" + typeCell + "</td><td>" + (blank ? "" : esc(fd(r.from))) + "</td><td>" + (blank ? "" : esc(fd(r.to))) + "</td><td class='n b'>" + esc(String(days)) + "</td><td>" + (st ? "<span class='chip " + stc + "'>" + esc(st) + "</span>" : "") + "</td></tr>"
      + "<tr><td colspan='5'><b>Reason:</b> " + (blank ? "<br><br><br>" : esc(r.reason || "")) + "</td></tr></table>"
      + "<h3>Leave balance " + yr + "</h3><table><tr><th>Type</th><th class='n'>Entitled</th><th class='n'>Availed</th><th class='n'>Waiting for approval</th><th class='n'>Balance</th></tr>" + bal + "</table>"
      + "<div class='pol'><b>Leave policy:</b> Annual leave on completion of one year of service; Casual and Medical leave from the date of joining, in proportion. Sick leave over 2 days needs a doctor's note. Annual leave should be requested 3 weeks in advance. Casual or sick leave applications after 2 days of availing leave are not accepted; inform the line manager and HR before taking leave. Leave taken during probation is unpaid. Sundays and public holidays are not counted.</div>"
      + "<h3>Approvals</h3><div class='sgs'>" + sig("Applicant", e.name, blank ? "" : null, false)
      + sig("Line manager", c.line || (blank ? "" : m && m.name), c.lineAt, !!c.lineAt)
      + sig("Head of department", c.hod, c.hodAt, !!c.hodAt || (rej && !c.hodAt && c.stage === "rejected" && false))
      + sig("HR", c.hrBy || (r && r.status !== "Pending" && !c.no ? r.approvedBy : ""), c.hrAt, !blank && r.status !== "Pending" && !!(c.hrBy || r.approvedBy), r && r.status === "Rejected") + "</div>"
      + "<div class='ft'>" + (blank ? "" : "Approvals recorded in the ERP with name and date. ") + "Printed " + esc(fd(new Date().toISOString().slice(0, 10))) + "</div>"
      + (L && L.foot ? L.foot : "") + "</div>";
  }
  function fd(s) { try { var d = new Date(String(s).slice(0, 10) + "T00:00:00"); return isNaN(d) ? "" : d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }); } catch (x) { return ""; } }
  document.addEventListener("click", function (ev) {
    var p = ev.target.closest && ev.target.closest("[data-lfp],[data-lfb]"); if (!p || typeof sheetOpen !== "function") return;
    ev.preventDefault();
    if (p.hasAttribute("data-lfb")) { var en = typeof V !== "undefined" && V.ent && V.ent !== "All" ? V.ent : ""; sheetOpen(lfSheet(null, en)); return; }
    var r = F && F.rec && F.rec.id ? (Store.data.leave.find(function (x) { return x.id === F.rec.id; }) || F.rec) : null;
    if (r) sheetOpen(lfSheet(r));
  });
  setInterval(function () { try { draw(); blankBtn(); } catch (x) { /* never break the page */ } }, 400);
})();
