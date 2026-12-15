<?php $title = 'HSEC ERP | FlowSuit ERP'; $active = 'hsec'; ?>
<header class="page-top">
  <div>
    <h1>HSEC ERP</h1>
    <p class="muted"><?= $hasFile ? 'HSEC PVT. LTD' . ($updated ? ' · file updated ' . e(date('j M Y', $updated)) : '') . ' · ' . number_format($counts['records']) . ' records, ' . number_format($counts['journals']) . ' vouchers' : 'The HSEC file has not been added yet.' ?></p>
  </div>
<?php if ($hasFile): ?>
  <div class="page-actions"><a class="btn" href="/erp/m/hsec/app">Open HSEC ERP</a></div>
<?php endif; ?>
</header>
<?php foreach ($errors as $err): ?>
<p class="erp-error"><?= e($err) ?></p>
<?php endforeach; ?>
<?php if (erp_can($me, 'hsec', 'admin')): ?>
<form class="panel upload" method="post" enctype="multipart/form-data" data-busy>
  <?= erp_csrf_field() ?>
  <input type="hidden" name="action" value="app">
  <h2><?= $hasFile ? '1. Replace the HSEC file' : '1. Add the HSEC file' ?></h2>
  <p class="muted">Upload the HSEC Finance ERP <b>index.html</b> (or the .zip it came in). It is kept privately on the server; only people with HSEC access can open it. You do not need to fill in the Supabase values in it.</p>
  <label class="drop"><?= icon('cloud') ?><span data-file-label>Choose the .html or .zip file</span><input type="file" name="app" accept=".zip,.html,.htm" required></label>
  <button class="btn" type="submit">Upload file</button>
</form>
<?php if ($check): $s = $check['sum']; $ok = !$check['unbalanced']; ?>
<form id="qb-check" class="panel upload qb-check" method="post" data-busy>
  <?= erp_csrf_field() ?>
  <h2>Check the QuickBooks report before importing</h2>
  <p class="muted"><b><?= e($check['file']) ?></b> for <b><?= e($companies[$check['entity']] ?? $check['entity']) ?></b></p>
  <div class="qb-sum">
    <span><b><?= number_format(count($check['txns'])) ?></b>transactions</span>
    <span><b><?= number_format($s['lines']) ?></b>lines</span>
    <span><b><?= e(date('j M Y', strtotime($s['from']))) ?></b>first date</span>
    <span><b><?= e(date('j M Y', strtotime($s['to']))) ?></b>last date</span>
    <span><b><?= number_format($s['debit'], 2) ?></b>total debit</span>
    <span class="<?= abs($s['debit'] - $s['credit']) < 0.01 ? 'is-ok' : 'is-bad' ?>"><b><?= number_format($s['credit'], 2) ?></b>total credit</span>
  </div>
<?php if (!empty($s['cut'])): ?>
  <p class="muted"><b><?= number_format($s['cut']) ?></b> later transactions in the file (after <?= e(date('j M Y', strtotime($s['upto']))) ?>) are left out.</p>
<?php endif; ?>
<?php if (!$ok): ?>
  <p class="erp-error"><?= count($check['unbalanced']) ?> transaction(s) do not balance, so nothing can be imported. Fix them in QuickBooks and export again.</p>
  <div class="table-scroll"><table class="data"><thead><tr><th>Date</th><th>Type</th><th>Num</th><th class="num">Debit minus credit</th></tr></thead><tbody>
<?php foreach (array_slice($check['unbalanced'], 0, 50) as $u): ?>
    <tr><td><?= e($u['date']) ?></td><td><?= e($u['type']) ?></td><td><?= e($u['num']) ?></td><td class="num"><?= number_format($u['diff'], 2) ?></td></tr>
<?php endforeach; ?>
  </tbody></table></div>
<?php else:
    $hints = $hints ?? [];
    $sugg = 0;
    foreach ($check['accounts'] as $qb => $n) {
        if (($suggest[$qb] ?? '') === '' && ($hints[$qb]['id'] ?? '') !== '') {
            $suggest[$qb] = $hints[$qb]['id'];
            $sugg++;
            $hints[$qb]['suggested'] = true;
        }
    }
    $left = count(array_filter($suggest, fn($v) => $v === '')); ?>
  <h3>Match each QuickBooks account to an HSEC account</h3>
  <p class="muted">Matches are remembered, so the next company or a re-import only asks about new accounts. Type a code or name in the box to search.<?= $sugg ? ' <b>' . $sugg . ' suggested</b> (marked blue): check each one.' : '' ?><?= $left ? ' <b>' . $left . ' still to choose.</b>' : ' Everything has an account; check them and import.' ?></p>
  <datalist id="qbAccts">
<?php foreach ($posting as $id => $a): ?>
    <option value="<?= e($a['code'] . ' ' . $a['name']) ?>" data-id="<?= e($id) ?>"></option>
