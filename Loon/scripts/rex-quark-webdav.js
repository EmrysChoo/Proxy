// rex-quark-webdav.js
// Version: 2.11.17 (2026-12-18)
//   2.11.17 - The plugin-argument TV token overwrote the stored
//           (refreshed) tokens on EVERY request, so after a
//           successful refresh the next request reset to the
//           stale argument pair, hit errno 11001 again, and
//           kept prompting "TV token expired" even though
//           playback worked. Seed from the argument / Rex
//           password only when its fingerprint changes (same
//           pattern as the web Cookie), refresh proactively
//           when the access token nears expiry, and fix the
//           expired-token wording to point at the plugin
//           settings instead of the Rex password.
//   2.11.16 - Quark now reports an expired TV access token as
//           errno 11001 ("Access Token无效"), not 10001. The
//           refresh-and-retry check only knew 10001/0, so the
//           token never refreshed and every listing 500'd.
//           Match 11001 and any token-invalid error_info too.
//   2.11.15 - Concurrent sub-fetch for original-quality proxy
//           (TVBox-style). Captures showed file/download and the
//           first 1MB chunk succeeding, but the 10MB fetch for
//           the player's Range: bytes=0- never returning:
//           Quark throttles one sustained CDN connection after
//           a short burst, so a single large fetch drags past
//           the timeout and playback never starts. Now a large
//           range is split into 1MB sub-ranges fetched
//           concurrently (4 per wave) and assembled into one
//           206 body; chunk cap 10MB -> 8MB for assembly memory
//           headroom. First chunk stays a single 1MB fetch.
//   2.11.14 - Track Quark web Cookie __puus rotation. Quark
//           rotates the __puus value in Set-Cookie responses and
//           the old value stops working for file/download, so a
//           static pasted Cookie went stale overnight: original
//           quality fell back to the throttled TV URL (~100KB/s)
//           and looked unplayable, while OpenList (which writes
//           the rotated value back) kept working. Now the
//           effective Cookie lives in $persistentStore, seeded
//           from the plugin argument only when the argument
//           changes, and __puus rotations from file/download
//           responses are merged into it; a failed first attempt
//           that rotates __puus retries once with the fresh
//           value, so playback self-heals without re-pasting.
//   2.11.13 - Plugin header only: widen #!system to
//           iOS,iPadOS,macOS,tvOS so it installs on Mac and
//           Apple TV too, not just iPhone/iPad.
//   2.11.12 - Plugin header fix only (no JS logic change): the
//           .plugin declared #!system=iOS, so Loon on iPad
//           (iPadOS) rejected it as an unsupported OS. Changed
//           to #!system=iOS,iPadOS so it installs on iPad too.
//   2.11.11 - Learned from OpenList: its Quark driver returns
//           Link{Concurrency: 3, PartSize: 10MB} and its proxy
//           forwards the player's Range as-is instead of capping
//           it small. Our 2–4MB cap forced the player to
//           re-request too often, which is why chunk joins were
//           obvious and audio stuttered. Raise the proxy chunk
//           to 10MB (OpenList's PartSize) so the player buffers
//           much more per request. First chunk stays 1MB; URL
//           cache stays. Note: OpenList streams (Go server) while
//           Loon scripts must buffer a whole chunk in memory, so
//           this is the closest Loon can get; if the VPN restarts
//           with 10MB, drop it back.
//   2.11.10 - Playback still has obvious seams between chunks
//           and the audio stutters, even with the URL cache.
//           2MB per request is too small for the player to
//           buffer ahead — it runs dry waiting for the next
//           chunk. Raise the proxy chunk from 2MB to 4MB (twice
//           the buffer per request) while staying well below
//           the 8MB that risked iOS killing Loon's Network
//           Extension and restarting the VPN. First chunk 1MB.
//   2.11.9 - Playback stutters with 2MB chunks because every
//           chunk paid its own web API round trip for the
//           download URL (no cache since v2.11.7) and the player
//           outruns the buffer. Re-add the $persistentStore URL
//           cache (5 min per file) from v2.11.6: only the first
//           request per file pays the API cost, the rest reuse
//           the cached URL. Chunk stays 2MB (VPN memory safety).
//           (The v2.11.6 slow startup that led to removing this
//           cache turned out to be the Trakt script, 4.94s.)
//   2.11.8 - The Loon VPN tunnel keeps restarting. Likely cause:
//           Loon's Tunnel is an iOS Network Extension with a
//           tight memory limit (~15MB); an 8MB video chunk in
//           memory plus Loon's own usage can exceed it and iOS
//           kills the extension, restarting the VPN. Proxy chunk
//           reduced from 8MB to 2MB (4x less peak memory).
//           First chunk stays 1MB.
//   2.11.7 - He says startup now takes ~10s, slower than v2.8.1.
//           The v2.11.6 $persistentStore URL cache is removed:
//           it may have been slowing every request (extra store
//           read/write per request) without actually helping,
//           and v2.8.1 did a plain API call per request and felt
//           fast. First chunk is now 1MB (as in v2.8.0, the
//           fastest-starting version) instead of 2MB. This gets
//           the proxy path as close as possible to v2.8.1's
//           behaviour; if it is still ~10s, the slowdown is in
//           the network / Quark API / CDN, not the plugin.
//   2.11.6 - The 2MB first chunk (v2.11.5) did not fix slow
//           startup, so the bottleneck is not the chunk download.
//           The player makes several requests back to back at
//           startup (probe, header, first chunk, tail) and each
//           one paid a web API round trip for the download URL,
//           because the v2.11.5 URL cache was a plain in-memory
//           object and Loon does not keep script state between
//           requests — it was empty every time. The cache now
//           lives in $persistentStore (5 min per file), so only
//           the first request pays the API cost.
//   2.11.5 - Faster startup (302-OFF proxy): a plain GET (the
//           player's first request, no Range) now returns only
//           the first 2MB instead of a full 8MB chunk, so the
//           player gets its first bytes much sooner. Following
//           Range requests are still 8MB. Also caches the web
//           download URL in memory for 5 minutes per file, so
//           seeking and continuous playback skip the extra API
//           round trip on every range request.
//   2.11.4 - Revert the chunk size from 16MB back to 8MB. 16MB
//           (v2.9.0) was never cleanly confirmed to play; with
//           v2.11.3 the player now spins then fails on 302-OFF.
//           The plugin fetches the full 16MB from the CDN fine
//           (206, auth success, valid data), so the failure is in
//           returning it to the player — Loon's $done response
//           body is size-limited (docs mention 10MB on macOS,
//           512KB on iOS for script bodies), and 16MB likely
//           exceeds it on iOS. 8MB played fine in v2.8.1.
//   2.11.3 - Revert the TV-first 302 experiment (never pushed; the
//           user declined that push). "302直链" is back to web URL
//           first, TV as fallback. (The Rewrite scoping fix is in
//           the .plugin file, v2.11.3.)
//   2.11.1 - Revert 2.11.0: the size-aware 302 is removed at the
//           user's request. "302直链" is back to plain behaviour:
//           any file goes 302 when the switch is ON (no 256MB
//           cutoff, no automatic proxy fallback for large files).
//   2.11.0 - "302直链" is now size-aware: small files (<= 256MB)
//           still go 302 (fast, cool), but large files fall through
//           to the proxy. Reason: 302 plays fast for small videos
//           but throttles to ~100KB/s for large ones — the throttle
//           kicks in after a certain amount of data, so small files
//           finish before it bites, while large files stall. The
//           proxy fetches bounded 16MB ranges and stays fast for
//           any size, so large files use it even when 302 is ON.
//   2.10.0 - WebDAV host moved from quark.example.com to
//           rex-dav.quark.cn (a subdomain of quark.cn that does not
//           exist in public DNS; Loon maps it to 127.0.0.1). This
//           lets the 302 response set a Cookie for .quark.cn: a
//           Set-Cookie from quark.example.com could only set a
//           cookie for example.com, never for quark.cn, so the
//           player never sent the Cookie to the CDN and the 302
//           always 412'd. With rex-dav.quark.cn, the "302直链"
//           302 now carries Set-Cookie headers (one per stored
//           cookie, Domain=.quark.cn) so the player stores the
//           Cookie and sends it to dl-*.drive.quark.cn. If the
//           player does not share cookies, the 302 still 412s and
//           the proxy (default) remains the fallback.
//   2.9.0 - Chunk size 8MB -> 16MB (more buffering per request,
//           fewer requests, cooler). New "302直链" switch (argument
//           "direct302", default OFF): when transcoding is OFF and
//           the switch is ON, original quality returns a 302 to the
//           download URL instead of proxying — the player fetches
//           directly from the CDN (no proxy heat, unlimited
//           buffering). Works only if the CDN header script injects
//           the Cookie into the player's request, otherwise the CDN
//           412s; turn the switch off to go back to the proxy.
//   2.8.1 - Chunk size 1MB -> 8MB. v2.8.0 played, but the phone ran
//           hot and the speed was mediocre: 1MB chunks mean a script
//           execution + CDN fetch per megabyte (~1700 requests for a
//           1.7GB file), so the JS engine never idles. 8MB chunks cut
//           that to ~210 requests (8x less CPU, much faster). The
//           binary-mode fix is unchanged.
//   2.8.0 - Binary-data fix. v2.7.0 fetched valid MP4 from the CDN
//           (21:40 capture: 206, 10MB, ftyp/moov intact) yet playback
//           still failed: the bytes Rex received were garbled. Cause:
//           $httpClient returns the body as a string unless
//           'binary-mode': true is passed, and converting binary
//           video to a UTF-8 string corrupts it. The proxy fetch now
//           passes 'binary-mode': true so the data comes back as a
//           Uint8Array, which is the $done response body (the script
//           has binary-body-mode=true). Chunk size also cut from 10MB
//           to 1MB: Loon's iOS script body limit is 512KB and a 10MB
//           $done body is far too large for the script engine.
//   2.7.0 - Never 302 for original quality. v2.6.0 proxied Range
//           requests but still 302'd the plain GET, so the player
//           followed the 302 to the CDN and its Range requests went
//           straight there (Rex UA, no Cookie, 412) — the proxy never
//           saw them (21:28 capture). Now, with transcoding OFF, every
//           request is answered here and rex-dav.quark.cn stays the
//           media URL: HEAD returns the file headers, a Range request
//           returns that range as a 206, and a plain GET returns the
//           first chunk as a 206 (the player then asks for the next
//           ranges here). If the web URL fails (Cookie invalid), the
//           TV download URL is proxied instead (slow, but works).
//           Transcoding still uses a 302 (it already works).
//   2.6.0 - Range proxy for original-quality playback (OpenList-style):
//           when transcoding is OFF and the player asks for a byte
//           range, the script fetches that range from the CDN itself
//           (with the Cookie, Quark UA and Referer) and returns a 206.
//           AVPlayer's Range requests never carry a usable Cookie, so
//           a 302 to the CDN always 412s (the first chunk plays ~1s
//           from the probe buffer, then it fails). OpenList works
//           because it proxies the same way. Chunks are capped at
//           10MB (the size OpenList serves). The probe (plain GET, no
//           Range) and transcoding still use a 302. Requires
//           binary-body-mode=true on the script (in the plugin) so the
//           video bytes pass through uncorrupted.
//   2.5.0 - Credentials move to the Loon plugin settings: new arguments
//           "TV Token" (access_token|refresh_token) and "网页 Cookie".
//           The Rex WebDAV password can now be anything; the plugin
//           arguments take priority, the Rex password is only a fallback.
//   2.4.3 - The packet captures prove option 3 (UA change) cannot work:
//           the TV download URL is throttled by the URL itself (its
//           signed parameters mark it as a TV download), not by the
//           User-Agent. The captures show Rex fetching the TV URL
//           (dl-c-zb-u, abt=4_0_) and getting 200/206 with the file
//           cached (X-Cache HIT) yet still slow. So the web API path
//           is restored: OFF mode tries the web download URL first
//           (fast, original — same as the Quark App and OpenList) and
//           falls back to the TV URL. The web URL needs a Cookie,
//           injected by rex-quark-cdn-headers.js. Also removed the
//           DIRECT rule for drive.quark.cn (it may let CDN requests
//           bypass Loon's script engine) and set requires-body=false
//           on the header script so it runs on plain GET requests.
//   2.4.2 - Option 3 for the 100KB/s original-quality throttle: TV only,
//           no web Cookie. The TV download URL is now returned as plain
//           HTTP so Loon can intercept it and rewrite the User-Agent to
//           Quark's own UA (rex-quark-cdn-headers.js) without MITM.
//           The web API / web Cookie path is removed entirely.
//   2.4.1 - The web API URL is now returned as plain HTTP (downgraded
//           from HTTPS) so Loon can intercept the CDN request and
//           inject the Cookie WITHOUT MITM. v2.4.0 returned HTTPS, but
//           the packet capture showed Rex still sending its own UA with
//           no Cookie (412) — the MITM header script never ran, so
//           MITM was not actually intercepting. Plain HTTP needs no
//           certificate setup.
//   2.4.0 - MITM fix for the 100KB/s original-quality throttle: when
//           transcoding is OFF, playback now tries the web API download
//           URL first (FAST, original — the Quark App / OpenList URL)
//           and falls back to the TV download URL (original, slow).
//           The web URL works because Loon (MITM) injects the Cookie
//           into the CDN request via rex-quark-cdn-headers.js; without
//           a stored Cookie the TV download is used directly. Requires
//           MITM for *.drive.quark.cn and a stored web Cookie.
//   2.3.1 - Transcode quality is now selectable in Loon: the plugin
//           has a "转码清晰度" dropdown (自动最高/4k/2k/super/high/
//           normal/low, default 自动最高). Choosing one uses that
//           resolution when available, otherwise the highest available.
//           Default remains the highest available quality.
//   2.3.0 - Loon transcode switch: the plugin now exposes a "转码播放"
//           switch ([Argument], default ON). ON = TV streaming at the
//           highest available quality (fast); OFF = original file via
//           TV download (slow, ~100KB/s). The switch value arrives as
//           $argument.transcode; if unavailable, a stored preference
//           (qv:transcode) is used; default is ON.
//   2.2.4 - Transcoding quality: the streaming API returns one URL per
//           resolution (low/normal/high/super/2k/4k). The script now
//           picks the highest available quality (4k > 2k > super > high
//           > normal > low) that is actually playable, instead of the
//           first entry. If a specific quality is wanted, it can be
//           pinned by changing the preference here.
//   2.2.3 - /dav subfolders work correctly: /dav/子文件夹 mounts that
//           folder. The "/dav" prefix is now skipped during path
//           resolution but kept in PROPFIND hrefs, so the hrefs match
//           the URL Rex actually mounted (previously hrefs dropped the
//           prefix, which could confuse Rex when mounting a subfolder).
//   2.2.2 - Support a /dav base path: Rex can mount either
//           http://rex-dav.quark.cn or http://rex-dav.quark.cn/dav.
//           A leading "/dav" segment is stripped, so both map to the
//           Quark root. Change DAV_PREFIX to use a different base path.
//   2.2.1 - Anti-rate-limit for scraping (刮削防封控): the walk now
//           fetches at most 5 folders at a time (was 10) with a 150ms
//           pause between batches, and backs off 3s if most of a batch
//           fails (Quark rate-limiting). Per-folder listings are cached
//           for 10 minutes, so a re-scrape within 10 minutes barely
//           touches Quark. Playback is unchanged (TV streaming first).
//   2.2.0 - Playback now uses the TV 'streaming' URL first (transcoded,
//           FAST, reliable via 302) and falls back to the TV 'download'
//           URL (original, reliable but ~100KB/s). The web API download
//           URL is dropped: it needs a Cookie header Rex does not reliably
//           send on a 302, so it fails with 412 (verified in packet
//           captures). No Cookie is needed anymore; the password is just
//           the TV token "<access>|<refresh>". Listing still uses the TV
//           API.
//   2.1.1 - Fix web API playback failing with 412: the CDN returns 412
//           over plain HTTP (the Cookie is only sent over HTTPS). Force
//           the web download URL to HTTPS. An HTTPS fetch with the Cookie
//           returns 200 with the video.
//   2.1.0 - Fast playback via the web API (like the Quark App and
//           OpenList). The TV API download URL is throttled to ~100KB/s,
//           while the web API download URL is fast. Playback now tries
//           the web API first (needs a Cookie) and falls back to the TV
//           API. Password format: "<access>|<refresh>|<Cookie>" — paste
//           the TV token plus the Quark web Cookie into Rex's WebDAV
//           password. Without a Cookie, playback still works via the TV
//           API (slow). Listing still uses the TV API.
//   2.0.3 - Fix "设备数超限" (errno 32009): the QR-login device id
//           (3ff1e90...) is REJECTED by the TV API even though the user
//           scanned that QR code — the account's 2 TV-device slots are
//           already taken by other ids. Use the device id that the API
//           actually accepts (356fd4fc..., verified live for both list
//           and download). A random device id also fails (new device).
//   2.0.2 - Fix "设备数超限" (errno 32009): the script generated a random
//           device id on first run, which Quark counts as a NEW TV device
//           and exceeds the 2-device TV limit. Now it uses the QR-login
//           device id (the device the user actually scanned with) and
//           resets any stale random id stored by v2.0.0/v2.0.1. A 3-part
//           password "<access>|<refresh>|<device_id>" still overrides it
//           after a fresh QR login.
//   2.0.1 - Fix HTTP 500 on every request: Loon's JavaScriptCore has no
//           `URL` / URLSearchParams globals, so `new URL()` in tvRequest
//           threw before any API call. Build the TV API URL by string
//           concatenation + encodeURIComponent instead.
//   2.0.0 - Switched from the Quark web API to the Quark TV API.
//           The web API could not play in Rex through Loon: a request
//           rewrite fails immediately in Loon, and a 302 makes Rex fetch
//           the CDN URL without the cookie (the web CDN requires it).
//           The TV API returns an original-file download URL that works
//           as a plain 302 (verified: HEAD returns 200 with the full
//           file size, no auth headers needed) and has no download size
//           limit, so large files play in original quality, not a
//           transcoded stream. Auth is a TV access_token + refresh_token
//           from a QR login (scan with the Quark App); paste them as the
//           WebDAV password as "<access_token>|<refresh_token>". The
//           script stores them in $persistentStore and refreshes the
//           access token automatically when it expires.
//   1.3.0 - Playback headers copied from OpenList's quark driver.
//   1.2.0 - GET/HEAD returned a 302 redirect to Quark's signed URL.
//   1.1.0 - GET rewrite keeps Rex's original headers and adds Referer.
//   1.0.0 - First version (web API; large files fall back to video-play).
// Loon http-request script: Quark drive as a read-only WebDAV server for Rex.
// Rex adds a WebDAV source at http://rex-dav.quark.cn (any username,
// password = TV token "<access_token>|<refresh_token>"). Loon intercepts
// those requests and this script answers them by calling Quark's TV API
// (open-api-drive.quark.cn), the same API quarkDav used.
//
// No MITM is needed: the fake host is plain http, and the Quark API calls
// are made by Loon's $httpClient directly. Playback is a 302 redirect to
// the TV download URL (original file, no size limit).
//
// Read-only: OPTIONS / PROPFIND / GET / HEAD only. Everything else -> 405.

