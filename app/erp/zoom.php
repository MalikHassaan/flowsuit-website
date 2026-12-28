<?php
// Zoom links made by the ERP (hassan, 2026-12-28: "auto zoom link"). When an admin connects a Zoom
// "Server-to-Server OAuth" app on /erp/zoom, scheduling a meeting in the staff chat without a link creates the Zoom
// meeting and puts its join link in the invite; cancelling the meeting in the ERP deletes it in Zoom.
// Zoom API: POST https://zoom.us/oauth/token (grant_type=account_credentials), POST /v2/users/me/meetings,
// DELETE /v2/meetings/{id}. App scopes needed: meeting:write:meeting:admin, meeting:delete:meeting:admin.

function zoom_cfg(): array
{
    return (json_decode((string) erp_setting('zoom_cfg'), true) ?: []) + ['account' => '', 'client' => '', 'secret' => '', 'tok' => '', 'tokUntil' => 0];
}

function zoom_ready(): bool
{
    $c = zoom_cfg();
    return $c['account'] !== '' && $c['client'] !== '' && $c['secret'] !== '';
}

function zoom_http(string $method, string $url, array $headers, ?string $body = null): array
{
    $ch = curl_init($url);
    curl_setopt_array($ch, [CURLOPT_CUSTOMREQUEST => $method, CURLOPT_RETURNTRANSFER => true, CURLOPT_CONNECTTIMEOUT => 8, CURLOPT_TIMEOUT => 20,
        CURLOPT_HTTPHEADER => $headers] + ($body !== null ? [CURLOPT_POSTFIELDS => $body] : []));
    $ans = (string) curl_exec($ch);
    $code = (int) curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
    $err = curl_error($ch);
    curl_close($ch);
    return [$code, json_decode($ans, true) ?: [], $err !== '' ? $err : mb_substr(trim(strip_tags($ans)), 0, 300)];
}

// An access token (Zoom's last one an hour; kept until 5 minutes before it runs out).
function zoom_token(bool $fresh = false): string
{
    $c = zoom_cfg();
    if (!$fresh && $c['tok'] !== '' && $c['tokUntil'] > time() + 300) {
        return $c['tok'];
    }
    [$code, $j, $raw] = zoom_http('POST', 'https://zoom.us/oauth/token?grant_type=account_credentials&account_id=' . rawurlencode($c['account']),
        ['Authorization: Basic ' . base64_encode($c['client'] . ':' . $c['secret'])]);
    if ($code === 0) {
        throw new RuntimeException('Could not reach Zoom (' . $raw . '). Try again in a minute.');
    }
    if ($code !== 200 || empty($j['access_token'])) {
        throw new RuntimeException('Zoom did not accept the app details (' . ($j['reason'] ?? $j['error'] ?? $raw ?: 'HTTP ' . $code) . '). Check the Account ID, Client ID and Client secret, and that the app is activated.');
    }
    $c['tok'] = $j['access_token'];
    $c['tokUntil'] = time() + (int) ($j['expires_in'] ?? 3600);
    erp_setting_set('zoom_cfg', json_encode($c, JSON_UNESCAPED_SLASHES));
    return $c['tok'];
}

// Creates a scheduled Zoom meeting; returns [join link, Zoom meeting id].
function zoom_create(string $title, int $startTs, int $minutes, string $agenda = ''): array
{
    $body = json_encode(['topic' => mb_substr($title, 0, 200), 'type' => 2, 'start_time' => date('Y-m-d\TH:i:s', $startTs), 'timezone' => 'Asia/Karachi',
        'duration' => $minutes, 'agenda' => mb_substr($agenda, 0, 2000),
        'settings' => ['join_before_host' => true, 'jbh_time' => 5, 'waiting_room' => false, 'mute_upon_entry' => true]], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    for ($try = 0; $try < 2; $try++) {
        [$code, $j, $raw] = zoom_http('POST', 'https://api.zoom.us/v2/users/me/meetings',
            ['Authorization: Bearer ' . zoom_token($try > 0), 'Content-Type: application/json'], $body);
        if ($code === 201 && !empty($j['join_url'])) {
            return [(string) $j['join_url'], (string) $j['id']];
        }
        if ($code !== 401) {
            break;
        }
    }
    throw new RuntimeException('Zoom could not create the meeting: ' . ($j['message'] ?? $raw ?: 'HTTP ' . $code) . (($code === 400 || $code === 403) ? ' (check the app has the scope meeting:write:meeting:admin).' : ''));
}

function zoom_delete(string $id): void
{
    if ($id === '' || !zoom_ready()) {
        return;
    }
    try {
        zoom_http('DELETE', 'https://api.zoom.us/v2/meetings/' . rawurlencode($id) . '?schedule_for_reminder=false', ['Authorization: Bearer ' . zoom_token()]);
    } catch (Throwable $e) {
        // the ERP meeting is cancelled either way; an unused Zoom meeting does no harm
    }
}

// /erp/zoom (admin): connect the Zoom app and try it.
function zoom_page(bool $post): void
{
    $me = erp_require_admin();
    $msg = $err = '';
    if ($post) {
        erp_check_csrf();
        $c = zoom_cfg();
        if (isset($_POST['test'])) {
            try {
                [$link, $id] = zoom_create('FlowSuit ERP test', time() + 86400, 15);
                zoom_delete($id);
                $msg = 'Connected. Zoom made a test meeting (' . $link . ') and the ERP deleted it again.';
            } catch (Throwable $e) {
                $err = $e->getMessage();
            }
        } else {
            $c['account'] = mb_substr(trim((string) ($_POST['account'] ?? '')), 0, 100);
            $c['client'] = mb_substr(trim((string) ($_POST['client'] ?? '')), 0, 100);
            $s = trim((string) ($_POST['secret'] ?? ''));
            if (!empty($_POST['disconnect'])) {
                $c = ['account' => '', 'client' => '', 'secret' => ''];
            } elseif ($s !== '') {
                $c['secret'] = mb_substr($s, 0, 200);
            }
            $c['tok'] = '';
            $c['tokUntil'] = 0;
            erp_setting_set('zoom_cfg', json_encode($c, JSON_UNESCAPED_SLASHES));
            $msg = !empty($_POST['disconnect']) ? 'Zoom disconnected.' : 'Saved. Press "Test the connection" next.';
        }
    }
    erp_render('zoom', ['me' => $me, 'cfg' => zoom_cfg(), 'msg' => $msg, 'err' => $err]);
}
