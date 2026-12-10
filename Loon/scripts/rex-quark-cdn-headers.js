// rex-quark-cdn-headers.js
// Version: 1.0.1 (2026-12-10)
// Intercepts requests to Quark's download CDN (*.drive.quark.cn) and
// adds the headers the CDN expects, so the web API download URL
// (fast, original quality) works when Rex follows a 302 to it.
// The main script returns the CDN URL as plain HTTP, so this runs
// WITHOUT MITM (no certificate setup). It also matches HTTPS URLs
// when MITM is enabled.
//   - Cookie: the Quark web Cookie stored by rex-quark-webdav.js
//     (qv:web:cookie). Without it the CDN returns 412. Rex does not
//     send this Cookie itself, so Loon adds it here.
//   - User-Agent: Quark's desktop client UA. The CDN throttles the
//     TV download URL to ~100KB/s for non-Quark clients; using
//     Quark's own UA may avoid that throttle.
//   - Referer: https://pan.quark.cn (what the web client sends).
// This script only touches Quark CDN hosts; it never modifies other
// traffic. If no Cookie is stored, it still sets UA/Referer and lets
// the request through unchanged otherwise.

(function () {
  var WEB_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) quark-cloud-drive/2.5.20 Chrome/100.0.4896.127 Electron/18.3.5 Safari/537.36 Channel/pckk_other_ch';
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
  } catch (e) { /* never break the request */ }
  $done({});
})();
