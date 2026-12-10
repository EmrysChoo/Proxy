// rex-quark-webdav.js
// Version: 1.3.0 (2026-12-10)
//   1.3.0 - Playback headers copied from OpenList's quark driver:
//           Quark desktop client User-Agent + Referer pan.quark.cn +
//           cookie on every Quark API call and on the media request.
//           Reverted GET/HEAD from 302 back to a request rewrite: a 302
//           makes Rex fetch the CDN URL without the cookie, and Quark's
//           CDN requires it. (v1.2.0's 302 loaded 3s then failed.)
//   1.2.0 - GET/HEAD returned a 302 redirect to Quark's signed URL.
//   1.1.0 - GET rewrite keeps Rex's original headers and adds Referer.
//   1.0.0 - First version (web API; large files fall back to video-play).
// Loon http-request script: Quark drive as a read-only WebDAV server for Rex.
// Rex adds a WebDAV source at http://quark.example.com (any username,
// password = Quark web cookie). Loon intercepts those requests and this
// script answers them by calling Quark's web API (drive.quark.cn).
//
// No MITM is needed: the fake host is plain http, and the Quark API calls
// are made by Loon's $httpClient directly. Playback works by rewriting
// Rex's GET to Quark's download URL (the cookie travels with the rewrite).
//
// Read-only: OPTIONS / PROPFIND / GET / HEAD only. Everything else -> 405.

