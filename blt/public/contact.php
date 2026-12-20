<?php
// Contact form: emails the enquiry to config 'email'. Spam guards: hidden field, minimum fill time, per-IP limit.
declare(strict_types=1);
$c = require __DIR__ . '/config.php';
if ($_SERVER['REQUEST_METHOD'] !== 'POST') { header('Location: /#contact', true, 303); exit; }

function field(string $k, int $max): string {
    $v = trim((string) ($_POST[$k] ?? ''));
    $v = str_replace(["\r", "\0"], '', $v);
    return mb_substr($v, 0, $max);
}
$back = fn(string $ok) => header('Location: /?sent=' . $ok . '#contact', true, 303);

// Bots fill the hidden field or submit instantly: pretend success, send nothing.
if (field('website', 10) !== '' || (time() - (int) ($_POST['t'] ?? 0)) < 3) { $back('1'); exit; }

// At most 5 messages per IP per hour (small file store outside the web root when possible).
$dir = is_dir(dirname(__DIR__) . '/bltpak-data') || @mkdir(dirname(__DIR__) . '/bltpak-data', 0700) ? dirname(__DIR__) . '/bltpak-data' : sys_get_temp_dir();
$f = $dir . '/rate-' . hash('sha256', ($_SERVER['REMOTE_ADDR'] ?? '') . date('YmdH')) . '.txt';
$n = (int) @file_get_contents($f);
if ($n >= 5) { $back('0'); exit; }
@file_put_contents($f, (string) ($n + 1));

$name = str_replace("\n", ' ', field('name', 100));
$email = field('email', 150);
$msg = field('message', 4000);
if ($name === '' || $msg === '' || !filter_var($email, FILTER_VALIDATE_EMAIL)) { $back('0'); exit; }

$body = "New enquiry from bltpak.com\n\n"
    . "Name: $name\nCompany: " . str_replace("\n", ' ', field('company', 120))
    . "\nEmail: $email\nPhone: " . str_replace("\n", ' ', field('phone', 40))
    . "\nBuilding type: " . str_replace("\n", ' ', field('type', 40))
    . "\nFloors / stops: " . str_replace("\n", ' ', field('floors', 10))
    . "\n\nMessage:\n$msg\n\n-- \nSent " . date('Y-m-d H:i') . ' from the website contact form.';
$subject = '=?UTF-8?B?' . base64_encode('Website enquiry: ' . $name) . '?=';
$headers = implode("\r\n", [
    'From: BLT Pakistan website <noreply@bltpak.com>',
    'Reply-To: ' . $email,
    'Content-Type: text/plain; charset=UTF-8',
    'X-Mailer: bltpak.com',
]);
$ok = @mail($c['email'], $subject, $body, $headers, '-fnoreply@bltpak.com');
$back($ok ? '1' : '0');