<?php endforeach; ?>
  </datalist>
  <div class="table-scroll"><table class="data qb-map"><thead><tr><th>QuickBooks account</th><th class="num">Lines</th><th>HSEC account</th></tr></thead><tbody>
<?php $i = 0; foreach ($check['accounts'] as $qb => $n): $pick = $suggest[$qb] ?? ''; $h = $hints[$qb] ?? null; ?>
    <tr class="<?= $pick === '' ? 'is-todo' : (!empty($h['suggested']) ? 'is-sugg' : '') ?>"><td><?= e($qb) ?><?php if ($h): ?><br><small class="muted"><?= !empty($h['suggested']) ? 'Suggested: ' : ($pick === '' ? 'Hint: ' : '') ?><?= $pick === '' || !empty($h['suggested']) ? e($h['why']) . ' · ' : '' ?><?= e($h['side']) ?></small><?php endif; ?></td><td class="num"><?= number_format($n) ?></td><td>
      <input class="qb-find" list="qbAccts" placeholder="Search code or name…" autocomplete="off" style="width:100%;margin-bottom:4px">
      <select name="map[<?= $i++ ?>]" required>
      <option value="">Choose…</option>
<?php foreach ($posting as $id => $a): ?>
      <option value="<?= e($id) ?>"<?= $id === $pick ? ' selected' : '' ?>><?= e($a['code'] . ' ' . $a['name']) ?></option>
<?php endforeach; ?>
    </select></td></tr>
<?php endforeach; ?>
  </tbody></table></div>
<?php $qbNames = $qbNames ?? []; $projOpts = $projOpts ?? []; $projPick = $projPick ?? [];
    // Names linked automatically (the name contains one project) are only listed; the table asks about the rest,
    // names that look like a project ("HSEC - 007 ...") first.
    $auto = []; $ask = [];
    $i = 0;
    foreach ($qbNames as $q => $n) {
        $pp = $projPick[$q] ?? ['id' => '', 'how' => ''];
        if ($pp['how'] === 'match' && $pp['id'] !== '') {
            $auto[] = [(string) $q, $projOpts[$pp['id']] ?? ''];
        } else {
            $ask[] = [$i, (string) $q, $n, $pp['id'], hsec_qb_short((string) $q) !== (string) $q];
        }
        $i++;
    }
    usort($ask, fn($x, $y) => [!$x[4], $x[0]] <=> [!$y[4], $y[0]]); ?>
  <h3 id="qb-proj">Projects for names not linked automatically</h3>
<?php if (!$projOpts): ?>
  <p class="muted">This company has no projects in HSEC yet, so vouchers are imported without a project. Add the projects under Projects first, then upload the report again to link them.</p>
<?php else: ?>
<?php if ($auto): ?>
  <details><summary class="muted"><b><?= count($auto) ?></b> name<?= count($auto) === 1 ? '' : 's' ?> linked to a project automatically (show)</summary>
    <ul class="muted"><?php foreach ($auto as [$q, $label]): ?><li><?= e($q) ?> → <?= e($label) ?></li><?php endforeach; ?></ul></details>
<?php endif; ?>
<?php if ($ask): ?>
  <p class="muted">Choose the project for any name below that belongs to one; names that look like a project are listed first. Leave suppliers, staff and other names on "No project". A voucher naming two different projects gets none. Choices are remembered for this company.</p>
  <div class="table-scroll"><table class="data qb-map qb-proj"><thead><tr><th>QuickBooks name</th><th class="num">Lines</th><th>HSEC project</th></tr></thead><tbody>
<?php foreach ($ask as [$idx, $q, $n, $pid0, $looks]): ?>
    <tr<?= $looks && $pid0 === '' ? ' class="is-todo"' : '' ?>><td><?= e($q) ?></td><td class="num"><?= number_format($n) ?></td><td>
      <select name="proj[<?= $idx ?>]"><option value="">No project</option>
<?php foreach ($projOpts as $pid => $label): ?>
        <option value="<?= e($pid) ?>"<?= $pid === $pid0 ? ' selected' : '' ?>><?= e($label) ?></option>
<?php endforeach; ?>
      </select></td></tr>
<?php endforeach; ?>
  </tbody></table></div>
<?php else: ?>
  <p class="muted">Every name that names a project was linked automatically.</p>
<?php endif; ?>
<?php endif; ?>
<?php endif; ?>
  <script>
  // Type in the search box: picking a match from the list sets the account below it.
  document.addEventListener('input', function (e) {
    var f = e.target; if (!f.classList || !f.classList.contains('qb-find')) return;
    var o = document.querySelector('#qbAccts option[value="' + CSS.escape(f.value) + '"]'); if (!o) return;
    var sel = f.parentNode.querySelector('select'); sel.value = o.getAttribute('data-id');
    var tr = f.closest('tr'); tr.classList.remove('is-todo', 'is-sugg'); f.value = '';
  });
  document.addEventListener('change', function (e) {
    if (e.target.tagName === 'SELECT' && e.target.closest('.qb-map')) { var tr = e.target.closest('tr'); tr.classList.toggle('is-todo', !e.target.value); tr.classList.remove('is-sugg'); }
  });
  </script>
  <div class="form-actions">
