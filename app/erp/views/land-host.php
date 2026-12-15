<?php $title = 'Land Advances | FlowSuit ERP'; $active = 'land'; $total = array_sum($counts); ?>
<header class="page-top">
  <div>
    <h1>Land Advances</h1>
    <p class="muted"><?= $empty ? 'No records have been loaded yet.' : number_format($counts['parties']) . ' dealers, ' . number_format($counts['deals']) . ' deals, ' . number_format($counts['payments']) . ' payments, ' . number_format($counts['transfers']) . ' transfers' ?></p>
  </div>
<?php if (!$empty): ?>
  <div class="page-actions"><a class="btn" href="/erp/m/land">Open Land Advances</a></div>
<?php endif; ?>
</header>
<?php foreach ($errors as $err): ?>
<p class="erp-error"><?= e($err) ?></p>
<?php endforeach; ?>
<?php if (erp_can($me, 'land', 'admin')): ?>
<form class="panel upload" method="post" enctype="multipart/form-data" data-busy>
  <?= erp_csrf_field() ?>
  <input type="hidden" name="action" value="import">
  <h2><?= $empty ? 'Load your Land Advances records' : 'Replace all records from a file' ?></h2>
  <p class="muted">Upload the <b>schema.sql</b> that came with Land Advances, or the whole <b>LAND-ADVANCES</b> zip. The records are kept privately on this server, in the ERP database (so they are in the ERP backups). You do <b>not</b> need MySQL, phpMyAdmin or config.php.</p>
<?php if (!$empty): ?>
  <p class="erp-error">This deletes the <?= number_format($total) ?> records already here and puts the file's records in their place. Changes made in the ERP since that file was made are lost.</p>
  <label>Type <b>REPLACE</b> to confirm <input name="confirm" autocomplete="off" required pattern="REPLACE"></label>
<?php endif; ?>
  <label class="drop"><?= icon('cloud') ?><span data-file-label>Choose schema.sql or the .zip</span><input type="file" name="sql" accept=".sql,.zip,.txt" required></label>
  <button class="btn" type="submit"><?= $empty ? 'Load records' : 'Replace records' ?></button>
</form>
<?php else: ?>
<p class="muted">Your admin has not loaded the Land Advances records yet.</p>
<?php endif; ?>
