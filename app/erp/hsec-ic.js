// One company pays (or receives) on behalf of another group company (hassan, 2026-10-27).
// On the payer's voucher, "On behalf of" names the other company and "Charge in their books to" the account it
// belongs to there. The payer's voucher carries a line on the intercompany account (Due from / Due to that company);
// saving it creates the matching voucher in the other company: Dr that account, Cr Due to the payer (or the reverse
// for a receipt). The matching voucher follows the payer's: it posts when the payer posts, is updated while neither
// is posted, and is reversed when the payer is reversed. General ledger > Intercompany then nets to zero.
(function () {
  /* global S, F, V, Store, esc, coLabel, fdate, fmt, jvSheet, ENTS, coLabel, coName, isPost, readLines, redrawLines, nextVoucherNo, isLocked, lockTxt, toast, approverName, n, DOCNAME */
  var busy = {};

  function accs() { return Store.data.accounts.filter(function (a) { return a.ic === "Yes" && isPost(a); }); }
  // The intercompany account in company `own`'s books for its balance with company `other`: prefix 1207 (due from) or 2204 (due to).
  // loan: the payer's line is a loan account ("Loan to JSPL"), so a "Loan from …" account is preferred over the running "Due" one.
  function icAcc(prefix, other, own, loan) {
    // group loans have their own heads ("Loans to / from group companies"), searched together with 1207 / 2204
    var lh = Store.data.accounts.find(function (a) { return a.posting === "Header" && (prefix === "1207" ? /^Loans to group companies$/i : /^Loans from group companies$/i).test(String(a.name || "").trim()); });
    var pre = [prefix].concat(lh ? [String(lh.code)] : []);
    var list = accs().filter(function (a) { return pre.some(function (p) { return String(a.code).indexOf(p) === 0; }) && (!a.entity || a.entity === own); });
    list.sort(function (x, y) { return (/loan/i.test(y.name) === !!loan) - (/loan/i.test(x.name) === !!loan); });
    var i = ENTS().indexOf(other), word = function (s) { return new RegExp("(^|[^A-Za-z0-9])" + String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "([^A-Za-z0-9]|$)", "i"); };
    return list.find(function (a) { return word(other).test(a.name); })
      || list.find(function (a) { return coName(other) !== other && a.name.toLowerCase().indexOf(coName(other).toLowerCase()) >= 0; })
      || (i >= 0 && list.find(function (a) { return word("ENT" + (i + 1)).test(a.name) || String(a.code) === prefix + String(i + 1).padStart(2, "0"); }))
      || null;
  }
  function isLoan(lines) { var ic = {}; accs().forEach(function (a) { ic[a.id] = a; }); return (lines || []).some(function (l) { return ic[l.account] && /loan/i.test(ic[l.account].name); }); }
  // Net debit on the payer's intercompany lines: positive = paid for them, negative = received for them.
  function icNet(lines) {
    var ic = {}; accs().forEach(function (a) { ic[a.id] = 1; });
    return (lines || []).reduce(function (s, l) { return ic[l.account] ? s + n(l.debit) - n(l.credit) : s; }, 0);
  }
  function mirrorOf(id) { return Store.data.journals.find(function (j) { return j.icOf === id && !j.reversalOf; }); }
  // The other company's voucher for this one: the matching voucher for a payer, the payer for a matching voucher.
  function other(j) { return !j || !j.id ? null : j.icOf ? Store.data.journals.find(function (x) { return x.id === j.icOf; }) : mirrorOf(j.id); }
  // Both entries side by side: shown on the voucher form and printed on the voucher.
  function sideHtml(j) {
    var o = other(j);
    if (!o) return "";
    var A = {}; Store.data.accounts.forEach(function (a) { A[a.id] = a; });
    var row = function (l) { var a = A[l.account] || {}; return "<tr><td>" + esc((a.code || "") + " " + (a.name || "(account missing)")) + "</td><td class=\"num\">" + (n(l.debit) ? fmt(l.debit) : "") + "</td><td class=\"num\">" + (n(l.credit) ? fmt(l.credit) : "") + "</td></tr>"; };
    var tot = (o.lines || []).reduce(function (s, l) { return s + n(l.debit); }, 0);
    return "<div class=\"fs-icside\"><h4 style=\"margin:14px 0 6px\">Other company's entry: " + esc(coName(o.entity)) + " · " + esc(o.ref || "(not numbered yet)") + " · " + esc(o.status || "Draft") + "</h4>"
      + "<p class=\"muted\" style=\"margin:0 0 6px\">" + esc(j.icOf ? "This voucher records the other company's payment or receipt for us." : "Made automatically in " + coName(o.entity) + "'s books from this voucher.") + "</p>"
      + "<table class=\"vl\" style=\"width:100%\"><thead><tr><th>Account</th><th class=\"num\">Debit</th><th class=\"num\">Credit</th></tr></thead><tbody>"
      + (o.lines || []).map(row).join("") + "<tr class=\"tot\"><td class=\"num\">Total</td><td class=\"num\">" + fmt(tot) + "</td><td class=\"num\">" + fmt(tot) + "</td></tr></tbody></table></div>";
  }

  function accName(id) { var a = Store.data.accounts.find(function (x) { return x.id === id; }); return a ? a.name : ""; }

  // The voucher's description written from what was entered: who was paid or received from, on whose behalf,
  // for what, against which project and cheque. It fills itself in until someone types their own description.
  function suggest() {
    var v = function (k) { var el = document.getElementById("f_" + k); return el ? String(el.value || "").trim() : ""; };
    var t = v("vtype"), pay = /payment/i.test(t), rec = /receipt/i.test(t), icFor = v("icFor");
    if (!pay && !rec && !icFor) return "";
    readLines();
    var bank = function (id) { var a = Store.data.accounts.find(function (x) { return x.id === id; }) || {}; return /^1210/.test(String(a.code)) || /bank|cash/i.test(a.name || ""); };
    var line = F.lines.find(function (l) { return l.account && !bank(l.account) && n(rec ? l.credit : l.debit) > 0; }) || F.lines.find(function (l) { return l.account && !bank(l.account); });
    var what = icFor && v("icCharge") ? accName(v("icCharge")) : line ? accName(line.account) : "";
    var amt = F.lines.reduce(function (s, l) { return s + (bank(l.account) ? n(rec ? l.debit : l.credit) : 0); }, 0);
    var proj = v("costCentre") && typeof refName === "function" ? refName("projects", v("costCentre")) : ""; // eslint-disable-line no-undef
    var chA = icFor && v("icCharge") ? Store.data.accounts.find(function (x) { return x.id === v("icCharge"); }) : null, xfer = chA && bank(chA.id);
    var out = (xfer ? (rec ? "Funds received from " + coLabel(icFor) + " (" + chA.name + ")" : "Funds transferred to " + coLabel(icFor) + " (" + chA.name + ")")
      : (rec ? "Received" : "Paid") + (v("payee") ? (rec ? " from " : " to ") + v("payee") : "")
      + (icFor ? " on behalf of " + coLabel(icFor) : "") + (what ? " for " + what : "")) + (proj ? ", " + proj : "")
      + (amt ? ", Rs " + fmt(amt) : "") + (v("chequeNo") ? ", cheque / TT " + v("chequeNo") + (v("chequeDate") ? " dated " + fdate(v("chequeDate")) : "") : "");
    return out === "Paid" || out === "Received" ? "" : out;
  }
  function narrate() {
    var el = document.getElementById("f_narration");
    if (!el || !F || F.c !== "journals" || F.rec.source || F.rec.icOf || F.rec.reversalOf || F.rec.status === "Posted") return;
    var cur = String(el.value || "").trim();
    if (cur && cur !== el.dataset.fsAuto) return;
    var s = suggest();
    if (!s || s === cur) return;
    el.value = s; el.dataset.fsAuto = s;
  }

  function addFields() {
    var f = S.journals.fields;
    if (f.some(function (x) { return x.k === "icFor"; })) return;
    var on = { k: "icFor", l: "On behalf of (group company)", t: "select", hint: "Paying or receiving for another group company? Pick it, and the matching voucher is made in its books when you save." };
    Object.defineProperty(on, "o", { enumerable: true, get: function () {
      var own = F && F.rec ? F.rec.entity : "";
      return [["", "No, our own"]].concat(ENTS().filter(function (e) { return e !== own; }).map(function (e) { return [e, coLabel(e)]; }));
    } });
    var at = f.findIndex(function (x) { return x.k === "payee"; });
    f.splice(at < 0 ? f.length : at + 1, 0, on,
      { k: "icCharge", l: "Charge in their books to", t: "acc", hint: "The expense, supplier or other account in the other company that this payment is for." });
    DOCNAME.journals = "a group company's voucher";
  }

  // On the form: the charge account shows only with a company picked; picking one puts its intercompany account on a line.
  function trim() {
    var sel = document.getElementById("f_icFor");
    if (!sel || !F || F.c !== "journals") return;
    var mine = F.rec.source || F.rec.icOf || F.rec.reversalOf;
    var box = sel.closest(".f"), chg = document.getElementById("f_icCharge"), cbox = chg && chg.closest(".f");
    if (box && box.hidden !== !!mine) box.hidden = !!mine;
    if (cbox) { var on = !mine && !!sel.value; if (cbox.hidden === on) cbox.hidden = !on; }
    // "Charge in their books to" lists only the other company's accounts (hassan, 2026-12-21, picked HSEC's own bank
    // AKBL-535 for a JPL charge): accounts of any other company (their own entity, or a bank registered to it) are
    // greyed out of the search list, shared accounts stay
    if (chg && chg.dataset.fsCo !== sel.value) {
      chg.dataset.fsCo = sel.value;
      var regCo = {}; (Store.data.banks || []).forEach(function (bk) { if (bk.glAcc && bk.entity) regCo[bk.glAcc] = bk.entity; });
      var byId = {}; Store.data.accounts.forEach(function (a) { byId[a.id] = a; });
      [].forEach.call(chg.options, function (o) {
        var a = o.value && byId[o.value], co = a ? (a.entity || regCo[a.id] || "") : "";
        var off = !!(sel.value && co && co !== sel.value && o.value !== chg.value);
        if (o.disabled !== off) o.disabled = off;
      });
    }
    var bn = F.rec.icOf && document.querySelector("#frm .banner.info");
    if (bn && bn.textContent.indexOf("voucher .") >= 0) {
      var pay = Store.data.journals.find(function (j) { return j.id === F.rec.icOf; }) || {};
      bn.textContent = bn.textContent.replace("voucher .", "voucher " + (pay.ref || "") + " (" + coName(pay.entity || "") + ").");
    }
    var lb = document.getElementById("linesBox"), side = document.getElementById("fsIcSide"), h = sideHtml(F.rec);
    if (lb && h && (!side || side.dataset.h !== h)) {
      if (!side) { side = document.createElement("div"); side.id = "fsIcSide"; lb.after(side); }
      side.dataset.h = h; side.innerHTML = h;
    } else if (side && !h) side.remove();
    if (sel.dataset.fsIc) return;
    sel.dataset.fsIc = "1";
    sel.addEventListener("change", function () {
      trim();
      if (!sel.value) return;
      readLines();
      var own = F.rec.entity, recv = /receipt/i.test((document.getElementById("f_vtype") || {}).value || "");
      var a = icAcc(recv ? "2204" : "1207", sel.value, own);
      if (!a || icNet(F.lines) || F.lines.some(function (l) { return l.account === a.id; })) return;
      var i = F.lines.findIndex(function (l) { return !l.account && !l.main; });
      if (i < 0) { F.lines.push({ main: "", account: "", debit: "", credit: "" }); i = F.lines.length - 1; }
      F.lines[i].main = a.parent;
      F.lines[i].account = a.id;
      redrawLines("l_" + (recv ? "c" : "d") + i);
    });
  }

  function problem(r) {
    if (!r.icFor) return "";
    if (r.icFor === r.entity) return "On behalf of: pick a different company from the one the voucher is in.";
    if (!r.icCharge) return "Choose the account to charge in " + coName(r.icFor) + "'s books.";
    var net = icNet(r.lines);
    if (Math.abs(net) < 0.005) return "Add a line on the intercompany account (Due from " + coName(r.icFor) + " for a payment, Due to for a receipt), so both companies' books agree.";
    if (!icAcc(net > 0 ? "2204" : "1207", r.entity, r.icFor)) return "No intercompany account for " + coName(r.entity) + " found in " + coName(r.icFor) + "'s books. Add one under " + (net > 0 ? "2204 Due to" : "1207 Due from") + " group companies, marked Intercompany.";
    return "";
  }

  async function sync(save, r) {
    var m = mirrorOf(r.id), name = approverName() || "ERP user", now = new Date().toISOString();
    if (m && m.status === "Posted") {
      if (r.reversedBy && !m.reversedBy) {
        var rv = { entity: m.entity, dept: m.dept, opening: "No", vtype: m.vtype, date: m.date > now.slice(0, 10) ? m.date : now.slice(0, 10), payee: m.payee, narration: "Reversal of " + m.ref + ": " + (m.narration || ""), status: "Posted",
          maker: { name: name, at: now }, postedBy: { name: name, at: now, auto: true }, approvals: [], reversalOf: m.id, source: m.source,
          lines: (m.lines || []).map(function (l) { return Object.assign({}, l, { debit: n(l.credit), credit: n(l.debit) }); }) };
        if (isLocked(rv)) { toast(rv.entity + " " + lockTxt(rv.entity) + ": reverse " + m.ref + " there by hand."); return; }
        rv.ref = nextVoucherNo(rv);
        rv.id = await save("journals", rv);
        await save("journals", Object.assign({}, m, { reversedBy: rv.id }));
        toast(m.ref + " in " + coName(m.entity) + " reversed as well (" + rv.ref + ").");
      }
      return;
    }
    if (!r.icFor || r.reversedBy) { if (m) await Store.remove("journals", m.id); return; }
    var why = problem(r);
    if (why) { toast(why); return; }
    var net = icNet(r.lines), amt = Math.abs(Math.round(net * 100) / 100), back = icAcc(net > 0 ? "2204" : "1207", r.entity, r.icFor, isLoan(r.lines));
    var lines = net > 0
      ? [{ account: r.icCharge, debit: amt, credit: 0, desc: accName(r.icCharge) + (r.payee ? " – " + r.payee : "") }, { account: back.id, debit: 0, credit: amt, desc: "Payable to " + coLabel(r.entity) + (r.ref ? " vide " + r.ref : "") }]
      : [{ account: back.id, debit: amt, credit: 0, desc: "Receivable from " + coLabel(r.entity) + (r.ref ? " vide " + r.ref : "") }, { account: r.icCharge, debit: 0, credit: amt, desc: accName(r.icCharge) + (r.payee ? " – " + r.payee : "") }];
    var j = Object.assign({}, m || {}, {
      entity: r.icFor, dept: r.dept, opening: "No", vtype: r.icRcpay ? "Bank receipt voucher" : "Journal voucher", date: r.date, payee: coName(r.entity),
      narration: r.icRcpay ? "Received in our bank for " + coLabel(r.entity) + (r.ref ? " vide " + r.ref : "") + (r.payee ? " from " + r.payee : "") + (r.chequeNo ? ", cheque / TT " + r.chequeNo : "") + (r.date ? ", " + fdate(r.date) : "") : (net > 0 ? "Paid on our behalf by " : "Received on our behalf by ") + coLabel(r.entity) + (r.ref ? " vide " + r.ref : "")
        + (r.payee ? (net > 0 ? " to " : " from ") + r.payee : "") + " for " + accName(r.icCharge) + (r.chequeNo ? ", cheque / TT " + r.chequeNo : "") + (r.date ? ", " + fdate(r.date) : ""),
      status: r.status === "Posted" ? "Posted" : "Draft", icOf: r.id, source: { c: "journals", id: r.id, ev: "ic", key: "ic" }, lines: lines
    });
    if (r.icRcpay) { j.bankAcc = r.icCharge; j.chequeNo = r.chequeNo || ""; }
    if (!m) { j.maker = { name: name, at: now }; j.approvals = []; }
    if (j.status === "Posted") { j.postedBy = { name: name, at: now, auto: true }; if (!j.ref) j.ref = nextVoucherNo(j); }
    if (isLocked(j)) { toast(j.entity + " " + lockTxt(j.entity) + ": enter its side of " + (r.ref || "this voucher") + " by hand."); return; }
    await save("journals", j);
    if (j.status === "Posted" && (!m || m.status !== "Posted")) toast("Matching voucher " + j.ref + " posted in " + coName(j.entity) + ".");
  }

  // The chart of accounts came with "Due from ENT1".."ENT5". Once the companies have their own codes, those
  // accounts are renamed to the company (e.g. "Due from JPL") so vouchers and reports show who the balance is with.
  var named = false;
  async function nameIcAccounts() {
    if (named || !Store.data.accounts.length || !(window.FS_BRIDGE && window.FS_BRIDGE.edit)) return;
    named = true;
    var ents = ENTS();
    for (var k = 0; k < Store.data.accounts.length; k++) {
      var a = Store.data.accounts[k], m = /^Due (from|to) ENT(\d)$/i.exec(String(a.name || "").trim()), e = m && ents[+m[2] - 1];
      if (!e || e === "ENT" + m[2] || a.ic !== "Yes") continue;
      try { await Store.save("accounts", Object.assign({}, a, { name: "Due " + m[1] + " " + coLabel(e) })); } catch (x) { return; }
    }
  }

  // Receive payments into another group company's bank (hassan, 2026-11-24: "how can we post it in here": a JSPL
  // customer paid into JPL's bank). The receipt stays in the customer's company, but its bank line becomes "Due from
  // <bank's company>", On behalf of = the bank's company, charged to that bank; the matching voucher there is
  // Dr its bank, Cr Due to the customer's company. The bank's company comes from the account's Company, else its name.
  function bankCo(accId, ent) {
    var a = Store.data.accounts.find(function (x) { return x.id === accId; }); if (!a) return "";
    var E = []; try { E = ENTS(); } catch (e) { return ""; }
    if (a.entity) return a.entity !== ent && E.indexOf(a.entity) >= 0 ? a.entity : "";
    var t = " " + String(a.name || "").toLowerCase() + " ";
    var hit = E.filter(function (e) { return e !== ent; }).filter(function (e) {
      var nm = String(coName(e) || "").toLowerCase();
      return new RegExp("[^a-z0-9]" + String(e).toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "[^a-z0-9]").test(t) || (nm && nm !== String(e).toLowerCase() && nm.length > 4 && t.indexOf(nm) >= 0);
    }).sort(function (x, y) { return String(y).length - String(x).length; });
    return hit[0] || "";
  }
  function rcOther(rec) {
    if (!rec || rec.id || rec.icFor || rec.reversalOf || !rec.source || rec.source.auto !== "rcpay") return;
    var bankId = rec.bankAcc || ((rec.lines || [])[0] || {}).account, co = bankCo(bankId, rec.entity); if (!co) return;
    var due = icAcc("1207", co, rec.entity), back = icAcc("2204", rec.entity, co);
    if (!due) throw new Error("The money went into " + coName(co) + "'s bank. Add a \"Due from " + coName(co) + "\" account in " + coName(rec.entity) + "'s books (under 1207, marked Intercompany) and save again.");
    if (!back) throw new Error("The money went into " + coName(co) + "'s bank. Add a \"Due to " + coName(rec.entity) + "\" account in " + coName(co) + "'s books (under 2204, marked Intercompany) and save again.");
    var bk = Store.data.accounts.find(function (x) { return x.id === bankId; }) || {};
    rec.lines = rec.lines.map(function (l) { return l.account === bankId && n(l.debit) > 0 ? Object.assign({}, l, { account: due.id, desc: "Received into " + coName(co) + "'s bank " + (bk.name || "") + (l.ref ? ", " + l.ref : "") }) : l; });
    rec.icFor = co; rec.icCharge = bankId; rec.icRcpay = true; delete rec.bankAcc;
    rec.narration = String((rec.narration || "") + "; received into " + coName(co) + "'s bank " + (bk.name || "")).slice(0, 300);
  }
  window.FS_IC = { bankCo: function (a, e) { try { return bankCo(a, e); } catch (x) { return ""; } }, icAcc: function (prefix, other, own, loan) { try { return icAcc(prefix, other, own, loan); } catch (e) { return null; } } };
  function hook() {
    if (typeof S === "undefined" || !S.journals || typeof submitForm !== "function" || !Store || !Store.save) return false; // eslint-disable-line no-undef
    addFields();
    // Stop the save if the other company's side cannot be made, so the two books never disagree.
    submitForm = (function (old) { // eslint-disable-line no-global-assign, no-undef
      return async function () {
        if (F && F.c === "journals" && !F.rec.source && !F.rec.icOf) {
          readLines();
          var lines = F.lines.filter(function (l) { return l.account; });
          var r = { entity: F.rec.entity || (document.getElementById("f_entity") || {}).value, icFor: (document.getElementById("f_icFor") || {}).value || "",
            icCharge: (document.getElementById("f_icCharge") || {}).value || "", lines: lines };
          var why = problem(r), err = document.getElementById("ferr");
          if (why) { if (err) err.textContent = why; return false; }
        }
        return old.apply(this, arguments);
      };
    })(submitForm); // eslint-disable-line no-undef
    jvSheet = (function (old) { // eslint-disable-line no-global-assign, no-undef
      return function (j) {
        var html = old.apply(this, arguments), h = sideHtml(j), at = html.indexOf("<h4>Finance Document Approval Authority</h4>");
        return h && at >= 0 ? html.slice(0, at) + h + html.slice(at) : html;
      };
    })(jvSheet); // eslint-disable-line no-undef
    var save = Store.save;
    Store.save = async function (c, rec) {
      if (c === "journals") rcOther(rec); // a receipt into another company's bank: its line moves to Due from that company
      var id = await save.apply(this, arguments);
      // a payment demand paid from another company's bank (hsec-demand.js) gets its matching voucher the same way
      var fromDoc = rec && rec.source && rec.source.c !== "paydemands" && rec.source.auto !== "rcpay";
      if (c === "journals" && rec && !rec.icOf && !fromDoc && (rec.icFor || mirrorOf(id))) {
        var self = this, r = Object.assign({}, rec, { id: id });
        busy[id] = (busy[id] || Promise.resolve()).then(function () { return sync(function (cc, x) { return save.call(self, cc, x); }, r); })
          .catch(function (e) { toast("The matching voucher in the other company was not saved: " + (e && e.message || "error") + ". Enter it by hand."); });
        await busy[id];
      }
      return id;
    };
    var remove = Store.remove;
    Store.remove = async function (c, id) {
      var m = c === "journals" ? mirrorOf(id) : null;
      var out = await remove.apply(this, arguments);
      if (m && m.status !== "Posted") await remove.call(this, "journals", m.id);
      return out;
    };
    ["change", "input"].forEach(function (ev) {
      document.addEventListener(ev, function (e) { if (e.target && e.target.closest && e.target.closest("#frm") && e.target.id !== "f_narration") setTimeout(narrate, 0); }, true);
    });
    var waits = 0, nm = setInterval(function () { if (named || ++waits > 30) { clearInterval(nm); return; } nameIcAccounts(); }, 2000);
    new MutationObserver(trim).observe(document.body, { childList: true, subtree: true });
    // Receive payments: say what happens when the money went into another company's bank
    new MutationObserver(function () {
      var sel = document.getElementById("rcBank"); if (!sel) return;
      var ent = typeof V !== "undefined" ? V.ent : "", co = ent && ent !== "All" ? bankCo(sel.value, ent) : "", box = document.getElementById("fsRcIc");
      var t = co ? "This bank belongs to " + coName(co) + ". The receipt is booked in " + coName(ent) + " against \u201cDue from " + coName(co) + "\u201d, and " + coName(co) + " gets its own bank receipt (Dr this bank, Cr Due to " + coName(ent) + ") automatically." : "";
      if (!t) { if (box) box.remove(); return; }
      if (!box) { box = document.createElement("div"); box.id = "fsRcIc"; box.style.cssText = "margin:6px 0 0;padding:8px 10px;border-radius:8px;background:#eef5fc;border:1px solid #bcd6ef;color:#13304f;font-size:13px"; (sel.closest(".f") || sel.parentNode).appendChild(box); }
      if (box.textContent !== t) box.textContent = t;
    }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-fsrc"] });
    document.addEventListener("change", function (e) { if (e.target && e.target.id === "rcBank") { var b = document.getElementById("fsRcIc"); if (b) b.remove(); document.body.setAttribute("data-fsrc", Date.now()); } });
    return true;
  }
  var tries = 0;
  function start() { if (!hook() && ++tries < 60) setTimeout(start, 300); }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start); else start();
})();