<?php if ($ok): ?>
    <button class="btn" type="submit" name="action" value="qb_import">Import <?= number_format(count($check['txns'])) ?> vouchers as posted</button>
<?php endif; ?>
    <button class="btn btn-ghost" type="submit" name="action" value="qb_cancel" formnovalidate>Cancel</button>
  </div>
</form>
<?php else: ?>
<form class="panel upload" method="post" enctype="multipart/form-data" data-busy>
  <?= erp_csrf_field() ?>
  <input type="hidden" name="action" value="qb_check">
  <h2>Import from QuickBooks</h2>
  <p class="muted">In QuickBooks open <b>Reports › Accountant &amp; Taxes › Journal</b>, set the dates from the first transaction to today, and export it to Excel. Do this once per company, then upload each file here with its company. You see a check before anything is saved.</p>
  <div class="form-grid">
    <label>Company<select name="entity" required>
<?php foreach ($companies as $code => $label): ?>
      <option value="<?= e($code) ?>"><?= e($label) ?></option>
<?php endforeach; ?>
    </select></label>
    <label>Dates in the file<select name="dates">
      <option value="auto">Work it out</option>
      <option value="dmy">Day first (31/12/2025)</option>
      <option value="mdy">Month first (12/31/2025)</option>
    </select></label>
    <label>Import up to (optional)<input type="date" name="upto"><small class="muted">The day before your first entry in HSEC. Later transactions in the file are left out, so nothing is booked twice.</small></label>
  </div>
  <label class="drop"><?= icon('cloud') ?><span data-file-label>Choose the Journal report (.xlsx or .csv)</span><input type="file" name="journal" accept=".xlsx,.csv" required></label>
  <button class="btn" type="submit">Check the report</button>
</form>
<?php endif; ?>
<form class="panel upload" method="post" data-busy>
  <?= erp_csrf_field() ?>
  <input type="hidden" name="action" value="clear">
  <h2>Delete HSEC records</h2>
  <p class="muted">Tick only what should be deleted; everything you leave unticked stays. The <b>chart of accounts</b>, <b>company setup</b>, <b>users &amp; roles</b> and the <b>audit log</b> are never deleted. Every deleted record is still kept in the server's change log. Download a backup first under <a href="/erp/backups">Backups</a>.</p>
<?php foreach (hsec_clear_list() as $group => $items): ?>
  <fieldset class="clear-group" style="border:1px solid var(--line,#e3e6eb);border-radius:8px;padding:8px 14px;margin:0 0 10px">
    <legend style="font-weight:600;padding:0 6px"><?= e($group) ?></legend>
    <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:4px 16px">
<?php foreach ($items as [$c, $label, $n, $where]): ?>
      <label style="display:flex;gap:8px;align-items:flex-start;font-weight:400;padding:4px 0"><input type="checkbox" name="colls[]" value="<?= e($c) ?>" style="margin-top:3px"> <span><?= e($label) ?> <span class="muted">(<?= number_format($n) ?>)</span><br><small class="muted">Shown in: <?= e($where) ?></small></span></label>
<?php endforeach; ?>
    </div>
  </fieldset>
<?php endforeach; ?>
  <label>Type CLEAR to confirm<input name="confirm" autocomplete="off" required pattern="CLEAR" placeholder="CLEAR"></label>
  <button class="btn btn-danger" type="submit">Delete the ticked records</button>
</form>
<form class="panel upload" method="post" enctype="multipart/form-data" data-busy>
  <?= erp_csrf_field() ?>
  <input type="hidden" name="action" value="import">
  <h2>Restore an HSEC backup</h2>
  <p class="muted">In the old HSEC copy open <b>Setup &amp; maintenance › Security &amp; audit › Backup &amp; restore</b> and download a backup, then upload that .json here. Records come back with their original ids, so importing the same file twice changes nothing. Posted vouchers already here are never changed.</p>
  <label class="drop"><?= icon('cloud') ?><span data-file-label>Choose the backup .json</span><input type="file" name="backup" accept=".json,.zip,application/json" required></label>
  <button class="btn" type="submit">Import backup</button>
</form>
<?php elseif (!$hasFile): ?>
<div class="empty">
  <span class="mod-icon big"><?= icon('chart') ?></span>
  <h2>Not added yet</h2>
  <p class="muted">An admin needs to add the HSEC file first.</p>
</div>
<?php endif; ?>
