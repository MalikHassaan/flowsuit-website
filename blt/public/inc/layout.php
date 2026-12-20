<?php
declare(strict_types=1);
$c = require dirname(__DIR__) . '/config.php';
$D = require __DIR__ . '/data.php';
function e(string $s): string { return htmlspecialchars($s, ENT_QUOTES, 'UTF-8'); }
function wa_link(array $c): string { return $c['whatsapp'] !== '' ? 'https://wa.me/' . preg_replace('/\D/', '', $c['whatsapp']) : ''; }

function page_head(array $c, string $path, string $title, string $desc): void {
    $v = (string) @filemtime(dirname(__DIR__) . '/assets/site.css');
    $nav = ['/' => 'Home', '/about' => 'Company', '/elevators' => 'Elevators', '/escalators' => 'Escalators', '/projects' => 'Projects', '/services' => 'Services', '/contact' => 'Contact'];
    $url = rtrim($c['domain'], '/') . ($path === '/' ? '/' : $path);
    ?><!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title><?= e($title) ?></title>
<meta name="description" content="<?= e($desc) ?>">
<link rel="canonical" href="<?= e($url) ?>">
<meta property="og:title" content="<?= e($title) ?>"><meta property="og:description" content="<?= e($desc) ?>"><meta property="og:type" content="website"><meta property="og:url" content="<?= e($url) ?>"><meta property="og:image" content="<?= e(rtrim($c['domain'], '/')) ?>/img/hero-elevators.jpg">
<link rel="icon" href="/assets/favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/assets/site.css?v=<?= e($v) ?>">
<script type="application/ld+json"><?= json_encode(['@context' => 'https://schema.org', '@type' => 'LocalBusiness', 'name' => $c['name'], 'url' => rtrim($c['domain'], '/') . '/', 'email' => $c['email'], 'telephone' => $c['phone'] ?: null, 'image' => rtrim($c['domain'], '/') . '/img/hero-elevators.jpg', 'address' => ['@type' => 'PostalAddress', 'streetAddress' => $c['address'], 'addressLocality' => $c['city'], 'addressCountry' => 'PK'], 'areaServed' => 'Pakistan', 'description' => 'Authorized Agent of BLT Brilliant elevators and escalators in Pakistan.'], JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE) ?></script>
</head>
<body>
<div class="topbar"><div class="wrap"><span>Welcome to BLT Brilliant Elevator Pakistan, Authorized Agent</span><span class="tb-r"><?= e($c['hours']) ?></span></div></div>
<header class="head">
  <div class="wrap hbar">
    <a href="/" class="brand"><img src="/assets/logo.svg" alt="BLT Brilliant Elevator Pakistan" width="220" height="47"></a>
    <div class="hinfo">
      <?php if ($c['phone'] !== ''): ?><a class="hi" href="tel:<?= e(preg_replace('/[^\d+]/', '', $c['phone'])) ?>"><i class="ic ic-phone"></i><span><small>Call us now</small><?= e($c['phone']) ?></span></a><?php endif; ?>
      <a class="hi" href="mailto:<?= e($c['email']) ?>"><i class="ic ic-mail"></i><span><small>E-mail</small><?= e($c['email']) ?></span></a>
    </div>
  </div>
  <nav class="navbar">
    <div class="wrap nb">
      <input type="checkbox" id="nav" hidden><label for="nav" class="burger" aria-label="Menu"><span></span></label>
      <div class="links">
        <?php foreach ($nav as $href => $label): ?><a href="<?= $href ?>"<?= $href === $path ? ' class="on"' : '' ?>><?= e($label) ?></a><?php endforeach; ?>
      </div>
      <a href="/contact" class="btn nbq">Get a quote</a>
    </div>
  </nav>
</header>
<?php
}

function page_title(string $title, string $crumb): void { ?>
<section class="ptitle"><div class="wrap"><h1><?= e($title) ?></h1><p><a href="/">Home</a> <span>/</span> <?= e($crumb) ?></p></div></section>
<?php }

function cta_band(): void { ?>
<section class="cta-band"><div class="wrap cta-in">
  <div class="cta-img" style="background-image:url(/img/escalator-metro.jpg)"></div>
  <div class="cta-box"><h2>Dedicated to bringing the best elevator and escalator solutions to Pakistan</h2><a href="/contact" class="btn ghost">Book a consultation</a></div>
</div></section>
<?php }

function page_foot(array $c): void {
    $wa = wa_link($c); ?>
<footer class="foot">
  <div class="wrap fgrid">
    <div><img src="/assets/logo-white.svg" alt="BLT Brilliant Elevator Pakistan" width="200" height="43"><p>Our team stays up to date with the latest elevator and escalator technology, so we always bring the best to our clients in Pakistan.</p><a href="/about" class="btn small">Read more</a></div>
    <div><h4>Useful links</h4><div class="fl2"><a href="/about">About us</a><a href="/elevators">Elevators</a><a href="/projects">Projects</a><a href="/escalators">Escalators</a><a href="/services">Services</a><a href="/contact">Contact</a></div></div>
    <div><h4>Contact details</h4><p><?= e($c['address']) ?></p><a href="mailto:<?= e($c['email']) ?>"><?= e($c['email']) ?></a><?php if ($c['phone'] !== ''): ?><a href="tel:<?= e(preg_replace('/[^\d+]/', '', $c['phone'])) ?>"><?= e($c['phone']) ?></a><?php endif; ?></div>
  </div>
  <div class="copy"><div class="wrap">© <?= date('Y') ?> <?= e($c['name']) ?>. Authorized Agent of BLT Brilliant in Pakistan. BLT and BLT Brilliant are trademarks of their owner. <a href="<?= e($c['partner_url']) ?>" target="_blank" rel="noopener">BLT Brilliant</a></div></div>
</footer>
<?php if ($wa !== ''): ?><a class="wa" href="<?= e($wa) ?>" target="_blank" rel="noopener" aria-label="WhatsApp">WhatsApp</a><?php endif; ?>
<script>
document.querySelectorAll('[data-count]').forEach(function(el){var n=+el.dataset.count,s=performance.now();(function t(now){var p=Math.min(1,(now-s)/1400);el.textContent=Math.round(n*p)+(el.dataset.plus||'');if(p<1)requestAnimationFrame(t)})(s)});
var io=new IntersectionObserver(function(es){es.forEach(function(x){if(x.isIntersecting){x.target.classList.add('in');io.unobserve(x.target)}})},{threshold:.12});document.querySelectorAll('.rv').forEach(function(el){io.observe(el)});
</script>
</body>
</html>
<?php
}
