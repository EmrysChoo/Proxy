// rex-quark-cdn-headers.js
// Version: 1.1.0 (2026-12-10)
// Intercepts requests to Quark's download CDN (*.drive.quark.cn) and
// rewrites the User-Agent to Quark's own desktop client UA. The CDN
// throttles the TV download URL to ~100KB/s for non-Quark clients;
// using Quark's own UA may avoid that throttle. The main script
// returns the CDN URL as plain HTTP, so this runs WITHOUT MITM (no
// certificate setup). It also matches HTTPS URLs when MITM is enabled.
//   - User-Agent: Quark's desktop client UA (replaces Rex's UA).
//   - Referer: https://pan.quark.cn (what the web client sends).
// No web Cookie is used (TV only). This script only touches Quark
// CDN hosts; it never modifies other traffic.

(function () {
  var WEB_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) quark-cloud-drive/2.5.20 Chrome/100.0.4896.127 Electron/18.3.5 Safari/537.36 Channel/pckk_other_ch';
  try {
    var h = $request.headers || {};
    h['User-Agent'] = WEB_UA;
    if (!h['Referer'] && !h['referer']) {
      h['Referer'] = 'https://pan.quark.cn';
    }
    $request.headers = h;
  } catch (e) { /* never break the request */ }
  $done({});
})();
