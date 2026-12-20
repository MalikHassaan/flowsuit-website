<?php
declare(strict_types=1);
$c = require __DIR__ . '/config.php';
function e(string $s): string { return htmlspecialchars($s, ENT_QUOTES, 'UTF-8'); }
$v = (string) @filemtime(__DIR__ . '/assets/style.css');
$sent = $_GET['sent'] ?? '';
$wa = $c['whatsapp'] !== '' ? 'https://wa.me/' . preg_replace('/\D/', '', $c['whatsapp']) : '';

$products = [
    ['Passenger elevators', 'Quiet, smooth gearless traction lifts for offices, apartments, hotels and malls. Machine-room and machine-room-less options, speeds up to 2.0 m/s and beyond for high-rise towers.', 'M4 3h16v18H4z M12 3v18 M8 9l-1.5 2h3z M16 15l1.5-2h-3z'],
    ['Service and goods elevators', 'Heavy-duty cars from 1,000 kg to 3,000 kg and more for back-of-house, warehouses and factories, with tough stainless or chequer-plate finishes.', 'M3 6h18v15H3z M3 10h18 M8 14h8v4H8z'],
    ['Hospital and bed elevators', 'Deep cars sized for stretchers and beds, soft start and stop, and accurate levelling for patient comfort and safety.', 'M5 4h14v17H5z M12 8v6 M9 11h6'],
    ['Home elevators', 'Compact villa lifts that fit small shafts and add value and access to private homes.', 'M3 11l9-7 9 7 M6 10v10h12V10 M10 20v-5h4v5'],
    ['Escalators and moving walks', 'Commercial escalators and moving walks for shopping malls, airports and transit, built for long daily running hours.', 'M3 19h5l8-12h5 M7 19l8-12'],
    ['Modernisation', 'Upgrade old lifts of any make with new controllers, drives, doors and fixtures, without replacing the whole installation.', 'M4 12a8 8 0 0 1 14-5 M20 12a8 8 0 0 1-14 5 M18 3v4h-4 M6 21v-4h4'],
];
$services = [
    ['Site survey and design', 'Our engineers visit the site, check the shaft and pit, recommend capacity and speed from your traffic, and prepare layout drawings.'],
    ['Supply and import', 'We handle the order with the factory, shipment, clearing, duties and insurance, so the equipment reaches your site ready to install.'],
    ['Installation and commissioning', 'Our own trained team installs, tests and commissions every lift to the manufacturer’s standard before handover.'],
    ['Maintenance contracts', 'Planned preventive maintenance, fast breakdown response and genuine spare parts, with yearly contracts for any building.'],
];
$steps = [
    ['Survey and quotation', 'Free site visit and a clear quotation with full technical specification.'],
    ['Drawings and approval', 'Complete shop drawings submitted for approval within two weeks of signing.'],
    ['Manufacture and shipment', 'Equipment built and shipped from the factory, normally within four months of approval.'],
    ['Installation', 'Installation, testing and commissioning, normally within 60 days once the site is ready.'],
    ['Handover and care', 'Training for your staff, then free maintenance for the first year.'],
];
?><!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>BLT Brilliant Elevators in Pakistan | Passenger, Service &amp; Hospital Lifts | <?= e($c['short']) ?></title>
<meta name="description" content="BLT Brilliant Elevator Pakistan, Authorized Agent of BLT Brilliant Elevators Co., Ltd. Supply, installation and maintenance of passenger, service, hospital and home elevators and escalators across Pakistan.">
<link rel="canonical" href="<?= e($c['domain']) ?>/">
<meta property="og:title" content="BLT Brilliant Elevator Pakistan">
<meta property="og:description" content="Authorized Agent of BLT Brilliant Elevators in Pakistan: supply, installation and maintenance of elevators and escalators.">
<meta property="og:type" content="website">
<meta property="og:url" content="<?= e($c['domain']) ?>/">
<link rel="icon" href="/assets/favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/assets/style.css?v=<?= e($v) ?>">
<script type="application/ld+json"><?= json_encode([
    '@context' => 'https://schema.org',
    '@type' => 'LocalBusiness',
    'name' => $c['name'],
    'url' => $c['domain'] . '/',
    'email' => $c['email'],
    'telephone' => $c['phone'] ?: null,
    'address' => ['@type' => 'PostalAddress', 'streetAddress' => $c['address'], 'addressLocality' => $c['city'], 'addressCountry' => 'PK'],
    'areaServed' => 'Pakistan',
    'description' => 'Authorized Agent of BLT Brilliant Elevators Co., Ltd. in Pakistan.',
], JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE) ?></script>
</head>
<body>
<header class="top">
  <div class="wrap bar">
    <a href="/" class="brand"><img src="/assets/logo.svg" alt="BLT Brilliant Elevator Pakistan" width="210" height="45"></a>
    <input type="checkbox" id="nav" hidden><label for="nav" class="burger" aria-label="Menu"><span></span></label>
    <nav>
      <a href="#products">Products</a><a href="#services">Services</a><a href="#about">About</a><a href="#process">How we work</a>
      <a href="#contact" class="btn small">Get a quotation</a>
    </nav>
  </div>
