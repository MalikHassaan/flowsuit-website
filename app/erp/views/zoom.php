<?php $title = 'Zoom | FlowSuit ERP'; $active = 'zoom'; ?>
<header class="page-top">
  <div><h1>Zoom meetings</h1><p class="muted">When Zoom is connected, a meeting scheduled in the staff chat without a link gets its own Zoom meeting and join link automatically. Cancelling it in the ERP deletes it in Zoom.</p></div>
</header>
<?php if ($msg !== ''): ?><p class="panel" style="padding:10px 14px;color:#0f766e;font-weight:600"><?= e($msg) ?></p><?php endif; ?>
<?php if ($err !== ''): ?><p class="erp-error"><?= e($err) ?></p><?php endif; ?>
<form method="post" class="panel form">
  <?= erp_csrf_field() ?>
  <h2>Connect your Zoom account <?= $cfg['secret'] !== '' ? '<span class="tag">Saved</span>' : '' ?></h2>
  <p class="muted small">From the Zoom App Marketplace: Develop › Build App › <b>Server-to-Server OAuth</b>. Copy the three values below from its App credentials page. The Client secret stays on this server and is not shown again; never paste it in a chat or e-mail.</p>
  <div class="form-grid">
    <label>Account ID<input name="account" value="<?= e($cfg['account']) ?>" autocomplete="off"></label>
    <label>Client ID<input name="client" value="<?= e($cfg['client']) ?>" autocomplete="off"></label>
    <label>Client secret<input type="password" name="secret" autocomplete="off" placeholder="<?= $cfg['secret'] !== '' ? 'Saved. Paste a new one to replace it' : 'Paste it here' ?>"></label>
  </div>
<?php if ($cfg['secret'] !== ''): ?>
  <div class="checks"><label class="check"><input type="checkbox" name="disconnect" value="1"> Disconnect Zoom (meetings then need a pasted link)</label></div>
<?php endif; ?>
  <button class="btn" type="submit">Save</button>
</form>
<?php if ($cfg['secret'] !== ''): ?>
<form method="post" class="panel form">
  <?= erp_csrf_field() ?>
  <h2>Test</h2>
  <p class="muted small">Creates a Zoom meeting for tomorrow and deletes it straight away.</p>
  <button class="btn" type="submit" name="test" value="1">Test the connection</button>
</form>
<?php endif; ?>