(function () {
  'use strict';

  // ---------- config ----------
  var CACHE_TTL_MS = 10 * 60 * 1000;          // listing cache TTL (10 min)
  var CACHE_PREFIX = 'qv:cache:';
  var CK_KEY = 'quark-ck';
  var NOTIFY_KEY = 'qv:notify401:';
  var NOTIFY_THROTTLE_MS = 60 * 60 * 1000;   // notify about an expired cookie at most once an hour
  var MAX_ENTRIES = 10000;                    // cap for Depth: infinity responses
  var MAX_DEPTH = 20;                         // cap for Depth: infinity walk
  var WALK_DEADLINE_MS = 40000;               // stop starting new folder fetches after this
  var WALK_CONCURRENCY = 10;
  var HTTP_TIMEOUT_MS = 8000;

  // Quark client identity, copied from OpenList's quark driver
  // (drivers/quark_uc/meta.go + util.go). Quark's download CDN requires
  // the Quark desktop client UA and Referer pan.quark.cn; a generic
  // browser UA, Referer drive.quark.cn, or Rex's own UA is rejected.
  var QUARK_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) quark-cloud-drive/2.5.20 Chrome/100.0.4896.160 Electron/18.3.5.4-b478491100 Safari/537.36 Channel/pckk_other_ch';
  var QUARK_REFERER = 'https://pan.quark.cn';

  // Current cookie for this run (set in handle(), refreshed from Set-Cookie).
  var CK = null;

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

  // Headers OpenList sends on every Quark API call (and on the media
  // request): the cookie, the Quark desktop client UA, and Referer
  // pan.quark.cn. The download CDN checks these.
  function quarkHeaders() {
    return {
      cookie: CK,
      'content-type': 'application/json',
      'Accept': 'application/json, text/plain, */*',
      'Referer': QUARK_REFERER,
      'User-Agent': QUARK_UA
    };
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

  // ---------- cookie storage ----------
  function readCookie() {
    try { return $persistentStore.read(CK_KEY) || null; } catch (e) { return null; }
  }
  function storeCookie(v) {
    try { $persistentStore.write(v, CK_KEY); } catch (e) {}
  }
  function notifyOnce401() {
    try {
      var last = parseInt($persistentStore.read(NOTIFY_KEY) || '0', 10) || 0;
      if (Date.now() - last < NOTIFY_THROTTLE_MS) return;
      $persistentStore.write(String(Date.now()), NOTIFY_KEY);
      $notification.post('Quark WebDAV', 'Cookie 已过期', '请在 Rex 的 WebDAV 密码里更新夸克 Cookie。');
    } catch (e) {}
  }

  // Keep the session fresh: if Quark answers with Set-Cookie, update the
  // stored cookie (replace the same-named pair, or append it).
  function refreshCookieFromHeaders(headers) {
    var sc = headerValue(headers, 'set-cookie');
    if (!sc || !CK) return;
    var pair = String(sc).split(';')[0].trim();
    if (!pair || pair.indexOf('=') < 0) return;
    var name = pair.split('=')[0];
    var parts = CK.split(';').map(function (p) { return p.trim(); }).filter(function (p) { return p.length > 0; });
    var found = false;
    for (var i = 0; i < parts.length; i++) {
      if (parts[i].split('=')[0] === name) { parts[i] = pair; found = true; break; }
    }
    if (!found) parts.push(pair);
    var updated = parts.join('; ');
    if (updated !== CK) { CK = updated; storeCookie(updated); }
  }

  function authError() {
    var e = new Error('Quark cookie expired');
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

  // ---------- Quark web API ----------
  function listUrl(fid, page) {
    return 'https://drive.quark.cn/1/clouddrive/file/sort?_fetch_total=1&_page=' + page +
      '&_size=100&fr=pc&pdir_fid=' + encodeURIComponent(fid) + '&pr=ucpro';
  }

  function normalizeItem(e) {
    var t = 0;
    var v = e.updated_at || e.created_at || e.mtime || e.modified_at || null;
    if (v !== null && v !== undefined && v !== '') {
      var ms = (typeof v === 'number') ? (v < 1000000000000 ? v * 1000 : v) : Date.parse(String(v));
      if (!isNaN(ms)) t = ms;
    }
    return {
      f: String(e.fid),
      n: String(e.file_name || ''),
      d: e.file ? 0 : 1, // 1 = folder (Quark marks folders by a falsy `file`)
      s: e.size ? parseInt(e.size, 10) || 0 : 0,
      t: t
    };
  }

  async function fetchListPage(fid, page) {
    var attempt = 0;
    while (true) {
      var r = await httpReq('get', {
        url: listUrl(fid, page),
        headers: quarkHeaders(),
        timeout: HTTP_TIMEOUT_MS
      });
      if (r.status === 401) throw authError();
      if (r.status === 429 && attempt < 2) { attempt++; await sleep(800); continue; }
      return r;
    }
  }

  async function quarkList(fid) {
    var items = [];
    var totalPages = 1;
    var page = 1;
    while (page <= totalPages) {
      var r = await fetchListPage(fid, page);
      if (r.status !== 200) throw new Error('Quark list failed: HTTP ' + r.status);
      refreshCookieFromHeaders(r.headers);
      var j = safeJson(r.body);
      if (!j || !j.data || !j.data.list) throw new Error('Quark list: unexpected response');
      var list = j.data.list;
      for (var i = 0; i < list.length; i++) items.push(normalizeItem(list[i]));
      if (page === 1) {
        var total = (j.metadata && j.metadata._total !== undefined) ? parseInt(j.metadata._total, 10) : list.length;
        if (isNaN(total)) total = list.length;
        totalPages = Math.floor(total / 100) + 1;
        if (totalPages < 1) totalPages = 1;
      }
      page++;
    }
    return items;
  }

  async function quarkDownload(fid) {
    var r = await httpReq('post', {
      url: 'https://drive.quark.cn/1/clouddrive/file/download?fr=pc&pr=ucpro',
      headers: quarkHeaders(),
      body: JSON.stringify({ fids: [String(fid)] }),
      timeout: HTTP_TIMEOUT_MS
    });
    if (r.status === 401) throw authError();
    if (r.status !== 200) {
      var e = new Error('Quark download failed: HTTP ' + r.status);
      // Large files hit Quark's download size limit (code 23018).
      var jb = safeJson(r.body);
      if (r.status === 400 && jb && jb.code === 23018) e.isSizeLimit = true;
      throw e;
    }
    refreshCookieFromHeaders(r.headers);
    var j = safeJson(r.body);
    var url = j && j.data && j.data[0] && j.data[0].download_url;
    return url || null;
  }

  // Video-play stream for files too large for the download endpoint.
  // Quark's /file/play returns a transcoded stream URL (raw = best available,
  // e.g. a 1440p mp4 for a 4K mkv). Only used for video files.
  async function quarkVideoPlay(fid) {
    var r = await httpReq('get', {
      url: 'https://drive.quark.cn/1/clouddrive/file/play?fid=' + encodeURIComponent(String(fid)) + '&resolution=raw&pr=ucpro&fr=pc',
      headers: quarkHeaders(),
      timeout: HTTP_TIMEOUT_MS
    });
    if (r.status === 401) throw authError();
    if (r.status !== 200) return null;
    refreshCookieFromHeaders(r.headers);
    var j = safeJson(r.body);
    var list = j && j.data && j.data.video_list;
    if (!list || !list.length) return null;
    var pick = null;
    for (var i = 0; i < list.length; i++) {
      if (list[i].resolution === 'raw' && list[i].finish && list[i].success) { pick = list[i]; break; }
    }
    if (!pick) {
      for (var k = 0; k < list.length; k++) {
        if (list[k].finish && list[k].success) { pick = list[k]; break; }
      }
    }
    var url = pick && (pick.video_url || pick.url);
    return url || null;
  }

  // ---------- listing cache ----------
  function cacheKey(fid) { return CACHE_PREFIX + fid; }
  function readCache(fid) {
    try {
      var raw = $persistentStore.read(cacheKey(fid));
      if (!raw) return null;
      var c = JSON.parse(raw);
      if (!c || !c.items || !c.t || (Date.now() - c.t) > CACHE_TTL_MS) return null;
      return c.items;
    } catch (e) { return null; }
  }
  function writeCache(fid, items) {
    try { $persistentStore.write(JSON.stringify({ t: Date.now(), items: items }), cacheKey(fid)); } catch (e) {}
  }
  async function getListing(fid) {
    var cached = readCache(fid);
    if (cached) return cached;
    var items = await quarkList(fid);
    writeCache(fid, items);
    return items;
  }

  // ---------- path resolution ----------
  function parsePath(path) {
    var p = String(path || '').split('?')[0].split('#')[0];
    var segs = p.split('/').filter(function (s) { return s.length > 0; });
    return segs.map(function (s) {
      try { return decodeURIComponent(s); } catch (e) { return s; }
    });
  }

  async function resolvePath(pathSegs) {
    var curFid = '0';
    var cur = { f: '0', n: '', d: 1, s: 0, t: 0 };
    for (var i = 0; i < pathSegs.length; i++) {
      var items = await getListing(curFid);
      var found = null;
      for (var j = 0; j < items.length; j++) {
        if (items[j].n === pathSegs[i]) { found = items[j]; break; }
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
  function isVideoFile(name) {
    return /\.(mp4|mkv|mov|avi|wmv|flv|webm|m4v|ts|m2ts|rmvb|rm)$/i.test(name || '');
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
  // returned. An expired cookie aborts the whole walk with a 401.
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
          if (err && err.isAuth) throw err; // cookie expired: abort, don't swallow
          return { job: job, items: null }; // one bad folder: skip it
        });
      }));
      for (var i = 0; i < results.length; i++) {
        var r = results[i];
        if (!r || !r.items) continue;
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

  async function handleGet(pathSegs) {
    var res = await resolvePath(pathSegs);
    if (!res) { fail(404, 'Not Found'); return; }
    if (res.item.d === 1) { fail(405, 'This is a folder'); return; }
    var dl = null;
    try {
      dl = await quarkDownload(res.fid);
    } catch (e) {
      // Large video files hit Quark's download size limit: fall back to the
      // video-play stream (transcoded, e.g. 1440p) instead of failing.
      if (e && e.isSizeLimit && isVideoFile(res.item.n)) {
        dl = await quarkVideoPlay(res.fid);
      } else {
        throw e;
      }
    }
    if (!dl) { fail(502, 'Could not get a download link from Quark'); return; }
    // Rewrite (not 302): the cookie travels with the request, so the
    // download host sees an authenticated request. A 302 does NOT work
    // here — Rex follows it without the cookie, and Quark's CDN requires
    // it. Send exactly the headers OpenList sends for a download link:
    // the cookie, Referer pan.quark.cn, and the Quark desktop client
    // User-Agent. Keep Rex's Range so seeking works; drop the WebDAV
    // Authorization (it would leak the cookie as Basic auth) and the
    // old Host (Loon sets the right one for the new URL).
    var headers = {};
    var rh = $request.headers || {};
    for (var k in rh) headers[k] = rh[k];
    delete headers['Host']; delete headers['host'];
    delete headers['Authorization']; delete headers['authorization'];
    delete headers['User-Agent']; delete headers['user-agent']; delete headers['User-agent'];
    headers['Cookie'] = CK;
    headers['Referer'] = QUARK_REFERER;
    headers['User-Agent'] = QUARK_UA;
    var range = headerValue($request.headers, 'range');
    if (range) headers.Range = range;
    $done({ url: dl, headers: headers });
  }

  // ---------- main ----------
  async function handle() {
    var method = (($request.method || 'GET') + '').toUpperCase();
    var url = $request.url || '';
    var path = url.replace(/^https?:\/\/[^\/]+/, '') || '/';
    var pathSegs = parsePath(path);

    // The WebDAV password IS the Quark cookie (Basic auth). Remember it so
    // later requests work even if the client stops sending Authorization.
    var authCookie = null;
    var auth = headerValue($request.headers, 'authorization');
    if (auth) {
      var m = /^Basic\s+(.+)$/i.exec(auth);
      if (m) {
        var decoded = b64decode(m[1]);
        var idx = decoded.indexOf(':');
        if (idx >= 0) {
          var pw = decoded.slice(idx + 1);
          if (pw) authCookie = pw;
        }
      }
    }
    var stored = readCookie();
    CK = authCookie || stored;
    if (authCookie && authCookie !== stored) storeCookie(authCookie);

    if (method === 'OPTIONS') {
      respond(200, { 'DAV': '1, 2', 'Allow': 'OPTIONS, GET, HEAD, PROPFIND', 'Content-Length': '0' }, '');
      return;
    }

    if (!CK) {
      fail(401, 'No Quark cookie. In Rex, set the WebDAV password to your Quark cookie (copy it from drive.quark.cn in a browser).', { 'WWW-Authenticate': 'Basic realm="Quark WebDAV"' });
      return;
    }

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
      fail(401, 'Quark cookie expired. Please update the WebDAV password in Rex with a fresh Quark cookie (copy it from drive.quark.cn in a browser).', { 'WWW-Authenticate': 'Basic realm="Quark WebDAV"' });
    } else {
      fail(500, 'WebDAV error: ' + (e && e.message ? e.message : 'unknown'));
    }
  });
})();
