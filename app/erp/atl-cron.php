<?php
// Daily FBR ATL check from a cPanel cron job (optional: the ERP also starts it by itself on the first HSEC visit
// after 20 hours). Command: /usr/local/bin/php ~/flowsuit-app/erp/atl-cron.php
if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}
if (!defined('WEB_ROOT')) {
    define('WEB_ROOT', dirname(__DIR__, 2) . '/public_html');
}
require_once dirname(__DIR__) . '/bootstrap.php';
require_once __DIR__ . '/erp.php';

$r = atl_run('nightly job');
echo json_encode($r), "\n";
exit(isset($r['error']) ? 1 : 0);
