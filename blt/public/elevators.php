<?php
require __DIR__ . '/inc/layout.php';
page_head($c, '/elevators', 'Elevators in Pakistan: Passenger, Hospital, Freight, Home | BLT Brilliant Pakistan', 'BLT Brilliant elevators in Pakistan: machine room and machine-room-less, passenger, hospital bed, freight, panoramic capsule, home, industrial and automobile elevators.');
page_title('Elevators', 'Elevators');
?>
<section class="sec">
  <div class="wrap">
    <p class="kicker">What we do</p><h2 class="center">Our elevators</h2>
    <p class="center sub">A complete BLT Brilliant range for residential, commercial, healthcare and industrial buildings, supplied, installed and maintained in Pakistan by our team.</p>
    <div class="prod-grid three">
      <?php foreach ($D['elevators'] as [$img, $t, $d]): ?>
      <article class="prod rv"><img src="/img/<?= e($img) ?>.jpg" alt="<?= e($t) ?>" loading="lazy"><div><h3><?= e($t) ?></h3><p><?= e($d) ?></p><a href="/contact?product=<?= urlencode($t) ?>" class="more">Request a quote</a></div></article>
      <?php endforeach; ?>
    </div>
  </div>
</section>
<section class="sec alt">
  <div class="wrap uses">
    <h2 class="center">Technology that takes a product from an idea all the way to the end user.</h2>
    <p class="center"><a href="/contact" class="link-q">#Request a quote.</a></p>
    <div class="use-grid"><div><b>Residential</b><span>Apartments and villas</span></div><div><b>Hospitals</b><span>Bed and stretcher lifts</span></div><div><b>Commercial</b><span>Offices, hotels and malls</span></div><div><b>Industrial</b><span>Factories and warehouses</span></div></div>
  </div>
</section>
<?php cta_band(); page_foot($c);
