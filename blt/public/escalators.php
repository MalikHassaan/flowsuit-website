<?php
require __DIR__ . '/inc/layout.php';
page_head($c, '/escalators', 'Escalators in Pakistan: Indoor, Outdoor, Heavy Duty | BLT Brilliant Pakistan', 'BLT Brilliant escalators in Pakistan for malls, metros, airports and commercial buildings: indoor, outdoor and heavy-duty public transport escalators.');
page_title('Escalators', 'Escalators');
?>
<section class="sec">
  <div class="wrap">
    <p class="kicker">What we do</p><h2 class="center">Our escalators</h2>
    <p class="center sub">Custom-made escalators engineered to be whisper quiet and smooth, from shopping malls to metros and airports.</p>
    <div class="prod-grid three">
      <?php foreach ($D['escalators'] as [$img, $t, $d]): ?>
      <article class="prod rv"><img src="/img/<?= e($img) ?>.jpg" alt="<?= e($t) ?>" loading="lazy"><div><h3><?= e($t) ?></h3><p><?= e($d) ?></p><a href="/contact?product=<?= urlencode($t) ?>" class="more">Request a quote</a></div></article>
      <?php endforeach; ?>
    </div>
  </div>
</section>
<section class="excel">
  <div class="wrap"><h2>Committed to excellence</h2><p>BLT-Brilliant escalators move millions of passengers in metros and airports, including London Heathrow Terminal 2.</p></div>
</section>
<?php cta_band(); page_foot($c);