(function () {
  'use strict';

  // ---------- config ----------
  var CACHE_TTL_MS = 10 * 60 * 1000;          // listing cache TTL (10 min)
  var CACHE_PREFIX = 'qv:cache:';
  var DL_URL_PREFIX = 'qv:dl:';               // download-URL cache key prefix (persistent store)
  var DL_URL_TTL_MS = 5 * 60 * 1000;           // download-URL cache TTL (5 min; the signed URL lives much longer)
  var TV_AT_KEY = 'qv:tv:at';                 // TV access token
  var TV_RT_KEY = 'qv:tv:rt';                 // TV refresh token
  var TV_SEED_KEY = 'qv:tv:seed';             // fingerprint of the argument TV token last seeded from
  var TV_PW_SEED_KEY = 'qv:tv:pwseed';        // fingerprint of the Rex-password TV token last seeded from
  var TV_DEV_KEY = 'qv:tv:dev';               // TV device id (random, per install)
  var WEB_COOKIE_KEY = 'qv:web:cookie';       // Quark web Cookie (for fast playback)
  var WEB_COOKIE_SEED_KEY = 'qv:web:cookie:seed'; // fingerprint of the argument Cookie last seeded from
  var NOTIFY_KEY = 'qv:notify401:';
  var NOTIFY_THROTTLE_MS = 60 * 60 * 1000;   // notify about an expired token at most once an hour
  var MAX_ENTRIES = 10000;                    // cap for Depth: infinity responses
  var MAX_DEPTH = 20;                         // cap for Depth: infinity walk
  var WALK_DEADLINE_MS = 40000;               // stop starting new folder fetches after this
  var WALK_CONCURRENCY = 5;                    // max parallel folder listings (gentler on Quark)
  var WALK_BATCH_DELAY_MS = 150;               // pause between batches so scraping does not hammer Quark
  var WALK_BACKOFF_MS = 3000;                  // pause when a batch mostly fails (rate limit)
  var HTTP_TIMEOUT_MS = 8000;

  // Quark TV API identity (same values quarkDav used).
  var TV_API = 'https://open-api-drive.quark.cn';
  var TV_CODE_API = 'http://api.extscreen.com/quarkdrive';
  var TV_CLIENT_ID = 'd3194e61504e493eb6222857bccfed94';
  var TV_SIGN_KEY = 'kw2dvtd7p4t3pjl2d9ed9yc8yej8kw2d';
  var TV_APP_VER = '1.5.6';
  var TV_CHANNEL = 'CP';
  // Device id the TV API actually accepts (verified live 2026-12-10).
  // The QR-login device id (3ff1e90...) is REJECTED with errno 32009
  // "设备数超限" — the account's 2 TV-device slots are already taken by
  // other ids. A random device id also fails (it registers as a NEW
  // device). The device id is not a secret (it is sent in plain text in
  // every API request URL); the access/refresh tokens are the credentials
  // and stay in $persistentStore, never in this file.
  var TV_DEVICE_ID = '356fd4fcb7898812e93034ca1db5c402';

  // Quark web API (same values OpenList's quark_uc driver uses). The web
  // download URL is FAST (like the Quark App and OpenList), while the TV
  // API download URL is throttled to ~100KB/s. The throttle is tied to
  // the TV URL itself (its signed parameters mark it as a TV download),
  // NOT to the User-Agent — changing the UA on the TV URL does not
  // help (verified: v2.4.2 still slow). So the fast original-quality
  // path is the web API, which needs a Cookie.
  var WEB_API = 'https://drive.quark.cn';
  var WEB_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) quark-cloud-drive/2.5.20 Chrome/100.0.4896.160 Electron/18.3.5.4-b478491100 Safari/537.36 Channel/pckk_other_ch';
  var WEB_REFERER = 'https://pan.quark.cn';
  var WEB_COOKIE = '';
  var TV_DEVICE = {
    deviceBrand: 'Xiaomi', platform: 'tv', deviceName: 'M2004J7AC',
    deviceModel: 'M2004J7AC', buildDevice: 'M2004J7AC', buildProduct: 'M2004J7AC',
    deviceGpu: 'Adreno (TM) 550', activityRect: '{}',
    userAgent: 'Mozilla/5.0 (Linux; U; Android 13; zh-cn; M2004J7AC Build/UKQ1.231108.001) AppleWebKit/533.1 (KHTML, like Gecko) Mobile Safari/533.1'
  };

  // Current TV auth for this run (set in handle()).
  var TV_AT = null;   // access token
  var TV_RT = null;   // refresh token
  var TV_DEV = null;  // device id

  // ---------- small helpers ----------
  function log() {
    try { console.log.apply(console, arguments); } catch (e) {}
  }
  function sleep(ms) {
    return new Promise(function (resolve) { setTimeout(resolve, ms); });
  }
  function fail(status, message, extraHeaders) {
    var headers = { 'Content-Type': 'text/plain; charset=utf-8' };
    if (extraHeaders) {
      for (var k in extraHeaders) headers[k] = extraHeaders[k];
    }
    $done({ response: { status: status, headers: headers, body: message } });
  }
  function respond(status, headers, body) {
    $done({ response: { status: status, headers: headers, body: body } });
  }
  function safeJson(text) {
    try { return JSON.parse(text); } catch (e) { return null; }
  }
  function headerValue(headers, name) {
    if (!headers) return null;
    var lower = String(name).toLowerCase();
    for (var k in headers) {
      if (String(k).toLowerCase() === lower) return headers[k];
    }
    return null;
  }

  // ---------- UTF-8 encode (Loon has no TextEncoder) ----------
  function utf8Bytes(str) {
    var s = String(str);
    var out = [];
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i);
      if (c < 0x80) out.push(c);
      else if (c < 0x800) { out.push(0xc0 | (c >> 6)); out.push(0x80 | (c & 0x3f)); }
      else if (c < 0xd800 || c >= 0xe000) {
        out.push(0xe0 | (c >> 12)); out.push(0x80 | ((c >> 6) & 0x3f)); out.push(0x80 | (c & 0x3f));
      } else {
        i++;
        var c2 = s.charCodeAt(i);
        var cp = 0x10000 + (((c & 0x3ff) << 10) | (c2 & 0x3ff));
        out.push(0xf0 | (cp >> 18)); out.push(0x80 | ((cp >> 12) & 0x3f));
        out.push(0x80 | ((cp >> 6) & 0x3f)); out.push(0x80 | (cp & 0x3f));
      }
    }
    return out;
  }
  function bytesToHex(bytes) {
    var out = '';
    for (var i = 0; i < bytes.length; i++) out += ('0' + (bytes[i] & 0xff).toString(16)).slice(-2);
    return out;
  }
  function randomHex(byteLen) {
    var out = '';
    var chars = '0123456789abcdef';
    for (var i = 0; i < byteLen * 2; i++) out += chars.charAt(Math.floor(Math.random() * 16));
    return out;
  }

  // ---------- MD5 (pure JS; Loon has no crypto) ----------
  // Needed by the Quark TV signature (req_id = md5(deviceID + timestamp)).
  // Standard implementation, verified against Node's crypto.
  var MD5_S = [
    7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
    5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
    4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
    6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21
  ];
  var MD5_K = [];
  for (var _i = 0; _i < 64; _i++) MD5_K.push(Math.floor(Math.abs(Math.sin(_i + 1)) * 4294967296));
  function md5Hex(str) {
    var src = utf8Bytes(str);
    var len = src.length;
    var total = Math.ceil((len + 9) / 64) * 64;
    var buf = new Array(total);
    for (var i = 0; i < total; i++) buf[i] = 0;
    for (var j = 0; j < len; j++) buf[j] = src[j];
    buf[len] = 0x80;
    var bitLen = len * 8;
    // little-endian 64-bit length at the end
    buf[total - 8] = bitLen & 0xff; buf[total - 7] = (bitLen >>> 8) & 0xff;
    buf[total - 6] = (bitLen >>> 16) & 0xff; buf[total - 5] = (bitLen >>> 24) & 0xff;
    var hi = Math.floor(bitLen / 4294967296);
    buf[total - 4] = hi & 0xff; buf[total - 3] = (hi >>> 8) & 0xff;
    buf[total - 2] = (hi >>> 16) & 0xff; buf[total - 1] = (hi >>> 24) & 0xff;
    function rotl(x, n) { return ((x << n) | (x >>> (32 - n))) >>> 0; }
    function add32(a, b) { return (a + b) >>> 0; }
    var a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;
    for (var off = 0; off < total; off += 64) {
      var m = new Array(16);
      for (var k = 0; k < 16; k++) {
        m[k] = (buf[off + k * 4] | (buf[off + k * 4 + 1] << 8) | (buf[off + k * 4 + 2] << 16) | (buf[off + k * 4 + 3] << 24)) >>> 0;
      }
      var A = a0, B = b0, C = c0, D = d0;
      for (var t = 0; t < 64; t++) {
        var F, g;
        if (t < 16) { F = (B & C) | ((~B) & D); g = t; }
        else if (t < 32) { F = (D & B) | ((~D) & C); g = (5 * t + 1) % 16; }
        else if (t < 48) { F = B ^ C ^ D; g = (3 * t + 5) % 16; }
        else { F = C ^ (B | (~D)); g = (7 * t) % 16; }
        F = add32(add32(add32(F, A), MD5_K[t]), m[g]);
        A = D; D = C; C = B;
        B = add32(B, rotl(F, MD5_S[t]));
      }
      a0 = add32(a0, A); b0 = add32(b0, B); c0 = add32(c0, C); d0 = add32(d0, D);
    }
    function wHex(w) {
      return bytesToHex([(w & 0xff), (w >>> 8) & 0xff, (w >>> 16) & 0xff, (w >>> 24) & 0xff]);
    }
    return wHex(a0) + wHex(b0) + wHex(c0) + wHex(d0);
  }

  // ---------- SHA-256 (pure JS; Loon has no Web Crypto) ----------
  // Needed by the Quark TV signature (x-pan-token). Standard FIPS 180-4,
  // verified against Node's crypto.
  function sha256Hex(str) {
    var K = [
      0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
      0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
      0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
      0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
      0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
      0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
      0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
      0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
    ];
    function rotr(x, n) { return (x >>> n) | (x << (32 - n)); }
    function add32(a, b) { return (a + b) >>> 0; }
    var bytes = utf8Bytes(str);
    var bitLen = bytes.length * 8;
    bytes.push(0x80);
    while (bytes.length % 64 !== 56) bytes.push(0);
    var hi = Math.floor(bitLen / 4294967296);
    var lo = bitLen >>> 0;
    bytes.push((hi >>> 24) & 0xff, (hi >>> 16) & 0xff, (hi >>> 8) & 0xff, hi & 0xff);
    bytes.push((lo >>> 24) & 0xff, (lo >>> 16) & 0xff, (lo >>> 8) & 0xff, lo & 0xff);
    var h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
    var h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
    for (var off = 0; off < bytes.length; off += 64) {
      var w = new Array(64);
      for (var t = 0; t < 16; t++) {
        w[t] = (bytes[off + t * 4] << 24) | (bytes[off + t * 4 + 1] << 16) | (bytes[off + t * 4 + 2] << 8) | bytes[off + t * 4 + 3];
      }
      for (var t2 = 16; t2 < 64; t2++) {
        var s0 = rotr(w[t2 - 15], 7) ^ rotr(w[t2 - 15], 18) ^ (w[t2 - 15] >>> 3);
        var s1 = rotr(w[t2 - 2], 17) ^ rotr(w[t2 - 2], 19) ^ (w[t2 - 2] >>> 10);
        w[t2] = add32(add32(add32(w[t2 - 16], s0), w[t2 - 7]), s1);
      }
      var a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
      for (var t3 = 0; t3 < 64; t3++) {
        var S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
        var ch = (e & f) ^ ((~e) & g);
        var temp1 = add32(add32(add32(add32(h, S1), ch), K[t3]), w[t3]);
        var S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
        var maj = (a & b) ^ (a & c) ^ (b & c);
        var temp2 = add32(S0, maj);
        h = g; g = f; f = e; e = add32(d, temp1); d = c; c = b; b = a; a = add32(temp1, temp2);
      }
      h0 = add32(h0, a); h1 = add32(h1, b); h2 = add32(h2, c); h3 = add32(h3, d);
      h4 = add32(h4, e); h5 = add32(h5, f); h6 = add32(h6, g); h7 = add32(h7, h);
    }
    function hex(n) { return ('00000000' + (n >>> 0).toString(16)).slice(-8); }
    return hex(h0) + hex(h1) + hex(h2) + hex(h3) + hex(h4) + hex(h5) + hex(h6) + hex(h7);
  }

  // ---------- base64 decode (pure JS; Loon has no atob) ----------
  var B64CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  function b64decode(input) {
    var s = String(input).replace(/[^A-Za-z0-9+\/=]/g, '');
    var out = '';
    for (var i = 0; i < s.length; i += 4) {
      var c0 = s.charAt(i), c1 = s.charAt(i + 1), c2 = s.charAt(i + 2), c3 = s.charAt(i + 3);
      var e0 = B64CHARS.indexOf(c0), e1 = B64CHARS.indexOf(c1);
      var e2 = c2 === '=' ? 0 : B64CHARS.indexOf(c2);
      var e3 = c3 === '=' ? 0 : B64CHARS.indexOf(c3);
      out += String.fromCharCode((e0 << 2) | (e1 >> 4));
      if (c2 !== '=') out += String.fromCharCode(((e1 & 15) << 4) | (e2 >> 2));
      if (c3 !== '=') out += String.fromCharCode(((e2 & 3) << 6) | e3);
    }
    return out;
  }

  // ---------- TV token storage ----------
  function storeRead(key) {
    try { return $persistentStore.read(key) || null; } catch (e) { return null; }
  }
  function storeWrite(key, v) {
    try { $persistentStore.write(v, key); } catch (e) {}
  }

  // ---------- web Cookie __puus rotation ----------
  // Quark rotates the __puus value inside the web Cookie: API
  // responses carry a fresh __puus in Set-Cookie and the old value
  // stops working for file/download. OpenList tracks this by
  // writing the new value back; a static pasted Cookie goes stale
  // at the first rotation, original quality then falls back to the
  // throttled TV URL and looks unplayable (worked yesterday, broken
  // today, Cookie "unchanged"). So keep an effective Cookie in
  // $persistentStore: seed it from the plugin argument only when
  // the argument changes (user pasted a fresh one), and merge
  // __puus rotations from API responses into it.
  function cookieFingerprint(s) {
    var h = 5381;
    s = String(s || '');
    for (var i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
    return String(h) + ':' + s.length;
  }
  // Expiry (ms) from a JWT access token's exp claim, or 0 if unknown.
  function jwtExpMs(token) {
    try {
      var seg = String(token || '').split('.')[1];
      if (!seg) return 0;
      seg = seg.replace(/-/g, '+').replace(/_/g, '/');
      while (seg.length % 4) seg += '=';
      var payload = JSON.parse(b64decode(seg));
      return payload && payload.exp ? payload.exp * 1000 : 0;
    } catch (e) { return 0; }
  }
  // Merge a rotated __puus from response Set-Cookie headers into
  // WEB_COOKIE and persist it. Returns true if the value changed.
  function capturePuusRotation(headers) {
    try {
      var sc = headerValue(headers, 'set-cookie');
      if (!sc) return false;
      var list = Array.isArray(sc) ? sc : [sc];
      var fresh = null;
      for (var i = 0; i < list.length; i++) {
        var m = /(?:^|[,;]\s*)__puus=([^;,]+)/.exec(String(list[i]));
        if (m && m[1]) fresh = m[1].trim();
      }
      if (!fresh) return false;
      var parts = String(WEB_COOKIE || '').split(';');
      var found = false, changed = false;
      for (var j = 0; j < parts.length; j++) {
        var seg = parts[j].trim();
        if (seg.indexOf('__puus=') === 0) {
          found = true;
          if (seg.slice(7) !== fresh) { parts[j] = '__puus=' + fresh; changed = true; }
        }
      }
      if (!found) { parts.push('__puus=' + fresh); changed = true; }
      if (changed) {
        WEB_COOKIE = parts.map(function (p) { return p.trim(); }).filter(Boolean).join('; ');
        storeWrite(WEB_COOKIE_KEY, WEB_COOKIE);
      }
      return changed;
    } catch (e) { return false; }
  }
  function notifyOnce401() {
    try {
      var last = parseInt(storeRead(NOTIFY_KEY) || '0', 10) || 0;
      if (Date.now() - last < NOTIFY_THROTTLE_MS) return;
      storeWrite(NOTIFY_KEY, String(Date.now()));
      $notification.post('夸克网盘Rex挂载', 'TV 登录已过期', '请重新扫码登录，把新的 token 粘贴到 Loon 插件设置的 TV Token 里。');
    } catch (e) {}
  }

  function authError() {
    var e = new Error('Quark TV token expired');
    e.isAuth = true;
    return e;
  }

  // ---------- $httpClient promise wrapper ----------
  function httpReq(method, opts) {
    return new Promise(function (resolve, reject) {
      try {
        // Call as a method (not a detached function) so `this` stays bound.
        $httpClient[method](opts, function (err, resp, data) {
          if (err) { reject(new Error(String(err))); return; }
          resolve({ status: resp ? resp.status : 0, headers: (resp && resp.headers) || {}, body: data });
        });
      } catch (e) { reject(e); }
    });
  }

  // ---------- Quark TV API ----------
  // Request signing (same as quarkDav): req_id = md5(deviceID + ts),
  // x-pan-token = sha256(method + '&' + pathname + '&' + ts + '&' + signKey).
  function tvSign(method, pathname) {
    var ts = String(Date.now());
    var reqID = md5Hex(TV_DEV + ts);
    var token = sha256Hex(method + '&' + pathname + '&' + ts + '&' + TV_SIGN_KEY);
    return { ts: ts, reqID: reqID, token: token };
  }

  function tvQuery(params) {
    var q = {
      req_id: '', access_token: TV_AT || '', app_ver: TV_APP_VER, device_id: TV_DEV,
      device_brand: TV_DEVICE.deviceBrand, platform: TV_DEVICE.platform,
      device_name: TV_DEVICE.deviceName, device_model: TV_DEVICE.deviceModel,
      build_device: TV_DEVICE.buildDevice, build_product: TV_DEVICE.buildProduct,
      device_gpu: TV_DEVICE.deviceGpu, activity_rect: TV_DEVICE.activityRect,
      channel: TV_CHANNEL
    };
    for (var k in params) q[k] = params[k];
    return q;
  }

  async function tvRequest(method, pathname, params, isRetry) {
    var sig = tvSign(method, pathname);
    var q = tvQuery(params);
    q.req_id = sig.reqID;
    // Build the URL by string concatenation: Loon's JavaScriptCore has no
    // `URL` / URLSearchParams globals, so `new URL()` throws (HTTP 500).
    var parts = [];
    for (var k in q) parts.push(encodeURIComponent(k) + '=' + encodeURIComponent(q[k]));
    var url = TV_API + pathname + '?' + parts.join('&');
    var r = await httpReq('get', {
      url: url,
      headers: {
        'Accept': 'application/json, text/plain, */*',
        'User-Agent': TV_DEVICE.userAgent,
        'x-pan-tm': sig.ts,
        'x-pan-token': sig.token,
        'x-pan-client-id': TV_CLIENT_ID
      },
      timeout: HTTP_TIMEOUT_MS
    });
    var j = safeJson(r.body);
    if (j && j.status === -1 && (j.errno === 10001 || j.errno === 11001 || j.errno === 0 ||
        /token/i.test(String(j.error_info || '')))) {
      // Token expired: refresh once and retry. (errno 10001/11001 = token
      // invalid; some responses use errno 0 with status -1 for the same.)
      if (isRetry) throw authError();
      var ok = await tvRefresh();
      if (!ok) throw authError();
      return tvRequest(method, pathname, params, true);
    }
    if (r.status === 401) throw authError();
    if (j && (j.status >= 400 || (j.errno !== undefined && j.errno !== 0))) {
      throw new Error(j.error_info || ('Quark TV error status=' + j.status + ' errno=' + j.errno));
    }
    return j;
  }

  // Refresh the access token with the refresh token (extscreen endpoint).
  async function tvRefresh() {
    if (!TV_RT) return false;
    try {
      var sig = tvSign('POST', '/token');
      var body = {
        req_id: sig.reqID, app_ver: TV_APP_VER, device_id: TV_DEV,
        device_brand: TV_DEVICE.deviceBrand, platform: TV_DEVICE.platform,
        device_name: TV_DEVICE.deviceName, device_model: TV_DEVICE.deviceModel,
        build_device: TV_DEVICE.buildDevice, build_product: TV_DEVICE.buildProduct,
        device_gpu: TV_DEVICE.deviceGpu, activity_rect: TV_DEVICE.activityRect,
        channel: TV_CHANNEL, refresh_token: TV_RT
      };
      var r = await httpReq('post', {
        url: TV_CODE_API + '/token',
        headers: { 'Content-Type': 'application/json', 'User-Agent': TV_DEVICE.userAgent },
        body: JSON.stringify(body),
        timeout: HTTP_TIMEOUT_MS
      });
      var j = safeJson(r.body);
      var d = j && j.data;
      if (!j || j.code !== 200 || !d || d.status === -1 || d.errno || !d.access_token) return false;
      TV_AT = d.access_token;
      storeWrite(TV_AT_KEY, TV_AT);
      if (d.refresh_token) { TV_RT = d.refresh_token; storeWrite(TV_RT_KEY, TV_RT); }
      return true;
    } catch (e) { return false; }
  }

  // TV API file fields: filename, size, file_type ("0" folder / "1" file),
  // isdir (1 folder), updated_at / created_at in milliseconds.
  function normalizeItem(e) {
    var t = 0;
    var v = e.updated_at || e.created_at || null;
    if (v !== null && v !== undefined && v !== '') {
      var ms = (typeof v === 'number') ? (v < 1000000000000 ? v * 1000 : v) : Date.parse(String(v));
      if (!isNaN(ms)) t = ms;
    }
    var isDir = e.isdir === 1 || e.isdir === '1' || e.file_type === '0' || e.file_type === 0;
    return {
      f: String(e.fid),
      n: String(e.filename || e.file_name || ''),
      d: isDir ? 1 : 0,
      s: e.size ? parseInt(e.size, 10) || 0 : 0,
      t: t
    };
  }

  async function tvList(fid) {
    var items = [];
    var page = 0;
    var total = null;
    while (true) {
      var j = await tvRequest('GET', '/file', {
        method: 'list', parent_fid: String(fid), order_by: '3', desc: '1',
        category: '', source: '', ex_source: '', list_all: '0',
        page_size: '100', page_index: String(page)
      });
      var files = (j && j.data && j.data.files) || [];
      for (var i = 0; i < files.length; i++) items.push(normalizeItem(files[i]));
      if (total === null) total = (j && j.data && j.data.total_count) || 0;
      if (files.length === 0 || items.length >= total) break;
      page++;
    }
    return items;
  }

  // TV streaming URL (transcoded, FAST). The TV API 'streaming' method
  // returns a video_info list with one entry per resolution
  // (low/normal/high/super/2k/4k). If a specific quality is chosen in
  // the Loon plugin settings, use that resolution when available;
  // otherwise use the highest available quality (4k > 2k > super >
  // high > normal > low), skipping entries that are not playable.
  var STREAM_QUALITY = { '4k': 6, '2k': 5, 'super': 4, 'high': 3, 'normal': 2, 'low': 1 };
  async function tvStreaming(fid) {
    var j = await tvRequest('GET', '/file', {
      method: 'streaming', group_by: 'source', fid: String(fid),
      resolution: 'low,normal,high,super,2k,4k', support: 'dolby_vision'
    });
    var infos = (j && j.data && j.data.video_info) || [];
    var want = preferredQuality();
    var best = null, bestRank = -1, bestSize = -1;
    for (var i = 0; i < infos.length; i++) {
      var v = infos[i];
      if (!v || !v.url) continue;
      if (v.accessable === 0) continue; // not playable
      var rank = STREAM_QUALITY[String(v.resolution || '').toLowerCase()] || 0;
      var size = (typeof v.size === 'number') ? v.size : -1;
      // Exact match for a chosen quality wins immediately.
      if (want !== 'auto' && String(v.resolution || '').toLowerCase() === want) return v.url;
      if (rank > bestRank || (rank === bestRank && size > bestSize)) {
        best = v.url; bestRank = rank; bestSize = size;
      }
    }
    if (best) return best;
    for (var k = 0; k < infos.length; k++) {
      if (infos[k] && infos[k].url) return infos[k].url;
    }
    return null;
  }

  // Original-file download URL (no size limit, unlike the web API).
  // Downgraded to plain HTTP so Loon can intercept the CDN request
  // and rewrite the User-Agent to Quark's own UA without MITM.
  // The CDN throttles the TV download to ~100KB/s for non-Quark
  // clients; using Quark's UA may avoid that throttle. If the CDN
  // ever requires HTTPS, this will fail and the caller falls back
  // (there is no fallback for the original file itself).
  async function tvDownload(fid) {
    var j = await tvRequest('GET', '/file', {
      method: 'download', group_by: 'source', fid: String(fid),
      resolution: 'low,normal,high,super,2k,4k', support: 'dolby_vision'
    });
    var url = j && j.data && j.data.download_url;
    if (!url) return null;
    if (url.indexOf('https://') === 0) url = 'http://' + url.slice(8);
    return url;
  }

  // Web API download URL (FAST, like the Quark App and OpenList). Needs a
  // Cookie. Returns null on any failure (e.g. size limit code 23018, or
  // an expired Cookie) so the caller can fall back to the TV API.
  // The returned URL is a signed URL; Rex follows the 302 to it directly.
  // Downgrade to HTTP: Loon can intercept plain-HTTP CDN requests and
  // inject the Cookie without MITM. The CDN returns 412 when the Cookie
  // is missing, so the Cookie (added by rex-quark-cdn-headers.js) is
  // what matters, not the scheme.
  async function webDownload(fid) {
    if (!WEB_COOKIE) return null;
    // Cache the download URL in $persistentStore so each video
    // chunk does NOT need its own API round trip. Without this,
    // every 2MB chunk pays a full API call first, and the player
    // outruns the buffer — playback stutters. The URL is cached
    // 5 minutes per file (the signed URL lives much longer).
    // NOTE: this cache was in v2.11.6 and removed in v2.11.7 on
    // suspicion it slowed startup; the slow startup turned out
    // to be the Trakt script (4.94s), not this cache.
    var now = Date.now();
    try {
      var raw = storeRead(DL_URL_PREFIX + String(fid));
      if (raw) {
        var c = JSON.parse(raw);
        if (c && c.url && (now - c.t) < DL_URL_TTL_MS) return c.url;
      }
    } catch (e) {}
    // Two attempts: if the first fails but the response rotated
    // __puus (stale pasted Cookie), retry once with the fresh value
    // so playback self-heals without re-pasting the Cookie.
    for (var attempt = 0; attempt < 2; attempt++) {
      try {
        var r = await httpReq('post', {
          url: WEB_API + '/1/clouddrive/file/download?pr=ucpro&fr=pc',
          headers: {
            'Cookie': WEB_COOKIE,
            'Referer': WEB_REFERER,
            'User-Agent': WEB_UA,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({ fids: [String(fid)] }),
          timeout: HTTP_TIMEOUT_MS
        });
        var rotated = capturePuusRotation(r.headers);
        var j = safeJson(r.body);
        var url = j && j.data && j.data[0] && j.data[0].download_url;
        if (url) {
          if (url.indexOf('https://') === 0) url = 'http://' + url.slice(8);
          storeWrite(DL_URL_PREFIX + String(fid), JSON.stringify({ url: url, t: now }));
          return url;
        }
        if (!rotated) return null;
        // __puus just rotated; loop to retry with the fresh Cookie.
      } catch (e) { return null; }
    }
    return null;
  }

  // ---------- listing cache ----------
  function cacheKey(fid) { return CACHE_PREFIX + fid; }
  function readCache(fid) {
    try {
      var raw = storeRead(cacheKey(fid));
      if (!raw) return null;
      var c = JSON.parse(raw);
      if (!c || !c.items || !c.t || (Date.now() - c.t) > CACHE_TTL_MS) return null;
      return c.items;
    } catch (e) { return null; }
  }
  function writeCache(fid, items) {
    try { storeWrite(cacheKey(fid), JSON.stringify({ t: Date.now(), items: items })); } catch (e) {}
  }
  async function getListing(fid) {
    var cached = readCache(fid);
    if (cached) return cached;
    var items = await tvList(fid);
    writeCache(fid, items);
    return items;
  }

  // ---------- path resolution ----------
  // Optional base path: Rex can mount either http://rex-dav.quark.cn
  // or http://rex-dav.quark.cn/dav (and any subfolder under either,
  // e.g. /dav/子文件夹). A leading "/dav" segment is skipped when
  // resolving the Quark path, but it is kept in the segments so the
  // PROPFIND hrefs match the URL Rex actually mounted. Change
  // DAV_PREFIX to use a different base path.
  var DAV_PREFIX = 'dav';
  function parsePath(path) {
    var p = String(path || '').split('?')[0].split('#')[0];
    var segs = p.split('/').filter(function (s) { return s.length > 0; });
    return segs.map(function (s) {
      try { return decodeURIComponent(s); } catch (e) { return s; }
    });
  }

  async function resolvePath(pathSegs) {
    var segs = pathSegs;
    if (segs.length > 0 && segs[0] === DAV_PREFIX) segs = segs.slice(1);
    var curFid = '0';
    var cur = { f: '0', n: '', d: 1, s: 0, t: 0 };
    for (var i = 0; i < segs.length; i++) {
      var items = await getListing(curFid);
      var found = null;
      for (var j = 0; j < items.length; j++) {
        if (items[j].n === segs[i]) { found = items[j]; break; }
      }
      if (!found) return null;
      cur = found;
      curFid = found.f;
    }
    return { fid: curFid, item: cur };
  }

  // ---------- WebDAV XML ----------
  function escXml(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
  }
  function hrefFor(pathSegs, isDir) {
    var p = '/' + pathSegs.map(function (s) { return encodeURIComponent(s); }).join('/');
    if (isDir && p.charAt(p.length - 1) !== '/') p += '/';
    return p;
  }
  function guessType(name) {
    var m = /\.([A-Za-z0-9]+)$/.exec(name || '');
    var ext = m ? m[1].toLowerCase() : '';
    var map = {
      mp4: 'video/mp4', mkv: 'video/x-matroska', mov: 'video/quicktime',
      avi: 'video/x-msvideo', wmv: 'video/x-ms-wmv', flv: 'video/x-flv',
      webm: 'video/webm', m4v: 'video/mp4', ts: 'video/mp2t', m2ts: 'video/mp2t',
      rmvb: 'application/vnd.rn-realmedia', rm: 'application/vnd.rn-realmedia',
      mp3: 'audio/mpeg', flac: 'audio/flac', aac: 'audio/aac', wav: 'audio/wav',
      jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp',
      srt: 'text/plain', ass: 'text/plain', ssa: 'text/plain', vtt: 'text/vtt',
      txt: 'text/plain', pdf: 'application/pdf', zip: 'application/zip'
    };
    return map[ext] || 'application/octet-stream';
  }
  function buildMultistatus(entries) {
    var out = ['<?xml version="1.0" encoding="utf-8" ?>', '<D:multistatus xmlns:D="DAV:">'];
    for (var i = 0; i < entries.length; i++) {
      var e = entries[i];
      var isDir = e.item.d === 1;
      var name = e.path.length ? e.path[e.path.length - 1] : 'Quark';
      out.push('<D:response>');
      out.push('<D:href>' + escXml(hrefFor(e.path, isDir)) + '</D:href>');
      out.push('<D:propstat><D:prop>');
      out.push('<D:displayname>' + escXml(name) + '</D:displayname>');
      if (isDir) {
        out.push('<D:resourcetype><D:collection/></D:resourcetype>');
      } else {
        out.push('<D:resourcetype/>');
        out.push('<D:getcontentlength>' + (e.item.s || 0) + '</D:getcontentlength>');
        out.push('<D:getcontenttype>' + escXml(guessType(e.item.n)) + '</D:getcontenttype>');
      }
      if (e.item.t) {
        out.push('<D:getlastmodified>' + new Date(e.item.t).toUTCString() + '</D:getlastmodified>');
      }
      out.push('</D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat>');
      out.push('</D:response>');
    }
    out.push('</D:multistatus>');
    return out.join('');
  }

  // Depth: infinity walk (cache-first, parallel, deadline-bounded).
  // A single folder that fails is skipped; the rest of the tree is still
  // returned. An expired token aborts the whole walk with a 401.
  // Rate-limit protection: folders are fetched in small batches with a
  // pause between batches, and if a batch mostly fails (e.g. Quark is
  // rate-limiting), the walk backs off for a few seconds instead of
  // hammering. Together with the 10-minute per-folder cache, a re-scrape
  // within 10 minutes barely touches Quark at all.
  async function walkTree(rootFid, rootPath) {
    var entries = [];
    var deadline = Date.now() + WALK_DEADLINE_MS;
    var queue = [{ fid: rootFid, path: rootPath, depth: 0 }];
    var seen = {};
    seen[rootFid] = true;
    while (queue.length > 0) {
      if (entries.length >= MAX_ENTRIES) break;
      if (Date.now() > deadline) break;
      var batch = queue.splice(0, WALK_CONCURRENCY);
      var results = await Promise.all(batch.map(function (job) {
        return getListing(job.fid).then(function (items) {
          return { job: job, items: items };
        }).catch(function (err) {
          if (err && err.isAuth) throw err; // token expired: abort, don't swallow
          return { job: job, items: null }; // one bad folder: skip it
        });
      }));
      var failed = 0;
      for (var i = 0; i < results.length; i++) {
        var r = results[i];
        if (!r || !r.items) { failed++; continue; }
        for (var j = 0; j < r.items.length; j++) {
          var it = r.items[j];
          if (entries.length >= MAX_ENTRIES) break;
          entries.push({ path: r.job.path.concat([it.n]), item: it });
          if (it.d === 1 && r.job.depth + 1 < MAX_DEPTH && !seen[it.f]) {
            seen[it.f] = true;
            queue.push({ fid: it.f, path: r.job.path.concat([it.n]), depth: r.job.depth + 1 });
          }
        }
      }
      // Pace the walk so Quark is not hammered. If most of this batch
      // failed, Quark is likely rate-limiting: back off longer.
      if (queue.length > 0 && Date.now() < deadline) {
        if (failed > 0 && failed * 2 >= batch.length) await sleep(WALK_BACKOFF_MS);
        else await sleep(WALK_BATCH_DELAY_MS);
      }
    }
    return entries;
  }

  async function handlePropfind(pathSegs, depth) {
    var res = await resolvePath(pathSegs);
    if (!res) { fail(404, 'Not Found'); return; }
    var entries = [{ path: pathSegs, item: res.item }];
    if ((depth === 1 || depth === 'infinity') && res.item.d === 1) {
      if (depth === 1) {
        var kids = await getListing(res.fid);
        for (var i = 0; i < kids.length; i++) {
          entries.push({ path: pathSegs.concat([kids[i].n]), item: kids[i] });
        }
      } else {
        var sub = await walkTree(res.fid, pathSegs);
        for (var k = 0; k < sub.length; k++) entries.push(sub[k]);
      }
    }
    respond(207, { 'Content-Type': 'application/xml; charset=utf-8', 'DAV': '1, 2' }, buildMultistatus(entries));
  }

  // ---------- plugin arguments ----------
  // The plugin exposes settings in Loon ([Argument]): "转码播放"
  // (transcode), "转码清晰度" (quality), "TV Token" (tv_token) and
  // "网页 Cookie" (web_cookie). Values arrive as $argument.transcode /
  // $argument.quality / $argument.tv_token / $argument.web_cookie
  // ("true"/"false" or boolean for the switch; a resolution string for
  // quality; the raw token/Cookie strings), or positionally as an array
  // in the order they are declared. If $argument is unavailable, fall
  // back to stored preferences (qv:transcode, qv:quality); defaults are
  // transcode ON and quality "auto" (highest).
  function getArg(name, index) {
    try {
      var a = (typeof $argument !== 'undefined') ? $argument : null;
      if (a && typeof a === 'object') {
        if (name in a) return a[name];
        if (Array.isArray(a) && a.length > index) return a[index];
      }
      if (typeof a === 'string') return a; // single positional value
    } catch (e) { /* fall through */ }
    return undefined;
  }
  function argBool(v, defVal) {
    if (typeof v === 'boolean') return v;
    if (typeof v === 'string') {
      var s = v.trim().toLowerCase();
      if (s === 'true' || s === '1' || s === 'on') return true;
      if (s === 'false' || s === '0' || s === 'off') return false;
    }
    return defVal;
  }
  function transcodeEnabled() {
    var v = getArg('transcode', 0);
    if (v !== undefined) return argBool(v, true);
    var stored = storeRead('qv:transcode');
    if (stored === '0' || stored === 'false' || stored === 'off') return false;
    return true; // default ON
  }
  // "302直链" switch (argument "direct302", index 4). Only applies
  // when transcoding is OFF. ON: original quality is returned as a
  // 302 to the download URL and the player fetches it directly from
  // the CDN (no proxy, no chunking, cooler and unlimited buffering).
  // The web URL is fast but needs a Cookie: it works only if the
  // CDN header script injects the stored Cookie into the player's
  // request, otherwise the CDN 412s and playback fails — turn the
  // switch off to go back to the proxy. Default OFF (proxy).
  function direct302Enabled() {
    var v = getArg('direct302', 4);
    if (v !== undefined) return argBool(v, false);
    return false; // default OFF
  }
  function preferredQuality() {
    var v = getArg('quality', 1);
    if (v !== undefined && v !== null) {
      var s = String(v).trim().toLowerCase();
      if (s === 'auto' || s === '自动最高' || s === 'auto_highest' || s === '') return 'auto';
      if (STREAM_QUALITY[s] !== undefined) return s;
    }
    var stored = storeRead('qv:quality');
    if (stored) {
      var t = String(stored).trim().toLowerCase();
      if (t === 'auto' || t === '') return 'auto';
      if (STREAM_QUALITY[t] !== undefined) return t;
    }
    return 'auto'; // default: highest available
  }

  // Build Set-Cookie headers for the stored web Cookie, one per
  // cookie, all scoped to .quark.cn so the player sends them to the
  // CDN (dl-*.drive.quark.cn). WEB_COOKIE is a Cookie-header value
  // ("k1=v1; k2=v2; ..."); split it into individual cookies. Used
  // by the "302直链" 302 response. Returns an array of Set-Cookie
  // strings (Loon sends one header line per array element).
  function cookieHeaders() {
    if (!WEB_COOKIE) return [];
    var parts = String(WEB_COOKIE).split(';');
    var out = [];
    for (var i = 0; i < parts.length; i++) {
      var p = (parts[i] || '').trim();
      if (!p) continue;
      out.push(p + '; Domain=.quark.cn; Path=/');
    }
    return out;
  }

  // ---------- Range proxy (original-quality playback) ----------
  // OpenList works because it PROXIES the video: its server fetches
  // each Range from the CDN with the Cookie and streams the bytes to
  // the player. Rex cannot do that via a 302: a 302 hands the CDN URL
  // to AVPlayer, whose Range requests then go straight to the CDN
  // (Rex UA, no Cookie) and 412 — the proxy never sees them. So for
  // original quality (transcoding OFF) the DEFAULT is to never 302:
  // rex-dav.quark.cn stays the media URL and every request is
  // answered here — HEAD returns the file headers, a Range request
  // returns that range as a 206, and a plain GET returns the first
  // chunk as a 206 (the player then asks for the following ranges
  // here). This mirrors OpenList. (The "302直链" switch is the
  // exception: when ON, original quality returns a 302 instead —
  // see handleGet; it works only if the CDN header script injects
  // the Cookie into the player's request, otherwise it 412s.)
  // BINARY DATA (v2.8.0 fix): the CDN fetch MUST use
  // 'binary-mode': true in the $httpClient options, so the video
  // bytes come back as a Uint8Array. Without it $httpClient returns
  // the body as a string, and converting binary video to a UTF-8
  // string corrupts it (invalid sequences are dropped/replaced) —
  // the CDN returned valid MP4 (21:40 capture proves it) yet
  // playback still failed, because the bytes Rex received were
  // garbled. The $done response body is that Uint8Array (the script
  // has binary-body-mode=true, so Loon sends it as binary).
  // CHUNK SIZE: 10MB. Learned from OpenList: its Quark driver
  // returns Link{Concurrency: 3, PartSize: 10MB} — it fetches in
  // 10MB parts, and its proxy forwards the player's Range as-is
  // instead of capping it small. Our 2–4MB cap forced the player
  // to re-request too often, which is why the joins between
  // chunks were obvious and the audio stuttered. 10MB per request
  // gives the player much more buffer. Memory note: Loon's Tunnel
  // is an iOS Network Extension (~15MB limit); 10MB in one
  // request is close to the edge, but Trakt is now off and the
  // URL cache is on, so there is more headroom than when 8MB
  // caused restarts. If the VPN restarts again, drop this back.
  var PROXY_CHUNK_MAX = 8388608; // 8MB (concurrent sub-fetch; headroom for assembly buffer)
  // FIRST CHUNK: a plain GET (no Range, the player's first request)
  // returns only the first 1MB instead of a full 8MB chunk, so the
  // player gets its first bytes much sooner and starts playing
  // faster. This matches v2.8.0 (1MB), the version that felt
  // fastest to start. The player then asks for the following
  // ranges here (8MB each). 1MB is plenty for the file header.
  var FIRST_CHUNK_MAX = 1048576; // 1MB
  function parseRange(rangeRaw, fileSize) {
    var m = /^bytes=(\d*)-(\d*)$/.exec(String(rangeRaw || '').trim());
    if (!m) return null;
    var start, end;
    if (m[1] !== '' && m[2] !== '') { start = parseInt(m[1], 10); end = parseInt(m[2], 10); }
    else if (m[1] !== '') { start = parseInt(m[1], 10); end = fileSize - 1; }
    else if (m[2] !== '') {
      var suffix = parseInt(m[2], 10);
      if (suffix <= 0) return null;
      start = Math.max(0, fileSize - suffix); end = fileSize - 1;
    } else return null;
    if (isNaN(start) || isNaN(end) || start < 0 || end < start) return null;
    if (start >= fileSize) return null;
    if (end >= fileSize) end = fileSize - 1;
    if (end - start + 1 > PROXY_CHUNK_MAX) end = start + PROXY_CHUNK_MAX - 1;
    return { start: start, end: end };
  }
  // Fetch bytes start-end (inclusive) from dl and return them as a
  // 206. Returns true if a response was sent, false if the CDN did
  // not return 206 (caller falls back to the TV URL).
  //
  // CONCURRENT SUB-FETCH (TVBox-style): Quark throttles a single
  // sustained CDN connection after a short burst, so one 8-10MB
  // fetch can drag past the timeout and playback never starts
  // (verified 2026-12-13: 1MB fetches returned instantly, the
  // 10MB fetch for Range: bytes=0- never came back). TVBox beats
  // this with many parallel connections. Here a large range is
  // split into 1MB sub-ranges (inside the fast burst) fetched
  // concurrently in waves, then assembled into one 206 body.
  // Waves bound peak memory: result buffer plus one wave of
  // sub-bodies, instead of every sub-body at once.
  var SUB_FETCH_MAX = 1048576; // 1MB per connection (fast burst)
  var SUB_FETCH_CONCURRENCY = 4; // parallel sub-fetches per wave
  async function proxyBytes(dl, start, end, item) {
    var fileSize = item && item.s ? Number(item.s) : 0;
    if (!fileSize || fileSize <= 0) return false;
    if (start < 0 || end < start || start >= fileSize) return false;
    if (end >= fileSize) end = fileSize - 1;
    var total = end - start + 1;
    function fetchPart(s, e) {
      var headers = { 'Range': 'bytes=' + s + '-' + e, 'User-Agent': WEB_UA, 'Referer': WEB_REFERER };
      if (WEB_COOKIE) headers['Cookie'] = WEB_COOKIE;
      return httpReq('get', { url: dl, headers: headers, timeout: 30000, 'binary-mode': true });
    }
    // Small range (first chunk, probes): single fetch, as before.
    if (total <= SUB_FETCH_MAX) {
      var resp;
      try { resp = await fetchPart(start, end); } catch (e) { return false; }
      if (!resp || resp.status !== 206) return false;
      var out1 = {
        'Content-Type': guessType(item.n),
        'Accept-Ranges': 'bytes',
        'Content-Length': headerValue(resp.headers, 'content-length') || String(total),
        'Content-Range': headerValue(resp.headers, 'content-range') || ('bytes ' + start + '-' + end + '/' + fileSize)
      };
      var etag1 = headerValue(resp.headers, 'etag');
      if (etag1) out1['ETag'] = etag1;
      respond(206, out1, resp.body);
      return true;
    }
    // Large range: concurrent 1MB sub-fetches assembled in order.
    var result = new Uint8Array(total);
    var parts = [];
    for (var s = start; s <= end; s += SUB_FETCH_MAX) {
      parts.push({ s: s, e: Math.min(s + SUB_FETCH_MAX - 1, end) });
    }
    var etag = null;
    for (var w = 0; w < parts.length; w += SUB_FETCH_CONCURRENCY) {
      var wave = parts.slice(w, w + SUB_FETCH_CONCURRENCY);
      try {
        await Promise.all(wave.map(function (p) {
          return fetchPart(p.s, p.e).then(function (resp) {
            if (!resp || resp.status !== 206) throw new Error('sub-fetch status');
            var body = resp.body;
            if (body && !(body instanceof Uint8Array) && body.buffer) body = new Uint8Array(body.buffer);
            if (!body || body.length !== (p.e - p.s + 1)) throw new Error('sub-fetch length');
            result.set(body, p.s - start);
            var et = headerValue(resp.headers, 'etag');
            if (et) etag = et;
          });
        }));
      } catch (e) { return false; }
    }
    var out = {
      'Content-Type': guessType(item.n),
      'Accept-Ranges': 'bytes',
      'Content-Length': String(total),
      'Content-Range': 'bytes ' + start + '-' + end + '/' + fileSize
    };
    if (etag) out['ETag'] = etag;
    respond(206, out, result);
    return true;
  }
  async function proxyRange(dl, rangeRaw, item) {
    var fileSize = item && item.s ? Number(item.s) : 0;
    if (!fileSize || fileSize <= 0) return false;
    var r = parseRange(rangeRaw, fileSize);
    if (!r) {
      respond(416, { 'Content-Range': 'bytes */' + fileSize, 'Accept-Ranges': 'bytes', 'Content-Length': '0' }, '');
      return true;
    }
    return proxyBytes(dl, r.start, r.end, item);
  }

  async function handleGet(pathSegs) {
    var res = await resolvePath(pathSegs);
    if (!res) { fail(404, 'Not Found'); return; }
    if (res.item.d === 1) { fail(405, 'This is a folder'); return; }
    var method = (($request.method || 'GET') + '').toUpperCase();
    // Transcoding ON (default): TV streaming URL (transcoded, FAST,
    // highest quality), falling back to the TV download URL
    // (original, slow), both via a 302 — that path already works,
    // so it is left alone.
    if (transcodeEnabled()) {
      var dl = await tvStreaming(res.fid);
      if (!dl) dl = await tvDownload(res.fid);
      if (!dl) { fail(502, 'Could not get a download link from Quark'); return; }
      respond(302, { 'Location': dl }, '');
      return;
    }
    // Original quality (transcoding OFF).
    // "302直链" ON: return a 302 to the download URL and let the
    // player fetch it directly from the CDN (no proxy, no chunking,
    // cooler, unlimited buffering). Web URL first (fast), TV URL if
    // the web URL is unavailable. The 302 carries Set-Cookie
    // headers for .quark.cn (the WebDAV host rex-dav.quark.cn is a
    // subdomain of quark.cn, so it may set cookies for the parent
    // domain) so the player stores the Cookie and sends it to the
    // CDN; without it the CDN 412s. If the player does not share
    // cookies, the 302 still 412s — turn the switch off to go back
    // to the proxy.
    if (direct302Enabled()) {
      var dl302 = await webDownload(res.fid);
      if (!dl302) dl302 = await tvDownload(res.fid);
      if (!dl302) { fail(502, 'Could not get a download link from Quark'); return; }
      var h302 = { 'Location': dl302 };
      var ck = cookieHeaders();
      if (ck.length) h302['Set-Cookie'] = ck;
      respond(302, h302, '');
      return;
    }
    // Proxy (default for original quality). The web API download URL
    // is FAST and original (same as the Quark App and OpenList);
    // fall back to the TV download URL (original, slow, ~100KB/s —
    // the throttle is tied to the TV URL itself, not the User-Agent).
    // HEAD returns the file headers directly; a Range request returns
    // that range as a 206; a plain GET returns the first chunk as a
    // 206, and the player then asks for the following ranges here.
    var fileSize = res.item.s ? Number(res.item.s) : 0;
    if (!fileSize || fileSize <= 0) {
      // Cannot proxy without a known size: fall back to the old 302.
      var dl0 = await webDownload(res.fid);
      if (!dl0) dl0 = await tvDownload(res.fid);
      if (!dl0) { fail(502, 'Could not get a download link from Quark'); return; }
      respond(302, { 'Location': dl0 }, '');
      return;
    }
    if (method === 'HEAD') {
      respond(200, { 'Content-Type': guessType(res.item.n), 'Content-Length': String(fileSize), 'Accept-Ranges': 'bytes' }, '');
      return;
    }
    var rangeRaw = headerValue($request.headers, 'range');
    var webDl = await webDownload(res.fid);
    async function tryUrl(dl) {
      if (!dl) return false;
      if (rangeRaw) return proxyRange(dl, rangeRaw, res.item);
      var end = Math.min(FIRST_CHUNK_MAX - 1, fileSize - 1);
      if (end < 0) return false;
      return proxyBytes(dl, 0, end, res.item);
    }
    if (await tryUrl(webDl)) return;
    // Web URL failed (e.g. Cookie invalid -> CDN 412): fall back to
    // the TV download URL, still proxied (slow, but works).
    var tvDl = await tvDownload(res.fid);
    if (await tryUrl(tvDl)) return;
    fail(502, 'Could not get a download link from Quark');
  }

  // ---------- main ----------
  async function handle() {
    var method = (($request.method || 'GET') + '').toUpperCase();
    var url = $request.url || '';
    var path = url.replace(/^https?:\/\/[^\/]+/, '') || '/';
    var pathSegs = parsePath(path);

    // The WebDAV password can be anything. Credentials come from the
    // Loon plugin settings first (arguments "TV Token" and "网页 Cookie");
    // the Rex password is only a fallback. Remember tokens (and a device
    // id) so later requests work even if the client stops sending
    // Authorization.
    var authPw = null;
    var auth = headerValue($request.headers, 'authorization');
    if (auth) {
      var m = /^Basic\s+(.+)$/i.exec(auth);
      if (m) {
        var decoded = b64decode(m[1]);
        var idx = decoded.indexOf(':');
        if (idx >= 0) {
          var pw = decoded.slice(idx + 1);
          if (pw) authPw = pw;
        }
      }
    }
    TV_AT = storeRead(TV_AT_KEY);
    TV_RT = storeRead(TV_RT_KEY);
    WEB_COOKIE = storeRead(WEB_COOKIE_KEY) || '';
    // Plugin arguments (Loon settings) take priority over the Rex
    // password. tv_token: "<access_token>|<refresh_token>", web_cookie:
    // the Quark web Cookie (for fast original-quality playback).
    var argTv = getArg('tv_token', 2);
    var argCookie = getArg('web_cookie', 3);
    var argHasTv = false, argHasCookie = false;
    if (argTv && typeof argTv === 'string') {
      var tp = argTv.split('|');
      var at0 = (tp[0] || '').trim();
      var rt0 = (tp[1] || '').trim();
      if (at0 && rt0) {
        argHasTv = true;
        var tvSeedFp = cookieFingerprint(at0 + '|' + rt0);
        var tvSeed = storeRead(TV_SEED_KEY);
        if (!TV_AT || !TV_RT || (tvSeed && tvSeed !== tvSeedFp)) {
          // No stored pair, or the user pasted a fresh token: reseed.
          // When the argument is unchanged, keep the stored pair —
          // it carries refreshes, and overwriting it with the static
          // argument would resurrect the expired token every request.
          // (No seed record yet but a stored pair exists: that pair
          // came from refreshes, so trust it over the argument.)
          TV_AT = at0; TV_RT = rt0;
          storeWrite(TV_AT_KEY, at0);
          storeWrite(TV_RT_KEY, rt0);
        }
        if (tvSeed !== tvSeedFp) storeWrite(TV_SEED_KEY, tvSeedFp);
      }
    }
    if (argCookie && typeof argCookie === 'string' && argCookie.trim()) {
      argHasCookie = true;
      var seedFp = cookieFingerprint(argCookie.trim());
      if (!WEB_COOKIE || storeRead(WEB_COOKIE_SEED_KEY) !== seedFp) {
        // First run, or the user pasted a fresh Cookie: reseed the
        // effective Cookie from the argument. When the argument is
        // unchanged, keep the stored effective Cookie instead — it
        // carries __puus rotations captured from API responses, and
        // overwriting it with the static argument would go stale
        // at the next rotation.
        WEB_COOKIE = argCookie.trim();
        storeWrite(WEB_COOKIE_KEY, WEB_COOKIE);
        storeWrite(WEB_COOKIE_SEED_KEY, seedFp);
      }
    }
    // Device id priority:
    // 1. 3rd part of the password "<access>|<refresh>|<device_id>" (explicit
    //    override, e.g. after a fresh QR login with a new device).
    // 2. The QR-login device id (hardcoded TV_DEVICE_ID) — the logged-in
    //    device. Never generate a random device id: a random id registers
    //    as a NEW TV device and exceeds Quark's 2-device limit (errno
    //    32009). This also repairs the random id v2.0.0/v2.0.1 stored.
    // The password may also carry a web Cookie for FAST playback:
    // "<access>|<refresh>|<Cookie>" (the Cookie is the 3rd part when it
    // looks like a Cookie — long and containing ';' — or the 4th part).
    // The web API download URL is fast (like the Quark App and OpenList);
    // without a Cookie, playback falls back to the TV API (~100KB/s).
    // These password fallbacks are skipped for any credential already
    // set by the plugin arguments.
    var pwDev = null;
    if (authPw && authPw.indexOf('|') >= 0) {
      var parts = authPw.split('|');
      var at = (parts[0] || '').trim();
      var rt = (parts[1] || '').trim();
      if (!argHasTv && at && rt) {
        var pwSeedFp = cookieFingerprint(at + '|' + rt);
        var pwSeed = storeRead(TV_PW_SEED_KEY);
        if (!TV_AT || !TV_RT || (pwSeed && pwSeed !== pwSeedFp)) {
          TV_AT = at; TV_RT = rt;
          storeWrite(TV_AT_KEY, at);
          storeWrite(TV_RT_KEY, rt);
        }
        if (pwSeed !== pwSeedFp) storeWrite(TV_PW_SEED_KEY, pwSeedFp);
      }
      for (var pi = 2; pi < parts.length; pi++) {
        var seg = (parts[pi] || '').trim();
        if (!seg) continue;
        if (seg.indexOf(';') >= 0 || seg.length > 200) {
          // A web Cookie (long, "k=v; k=v; ...").
          if (!argHasCookie && seg !== WEB_COOKIE) { WEB_COOKIE = seg; storeWrite(WEB_COOKIE_KEY, seg); }
        } else if (/^[0-9a-fA-F]{32}$/.test(seg)) {
          // A device id override.
          pwDev = seg;
        }
      }
      if (pwDev) {
        TV_DEV = pwDev;
        storeWrite(TV_DEV_KEY, pwDev);
      }
    }
    if (!pwDev) {
      TV_DEV = TV_DEVICE_ID;
      if (storeRead(TV_DEV_KEY) !== TV_DEVICE_ID) storeWrite(TV_DEV_KEY, TV_DEVICE_ID);
    }

    if (method === 'OPTIONS') {
      respond(200, { 'DAV': '1, 2', 'Allow': 'OPTIONS, GET, HEAD, PROPFIND', 'Content-Length': '0' }, '');
      return;
    }

    if (!TV_AT || !TV_RT) {
      fail(401, 'No Quark TV token. Paste the TV token "<access_token>|<refresh_token>" into the Loon plugin settings (scan the QR code with the Quark App to get one).', { 'WWW-Authenticate': 'Basic realm="Quark WebDAV"' });
      return;
    }

    // Refresh ahead of expiry so the refresh token never sits unused
    // past its own lifetime. Failure is fine: the request path still
    // refreshes on errno 11001 and reports honestly if that fails.
    var atExp = jwtExpMs(TV_AT);
    if (atExp && atExp - Date.now() < 24 * 60 * 60 * 1000) await tvRefresh();

    if (method === 'PROPFIND') {
      var depthRaw = headerValue($request.headers, 'depth');
      var depth = 1;
      if (depthRaw === '0') depth = 0;
      else if (depthRaw && String(depthRaw).toLowerCase() === 'infinity') depth = 'infinity';
      await handlePropfind(pathSegs, depth);
      return;
    }
    if (method === 'GET' || method === 'HEAD') {
      await handleGet(pathSegs);
      return;
    }
    fail(405, 'Method not allowed (read-only WebDAV).', { 'Allow': 'OPTIONS, GET, HEAD, PROPFIND' });
  }

  // Run last: every var above must be assigned before handle() runs
  // (handle() parses Basic auth synchronously, which needs B64CHARS).
  handle().catch(function (e) {
    if (e && e.isAuth) {
      notifyOnce401();
      fail(401, 'Quark TV token expired. Please scan the QR code again with the Quark App and paste the new token into the Loon plugin settings.', { 'WWW-Authenticate': 'Basic realm="Quark WebDAV"' });
    } else {
      fail(500, 'WebDAV error: ' + (e && e.message ? e.message : 'unknown'));
    }
  });
})();
