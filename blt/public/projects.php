<?php
require __DIR__ . '/inc/layout.php';
page_head($c, '/projects', 'International Projects | BLT Brilliant Elevators & Escalators', 'Landmark BLT-Brilliant projects worldwide: London Heathrow Terminal 2, Beijing Capital Airport, 2018 FIFA World Cup venues, Liaoning TV Tower and more.');
page_title('International projects', 'Projects');
$cats = array_values(array_unique(array_column($D['projects'], 3)));
?>
<section class="sec">
  <div class="wrap">
    <p class="kicker">Projects</p><h2 class="center">Our international projects</h2>
    <p class="center sub">BLT-Brilliant elevators and escalators serve airports, stadiums, towers and commercial landmarks around the world.</p>
    <div class="filters"><button class="on" data-f="*">All</button><?php foreach ($cats as $k): ?><button data-f="<?= e($k) ?>"><?= e($k) ?></button><?php endforeach; ?></div>
    <div class="proj-grid">
      <?php foreach ($D['projects'] as [$img, $t, $where, $cat]): ?>
      <figure class="proj rv" data-c="<?= e($cat) ?>"><img src="/img/<?= e($img) ?>.jpg" alt="<?= e($t) ?>" loading="lazy"><figcaption><span><?= e($cat) ?></span><b><?= e($t) ?></b><?= e($where) ?></figcaption></figure>
      <?php endforeach; ?>
    </div>
  </div>
</section>
<script>document.querySelectorAll('.filters button').forEach(function(b){b.onclick=function(){document.querySelectorAll('.filters button').forEach(function(x){x.classList.remove('on')});b.classList.add('on');var f=b.dataset.f;document.querySelectorAll('.proj').forEach(function(p){p.style.display=(f==='*'||p.dataset.c===f)?'':'none'})}});</script>
<?php cta_band(); page_foot($c);
