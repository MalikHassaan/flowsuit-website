// Withholding tax by section (hassan, 2026-11-30: "withholding percentage should also be given and type of withholding
// should also be given and there should be a separate report of withholding: how much tax has been withheld under which
// category and of which client, and when it is paid it should reflect that, in their ledger as well").
//  * Vendor bill form: "Withholding tax section for this bill" (blank = the supplier's). Rent, CAM and electricity bills
//    from one landlord can each carry their own section.
//  * Payables › Payments: under each Tax withheld box, the section and the rate %. Ticking a bill fills them (bill's
//    section, else the supplier's, else from the bill's account: rent 155, CAM 153(1)(b), utilities none) and works out
//    the tax; changing the section, the rate or the payment amount recalculates it; typing the tax by hand keeps it.
//  * The payment voucher gets one tax line per section, each naming the supplier, section, rate and amount paid, so the
//    supplier's withholding shows against them.
//  * Reports › Withholding register (also under Tax): every posted withholding, by section and by supplier, with gross,
//    rate and tax, and whether it has been deposited with FBR (deposits = posted payments out of 220302, matched first
//    in, first out). Second view: tax deducted by customers from our receipts (120901), by customer. Excel and Print.
// Deposit with FBR from the register (hassan, 2026-12-31: "when withholding shows separately client-wise, why are we
// paying by hand; the system should pay when and as much WHT as we want to pay"): tick deductions (or a whole supplier),
// type the amount, bank, date and CPR, and the register makes the bank payment voucher Dr 220302 / Cr bank, one line
// per deduction naming the supplier. Those lines carry whtRef, so the deposit settles exactly the ticked deductions;
// deposits without whtRef are still matched oldest first. A deposit voucher still waiting to be posted holds its
// deductions so they cannot be ticked twice.
(function () {
  /* global S, Store, V, render, whtRates, whtFor, vendorByName, ppId, fmt, fdate, esc, MODS, TAB_HOME, special, n, byEnt,
     todayStr, dlCsv, sheetOpen, approverName, autoMode, nextVoucherNo, isLocked, lockTxt, jvTot, isPost, toast, legal, outAP, apPending, billDueBy, recWhtSec, RP_TABS */
  var safe = function (f, d) { try { return f(); } catch (e) { return d; } };
  var num = function (x) { return +String(x == null ? "" : x).replace(/,/g, "") || 0; };
  var R2 = function (x) { return Math.round(x * 100) / 100; };
  var rates = function () { return safe(function () { return whtRates(); }, []) || []; };
  var secOf = function (k) { return rates().find(function (s) { return s.k === k; }); };
  var secLabel = function (k) { var s = secOf(k); return s ? s.l : k ? k : "Section not set"; };
  var BYCODE = { "610201": "155", "610208": "153b", "610202": "none" };

  function accCode(id) { var a = (Store.data.accounts || []).find(function (x) { return x.id === id; }); return a ? String(a.code) : ""; }
  function billSec(b) {
    if (!b) return "";
    if (b.whtSec) return b.whtSec;
    var v = safe(function () { return vendorByName(b.vendor); }, null) || {};
    if (v.whtSec) return v.whtSec;
    var codes = [accCode(b.expAccount)].concat((b.items || []).map(function (l) { return accCode(l.account); }));
    for (var i = 0; i < codes.length; i++) if (BYCODE[codes[i]]) return BYCODE[codes[i]];
    return "";
  }
  function rateFor(b, sec) {
    var v = safe(function () { return vendorByName(b.vendor); }, null) || {};
    if (!sec) return num(v.whtPct);
    var r = safe(function () { return whtFor(Object.assign({}, v, { whtSec: sec })); }, null);
    return r === null || r === undefined ? 0 : r;
  }

  // ---- 1. bill form field ----
  function addField() {
    var F = S.payables && S.payables.fields; if (!F || F.some(function (f) { return f.k === "whtSec"; })) return;
    var at = F.findIndex(function (f) { return f.k === "vendor"; });
    F.splice(at + 1, 0, { k: "whtSec", l: "Withholding tax section for this bill", t: "select",
      o: [["", "Use the supplier's section"]].concat(rates().map(function (s) { return [s.k, s.l]; })),
      hint: "Set it when one supplier bills under different sections, e.g. rent (155) and CAM / services (153(1)(b)) from the same landlord." });
  }

  // ---- 2. payments screen: section and rate under each Tax withheld box ----
  function bill(id) { return (Store.data.payables || []).find(function (x) { return x.id === id; }); }
  function amtOf(id, s) {
    var b = bill(id); if (!b) return 0;
    if (s.amt !== undefined && s.amt !== null) return num(s.amt);
    return Math.round(safe(function () { return billDueBy(b, (V.pb && V.pb.date) || todayStr()); }, 0) || safe(function () { return outAP(b) - apPending(b); }, 0));
  }
  function fill(id, s) { if (s.fsSec === undefined) { var b = bill(id); s.fsSec = billSec(b); s.fsPct = rateFor(b || {}, s.fsSec); } }
  function recalc(id, s, amt) { if (s.fsPct !== null && s.fsPct !== undefined) s.wht = Math.round((amt === undefined ? amtOf(id, s) : amt) * num(s.fsPct) / 100); }

  // runs before the app's own change handler (capture), so the app sees the tax already worked out
  document.addEventListener("change", function (e) {
    var t = e.target, d = (t && t.dataset) || {}, P = V && V.pb;
    if (!P || safe(function () { return F; }, null)) return;
    if (d.pbon && t.checked) { var s = P.sel[d.pbon] = P.sel[d.pbon] || {}; fill(d.pbon, s); if (s.wht === undefined) recalc(d.pbon, s); return; }
    if (d.pbamt) { var s2 = P.sel[d.pbamt] = P.sel[d.pbamt] || {}; recalc(d.pbamt, s2, t.value === "" ? undefined : num(t.value)); return; }
    if (d.pbwht) { var s3 = P.sel[d.pbwht] = P.sel[d.pbwht] || {}; var a = amtOf(d.pbwht, s3); s3.fsPct = a ? R2(num(t.value) / a * 100) : null; return; }
    if (t.id === "pbAll" && t.checked) {
      [].forEach.call(document.querySelectorAll("[data-pbon]"), function (c) { var id = c.dataset.pbon, s4 = P.sel[id] = P.sel[id] || {}; fill(id, s4); if (s4.wht === undefined) recalc(id, s4); });
      return;
    }
    if (d.fswsec !== undefined || d.fswpct !== undefined) {
      var id = d.fswsec !== undefined ? d.fswsec : d.fswpct, s5 = P.sel[id] = P.sel[id] || {};
      if (d.fswsec !== undefined) { s5.fsSec = t.value; s5.fsPct = rateFor(bill(id) || {}, t.value); } else s5.fsPct = num(t.value);
      recalc(id, s5); e.stopPropagation(); render();
    }
  }, true);
  // the app's "Withholding tax % on selected" overrides the rate: keep the rate shown in step with it
  document.addEventListener("click", function (e) {
    var t = e.target; if (!t || t.id !== "pbApplyPct" || !(V && V.pb)) return;
    var pct = num((document.getElementById("pbPct") || {}).value);
    Object.keys(V.pb.sel).forEach(function (id) { var s = V.pb.sel[id]; if (s.on) s.fsPct = pct; });
  }, true);

  function decorate() {
    var P = V && V.pb, boxes = document.querySelectorAll("input[data-pbwht]");
    if (!P || !boxes.length) return;
    var th = [].find.call(document.querySelectorAll("th"), function (h) { return h.textContent === "Tax withheld"; });
    if (th) th.textContent = "Tax withheld (section, rate)";
    [].forEach.call(boxes, function (box) {
      if (box.parentNode.querySelector(".fsw")) return;
      var id = box.dataset.pbwht, s = P.sel[id] || {}, on = !!s.on;
      if (on) fill(id, s);
      var opts = '<option value="">Section…</option>' + rates().map(function (r) {
        return '<option value="' + esc(r.k) + '"' + (r.k === s.fsSec ? " selected" : "") + ">" + esc(r.l) + "</option>"; }).join("");
      var w = document.createElement("div"); w.className = "fsw";
      w.innerHTML = '<select data-fswsec="' + esc(id) + '" aria-label="Withholding section"' + (on ? "" : " disabled") + ">" + opts + "</select>"
        + '<label><input type="number" step="any" min="0" data-fswpct="' + esc(id) + '" value="' + (s.fsPct === null || s.fsPct === undefined ? "" : esc(String(s.fsPct))) + '" aria-label="Withholding rate %"' + (on ? "" : " disabled") + "> %</label>";
      box.parentNode.appendChild(w);
    });
  }

  // payment voucher: one tax line per section, naming the supplier, section and rate
  function splitWht(j) {
    var P = V && V.pb, wp = safe(function () { return ppId("whtPayable"); }, ""); if (!P || !wp) return j;
    var ids = (j.source && j.source.ids) || [], by = {}, det = [];
    ids.forEach(function (id) {
      var s = P.sel[id] || {}, b = bill(id) || {}, tax = num(s.wht); if (!tax) return;
      var sec = s.fsSec !== undefined ? s.fsSec : billSec(b), gross = amtOf(id, s);
      det.push({ bill: id, billNo: b.billNo || b.invoiceNo || "", sec: sec || "", pct: gross ? R2(tax / gross * 100) : 0, gross: gross, wht: Math.round(tax) });
      var k = sec || ""; by[k] = by[k] || { gross: 0, wht: 0 }; by[k].gross += gross; by[k].wht += Math.round(tax);
    });
    if (!det.length) return j;
    var old = (j.lines || []).filter(function (l) { return l.account === wp && num(l.credit); });
    var oldTot = old.reduce(function (a, l) { return a + num(l.credit); }, 0), newTot = det.reduce(function (a, x) { return a + x.wht; }, 0);
    if (Math.abs(oldTot - newTot) > 1) return j; // amounts differ from what the screen showed: leave the voucher as the app made it
    var lines = (j.lines || []).filter(function (l) { return old.indexOf(l) < 0; });
    Object.keys(by).forEach(function (k) {
      var g = by[k], pct = g.gross ? R2(g.wht / g.gross * 100) : 0;
      lines.push({ account: wp, debit: 0, credit: g.wht, ptype: "Vendor", party: j.payee || "", whtSec: k, whtPct: pct, whtBase: Math.round(g.gross),
        desc: "Income tax withheld u/s " + (secOf(k) ? secOf(k).l.split(" ")[0] : "(section not set)") + " @ " + pct + "% on " + fmt(g.gross) });
    });
    return Object.assign({}, j, { lines: lines, whtDetail: det });
  }

  // ---- 3. Withholding register ----
  function wpId() { return safe(function () { return ppId("whtPayable"); }, ""); }
  function cwId() { return safe(function () { return ppId("custWht"); }, ""); }
  function recSec(j) {
    var src = j.source || {};
    if (src.c === "recmon") {
      var m = (Store.data.recmon || []).find(function (x) { return x.id === src.id; }), t = m && (Store.data.recexp || []).find(function (x) { return x.id === m.tplId; });
      if (t) return safe(function () { return recWhtSec(t); }, "");
    }
    if (src.c === "payables") { var b = bill(src.id); if (b) return billSec(b); }
    var v = safe(function () { return vendorByName(j.payee); }, null);
    return (v && v.whtSec) || "";
  }
  function grossOf(j, wp) {
    return (j.lines || []).filter(function (l) { return l.account !== wp; }).reduce(function (a, l) { return a + num(l.debit); }, 0);
  }
  // withheld from suppliers: one row per tax line (credit to 220302), with deposits matched first in, first out
  function withheld(ent) {
    var wp = wpId(), rows = [], deps = [];
    if (!wp) return { rows: rows, deps: deps };
    (Store.data.journals || []).filter(function (j) { return j.status === "Posted" && (ent === "All" || j.entity === ent); }).forEach(function (j) {
      var ls = (j.lines || []).filter(function (l) { return l.account === wp; });
      if (!ls.length) return;
      var cr = ls.filter(function (l) { return num(l.credit) > num(l.debit); }), dr = ls.filter(function (l) { return num(l.debit) > num(l.credit); });
      var gAll = grossOf(j, wp), tAll = cr.reduce(function (a, l) { return a + num(l.credit) - num(l.debit); }, 0);
      cr.forEach(function (l, li) {
        var tax = num(l.credit) - num(l.debit), sec = l.whtSec !== undefined ? l.whtSec : recSec(j);
        var gross = num(l.whtBase) || (tAll ? gAll * tax / tAll : 0);
        rows.push({ j: j, ent: j.entity, date: j.date, ref: j.ref || "", party: l.party || j.payee || "", sec: sec || "", gross: Math.round(gross), tax: tax,
          pct: l.whtPct !== undefined ? l.whtPct : gross ? R2(tax / gross * 100) : 0, left: tax, dep: [], key: j.id + ":" + li, pend: 0 });
      });
      // a voucher that only debits 220302 (and credits the bank) is a deposit with FBR; a reversal is not
      if (dr.length && !cr.length) deps.push({ j: j, ent: j.entity, date: j.date, ref: j.ref || "", cpr: j.chequeNo || "", amt: dr.reduce(function (a, l) { return a + num(l.debit) - num(l.credit); }, 0),
        ex: dr.filter(function (l) { return l.whtRef; }).map(function (l) { return { k: l.whtRef, a: num(l.debit) - num(l.credit) }; }) });
    });
    rows.sort(function (a, b) { return String(a.date).localeCompare(String(b.date)); });
    deps.sort(function (a, b) { return String(a.date).localeCompare(String(b.date)); });
    var byEntR = {};
    rows.forEach(function (r) { (byEntR[r.ent] = byEntR[r.ent] || []).push(r); });
    var byKey = {}; rows.forEach(function (r) { byKey[r.key] = r; });
    // deposits made from this register settle the deductions they name first
    deps.forEach(function (d) {
      d.left = d.amt;
      d.ex.forEach(function (x) { var r = byKey[x.k]; if (!r) return; var take = Math.min(r.left, x.a, d.left); if (take <= 0) return; r.left -= take; d.left -= take; r.dep.push(d); });
    });
    // deposit vouchers made here but not posted yet hold their deductions
    (Store.data.journals || []).forEach(function (j) {
      if (!j.source || j.source.c !== "whtdep" || j.status === "Posted" || /cancel|revers|reject/i.test(j.status || "")) return;
      (j.lines || []).forEach(function (l) { var r = byKey[l.whtRef]; if (r) { r.pend += num(l.debit); r.pendRef = j.ref || ""; } });
    });
    deps.forEach(function (d) {
      var left = d.left, q = byEntR[d.ent] || [];
      for (var i = 0; i < q.length && left > 0.5; i++) {
        var r = q[i]; if (r.left <= 0.5 || r.date > d.date) continue;
        var take = Math.min(r.left, left); r.left -= take; left -= take; r.dep.push(d);
      }
      d.unmatched = left;
    });
    return { rows: rows, deps: deps };
  }
  function byCustomer(ent) {
    var cw = cwId(), rows = []; if (!cw) return rows;
    (Store.data.journals || []).filter(function (j) { return j.status === "Posted" && (ent === "All" || j.entity === ent); }).forEach(function (j) {
      var ls = (j.lines || []).filter(function (l) { return l.account === cw && num(l.debit) > num(l.credit); }); if (!ls.length) return;
      var cust = ((j.lines || []).find(function (l) { return l.ptype === "Customer" && l.party; }) || {}).party || j.payee || "";
      var tax = ls.reduce(function (a, l) { return a + num(l.debit) - num(l.credit); }, 0), gross = grossOf(j, "") ;
      var recd = (j.lines || []).filter(function (l) { return l.account !== cw; }).reduce(function (a, l) { return a + num(l.debit); }, 0);
      rows.push({ j: j, date: j.date, ref: j.ref || "", party: cust, gross: Math.round(recd + tax), tax: tax, pct: recd + tax ? R2(tax / (recd + tax) * 100) : 0 });
    });
    return rows.sort(function (a, b) { return String(a.date).localeCompare(String(b.date)); });
  }

  function rateNow(r) {
    if (!r.sec || r.sec === "none" || String(r.date) < "2026-07-01") return null;
    var v = safe(function () { return vendorByName(r.party); }, null); if (!v) return null;
    var x = safe(function () { return whtFor(Object.assign({}, v, { whtSec: r.sec })); }, null);
    return x === null || x === undefined ? null : x;
  }
  var ST = { side: "sup", from: "", to: "", sec: "", q: "", sel: {}, amt: "", bank: "", date: "", cpr: "" };
  // tax still to deposit on a deduction, less any deposit voucher already waiting to be posted
  function openAmt(r) { return Math.max(0, r.left - r.pend); }
  function banksFor(ent) {
    return (Store.data.accounts || []).filter(function (a) { return safe(function () { return isPost(a); }, a.posting !== "Header") && /^1210/.test(a.code) && (!a.entity || !ent || a.entity === ent); })
      .sort(function (a, b) { return String(a.code).localeCompare(String(b.code)); });
  }
  function picked(D) { return D.rows.filter(function (r) { return ST.sel[r.key] && openAmt(r) > 0.5; }); }
  function depPanel(D) {
    if (ST.print) return "";
    var P = picked(D), tot = P.reduce(function (a, r) { return a + openAmt(r); }, 0);
    var ents = P.map(function (r) { return r.ent; }).filter(function (e, i, a) { return a.indexOf(e) === i; });
    var h = '<div class="panel" id="fswDep" style="padding:12px 14px;margin:12px 0;border-left:4px solid var(--accent,#0d9488)"><h3 style="margin:0 0 6px">Deposit with FBR</h3>';
    if (!P.length) return h + '<p class="muted" style="margin:0">Tick deductions below, or press Tick to deposit on a supplier, then make the deposit voucher here.</p></div>';
    var banks = banksFor(ents.length === 1 ? ents[0] : "");
    if (!ST.date) ST.date = todayStr();
    h += "<p style=\"margin:0 0 8px\">" + P.length + " deduction" + (P.length === 1 ? "" : "s") + " ticked, " + esc(Object.keys(P.reduce(function (a, r) { a[r.party] = 1; return a; }, {})).length + "") + " supplier(s), still to deposit <b>" + fmt(tot) + "</b>"
      + (ents.length > 1 ? ' <span class="pill bad">Ticked from ' + ents.length + " companies: one voucher is made for each</span>" : "") + "</p>";
    h += '<div class="ctls"><label for="fswAmt">Amount to deposit <input id="fswAmt" class="num" inputmode="decimal" style="width:120px" value="' + esc(ST.amt || String(Math.round(tot))) + '"></label>'
      + '<label for="fswBank">Paid from <select id="fswBank">' + banks.map(function (a) { return '<option value="' + esc(a.id) + '"' + (a.id === ST.bank ? " selected" : "") + ">" + esc(a.code + " " + a.name) + "</option>"; }).join("") + "</select></label>"
      + '<label for="fswDate">Date <input type="date" id="fswDate" value="' + esc(ST.date) + '"></label>'
      + '<label for="fswCpr">CPR / PSID no. <input id="fswCpr" style="width:150px" value="' + esc(ST.cpr) + '" placeholder="From the FBR challan"></label>'
      + '<button class="btn pri" id="fswGo">Make deposit voucher</button><button class="btn" id="fswClr">Clear ticks</button></div>'
      + '<p class="note" style="margin:6px 0 0">A smaller amount settles the oldest ticked deductions first. The voucher (Dr 220302 / Cr bank) follows your posting rules, like other payments.</p></div>';
    return h;
  }
  async function makeDeposit() {
    var D = data(), P = picked(D).sort(function (a, b) { return String(a.date).localeCompare(String(b.date)); });
    var amt = Math.round(num((document.getElementById("fswAmt") || {}).value)), bank = (document.getElementById("fswBank") || {}).value || "";
    var date = (document.getElementById("fswDate") || {}).value || todayStr(), cpr = ((document.getElementById("fswCpr") || {}).value || "").trim();
    var tot = P.reduce(function (a, r) { return a + openAmt(r); }, 0);
    if (!P.length) throw new Error("Tick at least one deduction.");
    if (!(amt > 0)) throw new Error("Type the amount to deposit.");
    if (amt > Math.round(tot) + 1) throw new Error("The amount is more than the tax still to deposit on the ticked deductions (" + fmt(tot) + ").");
    if (!bank) throw new Error("Pick the bank it is paid from.");
    var wp = wpId(); if (!wp) throw new Error("The account for income tax withheld from vendors (220302) is not set in Setup › Posting profiles.");
    var byEnt0 = {}, left = amt;
    P.forEach(function (r) { if (left <= 0) return; var take = Math.min(Math.round(openAmt(r)), left); if (take <= 0) return; left -= take; (byEnt0[r.ent] = byEnt0[r.ent] || []).push({ r: r, a: take }); });
    var name = safe(function () { return approverName(); }, "") || "Accounts", made = [];
    var ents = Object.keys(byEnt0);
    for (var i = 0; i < ents.length; i++) {
      var L = byEnt0[ents[i]], sum = L.reduce(function (a, x) { return a + x.a; }, 0), now = new Date().toISOString(), st = safe(function () { return autoMode(); }, "Pending approval") || "Pending approval";
      var bk = bank;
      if (ents.length > 1) { var bs = banksFor(ents[i]); if (!bs.some(function (a) { return a.id === bank; })) bk = bs.length ? bs[0].id : bank; }
      var j = { vtype: "Bank payment voucher", entity: ents[i], date: date, dept: "Finance & Accounts", opening: "No", status: st, payee: "FBR – income tax withheld", chequeNo: cpr, bankAcc: bk,
        narration: "Income tax withheld from suppliers deposited with FBR" + (cpr ? ", CPR " + cpr : "") + " (" + L.length + " deduction" + (L.length === 1 ? "" : "s") + ")",
        source: { c: "whtdep", id: L[0].r.key, ev: "deposit", key: "dep" + Date.now() + i }, maker: { name: name, at: now }, approvals: [],
        lines: L.map(function (x) { return { account: wp, debit: x.a, credit: 0, ptype: "Vendor", party: x.r.party, whtRef: x.r.key, whtSec: x.r.sec, desc: "WHT " + secLabel(x.r.sec).split(" ")[0] + " withheld on " + (x.r.ref || "") + " (" + fdate(x.r.date) + ") deposited" }; })
          .concat([{ account: bk, debit: 0, credit: sum, desc: "Paid to FBR" + (cpr ? ", CPR " + cpr : "") }]) };
      if (st === "Posted") j.postedBy = { name: name, at: now, auto: true };
      if (safe(function () { return isLocked(j); }, false)) throw new Error(ents[i] + " " + safe(function () { return lockTxt(ents[i]); }, "is closed for that date") + ". Use a later date.");
      if (safe(function () { return !jvTot(j).ok; }, false)) throw new Error("The voucher would not balance.");
      j.ref = nextVoucherNo(j); j.id = await Store.save("journals", j); made.push(j.ref + " (" + j.status + ")");
    }
    ST.sel = {}; ST.amt = ""; ST.cpr = "";
    return made;
  }
  function inRange(d) { return (!ST.from || d >= ST.from) && (!ST.to || d <= ST.to); }
  function status(r) {
    if (r.left > 0.5 && r.pend >= r.left - 0.5) return ["Deposit voucher " + r.pendRef + " waiting to be posted", "warn"];
    if (r.left <= 0.5) return ["Deposited " + r.dep.map(function (d) { return fdate(d.date) + (d.cpr ? " (CPR " + d.cpr + ")" : ""); }).join(", "), "good"];
    if (r.left < r.tax - 0.5) return ["Part deposited, " + fmt(r.left) + " left", "warn"];
    return ["Not deposited yet", "bad"];
  }
  function data() {
    var ent = V.ent || "All", q = ST.q.trim().toLowerCase();
    if (ST.side === "cus") {
      var cr = byCustomer(ent).filter(function (r) { return inRange(r.date) && (!q || (r.party + " " + r.ref).toLowerCase().indexOf(q) >= 0); });
      return { cus: true, rows: cr };
    }
    var W = withheld(ent);
    var rows = W.rows.filter(function (r) { return inRange(r.date) && (!ST.sec || r.sec === ST.sec) && (!q || (r.party + " " + r.ref).toLowerCase().indexOf(q) >= 0); });
    return { rows: rows, deps: W.deps.filter(function (d) { return inRange(d.date); }) };
  }
  function table(head, body, foot) {
    return '<div class="panel tw"><table><thead><tr>' + head.map(function (h) { return "<th" + (h[1] ? ' class="num"' : "") + ">" + esc(h[0]) + "</th>"; }).join("") + "</tr></thead><tbody>"
      + (body.join("") || '<tr><td colspan="' + head.length + '" class="empty">Nothing in this period.</td></tr>') + "</tbody>" + (foot ? "<tfoot><tr>" + foot + "</tr></tfoot>" : "") + "</table></div>";
  }
  function view() {
    var D = data(), out = "";
    var ctl = '<div class="ctls"><label for="fswSide">Show <select id="fswSide"><option value="sup"' + (ST.side === "sup" ? " selected" : "") + '>Tax we withheld from suppliers (220302)</option><option value="cus"' + (ST.side === "cus" ? " selected" : "") + '>Tax deducted by customers from us (120901)</option></select></label>'
      + '<label for="fswFrom">From <input type="date" id="fswFrom" value="' + esc(ST.from) + '"></label><label for="fswTo">To <input type="date" id="fswTo" value="' + esc(ST.to) + '"></label>'
      + (D.cus ? "" : '<label for="fswSec">Section <select id="fswSec"><option value="">All sections</option>' + rates().map(function (r) { return '<option value="' + esc(r.k) + '"' + (r.k === ST.sec ? " selected" : "") + ">" + esc(r.l) + "</option>"; }).join("") + "</select></label>")
      + '<label for="fswQ">Find <input type="search" id="fswQ" value="' + esc(ST.q) + '" placeholder="Supplier, customer or voucher"></label>'
      + '<span style="flex:1"></span><button class="btn" id="fswCsv">Excel (CSV)</button><button class="btn pri" id="fswPrint">Print / PDF</button></div>';
    if (D.cus) {
      var bp = {}; D.rows.forEach(function (r) { var p = bp[r.party] = bp[r.party] || { n: 0, g: 0, t: 0 }; p.n++; p.g += r.gross; p.t += r.tax; });
      var tt = D.rows.reduce(function (a, r) { return a + r.tax; }, 0);
      out += "<h3>By customer</h3>" + table([["Customer"], ["Receipts", 1], ["Invoice value settled", 1], ["Tax deducted", 1]],
        Object.keys(bp).sort().map(function (p) { return "<tr><td>" + esc(p || "(no name)") + '</td><td class="num">' + bp[p].n + '</td><td class="num">' + fmt(bp[p].g) + '</td><td class="num">' + fmt(bp[p].t) + "</td></tr>"; }),
        '<td><b>Total</b></td><td></td><td></td><td class="num"><b>' + fmt(tt) + "</b></td>");
      out += "<h3>Receipts</h3>" + table([["Date"], ["Voucher"], ["Customer"], ["Invoice value settled", 1], ["Rate %", 1], ["Tax deducted", 1]],
        D.rows.map(function (r) { return "<tr><td>" + fdate(r.date) + '</td><td><span class="fs-vlink">' + esc(r.ref) + "</span></td><td>" + esc(r.party) + '</td><td class="num">' + fmt(r.gross) + '</td><td class="num">' + r.pct + '</td><td class="num">' + fmt(r.tax) + "</td></tr>"; }));
      out += '<p class="note">Tax deducted by customers is an advance tax asset (120901), claimed against the company\'s income tax. Ask each customer for the CPR / certificate and keep it with the receipt.</p>';
      return ctl + out;
    }
    var bs = {}, bps = {};
    D.rows.forEach(function (r) {
      var s = bs[r.sec] = bs[r.sec] || { g: 0, t: 0, left: 0, n: 0 }; s.g += r.gross; s.t += r.tax; s.left += r.left; s.n++;
      var k = r.party + "|" + r.sec, p = bps[k] = bps[k] || { party: r.party, sec: r.sec, g: 0, t: 0, left: 0 }; p.g += r.gross; p.t += r.tax; p.left += r.left;
    });
    var T = D.rows.reduce(function (a, r) { a.g += r.gross; a.t += r.tax; a.l += r.left; return a; }, { g: 0, t: 0, l: 0 });
    out += '<div class="kpis" style="margin-bottom:10px"><div class="kpi"><span>Tax withheld</span><b>' + fmt(T.t) + '</b></div><div class="kpi"><span>Deposited with FBR</span><b>' + fmt(T.t - T.l) + '</b></div><div class="kpi"><span>Not deposited yet</span><b>' + fmt(T.l) + "</b></div></div>";
    out += "<h3>By section</h3>" + table([["Section"], ["Payments", 1], ["Gross paid", 1], ["Tax withheld", 1], ["Deposited", 1], ["Not deposited", 1]],
      Object.keys(bs).sort().map(function (k) { var s = bs[k]; return "<tr><td>" + esc(secLabel(k)) + '</td><td class="num">' + s.n + '</td><td class="num">' + fmt(s.g) + '</td><td class="num">' + fmt(s.t) + '</td><td class="num">' + fmt(s.t - s.left) + '</td><td class="num">' + fmt(s.left) + "</td></tr>"; }),
      '<td><b>Total</b></td><td></td><td class="num"><b>' + fmt(T.g) + '</b></td><td class="num"><b>' + fmt(T.t) + '</b></td><td class="num"><b>' + fmt(T.t - T.l) + '</b></td><td class="num"><b>' + fmt(T.l) + "</b></td>");
    out += "<h3>By supplier</h3>" + table([["Supplier"], ["Section"], ["Gross paid", 1], ["Tax withheld", 1], ["Not deposited", 1], [""]],
      Object.keys(bps).sort().map(function (k) { var p = bps[k]; return "<tr><td>" + esc(p.party || "(no name)") + "</td><td>" + esc(secLabel(p.sec)) + '</td><td class="num">' + fmt(p.g) + '</td><td class="num">' + fmt(p.t) + '</td><td class="num">' + fmt(p.left) + "</td><td>"
        + (!ST.print && D.rows.some(function (r) { return r.party + "|" + r.sec === k && openAmt(r) > 0.5; }) ? '<button class="btn sm" data-fswp="' + esc(k) + '">Tick to deposit</button>' : "") + "</td></tr>"; }));
    out += depPanel(D);
    // FY 2026-27 rates (hassan, 2026-12-23: "fix where it was deducted wrong"): a deduction from 1 Jul 2026 at a rate
    // other than today's table for that supplier and section is flagged; it is put right with Reverse and correct.
    var off = 0;
    D.rows.forEach(function (r) { r.now = rateNow(r); if (r.now !== null && Math.abs(r.now - num(r.pct)) > 0.05) off++; });
    if (off) out += '<p class="callout" style="border-left:4px solid #c8202f;padding:8px 12px">' + off + " deduction" + (off === 1 ? " was" : "s were") + " made at a rate other than the FY 2026-27 rate now in Setup › Tax rates (marked below). Open the voucher and use Reverse and correct to put the tax right.</p>";
    out += "<h3>Every deduction</h3>" + table([[""], ["Date"], ["Voucher"], ["Supplier"], ["Section"], ["Gross paid", 1], ["Rate %", 1], ["Rate now", 1], ["Tax withheld", 1], ["Deposited with FBR"]],
      D.rows.map(function (r) { var st = status(r), bad = r.now !== null && Math.abs(r.now - num(r.pct)) > 0.05; return "<tr" + (bad ? ' style="background:#fff1f1"' : "") + "><td>" + (!ST.print && openAmt(r) > 0.5 ? '<input type="checkbox" class="fswk" data-k="' + esc(r.key) + '"' + (ST.sel[r.key] ? " checked" : "") + ' aria-label="Tick to deposit">' : "") + "</td><td>" + fdate(r.date) + '</td><td><span class="fs-vlink">' + esc(r.ref) + "</span></td><td>" + esc(r.party) + "</td><td>" + esc(secLabel(r.sec)) + '</td><td class="num">' + fmt(r.gross) + '</td><td class="num">' + r.pct + '</td><td class="num">' + (r.now === null ? "" : bad ? '<b style="color:#c8202f">' + r.now + "</b>" : r.now) + '</td><td class="num">' + fmt(r.tax) + '</td><td><span class="pill ' + st[1] + '">' + esc(st[0]) + "</span></td></tr>"; }));
    out += "<h3>Deposits with FBR</h3>" + table([["Date"], ["Voucher"], ["CPR / challan"], ["Amount", 1]],
      D.deps.map(function (d) { return "<tr><td>" + fdate(d.date) + '</td><td><span class="fs-vlink">' + esc(d.ref) + "</span></td><td>" + esc(d.cpr) + '</td><td class="num">' + fmt(d.amt) + "</td></tr>"; }));
    out += '<p class="note">Built from posted vouchers. A deposit is a posted payment out of 220302 (e.g. from the Tax calendar); it is matched to the oldest deductions first. Section comes from the payment (Payables › Payments), else the bill, else the supplier, else the monthly expense type.</p>';
    return ctl + out;
  }
  function csvRows() {
    var D = data();
    if (D.cus) return [["Date", "Voucher", "Customer", "Invoice value settled", "Rate %", "Tax deducted"]].concat(D.rows.map(function (r) { return [r.date, r.ref, r.party, r.gross, r.pct, Math.round(r.tax)]; }));
    return [["Date", "Voucher", "Supplier", "NTN", "Section", "Gross paid", "Rate %", "Tax withheld", "Deposited", "Deposit voucher / CPR"]].concat(D.rows.map(function (r) {
      var v = safe(function () { return vendorByName(r.party); }, null) || {};
      return [r.date, r.ref, r.party, v.ntn || "", secLabel(r.sec), r.gross, r.pct, Math.round(r.tax), Math.round(r.tax - r.left), r.dep.map(function (d) { return d.ref + (d.cpr ? " CPR " + d.cpr : ""); }).join("; ")]; }));
  }
  document.addEventListener("change", function (e) {
    var t = e.target; if (!t) return;
    if (t.classList && t.classList.contains("fswk")) { if (t.checked) ST.sel[t.dataset.k] = 1; else delete ST.sel[t.dataset.k]; ST.amt = ""; render(); return; }
    if (/^fsw(Amt|Bank|Date|Cpr)$/.test(t.id || "")) { ST[{ fswAmt: "amt", fswBank: "bank", fswDate: "date", fswCpr: "cpr" }[t.id]] = t.value; return; }
    if (!/^fsw(Side|From|To|Sec)$/.test(t.id || "")) return;
    ({ fswSide: function () { ST.side = t.value; }, fswFrom: function () { ST.from = t.value; }, fswTo: function () { ST.to = t.value; }, fswSec: function () { ST.sec = t.value; } })[t.id]();
    render();
  });
  document.addEventListener("input", function (e) {
    var t = e.target; if (!t || t.id !== "fswQ") return; ST.q = t.value; clearTimeout(ST.t);
    ST.t = setTimeout(function () { render(); var q = document.getElementById("fswQ"); if (q) { q.focus(); q.setSelectionRange(q.value.length, q.value.length); } }, 350);
  });
  document.addEventListener("click", function (e) {
    var b = e.target && e.target.closest && e.target.closest("[data-fswp], #fswGo, #fswClr"); if (b) {
      e.preventDefault();
      if (b.id === "fswClr") { ST.sel = {}; ST.amt = ""; render(); return; }
      if (b.id === "fswGo") {
        if (b.dataset.busy) return; b.dataset.busy = "1"; b.textContent = "Making the voucher…";
        makeDeposit().then(function (made) { safe(function () { toast("Deposit voucher made: " + made.join(", ")); }, null); render(); })
          .catch(function (er) { b.dataset.busy = ""; b.textContent = "Make deposit voucher"; alert(er.message || String(er)); });
        return;
      }
      data().rows.forEach(function (r) { if (r.party + "|" + r.sec === b.dataset.fswp && openAmt(r) > 0.5) ST.sel[r.key] = 1; });
      ST.amt = ""; render(); var dp = document.getElementById("fswDep"); if (dp) dp.scrollIntoView({ block: "center" });
      return;
    }
    var t = e.target && e.target.closest && e.target.closest("#fswCsv, #fswPrint"); if (!t) return; e.preventDefault();
    var stamp = (V.ent || "All") + "-" + (ST.to || todayStr());
    if (t.id === "fswCsv") { dlCsv("Withholding_register_" + stamp + ".csv", csvRows()); return; }
    var co = V.ent === "All" ? "HSEC group – all companies" : safe(function () { return legal(V.ent); }, V.ent);
    ST.print = true; var html; try { html = view().replace(/<div class="ctls">[\s\S]*?<\/div>/, ""); } finally { ST.print = false; }
    sheetOpen('<div class="co">' + esc(co) + "</div><h2>WITHHOLDING TAX REGISTER</h2><p style=\"text-align:center\">" + (ST.from ? fdate(ST.from) : "From the start") + " to " + fdate(ST.to || todayStr()) + "</p>" + html);
  });

  function init() {
    if (typeof S === "undefined" || typeof Store === "undefined" || typeof MODS === "undefined" || typeof special !== "function" || !(MODS.rpt || MODS.r_tax)) return false;
    safe(addField, null);
    [MODS.rpt, MODS.r_tax].forEach(function (m) { if (m && Array.isArray(m.tabs) && !m.tabs.some(function (t) { return t[0] === "whtreg"; })) m.tabs.push(["whtreg", "Withholding register"]); });
    if (typeof TAB_HOME !== "undefined") TAB_HOME.whtreg = MODS.rpt ? "rpt" : "r_tax";
    var old = special;
    special = function (tab) { return tab === "whtreg" ? safe(view, '<div class="panel empty"><b>Could not build the register</b>Reload the page.</div>') : old.apply(this, arguments); };
    var save = Store.save;
    Store.save = async function (c, rec) {
      if (c === "journals" && rec && !rec.id && rec.source && rec.source.c === "payables" && rec.source.ev === "payment") rec = safe(function () { return splitWht(rec); }, rec);
      return save.call(this, c, rec);
    };
    new MutationObserver(function () { safe(decorate, null); }).observe(document.body, { childList: true, subtree: true });
    var st = document.createElement("style");
    st.textContent = ".fsw{display:flex;gap:4px;justify-content:flex-end;margin-top:4px}.fsw select{max-width:150px;font-size:12px;padding:2px 4px}.fsw input{width:56px;font-size:12px;padding:2px 4px;text-align:right}.fsw label{font-size:12px;white-space:nowrap}";
    document.head.appendChild(st);
    return true;
  }
  var inited = false, init0 = init;
  init = function () { if (inited) return true; inited = !!init0(); return inited; };
  if (!safe(init, false)) { var k = 0, t = setInterval(function () { if (safe(init, false) || ++k > 1200) clearInterval(t); }, 250); }
})();
