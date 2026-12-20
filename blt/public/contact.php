<?php
require __DIR__ . '/inc/layout.php';
page_head($c, '/contact', 'Contact Us | BLT Brilliant Elevator Pakistan', 'Contact BLT Brilliant Elevator Pakistan in Karachi for elevator and escalator quotations, site surveys and maintenance. Email info@bltpak.com.');
page_title('Contact us', 'Contact');
$sent = $_GET['sent'] ?? '';
$prod = mb_substr((string) ($_GET['product'] ?? ''), 0, 80);
$wa = wa_link($c);
?>
<?php if ($sent === '1'): ?><div class="notice ok">Thank you. Your message has been sent and our team will reply soon.</div>
<?php elseif ($sent === '0'): ?><div class="notice err">Sorry, your message could not be sent. Please email us at <a href="mailto:<?= e($c['email']) ?>"><?= e($c['email']) ?></a>.</div><?php endif; ?>
<section class="sec">
  <div class="wrap contact-grid">
    <div>
      <p class="kicker l">Get in touch</p>
      <h2>Contact us now for support</h2>
      <p class="sub">Tell us about your building and we will arrange a free site survey and quotation.</p>
      <ul class="cinfo">
        <li><i class="ic ic-pin"></i><div><b>Office</b><?= e($c['address']) ?></div></li>
        <li><i class="ic ic-mail"></i><div><b>E-mail</b><a href="mailto:<?= e($c['email']) ?>"><?= e($c['email']) ?></a></div></li>
        <?php if ($c['phone'] !== ''): ?><li><i class="ic ic-phone"></i><div><b>Phone</b><a href="tel:<?= e(preg_replace('/[^\d+]/', '', $c['phone'])) ?>"><?= e($c['phone']) ?></a></div></li><?php endif; ?>
        <?php if ($wa !== ''): ?><li><i class="ic ic-phone"></i><div><b>WhatsApp</b><a href="<?= e($wa) ?>" target="_blank" rel="noopener">Chat with us</a></div></li><?php endif; ?>
        <li><i class="ic ic-clock"></i><div><b>Hours</b><?= e($c['hours']) ?></div></li>
      </ul>
    </div>
    <form class="form" method="post" action="/send.php">
      <h3>Request a quote</h3>
      <div class="row"><label>Your name<input name="name" required maxlength="100"></label><label>Company<input name="company" maxlength="120"></label></div>
      <div class="row"><label>Email<input type="email" name="email" required maxlength="150"></label><label>Phone<input name="phone" maxlength="40"></label></div>
      <div class="row"><label>Product<select name="type"><?php foreach (array_merge(array_column($D['elevators'], 1), array_column($D['escalators'], 1), ['Maintenance contract', 'Modernisation', 'Other']) as $o): ?><option<?= $o === $prod ? ' selected' : '' ?>><?= e($o) ?></option><?php endforeach; ?></select></label><label>Floors (stops)<input name="floors" inputmode="numeric" maxlength="10"></label></div>
      <label>How can we help?<textarea name="message" rows="5" required maxlength="4000"></textarea></label>
      <label class="hp" aria-hidden="true">Leave empty<input name="website" tabindex="-1" autocomplete="off"></label>
      <input type="hidden" name="t" value="<?= time() ?>">
      <button class="btn" type="submit">Send message</button>
    </form>
  </div>
</section>
<?php page_foot($c);