</header>

<?php if ($sent === '1'): ?><div class="notice ok">Thank you. Your message has been sent and our team will reply soon.</div>
<?php elseif ($sent === '0'): ?><div class="notice err">Sorry, your message could not be sent. Please email us at <a href="mailto:<?= e($c['email']) ?>"><?= e($c['email']) ?></a>.</div><?php endif; ?>

<section class="hero">
  <div class="wrap hero-grid">
    <div>
      <p class="eyebrow">Authorized Agent in Pakistan</p>
      <h1>Elevators and escalators that move Pakistan’s buildings</h1>
      <p class="lead">BLT Brilliant Elevator Pakistan supplies, installs and maintains BLT Brilliant passenger, service, hospital and home elevators and escalators, built to the latest European safety standards.</p>
      <div class="cta"><a href="#contact" class="btn">Request a free site survey</a><a href="#products" class="btn ghost">See products</a></div>
      <ul class="ticks"><li>5-year manufacturer warranty</li><li>1 year free maintenance</li><li>Local installation team</li></ul>
    </div>
    <div class="shaft" aria-hidden="true">
      <div class="rail"></div><div class="rail r"></div>
      <div class="car"><div class="door l"></div><div class="door r"></div><div class="floor">08</div></div>
      <div class="levels"><span></span><span></span><span></span><span></span><span></span></div>
    </div>
  </div>
</section>

<section class="band">
  <div class="wrap stats">
    <div><b>European</b><span>Safety and quality standards</span></div>
    <div><b>5 years</b><span>Manufacturer warranty</span></div>
    <div><b>12 months</b><span>Free maintenance</span></div>
    <div><b>Nationwide</b><span>Supply and service</span></div>
  </div>
</section>

<section id="products" class="sec">
  <div class="wrap">
    <h2>Products</h2>
    <p class="sub">A complete range of vertical transportation for residential, commercial, healthcare and industrial buildings.</p>
    <div class="cards">
      <?php foreach ($products as [$t, $d, $icon]): ?>
      <article class="card"><svg viewBox="0 0 24 24" class="ico"><path d="<?= e($icon) ?>"/></svg><h3><?= e($t) ?></h3><p><?= e($d) ?></p></article>
      <?php endforeach; ?>
    </div>
  </div>
</section>

<section id="services" class="sec alt">
  <div class="wrap two">
    <div>
      <h2>Services</h2>
      <p class="sub">One team from first drawing to daily running, so you have one number to call.</p>
      <a href="#contact" class="btn">Ask about a maintenance contract</a>
    </div>
    <div class="list">
      <?php foreach ($services as $i => [$t, $d]): ?>
      <div class="item"><span class="num"><?= $i + 1 ?></span><div><h3><?= e($t) ?></h3><p><?= e($d) ?></p></div></div>
      <?php endforeach; ?>
    </div>
  </div>
</section>

