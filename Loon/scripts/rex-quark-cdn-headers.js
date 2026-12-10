// rex-quark-cdn-headers.js
// Version: 1.2.2 (2026-12-10)
// Intercepts requests to Quark's download CDN (*.drive.quark.cn) and
// adds the headers the CDN expects, so the web API download URL
// (fast, original quality) works when Rex follows a 302 to it.
// The main script returns the CDN URL as plain HTTP, so this runs
// WITHOUT MITM (no certificate setup). It also matches HTTPS URLs
// when MITM is enabled.
//   - Cookie: the Quark web Cookie stored by rex-quark-webdav.js
//     (qv:web:cookie). Without it the CDN returns 412. Rex does not
//     send this Cookie itself, so Loon adds it here.
//   - User-Agent: Quark's desktop client UA.
//   - Referer: https://pan.quark.cn (what the web client sends).
// This script only touches Quark CDN hosts; it never modifies other
// traffic. If no Cookie is stored, it still sets UA/Referer and lets
// the request through unchanged otherwise.
// Logging (v1.2.2): only log when NO Cookie is stored, so the script
// log stays small and searchable. Silence means the Cookie was
// injected (or was already present). A "CDN-HDR MISSING" line means
// the plugin settings have no web Cookie (or it has not been stored
// yet): fill it in and trigger a WebDAV request first.
// Note: v2.6.0 of the main script proxies Range requests itself, so
// this header script is now only a backup for the probe (plain GET)
// and any direct CDN request; the player no longer depends on it.

(function () {
  var WEB_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) quark-cloud-drive/2.5.20 Chrome/100.0.4896.160 Electron/18.3.5.4-b478491100 Safari/537.36 Channel/pckk_other_ch';
  function storeRead(key) {
    try { return $persistentStore.read(key) || null; } catch (e) { return null; }
  }
  try {
    var h = $request.headers || {};
    // Normalise header names (Loon may give mixed case).
    var cookie = storeRead('qv:web:cookie');
    if (cookie && !h['Cookie'] && !h['cookie']) {
      h['Cookie'] = cookie;
    }
    h['User-Agent'] = WEB_UA;
    if (!h['Referer'] && !h['referer']) {
      h['Referer'] = 'https://pan.quark.cn';
    }
    $request.headers = h;
    // Log ONLY the failure case (no stored Cookie), so the log stays
    // small. No line = the Cookie was injected or already present.
    if (!cookie) {
      try {
        var host = '';
        try { host = ($request.url || '').split('/')[2] || ''; } catch (e) {}
        console.log('[CDN-HDR] ' + host + ' cookie=MISSING-NO-STORED-COOKIE');
      } catch (e) {}
    }
  } catch (e) { /* never break the request */ }
  $done({});
})();
