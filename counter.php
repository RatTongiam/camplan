<?php
// CamPlan public usage counter.
// GET  -> {"count": N, "since": "YYYY-MM-DD"}
// POST -> adds 1 (one per IP every 5 s, at most 300 per IP per day) and returns the new count.
// No personal data is kept: IPs are stored only as salted hashes for rate limiting and dropped after one day.

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');

const SINCE = '2026-11-29';
const MIN_GAP = 5;       // seconds between counts from one IP
const DAY_CAP = 300;     // counts per IP per day (offices may share one IP)

$dir = dirname(__DIR__) . '/camplan-data';
if (!is_dir($dir) && !@mkdir($dir, 0700, true)) {
  $dir = __DIR__ . '/.counter-data';
  if (!is_dir($dir)) { @mkdir($dir, 0700, true); @file_put_contents($dir . '/.htaccess', "Require all denied\nDeny from all\n"); }
}
$file = $dir . '/counter.json';

function out($code, $data) { http_response_code($code); echo json_encode($data); exit; }

$fp = @fopen($file, 'c+');
if (!$fp) out(500, ['error' => 'storage']);
$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
flock($fp, $method === 'POST' ? LOCK_EX : LOCK_SH);
$raw = stream_get_contents($fp);
$db = json_decode($raw ?: '', true);
if (!is_array($db)) $db = ['count' => 0, 'salt' => bin2hex(random_bytes(16)), 'ip' => []];

if ($method !== 'POST') { flock($fp, LOCK_UN); fclose($fp); out(200, ['count' => (int)$db['count'], 'since' => SINCE]); }

// Same-site requests only
$host = preg_replace('/:\d+$/', '', $_SERVER['HTTP_HOST'] ?? '');
$src = $_SERVER['HTTP_ORIGIN'] ?? ($_SERVER['HTTP_REFERER'] ?? '');
if ($host === '' || parse_url($src, PHP_URL_HOST) !== $host) { flock($fp, LOCK_UN); fclose($fp); out(403, ['count' => (int)$db['count'], 'counted' => false]); }

$now = time(); $day = gmdate('Y-m-d', $now);
$key = substr(hash('sha256', $db['salt'] . ($_SERVER['REMOTE_ADDR'] ?? '')), 0, 20);
foreach ($db['ip'] as $k => $v) if ($v['d'] !== $day && $now - $v['t'] > 86400) unset($db['ip'][$k]);
$rec = $db['ip'][$key] ?? ['t' => 0, 'd' => $day, 'n' => 0];
if ($rec['d'] !== $day) { $rec['d'] = $day; $rec['n'] = 0; }

$counted = false;
if ($now - $rec['t'] >= MIN_GAP && $rec['n'] < DAY_CAP) {
  $db['count'] = (int)$db['count'] + 1; $rec['t'] = $now; $rec['n']++; $counted = true;
  $db['ip'][$key] = $rec;
  ftruncate($fp, 0); rewind($fp); fwrite($fp, json_encode($db)); fflush($fp);
}
flock($fp, LOCK_UN); fclose($fp);
out(200, ['count' => (int)$db['count'], 'counted' => $counted, 'since' => SINCE]);
