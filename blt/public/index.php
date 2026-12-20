<?php
require __DIR__ . '/inc/layout.php';
page_head($c, '/', 'BLT Brilliant Elevators & Escalators in Pakistan | Authorized Agent', 'BLT Brilliant Elevator Pakistan, Authorized Agent of BLT Brilliant. Passenger, hospital, freight, panoramic and home elevators and escalators: supply, installation and maintenance across Pakistan.');
?>
<section class="hero" style="background-image:linear-gradient(90deg,rgba(8,22,48,.88),rgba(8,22,48,.55)),url(/img/hero-elevators.jpg)">
  <div class="wrap hero-in">
    <p class="eyebrow"><i></i>We are professional</p>
    <h1>We design <span>Elevators</span> &amp; <span>Escalators</span> for all</h1>
    <p class="lead">BLT-Brilliant is a pioneer among global brands for elevators and escalators, providing world-renowned buildings and infrastructure projects with complete vertical transportation solutions. In Pakistan, we are its Authorized Agent.</p>
    <div class="cta"><a href="/contact" class="btn">Get a quote</a><a href="/about" class="btn ghost">View more</a></div>
  </div>
</section>

<section class="sec svc">
  <div class="wrap">
    <p class="kicker">What we do</p><h2 class="center">Our services</h2>
    <div class="svc-grid">
      <a class="svc-card rv" href="/elevators" style="background-image:url(/img/panoramic-mall.jpg)"><span class="svc-label">Elevator</span><span class="plus">+</span></a>
      <a class="svc-card rv" href="/escalators" style="background-image:url(/img/escalator-airport.jpg)"><span class="svc-label">Escalator</span><span class="plus">+</span></a>
    </div>
  </div>
</section>

<section class="sec alt">
  <div class="wrap welcome">
    <div class="collage rv"><img src="/img/escalator-metro.jpg" alt="BLT Brilliant escalators in a metro station" loading="lazy" class="c1"><img src="/img/pr-heathrow.jpg" alt="London Heathrow Terminal 2, a BLT Brilliant project" loading="lazy" class="c2"><span class="stripe"></span></div>
    <div class="rv">
      <p class="kicker l">Welcome</p>
      <h2>Our <b>20+</b> <span class="pill">BLT Brilliant</span><br><b>years</b> of working experience.</h2>
      <p>BLT-Brilliant is a pioneer among global brands for elevators and escalators, providing world-renowned buildings and infrastructure projects with complete vertical transportation solutions and services. It is committed to making the transportation of every building more secure, comfortable and convenient, and to keep setting new benchmarks in technology.</p>
      <p>BLT-Brilliant is part of the <b>Yuanda Intellectual Industry Group</b>, which operates across the world with a full range of vertical transportation solutions and countless successful projects. <b>BLT Brilliant Elevator Pakistan</b> brings the same professional, high-quality and fast service to Pakistan as the brand's Authorized Agent.</p>
      <a href="/about" class="btn">About us</a>
    </div>
  </div>
</section>

<section class="sec">
  <div class="wrap">
    <h2 class="center">We pride ourselves on our attention<br>and commitment to quality craftsmanship.</h2>
    <p class="center"><a href="/contact" class="link-q">#Request a quote.</a></p>
    <div class="two-feat">
      <div class="feat rv"><div class="fi"><svg viewBox="0 0 24 24"><path d="M3 21h18M5 21V8l7-5 7 5v13M9 21v-6h6v6"/></svg></div><h3>Projects in Pakistan</h3><p>From residential towers and hospitals to shopping malls and factories, we supply, install and maintain BLT Brilliant elevators and escalators for builders and developers across Pakistan, with a local team that stays with every lift after handover.</p><a href="/contact" class="more">Discuss your project</a></div>
      <div class="feat rv"><div class="fi"><svg viewBox="0 0 24 24"><path d="M4 21V4h7v17M13 21V9h7v12M6 8h3M6 12h3M6 16h3M15 13h3M15 17h3"/></svg></div><h3>International projects</h3><p>BLT-Brilliant elevators and escalators run in landmark locations around the world, including London Heathrow, Beijing Capital Airport and 2018 FIFA World Cup venues in Russia, across metros, airports, malls and high-end developments.</p><a href="/projects" class="more">Read more</a></div>
    </div>
  </div>
</section>

<section class="stats-band">
  <div class="wrap stats">
    <div><b data-count="2005">2005</b><span>Brand founded</span></div>
    <div><b data-count="20" data-plus="+">20+</b><span>Years of experience</span></div>
    <div><b data-count="5">5</b><span>Year manufacturer warranty</span></div>
    <div><b data-count="12">12</b><span>Months free maintenance</span></div>
  </div>
</section>

<section class="sec">
  <div class="wrap">
    <p class="kicker">Our range</p><h2 class="center">Elevators for every building</h2>
    <div class="prod-grid">
      <?php foreach (array_slice($D['elevators'], 0, 4) as [$img, $t, $d]): ?>
      <a class="prod rv" href="/elevators"><img src="/img/<?= e($img) ?>.jpg" alt="<?= e($t) ?>" loading="lazy"><div><h3><?= e($t) ?></h3><p><?= e($d) ?></p></div></a>
      <?php endforeach; ?>
    </div>
    <p class="center"><a href="/elevators" class="btn">See all elevators</a></p>
  </div>
</section>

<section class="excel">
  <div class="wrap"><h2>Committed to excellence</h2><p>Landmark projects worldwide trust BLT-Brilliant. Here are a few of them.</p>
    <div class="strip">
      <?php foreach (array_slice($D['projects'], 0, 4) as [$img, $t, $where]): ?>
      <figure class="rv"><img src="/img/<?= e($img) ?>.jpg" alt="<?= e($t) ?>" loading="lazy"><figcaption><b><?= e($t) ?></b><?= e($where) ?></figcaption></figure>
      <?php endforeach; ?>
    </div>
  </div>
</section>

<?php cta_band(); page_foot($c);