<section id="about" class="sec">
  <div class="wrap two">
    <div>
      <h2>About us</h2>
      <p><b>BLT Brilliant Elevator Pakistan</b> is an Authorized Agent of BLT Brilliant Elevators Co., Ltd. in Pakistan. We bring the manufacturer’s elevators and escalators to Pakistani builders, developers and building owners, and we stay with every lift after handover.</p>
      <p>Our vertical transportation systems are manufactured to, and comply with, the latest European standards, the benchmark for international safety and quality. Each project is backed by a five-year manufacturer warranty against design defects and faulty workmanship, and one year of free maintenance after installation.</p>
      <p class="muted">For information about the manufacturer, visit <a href="<?= e($c['partner_url']) ?>" rel="noopener" target="_blank">BLT Brilliant’s global website</a>.</p>
    </div>
    <div class="why">
      <h3>Why choose us</h3>
      <ul>
        <li><b>Manufacturer backed.</b> Genuine equipment and spare parts through the authorized channel.</li>
        <li><b>Clear quotations.</b> Full technical specification, payment schedule and scope in writing.</li>
        <li><b>We handle imports.</b> Shipment, clearing, duties and insurance arranged by us.</li>
        <li><b>Service after sale.</b> Preventive maintenance and breakdown response by our own team.</li>
      </ul>
    </div>
  </div>
</section>

<section id="process" class="sec alt">
  <div class="wrap">
    <h2>How we work</h2>
    <ol class="steps">
      <?php foreach ($steps as [$t, $d]): ?><li><h3><?= e($t) ?></h3><p><?= e($d) ?></p></li><?php endforeach; ?>
    </ol>
  </div>
</section>

<section id="contact" class="sec">
  <div class="wrap two">
    <div>
      <h2>Contact us</h2>
      <p class="sub">Tell us about your building and we will arrange a free site survey and quotation.</p>
      <ul class="contact">
        <li><b>Office</b><span><?= e($c['address']) ?></span></li>
        <li><b>Email</b><a href="mailto:<?= e($c['email']) ?>"><?= e($c['email']) ?></a></li>
        <?php if ($c['phone'] !== ''): ?><li><b>Phone</b><a href="tel:<?= e(preg_replace('/[^\d+]/', '', $c['phone'])) ?>"><?= e($c['phone']) ?></a></li><?php endif; ?>
        <?php if ($wa !== ''): ?><li><b>WhatsApp</b><a href="<?= e($wa) ?>" target="_blank" rel="noopener">Chat with us</a></li><?php endif; ?>
        <li><b>Hours</b><span><?= e($c['hours']) ?></span></li>
      </ul>
    </div>
    <form class="form" method="post" action="/contact.php">
      <div class="row"><label>Your name<input name="name" required maxlength="100"></label><label>Company<input name="company" maxlength="120"></label></div>
      <div class="row"><label>Email<input type="email" name="email" required maxlength="150"></label><label>Phone<input name="phone" maxlength="40"></label></div>
      <div class="row"><label>Building type<select name="type"><option>Residential</option><option>Commercial / office</option><option>Hospital</option><option>Hotel</option><option>Shopping mall</option><option>Industrial</option><option>Villa / home</option><option>Other</option></select></label><label>Floors (stops)<input name="floors" inputmode="numeric" maxlength="10"></label></div>
      <label>How can we help?<textarea name="message" rows="5" required maxlength="4000"></textarea></label>
      <label class="hp" aria-hidden="true">Leave empty<input name="website" tabindex="-1" autocomplete="off"></label>
      <input type="hidden" name="t" value="<?= time() ?>">
      <button class="btn" type="submit">Send message</button>
    </form>
  </div>
</section>

<footer class="foot">
  <div class="wrap fgrid">
    <div><img src="/assets/logo-white.svg" alt="BLT Brilliant Elevator Pakistan" width="190" height="41"><p>Authorized Agent of BLT Brilliant Elevators Co., Ltd. in Pakistan.</p></div>
    <div><h4>Products</h4><a href="#products">Passenger elevators</a><a href="#products">Service elevators</a><a href="#products">Escalators</a></div>
    <div><h4>Company</h4><a href="#about">About us</a><a href="#services">Services</a><a href="#contact">Contact</a></div>
    <div><h4>Office</h4><p><?= e($c['address']) ?></p><a href="mailto:<?= e($c['email']) ?>"><?= e($c['email']) ?></a></div>
  </div>
  <div class="wrap copy">© <?= date('Y') ?> <?= e($c['name']) ?>. BLT and BLT Brilliant are trademarks of their owner, used by its authorized agent.</div>
</footer>
<?php if ($wa !== ''): ?><a class="wa" href="<?= e($wa) ?>" target="_blank" rel="noopener" aria-label="WhatsApp">WhatsApp</a><?php endif; ?>
</body>
</html>
