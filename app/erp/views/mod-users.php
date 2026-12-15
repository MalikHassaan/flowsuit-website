<?php $title = 'Users of ' . $module['name'] . ' | FlowSuit ERP'; $active = $key; ?>
<header class="page-top">
  <div>
    <h1>Users of <?= e($module['name']) ?></h1>
    <p class="muted">Who can open <?= e($module['name']) ?>, and what they can do in it.</p>
  </div>
  <div class="page-actions"><a class="btn" href="<?= e($back) ?>">&larr; Back to <?= e($module['name']) ?></a><?php if ($me['is_admin']): ?> <a class="btn btn-ghost" href="/erp/users">All users and access</a><?php endif; ?></div>
</header>
<?php foreach ($errors as $err): ?>
<p class="erp-error"><?= e($err) ?></p>
<?php endforeach; ?>
<?php if (!empty($share)): ?>
<section class="panel share-link">
  <h2>Invite for <?= e($share['name']) ?></h2>
  <p class="muted"><?= $share['sent'] ? 'An e-mail with this link was sent to ' . e($share['email']) . '. If it does not arrive (check spam), send them the link yourself, for example on WhatsApp.' : 'The server could not send the e-mail. Send ' . e($share['name']) . ' this link yourself, for example on WhatsApp.' ?> It works once and is shown only now.</p>
  <div class="copy-row"><input readonly value="<?= e($share['link']) ?>" data-copy-src><button class="btn" type="button" data-copy>Copy link</button></div>
</section>
<?php endif; ?>
<form class="panel form" method="post">
  <?= erp_csrf_field() ?>
  <input type="hidden" name="action" value="levels">
  <h2>People</h2>
  <div class="table-scroll"><table class="data">
    <thead><tr><th>Person</th><th>E-mail</th><th><?= e($module['name']) ?></th><th>Last sign-in</th></tr></thead>
    <tbody>
<?php foreach ($users as $u): $lvl = $cur[(int) $u['id']] ?? ''; ?>
      <tr>
        <td><b><?= e($u['name']) ?></b><?= $u['is_admin'] ? ' <span class="tag tag-ok">Full ERP admin</span>' : '' ?></td>
        <td><?= e($u['email']) ?></td>
        <td>
<?php if ($u['is_admin']): ?>
          <span class="lvl lvl-admin">Everything</span>
<?php elseif (!$editable($u)): ?>
          <span class="lvl lvl-<?= $lvl ?: 'none' ?>"><?= e($lvl ? erp_level_label($key, $lvl) : ($module['none'] ?? 'No access')) ?></span><?php if ((int) $u['id'] === (int) $me['id']): ?> <span class="muted small">(you)</span><?php endif; ?>
<?php else: ?>
          <select name="lvl[<?= (int) $u['id'] ?>]">
<?php foreach ($levels as $v => $label): ?>
            <option value="<?= e($v) ?>" <?= $lvl === $v ? 'selected' : '' ?>><?= e($label) ?></option>
<?php endforeach; ?>
          </select>
<?php endif; ?>
        </td>
        <td class="muted"><?= $u['last_login'] ? e(date('j M Y', strtotime($u['last_login']))) : 'Never' ?></td>
      </tr>
<?php endforeach; ?>
    </tbody>
  </table></div>
  <button class="btn" type="submit">Save changes</button>
  <p class="muted small">Switched-off accounts are not listed.<?= $key === 'hsec' ? ' HSEC companies, menu areas, approval role and signature are set on the full user page by a full ERP admin.' : '' ?><?= $me['is_admin'] ? '' : ' Only a full ERP admin can make someone an admin, switch an account off or change other systems.' ?></p>
</form>
<form class="panel form" method="post">
  <?= erp_csrf_field() ?>
  <input type="hidden" name="action" value="add">
  <h2>Add a person to <?= e($module['name']) ?></h2>
  <p class="muted">They get an invite link to choose their own password, and can open only <?= e($module['name']) ?> until an admin gives them more.</p>
  <div class="form-grid">
    <label>Name <input name="name" required maxlength="80" value="<?= e($_POST['name'] ?? '') ?>"></label>
    <label>E-mail (their user ID) <input type="email" name="email" required value="<?= e($_POST['email'] ?? '') ?>"></label>
    <label>Can
      <select name="level">
<?php foreach ($levels as $v => $label): if ($v === '') continue; ?>
        <option value="<?= e($v) ?>" <?= ($_POST['level'] ?? 'view') === $v ? 'selected' : '' ?>><?= e($label) ?></option>
<?php endforeach; ?>
      </select>
    </label>
  </div>
  <button class="btn" type="submit">Add and make invite link</button>
</form>
