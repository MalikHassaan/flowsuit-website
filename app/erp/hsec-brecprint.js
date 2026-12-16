// Bank reconciliation print with the detail an official statement carries (hassan, 2026-12-16: "does this report look
// like an official bank reconciliation report, there is no date wise detail and receipts and payments"). After the
// summary the printed sheet now also has: the bank account's movement in the books for the From–To period (opening,
// receipts, payments, closing) and the date-wise bank book for the period: every posted entry with voucher, cheque /
// transfer ref, party and narration, receipt, payment, running balance and whether it is on the bank statement.
(function () {
  /* global V, Store, brSheet, fmt, fdate, esc */
  var safe = function (f, d) { try { return f(); } catch (e) { return d; } };
  var num = function (x) { return +x || 0; };
  var money = function (v) { var s = safe(function () { return fmt(Math.abs(v)); }, String(Math.round(Math.abs(v)))); return v < 0 ? "(" + s + ")" : s; };
  var day = function (d) { return safe(function () { return fdate(d); }, d); };
  var h = function (s) { return safe(function () { return esc(s); }, String(s == null ? "" : s)); };
  function before(d) { var x = new Date(d + "T00:00:00Z"); x.setUTCDate(x.getUTCDate() - 1); return x.toISOString().slice(0, 10); }

  function detail(R) {
    var B = R.B || {}, T = B.date, acc = R.acc && R.acc.id, ent = V.ent;
    if (!T || !acc) return "";
    var Fr = V.br && V.br.from && V.br.from <= T ? V.br.from : T.slice(0, 8) + "01";
    var unc = {}; (R.items || []).forEach(function (x) { if (!(B.set && B.set.has(x.k))) unc[x.k] = 1; });
    var open = 0, rows = [];
    (Store.data.journals || []).forEach(function (j) {
      if (j.status !== "Posted" || j.entity !== ent || !j.date || j.date > T) return;
      (j.lines || []).forEach(function (l, i) {
        if (l.account !== acc) return;
        var v = num(l.debit) - num(l.credit);
        if (j.date < Fr) open += v; else rows.push({ j: j, v: v, k: j.id + ":" + i, desc: l.desc || "" });
      });
    });
    rows.sort(function (a, b) { return String(a.j.date).localeCompare(String(b.j.date)) || String(a.j.ref || "").localeCompare(String(b.j.ref || "")); });
    var rin = 0, rout = 0, run = open, body = rows.map(function (r) {
      run += r.v; if (r.v > 0) rin += r.v; else rout -= r.v;
      var party = r.j.payee || "", nar = String(r.j.narration || r.desc || "").slice(0, 70);
      return "<tr><td>" + h(day(r.j.date)) + "</td><td>" + h(r.j.ref || "") + "</td><td>" + h(r.j.chequeNo || "") + "</td><td>" + h((party ? party + " – " : "") + nar) + "</td>" +
        "<td class=\"num\">" + (r.v > 0 ? money(r.v) : "") + "</td><td class=\"num\">" + (r.v < 0 ? money(-r.v) : "") + "</td><td class=\"num\">" + money(run) + "</td>" +
        "<td>" + (unc[r.k] ? "Not yet on statement" : "On statement") + "</td></tr>";
    }).join("");
    var close = open + rin - rout;
    return "<h4 style=\"margin:14px 0 4px\">Bank account in the books, " + h(day(Fr)) + " to " + h(day(T)) + "</h4>" +
      "<table><tbody><tr><td>Opening balance as at " + h(day(before(Fr))) + "</td><td class=\"num\">" + money(open) + "</td></tr>" +
      "<tr><td>Add: receipts in the period (" + rows.filter(function (r) { return r.v > 0; }).length + ")</td><td class=\"num\">" + money(rin) + "</td></tr>" +
      "<tr><td>Less: payments in the period (" + rows.filter(function (r) { return r.v < 0; }).length + ")</td><td class=\"num\">(" + safe(function () { return fmt(rout); }, rout) + ")</td></tr>" +
      "<tr><td><b>Closing balance per books as at " + h(day(T)) + "</b></td><td class=\"num\"><b>" + money(close) + "</b></td></tr></tbody></table>" +
      "<h4 style=\"margin:14px 0 4px\">Date-wise bank book, " + h(day(Fr)) + " to " + h(day(T)) + "</h4>" +
      "<table class=\"fs-brbook\"><thead><tr><th>Date</th><th>Voucher</th><th>Cheque / ref</th><th>Party / narration</th><th class=\"num\">Receipt</th><th class=\"num\">Payment</th><th class=\"num\">Balance</th><th>Status</th></tr></thead><tbody>" +
      "<tr><td colspan=\"6\"><i>Opening balance</i></td><td class=\"num\">" + money(open) + "</td><td></td></tr>" +
      (body || "<tr><td colspan=\"8\" class=\"muted\">No entries in the period.</td></tr>") +
      "</tbody><tfoot><tr><td colspan=\"4\"><b>Total</b></td><td class=\"num\"><b>" + money(rin) + "</b></td><td class=\"num\"><b>" + money(rout) + "</b></td><td class=\"num\"><b>" + money(close) + "</b></td><td></td></tr></tfoot></table>";
  }

  function hook() {
    if (typeof brSheet !== "function" || typeof V === "undefined" || typeof Store === "undefined") return false;
    if (brSheet.fsDetail) return true;
    var old = brSheet;
    brSheet = function (R) { // eslint-disable-line no-global-assign
      var html = old.apply(this, arguments), d = safe(function () { return detail(R); }, "");
      if (!d) return html;
      var at = html.indexOf("<table class=\"sig\"");
      return at < 0 ? html + d : html.slice(0, at) + d + html.slice(at);
    };
    brSheet.fsDetail = 1;
    var css = document.createElement("style");
    css.textContent = ".fs-brbook td,.fs-brbook th{font-size:11px}.fs-brbook tfoot td{border-top:1px solid #999}";
    document.head.appendChild(css);
    return true;
  }
  var n = 0, t = setInterval(function () { if (safe(hook, false) || ++n > 200) clearInterval(t); }, 300);
})();
