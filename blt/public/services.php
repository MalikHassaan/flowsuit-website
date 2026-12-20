<?php
require __DIR__ . '/inc/layout.php';
page_head($c, '/services', 'Elevator Installation & Maintenance in Pakistan | BLT Brilliant Pakistan', 'Site survey, supply, installation, commissioning and maintenance contracts for BLT Brilliant elevators and escalators in Pakistan.');
page_title('Services', 'Services');
$svc = [
    ['Site survey and design', 'Our engineers visit the site, check the shaft and pit, recommend capacity and speed from your traffic, and prepare layout drawings for approval within two weeks of signing.'],
    ['Supply and import', 'We order from the factory and handle shipment, customs clearing, duties and insurance, so the equipment reaches your site ready to install.'],
    ['Installation and commissioning', 'Our trained team installs, tests and commissions every elevator and escalator to the manufacturer’s standard before handover.'],
    ['Preventive maintenance', 'High-quality daily maintenance is the guarantee of safe operation. Planned visits, inspections and genuine spare parts keep your equipment running safely.'],
    ['Breakdown response', 'When a lift stops, our maintenance staff respond quickly to get it moving again and find the root cause.'],
    ['Modernisation', 'Upgrade older lifts with new controllers, drives, doors and fixtures without replacing the whole installation.'],
];
?>
<section class="sec">
  <div class="wrap svc-text">
    <div>
      <p class="kicker l">After-sales service</p>
      <h2>Service is people-oriented</h2>
      <p>Behind every BLT Brilliant installation is a strong after-sales organisation. Worldwide, BLT-Brilliant has more than 500 maintenance personnel, with qualified engineers holding special equipment operation certificates, and a spare-parts network that supports sites quickly and efficiently.</p>
      <p>In Pakistan, our team carries that standard locally: <b>professional, efficient, enthusiastic and responsible</b>. We put the user at the centre, adapt maintenance times and on-site service to your building, and give practical advice on the safe and economical use of your equipment.</p>
      <ul class="ticks dark"><li>5-year manufacturer warranty against design defects and faulty workmanship</li><li>1 year of free maintenance after installation</li><li>Yearly maintenance contracts for any building</li></ul>
    </div>
    <img src="/img/el-mrl.jpg" alt="BLT Brilliant elevator" loading="lazy" class="rv">
  </div>
</section>
<section class="sec alt">
  <div class="wrap">
    <h2 class="center">We elevate people</h2><p class="center"><a href="/contact" class="link-q">#Request a quote.</a></p>
    <div class="svc-list">
      <?php foreach ($svc as $i => [$t, $d]): ?><div class="sv rv"><span class="num"><?= $i + 1 ?></span><h3><?= e($t) ?></h3><p><?= e($d) ?></p></div><?php endforeach; ?>
    </div>
  </div>
</section>
<?php cta_band(); page_foot($c);
