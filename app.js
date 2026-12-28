(function () {
  'use strict';

  const THEME_KEY = 'baton-theme';
  const DOWNLOAD_URL = 'https://baton.love/download';
  const LOCAL_RELEASE_URL = '/release.json';
  const RELEASE_API = 'https://api.github.com/repos/clamodev/baton/releases/latest';
  const RELEASE_URL_PREFIX = 'https://github.com/clamodev/baton/releases/';
  const LOCAL_DOWNLOAD_RE = /^\/releases\/(?:latest|v[0-9A-Za-z._-]+)\/baton\.exe$/;
  const GITHUB_RELEASE_RE = /^(?:latest|tag\/v[0-9A-Za-z._-]+)$/;
  const GITHUB_APP_RE = /^(?:latest\/download|download\/v[0-9A-Za-z._-]+)\/baton\.exe$/;
  const CACHE_KEY = 'baton-release-cache-v2';
  const CACHE_TTL_MS = 10 * 60 * 1000;
  const FETCH_TIMEOUT_MS = 5000;

  function readStorage(kind, key) {
    try {
      return window[kind].getItem(key);
    } catch (_err) {
      return null;
    }
  }

  function writeStorage(kind, key, value) {
    try {
      window[kind].setItem(key, value);
    } catch (_err) {
      // Persistence is optional; the page has already applied the current value.
      return;
    }
  }

  function applyTheme(theme, persist) {
    const normalized = theme === 'light' ? 'light' : 'dark';
    document.documentElement.dataset.theme = normalized;

    const meta = document.getElementById('theme-color-meta');
    if (meta) {
      meta.setAttribute('content', normalized === 'light' ? '#e9eaed' : '#1e1f22');
    }

    const toggle = document.getElementById('theme-toggle');
    if (toggle) {
      toggle.setAttribute('aria-pressed', String(normalized === 'light'));
    }

    if (persist) {
      writeStorage('localStorage', THEME_KEY, normalized);
    }
  }

  function initThemeToggle() {
    const saved = readStorage('localStorage', THEME_KEY);
    const initial = saved === 'light' || saved === 'dark'
      ? saved
      : (document.documentElement.dataset.theme === 'light' ? 'light' : 'dark');
    applyTheme(initial, false);

    const toggle = document.getElementById('theme-toggle');
    if (!toggle) return;

    toggle.addEventListener('click', function () {
      const current = document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
      applyTheme(current === 'light' ? 'dark' : 'light', true);
    });
  }

  function fallbackCopyText(text) {
    const priorFocus = document.activeElement;
    const inputSelection = typeof priorFocus?.selectionStart === 'number'
      ? [priorFocus.selectionStart, priorFocus.selectionEnd, priorFocus.selectionDirection]
      : null;
    const selection = document.getSelection();
    const anchor = selection?.anchorNode;
    const focus = selection?.focusNode;
    const anchorOffset = selection?.anchorOffset;
    const focusOffset = selection?.focusOffset;

    const field = document.createElement('textarea');
    field.value = text;
    field.setAttribute('readonly', '');
    field.style.position = 'fixed';
    field.style.top = '-9999px';
    field.style.left = '-9999px';
    document.body.appendChild(field);
    try {
      field.select();
      return document.execCommand('copy');
    } catch (_err) {
      return false;
    } finally {
      field.remove();
      if (priorFocus?.isConnected) priorFocus.focus({ preventScroll: true });
      if (anchor?.isConnected && focus?.isConnected) {
        selection.setBaseAndExtent(anchor, anchorOffset, focus, focusOffset);
      } else if (!anchor) {
        selection?.removeAllRanges();
      }
      if (inputSelection && priorFocus.isConnected) priorFocus.setSelectionRange(...inputSelection);
    }
  }

  function initCopyButton() {
    const button = document.getElementById('copy-download-btn');
    const label = document.getElementById('copy-download-label');
    const status = document.getElementById('copy-status');
    if (!button || !label) return;

    let resetTimer = 0;

    function showFeedback(ok) {
      if (resetTimer) {
        window.clearTimeout(resetTimer);
      }
      if (ok) {
        button.classList.add('is-copied');
        label.textContent = 'Скопировано';
        if (status) status.textContent = 'Ссылка на скачивание скопирована в буфер обмена.';
      } else {
        button.classList.remove('is-copied');
        label.textContent = 'Не удалось';
        if (status) status.textContent = 'Не удалось скопировать ссылку.';
      }
      resetTimer = window.setTimeout(function () {
        button.classList.remove('is-copied');
        label.textContent = 'Скопировать';
        if (status) status.textContent = '';
        resetTimer = 0;
      }, 2200);
    }

    button.addEventListener('click', async function () {
      try {
        const clipboard = navigator.clipboard;
        if (typeof clipboard?.writeText === 'function') {
          await clipboard.writeText(DOWNLOAD_URL);
          showFeedback(true);
          return;
        }
      } catch (_err) {
        // Clipboard permission can differ between the modern and selection APIs.
      }
      showFeedback(fallbackCopyText(DOWNLOAD_URL));
    });
  }

  function formatMegabytes(bytes) {
    if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes <= 0) {
      return '';
    }
    const mb = bytes / (1024 * 1024);
    return mb.toFixed(1).replace('.', ',') + ' МБ';
  }

  function formatReleaseDate(iso) {
    if (typeof iso !== 'string' || !iso) return '';
    const parsed = new Date(iso);
    if (Number.isNaN(parsed.getTime())) return '';
    try {
      return new Intl.DateTimeFormat('ru-RU', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      }).format(parsed);
    } catch (_err) {
      return iso.slice(0, 10);
    }
  }

  function isSafeDownloadUrl(url) {
    if (typeof url !== 'string' || url.length === 0 || url.length > 512) return false;
    if (url.includes('..')) return false;
    if (LOCAL_DOWNLOAD_RE.test(url)) return true;
    if (url.startsWith(RELEASE_URL_PREFIX)) {
      const suffix = url.slice(RELEASE_URL_PREFIX.length);
      return GITHUB_APP_RE.test(suffix);
    }
    return false;
  }

  function isValidReleaseInfo(info) {
    return (
      info !== null &&
      typeof info === 'object' &&
      typeof info.tag === 'string' &&
      info.tag.length > 0 &&
      info.tag.length <= 64
    );
  }

  function applyReleaseInfo(info) {
    if (!isValidReleaseInfo(info)) return;

    const versionPill = document.getElementById('release-version');
    if (versionPill) {
      versionPill.textContent = info.tag;
      versionPill.hidden = false;
    }

    const parts = ['Windows 10/11 (x64)'];
    const sizeText = formatMegabytes(info.sizeBytes);
    if (sizeText) parts.push('baton.exe · ' + sizeText);
    const dateText = formatReleaseDate(info.publishedAt);
    if (dateText) parts.push(dateText);

    const meta = document.getElementById('release-meta');
    if (meta && parts.length > 1) {
      meta.textContent = parts.join(' · ');
    }

    const releaseLink = document.getElementById('release-link');
    if (
      releaseLink &&
      typeof info.htmlUrl === 'string' &&
      info.htmlUrl.startsWith(RELEASE_URL_PREFIX) &&
      !info.htmlUrl.includes('..') &&
      GITHUB_RELEASE_RE.test(info.htmlUrl.slice(RELEASE_URL_PREFIX.length))
    ) {
      releaseLink.setAttribute('href', info.htmlUrl);
    }

    if (isSafeDownloadUrl(info.downloadUrl)) {
      const heroBtn = document.getElementById('hero-download-btn');
      if (heroBtn) heroBtn.setAttribute('href', info.downloadUrl);
      const ctaBtn = document.getElementById('cta-download-btn');
      if (ctaBtn) ctaBtn.setAttribute('href', info.downloadUrl);
    }
  }

  function readCachedRelease() {
    const raw = readStorage('sessionStorage', CACHE_KEY);
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw);
      if (
        parsed &&
        typeof parsed.fetchedAt === 'number' &&
        Date.now() - parsed.fetchedAt < CACHE_TTL_MS &&
        isValidReleaseInfo(parsed)
      ) {
        return parsed;
      }
      return null;
    } catch (_err) {
      return null;
    }
  }

  function extractLocalReleaseInfo(payload) {
    if (!payload || typeof payload !== 'object') return null;
    const rawTag = typeof payload.tag === 'string' ? payload.tag.trim() : '';
    const rawVersion = typeof payload.version === 'string' ? payload.version.trim() : '';
    const tag = rawTag || (rawVersion ? (rawVersion.startsWith('v') ? rawVersion : 'v' + rawVersion) : '');
    const sizeBytes = Number.isSafeInteger(payload.sizeBytes) && payload.sizeBytes > 0
      ? payload.sizeBytes
      : 0;
    const publishedAt = typeof payload.publishedAt === 'string' ? payload.publishedAt : '';
    const htmlUrl = typeof payload.htmlUrl === 'string' ? payload.htmlUrl : '';
    const candidateUrl = typeof payload.downloadUrl === 'string' && payload.downloadUrl.length > 0
      ? payload.downloadUrl
      : (typeof payload.latestUrl === 'string' ? payload.latestUrl : '');
    const downloadUrl = isSafeDownloadUrl(candidateUrl) ? candidateUrl : '';
    const sha256 = typeof payload.sha256 === 'string' && /^[a-f0-9]{64}$/i.test(payload.sha256)
      ? payload.sha256.toLowerCase()
      : '';

    const info = {
      fetchedAt: Date.now(),
      tag: tag,
      sizeBytes: sizeBytes,
      publishedAt: publishedAt,
      htmlUrl: htmlUrl,
      downloadUrl: downloadUrl,
      sha256: sha256,
    };
    return isValidReleaseInfo(info) ? info : null;
  }

  function extractReleaseInfo(payload) {
    if (!payload || typeof payload !== 'object') return null;
    const tag = typeof payload.tag_name === 'string' ? payload.tag_name.trim() : '';
    if (!tag) return null;

    let sizeBytes = 0;
    let downloadUrl = '';
    if (Array.isArray(payload.assets)) {
      const exact = payload.assets.find(function (asset) { return asset?.name === 'baton.exe'; });
      if (Number.isSafeInteger(exact?.size) && exact.size > 0) {
        sizeBytes = exact.size;
      }
      if (typeof exact?.browser_download_url === 'string' && isSafeDownloadUrl(exact.browser_download_url)) {
        downloadUrl = exact.browser_download_url;
      }
    }

    const htmlUrl = typeof payload.html_url === 'string' ? payload.html_url : '';
    const publishedAt = typeof payload.published_at === 'string' ? payload.published_at : '';

    const info = {
      fetchedAt: Date.now(),
      tag: tag,
      sizeBytes: sizeBytes,
      publishedAt: publishedAt,
      htmlUrl: htmlUrl,
      downloadUrl: downloadUrl,
    };
    return isValidReleaseInfo(info) ? info : null;
  }

  async function fetchJson(url, options) {
    const controller = typeof window.AbortController === 'function'
      ? new AbortController()
      : null;
    const timer = controller
      ? window.setTimeout(function () { controller.abort(); }, FETCH_TIMEOUT_MS)
      : 0;
    try {
      const response = await window.fetch(url, {
        ...options,
        signal: controller ? controller.signal : undefined,
      });
      if (!response || !response.ok) return null;
      return await response.json();
    } catch (_err) {
      return null;
    } finally {
      if (timer) window.clearTimeout(timer);
    }
  }

  async function initReleaseMetadata() {
    if (typeof window.fetch === 'function') {
      const localPayload = await fetchJson(LOCAL_RELEASE_URL, {
        cache: 'no-store',
        headers: { Accept: 'application/json' },
      });
      const localInfo = extractLocalReleaseInfo(localPayload);
      if (localInfo) {
        writeStorage('sessionStorage', CACHE_KEY, JSON.stringify(localInfo));
        applyReleaseInfo(localInfo);
        return;
      }
    }

    const cached = readCachedRelease();
    if (cached) {
      applyReleaseInfo(cached);
      return;
    }

    if (typeof window.fetch !== 'function') return;

    const githubPayload = await fetchJson(RELEASE_API, {
      headers: { Accept: 'application/vnd.github+json' },
    });
    const githubInfo = extractReleaseInfo(githubPayload);
    if (!githubInfo) return;
    writeStorage('sessionStorage', CACHE_KEY, JSON.stringify(githubInfo));
    applyReleaseInfo(githubInfo);
  }

  const PLUS_TERMS = ['#plus-1', '#plus-12', '#plus-24', '#plus-36'];

  function routePlusFromHome() {
    const path = window.location?.pathname;
    const hash = window.location?.hash;
    if ((path === '/' || path === '/index.html') && PLUS_TERMS.includes(hash)) {
      window.location.replace('/plus/' + hash);
      return true;
    }
    return false;
  }

  function initPlusChoice() {
    const terms = document.getElementById('plus-terms');
    if (!terms) return;
    const update = () => {
      const hash = window.location.hash;
      const choice = (PLUS_TERMS.includes(hash) ? hash : PLUS_TERMS[0]).slice(1);
      document.body.dataset.plusChoice = choice;
      for (const link of terms.querySelectorAll('[data-plus-term]')) {
        link.setAttribute('aria-current', String(link.dataset.plusTerm === choice));
      }
    };
    update();
    window.addEventListener('hashchange', update);
  }

  if (routePlusFromHome()) return;
  if (window.location?.pathname === '/' || window.location?.pathname === '/index.html') {
    window.addEventListener('hashchange', routePlusFromHome);
  }
  initThemeToggle();
  initPlusChoice();
  if (!document.body?.classList?.contains('purchase-page')) {
    initCopyButton();
    initReleaseMetadata();
  }
})();

/* Generated by scripts/build-landing-preview.mjs. */
/*
ProseMirror
  orderedmap 2.1.1: Copyright (C) 2016 by Marijn Haverbeke <marijn@haverbeke.berlin> and others
  prosemirror-model 1.25.12: Copyright (C) 2015-2017 by Marijn Haverbeke <marijn@haverbeke.berlin> and others
  prosemirror-transform 1.12.2: Copyright (C) 2015-2017 by Marijn Haverbeke <marijn@haverbeke.berlin> and others
  prosemirror-state 1.4.4: Copyright (C) 2015-2017 by Marijn Haverbeke <marijn@haverbeke.berlin> and others
  prosemirror-view 1.42.6: Copyright (C) 2015-2017 by Marijn Haverbeke <marijn@haverbeke.berlin> and others
  rope-sequence 1.3.4: Copyright (C) 2016 by Marijn Haverbeke <marijn@haverbeke.berlin>
  prosemirror-history 1.5.1: Copyright (C) 2015-2017 by Marijn Haverbeke <marijn@haverbeke.berlin> and others
  w3c-keyname 2.2.8: Copyright (C) 2016 by Marijn Haverbeke <marijn@haverbeke.berlin> and others
  prosemirror-keymap 1.2.3: Copyright (C) 2015-2017 by Marijn Haverbeke <marijn@haverbeke.berlin> and others
  prosemirror-commands 1.7.2: Copyright (C) 2015-2017 by Marijn Haverbeke <marijn@haverbeke.berlin> and others
  prosemirror-inputrules 1.5.1: Copyright (C) 2015-2017 by Marijn Haverbeke <marijn@haverbeke.berlin> and others
  prosemirror-gapcursor 1.4.1: Copyright (C) 2015-2017 by Marijn Haverbeke <marijn@haverbeke.berlin> and others
  prosemirror-tables 1.8.5: Copyright (C) 2015-2016 by Marijn Haverbeke <marijnh@gmail.com> and others

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
*/
if (document.getElementById("demo")) {
(() => {
  var Ep = Object.defineProperty;
  var Np = (e) => e;
  function Ap(e, t) {
    this[e] = Np.bind(null, t);
  }
  var Op = (e, t) => {
    for (var n in t)
      Ep(e, n, {
        get: t[n],
        enumerable: !0,
        configurable: !0,
        set: Ap.bind(t, n)
      });
  };
  var Mn = (e, t, n) => () => {
    if (e)
      try {
        t = e(e = 0);
      } catch (r) {
        n = [r];
      }
    if (n)
      throw n[0];
    return t;
  };

  function Tt(e) {
    let t = Dp[e], n = t || Tp[e], r = t ? Rp : _p, s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    if (s.setAttribute("viewBox", "0 0 24 24"), s.setAttribute("fill", "none"), s.setAttribute("stroke", "currentColor"), s.setAttribute("stroke-width", String(r.width)), s.setAttribute("stroke-linecap", r.cap), s.setAttribute("stroke-linejoin", r.join), s.setAttribute("aria-hidden", "true"), !n)
      return console.error("icons: unknown sign", e), s;
    for (let c of n.d || []) {
      let h = document.createElementNS("http://www.w3.org/2000/svg", "path");
      h.setAttribute("d", c), s.append(h);
    }
    for (let [c, h, d] of n.c || []) {
      let p = document.createElementNS("http://www.w3.org/2000/svg", "circle");
      p.setAttribute("cx", String(c)), p.setAttribute("cy", String(h)), p.setAttribute("r", String(d)), s.append(p);
    }
    for (let [c, h, d, p, y] of n.r || []) {
      let v = document.createElementNS("http://www.w3.org/2000/svg", "rect");
      v.setAttribute("x", String(c)), v.setAttribute("y", String(h)), v.setAttribute("width", String(d)), v.setAttribute("height", String(p)), v.setAttribute("rx", String(y)), v.setAttribute("ry", String(y)), s.append(v);
    }
    for (let [c, h, d, p] of n.l || []) {
      let y = document.createElementNS("http://www.w3.org/2000/svg", "line");
      y.setAttribute("x1", String(c)), y.setAttribute("y1", String(h)), y.setAttribute("x2", String(d)), y.setAttribute("y2", String(p)), s.append(y);
    }
    return s;
  }
  var Tp, Dp, _p, Rp;
  var dn = Mn(() => {
    Tp = {
      save: { from: "download", d: ["M12 15V3", "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4", "m7 10 5 5 5-5"] },
      calendar: { from: "calendar", d: ["M8 2v3", "M16 2v3", "M3 9h18"], r: [[3, 3, 18, 18, 2]] },
      search: { from: "search", d: ["m21 21-4.34-4.34"], c: [[11, 11, 8]] },
      update: { from: "download", d: ["M12 15V3", "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4", "m7 10 5 5 5-5"] },
      close: { from: "x", d: ["M18 6 6 18", "m6 6 12 12"] },
      add: { from: "plus", d: ["M5 12h14", "M12 5v14"] },
      prev: { from: "chevron-left", d: ["m15 18-6-6 6-6"] },
      next: { from: "chevron-right", d: ["m9 18 6-6-6-6"] },
      external: { from: "external-link", d: ["M15 3h6v6", "M10 14 21 3", "M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"] },
      hide: {
        from: "eye-off",
        d: [
          "M10.733 5.076a10.744 10.744 0 0 1 11.205 6.575 1 1 0 0 1 0 .696 10.747 10.747 0 0 1-1.444 2.49",
          "M14.084 14.158a3 3 0 0 1-4.242-4.242",
          "M17.479 17.499a10.75 10.75 0 0 1-15.417-5.151 1 1 0 0 1 0-.696 10.75 10.75 0 0 1 4.446-5.143",
          "m2 2 20 20"
        ]
      },
      expand: { from: "chevron-down", d: ["m6 9 6 6 6-6"] },
      "clear-session": {
        from: "broom-sparkles",
        d: [
          "M11 2v2",
          "M12 3h-2",
          "M13.5 10.5 22 2",
          "M14.734 13.841a2 2 0 00-.314-2.42L12.58 9.58a2 2 0 00-2.421-.314l-7.657 4.461A1 1 0 002.3 15.3l6.403 6.403a1 1 0 001.571-.204z",
          "M20 15v4",
          "M22 17h-4",
          "M4 4v4",
          "m5 18 2-2",
          "M6 6H2",
          "m7.699 10.7 5.602 5.601"
        ]
      },
      "transfer-policy": { from: "shield", d: ["M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"] },
      "to-present": { from: "arrow-down", d: ["M12 5v14", "m19 12-7 7-7-7"] },
      sent: { from: "check", d: ["M20 6 9 17l-5-5"] },
      voted: { from: "check", d: ["M20 6 9 17l-5-5"] },
      chosen: { from: "check", d: ["M20 6 9 17l-5-5"] },
      copied: { from: "check", d: ["M20 6 9 17l-5-5"] },
      retry: { from: "rotate-ccw", d: ["M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8", "M3 3v5h5"] },
      reload: { from: "rotate-ccw", d: ["M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8", "M3 3v5h5"] },
      "view-file": { from: "maximize-2", d: ["M15 3h6v6", "m21 3-7 7", "m3 21 7-7", "M9 21H3v-6"] },
      play: { from: "play", d: ["M5 5a2 2 0 0 1 3.008-1.728l11.997 6.998a2 2 0 0 1 .003 3.458l-12 7A2 2 0 0 1 5 19z"] },
      pause: { from: "pause", r: [[14, 3, 5, 18, 1], [5, 3, 5, 18, 1]] },
      sound: {
        from: "volume-2",
        d: [
          "M11 4.702a.705.705 0 0 0-1.203-.498L6.413 7.587A1.4 1.4 0 0 1 5.416 8H3a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2.416a1.4 1.4 0 0 1 .997.413l3.383 3.384A.705.705 0 0 0 11 19.298z",
          "M16 9a5 5 0 0 1 0 6",
          "M19.364 18.364a9 9 0 0 0 0-12.728"
        ]
      },
      muted: {
        from: "volume-x",
        d: [
          "M11 4.702a.7.7 0 0 0-1.203-.498L6.413 7.587A1.4 1.4 0 0 1 5.416 8H3a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2.416a1.4 1.4 0 0 1 .997.413l3.383 3.384A.7.7 0 0 0 11 19.298z",
          "m16.5 14.5 5-5",
          "m16.5 9.5 5 5"
        ]
      },
      copy: {
        from: "copy",
        d: ["M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"],
        r: [[8, 8, 14, 14, 2]]
      },
      undo: { from: "undo", d: ["M3 7v6h6", "M21 17a9 9 0 0 0-9-9 9 9 0 0 0-6 2.3L3 13"] },
      redo: { from: "redo", d: ["M21 7v6h-6", "M3 17a9 9 0 0 1 9-9 9 9 0 0 1 6 2.3l3 2.7"] },
      cut: {
        from: "scissors",
        d: ["M8.12 8.12 12 12", "M20 4 8.12 15.88", "M14.8 14.8 20 20"],
        c: [[6, 6, 3], [6, 18, 3]]
      },
      paste: {
        from: "clipboard-paste",
        d: [
          "M11 14h10",
          "M16 4h2a2 2 0 0 1 2 2v1.344",
          "m17 18 4-4-4-4",
          "M8 4H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 1.793-1.113"
        ],
        r: [[8, 2, 8, 4, 1]]
      },
      "paste-text": {
        from: "clipboard-type",
        d: [
          "M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2",
          "M9 12v-1h6v1",
          "M11 17h2",
          "M12 11v6"
        ],
        r: [[8, 2, 8, 4, 1]]
      },
      "select-all": {
        from: "square-dashed-text",
        d: [
          "M14 21h1",
          "M14 3h1",
          "M19 3a2 2 0 0 1 2 2",
          "M21 14v1",
          "M21 19a2 2 0 0 1-2 2",
          "M21 9v1",
          "M3 14v1",
          "M3 9v1",
          "M5 21a2 2 0 0 1-2-2",
          "M5 3a2 2 0 0 0-2 2",
          "M7 12h10",
          "M7 16h6",
          "M7 8h8",
          "M9 21h1",
          "M9 3h1"
        ]
      },
      "bot-keyboard": {
        from: "square-dashed-text",
        d: [
          "M14 21h1",
          "M14 3h1",
          "M19 3a2 2 0 0 1 2 2",
          "M21 14v1",
          "M21 19a2 2 0 0 1-2 2",
          "M21 9v1",
          "M3 14v1",
          "M3 9v1",
          "M5 21a2 2 0 0 1-2-2",
          "M5 3a2 2 0 0 0-2 2",
          "M7 12h10",
          "M7 16h6",
          "M7 8h8",
          "M9 21h1",
          "M9 3h1"
        ]
      },
      "copy-link": {
        from: "link",
        d: [
          "M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71",
          "M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"
        ]
      },
      edit: {
        from: "square-pen",
        d: [
          "M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7",
          "M18.375 2.625a1 1 0 0 1 3 3l-9.013 9.014a2 2 0 0 1-.853.505l-2.873.84a.5.5 0 0 1-.62-.62l.84-2.873a2 2 0 0 1 .506-.852z"
        ]
      },
      compose: {
        from: "square-pen",
        d: [
          "M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7",
          "M18.375 2.625a1 1 0 0 1 3 3l-9.013 9.014a2 2 0 0 1-.853.505l-2.873.84a.5.5 0 0 1-.62-.62l.84-2.873a2 2 0 0 1 .506-.852z"
        ]
      },
      delete: {
        from: "trash",
        d: [
          "M10 11v6",
          "M14 11v6",
          "M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6",
          "M3 6h18",
          "M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"
        ]
      },
      "delete-doc": {
        from: "file-x",
        d: [
          "M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z",
          "M14 2v5a1 1 0 0 0 1 1h5",
          "m14.5 12.5-5 5",
          "m9.5 12.5 5 5"
        ]
      },
      unreact: { from: "circle-minus", d: ["M8 12h8"], c: [[12, 12, 10]] },
      pin: {
        from: "pin",
        d: [
          "M12 17v5",
          "M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"
        ]
      },
      unpin: {
        from: "pin-off",
        d: [
          "M12 17v5",
          "M15 9.34V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H7.89",
          "m2 2 20 20",
          "M9 9v1.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h11"
        ]
      },
      home: {
        from: "house",
        d: [
          "M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8",
          "M3 10a2 2 0 0 1 .709-1.528l7-6a2 2 0 0 1 2.582 0l7 6A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"
        ]
      },
      settings: {
        from: "settings",
        d: [
          "M9.671 4.136a2.34 2.34 0 0 1 4.659 0 2.34 2.34 0 0 0 3.319 1.915 2.34 2.34 0 0 1 2.33 4.033 2.34 2.34 0 0 0 0 3.831 2.34 2.34 0 0 1-2.33 4.033 2.34 2.34 0 0 0-3.319 1.915 2.34 2.34 0 0 1-4.659 0 2.34 2.34 0 0 0-3.32-1.915 2.34 2.34 0 0 1-2.33-4.033 2.34 2.34 0 0 0 0-3.831A2.34 2.34 0 0 1 6.35 6.051a2.34 2.34 0 0 0 3.319-1.915"
        ],
        c: [[12, 12, 3]]
      },
      logout: {
        from: "log-out",
        d: ["m16 17 5-5-5-5", "M21 12H9", "M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"]
      },
      react: {
        from: "face-slightly-smiling-plus",
        d: [
          "M13.267 2.08a10 10 0 108.653 8.653",
          "M15 10V9",
          "M16 5h6",
          "M16.472 15a6 6 0 01-8.943 0",
          "M19 2v6",
          "M9 10V9"
        ]
      },
      emoji: {
        from: "face-slightly-smiling",
        d: ["M15 10V9", "M16.472 15a6 6 0 01-8.943 0", "M9 10V9"],
        c: [[12, 12, 10]]
      },
      recent: { from: "clock", d: ["M12 6v6l4 2"], c: [[12, 12, 10]] },
      sticker: {
        from: "sticker",
        d: [
          "M21 9a2.4 2.4 0 0 0-.706-1.706l-3.588-3.588A2.4 2.4 0 0 0 15 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2z",
          "M15 3v5a1 1 0 0 0 1 1h5",
          "M8 13h.01",
          "M16 13h.01",
          "M10 16s.8 1 2 1c1.3 0 2-1 2-1"
        ]
      },
      reply: { from: "reply", d: ["M20 18v-2a4 4 0 0 0-4-4H4", "m9 17-5-5 5-5"] },
      forward: { from: "forward", d: ["m15 17 5-5-5-5", "M4 18v-2a4 4 0 0 1 4-4h12"] },
      members: {
        from: "users",
        d: [
          "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2",
          "M16 3.128a4 4 0 0 1 0 7.744",
          "M22 21v-2a4 4 0 0 0-3-3.87"
        ],
        c: [[9, 7, 4]]
      },
      chat: {
        from: "users",
        d: [
          "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2",
          "M16 3.128a4 4 0 0 1 0 7.744",
          "M22 21v-2a4 4 0 0 0-3-3.87"
        ],
        c: [[9, 7, 4]]
      },
      invite: {
        from: "user-plus",
        d: ["M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"],
        c: [[9, 7, 4]],
        l: [[19, 8, 19, 14], [22, 11, 16, 11]]
      },
      kick: {
        from: "user-minus",
        d: ["M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"],
        c: [[9, 7, 4]],
        l: [[22, 11, 16, 11]]
      },
      leave: {
        from: "log-out",
        d: ["m16 17 5-5-5-5", "M21 12H9", "M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"]
      },
      "reset-link": { from: "rotate-ccw", d: ["M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8", "M3 3v5h5"] },
      materials: {
        from: "paperclip",
        d: [
          "m16 6-8.414 8.586a2 2 0 0 0 2.829 2.829l8.414-8.586a4 4 0 1 0-5.657-5.657l-8.379 8.551a6 6 0 1 0 8.485 8.485l8.379-8.551"
        ]
      },
      more: { from: "ellipsis", c: [[12, 12, 1], [19, 12, 1], [5, 12, 1]] },
      note: { from: "info", d: ["M12 16v-4", "M12 8h.01"], c: [[12, 12, 10]] },
      warn: {
        from: "triangle-alert",
        d: [
          "m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3",
          "M12 9v4",
          "M12 17h.01"
        ]
      },
      dm: {
        from: "message-circle",
        d: [
          "M2.992 16.342a2 2 0 0 1 .094 1.167l-1.065 3.29a1 1 0 0 0 1.236 1.168l3.413-.998a2 2 0 0 1 1.099.092 10 10 0 1 0-4.777-4.719"
        ]
      },
      disk: {
        from: "hard-drive",
        d: [
          "M10 16h.01",
          "M2.212 11.577a2 2 0 0 0-.212.896V18a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-5.527a2 2 0 0 0-.212-.896L18.55 5.11A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z",
          "M21.946 12.013H2.054",
          "M6 16h.01"
        ]
      },
      docs: {
        from: "file-text",
        d: [
          "M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z",
          "M14 2v5a1 1 0 0 0 1 1h5",
          "M10 9H8",
          "M16 13H8",
          "M16 17H8"
        ]
      },
      transcripts: { from: "mic", d: ["M12 19v3", "M19 10v2a7 7 0 0 1-14 0v-2"], r: [[9, 2, 6, 13, 3]] },
      favorites: {
        from: "bookmark",
        d: ["M17 3a2 2 0 0 1 2 2v15a1 1 0 0 1-1.496.868l-4.512-2.578a2 2 0 0 0-1.984 0l-4.512 2.578A1 1 0 0 1 5 20V5a2 2 0 0 1 2-2z"]
      },
      unread: {
        from: "mail",
        d: ["m22 7-8.991 5.727a2 2 0 0 1-2.009 0L2 7"],
        r: [[2, 4, 20, 16, 2]]
      },
      archive: {
        from: "archive",
        d: ["M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8", "M10 12h4"],
        r: [[2, 3, 20, 5, 1]]
      },
      image: {
        from: "image",
        d: ["m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"],
        c: [[9, 9, 2]],
        r: [[3, 3, 18, 18, 2]]
      },
      video: {
        from: "film",
        d: ["M7 3v18", "M3 7.5h4", "M3 12h18", "M3 16.5h4", "M17 3v18", "M17 7.5h4", "M17 16.5h4"],
        r: [[3, 3, 18, 18, 2]]
      },
      audio: { from: "music", d: ["M9 18V5l12-2v13"], c: [[6, 18, 3], [18, 16, 3]] },
      voice: { from: "mic", d: ["M12 19v3", "M19 10v2a7 7 0 0 1-14 0v-2"], r: [[9, 2, 6, 13, 3]] },
      command: { from: "command", d: ["M15 6v12a3 3 0 1 0 3-3H6a3 3 0 1 0 3 3V6a3 3 0 1 0-3 3h12a3 3 0 1 0-3-3"] },
      dictation: {
        from: "mic-audio-lines",
        d: ["M10 3v2.341", "M12 17v4", "M14 5v.341", "M18 5v13", "M2 10v3", "M22 10v3", "M6 6v11", "M9 21h6"],
        r: [[10, 9, 4, 8, 2]]
      },
      file: {
        from: "file",
        d: [
          "M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z",
          "M14 2v5a1 1 0 0 0 1 1h5"
        ]
      },
      mention: { from: "at-sign", d: ["M16 8v5a3 3 0 0 0 6 0v-1a10 10 0 1 0-4 8"], c: [[12, 12, 4]] },
      link: {
        from: "link",
        d: [
          "M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71",
          "M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"
        ]
      },
      product: {
        from: "shopping-bag",
        d: [
          "M16 10a4 4 0 0 1-8 0",
          "M3.103 6.034h17.794",
          "M3.4 5.467a2 2 0 0 0-.4 1.2V20a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6.667a2 2 0 0 0-.4-1.2l-2-2.667A2 2 0 0 0 17 2H7a2 2 0 0 0-1.6.8z"
        ]
      },
      poll: { from: "chart-column", d: ["M3 3v16a2 2 0 0 0 2 2h16", "M18 17V9", "M13 17V5", "M8 17v-3"] },
      post: {
        from: "newspaper",
        d: [
          "M15 18h-5",
          "M18 14h-8",
          "M4 22h16a2 2 0 0 0 2-2V4a2 2 0 0 0-2-2H8a2 2 0 0 0-2 2v16a2 2 0 0 1-4 0v-9a2 2 0 0 1 2-2h2"
        ],
        r: [[10, 6, 8, 4, 1]]
      },
      gift: {
        from: "gift",
        d: [
          "M12 7v14",
          "M20 11v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-8",
          "M7.5 7a1 1 0 0 1 0-5A4.8 8 0 0 1 12 7a4.8 8 0 0 1 4.5-5 1 1 0 0 1 0 5"
        ],
        r: [[3, 7, 18, 4, 1]]
      },
      graffiti: {
        from: "brush",
        d: [
          "m11 10 3 3",
          "M6.5 21A3.5 3.5 0 1 0 3 17.5a2.62 2.62 0 0 1-.708 1.792A1 1 0 0 0 3 21z",
          "M9.969 17.031 21.378 5.624a1 1 0 0 0-3.002-3.002L6.967 14.031"
        ]
      },
      story: {
        from: "book-open",
        d: [
          "M12 5v16",
          "M20.001 19A2 2 0 0022 17V5a2 2 0 00-1.999-2L16 3.002A5 5 0 0012 5a5 5 0 00-4-2H4a2 2 0 00-2 2v12a2 2 0 001.999 2H8a5 5 0 014 2 5 5 0 014-2z"
        ]
      },
      attachment: {
        from: "paperclip",
        d: [
          "m16 6-8.414 8.586a2 2 0 0 0 2.829 2.829l8.414-8.586a4 4 0 1 0-5.657-5.657l-8.379 8.551a6 6 0 1 0 8.485 8.485l8.379-8.551"
        ]
      },
      "video-message": {
        from: "circle-play",
        d: ["M9 9.003a1 1 0 0 1 1.517-.859l4.997 2.997a1 1 0 0 1 0 1.718l-4.997 2.997A1 1 0 0 1 9 14.996z"],
        c: [[12, 12, 10]]
      },
      call: {
        from: "phone",
        d: [
          "M13.832 16.568a1 1 0 0 0 1.213-.303l.355-.465A2 2 0 0 1 17 15h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2A18 18 0 0 1 2 4a2 2 0 0 1 2-2h3a2 2 0 0 1 2 2v3a2 2 0 0 1-.8 1.6l-.468.351a1 1 0 0 0-.292 1.233 14 14 0 0 0 6.392 6.384"
        ]
      },
      smartphone: {
        from: "smartphone",
        d: ["M12 18h.01"],
        r: [[5, 2, 14, 20, 2]]
      },
      "call-outgoing": {
        from: "phone-outgoing",
        d: [
          "m16 8 6-6",
          "M22 8V2h-6",
          "M13.832 16.568a1 1 0 0 0 1.213-.303l.355-.465A2 2 0 0 1 17 15h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2A18 18 0 0 1 2 4a2 2 0 0 1 2-2h3a2 2 0 0 1 2 2v3a2 2 0 0 1-.8 1.6l-.468.351a1 1 0 0 0-.292 1.233 14 14 0 0 0 6.392 6.384"
        ]
      },
      "call-incoming": {
        from: "phone-incoming",
        d: [
          "M16 2v6h6",
          "m22 2-6 6",
          "M13.832 16.568a1 1 0 0 0 1.213-.303l.355-.465A2 2 0 0 1 17 15h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2A18 18 0 0 1 2 4a2 2 0 0 1 2-2h3a2 2 0 0 1 2 2v3a2 2 0 0 1-.8 1.6l-.468.351a1 1 0 0 0-.292 1.233 14 14 0 0 0 6.392 6.384"
        ]
      },
      "call-missed": {
        from: "phone-missed",
        d: [
          "m16 2 6 6",
          "m22 2-6 6",
          "M13.832 16.568a1 1 0 0 0 1.213-.303l.355-.465A2 2 0 0 1 17 15h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2A18 18 0 0 1 2 4a2 2 0 0 1 2-2h3a2 2 0 0 1 2 2v3a2 2 0 0 1-.8 1.6l-.468.351a1 1 0 0 0-.292 1.233 14 14 0 0 0 6.392 6.384"
        ]
      },
      hand: {
        from: "hand",
        d: [
          "M18 11V6a2 2 0 0 0-2-2a2 2 0 0 0-2 2",
          "M14 10V4a2 2 0 0 0-2-2a2 2 0 0 0-2 2v2",
          "M10 10.5V6a2 2 0 0 0-2-2a2 2 0 0 0-2 2v8",
          "M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15"
        ]
      },
      "phone-off": {
        from: "phone-off",
        d: [
          "M10.1 13.9a14 14 0 0 0 3.732 2.668 1 1 0 0 0 1.213-.303l.355-.465A2 2 0 0 1 17 15h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2 18 18 0 0 1-12.728-5.272",
          "M22 2 2 22",
          "M4.76 13.582A18 18 0 0 1 2 4a2 2 0 0 1 2-2h3a2 2 0 0 1 2 2v3a2 2 0 0 1-.8 1.6l-.468.351a1 1 0 0 0-.292 1.233 14 14 0 0 0 .244.473"
        ]
      },
      "mic-off": {
        from: "mic-off",
        d: [
          "M12 19v3",
          "M15 9.34V5a3 3 0 0 0-5.68-1.33",
          "M16.95 16.95A7 7 0 0 1 5 12v-2",
          "M18.89 13.23A7 7 0 0 0 19 12v-2",
          "m2 2 20 20",
          "M9 9v3a3 3 0 0 0 5.12 2.12"
        ]
      },
      "video-call": {
        from: "video",
        d: ["m16 13 5.223 3.482a.5.5 0 0 0 .777-.416V7.87a.5.5 0 0 0-.752-.432L16 10.5"],
        r: [[2, 6, 14, 12, 2]]
      },
      "file-book": {
        from: "book-text",
        d: ["M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H19a1 1 0 0 1 1 1v18a1 1 0 0 1-1 1H6.5a1 1 0 0 1 0-5H20", "M8 11h8", "M8 7h6"]
      },
      "file-code": {
        from: "file-code",
        d: ["M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z", "M14 2v5a1 1 0 0 0 1 1h5", "M10 12.5 8 15l2 2.5", "m14 12.5 2 2.5-2 2.5"]
      },
      "file-braces": {
        from: "file-braces",
        d: ["M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z", "M14 2v5a1 1 0 0 0 1 1h5", "M10 12a1 1 0 0 0-1 1v1a1 1 0 0 1-1 1 1 1 0 0 1 1 1v1a1 1 0 0 0 1 1", "M14 18a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1 1 1 0 0 1-1-1v-1a1 1 0 0 0-1-1"]
      },
      "file-type": {
        from: "file-type",
        d: ["M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z", "M14 2v5a1 1 0 0 0 1 1h5", "M11 18h2", "M12 12v6", "M9 13v-.5a.5.5 0 0 1 .5-.5h5a.5.5 0 0 1 .5.5v.5"]
      },
      "file-cog": {
        from: "file-cog",
        d: ["M15 8a1 1 0 0 1-1-1V2a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8z", "M20 8v12a2 2 0 0 1-2 2h-4.182", "m3.305 19.53.923-.382", "M4 10.592V4a2 2 0 0 1 2-2h8", "m4.228 16.852-.924-.383", "m5.852 15.228-.383-.923", "m5.852 20.772-.383.924", "m8.148 15.228.383-.923", "m8.53 21.696-.382-.924", "m9.773 16.852.922-.383", "m9.773 19.148.922.383"],
        c: [[7, 18, 3]]
      },
      "file-terminal": {
        from: "file-terminal",
        d: ["M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z", "M14 2v5a1 1 0 0 0 1 1h5", "m8 16 2-2-2-2", "M12 18h4"]
      },
      "file-diff": {
        from: "file-diff",
        d: ["M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z", "M9 10h6", "M12 13V7", "M9 17h6"]
      },
      "file-chart-column": {
        from: "file-chart-column",
        d: ["M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z", "M14 2v5a1 1 0 0 0 1 1h5", "M8 18v-1", "M12 18v-6", "M16 18v-3"]
      },
      "file-doc": {
        from: "file-text",
        d: [
          "M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z",
          "M14 2v5a1 1 0 0 0 1 1h5",
          "M10 9H8",
          "M16 13H8",
          "M16 17H8"
        ]
      },
      "file-sheet": {
        from: "file-spreadsheet",
        d: [
          "M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z",
          "M14 2v5a1 1 0 0 0 1 1h5",
          "M8 13h2",
          "M14 13h2",
          "M8 17h2",
          "M14 17h2"
        ]
      },
      "file-slides": { from: "presentation", d: ["M2 3h20", "M21 3v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V3", "m7 21 5-5 5 5"] },
      "file-image": {
        from: "file-image",
        d: [
          "M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z",
          "M14 2v5a1 1 0 0 0 1 1h5",
          "m20 17-1.296-1.296a2.41 2.41 0 0 0-3.408 0L9 22"
        ],
        c: [[10, 12, 2]]
      },
      "file-audio": {
        from: "file-music",
        d: [
          "M11.65 22H18a2 2 0 0 0 2-2V8a2.4 2.4 0 0 0-.706-1.706l-3.588-3.588A2.4 2.4 0 0 0 14 2H6a2 2 0 0 0-2 2v10.35",
          "M14 2v5a1 1 0 0 0 1 1h5",
          "M8 20v-7l3 1.474"
        ],
        c: [[6, 20, 2]]
      },
      "file-video": {
        from: "file-play",
        d: [
          "M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z",
          "M14 2v5a1 1 0 0 0 1 1h5",
          "M15.033 13.44a.647.647 0 0 1 0 1.12l-4.065 2.352a.645.645 0 0 1-.968-.56v-4.704a.645.645 0 0 1 .967-.56z"
        ]
      },
      "file-archive": {
        from: "file-archive",
        d: [
          "M13.659 22H18a2 2 0 0 0 2-2V8a2.4 2.4 0 0 0-.706-1.706l-3.588-3.588A2.4 2.4 0 0 0 14 2H6a2 2 0 0 0-2 2v11.5",
          "M14 2v5a1 1 0 0 0 1 1h5",
          "M8 12v-1",
          "M8 18v-2",
          "M8 7V6"
        ],
        c: [[8, 20, 2]]
      },
      "chat-created": {
        from: "sparkles",
        d: [
          "M11.017 2.814a1 1 0 0 1 1.966 0l1.051 5.558a2 2 0 0 0 1.594 1.594l5.558 1.051a1 1 0 0 1 0 1.966l-5.558 1.051a2 2 0 0 0-1.594 1.594l-1.051 5.558a1 1 0 0 1-1.966 0l-1.051-5.558a2 2 0 0 0-1.594-1.594l-5.558-1.051a1 1 0 0 1 0-1.966l5.558-1.051a2 2 0 0 0 1.594-1.594z",
          "M20 2v4",
          "M22 4h-4"
        ],
        c: [[4, 20, 2]]
      },
      "member-added": {
        from: "user-plus",
        d: ["M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"],
        c: [[9, 7, 4]],
        l: [[19, 8, 19, 14], [22, 11, 16, 11]]
      },
      "member-removed": {
        from: "user-minus",
        d: ["M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"],
        c: [[9, 7, 4]],
        l: [[22, 11, 16, 11]]
      },
      service: { from: "asterisk", d: ["M12 5v14", "m18.065 8.496-12.125 7", "m5.94 8.504 12.125 7"] },
      notes: {
        from: "notebook",
        d: ["M2 6h4", "M2 10h4", "M2 14h4", "M2 18h4", "M16 2v20"],
        r: [[4, 2, 16, 20, 2]]
      },
      "notes-check": { from: "check", d: ["M20 6 9 17l-5-5"] },
      "notes-fmt-text": {
        from: "pilcrow",
        d: ["M13 4v16", "M17 4v16", "M19 4H9.5a4.5 4.5 0 0 0 0 9H13"]
      },
      "notes-fmt-h1": {
        from: "heading-1",
        d: ["M4 12h8", "M4 18V6", "M12 18V6", "m17 12 3-2v8"]
      },
      "notes-fmt-h2": {
        from: "heading-2",
        d: ["M4 12h8", "M4 18V6", "M12 18V6", "M21 18h-4c0-4 4-3 4-6 0-1.5-2-2.5-4-1"]
      },
      "notes-fmt-h3": {
        from: "heading-3",
        d: [
          "M4 12h8",
          "M4 18V6",
          "M12 18V6",
          "M17.5 10.5c1.7-1 3.5 0 3.5 1.5a2 2 0 0 1-2 2",
          "M17 17.5c2 1.5 4 .3 4-1.5a2 2 0 0 0-2-2"
        ]
      },
      "notes-fmt-h4": {
        from: "heading-4",
        d: ["M12 18V6", "M17 10v3a1 1 0 0 0 1 1h3", "M21 10v8", "M4 12h8", "M4 18V6"]
      },
      "notes-fmt-h5": {
        from: "heading-5",
        d: [
          "M4 12h8",
          "M4 18V6",
          "M12 18V6",
          "M17 13v-3h4",
          "M17 17.7c.4.2.8.3 1.3.3 1.5 0 2.7-1.1 2.7-2.5S19.8 13 18.3 13H17"
        ]
      },
      "notes-fmt-h6": {
        from: "heading-6",
        d: ["M4 12h8", "M4 18V6", "M12 18V6", "M20 10c-2 2-3 3.5-3 6"],
        c: [[19, 16, 2]]
      },
      underline: {
        from: "underline",
        d: ["M6 4v6a6 6 0 0 0 12 0V4"],
        l: [[4, 20, 20, 20]]
      },
      "notes-fmt-bold": {
        from: "bold",
        d: ["M6 12h9a4 4 0 0 1 0 8H7a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h7a4 4 0 0 1 0 8"]
      },
      "notes-fmt-italic": {
        from: "italic",
        l: [[19, 4, 10, 4], [14, 20, 5, 20], [15, 4, 9, 20]]
      },
      "notes-fmt-strike": {
        from: "strikethrough",
        d: ["M16 4H9a3 3 0 0 0-2.83 4", "M14 12a4 4 0 0 1 0 8H6"],
        l: [[4, 12, 20, 12]]
      },
      "notes-fmt-code": {
        from: "code",
        d: ["m16 18 6-6-6-6", "m8 6-6 6 6 6"]
      },
      "notes-fmt-bullet": {
        from: "list",
        d: ["M3 5h.01", "M3 12h.01", "M3 19h.01", "M8 5h13", "M8 12h13", "M8 19h13"]
      },
      "notes-fmt-ordered": {
        from: "list-ordered",
        d: [
          "M11 5h10",
          "M11 12h10",
          "M11 19h10",
          "M4 4h1v5",
          "M4 9h2",
          "M6.5 20H3.4c0-1 2.6-1.925 2.6-3.5a1.5 1.5 0 0 0-2.6-1.02"
        ]
      },
      "notes-fmt-task": {
        from: "list-todo",
        d: ["M13 5h8", "M13 12h8", "M13 19h8", "m3 17 2 2 4-4"],
        r: [[3, 4, 6, 6, 1]]
      },
      "notes-fmt-quote": {
        from: "text-quote",
        d: ["M17 5H3", "M21 12H8", "M21 19H8", "M3 12v7"]
      },
      "notes-fmt-code-block": {
        from: "square-code",
        d: ["m10 9-3 3 3 3", "m14 15 3-3-3-3"],
        r: [[3, 3, 18, 18, 2]]
      },
      "notes-fmt-rule": {
        from: "minus",
        d: ["M5 12h14"]
      },
      "notes-fmt-table": {
        from: "table",
        d: ["M12 3v18", "M3 9h18", "M3 15h18"],
        r: [[3, 3, 18, 18, 2]]
      },
      "notes-table-row-above": {
        from: "between-horizontal-start",
        d: ["m2 9 3 3-3 3"],
        r: [[8, 3, 13, 7, 1], [8, 14, 13, 7, 1]]
      },
      "notes-table-row-below": {
        from: "between-horizontal-end",
        d: ["m22 15-3-3 3-3"],
        r: [[3, 3, 13, 7, 1], [3, 14, 13, 7, 1]]
      },
      "notes-table-col-left": {
        from: "between-vertical-start",
        d: ["m15 2-3 3-3-3"],
        r: [[3, 8, 7, 13, 1], [14, 8, 7, 13, 1]]
      },
      "notes-table-col-right": {
        from: "between-vertical-end",
        d: ["m9 22 3-3 3 3"],
        r: [[3, 3, 7, 13, 1], [14, 3, 7, 13, 1]]
      },
      "notes-align-left": {
        from: "text-align-start",
        d: ["M21 5H3", "M15 12H3", "M17 19H3"]
      },
      "notes-align-center": {
        from: "text-align-center",
        d: ["M21 5H3", "M17 12H7", "M19 19H5"]
      },
      "notes-align-right": {
        from: "text-align-end",
        d: ["M21 5H3", "M21 12H9", "M21 19H7"]
      },
      "notes-unlink": {
        from: "unlink",
        d: [
          "m18.84 12.25 1.72-1.71h-.02a5.004 5.004 0 0 0-.12-7.07 5.006 5.006 0 0 0-6.95 0l-1.72 1.71",
          "m5.17 11.75-1.71 1.71a5.004 5.004 0 0 0 .12 7.07 5.006 5.006 0 0 0 6.95 0l1.71-1.71"
        ],
        l: [[8, 2, 8, 5], [2, 8, 5, 8], [16, 19, 16, 22], [19, 16, 22, 16]]
      },
      "notes-calendar-plus": {
        from: "calendar-plus",
        d: [
          "M16 19h6",
          "M16 2v4",
          "M19 16v6",
          "M21 12.598V6a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h8.5",
          "M3 10h18",
          "M8 2v4"
        ]
      },
      "notes-due-today": {
        from: "sun",
        d: [
          "M12 2v2",
          "M12 20v2",
          "m4.93 4.93 1.41 1.41",
          "m17.66 17.66 1.41 1.41",
          "M2 12h2",
          "M20 12h2",
          "m6.34 17.66-1.41 1.41",
          "m19.07 4.93-1.41 1.41"
        ],
        c: [[12, 12, 4]]
      },
      "notes-due-tomorrow": {
        from: "arrow-right",
        d: ["M5 12h14", "m12 5 7 7-7 7"]
      },
      "notes-due-overdue": {
        from: "clock-alert",
        d: ["M12 6v6l4 2", "M20 12v5", "M20 21h.01", "M21.25 8.2A10 10 0 1 0 16 21.16"]
      },
      "notes-image-plus": {
        from: "image-plus",
        d: [
          "M16 5h6",
          "M19 2v6",
          "M21 11.5V19a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h7.5",
          "m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"
        ],
        c: [[9, 9, 2]]
      },
      "notes-image-off": {
        from: "image-off",
        d: [
          "M10.41 10.41a2 2 0 1 1-2.83-2.83",
          "M3.59 3.59A1.99 1.99 0 0 0 3 5v14a2 2 0 0 0 2 2h14c.55 0 1.052-.22 1.41-.59",
          "M21 15V5a2 2 0 0 0-2-2H9"
        ],
        l: [[2, 2, 22, 22], [13.5, 13.5, 6, 21], [18, 12, 21, 15]]
      },
      repeat: {
        from: "repeat",
        d: ["m17 2 4 4-4 4", "M3 11v-1a4 4 0 0 1 4-4h14", "m7 22-4-4 4-4", "M21 13v1a4 4 0 0 1-4 4H3"]
      },
      "notes-chaos": {
        from: "shuffle",
        d: [
          "m18 14 4 4-4 4",
          "m18 2 4 4-4 4",
          "M2 18h1.973a4 4 0 0 0 3.3-1.7l5.454-8.6a4 4 0 0 1 3.3-1.7H22",
          "M2 6h1.972a4 4 0 0 1 3.6 2.2",
          "M22 18h-6.041a4 4 0 0 1-3.3-1.8l-.359-.45"
        ]
      },
      "notes-todo": {
        from: "square-check-big",
        d: ["M21 10.656V19a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h12.344", "m9 11 3 3L22 4"]
      },
      "notes-tags": {
        from: "tags",
        d: [
          "M13.172 2a2 2 0 0 1 1.414.586l6.71 6.71a2.4 2.4 0 0 1 0 3.408l-4.592 4.592a2.4 2.4 0 0 1-3.408 0l-6.71-6.71A2 2 0 0 1 6 9.172V3a1 1 0 0 1 1-1z",
          "M2 7v6.172a2 2 0 0 0 .586 1.414l6.71 6.71a2.4 2.4 0 0 0 3.191.193"
        ],
        c: [[10.5, 6.5, 0.5]]
      },
      "notes-hash": {
        from: "hash",
        l: [[4, 9, 20, 9], [4, 15, 20, 15], [10, 3, 8, 21], [16, 3, 14, 21]]
      },
      "notes-square-check": {
        from: "square-check",
        d: ["m9 12 2 2 4-4"],
        r: [[3, 3, 18, 18, 2]]
      }
    }, Dp = {
      "window-minimize": { l: [[5, 12, 19, 12]] },
      "window-maximize": { r: [[5, 5, 14, 14, 0]] },
      "window-restore": { r: [[5, 8, 11, 11, 0]], d: ["M8 8V5h11v11h-3"] },
      "window-close": { l: [[6, 6, 18, 18], [18, 6, 6, 18]] }
    }, _p = { width: 2, cap: "round", join: "round" }, Rp = { width: 1.5, cap: "butt", join: "miter" };
  });

  var Ma, Fs, Ca, Pp, zp, Bp, iu, au, Fp, Vs, $p, Vp, Hp, Ea = (e, t) => {
    if (t <= 0)
      return "";
    let n = e.charCodeAt(t - 1);
    return n >= 56320 && n <= 57343 && t >= 2 ? e.slice(t - 2, t) : e[t - 1];
  }, Wp = (e, t) => t >= e.length ? "" : String.fromCodePoint(e.codePointAt(t)), Bs = (e) => e === "" || Ca.test(e), rr = (e) => e !== "" && Pp.test(e), Tn = (e, t) => Object.assign({ type: e, prev: null, next: null }, t), $s = () => ({ head: null, tail: null }), Dn = (e, t) => {
    if (t.prev = e.tail, t.next = null, e.tail)
      e.tail.next = t;
    else
      e.head = t;
    return e.tail = t, t;
  }, br = (e, t) => {
    if (t.prev)
      t.prev.next = t.next;
    else
      e.head = t.next;
    if (t.next)
      t.next.prev = t.prev;
    else
      e.tail = t.prev;
    t.prev = t.next = null;
  }, xa = (e, t, n) => {
    let r = $s(), s = t.next;
    while (s && s !== n) {
      let c = s.next;
      br(e, s), Dn(r, s), s = c;
    }
    return r;
  }, lu = (e, t, n) => {
    if (n.prev = t, n.next = t.next, t.next)
      t.next.prev = n;
    else
      e.tail = n;
    t.next = n;
  }, jp = (e, t) => {
    let n = 0;
    while (e[t + n] === "`")
      n++;
    for (let r = t + n;r < e.length; ) {
      if (e[r] !== "`") {
        r++;
        continue;
      }
      let s = 0;
      while (e[r + s] === "`")
        s++;
      if (s === n) {
        let c = e.slice(t + n, r);
        if (c.length >= 2 && c[0] === " " && c[c.length - 1] === " " && c.trim() !== "")
          c = c.slice(1, -1);
        return { end: r + s, content: c, ticks: n };
      }
      r += s;
    }
    return { end: -1, ticks: n };
  }, Sa = (e) => e.replace(/\\([!-/:-@[-`{-~])/g, "$1"), qp = (e, t) => {
    let n = (d) => {
      while (d < e.length && (e[d] === " " || e[d] === "\t"))
        d++;
      return d;
    }, r = n(t), s = "";
    if (e[r] === "<") {
      let d = r + 1;
      for (;d < e.length; d++) {
        if (e[d] === "\\" && d + 1 < e.length && Fs.test(e[d + 1])) {
          d++;
          continue;
        }
        if (e[d] === ">" || e[d] === "<")
          break;
      }
      if (e[d] !== ">")
        return null;
      s = Sa(e.slice(r + 1, d)), r = d + 1;
    } else {
      let d = 0, p = r;
      for (;p < e.length; p++) {
        let y = e[p];
        if (y === "\\" && p + 1 < e.length && Fs.test(e[p + 1])) {
          p++;
          continue;
        }
        if (y === " " || y === "\t" || y.charCodeAt(0) < 32 || y === "")
          break;
        if (y === "(")
          d++;
        else if (y === ")") {
          if (d === 0)
            break;
          d--;
        }
      }
      if (d !== 0)
        return null;
      s = Sa(e.slice(r, p)), r = p;
    }
    let c = r;
    r = n(r);
    let h = null;
    if (r > c && (e[r] === '"' || e[r] === "'" || e[r] === "(")) {
      let d = e[r] === "(" ? ")" : e[r], p = r + 1;
      for (;p < e.length; p++) {
        if (e[p] === "\\" && p + 1 < e.length && Fs.test(e[p + 1])) {
          p++;
          continue;
        }
        if (e[p] === d)
          break;
        if (d === ")" && e[p] === "(")
          return null;
      }
      if (e[p] !== d)
        return null;
      h = Sa(e.slice(r + 1, p)), r = n(p + 1);
    }
    if (e[r] !== ")")
      return null;
    return { end: r + 1, href: s, title: h };
  }, cu = (e, t, n) => {
    let r = t;
    while (r < e.length && !Vs.test(e[r]) && e[r] !== "<" && !(n && e[r] === "]"))
      r++;
    let s = r, c = 0;
    for (let M = t;M < s; M++)
      c += e[M] === "(" ? 1 : e[M] === ")" ? -1 : 0;
    for (;; ) {
      let M = e[s - 1];
      if ("?!.,:*_~".includes(M)) {
        s--;
        continue;
      }
      if (M === ")" && c < 0) {
        s--, c++;
        continue;
      }
      if (M === ";") {
        let T = s - 2;
        while (T > t && $p.test(e[T]))
          T--;
        if (T < s - 2 && e[T] === "&") {
          s = T;
          continue;
        }
      }
      break;
    }
    let h = e.startsWith("https://", t) ? 8 : 7, v = e.slice(t + h, s).split(Vp)[0].replace(Hp, "").split(".");
    if (v.length < 2 || v.some((M) => !Fp.test(M)) || v.slice(-2).some((M) => M.includes("_")))
      return null;
    return { end: s, token: r };
  }, Na = (e, t, n) => {
    let r = Ea(e, t), s = Wp(e, n), c = !Bs(s) && (!rr(s) || Bs(r) || rr(r)), h = !Bs(r) && (!rr(r) || Bs(s) || rr(s));
    return { left: c, right: h, prev: r, next: s };
  }, su = (e, t) => {
    let n = /* @__PURE__ */ new Map, r = t ? t.nextDelim : e.delims;
    while (r) {
      if (!r.canClose) {
        r = r.nextDelim;
        continue;
      }
      let s = `${r.ch}${r.orig % 3}${r.canOpen ? 1 : 0}`, c = n.has(s) ? n.get(s) : t, h = r.prevDelim, d = null;
      while (h && h !== t && h !== c) {
        if (h.ch === r.ch && h.canOpen) {
          let M = (h.canClose || r.canOpen) && (h.orig + r.orig) % 3 === 0 && !(h.orig % 3 === 0 && r.orig % 3 === 0);
          if (r.ch === "~" ? h.n === r.n : !M) {
            d = h;
            break;
          }
        }
        h = h.prevDelim;
      }
      if (!d) {
        n.set(s, r.prevDelim);
        let M = r.nextDelim;
        if (!r.canOpen)
          no(e, r);
        r = M;
        continue;
      }
      let p = r.ch === "~" ? 2 : d.n >= 2 && r.n >= 2 ? 2 : 1, y = r.ch === "~" ? "strike" : p === 2 ? "strong" : "em";
      d.n -= p, r.n -= p, d.node.text = d.node.text.slice(0, d.n), r.node.text = r.node.text.slice(0, r.n);
      let v = Tn(y, { children: xa(e.nodes, d.node, r.node) });
      lu(e.nodes, d.node, v);
      for (let M = d.nextDelim;M && M !== r; ) {
        let T = M.nextDelim;
        no(e, M), M = T;
      }
      if (d.n === 0)
        br(e.nodes, d.node), no(e, d);
      if (r.n === 0) {
        let M = r.nextDelim;
        br(e.nodes, r.node), no(e, r), r = M;
      }
    }
    for (let s = t ? t.nextDelim : e.delims;s; ) {
      let c = s.nextDelim;
      no(e, s), s = c;
    }
  }, no = (e, t) => {
    if (t.prevDelim)
      t.prevDelim.nextDelim = t.nextDelim;
    else
      e.delims = t.nextDelim;
    if (t.nextDelim)
      t.nextDelim.prevDelim = t.prevDelim;
    else
      e.lastDelim = t.prevDelim;
    t.prevDelim = t.nextDelim = null;
  }, Kp = (e, t) => {
    if (t.prevDelim = e.lastDelim, t.nextDelim = null, e.lastDelim)
      e.lastDelim.nextDelim = t;
    else
      e.delims = t;
    e.lastDelim = t;
  }, Jp = (e) => {
    let t = [e];
    while (t.length) {
      let n = t.pop();
      for (let r = n.head;r; ) {
        let s = r.next;
        if (r.type === "link") {
          for (let c = r.children.head;c; ) {
            let h = c.next;
            br(r.children, c), s ? Up(n, s, c) : Dn(n, c), c = h;
          }
          br(n, r);
        } else if (r.children)
          t.push(r.children);
        r = s;
      }
    }
  }, Up = (e, t, n) => {
    if (n.next = t, n.prev = t.prev, t.prev)
      t.prev.next = n;
    else
      e.head = n;
    t.prev = n;
  }, uu = (e) => {
    let t = { nodes: $s(), delims: null, lastDelim: null, brackets: null }, n = "", r = () => {
      if (n)
        Dn(t.nodes, Tn("text", { text: n }));
      n = "";
    };
    for (let s = 0;s < e.length; ) {
      let c = e[s];
      if (c === "\\" && s + 1 < e.length && Fs.test(e[s + 1])) {
        n += e[s + 1], s += 2;
        continue;
      }
      if (c === "`") {
        let h = jp(e, s);
        if (h.end < 0) {
          n += "`".repeat(h.ticks), s += h.ticks;
          continue;
        }
        r(), Dn(t.nodes, Tn("code", { text: h.content })), s = h.end;
        continue;
      }
      if (c === "<") {
        let h = zp.exec(e.slice(s));
        if (h && Bp.has(h[1].toLowerCase())) {
          r();
          let d = `${h[1]}:${h[2]}`, p = Tn("link", { href: d, title: null, auto: !0, children: $s() });
          Dn(p.children, Tn("text", { text: d })), Dn(t.nodes, p), s += h[0].length;
          continue;
        }
      }
      if (c === "h" && iu.test(e.slice(s, s + 8)) && (s === 0 || au.test(Ea(e, s)))) {
        let h = cu(e, s, !!t.brackets);
        if (h) {
          r();
          let d = e.slice(s, h.end), p = Tn("link", { href: d, title: null, auto: !0, children: $s() });
          Dn(p.children, Tn("text", { text: d })), Dn(t.nodes, p), s = h.end;
          continue;
        }
      }
      if (c === "*" || c === "_" || c === "~") {
        let h = 0;
        while (e[s + h] === c)
          h++;
        if (c === "~" && h !== 2) {
          n += c.repeat(h), s += h;
          continue;
        }
        r();
        let d = Na(e, s, s + h), { left: p, right: y } = d;
        if (c === "_")
          p = d.left && (!d.right || rr(d.prev)), y = d.right && (!d.left || rr(d.next));
        let v = Dn(t.nodes, Tn("text", { text: c.repeat(h) }));
        if (p || y)
          Kp(t, { ch: c, n: h, orig: h, canOpen: p, canClose: y, node: v, prevDelim: null, nextDelim: null });
        s += h;
        continue;
      }
      if (c === "[" || c === "!" && e[s + 1] === "[") {
        r();
        let h = c === "!", d = Dn(t.nodes, Tn("text", { text: h ? "![" : "[" }));
        t.brackets = { node: d, image: h, start: s, active: !0, prev: t.brackets, delim: t.lastDelim }, s += h ? 2 : 1;
        continue;
      }
      if (c === "]") {
        r();
        let h = t.brackets;
        if (!h) {
          n += "]", s++;
          continue;
        }
        t.brackets = h.prev;
        let d = e[s + 1] === "(" && h.active ? qp(e, s + 2) : null;
        if (!d) {
          n += "]", s++;
          continue;
        }
        if (h.image) {
          h.node.image = { start: h.start, end: d.end, desc: e.slice(h.start + 2, s), href: d.href, title: d.title };
          let M = Dn(t.nodes, Tn("text", { text: "]" }));
          xa(t.nodes, h.node, M);
          for (let T = h.delim ? h.delim.nextDelim : t.delims;T; ) {
            let P = T.nextDelim;
            no(t, T), T = P;
          }
          h.node.text = e.slice(h.start, d.end), br(t.nodes, M), s = d.end;
          continue;
        }
        let p = Dn(t.nodes, Tn("text", { text: "" }));
        su(t, h.delim);
        let y = xa(t.nodes, h.node, p);
        Jp(y);
        let v = Tn("link", { href: d.href, title: d.title, auto: !1, children: y });
        lu(t.nodes, h.node, v), br(t.nodes, h.node), br(t.nodes, p);
        for (let M = t.brackets;M; M = M.prev)
          if (!M.image)
            M.active = !1;
        s = d.end;
        continue;
      }
      n += c, s++;
    }
    return r(), su(t, null), t.nodes;
  }, or = (e, t) => e === t || !!e && !!t && e.href === t.href && e.title === t.title && e.auto === t.auto, ro = (e, t) => e.length === t.length && e.every((n, r) => n === t[r]), Gp = (e) => {
    let t = [], n = (s, c, h) => {
      if (!s)
        return;
      let d = Ma.filter((y) => c.includes(y)), p = t[t.length - 1];
      if (p && ro(p.marks, d) && or(p.link, h))
        p.text += s;
      else
        t.push({ text: s, marks: d, link: h ? { href: h.href, title: h.title, auto: h.auto } : null });
    }, r = [{ node: e.head, marks: [], link: null }];
    while (r.length) {
      let s = r[r.length - 1], c = s.node;
      if (!c) {
        r.pop();
        continue;
      }
      if (s.node = c.next, c.type === "text")
        n(c.text, s.marks, s.link);
      else if (c.type === "code")
        n(c.text, [...s.marks, "code"], s.link);
      else if (c.type === "link")
        r.push({ node: c.children.head, marks: s.marks, link: { href: c.href, title: c.title, auto: c.auto } });
      else
        r.push({ node: c.children.head, marks: s.marks.includes(c.type) ? s.marks : [...s.marks, c.type], link: s.link });
    }
    return t;
  }, wn = (e) => Gp(uu(typeof e === "string" ? e : "")), Hs = (e) => e.map((t) => t.text).join(""), fu = (e) => {
    if (typeof e !== "string" || !e.startsWith("!["))
      return null;
    let t = e.length;
    while (t > 0 && (e.charCodeAt(t - 1) === 32 || e.charCodeAt(t - 1) === 9))
      t--;
    let n = e.slice(0, t), s = uu(n).head;
    if (!s || s.next || !s.image || s.image.start !== 0 || s.image.end !== n.length)
      return null;
    return { alt: Hs(wn(s.image.desc)), href: s.image.href, title: s.image.title };
  }, oo = (e) => {
    let t = typeof e === "string" ? e : "", n = [];
    for (let r = t.indexOf("http");r >= 0; r = t.indexOf("http", r + 1)) {
      if (!iu.test(t.slice(r, r + 8)) || r > 0 && !au.test(Ea(t, r)))
        continue;
      let s = cu(t, r, !1);
      if (!s)
        continue;
      n.push({ start: r, end: s.end, href: t.slice(r, s.end), token: s.token }), r = s.end - 1;
    }
    return n;
  };
  var so = Mn(() => {
    Ma = ["strong", "em", "strike", "code"], Fs = /[!-/:-@[-`{-~]/, Ca = /[\t\n\f\r\p{Zs}]/u, Pp = /[\p{P}\p{S}]/u, zp = /^<([A-Za-z][A-Za-z0-9+.-]{1,31}):([^\x00-\x20<>]*)>/, Bp = /* @__PURE__ */ new Set(["http", "https", "mailto"]), iu = /^https?:\/\//, au = /[\s*_~(]/u, Fp = /^[\p{L}\p{N}_-]+$/u, Vs = /\s/u, $p = /[A-Za-z0-9]/, Vp = /[/?#]/, Hp = /:\d+$/;
  });

  var Aa, Oa, Xp, Yp, Go = (e) => {
    let t = "";
    for (let s of e)
      t += s.link || s.marks.includes("code") ? "\x00".repeat(s.text.length) : s.text;
    let n = [], r = t.length;
    for (let s = t.indexOf("#");s !== -1; s = t.indexOf("#", s)) {
      if (s > 0 && !Yp.test(t[s - 1])) {
        s++;
        continue;
      }
      let c = [], h = 0, d = !1, p = s + 1;
      while (p < r) {
        if (Aa.lastIndex = p, !Aa.test(t))
          break;
        let y = Aa.lastIndex, v = y - p;
        if (h + (c.length ? 1 : 0) + v > 256) {
          p = y, d = !0;
          break;
        }
        let M = t.slice(p, y);
        if (c.length === 0 && !Xp.test(M)) {
          p = y;
          break;
        }
        if (p = y, c.length >= 16) {
          d = !0;
          break;
        }
        if (c.push(M), h += (c.length > 1 ? 1 : 0) + v, p >= r || t.charCodeAt(p) !== 47)
          break;
        p++;
      }
      if (d) {
        if (Oa.lastIndex = p, Oa.test(t))
          p = Oa.lastIndex;
      } else if (c.length) {
        let y = c.length === 1 ? c[0] : c.join("/");
        n.push({ start: s, end: s + 1 + y.length, path: y });
      }
      s = p;
    }
    return n;
  };
  var du = Mn(() => {
    Aa = /[\p{L}\p{M}\p{N}_-]+/uy, Oa = /[\p{L}\p{M}\p{N}_/-]+/uy, Xp = /\p{L}/u, Yp = /[\s(]/u;
  });

  var Qp, Zp, em, tm, nm, Ta, rm, om, Vr = (e) => e === 32 || e === 9, Da = (e) => {
    let t = 0;
    while (t < e.length && Vr(e.charCodeAt(t)))
      t++;
    return t === 0 ? e : e.slice(t);
  }, _a = (e) => {
    let t = e.length;
    while (t > 0 && Vr(e.charCodeAt(t - 1)))
      t--;
    return t === e.length ? e : e.slice(0, t);
  }, io = (e) => {
    let t = 0, n = e.length;
    while (t < n && Vr(e.charCodeAt(t)))
      t++;
    while (n > t && Vr(e.charCodeAt(n - 1)))
      n--;
    return t === 0 && n === e.length ? e : e.slice(t, n);
  }, sm = (e) => {
    let t = e.length;
    while (t > 0 && Vr(e.charCodeAt(t - 1)))
      t--;
    let n = t;
    while (t > 0 && e.charCodeAt(t - 1) === 35)
      t--;
    if (t === n)
      return e;
    if (t === 0)
      return "";
    if (!Vr(e.charCodeAt(t - 1)))
      return e;
    while (t > 0 && Vr(e.charCodeAt(t - 1)))
      t--;
    return e.slice(0, t);
  }, Ws = (e) => {
    let t = 0, n = 0;
    for (;n < e.length; n++)
      if (e[n] === " ")
        t++;
      else if (e[n] === "\t")
        t += 4 - t % 4;
      else
        break;
    return { cols: t, len: n };
  }, Ra = (e) => {
    let t = typeof e === "string" ? om.exec(e) : null;
    if (!t)
      return !1;
    let n = Number(t[1]), r = Number(t[2]), s = Number(t[3]), c = n % 4 === 0 && (n % 100 !== 0 || n % 400 === 0) ? 29 : 28;
    return r >= 1 && r <= 12 && s >= 1 && s <= [31, c, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][r - 1];
  }, im = (e) => {
    let t = e.lastIndexOf("\uD83D\uDCC5");
    if (t < 0 || t > 0 && e[t - 1] !== " " && e[t - 1] !== "\t")
      return { content: e, due: null };
    let n = rm.exec(e.slice(t));
    if (!n || !Ra(n[1]))
      return { content: e, due: null };
    let r = t;
    while (r > 0 && (e[r - 1] === " " || e[r - 1] === "\t"))
      r--;
    return { content: e.slice(0, r), due: n[1] };
  }, Hr = (e) => {
    let t = [], n = 0;
    Ta.lastIndex = 0;
    for (let r = Ta.exec(e);r; r = Ta.exec(e))
      t.push({ text: e.slice(n, r.index), eol: r[0] }), n = r.index + r[0].length;
    return t.push({ text: e.slice(n), eol: "" }), t;
  }, am = (e) => {
    let t = 0, n = 0;
    while (e[n] === ">")
      if (t++, n++, e[n] === " " || e[n] === "\t")
        n++;
    return t ? { depth: t, len: n } : null;
  }, lm = (e) => {
    let t = Ws(e.text), n = e.text.slice(t.len), r = { text: e.text, indent: t.cols }, s = (h) => ({ ...r, kind: h, content: n });
    if (n.trim().length === 0)
      return { ...r, kind: "blank", content: "" };
    if (t.cols <= 3) {
      let h = Qp.exec(n);
      if (h && !(h[1][0] === "`" && h[2].includes("`"))) {
        let y = h[2].trim();
        return { ...s("fence"), content: y, fence: { char: h[1][0], size: h[1].length, info: y, closing: !1 } };
      }
      let d = am(n);
      if (d)
        return { ...r, kind: "quote", depth: d.depth, content: n.slice(d.len) };
      let p = Zp.exec(n);
      if (p) {
        let y = sm(p[2] ?? "").trim();
        return { ...r, kind: "heading", level: p[1].length, content: y };
      }
      if (em.test(n))
        return s("rule");
    }
    let c = tm.exec(n);
    if (c) {
      let h = c[3] ?? "", d = null, p = nm.exec(h);
      if (p)
        d = p[1] === " " ? "open" : "done", h = h.slice(p[0].length);
      let y = c[1], v = d ? im(h) : { content: h, due: null };
      return { ...r, kind: "item", marker: y, ordered: !"-*+".includes(y), task: d, due: v.due, content: v.content };
    }
    return s("text");
  }, cm = (e, t) => {
    let n = Ws(e.text);
    if (n.cols > 3)
      return !1;
    let r = e.text.slice(n.len), s = 0;
    while (s < r.length && r[s] === t.char)
      s++;
    return s >= t.size && r.slice(s).trim().length === 0;
  }, hu, um = (e, t, n) => {
    for (let r = t;r < e.length; ) {
      if (e[r] !== "`") {
        r++;
        continue;
      }
      let s = 0;
      while (e[r + s] === "`")
        s++;
      if (s === n)
        return r;
      r += s;
    }
    return -1;
  }, fm = (e) => {
    for (let t = 0;t < e.length; ) {
      let n = e[t];
      if (n === "\\")
        t += 2;
      else if (n === "`") {
        let r = 0;
        while (e[t + r] === "`")
          r++;
        let s = um(e, t + r, r);
        t = s < 0 ? t + r : s + r;
      } else if (n === "|")
        return !0;
      else
        t++;
    }
    return !1;
  }, sr = (e) => {
    if (!fm(e))
      return null;
    let t = io(e);
    if (t[0] === "|")
      t = t.slice(1);
    if (t[t.length - 1] === "|" && t[t.length - 2] !== "\\")
      t = t.slice(0, -1);
    let n = [], r = "";
    for (let s = 0;s < t.length; s++)
      if (t[s] === "\\" && t[s + 1] === "|")
        r += "|", s++;
      else if (t[s] === "|")
        n.push(io(r)), r = "";
      else
        r += t[s];
    return n.push(io(r)), n;
  }, Ia = (e) => {
    let t = sr(e);
    if (!t || !t.every((n) => hu.test(n)))
      return null;
    return t.map((n) => {
      let r = hu.exec(n);
      return r[1] && r[2] ? "center" : r[1] ? "left" : r[2] ? "right" : null;
    });
  }, Wr = (e, t) => {
    if (t) {
      if (cm(e, t))
        return { line: { kind: "fence", text: e.text, indent: Ws(e.text).cols, content: "", fence: { char: t.char, size: t.size, info: "", closing: !0 } }, open: null };
      return { line: { kind: "code", text: e.text, indent: Ws(e.text).cols, content: e.text }, open: t };
    }
    let n = lm(e);
    return { line: n, open: n.kind === "fence" ? n.fence : null };
  };
  var Xo = Mn(() => {
    Qp = /^(`{3,}|~{3,})([\s\S]*)$/, Zp = /^(#{1,6})(?:[ \t]+([\s\S]*))?$/, em = /^(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/, tm = /^([-*+]|\d{1,9}[.)])(?:([ \t]+)([\s\S]*))?$/, nm = /^\[([ xX])\](?:[ \t]+|$)/, Ta = /\r\n|\r|\n/g, rm = /^\u{1F4C5}[ \t]?(\d{4}-\d{2}-\d{2})[ \t]*$/u, om = /^(\d{4})-(\d{2})-(\d{2})$/, hu = /^(:?)-+(:?)$/;
  });

  var ao = 1e5, dm = (e, t) => {
    switch (e.kind) {
      case "heading":
        return t.stack.length = 0, { type: "heading", level: e.level, runs: wn(e.content) };
      case "quote":
        return t.stack.length = 0, { type: "quote", depth: e.depth, runs: wn(e.content) };
      case "rule":
        return t.stack.length = 0, { type: "rule" };
      case "item": {
        while (t.stack.length && t.stack[t.stack.length - 1] >= e.indent)
          t.stack.pop();
        let n = t.stack.length;
        t.stack.push(e.indent);
        let r = e.ordered, s = r ? e.marker.slice(-1) : e.marker;
        return { type: "item", ordered: r, marker: s, number: r ? Number(e.marker.slice(0, -1)) : null, task: e.task, due: e.due, level: n, runs: wn(e.content) };
      }
      default:
        if (e.text.length > 0 && e.indent === 0 && e.kind === "text")
          t.stack.length = 0;
        return { type: "paragraph", runs: wn(e.text) };
    }
  }, lo = (e) => e.kind === "text" && e.indent <= 3 ? Ia(e.text) : null, co = (e, t) => {
    if (!(e.kind === "text" && (e.indent === 0 || e.indent <= 3 && t.length === 0)))
      return null;
    let n = sr(e.text);
    return n && n.length <= ao ? n : null;
  }, pu = (e, t, n, r) => {
    let s = co(n, r);
    if (!s || !e[t + 1])
      return null;
    let c = lo(Wr(e[t + 1], null).line);
    return c && c.length === s.length ? s : null;
  }, hm = (e, t) => e.kind === "text" && (e.indent === 0 || e.indent <= 3 && t.length === 0) ? fu(e.content) : null, pm = (e, t, n, r) => {
    r.stack.length = 0;
    let s = (v) => e[v].text + e[v].eol, c = [{ raw: n, src: s(t) }], h = n.length, d = t + 2;
    for (;d < e.length; d++) {
      let { line: v } = Wr(e[d], null), M = v.kind === "text" ? sr(v.text) : null;
      if (!M)
        break;
      if (pu(e, d, v, r.stack))
        break;
      let T = M.length > h ? M.length : h;
      if ((c.length + 1) * T > ao)
        break;
      h = T, c.push({ raw: M, src: s(d) });
    }
    let p = Ia(e[t + 1].text);
    while (p.length < h)
      p.push(null);
    return { block: {
      type: "table",
      align: p,
      rows: c.map((v) => {
        let M = v.raw.map(wn);
        while (M.length < h)
          M.push([]);
        return { cells: M, src: v.src };
      }),
      delimiter: s(t + 1)
    }, next: d };
  }, La = (e, t, n) => {
    let r = Wr(e[t], null);
    if (r.line.kind !== "fence") {
      let h = pu(e, t, r.line, n.stack);
      if (h)
        return pm(e, t, h, n);
      let d = hm(r.line, n.stack);
      if (d)
        return n.stack.length = 0, { block: { type: "image", ...d }, next: t + 1 };
      return { block: dm(r.line, n), next: t + 1 };
    }
    n.stack.length = 0;
    let s = [], c = t + 1;
    for (;c < e.length; c++) {
      let h = Wr(e[c], r.open);
      if (h.line.kind === "fence") {
        c++;
        break;
      }
      s.push(h.line.text);
    }
    return { block: { type: "code", info: r.line.fence.info, code: s.join(`
`) }, next: c };
  }, $n = (e) => {
    let n = Hr(typeof e === "string" ? e : ""), r = { stack: [] }, s = [];
    for (let c = 0;c < n.length; ) {
      let h = La(n, c, r);
      h.block.src = n.slice(c, h.next).map((d) => d.text + d.eol).join(""), s.push(h.block), c = h.next;
    }
    return { blocks: s, eol: n.length > 1 ? n[0].eol : `
` };
  };
  var js = Mn(() => {
    Xo();
    so();
  });

  var uo, Ks, mm, wr, Yo = (e) => e.map((t) => t.text).join(""), qs = (e, t) => e.marks.filter((n) => n !== "code" && !t.has(n)), Pa = (e) => e === " " || e === "\t" || e === `
` || e === "\f" || e === "\r" || e.charCodeAt(0) >= 128 && Ca.test(e), gm = (e) => {
    let t = 0;
    while (t < e.length && Pa(e[t]))
      t++;
    return t;
  }, vm = (e) => {
    let t = e.length;
    while (t > 0 && Pa(e[t - 1]))
      t--;
    return t;
  }, mu = (e, t, n) => (n.plain || !e.marks.includes("code")) && e.text.length > 0 && Pa(e.text[t ? 0 : e.text.length - 1]), ym, gu = (e, t, n) => t.auto && t.title === null && Yo(e) === t.href && ym.test(t.href) && e.every((r) => !r.marks.includes("code") && ro(n(r), n(e[0]))), Qo = (e, t) => {
    let n = [], r = [], s = (y) => t.plain ? null : y.link, c = (y) => r.some((v) => v.kind === y), h = (y, v, M) => y.kind === "link" || y.kind === "auto" ? or(y.link, M) : v.includes(y.kind), d = (y, v) => {
      r.push({ kind: y, link: v }), n.push(y === "auto" ? { auto: v } : { open: y, link: v });
    }, p = (y, v) => {
      let M = (T) => {
        let P = y;
        while (P + 1 < e.length && qs(e[P + 1], t.drop).includes(T))
          P++;
        return P;
      };
      return uo.filter((T) => v.includes(T) && !c(T)).map((T) => [T, M(T)]).sort((T, P) => P[1] - T[1]).map(([T]) => T);
    };
    for (let y = 0;y < e.length; y++) {
      let v = s(e[y]), M = qs(e[y], t.drop), T = 0;
      while (T < r.length && h(r[T], M, v))
        T++;
      while (r.length > T) {
        let P = r.pop();
        n.push({ close: P.kind, link: P.link });
      }
      if (v && !c("link") && !c("auto")) {
        let P = y;
        while (P + 1 < e.length && or(s(e[P + 1]), v))
          P++;
        let I = e.slice(y, P + 1), Y = gu(I, v, (V) => qs(V, t.drop));
        if (Y || mu(I[0], !0, t) || mu(I[I.length - 1], !1, t)) {
          for (let V of p(y, M))
            if (I.every((q) => qs(q, t.drop).includes(V)))
              d(V);
        }
        if (Y) {
          d("auto", v), n[n.length - 1].runs = [y, P], y = P;
          continue;
        }
        d("link", v);
      }
      for (let P of p(y, M))
        d(P);
      n.push({ run: y });
    }
    while (r.length) {
      let y = r.pop();
      n.push({ close: y.kind, link: y.link });
    }
    return n;
  }, ir = (e) => {
    let t = [];
    for (let n of e) {
      if (!n || typeof n.text !== "string" || n.text === "")
        continue;
      let r = n.text.replace(wr, " "), s = Ma.filter((d) => (n.marks || []).includes(d)), c = n.link ? { href: `${n.link.href ?? ""}`.replace(wr, ""), title: typeof n.link.title === "string" ? n.link.title.replace(wr, " ") : null, auto: !!n.link.auto } : null, h = t[t.length - 1];
      if (h && ro(h.marks, s) && or(h.link, c))
        h.text += r;
      else
        t.push({ text: r, marks: s, link: c });
    }
    return t;
  }, Js = (e) => {
    let t = e.map((n) => ({ ...n }));
    for (let n = 0;n < t.length; ) {
      if (!t[n].link) {
        n++;
        continue;
      }
      let r = n;
      while (r < t.length && or(t[r].link, t[n].link))
        r++;
      let s = t.slice(n, r);
      if (t[n].link.auto && !gu(s, t[n].link, (c) => c.marks))
        for (let c = n;c < r; c++)
          t[c].link = { ...t[c].link, auto: !1 };
      n = r;
    }
    return ir(t);
  }, jr = (e) => {
    let t = e;
    for (;; ) {
      let n = Qo(t, mm), r = null;
      for (let d = 0;d < n.length && !r; d++) {
        let p = n[d].run;
        if (p === void 0 || t[p].marks.includes("code"))
          continue;
        let y = [];
        for (let I = d - 1;I >= 0 && uo.includes(n[I].open); I--)
          y.push(n[I].open);
        let v = [];
        for (let I = d + 1;I < n.length && uo.includes(n[I].close); I++)
          v.push(n[I].close);
        let M = t[p].text, T = y.length ? gm(M) : 0, P = v.length ? vm(M) : M.length;
        if (T > 0)
          r = { i: p, at: T, ws: "head", marks: y };
        else if (P < M.length)
          r = { i: p, at: P, ws: "tail", marks: v };
      }
      if (!r)
        return t;
      let s = t[r.i], c = { ...s, marks: s.marks.filter((d) => !r.marks.includes(d)) }, h = [
        { ...r.ws === "head" ? c : s, text: s.text.slice(0, r.at) },
        { ...r.ws === "head" ? s : c, text: s.text.slice(r.at) }
      ];
      t = ir([...t.slice(0, r.i), ...h, ...t.slice(r.i + 1)]);
    }
  }, qr = (e, t, n) => {
    let r = e.map((s) => ({ ...s }));
    while (r.length) {
      let s = n ? 0 : r.length - 1;
      if (r[s].link || r[s].marks.length)
        break;
      if (r[s].text = t(r[s].text), r[s].text)
        break;
      r.splice(s, 1);
    }
    return r;
  };
  var za = Mn(() => {
    so();
    uo = ["strong", "em", "strike"], Ks = /* @__PURE__ */ new Set, mm = { drop: Ks, plain: !1 }, wr = /\r\n|\r|\n/g, ym = /^(?:https?|mailto):[^\x00-\x20<>]*$/i;
  });

  function* Us(e) {
    yield* Gs, yield* Nm(e);
  }
  var km, ku, bm = 4000000, es = (e, t) => e.length === t.length && e.every((n, r) => n.text === t[r].text && ro(n.marks, t[r].marks) && or(n.link, t[r].link)), wm = (e, t) => e.align.length === t.align.length && e.align.every((n, r) => n === t.align[r]) && e.rows.length === t.rows.length && e.rows.every((n, r) => n.cells.length === t.rows[r].cells.length && n.cells.every((s, c) => es(s, t.rows[r].cells[c]))), ho = (e, t) => !!e && !!t && e.type === t.type && (e.type === "table" ? wm(e, t) : km[e.type].every((n) => e[n] === t[n]) && (e.type === "rule" || e.type === "code" || e.type === "image" || es(e.runs, t.runs))), Un = (e, t) => {
    let n = Hr(e), r = { stack: t.slice() }, s = La(n, 0, r), c = s.next === n.length, h = s.next === n.length - 1 && n[s.next].text === "";
    return c || h ? { block: s.block, stack: r.stack, hasBreak: h } : null;
  }, Sm = (e) => {
    let t = 0;
    for (let n of e)
      if (n === "(")
        t++;
      else if (n === ")" && --t < 0)
        return !1;
    return t === 0;
  }, bu = (e) => e === "" || /[\s<>\x5c\x00-\x1f\x7f]/.test(e) || !Sm(e) ? `<${e.replace(/[\\<>]/g, (t) => "\\" + t)}>` : e, wu = (e) => e === null || e === void 0 ? "" : ` "${e.replace(/[\x5c"]/g, (t) => "\\" + t)}"`, xm = (e) => {
    let t = 0;
    for (let s of e.match(/`+/g) || [])
      t = Math.max(t, s.length);
    let n = "`".repeat(t + 1), r = e[0] === "`" || e[e.length - 1] === "`" || e[0] === " " && e[e.length - 1] === " " && e.trim() !== "" ? " " : "";
    return n + r + e + r + n;
  }, fo = (e, t, n = Qo(e, t)) => {
    let r = [], s = (p, y = null) => r.push({ s: p, esc: null, d: y }), c = { strong: t.strong, em: t.em, strike: "~~" }, h = (p, y) => t.per && t.per.has(p) ? t.per.get(p) : c[y], d = !1;
    for (let p = 0;p < n.length; p++) {
      let y = n[p];
      if (y.run !== void 0) {
        let v = e[y.run];
        if (!t.plain && v.marks.includes("code"))
          s(xm(v.text));
        else
          for (let M of v.text) {
            if (d && Vs.test(M))
              d = !1;
            if (r.push({ s: M, esc: ku.test(M) ? !d : null, d: null }), M === "<")
              d = !1;
          }
      } else if (y.auto)
        s(t.bare ? y.auto.href : `<${y.auto.href}>`), d = t.bare;
      else if (y.open)
        s(y.open === "link" ? "[" : h(p, y.open), y.open === "link" ? null : { open: !0, tok: p });
      else if (y.close === "link")
        s(`](${bu(y.link.href)}${wu(y.link.title)})`);
      else if (y.close !== "auto")
        s(h(p, y.close), { open: !1, tok: p });
    }
    return r;
  }, _n = (e) => {
    let t = "";
    for (let n of e)
      t += n.esc ? "\\" + n.s : n.s;
    return t;
  }, Mm, Cm = (e) => {
    let t = e.info.includes("`") ? "~" : "`", n = 0;
    for (let r of e.code.split(`
`)) {
      let s = Mm[t].exec(r);
      if (s)
        n = Math.max(n, s[1].length);
    }
    return t.repeat(Math.max(3, n + 1));
  }, Em = (e, t) => {
    switch (e.type) {
      case "heading":
        return "#".repeat(e.level) + (e.runs.length ? " " : "");
      case "quote":
        return e.runs.length ? "> ".repeat(e.depth) : ">" + " >".repeat(e.depth - 1);
      case "item": {
        let n = Math.min(e.level, t.stack.length), r = n > 0 ? t.stack[n - 1] + 1 : 0, s = t.stack.length > n ? t.stack[n] : 1 / 0, c = Math.min(Math.max(n > 0 ? t.cols[n - 1] ?? r : 0, r), s), h = e.ordered ? `${e.number}${e.marker}` : e.marker, d = e.task === "open" ? " [ ]" : e.task === "done" ? " [x]" : "";
        return " ".repeat(c) + h + d + (e.runs.length ? " " : "");
      }
      default:
        return "";
    }
  }, $a = (e) => e.type === "item" && e.due ? ` \uD83D\uDCC5 ${e.due}` : "", Gs, Zo, vu = (e) => e.runs ? Yo(e.runs) : e.code ?? "", yu, Nm = (e) => [!0, !1].map((t) => {
    let n = { em: "*", strong: "**", bare: t, drop: Ks, plain: !1 }, r = Qo(e, n), s = /* @__PURE__ */ new Map, c = (d, p) => {
      let y = d + p;
      while (y >= 0 && y < r.length && r[y].close === "auto")
        y += p;
      return y >= 0 && y < r.length ? y : -1;
    }, h = (d, p) => {
      let y = c(d, p);
      if (y < 0)
        return { cls: "edge", ch: null };
      let v = r[y], M = null;
      if (v.run !== void 0)
        M = e[v.run].marks.includes("code") ? "`" : p < 0 ? Array.from(e[v.run].text).pop() : String.fromCodePoint(e[v.run].text.codePointAt(0));
      else if (v.auto)
        M = !t ? "<" : p < 0 ? Array.from(v.auto.href).pop() : v.auto.href[0];
      else if (yu.has(v.open || v.close))
        return { cls: "punct", ch: s.has(y) ? s.get(y)[0] : null };
      else
        return { cls: "punct", ch: null };
      return { cls: Vs.test(M) ? "ws" : rr(M) ? "punct" : "word", ch: null };
    };
    for (let d = 0;d < r.length; d++) {
      let p = r[d].open;
      if (!yu.has(p))
        continue;
      let y = d + 1;
      while (r[y].close !== p)
        y++;
      let v = [h(d, -1), h(d, 1), h(y, -1), h(y, 1)], M = v[0].cls !== "word" && v[3].cls !== "word", T = (Y) => v.some((ve) => ve.ch === Y), P = M && !T("_") ? "_" : !T("*") ? "*" : M ? "_" : "*", I = p === "strong" ? P + P : P;
      s.set(d, I), s.set(y, I);
    }
    return n.per = s, n;
  }), Ha = (e, t, n) => {
    let r = Math.max(16, Math.floor(bm / Math.max(1, n))), s = null, c = (h) => {
      if (!h.length || r <= 0)
        return;
      r--;
      for (let y of h)
        y.esc = !1;
      let d = t();
      if (d) {
        s = d;
        return;
      }
      for (let y of h)
        y.esc = !0;
      if (h.length === 1)
        return;
      let p = h.length >> 1;
      c(h.slice(0, p)), c(h.slice(p));
    };
    return c(e.filter((h) => h.esc)), s;
  }, Wa = (e) => {
    let t = Qo(e, Gs[0]), n = fo(e, Gs[0], t), r = "", s = [];
    for (let d of n)
      s.push(r.length), r += d.esc ? "\\" + d.s : d.s;
    let c = /* @__PURE__ */ new Set;
    for (let d = 0;d < n.length; ) {
      if (!n[d].d) {
        d++;
        continue;
      }
      let p = d;
      while (p + 1 < n.length && n[p + 1].d && n[p + 1].s[0] === n[d].s[0])
        p++;
      let y = Na(r, s[d], s[p] + n[p].s.length);
      for (let v = d;v <= p; v++)
        if (!(n[v].d.open ? y.left : y.right))
          c.add(n[v].d.tok);
      d = p + 1;
    }
    let h = [];
    for (let d = 0;d < t.length; d++) {
      let p = t[d].open;
      if (!p || p === "link")
        continue;
      let y = d + 1;
      while (t[y].close !== p)
        y++;
      if (!c.has(d) && !c.has(y))
        continue;
      let v = 1 / 0, M = -1 / 0;
      for (let T = d + 1;T < y; T++) {
        let P = t[T];
        if (P.run !== void 0) {
          if (P.run < v)
            v = P.run;
          if (P.run > M)
            M = P.run;
        } else if (P.runs)
          for (let I of P.runs) {
            if (I < v)
              v = I;
            if (I > M)
              M = I;
          }
      }
      h.push({ mark: p, from: v, to: M, open: c.has(d), close: c.has(y) });
    }
    return h;
  }, Va = (e, t) => ({ ...e, marks: e.marks.filter((n) => n !== t) }), Su = (e, t) => {
    let n = [], r = [];
    e.forEach((c) => {
      let h = n.length;
      if (c.marks.includes("code"))
        n.push(c);
      else
        for (let d of c.text)
          n.push({ text: d, marks: c.marks, link: c.link });
      r.push([h, n.length - 1]);
    });
    let s = (c, h) => !c.marks.includes("code") && rr(c.text) && or(c.link, h.link);
    for (let c of t) {
      let h = r[c.from][0], d = r[c.to][1];
      if (c.open)
        for (let p = h;p <= d && s(n[p], n[h]); p++)
          n[p] = Va(n[p], c.mark);
      if (c.close)
        for (let p = d;p >= h && s(n[p], n[d]); p--)
          n[p] = Va(n[p], c.mark);
    }
    return jr(ir(n));
  }, xu = (e) => {
    let t = e;
    for (let n = 0;n < 4; n++) {
      let r = Wa(t);
      if (!r.length)
        break;
      t = t.slice();
      for (let s of r)
        for (let c = s.from;c <= s.to; c++)
          t[c] = Va(t[c], s.mark);
      t = jr(ir(t));
    }
    return t;
  }, Ba = (e, t, n, r, s, c) => {
    let h = n === e.runs ? e : { ...e, runs: n };
    for (let d of Us(n)) {
      let p = e.type === "rule" ? [] : fo(n, d), y = () => e.type === "rule" ? "---" : t + _n(p) + $a(e), v = () => {
        let P = y(), I = Un(P + s, r.stack);
        return I && I.hasBreak === s.length > 0 && ho(I.block, h) && c(P) ? I : null;
      }, M = v();
      if (!M)
        continue;
      let T = Ha(p, v, y().length) || M;
      return { line: y(), parsed: T };
    }
    return null;
  }, Am, Om = (e, t, n, r) => {
    let s = [{ s: "![", esc: null }];
    for (let p of e.alt)
      s.push({ s: p, esc: ku.test(p) ? !0 : null });
    s.push({ s: `](${`${bu(e.href)}${wu(e.title)}`.replace(Am, "\\|")})`, esc: null });
    let c = () => {
      let p = _n(s), y = Un(p + n, t.stack);
      return y && y.hasBreak === n.length > 0 && ho(y.block, e) && r(p) ? y : null;
    }, h = c();
    if (!h)
      return { line: _n(s), parsed: Un(_n(s) + n, t.stack), lossy: !0 };
    let d = Ha(s, c, _n(s).length) || h;
    return { line: _n(s), parsed: d, lossy: !1 };
  }, ja = (e, t, n, r) => {
    if (e.type === "image")
      return Om(e, t, n, r);
    let s = Em(e, t), c = Ba(e, s, e.runs, t, n, r);
    if (c)
      return { ...c, lossy: !1 };
    let h = Wa(e.runs);
    if (h.length) {
      let p = Su(e.runs, h), y = Ba(e, s, p, t, n, r) || Ba(e, s, xu(p), t, n, r);
      if (y)
        return { ...y, lossy: !0 };
    }
    for (let p of Zo) {
      let y = s + _n(fo(e.runs, p)) + $a(e), v = Un(y + n, t.stack);
      if (v && v.block.type === e.type && vu(v.block) === vu(e) && r(y))
        return { line: y, parsed: v, lossy: !0 };
    }
    let d = s + _n(fo(e.runs || [], Zo[1])) + $a(e);
    return { line: d, parsed: Un(d + n, t.stack), lossy: !0 };
  }, Mu = (e, t, n) => {
    let r = Cm(e), s = e.code === "" ? [] : e.code.split(`
`), c = [r + (e.info[0] === r[0] ? " " : "") + e.info, ...s, r].join(t.eol), h = Un(c + n, t.stack);
    return { line: c, parsed: h, lossy: !(h && ho(h.block, e)) };
  }, Fa = (e, t) => {
    for (let n of t) {
      let r = fo(e, n);
      for (let c of r)
        if (c.s === "|")
          c.esc = null;
      let s = () => es(wn(io(_n(r))), e);
      if (!s())
        continue;
      return Ha(r, s, _n(r).length), _n(r);
    }
    return null;
  }, Cu = (e) => {
    let t = Fa(e, Us(e));
    if (t !== null)
      return { text: t.replace(/\|/g, "\\|"), lossy: !1 };
    let n = Wa(e);
    if (n.length) {
      let r = Su(e, n);
      if (t = Fa(r, Us(r)), t === null) {
        let s = xu(r);
        t = Fa(s, Us(s));
      }
    }
    for (let r = 0;t === null && r < Zo.length; r++) {
      let s = fo(e, Zo[r]);
      for (let h of s)
        if (h.s === "|")
          h.esc = null;
      let c = _n(s);
      if (Yo(wn(io(c))) === Yo(e) || r === Zo.length - 1)
        t = c;
    }
    return { text: t.replace(/\|/g, "\\|"), lossy: !0 };
  };
  var Eu = Mn(() => {
    Xo();
    js();
    so();
    za();
    km = {
      paragraph: [],
      heading: ["level"],
      item: ["ordered", "marker", "number", "task", "due", "level"],
      quote: ["depth"],
      rule: [],
      code: ["info", "code"],
      table: [],
      image: ["alt", "href", "title"]
    }, ku = /[!-/:-@[-`{-~]/, Mm = { "`": /^[ \t]*(`+)/, "~": /^[ \t]*(~+)/ }, Gs = [];
    for (let e of [!0, !1])
      for (let [t, n] of [
        ["*", "**"],
        ["_", "__"],
        ["*", "__"],
        ["_", "**"]
      ])
        Gs.push({ em: t, strong: n, bare: e, drop: Ks, plain: !1 });
    Zo = [
      { em: "*", strong: "**", bare: !1, drop: new Set(uo), plain: !1 },
      { em: "*", strong: "**", bare: !1, drop: new Set(uo), plain: !0 }
    ], yu = /* @__PURE__ */ new Set(["em", "strong"]);
    Am = /\|/g;
  });

  var Ja, Tm = (e, t, n) => {
    let r = Ja.exec(e);
    if (t)
      return r ? e.slice(0, -r[1].length) : null;
    return r ? null : e + n;
  }, Sr = (e) => Wr({ text: e, eol: "" }, null).line, Dm, _m = (e) => {
    let t = `| ${e.join(" | ")} |`;
    return lo(Sr(t)) ? `| \\${t.slice(2)}` : t;
  }, Rm = (e, t, n, r) => {
    let s = e.align.length, c = (le) => {
      let Ce = Ja.exec(le);
      return Ce ? { text: le.slice(0, -Ce[1].length), brk: Ce[1] } : { text: le, brk: t.eol };
    }, h = (le, Ce, Qe) => {
      if (typeof le !== "string")
        return null;
      let He = c(le);
      if (/[\r\n]/.test(He.text))
        return null;
      let Be = Sr(He.text), We = Qe ? co(Be, t.stack) : Be.kind === "text" ? sr(He.text) : null;
      if (!We || We.length > s)
        return null;
      for (let Oe = 0;Oe < s; Oe++)
        if (Oe < We.length ? !es(wn(We[Oe]), Ce.cells[Oe]) : Ce.cells[Oe].length)
          return null;
      return { ...He, n: We.length, shown: Ce.cells };
    }, d = (le) => {
      let Ce = le.cells.map(Cu), Qe = _m(Ce.map((Be) => Be.text)), He = Ce.some((Be) => Be.lossy);
      return { text: Qe, brk: t.eol, lossy: He, canonical: !0, shown: He ? sr(Qe).map(wn) : le.cells };
    }, [p, ...y] = e.rows, v = (le) => ({
      text: `| ${e.align.slice(0, le).map((Ce) => Dm[Ce] || "---").join(" | ")} |`,
      brk: t.eol,
      canonical: !0
    });
    if (e.rows.length * s > ao)
      return { line: [d(p), v(s), ...y.map(d)].map((Qe) => Qe.text).join(t.eol), terminator: n, parsed: null, lossy: !0, kept: 0 };
    let M = 0, T = (le) => {
      if (typeof le !== "string")
        return;
      let Ce = sr(c(le).text)?.length ?? 0;
      if (Ce > M)
        M = Ce;
    };
    T(p.src), T(e.delimiter);
    for (let le of y)
      T(le.src);
    let P = M === s ? h(p.src, p, !0) : null, I = null;
    if (typeof e.delimiter === "string") {
      let le = c(e.delimiter), Ce = lo(Sr(le.text));
      if (Ce && Ce.length <= s && e.align.every((Qe, He) => Qe === (He < Ce.length ? Ce[He] : null)))
        I = { ...le, n: Ce.length };
    }
    let Y = d(p), ve = v(s), V = y.map(d), q = [];
    for (let le = 0;le < y.length; le++) {
      let Ce = h(y[le].src, y[le], !1), Qe = le > 0 ? co(Sr(q[le - 1].text), []) : null, He = Ce && Qe ? lo(Sr(Ce.text)) : null;
      q.push(Ce && !(He && He.length === Qe.length) ? Ce : V[le]);
    }
    let F = [];
    if (P && I && I.n === P.n)
      F.push([P, I, ...q]);
    if (P && e.align.every((le, Ce) => Ce < P.n || le === null))
      F.push([P, v(P.n), ...q]);
    if (I && I.n === s)
      F.push([Y, I, ...q]);
    F.push([Y, ve, ...q], [Y, ve, ...V]);
    for (let le of F) {
      if (!r(le[0].text))
        continue;
      let Ce = le.map((We, Oe) => We.text + (Oe < le.length - 1 ? We.brk : "")).join(""), Qe = n ? le[le.length - 1].brk : "", He = Un(Ce + Qe, t.stack), Be = { ...e, rows: [le[0], ...le.slice(2)].map((We) => ({ cells: We.shown })) };
      if (He && He.hasBreak === Qe.length > 0 && ho(He.block, Be))
        return { line: Ce, terminator: Qe, parsed: He, lossy: le.some((We) => We.lossy), kept: le.filter((We) => !We.canonical).length };
    }
    let Q = [Y, ve, ...V].map((le) => le.text).join(t.eol);
    return { line: Q, terminator: n, parsed: Un(Q + n, t.stack), lossy: !0, kept: 0 };
  }, qa = (e, t, n) => {
    if (e.type === "table") {
      let s = Hr(t), c = s.length > 2 ? co(Sr(s[s.length - 1].text), []) : null;
      return { table: c ? c.length : 0, rows: e.rows.length, width: e.align.length };
    }
    if (e.type !== "paragraph" && e.type !== "image")
      return null;
    let r = co(Sr(t), n);
    return r ? { header: r.length } : null;
  }, Ka = (e, t, n) => {
    if (!e)
      return !1;
    let r = Sr(t), s = lo(r);
    if (e.header !== void 0)
      return !!s && s.length === e.header;
    if (e.table > 0 && s && s.length === e.table)
      return !0;
    if (n || r.kind !== "text")
      return !1;
    let c = sr(t);
    if (c === null)
      return !1;
    let h = c.length > e.width ? c.length : e.width;
    return (e.rows + 1) * h <= ao;
  }, Nu = (e) => {
    let t = /\r\n|\r|\n/.exec(e);
    return t ? e.slice(0, t.index) : e;
  }, Im = (e) => {
    let t = /^([ \t]*)([-*+]|\d{1,9}[.)])([ \t]*)/.exec(e);
    if (!t)
      return null;
    let n = 0;
    for (let s of t[1])
      n += s === "\t" ? 4 - n % 4 : 1;
    let r = t[3].length;
    return n + t[2].length + (r >= 1 && r <= 4 ? r : 1);
  }, Kr = (e, t, n = 1) => {
    if (e)
      e[t] = (e[t] || 0) + n;
  }, xr = (e, t = {}) => {
    let n = t.eol === `\r
` || t.eol === "\r" ? t.eol : `
`, r = { stack: [], cols: [], eol: n }, s = t.stats || null, c = [], h = null, d = Array.isArray(e) && e.length ? e : [{ type: "paragraph", runs: [] }], p = (y) => {
      let v = c[c.length - 1];
      if (!v || !v.canonical || v.block.type !== "paragraph" && v.block.type !== "image")
        return !1;
      let { stack: M, cols: T, seq: P } = v.before, I = (ve) => !Ka(P, ve, !1) && qa(v.block, ve, M)?.header !== y, Y = ja(v.block, { stack: M, cols: T, eol: n }, v.terminator, I);
      if (!Y.parsed || !I(Y.line))
        return !1;
      return v.body = Y.line, h = qa(v.block, v.body, M), Kr(s, "seqBack"), !0;
    };
    for (let y = 0;y < d.length; y++) {
      let v = d[y], M = y === d.length - 1, T = v.type === "table", P = null, I = M ? "" : n, Y = null, ve = !1;
      if (typeof v.src === "string" && !(T && v.rows.length * v.align.length > ao))
        for (let q of [v.src, Tm(v.src, M, n)]) {
          if (q === null)
            continue;
          let F = Ja.exec(q), H = Un(q, r.stack);
          if (!(H && ho(H.block, v) && H.hasBreak === !M))
            continue;
          let Q = Nu(q);
          if (Ka(h, Q, T) && !(h.header !== void 0 && p(h.header)))
            continue;
          if (P = F && H.hasBreak ? q.slice(0, -F[1].length) : q, I = H.hasBreak ? F[1] : "", Y = H, Kr(s, "src"), T)
            Kr(s, "rowsKept", v.rows.length + 1);
          break;
        }
      if (P === null) {
        let q = h, F = (Q) => !Ka(q, Nu(Q), T), H = v.type === "code" ? Mu(v, r, I) : T ? Rm(v, r, I, F) : ja(v, r, I, F);
        if (P = H.line, Y = H.parsed, ve = !0, H.terminator !== void 0)
          I = H.terminator;
        if (Kr(s, "canonical"), H.lossy)
          Kr(s, "lossy");
        if (T)
          Kr(s, "rowsKept", H.kept), Kr(s, "rowsCanonical", v.rows.length + 1 - H.kept);
      }
      let V = c[c.length - 1];
      if (V && V.terminator === "\r" && (P + I)[0] === `
`)
        V.terminator = `\r
`;
      if (c.push({ body: P, terminator: I, block: v, before: { stack: r.stack.slice(), cols: r.cols.slice(), seq: h }, canonical: ve }), h = qa(v, P, r.stack), Y)
        r.stack = Y.stack;
      else if (T)
        r.stack = [];
      if (v.type === "item" && Y && Y.block.type === "item") {
        let q = Im(P);
        if (r.cols.length = Y.block.level, q !== null)
          r.cols[Y.block.level] = q;
      } else if (!r.stack.length)
        r.cols.length = 0;
    }
    return c.map((y) => y.body + y.terminator).join("");
  }, Xs = (e) => {
    let t = (Array.isArray(e) ? e : []).map((n) => ({ type: "paragraph", runs: typeof n === "string" && n ? [{ text: n, marks: [], link: null }] : [] }));
    return t.length ? Hr(xr(t)).map((n) => n.text) : [];
  };
  var Au = Mn(() => {
    Xo();
    js();
    so();
    Eu();
    Ja = /(\r\n|\r|\n)$/, Dm = { left: ":--", center: ":-:", right: "--:" };
  });

  var Lm = (e) => e.trimStart(), Pm = (e) => e.trimEnd(), Ou, zm, Ua = (e, t, n, r) => Number.isInteger(e) ? Math.min(n, Math.max(t, e)) : r, Bm = (e) => qr(qr(jr(Js(ir(Array.isArray(e) ? e : []))), Da, !0), _a, !1), Fm = (e) => {
    let t = (Array.isArray(e.rows) && e.rows.length ? e.rows : [{ cells: [] }]).map((s) => {
      let c = { cells: (Array.isArray(s?.cells) ? s.cells : []).map(Bm) };
      if (typeof s?.src === "string")
        c.src = s.src;
      return c;
    }), n = 1;
    for (let s of t)
      if (s.cells.length > n)
        n = s.cells.length;
    for (let s of t)
      while (s.cells.length < n)
        s.cells.push([]);
    let r = { ...e, align: Array.from({ length: n }, (s, c) => Array.isArray(e.align) && zm.has(e.align[c]) ? e.align[c] : null), rows: t };
    if (typeof r.delimiter !== "string")
      delete r.delimiter;
    return delete r.runs, r;
  }, $m = (e) => {
    let t = { ...e, alt: `${e.alt ?? ""}`.replace(wr, " "), href: `${e.href ?? ""}`.replace(wr, ""), title: typeof e.title === "string" ? e.title.replace(wr, " ") : null };
    return delete t.runs, t;
  }, Tu = (e) => {
    if (e.every((n) => !n.link && !n.marks.length && n.text.trim() === ""))
      return !1;
    let t = e[0];
    return !(t && !t.link && !t.marks.length && /^[ \t]/.test(t.text));
  }, Ga = (e) => !Tu(jr(Js(ir(e)))), ts = (e) => {
    let t = [], n = -1;
    for (let r of Array.isArray(e) ? e : []) {
      if (r.type === "table" || r.type === "image") {
        t.push(r.type === "table" ? Fm(r) : $m(r)), n = -1;
        continue;
      }
      let s = { ...r };
      if (s.type !== "rule" && s.type !== "code")
        s.runs = jr(Js(ir(Array.isArray(s.runs) ? s.runs : [])));
      if (s.type === "heading")
        s.runs = qr(qr(s.runs, Lm, !0), Pm, !1), s.level = Ua(s.level, 1, 6, 1);
      if (s.type === "quote")
        s.depth = Ua(s.depth, 1, 1 / 0, 1);
      if (s.type === "code")
        s.code = `${s.code ?? ""}`.replace(/\r\n?/g, `
`), s.info = `${s.info ?? ""}`.replace(wr, " ").trim();
      if (s.type === "item") {
        if (s.runs = qr(s.runs, Da, !0), s.ordered = !!s.ordered, typeof s.marker !== "string" || s.marker.length !== 1 || !Ou[s.ordered].includes(s.marker))
          s.marker = Ou[s.ordered][0];
        if (s.number = s.ordered ? Ua(s.number, 0, 999999999, 1) : null, s.task !== "open" && s.task !== "done")
          s.task = null;
        if (s.due = s.task && Ra(s.due) ? s.due : null, s.due)
          s.runs = qr(s.runs, _a, !1);
        s.level = Math.max(0, Math.min(Number.isInteger(s.level) ? s.level : 0, n + 1)), n = s.level;
      } else if (s.type !== "paragraph" || Tu(s.runs))
        n = -1;
      t.push(s);
    }
    return t.length ? t : [{ type: "paragraph", runs: [] }];
  };
  var Du = Mn(() => {
    za();
    Xo();
    Ou = { true: ".)", false: "-*+" }, zm = /* @__PURE__ */ new Set(["left", "center", "right"]);
  });

  var ar = Mn(() => {
    so();
    du();
    js();
    Au();
    Du();
  });

  var Ru = 86400000, Vm, ns = (e) => String(e).padStart(2, "0"), Ys = (e, t, n) => {
    let r = /* @__PURE__ */ new Date(0);
    return r.setUTCFullYear(e, t, n), r.getTime();
  }, Xa, Ya, Iu = "0000-01-01", Mr = (e) => {
    let t = Vm.exec(e);
    return [Number(t[1]), Number(t[2]), Number(t[3])];
  }, Jr = (e) => {
    let [t, n, r] = Mr(e);
    return Ys(t, n - 1, r);
  }, Qa = (e) => {
    let t = new Date(Math.min(Ya, Math.max(Xa, e)));
    return `${String(t.getUTCFullYear()).padStart(4, "0")}-${ns(t.getUTCMonth() + 1)}-${ns(t.getUTCDate())}`;
  }, Za = (e) => new Date(Jr(e)).getUTCDay(), Lu = (e, t) => {
    let [n, r] = Mr(e), s = Math.min(119999, Math.max(0, n * 12 + (r - 1) + t));
    return `${String(Math.floor(s / 12)).padStart(4, "0")}-${ns(s % 12 + 1)}-01`;
  }, Rn = () => {
    let e = /* @__PURE__ */ new Date;
    return `${String(e.getFullYear()).padStart(4, "0")}-${ns(e.getMonth() + 1)}-${ns(e.getDate())}`;
  }, lr = (e, t) => Qa(Jr(e) + t * 86400000), Hm = (e, t) => Math.round((Jr(e) - Jr(t)) / 86400000), _u, Wm = (e, t) => {
    let n = `${e}\x00${t}`, r = _u.get(n);
    if (!r) {
      let s = {
        weekday: { weekday: "short", day: "numeric", month: "short" },
        date: { day: "numeric", month: "short" },
        year: { day: "numeric", month: "short", year: "numeric" },
        short: { weekday: "short" },
        long: { weekday: "long" },
        month: { month: "long", year: "numeric" }
      }[t];
      r = new Intl.DateTimeFormat(e, { ...s, timeZone: "UTC" }), _u.set(n, r);
    }
    return r;
  }, jm, mo = (e, t, n, r = !0) => {
    let s = Mr(n)[0] === 0, c = Wm(e, t).formatToParts(Jr(n)).filter((h) => h.type !== "literal" || !jm.test(h.value)).map((h) => h.type === "year" && s ? "0000" : h.value).join("").trim();
    return r ? c.charAt(0).toLocaleUpperCase(e) + c.slice(1) : c;
  }, Pu = (e, t, n) => {
    let r = Hm(e, t);
    if (r === 0)
      return n("notes_due_today");
    if (r === 1)
      return n("notes_due_tomorrow");
    if (r === -1)
      return n("notes_due_yesterday");
    if (Math.abs(r) <= 6)
      return mo(n.locale, "weekday", e);
    return mo(n.locale, Mr(e)[0] === Mr(t)[0] ? "date" : "year", e);
  }, zu = (e, t, n) => n ? "done" : e === t ? "today" : e < t ? "overdue" : "", Bu, rs = (e, t, n = !1) => mo(t.locale, "short", e, n), Fu = (e, t) => mo(t.locale, "long", e, !1), $u = (e, t) => mo(t.locale, "date", e, !1), Vu = (e, t) => mo(t.locale, "month", e), Hu = (e) => {
    let [t, n] = Mr(e);
    return new Date(Ys(t, n, 0)).getUTCDate();
  }, el = (e) => {
    try {
      let t = new Intl.Locale(e).getWeekInfo?.();
      if (t && Number.isInteger(t.firstDay))
        return t.firstDay % 7;
    } catch (t) {}
    return 1;
  }, tl = (e, t) => {
    let r = (el(t) - Za(e) + 7) % 7 || 7;
    return lr(e, r);
  };
  var Cr = Mn(() => {
    Vm = /^(\d{4})-(\d{2})-(\d{2})$/, Xa = Ys(0, 0, 1), Ya = Ys(9999, 11, 31), _u = /* @__PURE__ */ new Map, jm = /\p{L}/u, Bu = ["done", "today", "overdue"];
  });

  function qm(e) {
    let t = /* @__PURE__ */ new Set, n = [], r = [];
    $n(e).blocks.forEach((h, d) => {
      if (!h.runs)
        return;
      let p = Hs(h.runs).trim();
      if (p)
        n.push(p);
      for (let y of Go(h.runs))
        t.add(y.path.toLowerCase());
      if (h.task)
        r.push({ b: d, text: p, key: p, due: h.due, done: h.task === "done" });
    });
    let s = r.filter((h) => h.done).length, c = r.filter((h) => h.due && !h.done).map((h) => h.due).sort();
    return { title: n[0] || "", excerpt: n.slice(1).join(" "), tags: [...t], tasks: r, done: s, todo: r.length - s, due: c };
  }
  function Wu(e = Rn()) {
    let t = 0, n = 0, r = [], s = () => r.filter((P) => !P.trashed && P.kind === "note"), c = (P) => r.find((I) => I.id === P);
    function h(P, I) {
      return Object.assign(P, qm(I), { text: I, updatedAt: Date.now() }), n++, P;
    }
    function d(P, I) {
      let Y = h({ id: ++t, kind: "note", sources: [], ...I }, P);
      return r.unshift(Y), Y;
    }
    d(`Идеи для клуба

Вечер короткометражек, обмен книгами и разговор с режиссёром после показа.`), d(`Маршрут выходного дня

#прогулки

От причала вдоль реки до старого моста. Обратно через парк.`), d(`Что взять с собой

#кино/лето

Пледы, складные стулья и горячий чай. Для гостей оставим свободные места у входа.

- [ ] Собрать стаканчики \uD83D\uDCC5 ` + e), d(`Кино во дворе

#кино/лето #встречи

В субботу встречаемся во дворе библиотеки. Вход свободный. В 19:00 ставим экран, в 20:30 начинаем показ.

` + `- [x] Согласовать площадку
- [ ] Напечатать афишу \uD83D\uDCC5 ` + e + `
- [ ] Взять гирлянды \uD83D\uDCC5 ` + lr(e, 1) + `
- [ ] Проверить проектор \uD83D\uDCC5 ` + lr(e, -1));
    function p({ view: P = "all", tag: I, q: Y = "" } = {}) {
      return { items: r.filter((V) => {
        if (Y && !V.text.toLowerCase().includes(Y.toLowerCase()))
          return !1;
        if (P === "trash")
          return V.trashed;
        if (V.trashed)
          return !1;
        if (P === "chaos")
          return V.kind === "chaos";
        if (V.kind !== "note")
          return !1;
        if (P === "untagged")
          return !V.tags.length;
        if (P === "tags")
          return !!V.tags.length;
        if (P === "tag")
          return V.tags.some((q) => q === I || q.startsWith(I + "/"));
        return !0;
      }).sort((V, q) => Number(!!q.pinned) - Number(!!V.pinned)), rev: n, next: null };
    }
    function y(P = Rn()) {
      let I = /* @__PURE__ */ new Map, Y = { todo: 0, today: 0, overdue: 0, chaos: p({ view: "chaos" }).items.length }, ve = [];
      for (let q of s()) {
        Y.todo += q.todo, ve.push(...q.due);
        let F = /* @__PURE__ */ new Set;
        for (let H of q.tags) {
          let Q = H.split("/");
          while (Q.length)
            F.add(Q.join("/")), Q.pop();
        }
        for (let H of F)
          I.set(H, (I.get(H) || 0) + 1);
      }
      Y.today = ve.filter((q) => q <= P).length, Y.overdue = ve.filter((q) => q < P).length;
      let V = Y.overdue ? "overdue" : Y.today ? "today" : "later";
      return { counts: Y, due: ve, tone: V, tags: Array.from(I, ([q, F]) => ({ path: q, count: F })) };
    }
    function v(P, I = Rn()) {
      return { items: P === "all" ? s() : s().flatMap((ve) => ve.tasks.filter((V) => V.due && (V.due < I && !V.done || P === "today" && V.due === I)).map((V) => ({ ...V, id: ve.id, title: ve.title }))), rev: n, today: I };
    }
    function M(P) {
      let I = r.indexOf(P);
      if (I >= 0)
        r.splice(I, 1);
      n++;
    }
    function T(P, I, Y) {
      let ve = I ? "- [ ] " + Xs([P.task.text]).join(" ") : Xs(P.text.split(`
`)).join(`
`), V = Y != null ? c(Y) : d(I ? "Задачи из чата" : "");
      if (!V || V.trashed || V.kind !== "note")
        return null;
      return V.sources.push(...P.sources), h(V, V.text ? V.text + `

` + ve : ve), M(P), V;
    }
    return { create: d, get: c, update: h, list: p, tasks: v, outline: y, remove: M, promote: T };
  }
  var ju = Mn(() => {
    ar();
    Cr();
  });

  var Cn = {};
  Op(Cn, {
    button: () => on,
    contextMenu: () => ll,
    copyText: () => Ku,
    download: () => ss,
    el: () => mt,
    formatTags: () => Vn,
    held: () => as,
    hold: () => al,
    isName: () => Er,
    lazy: () => yo,
    load: () => Zs,
    meta: () => is,
    model: () => rn,
    nameControl: () => Sn,
    notesGet: () => Qs,
    notesList: () => Ur,
    notesTasks: () => nl,
    notice: () => In,
    openLink: () => Gr,
    showMessageActionError: () => rl,
    thumb: () => il,
    url: () => vo,
    viewOf: () => ol,
    want: () => sl
  });
  function mt(e, t, n) {
    let r = document.createElement(e);
    if (t)
      r.className = t;
    if (n != null)
      r.textContent = n;
    return r;
  }
  function on(e, t, n, r) {
    let s = mt("button", e, t);
    if (s.type = "button", r)
      s.prepend(Tt(r));
    return s.addEventListener("click", n), s;
  }
  function Sn(e, t) {
    e.title = t, e.setAttribute("aria-label", t);
  }
  function In(e) {
    let t = document.getElementById("preview-notice");
    t.textContent = e, t.hidden = !1, clearTimeout(qu), qu = setTimeout(() => {
      t.hidden = !0;
    }, 4800);
  }
  function ss(e, t) {
    let n = mt("a");
    n.download = e, n.href = URL.createObjectURL(new Blob([t], { type: "text/plain;charset=utf-8" })), n.click(), setTimeout(() => URL.revokeObjectURL(n.href), 30000);
  }
  function yo() {
    let e = /* @__PURE__ */ new Map;
    function t() {
      for (let [n, r] of e)
        if (n.isConnected && !r.hasAttribute("src"))
          r.src = vo("logo.png");
    }
    return {
      add(n, r, s) {
        if (s !== vo("logo.png"))
          return;
        e.set(n, r), queueMicrotask(t);
      },
      remove: (n) => e.delete(n),
      prune() {
        for (let n of e.keys())
          if (!n.isConnected)
            e.delete(n);
      },
      now: t,
      destroy: () => e.clear()
    };
  }
  function ll(e, t) {
    let n = mt("div", "demo-table-menu"), r = document.getElementById("main"), s = r.getBoundingClientRect();
    return new Promise((c) => {
      let h = new AbortController;
      function d(p) {
        h.abort(), n.remove(), c(p);
      }
      for (let p of e) {
        if (!p)
          continue;
        let y = on("", p.label, () => d(p.id), p.icon);
        y.disabled = !p.enabled, n.append(y);
      }
      r.append(n), n.style.left = Math.max(0, Math.min(t.x - s.left, s.width - n.offsetWidth)) + "px", n.style.top = Math.max(0, Math.min(t.y - s.top, s.height - n.offsetHeight)) + "px", n.onkeydown = (p) => {
        if (p.key === "Escape")
          d(null);
      }, n.onfocusout = (p) => {
        if (!n.contains(p.relatedTarget))
          d(null);
      }, document.addEventListener("pointerdown", (p) => {
        if (!n.contains(p.target))
          d(null);
      }, { signal: h.signal }), n.querySelector("button:enabled")?.focus({ preventScroll: !0 });
    });
  }
  var rn, Ur, nl, Qs = (e) => ({ note: rn.get(e) }), Vn = (e, t) => e.replace(/\{([^{}]+)\}/g, (n, r) => t[r] ?? n), qu, rl, Gr = (e) => In("Адрес в примере · " + e), Ku = (e) => navigator.clipboard.writeText(e), Er = (e) => e === "logo.png", vo = (e) => Er(e) ? "assets/logo.png" : "", ol = (e) => e, is = (e) => Er(e) ? { w: null, h: null } : null, sl = (e, t) => t(is(e)), as = () => ["logo.png"], Zs = (e) => e.map(is), il, al = (e) => Er(e);
  var en = Mn(() => {
    ju();
    dn();
    rn = Wu(), Ur = rn.list, nl = rn.tasks;
    rl = In;
    il = vo;
  });

  dn();

  dn();

  var ba = {
    "clipboard.error": "Не удалось скопировать в буфер обмена.",
    "assistant.request": "Запрос",
    "assistant.voiceRequest": "Голосовой запрос",
    "assistant.ask": "Вопрос о чате",
    "assistant.search": "Поиск в чате",
    "assistant.summary": "Итоги чата",
    "assistant.message": "Черновик в чат",
    "assistant.write": "Подготовка текста",
    "assistant.rephrase": "Перефразирование",
    "assistant.tone": "Изменение тона",
    "assistant.style": "В моём стиле",
    "assistant.web": "Поиск в интернете",
    "assistant.askChats": "Ответ из других чатов",
    "assistant.findChats": "Поиск в других чатах",
    "assistant.help": "Помощь по Батону",
    "assistant.note": "Создание заметки",
    "assistant.askNotes": "Вопрос по заметкам",
    "assistant.findNotes": "Поиск в заметках",
    "assistant.control": "Управление Батоном",
    "md.spoiler": "Показать скрытое",
    "md.hide": "Скрыть фрагмент",
    "md.skipNotice": "Больше не показывать",
    "md.askAgain": "Предупреждение при скрытии фрагмента",
    "md.restoreNotice": "Показывать снова",
    "md.noticeSaveFailed": "Не удалось сохранить настройку предупреждения.",
    "md.hideTitle": "Скрыть фрагмент в Батоне?",
    "md.hideNotice": "После отправки ВКонтакте получит весь текст. В других приложениях он может быть виден сразу. Чтобы не передавать фрагмент ВКонтакте, выберите «Защитить фрагмент».",
    "md.hideInvalid": "Это выделение не получится скрыть. Выберите текст целиком, без соседних разделителей.",
    "md.imageNoAlt": "изображение",
    "md.copyCode": "Копировать код",
    "md.copyInline": "Нажмите, чтобы скопировать",
    "md.copied": "Скопировано",
    "docs.modeSource": "Исходник",
    "docs.csvSummary": (e, t, n) => `Строк: ${e} · Столбцов: ${t} · Разделитель: ${n}`,
    "docs.csvSepComma": "запятая (,)",
    "docs.csvSepSemicolon": "точка с запятой (;)",
    "docs.csvSepTab": "табуляция (Tab)",
    "docs.csvEmpty": "Таблица пуста.",
    "docs.csvTooLarge": "Таблица слишком большая для просмотра сеткой — откройте режим «Исходник».",
    "docs.csvTableAria": "Таблица CSV",
    "docs.csvAddRow": "Добавить строку",
    "docs.csvAddCol": "Добавить столбец"
  }, $t = (e, ...t) => typeof ba[e] === "function" ? ba[e](...t) : ba[e] ?? e, Ip = { "common:apply": "Применить", "common:cancel": "Отмена", "common:close": "Закрыть", "common:copy": "Копировать", "common:delete": "Удалить", "common:italic": "Курсив", "common:no_results_found": "Ничего не найдено", "common:notes_add_storage": "Не удалось сохранить заметку", "common:notes_add_unavailable": "База данных приложения сейчас недоступна — попробуйте чуть позже", "common:notes_tasks_from_chat": "Задачи из чата", "common:search": "Поиск", notes_action_failed: "Действие не выполнено.", notes_all: "Все заметки", notes_append: "Дописать в заметку…", notes_chaos: "Хаос", notes_chaos_hint: "Записи, добавленные в «Хаос» из чатов и транскриптов: сделайте из них заметку, допишите в заметку, превратите в задачу или удалите", notes_clear_trash: "Очистить корзину", notes_conflict_banner: "Заметка изменилась в другом месте. Можно продолжить правку или выбрать, как сохранить изменения:", notes_conflict_copy: "Сохранить копией", notes_conflict_overwrite: "Сохранить мою версию", notes_conflict_reload: "Загрузить сохранённую", notes_confirm_empty: "Удалить всё из корзины навсегда? Это нельзя отменить.", notes_confirm_purge: "Удалить навсегда? Это нельзя отменить.", notes_drop_formats: "PNG, JPG, GIF, WebP, AVIF · до 25 МБ", notes_drop_hint: "Отпустите — картинка встанет на отмеченное место", notes_due: "Срок", notes_due_next_month: "Следующий месяц", notes_due_next_week: "Следующая неделя", notes_due_prev_month: "Предыдущий месяц", notes_due_remove: "Убрать срок", notes_due_today: "Сегодня", notes_due_tomorrow: "Завтра", notes_due_yesterday: "Вчера", notes_edited: "Изменено {time}", notes_editor_empty: "Выберите заметку или создайте новую", notes_empty_all: "Заметок пока нет — создайте первую кнопкой «Новая заметка»", notes_empty_chaos: "«Хаос» пуст", notes_empty_overdue: "Просроченных задач нет", notes_empty_tag: "Заметок с этой меткой нет", notes_empty_tags: "Заметок с метками нет — напишите #метку в любом месте заметки", notes_empty_today: "На сегодня задач нет", notes_empty_todo: "Задач нет", notes_empty_trash: "Корзина пуста", notes_empty_untagged: "У всех заметок есть метки", notes_export_failed: "Не удалось экспортировать заметку.", notes_export_md: "Экспорт в Markdown (.md)", notes_export_missing_images: "Заметка сохранена, но часть картинок ({missing}) недоступна.", notes_export_with_images: "Заметка и картинки ({count}) сохранены.", notes_fmt_bold: "Жирный", notes_more_formatting: "Ещё инструменты форматирования", notes_fmt_bullet: "Маркированный список", notes_fmt_code: "Код в строке", notes_fmt_code_block: "Блок кода", notes_fmt_heading: "Заголовок {n}", notes_fmt_link: "Вставить ссылку", notes_fmt_ordered: "Нумерованный список", notes_fmt_quote: "Цитата", notes_fmt_rule: "Разделитель", notes_fmt_strike: "Зачёркнутый", notes_fmt_table: "Вставить таблицу", notes_fmt_task: "Список задач", notes_fmt_text: "Обычный текст", notes_image: "Картинка", notes_image_adding: "Картинка добавляется…", notes_image_adding_many: "Картинки добавляются…", notes_image_cap: "Взяты первые {max} из {total}: за раз — не больше {max}", notes_image_copy_failed: "Не удалось скопировать картинку.", notes_image_corrupt: "{file}: повреждённое или неподдерживаемое изображение", notes_image_failed: "{file}: не удалось добавить", notes_image_kb: "{n} КБ", notes_image_link: "Картинку со страницы так не добавить — скопируйте и вставьте её или сохраните в файл", notes_image_mb: "{n} МБ", notes_image_missing: "Картинка недоступна", notes_image_not_image: "{file}: не картинка PNG, JPG, GIF, WebP или AVIF", notes_image_open: "Открыть", notes_image_open_app: "Открыть в программе", notes_image_open_failed: "Не удалось открыть картинку в программе.", notes_image_pasted: "Картинка из буфера обмена", notes_image_pick_failed: "Не удалось добавить картинки.", notes_image_too_big: "{file}: больше 25 МБ", notes_image_too_large_pixels: "{file}: разрешение картинки больше 40 мегапикселей", notes_image_unreadable: "{file}: файл не читается", notes_in_trash: "В корзине с {time}", notes_link_address: "Адрес ссылки", notes_link_hint: "Ctrl+щелчок — открыть", notes_link_open: "Открыть в браузере", notes_link_remove: "Убрать ссылку", notes_load_failed: "Не удалось загрузить заметки.", notes_long_note: "Длинная заметка — редактор может отвечать медленнее", notes_new: "Новая заметка", notes_open_failed: "Не удалось открыть заметку.", notes_overdue: "Просрочено", notes_pick_none: "Заметок пока нет", notes_pick_search: "Найти заметку", notes_pin: "Закрепить сверху", notes_placeholder: "Начните писать — первая строка станет заголовком, #метка разложит заметку", notes_preview_empty: "Выберите запись, чтобы посмотреть её", notes_purge: "Удалить навсегда", notes_reason_changed: "Задача изменилась в заметке.", notes_reason_db_unavailable: "Заметки сейчас недоступны. Попробуйте позже.", notes_reason_not_found: "Этой записи уже нет.", notes_reason_target_gone: "Эта заметка удалена или в корзине.", notes_reason_too_long: "Заметка длиннее 1 000 000 символов.", notes_restore: "Вернуть", notes_retry: "Повторить", notes_retry_save: "Повторить сохранение", notes_save_conflict: "Заметка изменилась в другом месте — ваши правки остались в редакторе. Выберите действие на панели выше.", notes_save_failed: "Заметка не сохранена — текст остался в редакторе.", notes_source_message: "Сообщение", notes_source_transcript: "Транскрипт", notes_table_align_center: "По центру", notes_table_align_left: "По левому краю", notes_table_align_right: "По правому краю", notes_table_col_delete: "Удалить столбец", notes_table_col_left: "Столбец слева", notes_table_col_right: "Столбец справа", notes_table_delete: "Удалить таблицу", notes_table_menu: "Действия с таблицей", notes_table_row_above: "Строка выше", notes_table_row_below: "Строка ниже", notes_table_row_delete: "Удалить строку", notes_tags: "Метки", notes_task_new: "Новая заметка «{title}»", notes_task_pick: "Задача в заметку — выберите заметку или создайте новую", notes_tasks_done: "Выполненные · {n}", notes_tasks_done_today: "Выполненные сегодня · {n}", notes_to_note: "Сделать заметкой", notes_to_task: "Сделать задачей", notes_to_trash: "В корзину", notes_todo: "Задачи", notes_trash: "Корзина", notes_truncated: "Показаны 200 лучших совпадений — уточните поиск, чтобы увидеть остальные", notes_unpin: "Открепить", notes_untagged: "Без меток", notes_untitled: "Без названия", show_more: "Показать ещё" }, un = Object.assign((e) => Ip[e] ?? e, { locale: "ru-RU" });

  var Lp = /* @__PURE__ */ new Map([
    ["ask", ["dm", $t("assistant.ask")]],
    ["search", ["search", $t("assistant.search")]],
    ["summary", ["notes-fmt-bullet", $t("assistant.summary")]],
    ["message", ["compose", $t("assistant.message")]],
    ["write", ["docs", $t("assistant.write")]],
    ["rephrase", ["redo", $t("assistant.rephrase")]],
    ["tone", ["notes-fmt-text", $t("assistant.tone")]],
    ["style", ["notes-fmt-quote", $t("assistant.style")]],
    ["web", ["external", $t("assistant.web")]],
    ["ask-chats", ["members", $t("assistant.askChats")]],
    ["find-chats", ["chat", $t("assistant.findChats")]],
    ["help", ["note", $t("assistant.help")]],
    ["note", ["add", $t("assistant.note")]],
    ["ask-notes", ["notes", $t("assistant.askNotes")]],
    ["find-notes", ["notes-tags", $t("assistant.findNotes")]],
    ["control", ["command", $t("assistant.control")]]
  ]);
  function wa([e, t]) {
    let n = document.createElement("span");
    n.className = "composer-ai-activity";
    let r = document.createElement("span");
    return r.textContent = t, n.append(Tt(e), r), n;
  }
  function ou(e, t = [], n = !1, r = !1) {
    let s = document.createElement("div"), c = document.createElement("span");
    c.className = "composer-ai-activities";
    for (let d of new Set(t)) {
      let p = Lp.get(d);
      if (p)
        c.append(wa(p));
    }
    if (n)
      c.append(wa(["transcripts", $t("assistant.voiceRequest")]));
    if (!c.children.length && r)
      c.append(wa(["dm", $t("assistant.request")]));
    let h = document.createElement("span");
    if (h.textContent = e, c.children.length)
      s.append(c, h);
    else
      s.append(h);
    return s;
  }

  en();

  function Ju(e, t, n) {
    let r = { editRevision: 0 }, s = () => !1, c = () => n(r.text);
    function h(v, M) {
      let T = document.createRange();
      T.selectNodeContents(M), T.collapse(!0), v.removeAllRanges(), v.addRange(T);
    }
    function d(v, M) {
      if (v.classList.add("editing"), !v.children.length)
        v.append(document.createElement("p"));
      for (let T of v.children)
        T.contentEditable = s(M) ? "false" : "plaintext-only";
      v.addEventListener("input", () => {
        if (s(M))
          return;
        M.text = t(v), M.editRevision += 1, c();
      }), v.addEventListener("keydown", (T) => {
        if (s(M))
          return;
        if (T.key !== "Enter" || T.shiftKey || T.isComposing || T.keyCode === 229)
          return;
        let P = T.target.closest?.("[contenteditable]");
        if (!P || P === v)
          return;
        T.preventDefault(), y(P, v, M);
      });
    }
    function p(v) {
      return [...v.childNodes].filter((M) => !(M.nodeType === 1 && (M.tagName === "UL" || M.tagName === "OL" || M.tagName === "INPUT"))).map((M) => M.textContent ?? "").join("").trim();
    }
    function y(v, M, T) {
      let P = window.getSelection();
      if (!P.rangeCount)
        return;
      let I = P.getRangeAt(0), Y = I.startContainer, ve = Y.nodeType === 1 ? Y : Y.parentElement, V = () => {
        if (s(T))
          return;
        T.text = t(M), T.editRevision += 1, c();
      };
      if (v.tagName === "PRE") {
        I.deleteContents();
        let H = document.createTextNode(`
`);
        I.insertNode(H);
        let Q = document.createRange();
        Q.setStartAfter(H), Q.collapse(!0), P.removeAllRanges(), P.addRange(Q), V();
        return;
      }
      if (v.classList.contains("doc-table") || ve?.closest?.("td, th")) {
        let H = v.querySelector("table"), Q = ve?.closest?.("td, th"), le = Q?.closest?.("tr");
        if (!H || !Q || !le)
          return;
        let Ce = [...H.querySelectorAll("tr")], Qe = Ce.indexOf(le), He = [...le.children].indexOf(Q);
        if (Qe < 0 || He < 0)
          return;
        if (Qe + 1 < Ce.length) {
          let he = Ce[Qe + 1].children[He] ?? Ce[Qe + 1].children[0];
          if (he)
            h(P, he);
          return;
        }
        let Be = H.querySelector("tbody");
        if (!Be)
          Be = document.createElement("tbody"), H.append(Be);
        let We = [...H.querySelectorAll("thead th")], Oe = Math.max(We.length, le.children.length, 1), ne = document.createElement("tr");
        for (let he = 0;he < Oe; he += 1) {
          let pe = document.createElement("td");
          if (We[he]?.style?.textAlign)
            pe.style.textAlign = We[he].style.textAlign;
          ne.append(pe);
        }
        Be.append(ne);
        let Ne = ne.children[He] ?? ne.children[0];
        if (Ne)
          h(P, Ne);
        V();
        return;
      }
      if (v.tagName === "UL" || v.tagName === "OL") {
        let H = ve?.closest?.("li"), Q = H?.parentElement;
        if (!H || !Q)
          return;
        if (p(H) === "") {
          let He = [...Q.children], Be = He.indexOf(H), We = He.slice(Be + 1);
          H.remove();
          let Oe = document.createElement("p");
          if (Oe.contentEditable = "plaintext-only", Q === v)
            if (!Q.children.length)
              v.replaceWith(Oe);
            else if (We.length && Be > 0) {
              let ne = document.createElement(Q.tagName.toLowerCase());
              ne.contentEditable = "plaintext-only";
              for (let Ne of We)
                ne.append(Ne);
              v.after(Oe, ne);
            } else if (Be === 0)
              v.before(Oe);
            else
              v.after(Oe);
          else
            v.after(Oe);
          h(P, Oe), V();
          return;
        }
        I.deleteContents();
        let le = I.cloneRange(), Ce = [...H.children].find((He) => He.tagName === "UL" || He.tagName === "OL");
        if (Ce)
          le.setStart(I.endContainer, I.endOffset), le.setEndBefore(Ce);
        else
          le.selectNodeContents(H), le.setStart(I.endContainer, I.endOffset);
        let Qe = document.createElement("li");
        Qe.append(le.extractContents()), H.after(Qe), h(P, Qe), V();
        return;
      }
      if (v.tagName === "BLOCKQUOTE") {
        let H = ve;
        while (H && H.parentElement !== v)
          H = H.parentElement;
        if (H && (H.textContent ?? "").trim() === "") {
          H.remove();
          let Qe = document.createElement("p");
          if (Qe.contentEditable = "plaintext-only", !v.children.length)
            v.replaceWith(Qe);
          else
            v.after(Qe);
          h(P, Qe), V();
          return;
        }
        I.deleteContents();
        let Q = H ?? v, le = I.cloneRange();
        le.selectNodeContents(Q), le.setStart(I.endContainer, I.endOffset);
        let Ce = document.createElement("p");
        if (Ce.append(le.extractContents()), H)
          H.after(Ce);
        else
          v.append(Ce);
        h(P, Ce), V();
        return;
      }
      I.deleteContents();
      let q = I.cloneRange();
      q.selectNodeContents(v), q.setStart(I.endContainer, I.endOffset);
      let F = document.createElement("p");
      F.contentEditable = "plaintext-only", F.append(q.extractContents()), v.after(F), h(P, F), V();
    }
    d(e, r);
  }

  var Km = {
    comment: "hl-comment",
    string: "hl-string",
    number: "hl-number",
    keyword: "hl-keyword",
    type: "hl-type",
    func: "hl-func",
    key: "hl-key",
    meta: "hl-meta",
    added: "hl-added",
    removed: "hl-removed"
  }, ls = (e) => `${String.fromCharCode(92)}b(?:${e})${String.fromCharCode(92)}b`;
  var Jm = {
    json: {
      rules: [
        [/"(?:[^"\x5c\n]|\x5c.)*"(?=[ \t]*:)/, "key"],
        [/"(?:[^"\x5c\n]|\x5c.)*"/, "string"],
        [/-?\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b/, "number"],
        [/\b(?:true|false|null)\b/, "keyword"]
      ]
    },
    js: {
      rules: [
        [/\/\/[^\n]*|\/\*[\s\S]*?\*\//, "comment"],
        [/`(?:[^`\x5c]|\x5c[\s\S])*`|"(?:[^"\x5c\n]|\x5c.)*"|'(?:[^'\x5c\n]|\x5c.)*'/, "string"],
        [/\b(?:0[xXbBoO][0-9a-fA-F_]+|\d[\d_]*(?:\.\d+)?(?:[eE][+-]?\d+)?)\b/, "number"],
        [ls("async|await|break|case|catch|class|const|continue|debugger|default|delete|do|else|export|extends|false|finally|for|from|function|get|if|import|in|instanceof|let|new|null|of|return|set|static|super|switch|this|throw|true|try|typeof|undefined|var|void|while|with|yield"), "keyword"],
        [/\b[A-Z][A-Za-z0-9_$]*\b/, "type"],
        [/\b[a-z_$][\w$]*(?=[ \t]*\()/, "func"]
      ]
    },
    php: {
      flags: "i",
      rules: [
        [/<\?(?:php\b|=)?|\?>/, "meta"],
        [/\/\/[^\n]*|#(?!\[)[^\n]*|\/\*[\s\S]*?(?:\*\/|$)/, "comment"],
        [/"(?:[^"\x5c\n]|\x5c.)*"|'(?:[^'\x5c\n]|\x5c.)*'/, "string"],
        [/\$[a-z_]\w*/, "key"],
        [/\b(?:0x[0-9a-f]+|\d+(?:\.\d+)?)\b/, "number"],
        [/\b(?:abstract|and|array|as|break|case|catch|class|const|continue|declare|default|do|echo|else|elseif|empty|enum|exit|extends|false|final|finally|fn|for|foreach|function|global|if|implements|include|include_once|instanceof|interface|isset|match|namespace|new|null|or|parent|print|private|protected|public|readonly|require|require_once|return|self|static|switch|throw|trait|true|try|unset|use|while|yield)\b/, "keyword"],
        [/\b(?:bool|int|float|string|void|mixed|object|iterable|callable)\b/, "type"],
        [/\b[a-z_]\w*(?=[ \t]*\()/, "func"]
      ]
    },
    rust: {
      rules: [
        [/\/\/[^\n]*|\/\*[\s\S]*?\*\//, "comment"],
        [/'(?:[^'\x5c\n]|\x5c.)'/, "string"],
        [/r#*"[\s\S]*?"#*|"(?:[^"\x5c]|\x5c[\s\S])*"/, "string"],
        [/#!?\[[^\]\n]*\]|'[a-z_]\w*/, "meta"],
        [/\b(?:0[xXbBoO][0-9a-fA-F_]+|\d[\d_]*(?:\.\d+)?)(?:[iuf](?:8|16|32|64|128|size))?\b/, "number"],
        [ls("as|async|await|break|const|continue|crate|dyn|else|enum|extern|false|fn|for|if|impl|in|let|loop|match|mod|move|mut|pub|ref|return|self|Self|static|struct|super|trait|true|type|unsafe|use|where|while"), "keyword"],
        [/\b(?:[iu](?:8|16|32|64|128|size)|f32|f64|bool|char|str)\b/, "type"],
        [/\b[A-Z]\w*\b/, "type"],
        [/\b[a-z_]\w*!/, "func"],
        [/\b[a-z_]\w*(?=[ \t]*\()/, "func"]
      ]
    },
    python: {
      rules: [
        [/#[^\n]*/, "comment"],
        [/"""[\s\S]*?"""|'''[\s\S]*?'''/, "string"],
        [/[rbfu]*"(?:[^"\x5c\n]|\x5c.)*"|[rbfu]*'(?:[^'\x5c\n]|\x5c.)*'/, "string"],
        [/@[\w.]+/, "meta"],
        [/\b(?:0[xXbBoO][0-9a-fA-F_]+|\d[\d_]*(?:\.\d+)?(?:[eE][+-]?\d+)?)\b/, "number"],
        [ls("and|as|assert|async|await|break|class|continue|def|del|elif|else|except|False|finally|for|from|global|if|import|in|is|lambda|None|nonlocal|not|or|pass|raise|return|True|try|while|with|yield"), "keyword"],
        [/\b[A-Z]\w*\b/, "type"],
        [/\b[a-z_]\w*(?=[ \t]*\()/, "func"]
      ]
    },
    sql: {
      flags: "i",
      rules: [
        [/--[^\n]*|\/\*[\s\S]*?\*\//, "comment"],
        [/'(?:[^'\x5c]|\x5c.|'')*'/, "string"],
        [/\b\d+(?:\.\d+)?\b/, "number"],
        [ls("add|all|alter|and|as|asc|between|by|case|create|delete|desc|distinct|drop|else|end|exists|foreign|from|full|group|having|in|index|inner|insert|into|is|join|key|left|like|limit|not|null|offset|on|or|order|outer|primary|references|right|select|set|table|then|union|update|values|view|when|where"), "keyword"]
      ]
    },
    shell: {
      rules: [
        [/#[^\n]*/, "comment"],
        [/"(?:[^"\x5c]|\x5c[\s\S])*"|'[^'\n]*'/, "string"],
        [/\$\{[^}\n]*\}|\$[\w@*#?]+|%[\w]+%/, "key"],
        [/\B-{1,2}[A-Za-z][\w-]*/, "meta"],
        [ls("case|cd|do|done|echo|elif|else|esac|exit|export|fi|for|function|if|in|local|return|set|then|while"), "keyword"]
      ]
    },
    css: {
      rules: [
        [/\/\*[\s\S]*?\*\//, "comment"],
        [/"(?:[^"\x5c\n]|\x5c.)*"|'(?:[^'\x5c\n]|\x5c.)*'/, "string"],
        [/@[\w-]+/, "keyword"],
        [/--[\w-]+/, "key"],
        [/(?<![-a-zA-Z])[-a-zA-Z]+(?=[ \t]*:)/, "key"],
        [/#[0-9a-fA-F]{3,8}\b|-?\b\d+(?:\.\d+)?(?:px|em|rem|ex|ch|vh|vw|%|s|ms|deg|fr)?\b/, "number"],
        [/\.[-\w]+|:{1,2}[-\w]+/, "type"]
      ]
    },
    html: {
      rules: [
        [/<!--[\s\S]*?-->/, "comment"],
        [/<[!/?]?[A-Za-z][\w:.-]*|\/?>/, "keyword"],
        [/(?<![\w:-])[\w:-]+(?=[ \t]*=)/, "key"],
        [/"(?:[^"\n]*)"|'(?:[^'\n]*)'/, "string"],
        [/&[#\w]+;/, "meta"]
      ]
    },
    ini: {
      flags: "m",
      rules: [
        [/[#;][^\n]*/, "comment"],
        [/^[ \t]*\[[^\]\n]*\]/, "type"],
        [/^[ \t]*[\w.$-]+(?=[ \t]*=)|^[ \t]*"[^"\n]*"(?=[ \t]*=)/, "key"],
        [/"(?:[^"\x5c\n]|\x5c.)*"|'[^'\n]*'/, "string"],
        [/\b\d+(?:\.\d+)?\b|\b(?:true|false)\b/, "number"]
      ]
    },
    yaml: {
      flags: "m",
      rules: [
        [/#[^\n]*/, "comment"],
        [/^[ \t]*(?:-[ \t]+)?[\w.$-]+(?=[ \t]*:)/, "key"],
        [/"(?:[^"\x5c\n]|\x5c.)*"|'[^'\n]*'/, "string"],
        [/&\w+|\*\w+|<<(?=[ \t]*:)/, "meta"],
        [/\b\d+(?:\.\d+)?\b|\b(?:true|false|null|yes|no)\b/, "number"]
      ]
    },
    diff: {
      flags: "m",
      rules: [
        [/^(?:diff |index |\+\+\+|---)[^\n]*/, "meta"],
        [/^@@[^\n]*/, "key"],
        [/^\+[^\n]*/, "added"],
        [/^-[^\n]*/, "removed"]
      ]
    }
  }, Um = {
    json: "json",
    php: "php",
    js: "js",
    jsx: "js",
    mjs: "js",
    cjs: "js",
    javascript: "js",
    ts: "js",
    tsx: "js",
    typescript: "js",
    rs: "rust",
    rust: "rust",
    py: "python",
    python: "python",
    sql: "sql",
    sh: "shell",
    bash: "shell",
    zsh: "shell",
    shell: "shell",
    bat: "shell",
    cmd: "shell",
    ps1: "shell",
    powershell: "shell",
    css: "css",
    scss: "css",
    less: "css",
    html: "html",
    htm: "html",
    xml: "html",
    svg: "html",
    vue: "html",
    ini: "ini",
    cfg: "ini",
    conf: "ini",
    toml: "ini",
    properties: "ini",
    yaml: "yaml",
    yml: "yaml",
    diff: "diff",
    patch: "diff",
    md: "markdown",
    markdown: "markdown"
  };
  function ei(e) {
    let t = String(e ?? "").trim().toLowerCase().replace(/^\./, "");
    return Um[t] ?? null;
  }
  var Uu = /* @__PURE__ */ new Map;
  function Gm(e) {
    let t = Uu.get(e);
    if (t)
      return t;
    let n = Jm[e];
    if (!n)
      return null;
    let r = n.rules.map(([c]) => `(${typeof c === "string" ? c : c.source})`).join("|"), s = {
      re: new RegExp(r, `g${n.flags ?? ""}`),
      roles: n.rules.map(([, c]) => Km[c])
    };
    return Uu.set(e, s), s;
  }
  function Nr(e, t) {
    let n = document.createElement("span");
    return n.className = e, n.textContent = t, n;
  }
  function Xm(e, t, n) {
    let { re: r, roles: s } = t;
    r.lastIndex = 0;
    let c = 0;
    for (let h = r.exec(e);h; h = r.exec(e)) {
      if (h[0] === "") {
        r.lastIndex += 1;
        continue;
      }
      if (h.index > c)
        n.append(document.createTextNode(e.slice(c, h.index)));
      let d = h.slice(1).findIndex((p) => p !== void 0);
      n.append(Nr(s[d], h[0])), c = h.index + h[0].length;
    }
    if (c < e.length)
      n.append(document.createTextNode(e.slice(c)));
  }
  var Ym = 131072;
  function ti(e, t) {
    let n = String(e ?? ""), r = document.createDocumentFragment();
    if (n.length > Ym)
      return r.append(document.createTextNode(n)), r;
    if (t === "markdown")
      return og(n, r), r;
    let s = t ? Gm(t) : null;
    if (!s)
      return r.append(document.createTextNode(n)), r;
    return Xm(n, s, r), r;
  }
  var cl = /(`[^`\n]+`)|(\*\*[^*\n]+\*\*|__[^_\n]+__)|(~~[^~\n]+~~)|(!?\[[^\[\]\n]*\]\([^)\n]*\))|(\*[^*\s][^*\n]*\*|_[^_\s][^_\n]*_)/g, Qm = ["hl-code", "hl-bold", "hl-strike", "hl-link", "hl-italic"], Gu = /^ {0,3}(```+|~~~+)/, Zm = /^ {0,3}#{1,6}\s/, eg = /^ {0,3}([-*_])\s*(?:\1\s*){2,}$/, tg = /^ {0,3}[:|-][ \t:|-]*$/, ng = /^([ \t]*)(>[ \t]?|[-+*][ \t]|\d{1,9}[.)][ \t])/;
  function Xu(e) {
    let t = [], n = 0;
    cl.lastIndex = 0;
    for (let r = cl.exec(e);r; r = cl.exec(e)) {
      if (r.index > n)
        t.push(document.createTextNode(e.slice(n, r.index)));
      let s = r.slice(1).findIndex((c) => c !== void 0);
      t.push(Nr(Qm[s], r[0])), n = r.index + r[0].length;
    }
    if (n < e.length)
      t.push(document.createTextNode(e.slice(n)));
    return t;
  }
  function rg(e) {
    if (Zm.test(e))
      return [Nr("hl-heading", e)];
    if (eg.test(e) || e.includes("|") && e.includes("-") && tg.test(e))
      return [Nr("hl-rule", e)];
    let t = ng.exec(e);
    if (!t)
      return Xu(e);
    return [...t[1] ? [document.createTextNode(t[1])] : [], Nr("hl-marker", t[2]), ...Xu(e.slice(t[0].length))];
  }
  function og(e, t) {
    let n = e.split(`
`), r = null;
    n.forEach((s, c) => {
      if (c > 0)
        t.append(document.createTextNode(`
`));
      if (r) {
        let d = Gu.exec(s);
        if (d && d[1][0] === r.mark && d[1].length >= r.width && /^\s*$/.test(s.slice(d[0].length))) {
          r = null, t.append(Nr("hl-fence", s));
          return;
        }
        t.append(Nr("hl-codeblock", s));
        return;
      }
      let h = Gu.exec(s);
      if (h) {
        r = { mark: h[1][0], width: h[1].length }, t.append(Nr("hl-fence", s));
        return;
      }
      for (let d of rg(s))
        t.append(d);
    });
  }

  var sg = /^\p{RGI_Emoji}$/v, ig = /\p{RGI_Emoji}/v, ag = new Intl.Segmenter(void 0, { granularity: "grapheme" });
  function ul(e) {
    return Array.from(e.replaceAll("️", ""), (t) => t.codePointAt(0).toString(16)).join("-");
  }
  function* ko(e) {
    if (!ig.test(e))
      return;
    for (let { segment: t, index: n } of ag.segment(e))
      if (sg.test(t))
        yield { 0: t, index: n };
  }
  function fl(e, t) {
    let n = ul(t);
    return e.dataset.emojiArt = n, e.className += " " + dl(n), e;
  }
  function dl(e) {
    return "emoji-tile-" + e;
  }
  function lg(e) {
    let t = [], n = 0;
    for (let r of ko(e)) {
      if (r.index > n)
        t.push(document.createTextNode(e.slice(n, r.index)));
      let s = document.createElement("span");
      s.className = "em-art", s.textContent = r[0], t.push(fl(s, r[0])), n = r.index + r[0].length;
    }
    if (n < e.length)
      t.push(document.createTextNode(e.slice(n)));
    return t;
  }
  function cr(e, t) {
    let n = String(t ?? "");
    if (ko(n).next().done)
      e.textContent = n;
    else
      e.replaceChildren(...lg(n));
    return e;
  }

  dn();
  var cg = [
    { mark: "`", tag: "code", literal: !0 },
    { mark: "**", tag: "strong" },
    { mark: "__", tag: "u", docTag: "strong" },
    { mark: "~~", tag: "s" },
    { mark: "||", tag: "span", cls: "md-spoiler", dialect: "feed" },
    { mark: "*", tag: "em" },
    { mark: "_", tag: "em" }
  ], Ar = /\[(id|club|public|event)(\d+)\|([^\]\n]+)\]/y, xo = /(?:https?:\/\/|www\.)[^\s]+/iy, ug = /(?:https?:\/\/|www\.)(?:\x5c[\x5c*_~|`\[\]]|[^\s\x5c*_\[\]])+/iy, ml = "\\*_~|`[]", fg = /[\t\n\f\r\p{Zs}]/u, dg = /[\p{P}\p{S}]/u, hg = /[\p{L}\p{M}\p{N}_@.+%/-]+/gu, pg = /^[.+%/-]*@all[.+%/-]*$/, mg = /^[.+%/-]*@(?:all|online)[.+%/-]*$/;
  function kl(e) {
    if (!e)
      return null;
    let t = Number(e[2]), n = Number.isSafeInteger(t) && t > 0 && e[3].trim() !== "";
    return { source: e[0], mention: n ? { kind: e[1], id: t, label: e[3] } : null };
  }
  function hl(e) {
    return e.startsWith("@") ? e : `@${e}`;
  }
  function gg(e) {
    let t = [], n = 0;
    for (let r of ko(e)) {
      if (r.index > n)
        t.push(document.createTextNode(e.slice(n, r.index)));
      let s = document.createElement("span");
      s.className = "md-emoji", s.textContent = r[0], t.push(fl(s, r[0])), n = r.index + r[0].length;
    }
    if (n < e.length)
      t.push(document.createTextNode(e.slice(n)));
    return t;
  }
  function Yu(e, ...t) {
    let n = document.createElement("span");
    return n.className = "md-link", n.title = e, n.dataset.url = e, n.append(...t), n;
  }
  function vg(e) {
    let t = 0, n = 0;
    for (let s = 0;s < e.length; s += 1)
      if (e[s] === "(")
        t += 1;
      else if (e[s] === ")")
        n += 1;
    let r = e.length;
    while (r > 0) {
      let s = e[r - 1];
      if (s === ")") {
        if (n <= t)
          break;
        n -= 1, r -= 1;
        continue;
      }
      if (!`.,:;!?…»"'`.includes(s))
        break;
      r -= 1;
    }
    return e.slice(0, r);
  }
  var Qu = !1;
  function yg() {
    if (Qu)
      return;
    Qu = !0;
    try {
      let t = document.createElement("canvas");
      t.width = 512, t.height = 512;
      let n = t.getContext("2d");
      if (!n)
        return;
      n.scale(2, 2), n.fillStyle = "white";
      let r = 2654435769, s = () => (r ^= r << 13, r ^= r >>> 17, r ^= r << 5, (r >>> 0) / 4294967296);
      for (let c = 0;c < 2400; c += 1) {
        let h = s() * 256, d = s() * 256, p = 0.4 + s() * 0.6;
        n.globalAlpha = 0.25 + s() * 0.7;
        let y = [h], v = [d];
        if (h < p)
          y.push(h + 256);
        if (h > 256 - p)
          y.push(h - 256);
        if (d < p)
          v.push(d + 256);
        if (d > 256 - p)
          v.push(d - 256);
        for (let M of y)
          for (let T of v)
            n.beginPath(), n.arc(M, T, p, 0, Math.PI * 2), n.fill();
      }
      document.documentElement.style.setProperty("--spoiler-grain-image", `url("${t.toDataURL("image/png")}")`);
    } catch {}
  }
  var bo = null;
  function af(e) {
    if (e.dataset.spoilerNoise = "", yg(), !globalThis.IntersectionObserver)
      return;
    if (!bo) {
      if (bo = new IntersectionObserver((t) => {
        for (let n of t)
          n.target.classList.toggle("noise-active", n.isIntersecting);
      }), globalThis.MutationObserver && document.body)
        new MutationObserver((t) => {
          for (let n of t)
            for (let r of n.removedNodes) {
              if (r.nodeType !== 1 || r.isConnected)
                continue;
              if (r.hasAttribute("data-spoiler-noise"))
                bo.unobserve(r);
              for (let s of r.querySelectorAll("[data-spoiler-noise]"))
                bo.unobserve(s);
            }
        }).observe(document.body, { childList: !0, subtree: !0 });
    }
    bo.observe(e), requestAnimationFrame(() => {
      if (!e.isConnected)
        bo.unobserve(e);
    });
  }
  var kg = /* @__PURE__ */ new WeakMap, bg = /* @__PURE__ */ new WeakMap;
  function wg(e) {
    let t = document.createElement("span");
    return t.className = "relay-shape", e.forEach((n, r) => {
      if (r)
        t.append(document.createElement("br"));
      if (n > 0) {
        let s = document.createElement("span");
        s.className = "relay-shape-line", s.textContent = " ".repeat(n), t.append(s), af(s);
      }
    }), t;
  }
  function Sg(e, t = null) {
    let n = (d) => d.split(`
`).map((p) => Array.from(p).length), r = n(e);
    if (!/[`*_~|>#\[\]]/u.test(e))
      return r;
    let s = [];
    for (let d of (t ?? Gg(e)).childNodes)
      if (d.nodeType === 1 && d.matches("ul,ol"))
        for (let p of d.children)
          s.push(p.textContent || "");
      else
        s.push(d.textContent || "");
    let c = n(s.join(`
`)), h = (d) => d.reduce((p, y) => p + y, 0) + d.length - 1;
    return c.some((d) => d > 0) && h(c) <= h(r) ? c : r;
  }
  function xg(e) {
    for (let t of e.querySelectorAll(".md-text, .md-heading, .md-quote, li")) {
      let n = document.createElement("span");
      n.className = "relay-mark";
      for (let r of [...t.childNodes]) {
        if (r.nodeType === 1 && r.matches("div, ul, ol, blockquote, hr, .md-heading"))
          break;
        if (!n.parentNode)
          r.before(n);
        n.append(r);
      }
    }
    return e;
  }
  function lf(e, t) {
    bg.set(e, t);
    let n = e.classList.contains("md-spoiler-block"), r = n ? wg(Sg(t, e)) : document.createElement("span");
    if (!n)
      r.className = "md-spoiler-noise", r.dataset.shape = " ".repeat(Array.from(e.textContent || t).length);
    r.setAttribute("aria-hidden", "true");
    let s = document.createElement("span");
    s.className = "md-spoiler-content", s.append(...e.childNodes), s.hidden = !0, e.append(r, s), e.title = $t("md.spoiler"), e.setAttribute("aria-label", e.title), e.tabIndex = 0, e.setAttribute("role", "button"), e.setAttribute("aria-expanded", "false");
    let c = () => {
      let d = e.classList.toggle("revealed");
      if (e.setAttribute("aria-expanded", String(d)), e.title = d ? $t("md.hide") : $t("md.spoiler"), d)
        e.removeAttribute("aria-label");
      else
        e.setAttribute("aria-label", e.title);
      r.hidden = d, s.hidden = !d;
    }, h = () => {
      let d = kg.get(e);
      if (d)
        d(e, c);
      else
        c();
    };
    if (e.addEventListener("click", (d) => {
      if (d.target.closest("a,button,.md-link") && d.target !== e)
        return;
      d.stopPropagation(), h();
    }), e.addEventListener("keydown", (d) => {
      if (d.target !== e || d.repeat || d.key !== "Enter" && d.key !== " " && !(d.key === "Escape" && e.classList.contains("revealed")))
        return;
      d.preventDefault(), d.stopPropagation(), h();
    }), !n)
      af(e);
    return e;
  }
  function Mg(e, t) {
    let n = document.createElement("span");
    return n.className = "md-image", n.title = t, n.dataset.url = t, n.dataset.alt = e, n.append(Tt("image"), document.createTextNode(e || $t("md.imageNoAlt"))), n;
  }
  function Zu(e, t, n) {
    let r = t;
    while (r < n) {
      let s = e[r];
      if (s === ")" || s === " " || s === "\t" || s === "\r" || s === "\f" || s === "\v")
        break;
      r += 1;
    }
    if (r <= t || r >= n || e[r] !== ")")
      return null;
    return { url: e.slice(t, r), end: r + 1 };
  }
  function Cg(e, t) {
    if (t <= 0)
      return "";
    let n = e.charCodeAt(t - 1);
    if (n >= 56320 && n <= 57343 && t >= 2) {
      let r = e.charCodeAt(t - 2);
      if (r >= 55296 && r <= 56319)
        return e.slice(t - 2, t);
    }
    return e[t - 1];
  }
  function Eg(e, t) {
    return t >= e.length ? "" : String.fromCodePoint(e.codePointAt(t));
  }
  var ni = (e) => e === "" || fg.test(e), wo = (e) => e !== "" && dg.test(e);
  function Ng(e, t, n) {
    let r = Cg(e, t), s = Eg(e, n), c = !ni(s) && (!wo(s) || ni(r) || wo(r)), h = !ni(r) && (!wo(r) || ni(s) || wo(s));
    return {
      left: c,
      right: h,
      prev: r,
      next: s,
      canOpen: c && (!h || wo(r)),
      canClose: h && (!c || wo(s))
    };
  }
  function Ag(e, t) {
    let n = t === "preview", r = null, s = null, c = null, h = null, d = 0;
    for (let I of e) {
      let Y = I._uDelim ? { delim: I, node: null, prev: s, next: null } : { delim: null, node: I, prev: s, next: null };
      if (s)
        s.next = Y;
      else
        r = Y;
      if (s = Y, I._uDelim) {
        if (I.id = d++, I.slot = Y, I.prev = h, I.next = null, h)
          h.next = I;
        else
          c = I;
        h = I;
      }
    }
    let p = (I) => {
      if (I.prev)
        I.prev.next = I.next;
      else
        c = I.next;
      if (I.next)
        I.next.prev = I.prev;
      else
        h = I.prev;
      I.prev = null, I.next = null;
    }, y = (I) => {
      if (I.prev)
        I.prev.next = I.next;
      else
        r = I.next;
      if (I.next)
        I.next.prev = I.prev;
      else
        s = I.prev;
      I.prev = null, I.next = null;
    }, v = (I, Y) => {
      if (Y.prev = I, Y.next = I.next, I.next)
        I.next.prev = Y;
      else
        s = Y;
      I.next = Y;
    }, M = /* @__PURE__ */ new Map, T = c;
    while (T) {
      if (!T.canClose) {
        T = T.next;
        continue;
      }
      let I = `${T.orig % 3}${T.canOpen ? 1 : 0}`, Y = M.has(I) ? M.get(I) : -1, ve = T.prev, V = null;
      while (ve && ve.id > Y) {
        if (ve.canOpen) {
          if (!((ve.canClose || T.canOpen) && (ve.orig + T.orig) % 3 === 0 && !(ve.orig % 3 === 0 && T.orig % 3 === 0))) {
            V = ve;
            break;
          }
        }
        ve = ve.prev;
      }
      if (!V || V.slot.next === T.slot) {
        M.set(I, T.prev ? T.prev.id : -1);
        let Q = T.next;
        if (!T.canOpen)
          p(T);
        T = Q;
        continue;
      }
      let q = V.n >= 2 && T.n >= 2 ? 2 : 1;
      V.n -= q, T.n -= q;
      let F = q === 2 ? t === "doc" ? "strong" : "u" : "em", H = n ? [] : document.createElement(F);
      for (let Q = V.slot.next;Q && Q !== T.slot; ) {
        let le = Q.next;
        if (y(Q), n)
          H.push(Q.delim ? "_".repeat(Q.delim.n) : Q.node);
        else if (Q.delim) {
          if (Q.delim.n > 0)
            H.append(document.createTextNode("_".repeat(Q.delim.n)));
          Q.delim.n = 0;
        } else
          H.append(Q.node);
        Q = le;
      }
      v(V.slot, { delim: null, node: n ? H.join("") : H, prev: null, next: null });
      for (let Q = V.next;Q && Q !== T; ) {
        let le = Q.next;
        p(Q), Q = le;
      }
      if (V.n === 0)
        y(V.slot), p(V);
      if (T.n === 0) {
        let Q = T.next;
        y(T.slot), p(T), T = Q;
      }
    }
    let P = [];
    for (let I = r;I; I = I.next)
      if (I.delim) {
        if (I.delim.n > 0) {
          let Y = "_".repeat(I.delim.n);
          P.push(n ? Y : document.createTextNode(Y));
        }
      } else
        P.push(I.node);
    return P;
  }
  function pl(e, t, n, r) {
    if (!r)
      return e.indexOf(t, n);
    for (let s = n;s < e.length; s++)
      if (e[s] === "\\" && s + 1 < e.length && ml.includes(e[s + 1]))
        s += 1;
      else if (e.startsWith(t, s))
        return s;
      else if (e[s] === "[" && t[0] !== "]") {
        if (Ar.lastIndex = s, kl(Ar.exec(e))?.mention)
          s = Ar.lastIndex - 1;
      }
    return -1;
  }
  function oi(e, t, n, r, s) {
    let c = t === "preview", h = t === "feed" || t === "notify" || c, d = [], p = "", y = () => {
      if (!p)
        return;
      if (c)
        d.push(p);
      else if (h || s)
        d.push(...gg(p));
      else
        d.push(document.createTextNode(p));
      p = "";
    }, v = 0, M = -1, T = -1, P = -1, I = -1, Y = !1, ve = (V) => {
      if (V < M)
        return M;
      let q = e.indexOf(`
`, V);
      return M = q === -1 ? e.length : q, M;
    };
    while (v < e.length) {
      let V = e[v];
      if (r && V === "\\" && v + 1 < e.length && ml.includes(e[v + 1])) {
        p += e[v + 1], v += 2;
        continue;
      }
      if (V === "h" || V === "H" || V === "w" || V === "W") {
        let q = r ? ug : xo;
        q.lastIndex = v;
        let F = q.exec(e);
        if (F) {
          let H = r ? F[0].replace(/\x5c([\x5c*_~|`\[\]])/g, "$1") : F[0], Q = h && n ? vg(H) : "";
          if (xo.lastIndex = 0, Q && xo.test(Q)) {
            if (y(), d.push(c ? Q : Yu(/^www\./i.test(Q) ? `https://${Q}` : Q, Q)), r)
              p += H.slice(Q.length), v += F[0].length;
            else
              v += Q.length;
            continue;
          }
          if (h && !c)
            y(), d.push(document.createTextNode(H));
          else
            p += H;
          v += F[0].length;
          continue;
        }
      }
      if (h && n && V === "[") {
        let q = e[v + 1];
        if (q === "i" || q === "c" || q === "p" || q === "e") {
          Ar.lastIndex = v;
          let F = kl(Ar.exec(e));
          if (F) {
            let { mention: H } = F;
            if (H)
              if (y(), c)
                d.push(hl(H.label));
              else if (t === "notify") {
                let Q = document.createElement("span");
                Q.className = "md-mention", Q.textContent = hl(H.label), d.push(Q);
              } else {
                let Q = document.createElement("button");
                Q.type = "button", Q.className = "md-mention", Q.dataset.mentionKind = H.kind, Q.dataset.mentionId = String(H.id), Q.dataset.mentionLabel = H.label, Q.textContent = hl(H.label), d.push(Q);
              }
            else
              p += F.source;
            v += F.source.length;
            continue;
          }
        }
      }
      if (t === "doc" && V === "!" && e[v + 1] === "[" && v >= T) {
        let q = ve(v), F = e.indexOf("]", v + 2);
        if (F === -1 || F >= q)
          T = q;
        else if (e[F + 1] !== "(")
          T = F + 1;
        else {
          let H = Zu(e, F + 2, q);
          if (H) {
            y(), d.push(Mg(e.slice(v + 2, F), H.url)), v = H.end;
            continue;
          }
          T = F + 1;
        }
      }
      if (V === "[" && v >= P && v >= I) {
        let q = ve(v), F = pl(e, "](", v + 1, r);
        if (F === -1 || F >= q)
          P = q;
        else {
          let H = v + 1, Q = -1;
          while (H < q) {
            let Ce = e[H];
            if (r && Ce === "\\" && H + 1 < q && ml.includes(e[H + 1])) {
              H += 2;
              continue;
            }
            if (Ce === "]")
              break;
            if (Ce === "[") {
              let Qe = pl(e, "]", H + 1, r);
              if (Qe === -1 || Qe >= q) {
                P = q, H = -1;
                break;
              }
              if (Q === -1)
                Q = Qe;
              H = Qe + 1;
              continue;
            }
            H += 1;
          }
          let le = !1;
          if (H > v + 1 && H < q && e[H] === "]" && e[H + 1] === "(") {
            let Ce = Zu(e, H + 2, q);
            if (Ce) {
              y();
              let Qe = oi(e.slice(v + 1, H), t, !1, r, s);
              d.push(c ? Qe.join("") : Yu(Ce.url, ...Qe)), v = Ce.end, le = !0;
            }
          }
          if (le)
            continue;
          if (Q !== -1) {
            let Ce = e.lastIndexOf("[", Q - 1);
            if (Ce > v)
              I = Ce;
          }
        }
      }
      if (!r && V === "_") {
        let q = v + 1;
        while (q < e.length && e[q] === "_")
          q += 1;
        let F = q - v, H = Ng(e, v, q);
        if (!H.canOpen && !H.canClose)
          p += e.slice(v, q);
        else
          y(), d.push({
            _uDelim: !0,
            n: F,
            orig: F,
            canOpen: H.canOpen,
            canClose: H.canClose
          }), Y = !0;
        v = q;
        continue;
      }
      if (V === "`" || V === "*" || V === "_" || V === "~" || V === "|") {
        let q = cg.find((F) => e.startsWith(F.mark, v) && (!F.dialect || F.dialect === t || F.dialect === "feed" && h));
        if (q) {
          let F = v + q.mark.length, H = pl(e, q.mark, F, r);
          if (H > F) {
            y();
            let Q = e.slice(F, H);
            if (c) {
              if (q.cls === "md-spoiler")
                d.push("[…]");
              else if (q.literal)
                d.push(Q);
              else
                d.push(...oi(Q, t, n, r, s));
              v = H + q.mark.length;
              continue;
            }
            let le = document.createElement(t === "doc" && q.docTag ? q.docTag : q.tag);
            if (q.cls)
              le.className = q.cls;
            if (q.literal)
              le.textContent = Q;
            else
              le.append(...oi(Q, t, n, r, s));
            d.push(q.cls === "md-spoiler" && t === "feed" ? lf(le, Q) : le), v = H + q.mark.length;
            continue;
          }
        }
      }
      p += V, v += 1;
    }
    return y(), Y ? Ag(d, t) : d;
  }
  function ef(e, t = !1) {
    let n = t ? mg : pg, r = t ? /@(?:all|online)/g : /@all/g, s = (T) => T.includes("@all") || t && T.includes("@online"), c = new Set(e), h = /* @__PURE__ */ new Map, d = [], p = [], y = e.map((T) => ({ node: T, eligible: !0 })).reverse(), v = 0;
    while (y.length) {
      let { node: T, eligible: P } = y.pop();
      if (T.nodeType === 3) {
        let Y = T.textContent;
        if (P && s(Y))
          d.push({ node: T, text: Y, offset: v });
        p.push(Y), v += Y.length;
        continue;
      }
      let I = P && T.tagName !== "CODE" && !T.classList.contains("md-link") && !T.classList.contains("md-mention");
      for (let Y = T.childNodes.length - 1;Y >= 0; Y--)
        y.push({ node: T.childNodes[Y], eligible: I });
    }
    let M = /* @__PURE__ */ new Set;
    for (let T of p.join("").matchAll(hg))
      if (n.test(T[0])) {
        let P = t ? T[0].search(/@(?:all|online)/) : T[0].indexOf("@all");
        if (P >= 0)
          M.add(T.index + P);
      }
    for (let { node: T, text: P, offset: I } of d) {
      let Y = [], ve = 0;
      for (let V of P.matchAll(r)) {
        if (!M.has(I + V.index))
          continue;
        if (V.index > ve)
          Y.push(document.createTextNode(P.slice(ve, V.index)));
        let q = document.createElement("span");
        q.className = "md-collective-mention", q.textContent = V[0], Y.push(q), ve = V.index + V[0].length;
      }
      if (!Y.length)
        continue;
      if (ve < P.length)
        Y.push(document.createTextNode(P.slice(ve)));
      if (c.has(T))
        h.set(T, Y);
      else
        T.replaceWith(...Y);
    }
    return e.flatMap((T) => h.get(T) ?? T);
  }
  function Hn(e, t = "feed", n = !0, r = !1, s = !1) {
    let c = oi(e, t, n, r, s);
    if (t === "feed" && n && e.includes("@all"))
      return ef(c, !1);
    if (t === "notify" && n && (e.includes("@all") || e.includes("@online")))
      return ef(c, !0);
    return c;
  }
  var cf = /^ {0,3}(```+|~~~+)\s*(.*)$/, uf = /^ {0,3}(#{1,6})\s+(.*?)(?:\s+#+\s*)?$/, ff = /^ {0,3}([-*_])\s*(?:\1\s*){2,}$/, us = /^ {0,3}>\s?/, gl = /^( {0,7})([-+*])\s+(.*)$/, Og = /^( {0,7})(\d{1,9})[.)]\s+(.*)$/, Tg = /^\[([ xX])\]\s+(.*)$/, Dg = /^ {0,3}\|?[\s:|-]+\|?$/, _g = /^:?-+:?$/, tf = /^ {4,}\S/, nf = 64, Rg = 4000, df = Object.freeze({ fences: !1, indentedCode: !1 }), Ig = Object.freeze({ fences: !0, indentedCode: !0 }), si = (e) => e.trim() === "", ii = (e) => gl.exec(e) || Og.exec(e);
  function vl(e) {
    for (let t = 0;t < e.length; t += 1) {
      if (e[t] === "\\" && e[t + 1] === "|") {
        t += 1;
        continue;
      }
      if (e[t] === "|")
        return !0;
    }
    return !1;
  }
  function yl(e, t = 1 / 0, n = !1) {
    let r = e.trim();
    if (r.startsWith("|"))
      r = r.slice(1);
    if (r.endsWith("|")) {
      let d = 0;
      for (let p = r.length - 2;p >= 0 && r[p] === "\\"; p -= 1)
        d += 1;
      if (d % 2 === 0)
        r = r.slice(0, -1);
    }
    let s = [], c = "", h = !1;
    for (let d = 0;d < r.length; d += 1) {
      let p = r[d];
      if (p === "\\" && r[d + 1] === "|") {
        c += "|", d += 1;
        continue;
      }
      if (p === "`")
        h = !h;
      if (p === "|" && !h) {
        if (s.push(c.trim()), s.length >= t)
          return n ? s : null;
        c = "";
        continue;
      }
      c += p;
    }
    if (s.length >= t)
      return n ? s : null;
    return s.push(c.trim()), s;
  }
  function ai(e, t) {
    let n = e[t], r = e[t + 1];
    if (!n || !r || !vl(n) || !r.includes("-") || !Dg.test(r))
      return null;
    let s = yl(n, nf);
    if (!s || !s.length)
      return null;
    let c = yl(r, nf);
    if (!c || c.length !== s.length)
      return null;
    if (s.length === 1 && !vl(r))
      return null;
    if (!c.every((d) => _g.test(d)))
      return null;
    let h = c.map((d) => {
      if (/^:.*:$/.test(d))
        return "center";
      if (d.startsWith(":"))
        return "left";
      if (d.endsWith(":"))
        return "right";
      return "";
    });
    return { head: s, align: h };
  }
  function Lg(e, t) {
    if (e.length === t)
      return e;
    if (e.length > t)
      return e.slice(0, t);
    return [...e, ...Array(t - e.length).fill("")];
  }
  function bl(e, t) {
    return t.fences && cf.test(e) || uf.test(e) || ff.test(e) || us.test(e) || !!ii(e);
  }
  function hf(e, t, n) {
    return bl(e[t], n) || !!ai(e, t);
  }
  function Pg(e, t, n) {
    let r = ii(e[t]), s = !gl.exec(e[t]), c = r[1].length, h = new RegExp(`^ {${c + 2},}`), d = new RegExp(`^ {0,${c + 2}}`), p = [], y = t;
    while (y < e.length) {
      let v = ii(e[y]);
      if (!v || v[1].length !== c || !gl.exec(e[y]) !== s)
        break;
      let M = v[3], T = null;
      if (!s) {
        let I = Tg.exec(M);
        if (I)
          T = I[1] !== " ", M = I[2];
      }
      let P = [M];
      y += 1;
      while (y < e.length && !si(e[y]) && (h.test(e[y]) || !hf(e, y, n)))
        P.push(e[y++].replace(d, ""));
      p.push({ blocks: fs(P, n), task: T });
    }
    return {
      block: { type: "list", ordered: s, start: s ? Number(r[2]) : 1, items: p },
      next: y
    };
  }
  function pf(e, t, n) {
    let r = t + 2;
    while (r < e.length && !si(e[r]) && vl(e[r]) && !bl(e[r], n))
      r += 1;
    return r;
  }
  function zg(e, t, n, r = void 0) {
    let s = r === void 0 ? ai(e, t) : r;
    if (!s)
      return null;
    let { head: c, align: h } = s, d = c.length, p = pf(e, t, n);
    if ((1 + (p - (t + 2))) * d > Rg)
      return null;
    let v = [];
    for (let M = t + 2;M < p; M += 1)
      v.push(Lg(yl(e[M], d, !0), d));
    return { block: { type: "table", head: c, align: h, rows: v }, next: p };
  }
  function fs(e, t = Ig) {
    let n = [], r = 0, s = 0;
    while (r < e.length) {
      let c = e[r];
      if (si(c)) {
        r += 1;
        continue;
      }
      if (t.fences) {
        let p = cf.exec(c);
        if (p) {
          let y = p[1][0], v = p[1].length, M = new RegExp(`^ {0,3}${String.fromCharCode(92)}${y}{${v},}${String.fromCharCode(92)}s*$`), T = [];
          r += 1;
          while (r < e.length && !M.test(e[r]))
            T.push(e[r++]);
          r += 1, n.push({ type: "code", language: p[2].trim(), lines: T });
          continue;
        }
      }
      let h = uf.exec(c);
      if (h) {
        n.push({ type: "heading", level: h[1].length, text: h[2] }), r += 1;
        continue;
      }
      if (ff.test(c)) {
        n.push({ type: "rule" }), r += 1;
        continue;
      }
      if (us.test(c)) {
        let p = [];
        while (r < e.length && us.test(e[r]))
          p.push(e[r++].replace(us, ""));
        n.push({ type: "quote", blocks: fs(p, t) });
        continue;
      }
      if (ii(c)) {
        let p = Pg(e, r, t);
        n.push(p.block), r = p.next;
        continue;
      }
      if (r >= s) {
        let p = ai(e, r);
        if (p) {
          let y = zg(e, r, t, p);
          if (y) {
            n.push(y.block), r = y.next;
            continue;
          }
          s = pf(e, r, t);
        }
      }
      if (t.indentedCode && tf.test(c)) {
        let p = [];
        while (r < e.length && tf.test(e[r]))
          p.push(e[r++].slice(4));
        n.push({ type: "code", language: "", lines: p });
        continue;
      }
      let d = [];
      while (r < e.length && !si(e[r]) && !bl(e[r], t) && (r < s || !ai(e, r)))
        d.push(e[r++]);
      if (!d.length)
        d.push(e[r++]);
      n.push({ type: "paragraph", text: d.join(`
`) });
    }
    return n;
  }
  var cs = "```", Bg = /^\S+$/, Fg = 1500, Xr = /* @__PURE__ */ new WeakMap, So = /* @__PURE__ */ new WeakMap, li = null;
  function $g() {
    if (!li)
      Promise.resolve().then(() => (en(), {})).then((e) => {
        li = Ku;
      }).catch(() => {});
  }
  function rf(e, t) {
    let n = t;
    while (e[n] === " " || e[n] === "\t")
      n += 1;
    if (n === e.length)
      return null;
    return e[n] === `
` ? n + 1 : n;
  }
  function Vg(e, t, n) {
    let r = t + cs.length, s = e.indexOf(cs, r);
    if (s === -1 && !n)
      return null;
    let c = s === -1 ? e.length : s, h = e.indexOf(`
`, r), d = h === -1 ? e.length : h;
    if (s !== -1 && s < d)
      return { code: e.slice(r, s), language: "", next: rf(e, s + cs.length) };
    let p = e.slice(r, d).trim(), y = p !== "" && !Bg.test(p), v = y ? "" : p, M = e.slice(y ? r : d + 1, c);
    if (s !== -1)
      M = M.replace(/\n[ \t]*$/, "");
    return { code: M, language: v, next: s === -1 ? null : rf(e, s + cs.length) };
  }
  function Hg(e) {
    let t = [], n = 0;
    for (;; ) {
      let r = e.indexOf(`
`, n), s = e.slice(n, r === -1 ? e.length : r), c = us.test(s) ? -1 : s.indexOf(cs), h = c === -1 ? null : Vg(e, n + c, c === 0 && (n === 0 || e[n - 1] === `
`));
      if (h) {
        let d = s.slice(0, c).replace(/[ \t]+$/, "");
        if (d)
          t.push(d);
        if (t.push(h), h.next === null)
          return t;
        n = h.next;
        continue;
      }
      if (t.push(s), r === -1)
        return t;
      n = r + 1;
    }
  }
  function of(e, t) {
    let n = t ? $t("md.copied") : $t("md.copyCode");
    e.title = n, e.setAttribute("aria-label", n), e.replaceChildren(Tt(t ? "copied" : "copy")), e.classList.toggle("copied", t);
  }
  async function Wg(e, t, n) {
    let r = (So.get(e) ?? 0) + 1;
    So.set(e, r), clearTimeout(Xr.get(e)), Xr.delete(e);
    try {
      await (li ?? (li = (await Promise.resolve().then(() => (en(), Cn))).copyText))(t);
    } catch (s) {
      if (console.error("code copy failed", s), So.get(e) !== r)
        return;
      clearTimeout(Xr.get(e)), Xr.delete(e), n(e, !1);
      await Promise.resolve().then(() => en());
      if (So.get(e) !== r)
        return;
      rl($t("clipboard.error"));
      return;
    }
    if (So.get(e) !== r)
      return;
    clearTimeout(Xr.get(e)), n(e, !0), Xr.set(e, setTimeout(() => {
      if (So.get(e) !== r)
        return;
      Xr.delete(e), n(e, !1);
    }, Fg));
  }
  function jg(e, t) {
    $g();
    let n = document.createElement("pre");
    if (n.className = "md-code-block", n.append(ti(e, ei(t))), t)
      n.dataset.language = t;
    let r = document.createElement("button");
    r.type = "button", r.className = "md-code-copy", of(r, !1), r.addEventListener("click", () => Wg(r, e, of));
    let s = document.createElement("div");
    return s.className = "md-code", s.append(n, r), s;
  }
  function qg(e) {
    for (let t = 0;t < e.length; t += 1)
      if (hf(e, t, df))
        return !0;
    return !1;
  }
  function Kg(e) {
    let t = document.createElement(e.ordered ? "ol" : "ul");
    if (t.className = "md-list", e.ordered && e.start !== 1)
      t.start = e.start;
    for (let n of e.items) {
      let r = document.createElement("li");
      if (n.task !== null) {
        let s = document.createElement("input");
        s.type = "checkbox", s.checked = n.task, s.disabled = !0, r.append(s), r.className = n.task ? "md-task md-task-done" : "md-task";
      }
      if (n.blocks.length && n.blocks[0].type === "paragraph") {
        r.append(...Hn(n.blocks[0].text, "feed"));
        for (let s = 1;s < n.blocks.length; s += 1)
          r.append(ci(n.blocks[s]));
      } else
        for (let s of n.blocks)
          r.append(ci(s));
      t.append(r);
    }
    return t;
  }
  function sf(e, t, n) {
    let r = document.createElement(e);
    if (n)
      r.style.textAlign = n;
    return r.append(...Hn(t, "feed")), r;
  }
  function Jg(e) {
    let t = document.createElement("div");
    t.className = "md-table";
    let n = document.createElement("table"), r = document.createElement("thead"), s = document.createElement("tr");
    e.head.forEach((h, d) => s.append(sf("th", h, e.align[d]))), r.append(s);
    let c = document.createElement("tbody");
    for (let h of e.rows) {
      let d = document.createElement("tr");
      h.forEach((p, y) => d.append(sf("td", p, e.align[y]))), c.append(d);
    }
    return n.append(r, c), t.append(n), t;
  }
  function ci(e) {
    switch (e.type) {
      case "heading": {
        let t = document.createElement(`h${e.level}`);
        return t.className = "md-heading", t.append(...Hn(e.text, "feed")), t;
      }
      case "rule": {
        let t = document.createElement("hr");
        return t.className = "md-rule", t;
      }
      case "quote": {
        let t = document.createElement("blockquote");
        if (t.className = "md-quote", e.blocks.length === 1 && e.blocks[0].type === "paragraph")
          t.append(...Hn(e.blocks[0].text, "feed"));
        else
          for (let n of e.blocks)
            t.append(ci(n));
        return t;
      }
      case "list":
        return Kg(e);
      case "table":
        return Jg(e);
      default: {
        let t = document.createElement("div");
        return t.className = "md-text", t.append(...Hn(e.text, "feed")), t;
      }
    }
  }
  function Ug(e, t = null) {
    let n = [], r = 0, s = -1, c = 0;
    for (let h = 0;h < e.length; h += 1) {
      if (e.charCodeAt(h) === 92) {
        h += 1;
        continue;
      }
      if (t && !c && s < 0) {
        if (e[h] === "[") {
          if (Ar.lastIndex = h, kl(Ar.exec(e))?.mention) {
            h = Ar.lastIndex - 1;
            continue;
          }
        }
        if (/[hw]/i.test(e[h])) {
          if (xo.lastIndex = h, xo.test(e)) {
            h = xo.lastIndex - 1;
            continue;
          }
        }
      }
      if (e.startsWith("```", h)) {
        let d = 3;
        while (e[h + d] === "`")
          d += 1;
        if (!c)
          c = d;
        else if (d >= c)
          c = 0;
        h += d - 1;
        continue;
      }
      if (!c && e[h] === "`") {
        let d = 1;
        while (e[h + d] === "`")
          d += 1;
        let p = e.indexOf("`".repeat(d), h + d);
        if (p >= 0 && !e.slice(h + d, p).includes(`
`)) {
          h = p + d - 1;
          continue;
        }
      }
      if (c || !e.startsWith("||", h))
        continue;
      if (s < 0)
        s = h;
      else {
        if (e[h + 2] === "|" && e[h + 3] !== "|")
          h++;
        let d = e.slice(s + 2, h);
        if (t && d.length)
          t.push({ start: s, end: h + 2, kind: "hidden" });
        if (d.includes(`
`) && d.length) {
          if (s > r)
            n.push({ text: e.slice(r, s), hidden: !1 });
          n.push({ text: d, hidden: !0 }), r = h + 2;
        }
        s = -1;
      }
      h += 1;
    }
    if (r < e.length)
      n.push({ text: e.slice(r), hidden: !1 });
    return n;
  }
  function Gg(e, t = !1) {
    let n = String(e ?? "").replace(/\r\n?/g, `
`);
    if (t)
      return ri(n, !0);
    let r = Ug(n);
    if (!r.some((c) => c.hidden))
      return ri(n);
    let s = document.createDocumentFragment();
    for (let c of r) {
      if (!c.hidden) {
        s.append(ri(c.text));
        continue;
      }
      let h = document.createElement("div");
      h.className = "md-spoiler md-spoiler-block", h.append(xg(ri(c.text))), s.append(lf(h, c.text));
    }
    return s;
  }
  function ri(e, t = !1) {
    let n = document.createDocumentFragment(), r = String(e ?? "").replace(/\r\n?/g, `
`);
    if (t) {
      let s = document.createElement("div");
      return s.className = "md-text", s.append(...Hn(r, "feed", !0, !0)), n.append(s), n;
    }
    for (let s of Xg(r))
      n.append(s.type === "code" ? jg(s.code, s.language) : ci(s));
    return n;
  }
  function Xg(e) {
    let t = [], n = [], r = () => {
      if (!n.length)
        return;
      if (!qg(n))
        t.push({ type: "paragraph", text: n.join(`
`) });
      else
        for (let s of fs(n, df))
          t.push(s);
      n = [];
    };
    for (let s of Hg(e)) {
      if (typeof s !== "string") {
        r(), t.push({ type: "code", code: s.code, language: s.language });
        continue;
      }
      n.push(s);
    }
    return r(), t;
  }

  function Yg(e) {
    return fs(String(e ?? "").replace(/\r\n?/g, `
`).split(`
`), {
      fences: !0,
      indentedCode: !0
    });
  }
  function yf(e, t = !1) {
    let n = document.createDocumentFragment();
    for (let r of Yg(e))
      n.append(wl(r, t));
    return n;
  }
  function wl(e, t) {
    switch (e.type) {
      case "heading": {
        let n = document.createElement(`h${e.level}`);
        return n.append(...Hn(e.text, "doc", !0, !1, t)), n;
      }
      case "code": {
        let n = document.createElement("pre");
        if (n.className = "doc-code", e.language)
          n.dataset.language = e.language;
        if (e.lines.length === 1 && e.lines[0] === "")
          n.dataset.blankLine = "1";
        let r = document.createElement("code");
        return r.append(ti(e.lines.join(`
`), ei(e.language))), n.append(r), n;
      }
      case "quote": {
        let n = document.createElement("blockquote");
        for (let r of e.blocks)
          n.append(wl(r, t));
        return n;
      }
      case "rule":
        return document.createElement("hr");
      case "list":
        return Qg(e, t);
      case "table":
        return Zg(e, t);
      default: {
        let n = document.createElement("p");
        return n.append(...Hn(e.text, "doc", !0, !1, t)), n;
      }
    }
  }
  function Qg(e, t) {
    let n = document.createElement(e.ordered ? "ol" : "ul");
    if (e.ordered && e.start !== 1)
      n.start = e.start;
    for (let r of e.items) {
      let s = document.createElement("li");
      if (r.task !== null) {
        let h = document.createElement("input");
        h.type = "checkbox", h.checked = r.task, h.disabled = !0, s.append(h, document.createTextNode(" ")), s.className = r.task ? "doc-task doc-task-done" : "doc-task";
      }
      if (r.blocks.length === 1 && r.blocks[0].type === "paragraph")
        s.append(...Hn(r.blocks[0].text, "doc", !0, !1, t));
      else
        for (let h of r.blocks)
          s.append(wl(h, t));
      n.append(s);
    }
    return n;
  }
  function Zg(e, t) {
    let n = document.createElement("div");
    n.className = "doc-table";
    let r = document.createElement("table"), s = document.createElement("thead"), c = document.createElement("tr");
    e.head.forEach((d, p) => c.append(mf("th", d, e.align[p], t))), s.append(c);
    let h = document.createElement("tbody");
    for (let d of e.rows) {
      let p = document.createElement("tr");
      d.forEach((y, v) => p.append(mf("td", y, e.align[v], t))), h.append(p);
    }
    return r.append(s, h), n.append(r), n;
  }
  function mf(e, t, n, r) {
    let s = document.createElement(e);
    if (n)
      s.style.textAlign = n;
    return s.append(...Hn(t, "doc", !0, !1, r)), s;
  }
  function ur(e) {
    if (e.nodeType === Node.TEXT_NODE)
      return e.nodeValue;
    if (e.nodeType !== Node.ELEMENT_NODE)
      return "";
    let t = [...e.childNodes].map(ur).join("");
    switch (e.tagName) {
      case "STRONG":
      case "B":
        return `**${t}**`;
      case "EM":
      case "I":
        return `*${t}*`;
      case "S":
      case "DEL":
      case "STRIKE":
        return `~~${t}~~`;
      case "U":
        return `__${t}__`;
      case "CODE":
        return `\`${t}\``;
      case "BR":
        return `
`;
      case "SPAN":
        if (e.classList.contains("md-link"))
          return `[${t}](${e.dataset.url ?? ""})`;
        if (e.classList.contains("md-image"))
          return `![${e.dataset.alt ?? ""}](${e.dataset.url ?? ""})`;
        return t;
      default:
        return t;
    }
  }
  var gf = /* @__PURE__ */ new Set([
    "P",
    "H1",
    "H2",
    "H3",
    "H4",
    "H5",
    "H6",
    "PRE",
    "BLOCKQUOTE",
    "HR",
    "UL",
    "OL",
    "DIV"
  ]);
  function ev(e) {
    let t = "", n = (r) => {
      let s = r.childNodes;
      for (let c = 0;c < s.length; c += 1) {
        let h = s[c];
        if (h.nodeType === Node.TEXT_NODE) {
          t += h.nodeValue ?? "";
          continue;
        }
        if (h.nodeType !== Node.ELEMENT_NODE)
          continue;
        if (h.tagName === "BR") {
          if (c !== s.length - 1 || r !== e)
            t += `
`;
          continue;
        }
        n(h);
      }
    };
    return n(e), t;
  }
  function tv(e, t) {
    let n = t.includes("`") ? "~" : "`", r = 0, s = 0;
    for (let c = 0;c < e.length; c += 1)
      if (e[c] === n) {
        if (s += 1, s > r)
          r = s;
      } else
        s = 0;
    return n.repeat(Math.max(3, r + 1));
  }
  function kf(e) {
    let t = [];
    for (let n of e.children) {
      let r = Sl(n);
      if (r === null)
        continue;
      if (n.tagName === "PRE") {
        t.push(r);
        continue;
      }
      let s = r.replace(/^\n+|\n+$/g, "");
      if (s !== "")
        t.push(s);
    }
    return `${t.join(`

`)}
`;
  }
  function Sl(e) {
    let t = e.tagName;
    if (/^H[1-6]$/.test(t))
      return `${"#".repeat(Number(t[1]))} ${ur(e)}`;
    switch (t) {
      case "P":
        return ur(e);
      case "HR":
        return "---";
      case "PRE": {
        let n = e.querySelector("code"), r = e.dataset.language || "", s = ev(n ?? e), c = tv(s, r);
        if (s === "" && e.dataset.blankLine !== "1")
          return `${c}${r}
${c}`;
        return `${c}${r}
${s}
${c}`;
      }
      case "BLOCKQUOTE": {
        let n = [...e.children].map(Sl).filter((s) => s !== null && s !== "");
        return (n.length ? n.join(`

`) : ur(e)).split(`
`).map((s) => s ? `> ${s}` : ">").join(`
`);
      }
      case "UL":
      case "OL":
        return bf(e, 0);
      case "DIV": {
        let n = e.querySelector("table");
        return n ? nv(n) : ur(e);
      }
      default:
        return ur(e);
    }
  }
  function bf(e, t) {
    let n = e.tagName === "OL", r = "  ".repeat(t), s = "  ".repeat(t + 1), c = [];
    return [...e.children].forEach((h, d) => {
      let p = h.querySelector(":scope > input[type=checkbox]"), y = p ? `[${p.checked ? "x" : " "}] ` : "", v = `${r}${n ? `${(e.start || 1) + d}.` : "-"} ${y}`;
      if (![...h.children].some((ve) => gf.has(ve.tagName))) {
        let ve = [...h.childNodes].filter((V) => V !== p).map(ur).join("").trim();
        c.push(`${v}${ve}`);
        return;
      }
      let T = [], P = "", I = () => {
        let ve = P.trim();
        if (ve)
          T.push({ kind: "inline", text: ve });
        P = "";
      };
      for (let ve of h.childNodes) {
        if (ve === p)
          continue;
        if (ve.nodeType === Node.ELEMENT_NODE && gf.has(ve.tagName))
          if (I(), ve.tagName === "UL" || ve.tagName === "OL")
            T.push({ kind: "list", text: bf(ve, t + 1) });
          else {
            let V = Sl(ve);
            if (V !== null && V !== "")
              T.push({ kind: "block", tag: ve.tagName, text: V });
          }
        else
          P += ur(ve);
      }
      if (I(), !T.length) {
        c.push(v.trimEnd());
        return;
      }
      let Y = T[0];
      if (Y.kind === "list")
        c.push(v.trimEnd()), c.push(Y.text);
      else {
        let ve = Y.text.split(`
`);
        c.push(`${v}${ve[0]}`);
        for (let V = 1;V < ve.length; V += 1)
          c.push(ve[V] ? `${s}${ve[V]}` : "");
      }
      for (let ve = 1;ve < T.length; ve += 1) {
        let V = T[ve];
        if (V.kind === "list")
          c.push(V.text);
        else
          for (let q of V.text.split(`
`))
            c.push(q ? `${s}${q}` : "");
      }
    }), c.join(`
`);
  }
  function wf(e) {
    if (e.nodeType === Node.TEXT_NODE)
      return e.nodeValue ?? "";
    if (e.nodeType !== Node.ELEMENT_NODE)
      return "";
    if (e.tagName === "DIV" || e.tagName === "P")
      return `${[...e.childNodes].map(wf).join("")}
`;
    if (e.tagName === "BR")
      return `
`;
    return ur(e);
  }
  function vf(e) {
    let t = [...e.childNodes].map(wf).join("").replace(/\r\n?|\n/g, " ").trim(), n = "", r = !1;
    for (let s = 0;s < t.length; s += 1) {
      let c = t[s];
      if (c === "`") {
        r = !r, n += c;
        continue;
      }
      if (c === "|" && !r) {
        n += "\\|";
        continue;
      }
      n += c;
    }
    return n;
  }
  function nv(e) {
    let t = (s) => `| ${s.join(" | ")} |`, n = [...e.querySelectorAll("thead th")], r = [t(n.map(vf))];
    r.push(t(n.map((s) => {
      let c = s.style.textAlign;
      if (c === "center")
        return ":---:";
      if (c === "right")
        return "---:";
      if (c === "left")
        return ":---";
      return "---";
    })));
    for (let s of e.querySelectorAll("tbody tr"))
      r.push(t([...s.querySelectorAll("td")].map(vf)));
    return r.join(`
`);
  }

  var rv = [",", ";", "\t"], xl = 256, fi = 1e5, ov = /* @__PURE__ */ new Set(["DIV", "P", "LI", "BLOCKQUOTE", "PRE", "TR", "H1", "H2", "H3", "H4", "H5", "H6"]);
  function xf(e, t, {
    maxRows: n = 1 / 0,
    maxCols: r = 1 / 0,
    maxCells: s = 1 / 0,
    layout: c = null
  } = {}) {
    let h = [], d = e.length, p = e.startsWith("\uFEFF") ? 1 : 0, y = 0;
    while (p < d && h.length < n) {
      let v = [], M = c ? { start: p, ends: [], end: p } : null;
      while (!0) {
        let T = "";
        if (p < d && e[p] === '"') {
          p += 1;
          while (p < d) {
            let P = e[p];
            if (P === '"')
              if (p + 1 < d && e[p + 1] === '"')
                T += '"', p += 2;
              else {
                p += 1;
                break;
              }
            else
              T += P, p += 1;
          }
          while (p < d && e[p] !== t && e[p] !== `
` && e[p] !== "\r")
            T += e[p], p += 1;
        } else {
          let P = p;
          while (p < d && e[p] !== t && e[p] !== `
` && e[p] !== "\r")
            p += 1;
          T = e.slice(P, p);
        }
        if (v.push(T), M?.ends.push(p), v.length > y)
          y = v.length;
        if (v.length > r || (h.length + 1) * y > s)
          return h.push(v), { rows: h, columns: y, tooLarge: !0 };
        if (p < d && e[p] === t) {
          p += 1;
          continue;
        }
        if (p < d)
          if (e[p] === "\r" && e[p + 1] === `
`)
            p += 2;
          else
            p += 1;
        break;
      }
      if (h.push(v), M)
        M.end = p, c.push(M);
    }
    return { rows: h, columns: y, tooLarge: !1 };
  }
  function sv(e) {
    let t = String(e ?? "");
    if (!t.length)
      return ",";
    let n = ",", r = -1, s = -1, c = 1;
    for (let h of rv) {
      let { rows: d } = xf(t, h, {
        maxRows: 20,
        maxCols: xl + 1,
        maxCells: fi
      });
      if (!d.length)
        continue;
      let p = d.map((I) => I.length), y = /* @__PURE__ */ new Map;
      for (let I of p)
        if (I > 1)
          y.set(I, (y.get(I) ?? 0) + 1);
      if (!y.size)
        continue;
      let v = 0, M = 0;
      for (let [I, Y] of y)
        if (Y > M || Y === M && I > v)
          v = I, M = Y;
      let T = d.length >= 2 && p.every((I) => I === p[0] && I > 1) ? 1 : 0, P = M / p.length;
      if (T > r || T === r && P > s || T === r && P === s && v > c)
        n = h, r = T, s = P, c = v;
    }
    return n;
  }
  function iv(e, t, n = !1) {
    if (n || e.includes(t) || e.includes('"') || e.includes(`
`) || e.includes("\r"))
      return `"${e.replaceAll('"', '""')}"`;
    return e;
  }
  function Sf(e) {
    if (e === ";")
      return $t("docs.csvSepSemicolon");
    if (e === "\t")
      return $t("docs.csvSepTab");
    return $t("docs.csvSepComma");
  }
  function ui(e, t, n, r, s) {
    let c = document.createElement(e);
    if (e === "th")
      c.setAttribute("scope", "col");
    if (c.textContent = t, c.dataset.row = String(n), c.dataset.col = String(r), s)
      c.contentEditable = "true";
    return c;
  }
  function av(e) {
    let t = [], n = "", r = !1, s = () => {
      t.push(n), n = "", r = !1;
    }, c = (h) => {
      let d = h.childNodes;
      for (let p = 0;p < d.length; p += 1) {
        let y = d[p];
        if (y.nodeType === 3) {
          let M = y.nodeValue ?? y.textContent ?? "";
          if (M.length)
            n += M, r = !0;
          continue;
        }
        if (y.nodeType !== 1)
          continue;
        let v = y.tagName;
        if (v === "BR") {
          if (p !== d.length - 1)
            n += `
`, r = !0;
          continue;
        }
        if (ov.has(v)) {
          if (r)
            s();
          let M = t.length;
          if (c(y), r || t.length === M)
            s();
          continue;
        }
        c(y);
      }
    };
    if (c(e), r)
      t.push(n);
    return t.join(`
`);
  }
  function Mf(e, { editable: t = !1, onEdit: n = null, onOpenSource: r = null } = {}) {
    let s = String(e ?? ""), c = sv(s), h = t ? [] : null, d = xf(s, c, { maxCols: xl, maxCells: fi, layout: h }), p = document.createElement("div");
    if (p.className = "docs-csv", d.tooLarge) {
      let Ce = document.createElement("div");
      Ce.className = "docs-csv-bar";
      let Qe = document.createElement("span");
      Qe.className = "docs-csv-summary";
      let He = Math.max(0, d.rows.length - 1);
      if (Qe.textContent = $t("docs.csvSummary", He, d.columns, Sf(c)), Ce.append(Qe), typeof r === "function") {
        let We = document.createElement("span");
        We.className = "docs-csv-actions";
        let Oe = document.createElement("button");
        Oe.type = "button", Oe.className = "docs-csv-action", Oe.textContent = $t("docs.modeSource"), Oe.addEventListener("click", () => r()), We.append(Oe), Ce.append(We);
      }
      p.append(Ce);
      let Be = document.createElement("p");
      return Be.className = "docs-notice info", Be.textContent = $t("docs.csvTooLarge"), p.append(Be), p;
    }
    let { rows: y, columns: v } = d;
    if (t && !y.length)
      y.push(["", ""], ["", ""]), v = 2;
    let M = document.createElement("div");
    M.className = "docs-csv-bar";
    let T = document.createElement("span");
    T.className = "docs-csv-summary";
    let P = () => {
      let Ce = Math.max(0, y.length - 1);
      T.textContent = $t("docs.csvSummary", Ce, v, Sf(c));
    };
    P(), M.append(T);
    let I = null, Y = null;
    if (t) {
      let Ce = document.createElement("span");
      Ce.className = "docs-csv-actions", I = document.createElement("button"), I.type = "button", I.className = "docs-csv-action", I.textContent = $t("docs.csvAddRow"), Y = document.createElement("button"), Y.type = "button", Y.className = "docs-csv-action", Y.textContent = $t("docs.csvAddCol"), Ce.append(I, Y), M.append(Ce);
    }
    if (p.append(M), !y.length) {
      let Ce = document.createElement("p");
      return Ce.className = "docs-notice info", Ce.textContent = $t("docs.csvEmpty"), p.append(Ce), p;
    }
    let ve = document.createElement("div");
    ve.className = "docs-csv-wrap";
    let V = document.createElement("table");
    V.className = "docs-csv-table", V.setAttribute("aria-label", $t("docs.csvTableAria"));
    let q = document.createElement("thead"), F = document.createElement("tr"), H = document.createElement("th");
    H.className = "docs-csv-num", H.setAttribute("scope", "col"), H.textContent = "#", F.append(H);
    for (let Ce = 0;Ce < v; Ce += 1)
      F.append(ui("th", y[0][Ce] ?? "", 0, Ce, t));
    q.append(F);
    let Q = document.createElement("tbody"), le = (Ce) => {
      let Qe = document.createElement("tr"), He = document.createElement("th");
      He.className = "docs-csv-num", He.setAttribute("scope", "row"), He.textContent = String(Ce), Qe.append(He);
      for (let Be = 0;Be < v; Be += 1)
        Qe.append(ui("td", y[Ce][Be] ?? "", Ce, Be, t));
      return Q.append(Qe), Qe;
    };
    for (let Ce = 1;Ce < y.length; Ce += 1)
      le(Ce);
    if (V.append(q, Q), ve.append(V), p.append(ve), t) {
      let Ce = /* @__PURE__ */ new Map, Qe = y.length, He = v, Be = s.startsWith("\uFEFF") ? "\uFEFF" : "", We = h.find((pe) => pe.end > pe.ends.at(-1)), Oe = We ? s.slice(We.ends.at(-1), We.end) : `
`, ne = () => {
        P();
        let pe = v !== He;
        if (!pe && y.length === Qe && !Ce.size) {
          n?.(s);
          return;
        }
        let xe = y.map((ye, me) => {
          let et = h[me], Ve = Ce.get(me), J = et?.ends.at(-1), ge = (et ? s.slice(J, et.end) : Oe) || (me < y.length - 1 ? Oe : "");
          if (et && !Ve && !pe)
            return s.slice(et.start, J) + ge;
          let Me = Ve ? Math.max(...Ve.keys()) : -1, Re = et && !pe ? Math.max(ye.length, Me + 1) : v, Fe = [];
          for (let Ke = 0;Ke < Re; Ke += 1) {
            let nt = et?.ends[Ke], ke = Ke === 0 ? et?.start : et?.ends[Ke - 1] + 1;
            if (nt !== void 0 && !Ve?.has(Ke))
              Fe.push(s.slice(ke, nt));
            else {
              let $e = Ve?.get(Ke) ?? ye[Ke] ?? "", be = nt !== void 0 && s[ke] === '"' || Re === 1 && !ge && !$e;
              Fe.push(iv($e, c, be));
            }
          }
          return Fe.join(c) + ge;
        });
        n?.(Be + xe.join(""));
      }, Ne = (pe = 0) => {
        if ((y.length + 1) * v > fi)
          return;
        let xe = y.length;
        y.push(Array(v).fill(""));
        let ye = le(xe);
        ne(), (ye.children[pe + 1] ?? ye.children[1])?.focus?.();
      }, he = () => {
        if (v + 1 > xl || y.length * (v + 1) > fi)
          return;
        let pe = v;
        v += 1;
        let xe = ui("th", "", 0, pe, !0);
        F.append(xe);
        let ye = 1;
        for (let me of Q.children)
          me.append(ui("td", "", ye, pe, !0)), ye += 1;
        ne(), xe.focus?.();
      };
      I?.addEventListener("click", () => Ne(0)), Y?.addEventListener("click", he), V.addEventListener("input", (pe) => {
        let xe = pe.target?.closest?.("td, th");
        if (!xe || xe.classList.contains("docs-csv-num"))
          return;
        let ye = Number(xe.dataset.row), me = Number(xe.dataset.col);
        if (!Number.isInteger(ye) || !Number.isInteger(me) || !y[ye] || me < 0 || me >= v || xe.contentEditable !== "true")
          return;
        let et = y[ye][me] ?? "", Ve = av(xe), J = Ce.get(ye);
        if (Ve === (J?.get(me) ?? et))
          return;
        if (Ve === et) {
          if (J.delete(me), !J.size)
            Ce.delete(ye);
        } else if (J)
          J.set(me, Ve);
        else
          Ce.set(ye, /* @__PURE__ */ new Map([[me, Ve]]));
        ne();
      }), V.addEventListener("keydown", (pe) => {
        if (pe.key !== "Enter" || pe.shiftKey || pe.isComposing || pe.keyCode === 229)
          return;
        let xe = pe.target?.closest?.("td, th");
        if (!xe || xe.contentEditable !== "true" || xe.classList.contains("docs-csv-num"))
          return;
        pe.preventDefault();
        let ye = Number(xe.dataset.row), me = Number(xe.dataset.col);
        if (!Number.isInteger(ye) || !Number.isInteger(me))
          return;
        let et = ye + 1;
        if (et < y.length) {
          let Ve = Q.children[et - 1];
          (Ve?.children[me + 1] ?? Ve?.children[1])?.focus?.();
        } else
          Ne(me);
      });
    }
    return p;
  }

  en();
  function Cf({ $: e, all: t, showList: n }) {
    let r = [
      { title: "Программа.md", text: `# Кино во дворе
Суббота · двор библиотеки

## Программа вечера
- 19:00 — сбор и подготовка площадки
- 20:30 — начало показа
- 22:00 — обсуждение фильма

## Что взять
Плед и тёплую одежду. Мы приготовим чай.` },
      { title: "Команда.csv", text: `Имя,Задача,Время
Маша,Свет,19:00
Антон,Экран и проектор,19:00
Саша,Встреча гостей,20:00
Даша,Афиша,15:00` }
    ], s = r[0], c = e("#docs-body"), h = e("#docs-recent-list"), d = t('[name="docs-mode-group"]'), p = e("#docs-save"), y = e("#docs-save-as"), v = 0, M = "view";
    function T(V) {
      s.text = V, s.edited = !0, P();
    }
    function P() {
      e("#docs-title").textContent = s ? s.title + (s.edited ? " •" : "") : "Документы", p.disabled = !s || !s.edited, y.disabled = !s;
      for (let V of d)
        V.disabled = !s, V.checked = V.id === "docs-mode-" + M;
    }
    function I() {
      if (P(), c.replaceChildren(), !s) {
        c.append(mt("p", "docs-notice", "Файл не открыт. Выберите недавний или создайте новый."));
        return;
      }
      if (M === "source") {
        let V = mt("textarea", "docs-source-input"), q = mt("div", "docs-source");
        V.id = "docs-source", V.setAttribute("aria-label", "Текст документа"), V.spellcheck = !1, V.value = s.text, V.oninput = () => T(V.value), q.append(V), c.append(q), V.focus({ preventScroll: !0 });
      } else if (s.title.endsWith(".csv"))
        c.append(Mf(s.text, {
          editable: M === "wysiwyg",
          onEdit: T,
          onOpenSource() {
            M = "source", I();
          }
        }));
      else {
        let V = mt("article", "docs-md");
        if (V.append(yf(s.text)), M === "wysiwyg")
          V.setAttribute("aria-label", "Правка документа"), Ju(V, kf, T);
        V.onclick = (q) => {
          let F = q.target.closest(".md-link");
          if (F && (M === "view" || q.ctrlKey))
            Gr(F.dataset.url || F.textContent);
        }, c.append(V);
      }
    }
    function Y() {
      let V = e("#docs-open-list");
      V.replaceChildren(), h.replaceChildren();
      for (let q of r) {
        let F = mt("div", "docs-tab"), H = on(q.closed ? "docs-recent-item" : "docs-tab-open", "", () => ve(q));
        if (H.append(mt("span", "docs-tab-name", q.title), mt("span", "docs-tab-folder", "Киноклуб")), F.classList.toggle("active", q === s), F.append(H), !q.closed) {
          let Q = on("docs-tab-close", "", () => {
            if (q.closed = !0, s === q)
              s = r.find((le) => !le.closed), M = "view", I();
            Y();
          }, "close");
          Sn(Q, "Закрыть " + q.title), F.append(Q);
        }
        (q.closed ? h : V).append(F);
      }
      if (e("#docs-recent").hidden = !h.childElementCount, !V.childElementCount)
        V.append(mt("p", "docs-empty-hint", "Открытых файлов нет."));
    }
    function ve(V, q = "view") {
      s = V, s.closed = !1, M = q, n(!1), Y(), I();
    }
    for (let V of d)
      V.onchange = () => {
        M = V.id.slice(10), I();
      };
    p.onclick = () => {
      s.edited = !1, P(), In("Изменения сохранены в примере до перезагрузки. «Сохранить как…» скачает копию.");
    }, y.onclick = () => ss(s.title, s.text), e("#docs-open").onclick = () => {
      let V = { title: "Документ " + ++v + ".md", text: "" };
      r.push(V), ve(V, "source");
    }, ve(s);
  }

  dn();

  var Ml = { locale: null, compare: null }, lv = (e) => {
    let t = e || "ru-RU";
    if (Ml.locale !== t)
      Ml = { locale: t, compare: new Intl.Collator(t).compare };
    return Ml.compare;
  }, Cl = (e) => e.slice(e.lastIndexOf("/") + 1), Ef = (e, t, n, r) => {
    let s = /* @__PURE__ */ new Map;
    for (let p of Array.isArray(e) ? e : []) {
      let y = p.path.lastIndexOf("/"), v = y < 0 ? "" : p.path.slice(0, y);
      if (!s.has(v))
        s.set(v, []);
      s.get(v).push(p);
    }
    let c = lv(t), h = [], d = (p, y) => {
      if (y >= 16)
        return;
      let v = s.get(p);
      if (!v)
        return;
      v.sort((M, T) => c(Cl(M.path), Cl(T.path)));
      for (let M of v) {
        let T = y + 1 < 16 && s.has(M.path), P = T && r.has(M.path);
        if (h.push({
          path: n && n.tag === M.path ? `/notes/tags/${n.raw}` : `/notes/tags/${M.path}`,
          key: M.path,
          title: Cl(M.path),
          heading: `#${M.path}`,
          depth: y,
          count: M.count,
          expanded: T ? P : null,
          icon: "notes-hash"
        }), P)
          d(M.path, y + 1);
      }
    };
    return d("", 0), h;
  };

  dn();

  en();
  dn();
  var Gn = 100, uv = 3, fv = 100, Nf = 8640000000000000, Ze = (e, t, n) => {
    let r = document.createElement(e);
    if (t)
      r.className = t;
    if (n !== void 0 && n !== null)
      r.textContent = n;
    return r;
  }, di = (e, t, n, r, s, c) => {
    let h = n.map(r), d = new Set(h);
    for (let [y, v] of t) {
      if (d.has(y))
        continue;
      v.node.remove(), t.delete(y);
    }
    let p = e.firstElementChild;
    n.forEach((y, v) => {
      let M = t.get(h[v]);
      if (!M)
        M = s(h[v], y), t.set(h[v], M);
      if (c(M, y), M.node !== p)
        e.insertBefore(M.node, p);
      else
        p = p.nextElementSibling;
    });
  }, hi = (e, t) => {
    let n = 0, r = (d) => {
      try {
        return typeof e.matches === "function" && e.matches(d);
      } catch {
        return !1;
      }
    }, s = () => e.isConnected && (r(":hover") || e === document.activeElement), c = () => {
      clearTimeout(n), n = 0;
    }, h = () => {
      c(), n = setTimeout(() => {
        if (n = 0, e.isConnected)
          t(s);
      }, fv);
    };
    e.addEventListener("pointerenter", h), e.addEventListener("pointerleave", c), e.addEventListener("pointerdown", c), e.addEventListener("focus", () => {
      if (r(":focus-visible"))
        h();
    }), e.addEventListener("blur", c), e.addEventListener("keydown", c);
  }, ds = { locale: null }, Af = (e, t) => {
    if (typeof e !== "number" || !Number.isFinite(e) || Math.abs(e) > Nf)
      return "";
    let n = new Date(e);
    if (Number.isNaN(n.getTime()))
      return "";
    let r = t || "ru-RU";
    if (ds.locale !== r)
      ds = {
        locale: r,
        time: new Intl.DateTimeFormat(r, { hour: "2-digit", minute: "2-digit" }),
        day: new Intl.DateTimeFormat(r, { day: "numeric", month: "short" }),
        full: new Intl.DateTimeFormat(r, { dateStyle: "short" })
      };
    let s = /* @__PURE__ */ new Date;
    if (n.toDateString() === s.toDateString())
      return ds.time.format(n);
    return (n.getFullYear() === s.getFullYear() ? ds.day : ds.full).format(n);
  }, El = { locale: null, fmt: null }, dv = (e, t) => {
    if (!Number.isFinite(e))
      return "";
    let n = Math.abs(e) < 100000000000 ? e * 1000 : e;
    if (Math.abs(n) > Nf)
      return "";
    let r = new Date(n);
    if (Number.isNaN(r.getTime()))
      return "";
    let s = t || "ru-RU";
    if (El.locale !== s)
      El = { locale: s, fmt: new Intl.DateTimeFormat(s, { day: "numeric", month: "short" }) };
    return El.fmt.format(r);
  }, hv = (e) => {
    if (!Number.isFinite(e) || e < 0)
      return "";
    let t = Math.floor(e / 1000), n = Math.floor(t / 3600), r = Math.floor(t % 3600 / 60), s = t % 60, c = (h) => String(h).padStart(2, "0");
    return n > 0 ? `${n}:${c(r)}:${c(s)}` : `${r}:${c(s)}`;
  }, pi = (e, t, n) => {
    if (!Array.isArray(t) || !t.length) {
      e.textContent = "", e.hidden = !0;
      return;
    }
    let r = document.createDocumentFragment();
    for (let s of t) {
      if (!s || typeof s !== "object")
        continue;
      let c = Ze("button", "notes-source-chip");
      c.type = "button";
      let h = "dm", d = "", p = "";
      if (s.kind === "vk_message")
        h = "dm", d = [s.chatTitle, s.authorName].filter(Boolean).join(" · ") || n("notes_source_message"), p = dv(s.messageTime, n.locale);
      else if (s.kind === "transcript_session")
        h = "transcripts", d = s.title || n("notes_source_transcript");
      else if (s.kind === "transcript_segment")
        h = "transcripts", d = s.title || n("notes_source_transcript"), p = hv(s.startMs);
      else
        continue;
      if (c.appendChild(Tt(h)), c.appendChild(Ze("span", "notes-source-label", d)), p)
        c.appendChild(Ze("span", "notes-source-meta", p));
      let y = p ? `${d} · ${p}` : d;
      c.setAttribute("data-tooltip", y), c.setAttribute("aria-label", y), c.addEventListener("click", () => {
        c.dispatchEvent(new CustomEvent("demo-source", { bubbles: !0, detail: s }));
      }), r.appendChild(c);
    }
    e.replaceChildren(r), e.hidden = !e.childElementCount;
  }, mi = (e, t = "note") => `${e.kind || t}:${e.id}`, Nl = (e) => {
    let t = /* @__PURE__ */ new Set;
    return e.filter((n) => {
      let r = mi(n);
      if (t.has(r))
        return !1;
      return t.add(r), !0;
    });
  }, pv = /* @__PURE__ */ new Set(["storage", "unavailable", "timeout"]), mv = (e, t) => t && pv.has(t.code) ? e("notes_reason_db_unavailable") : "", gi = (e, t) => {
    let n = { view: null, q: "", items: [], next: null, truncated: !1, loaded: !1, loading: !1, stale: !1, failed: null }, r = 0, s = 0, c = -1, h = !1, d = !1, p = Gn, y = !0, v = [], M = () => {
      if (y && (h || n.stale))
        return;
      for (let q of v.splice(0))
        q();
    }, T = (q) => {
      let { view: F, q: H } = n;
      return e("list", () => Ur(H ? { view: F.view, tag: F.tag, q: H } : { view: F.view, tag: F.tag, offset: q, limit: Gn }));
    }, P = async () => {
      if (!y || !n.view)
        return;
      if (h) {
        d = !0;
        return;
      }
      h = !0;
      try {
        do {
          if (d = !1, !y)
            break;
          let q = r, F = Math.max(Gn, p, n.stale ? 0 : n.items.length), H = [], Q = 0, le = null, Ce = null, Qe = !1, He = null, Be = !1;
          for (let We = 0;We < uv; We++) {
            H = [], Q = 0, le = null, Ce = null, Qe = !1, He = null, Be = !1;
            do {
              let Oe = await T(Q);
              if (!y)
                return;
              if (Oe.error)
                He = Oe.error;
              if (He || q !== r)
                break;
              if (le === null)
                le = Oe.rev, Ce = { items: Oe.items, next: n.q ? null : Oe.next, truncated: !!Oe.truncated, rev: Oe.rev };
              else if (Oe.rev !== le) {
                Be = !0;
                break;
              }
              H.push(...Oe.items), Q = n.q ? null : Oe.next, Qe = !!Oe.truncated;
            } while (Q !== null && H.length < F);
            if (!y)
              return;
            if (He || q !== r || !Be)
              break;
          }
          if (!y)
            return;
          if (q !== r) {
            d = !0;
            continue;
          }
          if (He) {
            if (n.stale)
              Object.assign(n, { items: [], next: null, truncated: !1, loaded: !1, stale: !1 });
            p = Gn, n.failed = He, t();
            continue;
          }
          if (Be) {
            if (p = Gn, n.stale && Ce && Ce.rev >= c)
              c = Ce.rev, Object.assign(n, {
                items: Nl(Ce.items),
                next: Ce.next,
                truncated: Ce.truncated,
                loaded: !0,
                stale: !1,
                failed: null
              }), t();
            continue;
          }
          if (le < c) {
            p = Gn;
            continue;
          }
          c = le, Object.assign(n, { items: Nl(H), next: Q, truncated: Qe, loaded: !0, stale: !1, failed: null }), p = Gn, t();
        } while (d && y);
      } finally {
        h = !1, M();
      }
    };
    return { set: (q, F, H = Gn) => {
      if (!y)
        return;
      r++, s++, c = -1, p = H, Object.assign(n, { view: q, q: F, loading: !1, stale: !0 }), P();
    }, reload: P, more: async () => {
      if (!y || h || n.loading || n.next === null)
        return;
      let q = ++s;
      n.loading = !0, t();
      let F = r, H = c, Q = !1;
      try {
        let le = await T(n.next);
        if (!y || F !== r || h)
          return;
        if (le.error) {
          if (c === H)
            n.failed = le.error;
          return;
        }
        if (le.rev < H || le.rev < c)
          return;
        if (le.rev > H)
          p = Math.max(Gn, n.items.length + Gn), Q = !0;
        else
          c = le.rev, Object.assign(n, { items: Nl([...n.items, ...le.items]), next: le.next, failed: null });
      } finally {
        if (q === s) {
          if (n.loading = !1, y && !Q)
            t();
        }
      }
      if (Q && y && q === s) {
        if (await P(), y && q === s)
          t();
      }
    }, idle: () => new Promise((q) => {
      v.push(q), M();
    }), dispose: () => {
      y = !1, r++, s++, n.loading = !1, M();
    }, state: n };
  }, Mo = (e, t, n, r, s, c) => di(e, t, n, (h) => mi(h, c), r, s), Or = (e, t) => {
    let n = document.createElement("div");
    n.className = "notes-failed", n.hidden = !0, n.setAttribute("role", "alert");
    let r = document.createElement("span");
    r.className = "notes-failed-icon", r.appendChild(Tt("warn"));
    let s = document.createElement("p");
    s.className = "notes-failed-text";
    let c = document.createElement("button");
    return c.type = "button", c.className = "notes-btn notes-failed-retry", c.textContent = e("notes_retry"), c.addEventListener("click", async () => {
      c.disabled = !0;
      try {
        await t();
      } finally {
        c.disabled = !1;
      }
    }), n.append(r, s, c), {
      node: n,
      show(h, d) {
        if (n.hidden = !h, !h)
          return;
        n.classList.toggle("inline", !!d);
        let p = [e("notes_load_failed"), mv(e, h)].filter(Boolean).join(" ");
        if (s.textContent !== p)
          s.textContent = p;
      }
    };
  };

  var Co = null, fr = (e) => {
    if (Co && (!e || Co.after === e))
      Co.done(!1);
  }, yi = (e, t, n) => (fr(), new Promise((r) => {
    let s = Ze("div", "notes-confirm");
    s.setAttribute("role", "alertdialog");
    let c = Ze("button", "notes-btn danger", n("common:delete"));
    c.type = "button";
    let h = Ze("button", "notes-btn", n("common:cancel"));
    h.type = "button";
    let d = Ze("div", "notes-confirm-actions");
    d.append(c, h), s.append(Ze("span", "notes-confirm-text", t), d);
    let p = (v) => {
      if (v.key === "Escape")
        v.stopPropagation(), y.done(!1);
    }, y = {
      after: e,
      node: s,
      done(v) {
        if (Co !== y)
          return;
        Co = null, s.removeEventListener("keydown", p), s.remove(), r(v);
      }
    };
    c.addEventListener("click", () => y.done(!0)), h.addEventListener("click", () => y.done(!1)), s.addEventListener("keydown", p), e.after(s), Co = y, h.focus();
  }));

  Cr();

  dn();
  var gv = 250, ki = (e, t) => {
    let n = Ze("button", "notes-icon-btn notes-search-btn");
    n.type = "button", n.appendChild(Tt("search"));
    let r = `${e("common:search")} (Ctrl+F)`;
    n.setAttribute("data-tooltip", r), n.setAttribute("aria-label", r), n.setAttribute("aria-expanded", "false");
    let s = Ze("label", "notes-search"), c = Ze("span", "notes-search-icon");
    c.appendChild(Tt("search"));
    let h = Ze("input", "notes-search-input");
    h.type = "text", h.placeholder = e("common:search");
    let d = Ze("button", "notes-search-close");
    d.type = "button", d.appendChild(Tt("close"));
    let p = e("common:close");
    d.setAttribute("data-tooltip", p), d.setAttribute("aria-label", p), s.append(c, h, d), s.hidden = !0;
    let y = 0, v = "", M = (Y) => {
      if (Y === v)
        return;
      v = Y, t(Y);
    }, T = (Y) => {
      s.hidden = !Y, n.classList.toggle("active", Y), n.setAttribute("aria-expanded", `${Y}`);
    }, P = () => {
      T(!0), h.focus(), h.select();
    }, I = () => {
      clearTimeout(y), y = 0, h.value = "", T(!1), M("");
    };
    return n.addEventListener("click", () => s.hidden ? P() : I()), d.addEventListener("click", I), h.addEventListener("input", () => {
      clearTimeout(y), y = setTimeout(() => {
        y = 0, M(h.value.trim());
      }, gv);
    }), h.addEventListener("keydown", (Y) => {
      if (Y.key !== "Escape")
        return;
      Y.stopPropagation(), I();
    }), h.addEventListener("blur", (Y) => {
      if (h.value.trim() || Y.relatedTarget === n || s.contains(Y.relatedTarget))
        return;
      I();
    }), {
      button: n,
      bar: s,
      open: P,
      reset() {
        clearTimeout(y), y = 0, h.value = "", v = "", T(!1);
      },
      set(Y) {
        clearTimeout(y), y = 0, h.value = Y, v = Y, T(!!Y);
      },
      dispose: () => clearTimeout(y)
    };
  };

  en();
  var vv = 200, Tf = 3;
  function yv(e) {
    let t = e.excerpt || "";
    if (!e.tags?.length)
      return t;
    let n = new Set(e.tags.slice(0, Tf).map((r) => "#" + r.toLowerCase()));
    return t.split(/\s+/).filter((r) => !n.has(r.toLowerCase())).join(" ");
  }
  var kv = { all: "docs", untagged: "file", tags: "notes-tags", tag: "notes-hash", trash: "delete" }, dr = (e, t) => {
    if (e.textContent !== t)
      cr(e, t);
  }, bv = (e, t) => {
    let n = 0;
    while (n < e.length && e[n] < t)
      n++;
    return n;
  }, wv = (e) => {
    let t = `${e ?? ""}`.split(/\r\n?|\n/).find((n) => n.trim().length > 0) || "";
    return Array.from(t.trim()).slice(0, vv).join("");
  }, Sv = (e) => {
    let t = document.createElement("img");
    return t.className = "notes-row-thumb", t.alt = "", t.decoding = "async", t.draggable = !1, t.addEventListener("error", e, { once: !0 }), t;
  }, Df = (e, t, n) => {
    let { lang: r } = t, s = (ke) => {
      switch (ke.view) {
        case "tag":
          return `#${ke.tag}`;
        case "untagged":
          return r("notes_untagged");
        case "tags":
          return r("notes_tags");
        case "trash":
          return r("notes_trash");
        default:
          return r("notes_all");
      }
    }, c = (ke) => {
      switch (ke.view) {
        case "tag":
          return r("notes_empty_tag");
        case "untagged":
          return r("notes_empty_untagged");
        case "tags":
          return r("notes_empty_tags");
        case "trash":
          return r("notes_empty_trash");
        default:
          return r("notes_empty_all");
      }
    }, h = (ke, $e) => {
      let be = Ze("button", "notes-icon-btn");
      return be.type = "button", be.appendChild(Tt(ke)), be.setAttribute("data-tooltip", $e), be.setAttribute("aria-label", $e), be;
    }, d = Ze("div", "notes-head"), p = Ze("div", "notes-heading"), y = Ze("h2", "notes-title"), v = Ze("span", "notes-count");
    p.append(y, v);
    let M = h("compose", `${r("notes_new")} (Ctrl+N)`);
    M.classList.add("notes-new");
    let T = h("delete", r("notes_clear_trash"));
    T.classList.add("danger", "notes-clear");
    let P = ki(r, (ke) => {
      Fe.set(Fe.state.view, ke), Y.scrollTop = 0;
    });
    d.append(p, M, T, P.button);
    let I = Ze("div", "notes-items-wrap"), Y = Ze("div", "notes-items"), ve = Ze("div", "notes-rows"), V = Ze("p", "notes-note", r("notes_truncated")), q = Ze("button", "notes-btn ghost notes-more", r("show_more"));
    q.type = "button";
    let F = Ze("div", "notes-blank"), H = Ze("span", "notes-blank-icon"), Q = Ze("p", "notes-blank-text");
    F.append(H, Q);
    let le = Or(r, () => Fe.reload());
    Y.append(le.node, ve, V, q, F), I.appendChild(Y), e.append(d, P.bar, I);
    let Ce = typeof t.attachScrollbar === "function" ? t.attachScrollbar(Y) : () => {}, Qe = yo(Y), He = null, Be = !1, We = null, Oe = null, ne = /* @__PURE__ */ new Map, Ne = /* @__PURE__ */ new Set, he = !0, pe = !1, xe = (ke) => {
      let $e = {
        node: Ze("div", "notes-row"),
        mark: Ze("span", "notes-row-mark"),
        markKind: null,
        title: Ze("span", "notes-row-title"),
        excerpt: Ze("div", "notes-row-excerpt"),
        date: Ze("span", "notes-row-date"),
        tags: Ze("span", "notes-row-tags"),
        meta: Ze("div", "notes-row-meta"),
        tasks: null,
        image: null,
        thumb: null,
        thumbToken: 0,
        view: null,
        item: null
      };
      $e.node.tabIndex = 0, $e.node.setAttribute("role", "button"), $e.node.dataset.key = ke, $e.mark.hidden = !0, $e.meta.append($e.mark, $e.date, $e.tags), $e.node.append($e.title, $e.excerpt, $e.meta);
      let be = () => {
        if (!he || !$e.item || Fe.state.stale || $e.view !== Fe.state.view)
          return;
        n.open($e.item);
      };
      return $e.node.addEventListener("click", be), hi($e.node, (X) => {
        if (!he || !$e.item || Fe.state.stale || $e.view !== Fe.state.view)
          return;
        n.ahead($e.item, X);
      }), $e.node.addEventListener("keydown", (X) => {
        if (X.key !== "Enter" && X.key !== " ")
          return;
        X.preventDefault(), be();
      }), $e;
    }, ye = (ke, $e) => {
      let be = Ze("span", ke);
      be.appendChild(Tt($e));
      let X = Ze("span");
      return be.appendChild(X), { node: be, text: X };
    }, me = (ke, $e) => {
      let be = $e.done ?? 0, X = ($e.todo ?? 0) + be;
      if (!X) {
        if (ke.tasks)
          ke.tasks.count.remove(), ke.tasks.over.remove(), ke.tasks.bar.remove(), ke.tasks = null;
        return;
      }
      if (!ke.tasks) {
        let Z = ye("notes-row-count", "notes-square-check"), K = ye("notes-row-over", "notes-due-overdue"), se = Ze("div", "notes-row-bar"), ze = Ze("i");
        se.appendChild(ze), ke.meta.insertBefore(Z.node, ke.tags), ke.node.appendChild(se), ke.tasks = { count: Z.node, text: Z.text, over: K.node, overText: K.text, bar: se, fill: ze };
      }
      let oe = ke.tasks, ie = be === X;
      dr(oe.text, `${be}/${X}`), oe.count.classList.toggle("alldone", ie), oe.bar.classList.toggle("alldone", ie), oe.fill.style.width = `${Math.round(100 * be / X)}%`;
      let re = Fe.state.view.view === "trash" || !Array.isArray($e.due) ? 0 : bv($e.due, n.today() || Rn());
      if (re) {
        if (dr(oe.overText, String(re)), !oe.over.isConnected)
          ke.meta.insertBefore(oe.over, ke.tags);
      } else
        oe.over.remove();
    }, et = () => {
      if (pe)
        return;
      pe = !0, queueMicrotask(() => {
        if (pe = !1, he)
          Qe.now();
      });
    }, Ve = (ke, $e) => {
      if (ke.image === $e)
        return;
      ke.image = $e;
      let be = ++ke.thumbToken;
      if (ke.thumb)
        Qe.remove(ke.thumb), ke.thumb.remove(), ke.thumb = null;
      if (ke.node.classList.toggle("has-thumb", !!$e), !$e)
        return;
      let X = ke.node.dataset.key, oe = () => {
        if (ke.thumb !== ie)
          return;
        Qe.remove(ie), ie.remove(), ke.thumb = null, ke.node.classList.remove("has-thumb");
      }, ie = ke.thumb = Sv(oe);
      ke.node.appendChild(ie);
      let re = (se, ze) => {
        if (!he || ne.get(X) !== ke || ke.thumb !== ie || ke.thumbToken !== be || ze && ke.node.parentNode !== ve)
          return;
        if (se) {
          Qe.add(ie, ie, se), et();
          return;
        }
        oe();
      }, Z = il($e, n);
      if (!Z || typeof Z === "string") {
        re(Z, !1);
        return;
      }
      let K = Z.then((se) => re(se, !0));
      Ne.add(K), K.finally(() => Ne.delete(K));
    }, J = async () => {
      while (Ne.size)
        await Promise.all(Ne);
      if (he)
        Qe.now();
    }, ge = (ke, $e) => {
      if (ke.item = $e, !Fe.state.stale)
        ke.view = Fe.state.view;
      let be = $e.kind === "chaos", X = be ? "notes-chaos" : $e.pinned ? "pin" : null;
      if (ke.markKind !== X)
        ke.markKind = X, ke.mark.replaceChildren(...X ? [Tt(X)] : []), ke.mark.hidden = !X;
      dr(ke.title, be ? wv($e.text) : $e.title || r("notes_untitled")), dr(ke.excerpt, be ? [$e.nick, $e.channel].filter(Boolean).join(" · ") : yv($e)), dr(ke.date, Af(Fe.state.view.view === "trash" ? $e.trashedAt : $e.updatedAt, r.locale)), dr(ke.tags, be || !Array.isArray($e.tags) ? "" : $e.tags.slice(0, Tf).map((oe) => `#${oe}`).join(" ")), me(ke, be ? {} : $e), Ve(ke, be ? null : $e.image || null), ke.node.classList.toggle("active", mi($e) === He);
    }, Me = () => {
      let ke = Fe.state, $e = ke.q ? ke.loaded && !ke.stale ? ke.items.length : null : Oe;
      dr(v, Number.isInteger($e) ? `${$e}${ke.q && ke.truncated ? "+" : ""}` : "");
    }, Re = () => {
      let ke = Fe.state;
      if (Me(), Mo(ve, ne, ke.items, xe, ge), Qe.prune(), V.hidden = !ke.truncated, q.hidden = ke.next === null, q.disabled = ke.loading, le.show(ke.failed, ke.items.length > 0), F.hidden = !ke.loaded || ke.items.length > 0 || !!ke.failed, ke.view) {
        dr(Q, ke.q ? r("common:no_results_found") : c(ke.view));
        let $e = ke.q ? "search" : kv[ke.view.view] || "docs";
        if (We !== $e)
          We = $e, H.replaceChildren(Tt($e));
      }
      T.disabled = Be || ke.loaded && ke.items.length === 0 && !ke.q;
    }, Fe = gi(n.read, Re);
    Re(), q.addEventListener("click", () => Fe.more()), M.addEventListener("click", () => n.newNote()), T.addEventListener("click", async () => {
      if (!he || Be)
        return;
      if (!await yi(d, r("notes_confirm_empty"), r))
        return;
      if (!he || Be)
        return;
      Be = !0, Re();
      try {
        let ke = await n.act("empty-trash", { held: as() });
        if (!he)
          return;
        if (ke)
          n.emptied();
      } finally {
        if (Be = !1, he)
          Re();
      }
    });
    let Ke = (ke) => {
      He = ke;
      for (let [$e, be] of ne)
        be.node.classList.toggle("active", $e === ke);
    }, nt = (ke, $e, be) => {
      let X = ke.view === "trash";
      if (dr(y, s(ke)), Oe = null, M.hidden = X, T.hidden = !X, P.reset(), $e)
        P.set($e);
      He = X || n.current() === null ? null : `note:${n.current()}`, Fe.set(ke, $e, be), Y.scrollTop = 0;
    };
    return {
      async show(ke) {
        let $e = Fe.state.view;
        if ($e && $e.view === ke.view && $e.tag === ke.tag)
          Fe.reload();
        else
          nt(ke, "");
        if (await Fe.idle(), !he)
          return;
        await J();
      },
      async restore(ke, $e) {
        if (nt(ke, $e.q, $e.count), await Fe.idle(), !he)
          return;
        Y.scrollTop = $e.scroll, await J();
      },
      snapshot: () => ({ q: Fe.state.q, count: Fe.state.items.length, scroll: Y.scrollTop }),
      refresh: () => Fe.reload(),
      setActive: Ke,
      setCount: (ke) => {
        Oe = Number.isInteger(ke) ? ke : null, Me();
      },
      focusSearch: () => P.open(),
      relabel: () => {
        for (let ke of ne.values())
          if (ke.item)
            ge(ke, ke.item);
      },
      dispose() {
        he = !1, Fe.dispose(), Qe.destroy(), P.dispose(), Ce();
      }
    };
  };

  en();
  en();
  dn();
  Cr();

  en();
  dn();
  Cr();
  en();
  var Mv = [
    ["level", "data-level"],
    ["ordered", "data-ordered"],
    ["marker", "data-marker"],
    ["number", "data-number"],
    ["task", "data-task"],
    ["due", "data-due"]
  ], Ol = (e, t, n, r, s) => {
    let c = zu(t, r, n);
    e.classList.add("pm-due");
    for (let d of Bu)
      e.classList.toggle(d, d === c);
    e.replaceChildren(Tt(c === "overdue" ? "notes-due-overdue" : "calendar"));
    let h = document.createElement("span");
    h.textContent = Pu(t, r, s), e.appendChild(h);
  }, Rf = (e, t, n) => Ol(e, t.getAttribute("data-due"), t.getAttribute("data-task") === "done", n.today(), n.lang), Cv = [
    ["open", "view-file", "notes_image_open"],
    ["copy", "copy", "common:copy"],
    ["remove", "delete", "common:delete"]
  ], _f = (e, t, n, r) => {
    let s = document.createElement("div");
    s.className = "pm-image-bar";
    let c = new AbortController, h = { signal: c.signal };
    for (let [d, p, y] of Cv) {
      let v = document.createElement("button");
      v.type = "button", v.className = d === "remove" ? "pm-image-act danger" : "pm-image-act", v.appendChild(Tt(p));
      let M = document.createElement("span");
      M.textContent = r(y), v.appendChild(M), v.addEventListener("mousedown", (T) => T.preventDefault(), h), v.addEventListener("click", (T) => {
        T.preventDefault(), t[d](n);
      }, h), s.appendChild(v);
    }
    if (e.appendChild(s), s.offsetWidth + 16 > e.clientWidth)
      s.classList.add("start");
    return { el: s, off: c };
  }, Tl = (e, t, n, r = null) => ({
    table(s) {
      let c = document.createElement("div");
      c.className = "notes-table";
      let h = document.createElement("table"), d = document.createElement("tbody");
      return h.appendChild(d), c.appendChild(h), {
        dom: c,
        contentDOM: d,
        update: (p) => p.type === s.type
      };
    },
    table_row(s) {
      let c = document.createElement("tr");
      return {
        dom: c,
        contentDOM: c,
        update: (h) => h.type === s.type
      };
    },
    image(s, c, h) {
      let d = s.attrs.href;
      if (r)
        al(d);
      let p = document.createElement("div");
      p.className = "pm-image";
      let y = null, v = null, M = null, T = null, P = () => {
        if (!T)
          return;
        T.off.abort(), T.el.remove(), T = null;
      }, I = () => {
        if (P(), v)
          v.abort();
        if (v = null, y)
          n.remove(y);
        y = null, p.textContent = "";
      }, Y = () => {
        I();
        let F = document.createElement("div");
        F.className = "pm-image-missing", F.appendChild(Tt("notes-image-off"));
        let H = document.createElement("span");
        H.textContent = t.lang("notes_image_missing"), F.appendChild(H), p.appendChild(F);
      }, ve = (F) => {
        I();
        let H = y = document.createElement("div");
        H.className = "pm-image-box", v = new AbortController;
        let { signal: Q } = v, le = document.createElement("img");
        le.alt = "", le.decoding = "async", le.draggable = !1, le.addEventListener("error", () => {
          if (y === H)
            Y();
        }, { signal: Q });
        let Ce = F.w !== null && F.h !== null, Qe = (He, Be) => {
          H.style.setProperty("--w", String(He)), H.style.setProperty("--h", String(Be));
        };
        if (Ce)
          Qe(F.w, F.h);
        else
          H.classList.add("natural"), le.addEventListener("load", () => {
            Qe(le.naturalWidth, le.naturalHeight), H.classList.remove("natural");
          }, { once: !0, signal: Q });
        if (H.appendChild(le), p.appendChild(H), n.add(H, le, vo(Ce && F.view && F.animated === !1 ? ol(d) : d)), r && p.classList.contains("selected"))
          T = _f(H, r, h, t.lang);
      }, V = (F) => F === null ? Y() : ve(F), q = Er(d) ? is(d) : null;
      if (q !== void 0)
        V(q);
      else
        p.appendChild(y = document.createElement("div")), y.className = "pm-image-box natural", M = sl(d, V);
      return {
        dom: p,
        update: (F) => F.type === s.type && F.attrs.href === d,
        selectNode() {
          if (!c.editable)
            return;
          if (p.classList.add("selected"), r && !T && y && y.querySelector("img"))
            T = _f(y, r, h, t.lang);
        },
        deselectNode() {
          p.classList.remove("selected"), P();
        },
        stopEvent: (F) => !!T && T.el.contains(F.target),
        destroy() {
          if (M)
            M();
          I();
        }
      };
    },
    item(s, c, h) {
      let d = document.createElement("div");
      d.className = "pm-item";
      let p = document.createElement("div");
      p.className = "pm-item-text", d.appendChild(p);
      let y = null, v = null, M = null, T = null, P = (q) => {
        if (q.preventDefault(), !c.editable)
          return;
        e();
        let F = h();
        if (F === void 0)
          return;
        let H = c.state.doc.nodeAt(F);
        c.dispatch(c.state.tr.setNodeMarkup(F, null, { ...H.attrs, task: H.attrs.task === "done" ? "open" : "done" }));
      }, I = (q) => q.preventDefault(), Y = (q) => {
        if (q.preventDefault(), c.editable && t.open)
          t.open(h, q.currentTarget);
      }, ve = (q) => {
        let F = document.createElement("span");
        if (F.className = q, F.contentEditable = "false", t.open)
          F.tabIndex = 0, F.setAttribute("role", "button"), F.setAttribute("aria-haspopup", "dialog"), F.addEventListener("mousedown", I), F.addEventListener("click", Y), F.addEventListener("keydown", (H) => {
            if (H.key === "Enter" || H.key === " ")
              H.stopPropagation(), Y(H);
          });
        return F;
      }, V = (q) => {
        for (let [H, Q] of Mv) {
          let le = q.attrs[H];
          if (le === null)
            d.removeAttribute(Q);
          else
            d.setAttribute(Q, String(le));
        }
        if (q.attrs.task && !y)
          y = document.createElement("span"), y.className = "pm-box", y.contentEditable = "false", y.appendChild(Tt("notes-check")), y.addEventListener("mousedown", P), d.insertBefore(y, p);
        else if (!q.attrs.task && y)
          y.remove(), y = null;
        let F = q.attrs.task ? q.attrs.due : null;
        if (F) {
          if (!v)
            d.appendChild(v = ve("pm-due"));
          let H = `${F} ${q.attrs.task} ${t.today()}`;
          if (H !== T)
            Rf(v, d, t);
          T = H;
        } else if (v)
          v.remove(), v = null, T = null;
        if (q.attrs.task === "open" && !F && t.open) {
          if (!M) {
            M = ve("pm-due-add"), M.appendChild(Tt("notes-calendar-plus"));
            let H = document.createElement("span");
            H.textContent = t.lang("notes_due"), M.appendChild(H), d.appendChild(M);
          }
        } else if (M)
          M.remove(), M = null;
      };
      return V(s), {
        dom: d,
        contentDOM: p,
        update(q) {
          if (q.type !== s.type)
            return !1;
          return V(q), !0;
        },
        ignoreMutation: (q) => q.type !== "selection" && !p.contains(q.target),
        stopEvent: (q) => [y, v, M].some((F) => !!F && F.contains(q.target))
      };
    }
  }), Dl = (e, t) => {
    for (let n of e.querySelectorAll(".pm-item > .pm-due"))
      Rf(n, n.parentElement, t);
  }, bi = (e, { interactive: t = !1 } = {}) => ({
    link(n) {
      let r = document.createElement("a");
      if (r.setAttribute("data-href", n.attrs.href), n.attrs.auto)
        r.setAttribute("data-auto", "");
      if (r.setAttribute("data-tooltip", e(n)), t)
        r.tabIndex = 0, r.setAttribute("role", "link");
      return { dom: r };
    }
  });

  var Ev = { all: "notes_todo", today: "notes_due_today", overdue: "notes_overdue" }, Nv = {
    all: ["notes-todo", "notes_empty_todo"],
    today: ["notes-due-today", "notes_empty_today"],
    overdue: ["notes-due-overdue", "notes_empty_overdue"]
  }, hr = (e, t) => {
    if (e.textContent !== t)
      cr(e, t);
  }, Eo = (e) => `task:${e.id}:${e.b}`, If = (e, t, n) => {
    let { lang: r } = t, s = Ze("div", "notes-head"), c = Ze("div", "notes-heading"), h = Ze("h2", "notes-title"), d = Ze("span", "notes-count");
    c.append(h, d);
    let p = Ze("button", "notes-icon-btn notes-new");
    p.type = "button", p.appendChild(Tt("compose"));
    let y = `${r("notes_new")} (Ctrl+N)`;
    p.setAttribute("data-tooltip", y), p.setAttribute("aria-label", y), p.addEventListener("click", () => n.newNote()), s.append(c, p);
    let v = Ze("div", "notes-items-wrap"), M = Ze("div", "notes-items"), T = Ze("div", "notes-tasks"), P = Ze("div", "notes-blank"), I = Ze("span", "notes-blank-icon"), Y = Ze("p", "notes-blank-text");
    P.append(I, Y);
    let ve = Or(r, () => gt());
    M.append(ve.node, T, P), v.appendChild(M), e.append(s, v);
    let V = typeof t.attachScrollbar === "function" ? t.attachScrollbar(M) : () => {}, q = null, F = null, H = { items: [], today: null }, Q = !1, le = !0, Ce = null, Qe = 0, He = -1, Be = !1, We = !1, Oe = !0, ne = [], Ne = null, he = null, pe = null, xe = /* @__PURE__ */ new Set, ye = /* @__PURE__ */ new Map, me = /* @__PURE__ */ new Map, et = /* @__PURE__ */ new Map, Ve = 0, J = /* @__PURE__ */ new Map, ge = (_e) => {
      if (!pe || !_e || _e.id !== pe.id)
        return !1;
      let Ae = n.followed(pe.id);
      return _e.b === (Ae === void 0 ? pe.b : Ae);
    }, Me = () => {
      for (let _e of J.values())
        for (let Ae of _e.rowMaps)
          for (let Xe of Ae.values())
            Xe.node.classList.toggle("active", ge(Xe.item));
    }, Re = (_e) => {
      if (!Oe || le || !_e.item)
        return;
      pe = { id: _e.item.id, b: _e.item.b }, Me(), Promise.resolve(n.open(_e.item)).then(() => {
        if (Oe)
          Me();
      }).catch((Ae) => console.error("notes: a task not opened", Ae));
    }, Fe = async (_e) => {
      let Ae = et.get(_e);
      if (!Ae)
        return;
      try {
        while (Ae.length && Oe) {
          let Xe = Ae[0];
          if (Xe.deleted) {
            if (Xe.hold.pending = !1, Ae.shift(), Xe.flat && me.get(Xe.holdKey) === Xe.hold)
              me.delete(Xe.holdKey);
            gt();
            continue;
          }
          if (Xe.desired === Xe.startDone) {
            if (Xe.hold.pending = !1, Xe.flat && !Xe.wasHeld && me.get(Xe.holdKey) === Xe.hold)
              me.delete(Xe.holdKey);
            Ae.shift();
            continue;
          }
          let Nt = !0;
          try {
            let kt = Xe.desired;
            do {
              Xe.pending = !1;
              let bt = Xe.item;
              kt = Xe.desired;
              let Bt = [];
              if (typeof n.carryTask === "function") {
                for (let qt = 1;qt < Ae.length; qt++) {
                  let Wt = Ae[qt];
                  if (!Wt.deleted)
                    Wt.preCarried = n.carryTask({ ...Wt.item, b: Wt.b });
                }
                for (let [qt, Wt] of me)
                  if (!Wt.pending && Wt.item?.id === bt.id)
                    Bt.push([qt, Wt, n.carryTask(Wt.item)]);
              }
              Xe.beforePending = !0;
              let Ct = await n.beforeTask({ ...bt, b: Xe.b });
              if (Xe.beforePending = !1, !Oe)
                return;
              if (Ct) {
                let qt = [], Wt = [], Qt = (Dt, Rt) => {
                  if (Rt === Dt.b)
                    return;
                  Dt.b = Rt, Dt.item = { ...Dt.item, b: Rt }, Dt.hold.item = Dt.item;
                  let Ut = Eo({ id: Dt.item.id, b: Rt });
                  if (Dt.flat && me.get(Dt.holdKey) === Dt.hold && Ut !== Dt.holdKey)
                    me.delete(Dt.holdKey), qt.push({ e: Dt, nextKey: Ut });
                  else
                    Dt.holdKey = Ut;
                };
                if (Number.isInteger(Ct.b))
                  Qt(Xe, Ct.b);
                for (let Dt = 1;Dt < Ae.length; Dt++) {
                  let Rt = Ae[Dt];
                  if (Rt.preCarried !== void 0) {
                    if (Number.isInteger(Rt.preCarried))
                      Qt(Rt, Rt.preCarried);
                    else if (Rt.preCarried === null)
                      Rt.deleted = !0;
                    Rt.preCarried = void 0;
                  }
                }
                for (let [Dt, Rt, Ut] of Bt) {
                  if (me.get(Dt) !== Rt || Rt.pending)
                    continue;
                  if (Ut === null)
                    me.delete(Dt);
                  else if (Number.isInteger(Ut)) {
                    let pn = Eo({ id: Rt.item.id, b: Ut });
                    if (pn !== Dt)
                      me.delete(Dt), Wt.push({ holdRef: Rt, nextB: Ut, nextKey: pn });
                  }
                }
                for (let { e: Dt, nextKey: Rt } of qt)
                  Dt.holdKey = Rt, me.set(Rt, Dt.hold);
                for (let { holdRef: Dt, nextB: Rt, nextKey: Ut } of Wt) {
                  if (me.has(Ut))
                    continue;
                  Dt.item = { ...Dt.item, b: Rt }, me.set(Ut, Dt);
                }
              } else
                for (let qt = 1;qt < Ae.length; qt++)
                  Ae[qt].preCarried = void 0;
              if (!(!!Ct && Number.isInteger(Ct.b) && !!await n.act("task", { id: bt.id, b: Ct.b, key: bt.key, done: kt, expectedDue: bt.due ?? null }))) {
                Nt = !1;
                break;
              }
            } while (Xe.pending && Xe.desired !== kt && Oe);
          } catch (kt) {
            Xe.beforePending = !1;
            for (let bt = 1;bt < Ae.length; bt++)
              Ae[bt].preCarried = void 0;
            console.error("notes: a task not ticked", kt), Nt = !1;
          } finally {
            Xe.hold.pending = !1, Ae.shift();
          }
          if (!Oe)
            return;
          if (!Nt) {
            if (Xe.flat && me.get(Xe.holdKey) === Xe.hold)
              me.delete(Xe.holdKey);
            gt();
          }
        }
      } finally {
        for (let Xe of Ae)
          Xe.hold.pending = !1;
        et.delete(_e);
      }
    }, Ke = (_e) => {
      let Ae = _e.item;
      if (!Oe || le || !Ae)
        return;
      let Xe = !Ae.done, Nt = { ...Ae, done: Xe }, kt = F !== null, bt = et.get(Ae.id), Bt = Ae.due ?? null, Ct = bt && bt.find((Rt) => Rt.item.key === Ae.key && (Rt.item.due ?? null) === Bt && (Rt.renderSeq === Ve ? Rt.rowKey === _e.key : Rt.b === Ae.b));
      if (Ct) {
        let Rt = { ...Ae, b: Ct.b, done: Xe };
        if (Ct.item = Rt, Ct.desired = Xe, Ct.pending = !0, Ct.rowKey = _e.key, Ct.renderSeq = Ve, kt) {
          let Ut = Ct.holdKey;
          if (Ct.flat = !0, me.get(Ut) === Ct.hold)
            Ct.hold.sec = _e.sec, Ct.hold.at = _e.at, Ct.hold.item = Rt, Ct.hold.pending = !0;
          else
            Ct.wasHeld = me.has(Ut), Ct.hold = { sec: _e.sec, at: _e.at, item: Rt, pending: !0 }, me.set(Ut, Ct.hold);
        } else
          Ct.flat = !1, Ct.wasHeld = !1, Ct.hold.item = Rt;
        ke(_e, Rt, _e.opts);
        return;
      }
      let Jt = Eo(Ae), qt = kt && me.has(Jt), Wt = { sec: _e.sec, at: _e.at, item: Nt, pending: !0 };
      if (kt)
        me.set(Jt, Wt);
      ke(_e, Nt, _e.opts);
      let Qt = bt && bt.length && bt[0].beforePending && typeof n.carryTask === "function" ? n.carryTask(Ae) : void 0, Dt = {
        rowKey: _e.key,
        holdKey: Jt,
        renderSeq: Ve,
        item: Nt,
        b: Ae.b,
        preCarried: Qt,
        startDone: !!Ae.done,
        desired: Xe,
        pending: !1,
        beforePending: !1,
        deleted: !1,
        hold: Wt,
        flat: kt,
        wasHeld: qt
      };
      if (!bt)
        bt = [], et.set(Ae.id, bt);
      if (bt.push(Dt), bt.length === 1)
        Fe(Ae.id);
    }, nt = (_e) => {
      let Ae = {
        key: _e,
        node: Ze("div", "notes-task"),
        box: Ze("button", "notes-task-box"),
        body: Ze("span", "notes-task-body"),
        text: Ze("span", "notes-task-text"),
        note: null,
        chip: null,
        item: null,
        opts: null,
        sec: null,
        at: 0
      };
      return Ae.node.tabIndex = 0, Ae.node.setAttribute("role", "button"), Ae.node.dataset.key = _e, Ae.box.type = "button", Ae.box.tabIndex = -1, Ae.box.setAttribute("role", "checkbox"), Ae.box.appendChild(Tt("notes-check")), Ae.body.appendChild(Ae.text), Ae.node.append(Ae.box, Ae.body), Ae.node.addEventListener("mousedown", (Xe) => Xe.preventDefault()), Ae.node.addEventListener("click", (Xe) => {
        if (!Ae.box.contains(Xe.target))
          Re(Ae);
      }), Ae.box.addEventListener("click", () => Ke(Ae)), hi(Ae.node, (Xe) => {
        if (!Oe || le || !Ae.item)
          return;
        n.ahead(Ae.item, Xe);
      }), Ae.node.addEventListener("keydown", (Xe) => {
        if (Xe.target !== Ae.node || Xe.key !== "Enter" && Xe.key !== " ")
          return;
        if (Xe.preventDefault(), Xe.repeat)
          return;
        if (Xe.key === "Enter")
          Re(Ae);
        else
          Ke(Ae);
      }), Ae;
    }, ke = (_e, Ae, Xe) => {
      _e.item = Ae, _e.opts = Xe;
      let Nt = !!Ae.done;
      if (_e.node.classList.toggle("done", Nt), _e.node.classList.toggle("active", ge(Ae)), _e.box.setAttribute("aria-checked", String(Nt)), hr(_e.text, Ae.text || ""), Xe.note) {
        if (!_e.note)
          _e.body.appendChild(_e.note = Ze("span", "notes-task-note"));
        hr(_e.note, Ae.title || r("notes_untitled"));
      } else if (_e.note)
        _e.note.remove(), _e.note = null;
      if (Xe.chip && Ae.due) {
        if (!_e.chip)
          _e.node.appendChild(_e.chip = Ze("span", "pm-due"));
        Ol(_e.chip, Ae.due, Nt, H.today, r);
      } else if (_e.chip)
        _e.chip.remove(), _e.chip = null;
    }, $e = (_e, Ae, Xe, Nt, kt) => {
      di(_e, Ae, Xe, Eo, nt, (bt, Bt) => {
        ke(bt, Bt, kt), bt.sec = Nt;
      }), Xe.forEach((bt, Bt) => {
        Ae.get(Eo(bt)).at = Bt;
      });
    }, be = (_e) => {
      let Ae = Ze("button", "notes-task-more");
      Ae.type = "button", Ae.appendChild(Tt("next"));
      let Xe = Ze("span");
      return Ae.appendChild(Xe), Ae.addEventListener("click", () => {
        if (xe.has(_e))
          xe.delete(_e);
        else
          xe.add(_e);
        st();
      }), { btn: Ae, label: Xe };
    }, X = (_e, Ae, Xe, Nt) => {
      _e.btn.hidden = Ae === 0, _e.btn.setAttribute("aria-expanded", String(Nt)), hr(_e.label, Vn(r(Xe), { n: Ae }));
    }, oe = (_e) => {
      let Ae = {
        node: Ze("div", "notes-task-group"),
        kind: "group",
        title: Ze("span", "notes-task-group-title"),
        count: Ze("span", "notes-task-group-count"),
        open: Ze("div", "notes-task-rows"),
        done: Ze("div", "notes-task-rows"),
        openRows: /* @__PURE__ */ new Map,
        doneRows: /* @__PURE__ */ new Map,
        more: be(_e)
      };
      Ae.rowMaps = [Ae.openRows, Ae.doneRows];
      let Xe = Ze("div", "notes-task-group-head");
      return Xe.append(Ae.title, Ae.count), Ae.node.append(Xe, Ae.open, Ae.more.btn, Ae.done), Ae;
    }, ie = (_e, Ae) => {
      hr(_e.title, Ae.title || r("notes_untitled")), hr(_e.count, `${Ae.done}/${Ae.todo + Ae.done}`);
      let Xe = Ae.tasks.map((bt) => ({ ...bt, id: Ae.id, title: Ae.title })), Nt = xe.has(`note:${Ae.id}`), kt = Xe.filter((bt) => bt.done);
      $e(_e.open, _e.openRows, Xe.filter((bt) => !bt.done), null, { chip: !0, note: !1 }), X(_e.more, kt.length, "notes_tasks_done", Nt), _e.done.hidden = !Nt || kt.length === 0, $e(_e.done, _e.doneRows, Nt ? kt : [], null, { chip: !0, note: !1 });
    }, K = { group: oe, sec: (_e) => {
      let Ae = { node: Ze("div", "notes-task-sec-block"), kind: "sec", head: Ze("div", "notes-task-sec"), label: Ze("span"), box: Ze("div", "notes-task-rows"), rows: /* @__PURE__ */ new Map };
      return Ae.rowMaps = [Ae.rows], Ae.head.appendChild(Tt(_e === "sec:overdue" ? "notes-due-overdue" : "notes-due-today")), Ae.head.appendChild(Ae.label), Ae.head.classList.toggle("overdue", _e === "sec:overdue"), Ae.node.append(Ae.head, Ae.box), Ae;
    }, more: () => {
      let _e = { node: Ze("div", "notes-task-done-block"), kind: "more", more: be("today"), box: Ze("div", "notes-task-rows"), rows: /* @__PURE__ */ new Map };
      return _e.rowMaps = [_e.rows], _e.node.append(_e.more.btn, _e.box), _e;
    } }, se = () => {
      let _e = H.items.filter((Xe) => Xe.todo > 0 || ye.has(Xe.id)), Ae = _e.filter((Xe) => ye.has(Xe.id)).sort((Xe, Nt) => ye.get(Xe.id) - ye.get(Nt.id));
      return _e.forEach((Xe, Nt) => {
        if (!ye.has(Xe.id))
          Ae.splice(Math.min(Nt, Ae.length), 0, Xe);
      }), ye = new Map(Ae.map((Xe, Nt) => [Xe.id, Nt])), Ae.map((Xe) => ({ key: `note:${Xe.id}`, kind: "group", n: Xe }));
    }, ze = () => {
      let _e = H.today, Ae = { overdue: [], today: [], done: [] }, Xe = /* @__PURE__ */ new Map;
      for (let kt of H.items) {
        let bt = Eo(kt);
        if (Xe.set(bt, kt), !me.has(bt))
          Ae[kt.done ? "done" : kt.due < _e ? "overdue" : "today"].push(kt);
      }
      for (let [kt, bt] of [...me].sort((Bt, Ct) => Bt[1].at - Ct[1].at)) {
        let Bt = Xe.get(kt), Ct = Ae[bt.sec];
        if (Ct)
          Ct.splice(Math.min(bt.at, Ct.length), 0, bt.pending || !Bt ? bt.item : Bt);
      }
      let Nt = [];
      if (Ae.overdue.length)
        Nt.push({ key: "sec:overdue", kind: "sec", sec: "overdue", list: Ae.overdue });
      if (F === "today") {
        if (Ae.today.length || Ae.done.length)
          Nt.push({ key: "sec:today", kind: "sec", sec: "today", list: Ae.today });
        if (Ae.done.length)
          Nt.push({ key: "more:today", kind: "more", sec: "done", list: Ae.done });
      }
      return Nt;
    }, Pe = (_e, Ae) => {
      if (Ae.kind === "group")
        return ie(_e, Ae.n);
      if (Ae.kind === "more") {
        let Xe = xe.has("today");
        return X(_e.more, Ae.list.length, "notes_tasks_done_today", Xe), _e.box.hidden = !Xe, $e(_e.box, _e.rows, Xe ? Ae.list : [], Ae.sec, { chip: !1, note: !0 });
      }
      _e.head.hidden = F === "overdue", hr(_e.label, Ae.sec === "overdue" ? r("notes_overdue") : `${r("notes_due_today")}, ${Fu(H.today, r)}`), $e(_e.box, _e.rows, Ae.list, Ae.sec, { chip: Ae.sec === "overdue", note: !0 });
    }, De = () => {
      let _e = document.activeElement, Ae = _e && T.contains(_e) ? _e.closest(".notes-task") : null;
      return Ae ? { box: Ae.parentElement, index: Array.prototype.indexOf.call(Ae.parentElement.children, Ae) } : null;
    }, Ge = () => hr(d, Number.isInteger(Ne) ? String(Ne) : ""), st = () => {
      let _e = De(), Ae = !Q ? [] : F === null ? se() : ze();
      di(T, J, Ae, (kt) => kt.key, (kt, bt) => K[bt.kind](kt), Pe), ve.show(Ce, Ae.length > 0), P.hidden = !Q || Ae.length > 0 || !!Ce;
      let [Xe, Nt] = Nv[F || "all"];
      if (he !== Xe)
        he = Xe, I.replaceChildren(Tt(Xe));
      if (hr(Y, r(Nt)), _e && !T.contains(document.activeElement) && _e.box.isConnected) {
        let kt = _e.box.children[_e.index] || _e.box.lastElementChild;
        if (kt)
          kt.focus();
      }
    }, it = () => {
      if (Oe && (Be || le))
        return;
      for (let _e of ne.splice(0))
        _e();
    }, Mt = () => new Promise((_e) => {
      ne.push(_e), it();
    }), gt = async () => {
      if (!Oe)
        return;
      if (Be) {
        We = !0;
        return;
      }
      Be = !0;
      try {
        do {
          if (We = !1, !Oe)
            break;
          let _e = Qe, Ae = q, Xe = await n.read("tasks", () => nl(Ae || "all"));
          if (!Oe)
            return;
          if (_e !== Qe) {
            We = !0;
            continue;
          }
          if (Xe.error) {
            if (le)
              H = { items: [], today: null }, Q = !1, F = Ae, le = !1;
            Ce = Xe.error, st();
            continue;
          }
          if (Xe.rev < He)
            continue;
          He = Xe.rev, H = { items: Array.isArray(Xe.items) ? Xe.items : [], today: Xe.today || Rn() }, F = Ae, Q = !0, le = !1, Ce = null, Ve++, st();
        } while (We && Oe);
      } finally {
        Be = !1, it();
      }
    }, Et = (_e) => {
      q = _e, hr(h, r(Ev[_e || "all"])), Ne = null, Ge(), ye = /* @__PURE__ */ new Map, me.clear(), Ve++, Qe++, He = -1, le = !0, gt();
    };
    return {
      show(_e) {
        return Et(_e), M.scrollTop = 0, Mt();
      },
      async restore(_e, Ae) {
        if (Et(_e), await Mt(), !Oe)
          return;
        M.scrollTop = Ae.scroll;
      },
      snapshot: () => ({ due: q, expanded: [...xe], scroll: M.scrollTop }),
      expand(_e) {
        xe = new Set(Array.isArray(_e) ? _e : []);
      },
      refresh: () => gt(),
      setCount(_e) {
        Ne = Number.isInteger(_e) ? _e : null, Ge();
      },
      setNote(_e) {
        if (!pe || pe.id === _e)
          return;
        pe = null, Me();
      },
      dispose() {
        Oe = !1, Qe++, it(), V();
      }
    };
  };

  dn();

  en();
  en();
  dn();
  var Ov = 250, Tv = 20, No = null, Lf = (e, t) => {
    if (e.textContent !== t)
      e.textContent = t;
  }, wi = () => {
    if (No)
      No.close();
  };
  var Rl = (e, t, n) => {
    wi();
    let { lang: r } = t, s = Ze("div", "notes-picker"), c = Ze("div", "notes-picker-top"), h = Ze("input", "notes-search-input");
    h.type = "text", h.placeholder = r("notes_pick_search");
    let d = Ze("button", "notes-btn", r("common:cancel"));
    d.type = "button", c.append(h, d);
    let p = Ze("div", "notes-picker-list"), y = Ze("p", "notes-note");
    y.hidden = !0;
    let v = Or(r, () => F());
    if (s.append(c, v.node, p, y), n.task) {
      s.classList.add("task");
      let H = Ze("div", "notes-picker-title");
      H.appendChild(Tt("notes-square-check")), H.appendChild(Ze("span", null, r("notes_task_pick")));
      let Q = Ze("button", "notes-pick notes-pick-new");
      Q.type = "button", Q.appendChild(Tt("notes-square-check")), Q.appendChild(Ze("span", "notes-pick-title", Vn(r("notes_task_new"), { title: r("common:notes_tasks_from_chat") }))), Q.addEventListener("click", () => Y(null));
      let le = Ze("div", "notes-picker-preview");
      if (le.append(Ze("span", "notes-task-box"), Ze("span", null, n.task.text)), n.task.sign)
        le.appendChild(Ze("span", "notes-picker-sign", ` — ${n.task.sign}`));
      s.prepend(H), c.after(Q), s.appendChild(le);
    }
    let M = 0, T = 0, P = !1, I = {
      load: () => F(),
      close() {
        if (No !== I)
          return;
        if (No = null, clearTimeout(M), s.remove(), n.closed)
          n.closed();
      }
    }, Y = async (H) => {
      if (P)
        return;
      P = !0, s.classList.add("busy");
      let Q = await n.choose(H);
      if (P = !1, s.classList.remove("busy"), Q)
        I.close();
    }, ve = /* @__PURE__ */ new Map, V = () => {
      let H = { node: Ze("button", "notes-pick"), title: Ze("span", "notes-pick-title"), excerpt: Ze("span", "notes-pick-excerpt"), item: null };
      return H.node.type = "button", H.node.append(H.title, H.excerpt), H.node.addEventListener("click", () => Y(H.item.id)), H;
    }, q = (H, Q) => {
      H.item = Q, Lf(H.title, Q.title || r("notes_untitled")), Lf(H.excerpt, Q.excerpt || "");
    }, F = async () => {
      let H = ++T, Q = h.value.trim(), le = await n.read("list", () => Ur(Q ? { view: "all", q: Q } : { view: "all", limit: Tv }));
      if (H !== T || No !== I)
        return;
      if (v.show(le.error || null, !1), Mo(p, ve, le.error ? [] : le.items, V, q), le.error) {
        y.hidden = !0;
        return;
      }
      y.hidden = le.items.length > 0, y.textContent = Q ? r("common:no_results_found") : r("notes_pick_none");
    };
    h.addEventListener("input", () => {
      clearTimeout(M), M = setTimeout(F, Ov);
    }), d.addEventListener("click", () => I.close()), s.addEventListener("keydown", (H) => {
      if (H.key !== "Escape")
        return;
      H.stopPropagation(), I.close();
    }), e.after(s), No = I, h.focus(), F();
  };

  var Il = { view: "chaos" }, Dv = 8640000000000000, Ao = (e, t) => {
    if (e.textContent !== t)
      cr(e, t);
  }, Ll = { locale: null, fmt: null }, _v = (e, t) => {
    if (!Number.isFinite(e) || Math.abs(e) > Dv)
      return "";
    let n = t || "ru-RU";
    if (Ll.locale !== n)
      Ll = { locale: n, fmt: new Intl.DateTimeFormat(n, { dateStyle: "short", timeStyle: "short" }) };
    return Ll.fmt.format(e);
  }, Rv = (e) => {
    if (e === "vk")
      return Tt("dm");
    if (e === "transcripts")
      return Tt("transcripts");
    return null;
  }, zf = (e, t, n) => {
    let { lang: r } = t, s = Ze("div", "notes-head"), c = Ze("div", "notes-heading"), h = Ze("span", "notes-count");
    c.append(Ze("h2", "notes-title", r("notes_chaos")), h);
    let d = ki(r, (ne) => {
      Oe.set(Il, ne), v.scrollTop = 0;
    });
    s.append(c, d.button);
    let p = Ze("p", "notes-hint", r("notes_chaos_hint")), y = Ze("div", "notes-items-wrap"), v = Ze("div", "notes-feed"), M = Ze("div", "notes-cards"), T = Ze("p", "notes-note", r("notes_truncated")), P = Ze("button", "notes-btn ghost notes-more", r("show_more"));
    P.type = "button";
    let I = Ze("div", "notes-blank"), Y = Ze("span", "notes-blank-icon");
    Y.appendChild(Tt("notes-chaos"));
    let ve = Ze("p", "notes-blank-text");
    I.append(Y, ve);
    let V = Or(r, () => Oe.reload());
    v.append(V.node, M, T, P, I), y.appendChild(v), e.append(s, d.bar, p, y);
    let q = typeof t.attachScrollbar === "function" ? t.attachScrollbar(v) : () => {}, F = (ne, Ne) => {
      let he = Ze("button", "notes-btn ghost");
      return he.type = "button", he.appendChild(Tt(ne)), he.appendChild(Ze("span", null, Ne)), he;
    }, H = /* @__PURE__ */ new Map, Q = !0, le = async (ne, Ne, he) => {
      if (!Q || !ne.item || Oe.state.stale)
        return null;
      for (let pe of ne.buttons)
        pe.disabled = !0;
      try {
        return await n.act(Ne, he);
      } finally {
        if (Q)
          for (let pe of ne.buttons)
            pe.disabled = !1;
      }
    }, Ce = (ne) => {
      let Ne = {
        node: Ze("article", "notes-card"),
        icon: Ze("span", "notes-card-icon"),
        platform: void 0,
        nick: Ze("span", "notes-card-nick"),
        channel: Ze("span", "notes-card-channel"),
        time: Ze("span", "notes-card-time"),
        text: Ze("div", "notes-card-text"),
        sources: Ze("div", "notes-sources"),
        item: null
      };
      Ne.node.dataset.key = ne, Ne.sources.hidden = !0;
      let he = Ze("div", "notes-card-meta");
      he.append(Ne.icon, Ne.nick, Ne.channel, Ne.time);
      let pe = F("compose", r("notes_to_note")), xe = F("docs", r("notes_append")), ye = F("notes-square-check", r("notes_to_task")), me = F("delete", r("common:delete"));
      me.classList.add("danger"), Ne.buttons = [pe, xe, ye, me];
      let et = Ze("div", "notes-card-actions");
      et.append(...Ne.buttons), Ne.node.append(he, Ne.text, Ne.sources, et), pe.addEventListener("click", () => {
        if (!Q || !Ne.item || Oe.state.stale)
          return;
        le(Ne, "to-note", { id: Ne.item.id });
      }), me.addEventListener("click", () => {
        if (!Q || !Ne.item || Oe.state.stale)
          return;
        le(Ne, "trash", { kind: "chaos", id: Ne.item.id });
      });
      let Ve = (J) => (J.classList.add("pressed"), () => J.classList.remove("pressed"));
      return xe.addEventListener("click", () => {
        if (!Q || !Ne.item || Oe.state.stale)
          return;
        Rl(et, t, {
          read: n.read,
          closed: Ve(xe),
          choose: async (J) => {
            if (!Q || !Ne.item || Oe.state.stale)
              return !1;
            if (!await n.beforeAppend(J))
              return !1;
            if (!Q || !Ne.item || Oe.state.stale)
              return !1;
            return !!await le(Ne, "append", { id: Ne.item.id, target: J });
          }
        });
      }), ye.addEventListener("click", () => {
        if (!Q || !Ne.item || Oe.state.stale)
          return;
        Rl(et, t, {
          read: n.read,
          closed: Ve(ye),
          task: Ne.item.task,
          choose: async (J) => {
            if (!Q || !Ne.item || Oe.state.stale)
              return !1;
            if (J !== null && !await n.beforeAppend(J))
              return !1;
            if (!Q || !Ne.item || Oe.state.stale)
              return !1;
            return !!await le(Ne, "to-task", { id: Ne.item.id, target: J });
          }
        });
      }), Ne;
    }, Qe = (ne, Ne) => {
      if (ne.item = Ne, ne.platform !== Ne.platform) {
        ne.platform = Ne.platform;
        let he = Rv(Ne.platform);
        ne.icon.replaceChildren(...he ? [he] : []);
      }
      Ao(ne.nick, Ne.nick || ""), Ao(ne.channel, Ne.channel || ""), Ao(ne.time, _v(Ne.time ?? Ne.addedAt, r.locale)), Ao(ne.text, Ne.text || ""), pi(ne.sources, Ne.sources, r);
    }, He = null, Be = () => {
      let ne = Oe.state, Ne = ne.q ? ne.loaded && !ne.stale ? ne.items.length : null : He;
      Ao(h, Number.isInteger(Ne) ? `${Ne}${ne.q && ne.truncated ? "+" : ""}` : "");
    }, We = () => {
      let ne = Oe.state;
      Be(), Mo(M, H, ne.items, Ce, Qe, "chaos"), T.hidden = !ne.truncated, P.hidden = ne.next === null, P.disabled = ne.loading, V.show(ne.failed, ne.items.length > 0), I.hidden = !ne.loaded || ne.items.length > 0 || !!ne.failed, Ao(ve, ne.q ? r("common:no_results_found") : r("notes_empty_chaos"));
    }, Oe = gi(n.read, We);
    return We(), P.addEventListener("click", () => Oe.more()), {
      show() {
        if (Oe.state.view)
          Oe.reload();
        else
          Oe.set(Il, "");
        return Oe.idle();
      },
      async restore(ne) {
        if (d.set(ne.q), Oe.set(Il, ne.q, ne.count), await Oe.idle(), !Q)
          return;
        v.scrollTop = ne.scroll;
      },
      snapshot: () => ({ q: Oe.state.q, count: Oe.state.items.length, scroll: v.scrollTop }),
      refresh: () => Oe.reload(),
      setCount: (ne) => {
        He = Number.isInteger(ne) ? ne : null, Be();
      },
      focusSearch: () => d.open(),
      dispose() {
        Q = !1, Oe.dispose(), d.dispose(), q();
      }
    };
  };

  en();
  en();
  en();
  dn();

  var xn = Object.create(null);
  xn.orderedmap = function(e, t, n) {
    function r(s) {
      this.content = s;
    }
    r.prototype = {
      constructor: r,
      find: function(s) {
        for (var c = 0;c < this.content.length; c += 2)
          if (this.content[c] === s)
            return c;
        return -1;
      },
      get: function(s) {
        var c = this.find(s);
        return c == -1 ? void 0 : this.content[c + 1];
      },
      update: function(s, c, h) {
        var d = h && h != s ? this.remove(h) : this, p = d.find(s), y = d.content.slice();
        if (p == -1)
          y.push(h || s, c);
        else if (y[p + 1] = c, h)
          y[p] = h;
        return new r(y);
      },
      remove: function(s) {
        var c = this.find(s);
        if (c == -1)
          return this;
        var h = this.content.slice();
        return h.splice(c, 2), new r(h);
      },
      addToStart: function(s, c) {
        return new r([s, c].concat(this.remove(s).content));
      },
      addToEnd: function(s, c) {
        var h = this.remove(s).content.slice();
        return h.push(s, c), new r(h);
      },
      addBefore: function(s, c, h) {
        var d = this.remove(c), p = d.content.slice(), y = d.find(s);
        return p.splice(y == -1 ? p.length : y, 0, c, h), new r(p);
      },
      forEach: function(s) {
        for (var c = 0;c < this.content.length; c += 2)
          s(this.content[c], this.content[c + 1]);
      },
      prepend: function(s) {
        if (s = r.from(s), !s.size)
          return this;
        return new r(s.content.concat(this.subtract(s).content));
      },
      append: function(s) {
        if (s = r.from(s), !s.size)
          return this;
        return new r(this.subtract(s).content.concat(s.content));
      },
      subtract: function(s) {
        var c = this;
        s = r.from(s);
        for (var h = 0;h < s.content.length; h += 2)
          c = c.remove(s.content[h]);
        return c;
      },
      toObject: function() {
        var s = {};
        return this.forEach(function(c, h) {
          s[c] = h;
        }), s;
      },
      get size() {
        return this.content.length >> 1;
      }
    }, r.from = function(s) {
      if (s instanceof r)
        return s;
      var c = [];
      if (s)
        for (var h in s)
          c.push(h, s[h]);
      return new r(c);
    }, e.exports = r;
  };
  xn["prosemirror-model"] = function(e, t, n) {
    function r(R, x) {
      var f = typeof Symbol < "u" && R[Symbol.iterator] || R["@@iterator"];
      if (!f) {
        if (Array.isArray(R) || (f = s(R)) || x && R && typeof R.length === "number") {
          if (f)
            R = f;
          var g = 0, E = function() {};
          return { s: E, n: function() {
            if (g >= R.length)
              return { done: !0 };
            return { done: !1, value: R[g++] };
          }, e: function(qe) {
            throw qe;
          }, f: E };
        }
        throw TypeError(`Invalid attempt to iterate non-iterable instance.
In order to be iterable, non-array objects must have a [Symbol.iterator]() method.`);
      }
      var B = !0, ee = !1, ce;
      return { s: function() {
        f = f.call(R);
      }, n: function() {
        var qe = f.next();
        return B = qe.done, qe;
      }, e: function(qe) {
        ee = !0, ce = qe;
      }, f: function() {
        try {
          if (!B && f.return != null)
            f.return();
        } finally {
          if (ee)
            throw ce;
        }
      } };
    }
    function s(R, x) {
      if (!R)
        return;
      if (typeof R === "string")
        return c(R, x);
      var f = Object.prototype.toString.call(R).slice(8, -1);
      if (f === "Object" && R.constructor)
        f = R.constructor.name;
      if (f === "Map" || f === "Set")
        return Array.from(R);
      if (f === "Arguments" || /^(?:Ui|I)nt(?:8|16|32)(?:Clamped)?Array$/.test(f))
        return c(R, x);
    }
    function c(R, x) {
      if (x == null || x > R.length)
        x = R.length;
      for (var f = 0, g = Array(x);f < x; f++)
        g[f] = R[f];
      return g;
    }
    function h() {
      if (typeof Reflect < "u" && Reflect.get)
        h = Reflect.get.bind();
      else
        h = function(x, f, g) {
          var E = d(x, f);
          if (!E)
            return;
          var B = Object.getOwnPropertyDescriptor(E, f);
          if (B.get)
            return B.get.call(arguments.length < 3 ? x : g);
          return B.value;
        };
      return h.apply(this, arguments);
    }
    function d(R, x) {
      while (!Object.prototype.hasOwnProperty.call(R, x))
        if (R = V(R), R === null)
          break;
      return R;
    }
    function p(R, x) {
      if (typeof x !== "function" && x !== null)
        throw TypeError("Super expression must either be null or a function");
      if (R.prototype = Object.create(x && x.prototype, { constructor: { value: R, writable: !0, configurable: !0 } }), Object.defineProperty(R, "prototype", { writable: !1 }), x)
        ve(R, x);
    }
    function y(R) {
      var x = I();
      return function() {
        var g = V(R), E;
        if (x) {
          var B = V(this).constructor;
          E = Reflect.construct(g, arguments, B);
        } else
          E = g.apply(this, arguments);
        return v(this, E);
      };
    }
    function v(R, x) {
      if (x && (q(x) === "object" || typeof x === "function"))
        return x;
      else if (x !== void 0)
        throw TypeError("Derived constructors may only return object or undefined");
      return M(R);
    }
    function M(R) {
      if (R === void 0)
        throw ReferenceError("this hasn't been initialised - super() hasn't been called");
      return R;
    }
    function T(R) {
      var x = typeof Map === "function" ? /* @__PURE__ */ new Map : void 0;
      return T = function(g) {
        if (g === null || !Y(g))
          return g;
        if (typeof g !== "function")
          throw TypeError("Super expression must either be null or a function");
        if (typeof x < "u") {
          if (x.has(g))
            return x.get(g);
          x.set(g, E);
        }
        function E() {
          return P(g, arguments, V(this).constructor);
        }
        return E.prototype = Object.create(g.prototype, { constructor: { value: E, enumerable: !1, writable: !0, configurable: !0 } }), ve(E, g);
      }, T(R);
    }
    function P(R, x, f) {
      if (I())
        P = Reflect.construct.bind();
      else
        P = function(E, B, ee) {
          var ce = [null];
          ce.push.apply(ce, B);
          var Te = Function.bind.apply(E, ce), qe = new Te;
          if (ee)
            ve(qe, ee.prototype);
          return qe;
        };
      return P.apply(null, arguments);
    }
    function I() {
      if (typeof Reflect > "u" || !Reflect.construct)
        return !1;
      if (Reflect.construct.sham)
        return !1;
      if (typeof Proxy === "function")
        return !0;
      try {
        return Boolean.prototype.valueOf.call(Reflect.construct(Boolean, [], function() {})), !0;
      } catch (R) {
        return !1;
      }
    }
    function Y(R) {
      try {
        return Function.toString.call(R).indexOf("[native code]") !== -1;
      } catch (x) {
        return typeof R === "function";
      }
    }
    function ve(R, x) {
      return ve = Object.setPrototypeOf ? Object.setPrototypeOf.bind() : function(g, E) {
        return g.__proto__ = E, g;
      }, ve(R, x);
    }
    function V(R) {
      return V = Object.setPrototypeOf ? Object.getPrototypeOf.bind() : function(f) {
        return f.__proto__ || Object.getPrototypeOf(f);
      }, V(R);
    }
    function q(R) {
      return q = typeof Symbol == "function" && typeof Symbol.iterator == "symbol" ? function(x) {
        return typeof x;
      } : function(x) {
        return x && typeof Symbol == "function" && x.constructor === Symbol && x !== Symbol.prototype ? "symbol" : typeof x;
      }, q(R);
    }
    function F(R, x) {
      if (!(R instanceof x))
        throw TypeError("Cannot call a class as a function");
    }
    function H(R, x) {
      for (var f = 0;f < x.length; f++) {
        var g = x[f];
        if (g.enumerable = g.enumerable || !1, g.configurable = !0, "value" in g)
          g.writable = !0;
        Object.defineProperty(R, le(g.key), g);
      }
    }
    function Q(R, x, f) {
      if (x)
        H(R.prototype, x);
      if (f)
        H(R, f);
      return Object.defineProperty(R, "prototype", { writable: !1 }), R;
    }
    function le(R) {
      var x = Ce(R, "string");
      return q(x) === "symbol" ? x : String(x);
    }
    function Ce(R, x) {
      if (q(R) !== "object" || R === null)
        return R;
      var f = R[Symbol.toPrimitive];
      if (f !== void 0) {
        var g = f.call(R, x || "default");
        if (q(g) !== "object")
          return g;
        throw TypeError("@@toPrimitive must return a primitive value.");
      }
      return (x === "string" ? String : Number)(R);
    }
    var Qe = n("orderedmap");
    function He(R, x, f) {
      for (var g = 0;; g++) {
        if (g == R.childCount || g == x.childCount)
          return R.childCount == x.childCount ? null : f;
        var E = R.child(g), B = x.child(g);
        if (E == B) {
          f += E.nodeSize;
          continue;
        }
        if (!E.sameMarkup(B))
          return f;
        if (E.isText && E.text != B.text) {
          var ee = E.text, ce = B.text, Te = 0;
          for (;ee[Te] == ce[Te]; Te++)
            f++;
          if (Te && Te < ee.length && Te < ce.length && Oe(ee.charCodeAt(Te - 1)) && We(ee.charCodeAt(Te)))
            f--;
          return f;
        }
        if (E.content.size || B.content.size) {
          var qe = He(E.content, B.content, f + 1);
          if (qe != null)
            return qe;
        }
        f += E.nodeSize;
      }
    }
    function Be(R, x, f, g) {
      for (var E = R.childCount, B = x.childCount;; ) {
        if (E == 0 || B == 0)
          return E == B ? null : {
            a: f,
            b: g
          };
        var ee = R.child(--E), ce = x.child(--B), Te = ee.nodeSize;
        if (ee == ce) {
          f -= Te, g -= Te;
          continue;
        }
        if (!ee.sameMarkup(ce))
          return {
            a: f,
            b: g
          };
        if (ee.isText && ee.text != ce.text) {
          var qe = ee.text, rt = ce.text, ot = qe.length, pt = rt.length;
          while (ot > 0 && pt > 0 && qe[ot - 1] == rt[pt - 1])
            ot--, pt--, f--, g--;
          if (ot && pt && ot < qe.length && Oe(qe.charCodeAt(ot - 1)) && We(qe.charCodeAt(ot)))
            f++, g++;
          return {
            a: f,
            b: g
          };
        }
        if (ee.content.size || ce.content.size) {
          var Ot = Be(ee.content, ce.content, f - 1, g - 1);
          if (Ot)
            return Ot;
        }
        f -= Te, g -= Te;
      }
    }
    function We(R) {
      return R >= 56320 && R < 57344;
    }
    function Oe(R) {
      return R >= 55296 && R < 56320;
    }
    var ne = function() {
      function R(x, f) {
        if (F(this, R), this.content = x, this.size = f || 0, f == null)
          for (var g = 0;g < x.length; g++)
            this.size += x[g].nodeSize;
      }
      return Q(R, [{
        key: "nodesBetween",
        value: function(f, g, E) {
          var B = arguments.length > 3 && arguments[3] !== void 0 ? arguments[3] : 0, ee = arguments.length > 4 ? arguments[4] : void 0;
          for (var ce = 0, Te = 0;Te < g; ce++) {
            var qe = this.content[ce], rt = Te + qe.nodeSize;
            if (rt > f && E(qe, B + Te, ee || null, ce) !== !1 && qe.content.size) {
              var ot = Te + 1;
              qe.nodesBetween(Math.max(0, f - ot), Math.min(qe.content.size, g - ot), E, B + ot);
            }
            Te = rt;
          }
        }
      }, {
        key: "descendants",
        value: function(f) {
          this.nodesBetween(0, this.size, f);
        }
      }, {
        key: "textBetween",
        value: function(f, g, E, B) {
          var ee = "", ce = !0;
          return this.nodesBetween(f, g, function(Te, qe) {
            var rt = Te.isText ? Te.text.slice(Math.max(f, qe) - qe, g - qe) : !Te.isLeaf ? "" : B ? typeof B === "function" ? B(Te) : B : Te.type.spec.leafText ? Te.type.spec.leafText(Te) : "";
            if (Te.isBlock && (Te.isLeaf && rt || Te.isTextblock) && E)
              if (ce)
                ce = !1;
              else
                ee += E;
            ee += rt;
          }, 0), ee;
        }
      }, {
        key: "append",
        value: function(f) {
          if (!f.size)
            return this;
          if (!this.size)
            return f;
          var g = this.lastChild, E = f.firstChild, B = this.content.slice(), ee = 0;
          if (g.isText && g.sameMarkup(E))
            B[B.length - 1] = g.withText(g.text + E.text), ee = 1;
          for (;ee < f.content.length; ee++)
            B.push(f.content[ee]);
          return new R(B, this.size + f.size);
        }
      }, {
        key: "cut",
        value: function(f) {
          var g = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : this.size;
          if (f == 0 && g == this.size)
            return this;
          var E = [], B = 0;
          if (g > f)
            for (var ee = 0, ce = 0;ce < g; ee++) {
              var Te = this.content[ee], qe = ce + Te.nodeSize;
              if (qe > f) {
                if (ce < f || qe > g)
                  if (Te.isText)
                    Te = Te.cut(Math.max(0, f - ce), Math.min(Te.text.length, g - ce));
                  else
                    Te = Te.cut(Math.max(0, f - ce - 1), Math.min(Te.content.size, g - ce - 1));
                E.push(Te), B += Te.nodeSize;
              }
              ce = qe;
            }
          return new R(E, B);
        }
      }, {
        key: "cutByIndex",
        value: function(f, g) {
          if (f == g)
            return R.empty;
          if (f == 0 && g == this.content.length)
            return this;
          return new R(this.content.slice(f, g));
        }
      }, {
        key: "replaceChild",
        value: function(f, g) {
          var E = this.content[f];
          if (E == g)
            return this;
          var B = this.content.slice(), ee = this.size + g.nodeSize - E.nodeSize;
          return B[f] = g, new R(B, ee);
        }
      }, {
        key: "addToStart",
        value: function(f) {
          return new R([f].concat(this.content), this.size + f.nodeSize);
        }
      }, {
        key: "addToEnd",
        value: function(f) {
          return new R(this.content.concat(f), this.size + f.nodeSize);
        }
      }, {
        key: "eq",
        value: function(f) {
          if (this.content.length != f.content.length)
            return !1;
          for (var g = 0;g < this.content.length; g++)
            if (!this.content[g].eq(f.content[g]))
              return !1;
          return !0;
        }
      }, {
        key: "firstChild",
        get: function() {
          return this.content.length ? this.content[0] : null;
        }
      }, {
        key: "lastChild",
        get: function() {
          return this.content.length ? this.content[this.content.length - 1] : null;
        }
      }, {
        key: "childCount",
        get: function() {
          return this.content.length;
        }
      }, {
        key: "child",
        value: function(f) {
          var g = this.content[f];
          if (!g)
            throw RangeError("Index " + f + " out of range for " + this);
          return g;
        }
      }, {
        key: "maybeChild",
        value: function(f) {
          return this.content[f] || null;
        }
      }, {
        key: "forEach",
        value: function(f) {
          for (var g = 0, E = 0;g < this.content.length; g++) {
            var B = this.content[g];
            f(B, E, g), E += B.nodeSize;
          }
        }
      }, {
        key: "findDiffStart",
        value: function(f) {
          var g = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : 0;
          return He(this, f, g);
        }
      }, {
        key: "findDiffEnd",
        value: function(f) {
          var g = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : this.size, E = arguments.length > 2 && arguments[2] !== void 0 ? arguments[2] : f.size;
          return Be(this, f, g, E);
        }
      }, {
        key: "findIndex",
        value: function(f) {
          if (f == 0)
            return he(0, f);
          if (f == this.size)
            return he(this.content.length, f);
          if (f > this.size || f < 0)
            throw RangeError("Position ".concat(f, " outside of fragment (").concat(this, ")"));
          for (var g = 0, E = 0;; g++) {
            var B = this.child(g), ee = E + B.nodeSize;
            if (ee >= f) {
              if (ee == f)
                return he(g + 1, ee);
              return he(g, E);
            }
            E = ee;
          }
        }
      }, {
        key: "toString",
        value: function() {
          return "<" + this.toStringInner() + ">";
        }
      }, {
        key: "toStringInner",
        value: function() {
          return this.content.join(", ");
        }
      }, {
        key: "toJSON",
        value: function() {
          return this.content.length ? this.content.map(function(f) {
            return f.toJSON();
          }) : null;
        }
      }], [{
        key: "fromJSON",
        value: function(f, g) {
          if (!g)
            return R.empty;
          if (!Array.isArray(g))
            throw RangeError("Invalid input for Fragment.fromJSON");
          return R.fromArray(g.map(f.nodeFromJSON));
        }
      }, {
        key: "fromArray",
        value: function(f) {
          if (!f.length)
            return R.empty;
          var g, E = 0;
          for (var B = 0;B < f.length; B++) {
            var ee = f[B];
            if (E += ee.nodeSize, B && ee.isText && f[B - 1].sameMarkup(ee)) {
              if (!g)
                g = f.slice(0, B);
              g[g.length - 1] = ee.withText(g[g.length - 1].text + ee.text);
            } else if (g)
              g.push(ee);
          }
          return new R(g || f, E);
        }
      }, {
        key: "from",
        value: function(f) {
          if (!f)
            return R.empty;
          if (f instanceof R)
            return f;
          if (Array.isArray(f))
            return this.fromArray(f);
          if (f.attrs)
            return new R([f], f.nodeSize);
          throw RangeError("Can not convert " + f + " to a Fragment" + (f.nodesBetween ? " (looks like multiple versions of prosemirror-model were loaded)" : ""));
        }
      }]), R;
    }();
    ne.empty = new ne([], 0);
    var Ne = {
      index: 0,
      offset: 0
    };
    function he(R, x) {
      return Ne.index = R, Ne.offset = x, Ne;
    }
    function pe(R, x) {
      if (R === x)
        return !0;
      if (!(R && q(R) == "object") || !(x && q(x) == "object"))
        return !1;
      var f = Array.isArray(R);
      if (Array.isArray(x) != f)
        return !1;
      if (f) {
        if (R.length != x.length)
          return !1;
        for (var g = 0;g < R.length; g++)
          if (!pe(R[g], x[g]))
            return !1;
      } else {
        for (var E in R)
          if (!(E in x) || !pe(R[E], x[E]))
            return !1;
        for (var B in x)
          if (!(B in R))
            return !1;
      }
      return !0;
    }
    var xe = function() {
      function R(x, f) {
        F(this, R), this.type = x, this.attrs = f;
      }
      return Q(R, [{
        key: "addToSet",
        value: function(f) {
          var g, E = !1;
          for (var B = 0;B < f.length; B++) {
            var ee = f[B];
            if (this.eq(ee))
              return f;
            if (this.type.excludes(ee.type)) {
              if (!g)
                g = f.slice(0, B);
            } else if (ee.type.excludes(this.type))
              return f;
            else {
              if (!E && ee.type.rank > this.type.rank) {
                if (!g)
                  g = f.slice(0, B);
                g.push(this), E = !0;
              }
              if (g)
                g.push(ee);
            }
          }
          if (!g)
            g = f.slice();
          if (!E)
            g.push(this);
          return g;
        }
      }, {
        key: "removeFromSet",
        value: function(f) {
          for (var g = 0;g < f.length; g++)
            if (this.eq(f[g]))
              return f.slice(0, g).concat(f.slice(g + 1));
          return f;
        }
      }, {
        key: "isInSet",
        value: function(f) {
          for (var g = 0;g < f.length; g++)
            if (this.eq(f[g]))
              return !0;
          return !1;
        }
      }, {
        key: "eq",
        value: function(f) {
          return this == f || this.type == f.type && pe(this.attrs, f.attrs);
        }
      }, {
        key: "toJSON",
        value: function() {
          var f = {
            type: this.type.name
          };
          for (var g in this.attrs) {
            f.attrs = this.attrs;
            break;
          }
          return f;
        }
      }], [{
        key: "fromJSON",
        value: function(f, g) {
          if (!g)
            throw RangeError("Invalid input for Mark.fromJSON");
          var E = f.marks[g.type];
          if (!E)
            throw RangeError("There is no mark type ".concat(g.type, " in this schema"));
          var B = E.create(g.attrs);
          return B;
        }
      }, {
        key: "sameSet",
        value: function(f, g) {
          if (f == g)
            return !0;
          if (f.length != g.length)
            return !1;
          for (var E = 0;E < f.length; E++)
            if (!f[E].eq(g[E]))
              return !1;
          return !0;
        }
      }, {
        key: "setFrom",
        value: function(f) {
          if (!f || Array.isArray(f) && f.length == 0)
            return R.none;
          if (f instanceof R)
            return [f];
          var g = f.slice();
          return g.sort(function(E, B) {
            return E.type.rank - B.type.rank;
          }), g;
        }
      }]), R;
    }();
    xe.none = [];
    var ye = function(R) {
      p(f, R);
      var x = y(f);
      function f() {
        return F(this, f), x.apply(this, arguments);
      }
      return Q(f);
    }(T(Error)), me = function() {
      function R(x, f, g) {
        F(this, R), this.content = x, this.openStart = f, this.openEnd = g;
      }
      return Q(R, [{
        key: "size",
        get: function() {
          return this.content.size - this.openStart - this.openEnd;
        }
      }, {
        key: "insertAt",
        value: function(f, g) {
          var E = Ve(this.content, f + this.openStart, g, this.openStart + 1, this.openEnd + 1);
          return E && new R(E, this.openStart, this.openEnd);
        }
      }, {
        key: "removeBetween",
        value: function(f, g) {
          return new R(et(this.content, f + this.openStart, g + this.openStart), this.openStart, this.openEnd);
        }
      }, {
        key: "eq",
        value: function(f) {
          return this.content.eq(f.content) && this.openStart == f.openStart && this.openEnd == f.openEnd;
        }
      }, {
        key: "toString",
        value: function() {
          return this.content + "(" + this.openStart + "," + this.openEnd + ")";
        }
      }, {
        key: "toJSON",
        value: function() {
          if (!this.content.size)
            return null;
          var f = {
            content: this.content.toJSON()
          };
          if (this.openStart > 0)
            f.openStart = this.openStart;
          if (this.openEnd > 0)
            f.openEnd = this.openEnd;
          return f;
        }
      }], [{
        key: "fromJSON",
        value: function(f, g) {
          if (!g)
            return R.empty;
          var E = g.openStart || 0, B = g.openEnd || 0;
          if (typeof E != "number" || typeof B != "number")
            throw RangeError("Invalid input for Slice.fromJSON");
          return new R(ne.fromJSON(f, g.content), E, B);
        }
      }, {
        key: "maxOpen",
        value: function(f) {
          var g = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : !0, E = 0, B = 0;
          for (var ee = f.firstChild;ee && !ee.isLeaf && (g || !ee.type.spec.isolating); ee = ee.firstChild)
            E++;
          for (var ce = f.lastChild;ce && !ce.isLeaf && (g || !ce.type.spec.isolating); ce = ce.lastChild)
            B++;
          return new R(f, E, B);
        }
      }]), R;
    }();
    me.empty = new me(ne.empty, 0, 0);
    function et(R, x, f) {
      var g = R.findIndex(x), { index: E, offset: B } = g, ee = R.maybeChild(E), ce = R.findIndex(f), { index: Te, offset: qe } = ce;
      if (B == x || ee.isText) {
        if (qe != f && !R.child(Te).isText)
          throw RangeError("Removing non-flat range");
        return R.cut(0, x).append(R.cut(f));
      }
      if (E != Te)
        throw RangeError("Removing non-flat range");
      return R.replaceChild(E, ee.copy(et(ee.content, x - B - 1, f - B - 1)));
    }
    function Ve(R, x, f, g, E, B) {
      var ee = R.findIndex(x), { index: ce, offset: Te } = ee, qe = R.maybeChild(ce);
      if (Te == x || qe.isText) {
        if (B && g <= 0 && E <= 0 && !B.canReplace(ce, ce, f))
          return null;
        return R.cut(0, x).append(f).append(R.cut(x));
      }
      var rt = Ve(qe.content, x - Te - 1, f, ce == 0 ? g - 1 : 0, ce == R.childCount - 1 ? E - 1 : 0, qe);
      return rt && R.replaceChild(ce, qe.copy(rt));
    }
    function J(R, x, f) {
      if (f.openStart > R.depth)
        throw new ye("Inserted content deeper than insertion position");
      if (R.depth - f.openStart != x.depth - f.openEnd)
        throw new ye("Inconsistent open depths");
      return ge(R, x, f, 0);
    }
    function ge(R, x, f, g) {
      var E = R.index(g), B = R.node(g);
      if (E == x.index(g) && g < R.depth - f.openStart) {
        var ee = ge(R, x, f, g + 1);
        return B.copy(B.content.replaceChild(E, ee));
      } else if (!f.content.size)
        return nt(B, $e(R, x, g));
      else if (!f.openStart && !f.openEnd && R.depth == g && x.depth == g) {
        var ce = R.parent, Te = ce.content;
        return nt(ce, Te.cut(0, R.parentOffset).append(f.content).append(Te.cut(x.parentOffset)));
      } else {
        var qe = be(f, R), { start: rt, end: ot } = qe;
        return nt(B, ke(R, rt, ot, x, g));
      }
    }
    function Me(R, x) {
      if (!x.type.compatibleContent(R.type))
        throw new ye("Cannot join " + x.type.name + " onto " + R.type.name);
    }
    function Re(R, x, f) {
      var g = R.node(f);
      return Me(g, x.node(f)), g;
    }
    function Fe(R, x) {
      var f = x.length - 1;
      if (f >= 0 && R.isText && R.sameMarkup(x[f]))
        x[f] = R.withText(x[f].text + R.text);
      else
        x.push(R);
    }
    function Ke(R, x, f, g) {
      var E = (x || R).node(f), B = 0, ee = x ? x.index(f) : E.childCount;
      if (R) {
        if (B = R.index(f), R.depth > f)
          B++;
        else if (R.textOffset)
          Fe(R.nodeAfter, g), B++;
      }
      for (var ce = B;ce < ee; ce++)
        Fe(E.child(ce), g);
      if (x && x.depth == f && x.textOffset)
        Fe(x.nodeBefore, g);
    }
    function nt(R, x) {
      if (!R.type.validContent(x))
        throw new ye("Invalid content for node " + R.type.name);
      return R.copy(x);
    }
    function ke(R, x, f, g, E) {
      var B = R.depth > E && Re(R, x, E + 1), ee = g.depth > E && Re(f, g, E + 1), ce = [];
      if (Ke(null, R, E, ce), B && ee && x.index(E) == f.index(E))
        Me(B, ee), Fe(nt(B, ke(R, x, f, g, E + 1)), ce);
      else {
        if (B)
          Fe(nt(B, $e(R, x, E + 1)), ce);
        if (Ke(x, f, E, ce), ee)
          Fe(nt(ee, $e(f, g, E + 1)), ce);
      }
      return Ke(g, null, E, ce), new ne(ce);
    }
    function $e(R, x, f) {
      var g = [];
      if (Ke(null, R, f, g), R.depth > f) {
        var E = Re(R, x, f + 1);
        Fe(nt(E, $e(R, x, f + 1)), g);
      }
      return Ke(x, null, f, g), new ne(g);
    }
    function be(R, x) {
      var f = x.depth - R.openStart, g = x.node(f), E = g.copy(R.content);
      for (var B = f - 1;B >= 0; B--)
        E = x.node(B).copy(ne.from(E));
      return {
        start: E.resolveNoCache(R.openStart + f),
        end: E.resolveNoCache(E.content.size - R.openEnd - f)
      };
    }
    var X = function() {
      function R(x, f, g) {
        F(this, R), this.pos = x, this.path = f, this.parentOffset = g, this.depth = f.length / 3 - 1;
      }
      return Q(R, [{
        key: "resolveDepth",
        value: function(f) {
          if (f == null)
            return this.depth;
          if (f < 0)
            return this.depth + f;
          return f;
        }
      }, {
        key: "parent",
        get: function() {
          return this.node(this.depth);
        }
      }, {
        key: "doc",
        get: function() {
          return this.node(0);
        }
      }, {
        key: "node",
        value: function(f) {
          return this.path[this.resolveDepth(f) * 3];
        }
      }, {
        key: "index",
        value: function(f) {
          return this.path[this.resolveDepth(f) * 3 + 1];
        }
      }, {
        key: "indexAfter",
        value: function(f) {
          return f = this.resolveDepth(f), this.index(f) + (f == this.depth && !this.textOffset ? 0 : 1);
        }
      }, {
        key: "start",
        value: function(f) {
          return f = this.resolveDepth(f), f == 0 ? 0 : this.path[f * 3 - 1] + 1;
        }
      }, {
        key: "end",
        value: function(f) {
          return f = this.resolveDepth(f), this.start(f) + this.node(f).content.size;
        }
      }, {
        key: "before",
        value: function(f) {
          if (f = this.resolveDepth(f), !f)
            throw RangeError("There is no position before the top-level node");
          return f == this.depth + 1 ? this.pos : this.path[f * 3 - 1];
        }
      }, {
        key: "after",
        value: function(f) {
          if (f = this.resolveDepth(f), !f)
            throw RangeError("There is no position after the top-level node");
          return f == this.depth + 1 ? this.pos : this.path[f * 3 - 1] + this.path[f * 3].nodeSize;
        }
      }, {
        key: "textOffset",
        get: function() {
          return this.pos - this.path[this.path.length - 1];
        }
      }, {
        key: "nodeAfter",
        get: function() {
          var f = this.parent, g = this.index(this.depth);
          if (g == f.childCount)
            return null;
          var E = this.pos - this.path[this.path.length - 1], B = f.child(g);
          return E ? f.child(g).cut(E) : B;
        }
      }, {
        key: "nodeBefore",
        get: function() {
          var f = this.index(this.depth), g = this.pos - this.path[this.path.length - 1];
          if (g)
            return this.parent.child(f).cut(0, g);
          return f == 0 ? null : this.parent.child(f - 1);
        }
      }, {
        key: "posAtIndex",
        value: function(f, g) {
          g = this.resolveDepth(g);
          var E = this.path[g * 3], B = g == 0 ? 0 : this.path[g * 3 - 1] + 1;
          for (var ee = 0;ee < f; ee++)
            B += E.child(ee).nodeSize;
          return B;
        }
      }, {
        key: "marks",
        value: function() {
          var f = this.parent, g = this.index();
          if (f.content.size == 0)
            return xe.none;
          if (this.textOffset)
            return f.child(g).marks;
          var E = f.maybeChild(g - 1), B = f.maybeChild(g);
          if (!E) {
            var ee = E;
            E = B, B = ee;
          }
          var ce = E.marks;
          for (var Te = 0;Te < ce.length; Te++)
            if (ce[Te].type.spec.inclusive === !1 && (!B || !ce[Te].isInSet(B.marks)))
              ce = ce[Te--].removeFromSet(ce);
          return ce;
        }
      }, {
        key: "marksAcross",
        value: function(f) {
          var g = this.parent.maybeChild(this.index());
          if (!g || !g.isInline)
            return null;
          var E = g.marks, B = f.parent.maybeChild(f.index());
          for (var ee = 0;ee < E.length; ee++)
            if (E[ee].type.spec.inclusive === !1 && (!B || !E[ee].isInSet(B.marks)))
              E = E[ee--].removeFromSet(E);
          return E;
        }
      }, {
        key: "sharedDepth",
        value: function(f) {
          for (var g = this.depth;g > 0; g--)
            if (this.start(g) <= f && this.end(g) >= f)
              return g;
          return 0;
        }
      }, {
        key: "blockRange",
        value: function() {
          var f = arguments.length > 0 && arguments[0] !== void 0 ? arguments[0] : this, g = arguments.length > 1 ? arguments[1] : void 0;
          if (f.pos < this.pos)
            return f.blockRange(this);
          for (var E = this.depth - (this.parent.inlineContent || this.pos == f.pos ? 1 : 0);E >= 0; E--)
            if (f.pos <= this.end(E) && (!g || g(this.node(E))))
              return new Z(this, f, E);
          return null;
        }
      }, {
        key: "sameParent",
        value: function(f) {
          return this.pos - this.parentOffset == f.pos - f.parentOffset;
        }
      }, {
        key: "max",
        value: function(f) {
          return f.pos > this.pos ? f : this;
        }
      }, {
        key: "min",
        value: function(f) {
          return f.pos < this.pos ? f : this;
        }
      }, {
        key: "toString",
        value: function() {
          var f = "";
          for (var g = 1;g <= this.depth; g++)
            f += (f ? "/" : "") + this.node(g).type.name + "_" + this.index(g - 1);
          return f + ":" + this.parentOffset;
        }
      }], [{
        key: "resolve",
        value: function(f, g) {
          if (!(g >= 0 && g <= f.content.size))
            throw RangeError("Position " + g + " out of range");
          var E = [], B = 0, ee = g;
          for (var ce = f;; ) {
            var Te = ce.content.findIndex(ee), { index: qe, offset: rt } = Te, ot = ee - rt;
            if (E.push(ce, qe, B + rt), !ot)
              break;
            if (ce = ce.child(qe), ce.isText)
              break;
            ee = ot - 1, B += rt + 1;
          }
          return new R(g, E, ee);
        }
      }, {
        key: "resolveCached",
        value: function(f, g) {
          var E = re.get(f);
          if (E)
            for (var B = 0;B < E.elts.length; B++) {
              var ee = E.elts[B];
              if (ee.pos == g)
                return ee;
            }
          else
            re.set(f, E = new oe);
          var ce = E.elts[E.i] = R.resolve(f, g);
          return E.i = (E.i + 1) % ie, ce;
        }
      }]), R;
    }(), oe = Q(function R() {
      F(this, R), this.elts = [], this.i = 0;
    }), ie = 12, re = /* @__PURE__ */ new WeakMap, Z = function() {
      function R(x, f, g) {
        F(this, R), this.$from = x, this.$to = f, this.depth = g;
      }
      return Q(R, [{
        key: "start",
        get: function() {
          return this.$from.before(this.depth + 1);
        }
      }, {
        key: "end",
        get: function() {
          return this.$to.after(this.depth + 1);
        }
      }, {
        key: "parent",
        get: function() {
          return this.$from.node(this.depth);
        }
      }, {
        key: "startIndex",
        get: function() {
          return this.$from.index(this.depth);
        }
      }, {
        key: "endIndex",
        get: function() {
          return this.$to.indexAfter(this.depth);
        }
      }]), R;
    }(), K = Object.create(null), se = function() {
      function R(x, f, g) {
        var E = arguments.length > 3 && arguments[3] !== void 0 ? arguments[3] : xe.none;
        F(this, R), this.type = x, this.attrs = f, this.marks = E, this.content = g || ne.empty;
      }
      return Q(R, [{
        key: "children",
        get: function() {
          return this.content.content;
        }
      }, {
        key: "nodeSize",
        get: function() {
          return this.isLeaf ? 1 : 2 + this.content.size;
        }
      }, {
        key: "childCount",
        get: function() {
          return this.content.childCount;
        }
      }, {
        key: "child",
        value: function(f) {
          return this.content.child(f);
        }
      }, {
        key: "maybeChild",
        value: function(f) {
          return this.content.maybeChild(f);
        }
      }, {
        key: "forEach",
        value: function(f) {
          this.content.forEach(f);
        }
      }, {
        key: "nodesBetween",
        value: function(f, g, E) {
          var B = arguments.length > 3 && arguments[3] !== void 0 ? arguments[3] : 0;
          this.content.nodesBetween(f, g, E, B, this);
        }
      }, {
        key: "descendants",
        value: function(f) {
          this.nodesBetween(0, this.content.size, f);
        }
      }, {
        key: "textContent",
        get: function() {
          return this.isLeaf && this.type.spec.leafText ? this.type.spec.leafText(this) : this.textBetween(0, this.content.size, "");
        }
      }, {
        key: "textBetween",
        value: function(f, g, E, B) {
          return this.content.textBetween(f, g, E, B);
        }
      }, {
        key: "firstChild",
        get: function() {
          return this.content.firstChild;
        }
      }, {
        key: "lastChild",
        get: function() {
          return this.content.lastChild;
        }
      }, {
        key: "eq",
        value: function(f) {
          return this == f || this.sameMarkup(f) && this.content.eq(f.content);
        }
      }, {
        key: "sameMarkup",
        value: function(f) {
          return this.hasMarkup(f.type, f.attrs, f.marks);
        }
      }, {
        key: "hasMarkup",
        value: function(f, g, E) {
          return this.type == f && pe(this.attrs, g || f.defaultAttrs || K) && xe.sameSet(this.marks, E || xe.none);
        }
      }, {
        key: "copy",
        value: function() {
          var f = arguments.length > 0 && arguments[0] !== void 0 ? arguments[0] : null;
          if (f == this.content)
            return this;
          return new R(this.type, this.attrs, f, this.marks);
        }
      }, {
        key: "mark",
        value: function(f) {
          return f == this.marks ? this : new R(this.type, this.attrs, this.content, f);
        }
      }, {
        key: "cut",
        value: function(f) {
          var g = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : this.content.size;
          if (f == 0 && g == this.content.size)
            return this;
          return this.copy(this.content.cut(f, g));
        }
      }, {
        key: "slice",
        value: function(f) {
          var g = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : this.content.size, E = arguments.length > 2 && arguments[2] !== void 0 ? arguments[2] : !1;
          if (f == g)
            return me.empty;
          var B = this.resolve(f), ee = this.resolve(g), ce = E ? 0 : B.sharedDepth(g), Te = B.start(ce), qe = B.node(ce), rt = qe.content.cut(B.pos - Te, ee.pos - Te);
          return new me(rt, B.depth - ce, ee.depth - ce);
        }
      }, {
        key: "replace",
        value: function(f, g, E) {
          return J(this.resolve(f), this.resolve(g), E);
        }
      }, {
        key: "nodeAt",
        value: function(f) {
          for (var g = this;; ) {
            var E = g.content.findIndex(f), { index: B, offset: ee } = E;
            if (g = g.maybeChild(B), !g)
              return null;
            if (ee == f || g.isText)
              return g;
            f -= ee + 1;
          }
        }
      }, {
        key: "childAfter",
        value: function(f) {
          var g = this.content.findIndex(f), { index: E, offset: B } = g;
          return {
            node: this.content.maybeChild(E),
            index: E,
            offset: B
          };
        }
      }, {
        key: "childBefore",
        value: function(f) {
          if (f == 0)
            return {
              node: null,
              index: 0,
              offset: 0
            };
          var g = this.content.findIndex(f), { index: E, offset: B } = g;
          if (B < f)
            return {
              node: this.content.child(E),
              index: E,
              offset: B
            };
          var ee = this.content.child(E - 1);
          return {
            node: ee,
            index: E - 1,
            offset: B - ee.nodeSize
          };
        }
      }, {
        key: "resolve",
        value: function(f) {
          return X.resolveCached(this, f);
        }
      }, {
        key: "resolveNoCache",
        value: function(f) {
          return X.resolve(this, f);
        }
      }, {
        key: "rangeHasMark",
        value: function(f, g, E) {
          var B = !1;
          if (g > f)
            this.nodesBetween(f, g, function(ee) {
              if (E.isInSet(ee.marks))
                B = !0;
              return !B;
            });
          return B;
        }
      }, {
        key: "isBlock",
        get: function() {
          return this.type.isBlock;
        }
      }, {
        key: "isTextblock",
        get: function() {
          return this.type.isTextblock;
        }
      }, {
        key: "inlineContent",
        get: function() {
          return this.type.inlineContent;
        }
      }, {
        key: "isInline",
        get: function() {
          return this.type.isInline;
        }
      }, {
        key: "isText",
        get: function() {
          return this.type.isText;
        }
      }, {
        key: "isLeaf",
        get: function() {
          return this.type.isLeaf;
        }
      }, {
        key: "isAtom",
        get: function() {
          return this.type.isAtom;
        }
      }, {
        key: "toString",
        value: function() {
          if (this.type.spec.toDebugString)
            return this.type.spec.toDebugString(this);
          var f = this.type.name;
          if (this.content.size)
            f += "(" + this.content.toStringInner() + ")";
          return Pe(this.marks, f);
        }
      }, {
        key: "contentMatchAt",
        value: function(f) {
          var g = this.type.contentMatch.matchFragment(this.content, 0, f);
          if (!g)
            throw Error("Called contentMatchAt on a node with invalid content");
          return g;
        }
      }, {
        key: "canReplace",
        value: function(f, g) {
          var E = arguments.length > 2 && arguments[2] !== void 0 ? arguments[2] : ne.empty, B = arguments.length > 3 && arguments[3] !== void 0 ? arguments[3] : 0, ee = arguments.length > 4 && arguments[4] !== void 0 ? arguments[4] : E.childCount, ce = this.contentMatchAt(f).matchFragment(E, B, ee), Te = ce && ce.matchFragment(this.content, g);
          if (!Te || !Te.validEnd)
            return !1;
          for (var qe = B;qe < ee; qe++)
            if (!this.type.allowsMarks(E.child(qe).marks))
              return !1;
          return !0;
        }
      }, {
        key: "canReplaceWith",
        value: function(f, g, E, B) {
          if (B && !this.type.allowsMarks(B))
            return !1;
          var ee = this.contentMatchAt(f).matchType(E), ce = ee && ee.matchFragment(this.content, g);
          return ce ? ce.validEnd : !1;
        }
      }, {
        key: "canAppend",
        value: function(f) {
          if (f.content.size)
            return this.canReplace(this.childCount, this.childCount, f.content);
          else
            return this.type.compatibleContent(f.type);
        }
      }, {
        key: "check",
        value: function() {
          this.type.checkContent(this.content), De(this.type.attrs, this.attrs, "node", this.type.name);
          var f = xe.none;
          for (var g = 0;g < this.marks.length; g++) {
            var E = this.marks[g];
            De(E.type.attrs, E.attrs, "mark", E.type.name), f = E.addToSet(f);
          }
          if (!xe.sameSet(f, this.marks))
            throw RangeError("Invalid collection of marks for node ".concat(this.type.name, ": ").concat(this.marks.map(function(B) {
              return B.type.name;
            })));
          this.content.forEach(function(B) {
            return B.check();
          });
        }
      }, {
        key: "toJSON",
        value: function() {
          var f = {
            type: this.type.name
          };
          for (var g in this.attrs) {
            f.attrs = this.attrs;
            break;
          }
          if (this.content.size)
            f.content = this.content.toJSON();
          if (this.marks.length)
            f.marks = this.marks.map(function(E) {
              return E.toJSON();
            });
          return f;
        }
      }], [{
        key: "fromJSON",
        value: function(f, g) {
          if (!g)
            throw RangeError("Invalid input for Node.fromJSON");
          var E = void 0;
          if (g.marks) {
            if (!Array.isArray(g.marks))
              throw RangeError("Invalid mark data for Node.fromJSON");
            E = g.marks.map(f.markFromJSON);
          }
          if (g.type == "text") {
            if (typeof g.text != "string")
              throw RangeError("Invalid text node in JSON");
            return f.text(g.text, E);
          }
          var B = ne.fromJSON(f, g.content), ee = f.nodeType(g.type).create(g.attrs, B, E);
          return ee;
        }
      }]), R;
    }();
    se.prototype.text = void 0;
    var ze = function(R) {
      p(f, R);
      var x = y(f);
      function f(g, E, B, ee) {
        var ce;
        if (F(this, f), ce = x.call(this, g, E, null, ee), !B)
          throw RangeError("Empty text nodes are not allowed");
        return ce.text = B, ce;
      }
      return Q(f, [{
        key: "toString",
        value: function() {
          if (this.type.spec.toDebugString)
            return this.type.spec.toDebugString(this);
          return Pe(this.marks, JSON.stringify(this.text));
        }
      }, {
        key: "textContent",
        get: function() {
          return this.text;
        }
      }, {
        key: "textBetween",
        value: function(E, B) {
          return this.text.slice(E, B);
        }
      }, {
        key: "nodeSize",
        get: function() {
          return this.text.length;
        }
      }, {
        key: "mark",
        value: function(E) {
          return E == this.marks ? this : new f(this.type, this.attrs, this.text, E);
        }
      }, {
        key: "withText",
        value: function(E) {
          if (E == this.text)
            return this;
          return new f(this.type, this.attrs, E, this.marks);
        }
      }, {
        key: "cut",
        value: function() {
          var E = arguments.length > 0 && arguments[0] !== void 0 ? arguments[0] : 0, B = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : this.text.length;
          if (E == 0 && B == this.text.length)
            return this;
          return this.withText(this.text.slice(E, B));
        }
      }, {
        key: "eq",
        value: function(E) {
          return this.sameMarkup(E) && this.text == E.text;
        }
      }, {
        key: "toJSON",
        value: function() {
          var E = h(V(f.prototype), "toJSON", this).call(this);
          return E.text = this.text, E;
        }
      }]), f;
    }(se);
    function Pe(R, x) {
      for (var f = R.length - 1;f >= 0; f--)
        x = R[f].type.name + "(" + x + ")";
      return x;
    }
    function De(R, x, f, g) {
      for (var E in x)
        if (!(E in R))
          throw RangeError("Unsupported attribute ".concat(E, " for ").concat(f, " of type ").concat(g));
      for (var B in R)
        if (R[B].validate)
          R[B].validate(x[B]);
    }
    var Ge = function() {
      function R(x) {
        F(this, R), this.validEnd = x, this.next = [], this.wrapCache = [];
      }
      return Q(R, [{
        key: "matchType",
        value: function(f) {
          for (var g = 0;g < this.next.length; g++)
            if (this.next[g].type == f)
              return this.next[g].next;
          return null;
        }
      }, {
        key: "matchFragment",
        value: function(f) {
          var g = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : 0, E = arguments.length > 2 && arguments[2] !== void 0 ? arguments[2] : f.childCount, B = this;
          for (var ee = g;B && ee < E; ee++)
            B = B.matchType(f.child(ee).type);
          return B;
        }
      }, {
        key: "inlineContent",
        get: function() {
          return this.next.length != 0 && this.next[0].type.isInline;
        }
      }, {
        key: "defaultType",
        get: function() {
          for (var f = 0;f < this.next.length; f++) {
            var g = this.next[f].type;
            if (!(g.isText || g.hasRequiredAttrs()))
              return g;
          }
          return null;
        }
      }, {
        key: "compatible",
        value: function(f) {
          for (var g = 0;g < this.next.length; g++)
            for (var E = 0;E < f.next.length; E++)
              if (this.next[g].type == f.next[E].type)
                return !0;
          return !1;
        }
      }, {
        key: "fillBefore",
        value: function(f) {
          var g = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : !1, E = arguments.length > 2 && arguments[2] !== void 0 ? arguments[2] : 0, B = [this];
          function ee(ce, Te) {
            var qe = ce.matchFragment(f, E);
            if (qe && (!g || qe.validEnd))
              return ne.from(Te.map(function(cn) {
                return cn.createAndFill();
              }));
            for (var rt = 0;rt < ce.next.length; rt++) {
              var ot = ce.next[rt], { type: pt, next: Ot } = ot;
              if (!(pt.isText || pt.hasRequiredAttrs()) && B.indexOf(Ot) == -1) {
                B.push(Ot);
                var Gt = ee(Ot, Te.concat(pt));
                if (Gt)
                  return Gt;
              }
            }
            return null;
          }
          return ee(this, []);
        }
      }, {
        key: "findWrapping",
        value: function(f) {
          for (var g = 0;g < this.wrapCache.length; g += 2)
            if (this.wrapCache[g] == f)
              return this.wrapCache[g + 1];
          var E = this.computeWrapping(f);
          return this.wrapCache.push(f, E), E;
        }
      }, {
        key: "computeWrapping",
        value: function(f) {
          var g = Object.create(null), E = [{
            match: this,
            type: null,
            via: null
          }];
          while (E.length) {
            var B = E.shift(), ee = B.match;
            if (ee.matchType(f)) {
              var ce = [];
              for (var Te = B;Te.type; Te = Te.via)
                ce.push(Te.type);
              return ce.reverse();
            }
            for (var qe = 0;qe < ee.next.length; qe++) {
              var rt = ee.next[qe], { type: ot, next: pt } = rt;
              if (!ot.isLeaf && !ot.hasRequiredAttrs() && !(ot.name in g) && (!B.type || pt.validEnd))
                E.push({
                  match: ot.contentMatch,
                  type: ot,
                  via: B
                }), g[ot.name] = !0;
            }
          }
          return null;
        }
      }, {
        key: "edgeCount",
        get: function() {
          return this.next.length;
        }
      }, {
        key: "edge",
        value: function(f) {
          if (f >= this.next.length)
            throw RangeError("There's no ".concat(f, "th edge in this content match"));
          return this.next[f];
        }
      }, {
        key: "toString",
        value: function() {
          var f = [];
          function g(E) {
            f.push(E);
            for (var B = 0;B < E.next.length; B++)
              if (f.indexOf(E.next[B].next) == -1)
                g(E.next[B].next);
          }
          return g(this), f.map(function(E, B) {
            var ee = B + (E.validEnd ? "*" : " ") + " ";
            for (var ce = 0;ce < E.next.length; ce++)
              ee += (ce ? ", " : "") + E.next[ce].type.name + "->" + f.indexOf(E.next[ce].next);
            return ee;
          }).join(`
`);
        }
      }], [{
        key: "parse",
        value: function(f, g) {
          var E = new st(f, g);
          if (E.next == null)
            return R.empty;
          var B = it(E);
          if (E.next)
            E.err("Unexpected trailing text");
          var ee = Bt(Nt(B));
          return Ct(ee, E), ee;
        }
      }]), R;
    }();
    Ge.empty = new Ge(!0);
    var st = function() {
      function R(x, f) {
        if (F(this, R), this.string = x, this.nodeTypes = f, this.inline = null, this.pos = 0, this.tokens = x.split(/\s*(?=\b|\W|$)/), this.tokens[this.tokens.length - 1] == "")
          this.tokens.pop();
        if (this.tokens[0] == "")
          this.tokens.shift();
      }
      return Q(R, [{
        key: "next",
        get: function() {
          return this.tokens[this.pos];
        }
      }, {
        key: "eat",
        value: function(f) {
          return this.next == f && (this.pos++ || !0);
        }
      }, {
        key: "err",
        value: function(f) {
          throw SyntaxError(f + " (in content expression '" + this.string + "')");
        }
      }]), R;
    }();
    function it(R) {
      var x = [];
      do
        x.push(Mt(R));
      while (R.eat("|"));
      return x.length == 1 ? x[0] : {
        type: "choice",
        exprs: x
      };
    }
    function Mt(R) {
      var x = [];
      do
        x.push(gt(R));
      while (R.next && R.next != ")" && R.next != "|");
      return x.length == 1 ? x[0] : {
        type: "seq",
        exprs: x
      };
    }
    function gt(R) {
      var x = Xe(R);
      for (;; )
        if (R.eat("+"))
          x = {
            type: "plus",
            expr: x
          };
        else if (R.eat("*"))
          x = {
            type: "star",
            expr: x
          };
        else if (R.eat("?"))
          x = {
            type: "opt",
            expr: x
          };
        else if (R.eat("{"))
          x = _e(R, x);
        else
          break;
      return x;
    }
    function Et(R) {
      if (/\D/.test(R.next))
        R.err("Expected number, got '" + R.next + "'");
      var x = Number(R.next);
      return R.pos++, x;
    }
    function _e(R, x) {
      var f = Et(R), g = f;
      if (R.eat(","))
        if (R.next != "}")
          g = Et(R);
        else
          g = -1;
      if (!R.eat("}"))
        R.err("Unclosed braced range");
      return {
        type: "range",
        min: f,
        max: g,
        expr: x
      };
    }
    function Ae(R, x) {
      var f = R.nodeTypes, g = f[x];
      if (g)
        return [g];
      var E = [];
      for (var B in f) {
        var ee = f[B];
        if (ee.isInGroup(x))
          E.push(ee);
      }
      if (E.length == 0)
        R.err("No node type or group '" + x + "' found");
      return E;
    }
    function Xe(R) {
      if (R.eat("(")) {
        var x = it(R);
        if (!R.eat(")"))
          R.err("Missing closing paren");
        return x;
      } else if (!/\W/.test(R.next)) {
        var f = Ae(R, R.next).map(function(g) {
          if (R.inline == null)
            R.inline = g.isInline;
          else if (R.inline != g.isInline)
            R.err("Mixing inline and block content");
          return {
            type: "name",
            value: g
          };
        });
        return R.pos++, f.length == 1 ? f[0] : {
          type: "choice",
          exprs: f
        };
      } else
        R.err("Unexpected token '" + R.next + "'");
    }
    function Nt(R) {
      var x = [[]];
      return E(B(R, 0), f()), x;
      function f() {
        return x.push([]) - 1;
      }
      function g(ee, ce, Te) {
        var qe = {
          term: Te,
          to: ce
        };
        return x[ee].push(qe), qe;
      }
      function E(ee, ce) {
        ee.forEach(function(Te) {
          return Te.to = ce;
        });
      }
      function B(ee, ce) {
        if (ee.type == "choice")
          return ee.exprs.reduce(function(Zn, eo) {
            return Zn.concat(B(eo, ce));
          }, []);
        else if (ee.type == "seq")
          for (var Te = 0;; Te++) {
            var qe = B(ee.exprs[Te], ce);
            if (Te == ee.exprs.length - 1)
              return qe;
            E(qe, ce = f());
          }
        else if (ee.type == "star") {
          var rt = f();
          return g(ce, rt), E(B(ee.expr, rt), rt), [g(rt)];
        } else if (ee.type == "plus") {
          var ot = f();
          return E(B(ee.expr, ce), ot), E(B(ee.expr, ot), ot), [g(ot)];
        } else if (ee.type == "opt")
          return [g(ce)].concat(B(ee.expr, ce));
        else if (ee.type == "range") {
          var pt = ce;
          for (var Ot = 0;Ot < ee.min; Ot++) {
            var Gt = f();
            E(B(ee.expr, pt), Gt), pt = Gt;
          }
          if (ee.max == -1)
            E(B(ee.expr, pt), pt);
          else
            for (var cn = ee.min;cn < ee.max; cn++) {
              var Bn = f();
              g(pt, Bn), E(B(ee.expr, pt), Bn), pt = Bn;
            }
          return [g(pt)];
        } else if (ee.type == "name")
          return [g(ce, void 0, ee.value)];
        else
          throw Error("Unknown expr type");
      }
    }
    function kt(R, x) {
      return x - R;
    }
    function bt(R, x) {
      var f = [];
      return g(x), f.sort(kt);
      function g(E) {
        var B = R[E];
        if (B.length == 1 && !B[0].term)
          return g(B[0].to);
        f.push(E);
        for (var ee = 0;ee < B.length; ee++) {
          var ce = B[ee], { term: Te, to: qe } = ce;
          if (!Te && f.indexOf(qe) == -1)
            g(qe);
        }
      }
    }
    function Bt(R) {
      var x = Object.create(null);
      return f(bt(R, 0));
      function f(g) {
        var E = [];
        g.forEach(function(Te) {
          R[Te].forEach(function(qe) {
            var { term: rt, to: ot } = qe;
            if (!rt)
              return;
            var pt;
            for (var Ot = 0;Ot < E.length; Ot++)
              if (E[Ot][0] == rt)
                pt = E[Ot][1];
            bt(R, ot).forEach(function(Gt) {
              if (!pt)
                E.push([rt, pt = []]);
              if (pt.indexOf(Gt) == -1)
                pt.push(Gt);
            });
          });
        });
        var B = x[g.join(",")] = new Ge(g.indexOf(R.length - 1) > -1);
        for (var ee = 0;ee < E.length; ee++) {
          var ce = E[ee][1].sort(kt);
          B.next.push({
            type: E[ee][0],
            next: x[ce.join(",")] || f(ce)
          });
        }
        return B;
      }
    }
    function Ct(R, x) {
      for (var f = 0, g = [R];f < g.length; f++) {
        var E = g[f], B = !E.validEnd, ee = [];
        for (var ce = 0;ce < E.next.length; ce++) {
          var Te = E.next[ce], { type: qe, next: rt } = Te;
          if (ee.push(qe.name), B && !(qe.isText || qe.hasRequiredAttrs()))
            B = !1;
          if (g.indexOf(rt) == -1)
            g.push(rt);
        }
        if (B)
          x.err("Only non-generatable nodes (" + ee.join(", ") + ") in a required position");
      }
    }
    function Jt(R) {
      var x = Object.create(null);
      for (var f in R) {
        var g = R[f];
        if (!g.hasDefault)
          return null;
        x[f] = g.default;
      }
      return x;
    }
    function qt(R, x) {
      var f = Object.create(null);
      for (var g in R) {
        var E = R[g], B = x && x[g];
        if (B === void 0)
          if (E.hasDefault)
            B = E.default;
          else
            throw RangeError("No value supplied for attribute " + g);
        else if (E.validate)
          E.validate(B);
        f[g] = B;
      }
      return f;
    }
    function Wt(R, x) {
      var f = Object.create(null);
      if (x)
        for (var g in x)
          f[g] = new Rt(R, g, x[g]);
      return f;
    }
    var Qt = function() {
      function R(x, f, g) {
        F(this, R), this.name = x, this.schema = f, this.spec = g, this.markSet = null, this.groups = g.group ? g.group.split(" ") : [], this.attrs = Wt(x, g.attrs), this.defaultAttrs = Jt(this.attrs), this.contentMatch = null, this.inlineContent = null, this.isBlock = !(g.inline || x == "text"), this.isText = x == "text";
      }
      return Q(R, [{
        key: "isInline",
        get: function() {
          return !this.isBlock;
        }
      }, {
        key: "isTextblock",
        get: function() {
          return this.isBlock && this.inlineContent;
        }
      }, {
        key: "isLeaf",
        get: function() {
          return this.contentMatch == Ge.empty;
        }
      }, {
        key: "isAtom",
        get: function() {
          return this.isLeaf || !!this.spec.atom;
        }
      }, {
        key: "isInGroup",
        value: function(f) {
          return this.groups.indexOf(f) > -1;
        }
      }, {
        key: "whitespace",
        get: function() {
          return this.spec.whitespace || (this.spec.code ? "pre" : "normal");
        }
      }, {
        key: "hasRequiredAttrs",
        value: function() {
          for (var f in this.attrs)
            if (this.attrs[f].isRequired)
              return !0;
          return !1;
        }
      }, {
        key: "compatibleContent",
        value: function(f) {
          return this == f || this.contentMatch.compatible(f.contentMatch);
        }
      }, {
        key: "computeAttrs",
        value: function(f) {
          if (!f && this.defaultAttrs)
            return this.defaultAttrs;
          else
            return qt(this.attrs, f);
        }
      }, {
        key: "create",
        value: function() {
          var f = arguments.length > 0 && arguments[0] !== void 0 ? arguments[0] : null, g = arguments.length > 1 ? arguments[1] : void 0, E = arguments.length > 2 ? arguments[2] : void 0;
          if (this.isText)
            throw Error("NodeType.create can't construct text nodes");
          return new se(this, this.computeAttrs(f), ne.from(g), xe.setFrom(E));
        }
      }, {
        key: "createChecked",
        value: function() {
          var f = arguments.length > 0 && arguments[0] !== void 0 ? arguments[0] : null, g = arguments.length > 1 ? arguments[1] : void 0, E = arguments.length > 2 ? arguments[2] : void 0;
          return g = ne.from(g), this.checkContent(g), new se(this, this.computeAttrs(f), g, xe.setFrom(E));
        }
      }, {
        key: "createAndFill",
        value: function() {
          var f = arguments.length > 0 && arguments[0] !== void 0 ? arguments[0] : null, g = arguments.length > 1 ? arguments[1] : void 0, E = arguments.length > 2 ? arguments[2] : void 0;
          if (f = this.computeAttrs(f), g = ne.from(g), g.size) {
            var B = this.contentMatch.fillBefore(g);
            if (!B)
              return null;
            g = B.append(g);
          }
          var ee = this.contentMatch.matchFragment(g), ce = ee && ee.fillBefore(ne.empty, !0);
          if (!ce)
            return null;
          return new se(this, f, g.append(ce), xe.setFrom(E));
        }
      }, {
        key: "validContent",
        value: function(f) {
          var g = this.contentMatch.matchFragment(f);
          if (!g || !g.validEnd)
            return !1;
          for (var E = 0;E < f.childCount; E++)
            if (!this.allowsMarks(f.child(E).marks))
              return !1;
          return !0;
        }
      }, {
        key: "checkContent",
        value: function(f) {
          if (!this.validContent(f))
            throw RangeError("Invalid content for node ".concat(this.name, ": ").concat(f.toString().slice(0, 50)));
        }
      }, {
        key: "checkAttrs",
        value: function(f) {}
      }, {
        key: "allowsMarkType",
        value: function(f) {
          return this.markSet == null || this.markSet.indexOf(f) > -1;
        }
      }, {
        key: "allowsMarks",
        value: function(f) {
          if (this.markSet == null)
            return !0;
          for (var g = 0;g < f.length; g++)
            if (!this.allowsMarkType(f[g].type))
              return !1;
          return !0;
        }
      }, {
        key: "allowedMarks",
        value: function(f) {
          if (this.markSet == null)
            return f;
          var g;
          for (var E = 0;E < f.length; E++)
            if (!this.allowsMarkType(f[E].type)) {
              if (!g)
                g = f.slice(0, E);
            } else if (g)
              g.push(f[E]);
          return !g ? f : g.length ? g : xe.none;
        }
      }], [{
        key: "compile",
        value: function(f, g) {
          var E = Object.create(null);
          f.forEach(function(ce, Te) {
            return E[ce] = new R(ce, g, Te);
          });
          var B = g.spec.topNode || "doc";
          if (!E[B])
            throw RangeError("Schema is missing its top node type ('" + B + "')");
          if (!E.text)
            throw RangeError("Every schema needs a 'text' type");
          for (var ee in E.text.attrs)
            throw RangeError("The text node type should not have attributes");
          return E;
        }
      }]), R;
    }();
    function Dt(R, x, f) {
      var g = f.split("|");
      return function(E) {
        var B = E === null ? "null" : q(E);
        if (g.indexOf(B) < 0)
          throw RangeError("Expected value of type ".concat(g, " for attribute ").concat(x, " on type ").concat(R, ", got ").concat(B));
      };
    }
    var Rt = function() {
      function R(x, f, g) {
        F(this, R), this.hasDefault = Object.prototype.hasOwnProperty.call(g, "default"), this.default = g.default, this.validate = typeof g.validate == "string" ? Dt(x, f, g.validate) : g.validate;
      }
      return Q(R, [{
        key: "isRequired",
        get: function() {
          return !this.hasDefault;
        }
      }]), R;
    }(), Ut = function() {
      function R(x, f, g, E) {
        F(this, R), this.name = x, this.rank = f, this.schema = g, this.spec = E, this.attrs = Wt(x, E.attrs), this.excluded = null;
        var B = Jt(this.attrs);
        this.instance = B ? new xe(this, B) : null;
      }
      return Q(R, [{
        key: "create",
        value: function() {
          var f = arguments.length > 0 && arguments[0] !== void 0 ? arguments[0] : null;
          if (!f && this.instance)
            return this.instance;
          return new xe(this, qt(this.attrs, f));
        }
      }, {
        key: "removeFromSet",
        value: function(f) {
          for (var g = 0;g < f.length; g++)
            if (f[g].type == this)
              f = f.slice(0, g).concat(f.slice(g + 1)), g--;
          return f;
        }
      }, {
        key: "isInSet",
        value: function(f) {
          for (var g = 0;g < f.length; g++)
            if (f[g].type == this)
              return f[g];
        }
      }, {
        key: "excludes",
        value: function(f) {
          return this.excluded.indexOf(f) > -1;
        }
      }], [{
        key: "compile",
        value: function(f, g) {
          var E = Object.create(null), B = 0;
          return f.forEach(function(ee, ce) {
            return E[ee] = new R(ee, B++, g, ce);
          }), E;
        }
      }]), R;
    }(), pn = function() {
      function R(x) {
        var f = this;
        F(this, R), this.linebreakReplacement = null, this.cached = Object.create(null);
        var g = this.spec = {};
        for (var E in x)
          g[E] = x[E];
        g.nodes = Qe.from(x.nodes), g.marks = Qe.from(x.marks || {}), this.nodes = Qt.compile(this.spec.nodes, this), this.marks = Ut.compile(this.spec.marks, this);
        var B = Object.create(null);
        for (var ee in this.nodes) {
          if (ee in this.marks)
            throw RangeError(ee + " can not be both a node and a mark");
          var ce = this.nodes[ee], Te = ce.spec.content || "", qe = ce.spec.marks;
          if (ce.contentMatch = B[Te] || (B[Te] = Ge.parse(Te, this.nodes)), ce.inlineContent = ce.contentMatch.inlineContent, ce.spec.linebreakReplacement) {
            if (this.linebreakReplacement)
              throw RangeError("Multiple linebreak nodes defined");
            if (!ce.isInline || !ce.isLeaf)
              throw RangeError("Linebreak replacement nodes must be inline leaf nodes");
            this.linebreakReplacement = ce;
          }
          ce.markSet = qe == "_" ? null : qe ? An(this, qe.split(" ")) : qe == "" || !ce.inlineContent ? [] : null;
        }
        for (var rt in this.marks) {
          var ot = this.marks[rt], pt = ot.spec.excludes;
          ot.excluded = pt == null ? [ot] : pt == "" ? [] : An(this, pt.split(" "));
        }
        this.nodeFromJSON = function(Ot) {
          return se.fromJSON(f, Ot);
        }, this.markFromJSON = function(Ot) {
          return xe.fromJSON(f, Ot);
        }, this.topNodeType = this.nodes[this.spec.topNode || "doc"], this.cached.wrappings = Object.create(null);
      }
      return Q(R, [{
        key: "node",
        value: function(f) {
          var g = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : null, E = arguments.length > 2 ? arguments[2] : void 0, B = arguments.length > 3 ? arguments[3] : void 0;
          if (typeof f == "string")
            f = this.nodeType(f);
          else if (!(f instanceof Qt))
            throw RangeError("Invalid node type: " + f);
          else if (f.schema != this)
            throw RangeError("Node type from different schema used (" + f.name + ")");
          return f.createChecked(g, E, B);
        }
      }, {
        key: "text",
        value: function(f, g) {
          var E = this.nodes.text;
          return new ze(E, E.defaultAttrs, f, xe.setFrom(g));
        }
      }, {
        key: "mark",
        value: function(f, g) {
          if (typeof f == "string")
            f = this.marks[f];
          return f.create(g);
        }
      }, {
        key: "nodeType",
        value: function(f) {
          var g = this.nodes[f];
          if (!g)
            throw RangeError("Unknown node type: " + f);
          return g;
        }
      }]), R;
    }();
    function An(R, x) {
      var f = [];
      for (var g = 0;g < x.length; g++) {
        var E = x[g], B = R.marks[E], ee = B;
        if (B)
          f.push(B);
        else
          for (var ce in R.marks) {
            var Te = R.marks[ce];
            if (E == "_" || Te.spec.group && Te.spec.group.split(" ").indexOf(E) > -1)
              f.push(ee = Te);
          }
        if (!ee)
          throw SyntaxError("Unknown mark type: '" + x[g] + "'");
      }
      return f;
    }
    function kr(R) {
      return R.tag != null;
    }
    function jn(R) {
      return R.style != null;
    }
    var Qn = function() {
      function R(x, f) {
        var g = this;
        F(this, R), this.schema = x, this.rules = f, this.tags = [], this.styles = [];
        var E = this.matchedStyles = [];
        f.forEach(function(B) {
          if (kr(B))
            g.tags.push(B);
          else if (jn(B)) {
            var ee = /[^=]*/.exec(B.style)[0];
            if (E.indexOf(ee) < 0)
              E.push(ee);
            g.styles.push(B);
          }
        }), this.normalizeLists = !this.tags.some(function(B) {
          if (!/^(ul|ol)\b/.test(B.tag) || !B.node)
            return !1;
          var ee = x.nodes[B.node];
          return ee.contentMatch.matchType(ee);
        });
      }
      return Q(R, [{
        key: "parse",
        value: function(f) {
          var g = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : {}, E = new z(this, g, !1);
          return E.addAll(f, xe.none, g.from, g.to), E.finish();
        }
      }, {
        key: "parseSlice",
        value: function(f) {
          var g = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : {}, E = new z(this, g, !0);
          return E.addAll(f, xe.none, g.from, g.to), me.maxOpen(E.finish());
        }
      }, {
        key: "matchTag",
        value: function(f, g, E) {
          for (var B = E ? this.tags.indexOf(E) + 1 : 0;B < this.tags.length; B++) {
            var ee = this.tags[B];
            if (je(f, ee.tag) && (ee.namespace === void 0 || f.namespaceURI == ee.namespace) && (!ee.context || g.matchesContext(ee.context))) {
              if (ee.getAttrs) {
                var ce = ee.getAttrs(f);
                if (ce === !1)
                  continue;
                ee.attrs = ce || void 0;
              }
              return ee;
            }
          }
        }
      }, {
        key: "matchStyle",
        value: function(f, g, E, B) {
          for (var ee = B ? this.styles.indexOf(B) + 1 : 0;ee < this.styles.length; ee++) {
            var ce = this.styles[ee], Te = ce.style;
            if (Te.indexOf(f) != 0 || ce.context && !E.matchesContext(ce.context) || Te.length > f.length && (Te.charCodeAt(f.length) != 61 || Te.slice(f.length + 1) != g))
              continue;
            if (ce.getAttrs) {
              var qe = ce.getAttrs(g);
              if (qe === !1)
                continue;
              ce.attrs = qe || void 0;
            }
            return ce;
          }
        }
      }], [{
        key: "schemaRules",
        value: function(f) {
          var g = [];
          function E(qe) {
            var rt = qe.priority == null ? 50 : qe.priority, ot = 0;
            for (;ot < g.length; ot++) {
              var pt = g[ot], Ot = pt.priority == null ? 50 : pt.priority;
              if (Ot < rt)
                break;
            }
            g.splice(ot, 0, qe);
          }
          var B = function(rt) {
            var ot = f.marks[rt].spec.parseDOM;
            if (ot)
              ot.forEach(function(pt) {
                if (E(pt = Ye(pt)), !(pt.mark || pt.ignore || pt.clearMark))
                  pt.mark = rt;
              });
          };
          for (var ee in f.marks)
            B(ee);
          var ce = function(rt) {
            var ot = f.nodes[rt].spec.parseDOM;
            if (ot)
              ot.forEach(function(pt) {
                if (E(pt = Ye(pt)), !(pt.node || pt.ignore || pt.mark))
                  pt.node = rt;
              });
          };
          for (var Te in f.nodes)
            ce(Te);
          return g;
        }
      }, {
        key: "fromSchema",
        value: function(f) {
          return f.cached.domParser || (f.cached.domParser = new R(f, R.schemaRules(f)));
        }
      }]), R;
    }(), qn = {
      address: !0,
      article: !0,
      aside: !0,
      blockquote: !0,
      body: !0,
      canvas: !0,
      dd: !0,
      div: !0,
      dl: !0,
      fieldset: !0,
      figcaption: !0,
      figure: !0,
      footer: !0,
      form: !0,
      h1: !0,
      h2: !0,
      h3: !0,
      h4: !0,
      h5: !0,
      h6: !0,
      header: !0,
      hgroup: !0,
      hr: !0,
      li: !0,
      noscript: !0,
      ol: !0,
      output: !0,
      p: !0,
      pre: !0,
      section: !0,
      table: !0,
      tfoot: !0,
      ul: !0
    }, zn = {
      head: !0,
      noscript: !0,
      object: !0,
      script: !0,
      style: !0,
      title: !0
    }, mn = {
      ol: !0,
      ul: !0
    }, G = 1, U = 2, A = 4;
    function C(R, x, f) {
      if (x != null)
        return (x ? G : 0) | (x === "full" ? U : 0);
      return R && R.whitespace == "pre" ? G | U : f & ~A;
    }
    var D = function() {
      function R(x, f, g, E, B, ee) {
        F(this, R), this.type = x, this.attrs = f, this.marks = g, this.solid = E, this.options = ee, this.content = [], this.activeMarks = xe.none, this.match = B || (ee & A ? null : x.contentMatch);
      }
      return Q(R, [{
        key: "findWrapping",
        value: function(f) {
          if (!this.match) {
            if (!this.type)
              return [];
            var g = this.type.contentMatch.fillBefore(ne.from(f));
            if (g)
              this.match = this.type.contentMatch.matchFragment(g);
            else {
              var E = this.type.contentMatch, B;
              if (B = E.findWrapping(f.type))
                return this.match = E, B;
              else
                return null;
            }
          }
          return this.match.findWrapping(f.type);
        }
      }, {
        key: "finish",
        value: function(f) {
          if (!(this.options & G)) {
            var g = this.content[this.content.length - 1], E;
            if (g && g.isText && (E = /[ \t\r\n\u000c]+$/.exec(g.text))) {
              var B = g;
              if (g.text.length == E[0].length)
                this.content.pop();
              else
                this.content[this.content.length - 1] = B.withText(B.text.slice(0, B.text.length - E[0].length));
            }
          }
          var ee = ne.from(this.content);
          if (!f && this.match)
            ee = ee.append(this.match.fillBefore(ne.empty, !0));
          return this.type ? this.type.create(this.attrs, ee, this.marks) : ee;
        }
      }, {
        key: "inlineContext",
        value: function(f) {
          if (this.type)
            return this.type.inlineContent;
          if (this.content.length)
            return this.content[0].isInline;
          return f.parentNode && !qn.hasOwnProperty(f.parentNode.nodeName.toLowerCase());
        }
      }]), R;
    }(), z = function() {
      function R(x, f, g) {
        F(this, R), this.parser = x, this.options = f, this.isOpen = g, this.open = 0, this.localPreserveWS = !1;
        var E = f.topNode, B, ee = C(null, f.preserveWhitespace, 0) | (g ? A : 0);
        if (E)
          B = new D(E.type, E.attrs, xe.none, !0, f.topMatch || E.type.contentMatch, ee);
        else if (g)
          B = new D(null, null, xe.none, !0, null, ee);
        else
          B = new D(x.schema.topNodeType, null, xe.none, !0, null, ee);
        this.nodes = [B], this.find = f.findPositions, this.needsBlock = !1;
      }
      return Q(R, [{
        key: "top",
        get: function() {
          return this.nodes[this.open];
        }
      }, {
        key: "addDOM",
        value: function(f, g) {
          if (f.nodeType == 3)
            this.addTextNode(f, g);
          else if (f.nodeType == 1)
            this.addElement(f, g);
        }
      }, {
        key: "addTextNode",
        value: function(f, g) {
          var E = f.nodeValue, B = this.top, ee = B.options & U ? "full" : this.localPreserveWS || (B.options & G) > 0, ce = this.parser.schema;
          if (ee === "full" || B.inlineContext(f) || /[^ \t\r\n\u000c]/.test(E)) {
            if (!ee) {
              if (E = E.replace(/[ \t\r\n\u000c]+/g, " "), /^[ \t\r\n\u000c]/.test(E) && this.open == this.nodes.length - 1) {
                var Te = B.content[B.content.length - 1], qe = f.previousSibling;
                if (!Te || qe && qe.nodeName == "BR" || Te.isText && /[ \t\r\n\u000c]$/.test(Te.text))
                  E = E.slice(1);
              }
            } else if (ee === "full")
              E = E.replace(/\r\n?/g, `
`);
            else if (ce.linebreakReplacement && /[\r\n]/.test(E) && this.top.findWrapping(ce.linebreakReplacement.create())) {
              var rt = E.split(/\r?\n|\r/);
              for (var ot = 0;ot < rt.length; ot++) {
                if (ot)
                  this.insertNode(ce.linebreakReplacement.create(), g, !0);
                if (rt[ot])
                  this.insertNode(ce.text(rt[ot]), g, !/\S/.test(rt[ot]));
              }
              E = "";
            } else
              E = E.replace(/\r?\n|\r/g, " ");
            if (E)
              this.insertNode(ce.text(E), g, !/\S/.test(E));
            this.findInText(f);
          } else
            this.findInside(f);
        }
      }, {
        key: "addElement",
        value: function(f, g, E) {
          var B = this.localPreserveWS, ee = this.top;
          if (f.tagName == "PRE" || /pre/.test(f.style && f.style.whiteSpace))
            this.localPreserveWS = !0;
          var ce = f.nodeName.toLowerCase(), Te;
          if (mn.hasOwnProperty(ce) && this.parser.normalizeLists)
            fe(f);
          var qe = this.options.ruleFromNode && this.options.ruleFromNode(f) || (Te = this.parser.matchTag(f, this, E));
          e:
            if (qe ? qe.ignore : zn.hasOwnProperty(ce))
              this.findInside(f), this.ignoreFallback(f, g);
            else if (!qe || qe.skip || qe.closeParent) {
              if (qe && qe.closeParent)
                this.open = Math.max(0, this.open - 1);
              else if (qe && qe.skip.nodeType)
                f = qe.skip;
              var rt, ot = this.needsBlock;
              if (qn.hasOwnProperty(ce)) {
                if (ee.content.length && ee.content[0].isInline && this.open)
                  this.open--, ee = this.top;
                if (rt = !0, !ee.type)
                  this.needsBlock = !0;
              } else if (!f.firstChild) {
                this.leafFallback(f, g);
                break e;
              }
              var pt = qe && qe.skip ? g : this.readStyles(f, g);
              if (pt)
                this.addAll(f, pt);
              if (rt)
                this.sync(ee);
              this.needsBlock = ot;
            } else {
              var Ot = this.readStyles(f, g);
              if (Ot)
                this.addElementByRule(f, qe, Ot, qe.consuming === !1 ? Te : void 0);
            }
          this.localPreserveWS = B;
        }
      }, {
        key: "leafFallback",
        value: function(f, g) {
          if (f.nodeName == "BR" && this.top.type && this.top.type.inlineContent)
            this.addTextNode(f.ownerDocument.createTextNode(`
`), g);
        }
      }, {
        key: "ignoreFallback",
        value: function(f, g) {
          if (f.nodeName == "BR" && (!this.top.type || !this.top.type.inlineContent))
            this.findPlace(this.parser.schema.text("-"), g, !0);
        }
      }, {
        key: "readStyles",
        value: function(f, g) {
          var E = this, B = f.style;
          if (B && B.length)
            for (var ee = 0;ee < this.parser.matchedStyles.length; ee++) {
              var ce = this.parser.matchedStyles[ee], Te = B.getPropertyValue(ce);
              if (Te) {
                var qe = function(Ot) {
                  var Gt = E.parser.matchStyle(ce, Te, E, Ot);
                  if (!Gt)
                    return ot = Ot, 0;
                  if (Gt.ignore)
                    return {
                      v: null
                    };
                  if (Gt.clearMark)
                    g = g.filter(function(cn) {
                      return !Gt.clearMark(cn);
                    });
                  else
                    g = g.concat(E.parser.schema.marks[Gt.mark].create(Gt.attrs));
                  if (Gt.consuming === !1)
                    Ot = Gt;
                  else
                    return ot = Ot, 0;
                  ot = Ot;
                }, rt;
                for (var ot = void 0;; ) {
                  if (rt = qe(ot), rt === 0)
                    break;
                  if (rt)
                    return rt.v;
                }
              }
            }
          return g;
        }
      }, {
        key: "addElementByRule",
        value: function(f, g, E, B) {
          var ee = this, ce, Te;
          if (g.node) {
            if (Te = this.parser.schema.nodes[g.node], !Te.isLeaf) {
              var qe = this.enter(Te, g.attrs || null, E, g.preserveWhitespace);
              if (qe)
                ce = !0, E = qe;
            } else if (!this.insertNode(Te.create(g.attrs), E, f.nodeName == "BR"))
              this.leafFallback(f, E);
          } else {
            var rt = this.parser.schema.marks[g.mark];
            E = E.concat(rt.create(g.attrs));
          }
          var ot = this.top;
          if (Te && Te.isLeaf)
            this.findInside(f);
          else if (B)
            this.addElement(f, E, B);
          else if (g.getContent)
            this.findInside(f), g.getContent(f, this.parser.schema).forEach(function(Ot) {
              return ee.insertNode(Ot, E, !1);
            });
          else {
            var pt = f;
            if (typeof g.contentElement == "string")
              pt = f.querySelector(g.contentElement);
            else if (typeof g.contentElement == "function")
              pt = g.contentElement(f);
            else if (g.contentElement)
              pt = g.contentElement;
            this.findAround(f, pt, !0), this.addAll(pt, E), this.findAround(f, pt, !1);
          }
          if (ce && this.sync(ot))
            this.open--;
        }
      }, {
        key: "addAll",
        value: function(f, g, E, B) {
          var ee = E || 0;
          for (var ce = E ? f.childNodes[E] : f.firstChild, Te = B == null ? null : f.childNodes[B];ce != Te; ce = ce.nextSibling, ++ee)
            this.findAtPoint(f, ee), this.addDOM(ce, g);
          this.findAtPoint(f, ee);
        }
      }, {
        key: "findPlace",
        value: function(f, g, E) {
          var B, ee;
          for (var ce = this.open, Te = 0;ce >= 0; ce--) {
            var qe = this.nodes[ce], rt = qe.findWrapping(f);
            if (rt && (!B || B.length > rt.length + Te)) {
              if (B = rt, ee = qe, !rt.length)
                break;
            }
            if (qe.solid) {
              if (E)
                break;
              Te += 2;
            }
          }
          if (!B)
            return null;
          this.sync(ee);
          for (var ot = 0;ot < B.length; ot++)
            g = this.enterInner(B[ot], null, g, !1);
          return g;
        }
      }, {
        key: "insertNode",
        value: function(f, g, E) {
          if (f.isInline && this.needsBlock && !this.top.type) {
            var B = this.textblockFromContext();
            if (B)
              g = this.enterInner(B, null, g);
          }
          var ee = this.findPlace(f, g, E);
          if (ee) {
            this.closeExtra();
            var ce = this.top;
            if (ce.match)
              ce.match = ce.match.matchType(f.type);
            var Te = xe.none, qe = r(ee.concat(f.marks)), rt;
            try {
              for (qe.s();!(rt = qe.n()).done; ) {
                var ot = rt.value;
                if (ce.type ? ce.type.allowsMarkType(ot.type) : tt(ot.type, f.type))
                  Te = ot.addToSet(Te);
              }
            } catch (pt) {
              qe.e(pt);
            } finally {
              qe.f();
            }
            return ce.content.push(f.mark(Te)), !0;
          }
          return !1;
        }
      }, {
        key: "enter",
        value: function(f, g, E, B) {
          var ee = this.findPlace(f.create(g), E, !1);
          if (ee)
            ee = this.enterInner(f, g, E, !0, B);
          return ee;
        }
      }, {
        key: "enterInner",
        value: function(f, g, E) {
          var B = arguments.length > 3 && arguments[3] !== void 0 ? arguments[3] : !1, ee = arguments.length > 4 ? arguments[4] : void 0;
          this.closeExtra();
          var ce = this.top;
          ce.match = ce.match && ce.match.matchType(f);
          var Te = C(f, ee, ce.options);
          if (ce.options & A && ce.content.length == 0)
            Te |= A;
          var qe = xe.none;
          return E = E.filter(function(rt) {
            if (ce.type ? ce.type.allowsMarkType(rt.type) : tt(rt.type, f))
              return qe = rt.addToSet(qe), !1;
            return !0;
          }), this.nodes.push(new D(f, g, qe, B, null, Te)), this.open++, E;
        }
      }, {
        key: "closeExtra",
        value: function() {
          var f = arguments.length > 0 && arguments[0] !== void 0 ? arguments[0] : !1, g = this.nodes.length - 1;
          if (g > this.open) {
            for (;g > this.open; g--)
              this.nodes[g - 1].content.push(this.nodes[g].finish(f));
            this.nodes.length = this.open + 1;
          }
        }
      }, {
        key: "finish",
        value: function() {
          return this.open = 0, this.closeExtra(this.isOpen), this.nodes[0].finish(!!(this.isOpen || this.options.topOpen));
        }
      }, {
        key: "sync",
        value: function(f) {
          for (var g = this.open;g >= 0; g--)
            if (this.nodes[g] == f)
              return this.open = g, !0;
            else if (this.localPreserveWS)
              this.nodes[g].options |= G;
          return !1;
        }
      }, {
        key: "currentPos",
        get: function() {
          this.closeExtra();
          var f = 0;
          for (var g = this.open;g >= 0; g--) {
            var E = this.nodes[g].content;
            for (var B = E.length - 1;B >= 0; B--)
              f += E[B].nodeSize;
            if (g)
              f++;
          }
          return f;
        }
      }, {
        key: "findAtPoint",
        value: function(f, g) {
          if (this.find) {
            for (var E = 0;E < this.find.length; E++)
              if (this.find[E].node == f && this.find[E].offset == g)
                this.find[E].pos = this.currentPos;
          }
        }
      }, {
        key: "findInside",
        value: function(f) {
          if (this.find) {
            for (var g = 0;g < this.find.length; g++)
              if (this.find[g].pos == null && f.nodeType == 1 && f.contains(this.find[g].node))
                this.find[g].pos = this.currentPos;
          }
        }
      }, {
        key: "findAround",
        value: function(f, g, E) {
          if (f != g && this.find) {
            for (var B = 0;B < this.find.length; B++)
              if (this.find[B].pos == null && f.nodeType == 1 && f.contains(this.find[B].node)) {
                var ee = g.compareDocumentPosition(this.find[B].node);
                if (ee & (E ? 2 : 4))
                  this.find[B].pos = this.currentPos;
              }
          }
        }
      }, {
        key: "findInText",
        value: function(f) {
          if (this.find) {
            for (var g = 0;g < this.find.length; g++)
              if (this.find[g].node == f)
                this.find[g].pos = this.currentPos - (f.nodeValue.length - this.find[g].offset);
          }
        }
      }, {
        key: "matchesContext",
        value: function(f) {
          var g = this;
          if (f.indexOf("|") > -1)
            return f.split(/\s*\|\s*/).some(this.matchesContext, this);
          var E = f.split("/"), B = this.options.context, ee = !this.isOpen && (!B || B.parent.type == this.nodes[0].type), ce = -(B ? B.depth + 1 : 0) + (ee ? 0 : 1), Te = function qe(rt, ot) {
            for (;rt >= 0; rt--) {
              var pt = E[rt];
              if (pt == "") {
                if (rt == E.length - 1 || rt == 0)
                  continue;
                for (;ot >= ce; ot--)
                  if (qe(rt - 1, ot))
                    return !0;
                return !1;
              } else {
                var Ot = ot > 0 || ot == 0 && ee ? g.nodes[ot].type : B && ot >= ce ? B.node(ot - ce).type : null;
                if (!Ot || Ot.name != pt && !Ot.isInGroup(pt))
                  return !1;
                ot--;
              }
            }
            return !0;
          };
          return Te(E.length - 1, this.open);
        }
      }, {
        key: "textblockFromContext",
        value: function() {
          var f = this.options.context;
          if (f)
            for (var g = f.depth;g >= 0; g--) {
              var E = f.node(g).contentMatchAt(f.indexAfter(g)).defaultType;
              if (E && E.isTextblock && E.defaultAttrs)
                return E;
            }
          for (var B in this.parser.schema.nodes) {
            var ee = this.parser.schema.nodes[B];
            if (ee.isTextblock && ee.defaultAttrs)
              return ee;
          }
        }
      }]), R;
    }();
    function fe(R) {
      for (var x = R.firstChild, f = null;x; x = x.nextSibling) {
        var g = x.nodeType == 1 ? x.nodeName.toLowerCase() : null;
        if (g && mn.hasOwnProperty(g) && f)
          f.appendChild(x), x = f;
        else if (g == "li")
          f = x;
        else if (g)
          f = null;
      }
    }
    function je(R, x) {
      return (R.matches || R.msMatchesSelector || R.webkitMatchesSelector || R.mozMatchesSelector).call(R, x);
    }
    function Ye(R) {
      var x = {};
      for (var f in R)
        x[f] = R[f];
      return x;
    }
    function tt(R, x) {
      var f = x.schema.nodes, g = function() {
        var ce = f[B];
        if (!ce.allowsMarkType(R))
          return 0;
        var Te = [], qe = function rt(ot) {
          Te.push(ot);
          for (var pt = 0;pt < ot.edgeCount; pt++) {
            var Ot = ot.edge(pt), { type: Gt, next: cn } = Ot;
            if (Gt == x)
              return !0;
            if (Te.indexOf(cn) < 0 && rt(cn))
              return !0;
          }
        };
        if (qe(ce.contentMatch))
          return {
            v: !0
          };
      }, E;
      for (var B in f) {
        if (E = g(), E === 0)
          continue;
        if (E)
          return E.v;
      }
    }
    var dt = function() {
      function R(x, f) {
        F(this, R), this.nodes = x, this.marks = f;
      }
      return Q(R, [{
        key: "serializeFragment",
        value: function(f) {
          var g = this, E = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : {}, B = arguments.length > 2 ? arguments[2] : void 0;
          if (!B)
            B = ht(E).createDocumentFragment();
          var ee = B, ce = [];
          return f.forEach(function(Te) {
            if (ce.length || Te.marks.length) {
              var qe = 0, rt = 0;
              while (qe < ce.length && rt < Te.marks.length) {
                var ot = Te.marks[rt];
                if (!g.marks[ot.type.name]) {
                  rt++;
                  continue;
                }
                if (!ot.eq(ce[qe][0]) || ot.type.spec.spanning === !1)
                  break;
                qe++, rt++;
              }
              while (qe < ce.length)
                ee = ce.pop()[1];
              while (rt < Te.marks.length) {
                var pt = Te.marks[rt++], Ot = g.serializeMark(pt, Te.isInline, E);
                if (Ot)
                  ce.push([pt, ee]), ee.appendChild(Ot.dom), ee = Ot.contentDOM || Ot.dom;
              }
            }
            ee.appendChild(g.serializeNodeInner(Te, E));
          }), B;
        }
      }, {
        key: "serializeNodeInner",
        value: function(f, g) {
          if (f.isText)
            return ht(g).createTextNode(f.text);
          var E = Vt(ht(g), this.nodes[f.type.name](f), null, f.attrs), { dom: B, contentDOM: ee } = E;
          if (ee) {
            if (f.isLeaf)
              throw RangeError("Content hole not allowed in a leaf node spec");
            this.serializeFragment(f.content, g, ee);
          }
          return B;
        }
      }, {
        key: "serializeNode",
        value: function(f) {
          var g = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : {}, E = this.serializeNodeInner(f, g);
          for (var B = f.marks.length - 1;B >= 0; B--) {
            var ee = this.serializeMark(f.marks[B], f.isInline, g);
            if (ee)
              (ee.contentDOM || ee.dom).appendChild(E), E = ee.dom;
          }
          return E;
        }
      }, {
        key: "serializeMark",
        value: function(f, g) {
          var E = arguments.length > 2 && arguments[2] !== void 0 ? arguments[2] : {}, B = this.marks[f.type.name];
          return B && Vt(ht(E), B(f, g), null, f.attrs);
        }
      }], [{
        key: "renderSpec",
        value: function(f, g) {
          var E = arguments.length > 2 && arguments[2] !== void 0 ? arguments[2] : null, B = arguments.length > 3 ? arguments[3] : void 0;
          if (typeof g == "string")
            return {
              dom: f.createTextNode(g)
            };
          return Vt(f, g, E, B);
        }
      }, {
        key: "fromSchema",
        value: function(f) {
          return f.cached.domSerializer || (f.cached.domSerializer = new R(this.nodesFromSchema(f), this.marksFromSchema(f)));
        }
      }, {
        key: "nodesFromSchema",
        value: function(f) {
          var g = xt(f.nodes);
          if (!g.text)
            g.text = function(E) {
              return E.text;
            };
          return g;
        }
      }, {
        key: "marksFromSchema",
        value: function(f) {
          return xt(f.marks);
        }
      }]), R;
    }();
    function xt(R) {
      var x = {};
      for (var f in R) {
        var g = R[f].spec.toDOM;
        if (g)
          x[f] = g;
      }
      return x;
    }
    function ht(R) {
      return R.document || window.document;
    }
    var At = /* @__PURE__ */ new WeakMap;
    function It(R) {
      var x = At.get(R);
      if (x === void 0)
        At.set(R, x = wt(R));
      return x;
    }
    function wt(R) {
      var x = null;
      function f(g) {
        if (g && q(g) == "object")
          if (Array.isArray(g))
            if (typeof g[0] == "string") {
              if (!x)
                x = [];
              x.push(g);
            } else
              for (var E = 0;E < g.length; E++)
                f(g[E]);
          else
            for (var B in g)
              f(g[B]);
      }
      return f(R), x;
    }
    function Vt(R, x, f, g) {
      if (x.nodeType == 1)
        return {
          dom: x
        };
      if (x.dom && x.dom.nodeType == 1)
        return x;
      var E = x[0], B;
      if (typeof E != "string")
        throw RangeError("Invalid array passed to renderSpec");
      if (g && (B = It(g)) && B.indexOf(x) > -1)
        throw RangeError("Using an array from an attribute object as a DOM spec. This may be an attempted cross site scripting attack.");
      var ee = E.indexOf(" ");
      if (ee > 0)
        f = E.slice(0, ee), E = E.slice(ee + 1);
      var ce, Te = f ? R.createElementNS(f, E) : R.createElement(E), qe = x[1], rt = 1;
      if (qe && q(qe) == "object" && qe.nodeType == null && !Array.isArray(qe)) {
        rt = 2;
        for (var ot in qe)
          if (qe[ot] != null) {
            var pt = ot.indexOf(" ");
            if (pt > 0)
              Te.setAttributeNS(ot.slice(0, pt), ot.slice(pt + 1), qe[ot]);
            else if (ot == "style" && Te.style)
              Te.style.cssText = qe[ot];
            else
              Te.setAttribute(ot, qe[ot]);
          }
      }
      for (var Ot = rt;Ot < x.length; Ot++) {
        var Gt = x[Ot];
        if (Gt === 0) {
          if (Ot < x.length - 1 || Ot > rt)
            throw RangeError("Content hole must be the only child of its parent node");
          return {
            dom: Te,
            contentDOM: Te
          };
        } else if (typeof Gt == "string")
          Te.appendChild(R.createTextNode(Gt));
        else {
          var cn = Vt(R, Gt, f, g), { dom: Bn, contentDOM: Zn } = cn;
          if (Te.appendChild(Bn), Zn) {
            if (ce)
              throw RangeError("Multiple content holes");
            ce = Zn;
          }
        }
      }
      return {
        dom: Te,
        contentDOM: ce
      };
    }
    t.ContentMatch = Ge, t.DOMParser = Qn, t.DOMSerializer = dt, t.Fragment = ne, t.Mark = xe, t.MarkType = Ut, t.Node = se, t.NodeRange = Z, t.NodeType = Qt, t.ReplaceError = ye, t.ResolvedPos = X, t.Schema = pn, t.Slice = me;
  };
  xn["prosemirror-transform"] = function(e, t, n) {
    function r(G) {
      var U = typeof Map === "function" ? /* @__PURE__ */ new Map : void 0;
      return r = function(C) {
        if (C === null || !c(C))
          return C;
        if (typeof C !== "function")
          throw TypeError("Super expression must either be null or a function");
        if (typeof U < "u") {
          if (U.has(C))
            return U.get(C);
          U.set(C, D);
        }
        function D() {
          return s(C, arguments, T(this).constructor);
        }
        return D.prototype = Object.create(C.prototype, { constructor: { value: D, enumerable: !1, writable: !0, configurable: !0 } }), d(D, C);
      }, r(G);
    }
    function s(G, U, A) {
      if (M())
        s = Reflect.construct.bind();
      else
        s = function(D, z, fe) {
          var je = [null];
          je.push.apply(je, z);
          var Ye = Function.bind.apply(D, je), tt = new Ye;
          if (fe)
            d(tt, fe.prototype);
          return tt;
        };
      return s.apply(null, arguments);
    }
    function c(G) {
      try {
        return Function.toString.call(G).indexOf("[native code]") !== -1;
      } catch (U) {
        return typeof G === "function";
      }
    }
    function h(G, U) {
      if (typeof U !== "function" && U !== null)
        throw TypeError("Super expression must either be null or a function");
      if (G.prototype = Object.create(U && U.prototype, { constructor: { value: G, writable: !0, configurable: !0 } }), Object.defineProperty(G, "prototype", { writable: !1 }), U)
        d(G, U);
    }
    function d(G, U) {
      return d = Object.setPrototypeOf ? Object.setPrototypeOf.bind() : function(C, D) {
        return C.__proto__ = D, C;
      }, d(G, U);
    }
    function p(G) {
      var U = M();
      return function() {
        var C = T(G), D;
        if (U) {
          var z = T(this).constructor;
          D = Reflect.construct(C, arguments, z);
        } else
          D = C.apply(this, arguments);
        return y(this, D);
      };
    }
    function y(G, U) {
      if (U && (P(U) === "object" || typeof U === "function"))
        return U;
      else if (U !== void 0)
        throw TypeError("Derived constructors may only return object or undefined");
      return v(G);
    }
    function v(G) {
      if (G === void 0)
        throw ReferenceError("this hasn't been initialised - super() hasn't been called");
      return G;
    }
    function M() {
      if (typeof Reflect > "u" || !Reflect.construct)
        return !1;
      if (Reflect.construct.sham)
        return !1;
      if (typeof Proxy === "function")
        return !0;
      try {
        return Boolean.prototype.valueOf.call(Reflect.construct(Boolean, [], function() {})), !0;
      } catch (G) {
        return !1;
      }
    }
    function T(G) {
      return T = Object.setPrototypeOf ? Object.getPrototypeOf.bind() : function(A) {
        return A.__proto__ || Object.getPrototypeOf(A);
      }, T(G);
    }
    function P(G) {
      return P = typeof Symbol == "function" && typeof Symbol.iterator == "symbol" ? function(U) {
        return typeof U;
      } : function(U) {
        return U && typeof Symbol == "function" && U.constructor === Symbol && U !== Symbol.prototype ? "symbol" : typeof U;
      }, P(G);
    }
    function I(G, U) {
      if (!(G instanceof U))
        throw TypeError("Cannot call a class as a function");
    }
    function Y(G, U) {
      for (var A = 0;A < U.length; A++) {
        var C = U[A];
        if (C.enumerable = C.enumerable || !1, C.configurable = !0, "value" in C)
          C.writable = !0;
        Object.defineProperty(G, V(C.key), C);
      }
    }
    function ve(G, U, A) {
      if (U)
        Y(G.prototype, U);
      if (A)
        Y(G, A);
      return Object.defineProperty(G, "prototype", { writable: !1 }), G;
    }
    function V(G) {
      var U = q(G, "string");
      return P(U) === "symbol" ? U : String(U);
    }
    function q(G, U) {
      if (P(G) !== "object" || G === null)
        return G;
      var A = G[Symbol.toPrimitive];
      if (A !== void 0) {
        var C = A.call(G, U || "default");
        if (P(C) !== "object")
          return C;
        throw TypeError("@@toPrimitive must return a primitive value.");
      }
      return (U === "string" ? String : Number)(G);
    }
    var F = n("prosemirror-model"), H = 65535, Q = Math.pow(2, 16);
    function le(G, U) {
      return G + U * Q;
    }
    function Ce(G) {
      return G & H;
    }
    function Qe(G) {
      return (G - (G & H)) / Q;
    }
    var He = 1, Be = 2, We = 4, Oe = 8, ne = function() {
      function G(U, A, C) {
        I(this, G), this.pos = U, this.delInfo = A, this.recover = C;
      }
      return ve(G, [{
        key: "deleted",
        get: function() {
          return (this.delInfo & Oe) > 0;
        }
      }, {
        key: "deletedBefore",
        get: function() {
          return (this.delInfo & (He | We)) > 0;
        }
      }, {
        key: "deletedAfter",
        get: function() {
          return (this.delInfo & (Be | We)) > 0;
        }
      }, {
        key: "deletedAcross",
        get: function() {
          return (this.delInfo & We) > 0;
        }
      }]), G;
    }(), Ne = function() {
      function G(U) {
        var A = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : !1;
        if (I(this, G), this.ranges = U, this.inverted = A, !U.length && G.empty)
          return G.empty;
      }
      return ve(G, [{
        key: "recover",
        value: function(A) {
          var C = 0, D = Ce(A);
          if (!this.inverted)
            for (var z = 0;z < D; z++)
              C += this.ranges[z * 3 + 2] - this.ranges[z * 3 + 1];
          return this.ranges[D * 3] + C + Qe(A);
        }
      }, {
        key: "mapResult",
        value: function(A) {
          var C = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : 1;
          return this._map(A, C, !1);
        }
      }, {
        key: "map",
        value: function(A) {
          var C = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : 1;
          return this._map(A, C, !0);
        }
      }, {
        key: "_map",
        value: function(A, C, D) {
          var z = 0, fe = this.inverted ? 2 : 1, je = this.inverted ? 1 : 2;
          for (var Ye = 0;Ye < this.ranges.length; Ye += 3) {
            var tt = this.ranges[Ye] - (this.inverted ? z : 0);
            if (tt > A)
              break;
            var dt = this.ranges[Ye + fe], xt = this.ranges[Ye + je], ht = tt + dt;
            if (A <= ht) {
              var At = !dt ? C : A == tt ? -1 : A == ht ? 1 : C, It = tt + z + (At < 0 ? 0 : xt);
              if (D)
                return It;
              var wt = A == (C < 0 ? tt : ht) ? null : le(Ye / 3, A - tt), Vt = 0;
              if (dt) {
                if (Vt |= A == tt ? Be : A == ht ? He : We, C < 0 ? A != tt : A != ht)
                  Vt |= Oe;
              }
              return new ne(It, Vt, wt);
            }
            z += xt - dt;
          }
          return D ? A + z : new ne(A + z, 0, null);
        }
      }, {
        key: "touches",
        value: function(A, C) {
          var D = 0, z = Ce(C), fe = this.inverted ? 2 : 1, je = this.inverted ? 1 : 2;
          for (var Ye = 0;Ye < this.ranges.length; Ye += 3) {
            var tt = this.ranges[Ye] - (this.inverted ? D : 0);
            if (tt > A)
              break;
            var dt = this.ranges[Ye + fe], xt = tt + dt;
            if (A <= xt && Ye == z * 3)
              return !0;
            D += this.ranges[Ye + je] - dt;
          }
          return !1;
        }
      }, {
        key: "forEach",
        value: function(A) {
          var C = this.inverted ? 2 : 1, D = this.inverted ? 1 : 2;
          for (var z = 0, fe = 0;z < this.ranges.length; z += 3) {
            var je = this.ranges[z], Ye = je - (this.inverted ? fe : 0), tt = je + (this.inverted ? 0 : fe), dt = this.ranges[z + C], xt = this.ranges[z + D];
            A(Ye, Ye + dt, tt, tt + xt), fe += xt - dt;
          }
        }
      }, {
        key: "invert",
        value: function() {
          return new G(this.ranges, !this.inverted);
        }
      }, {
        key: "toString",
        value: function() {
          return (this.inverted ? "-" : "") + JSON.stringify(this.ranges);
        }
      }], [{
        key: "offset",
        value: function(A) {
          return A == 0 ? G.empty : new G(A < 0 ? [0, -A, 0] : [0, 0, A]);
        }
      }]), G;
    }();
    Ne.empty = new Ne([]);
    var he = function() {
      function G(U, A) {
        var C = arguments.length > 2 && arguments[2] !== void 0 ? arguments[2] : 0, D = arguments.length > 3 && arguments[3] !== void 0 ? arguments[3] : U ? U.length : 0;
        I(this, G), this.mirror = A, this.from = C, this.to = D, this._maps = U || [], this.ownData = !(U || A);
      }
      return ve(G, [{
        key: "maps",
        get: function() {
          return this._maps;
        }
      }, {
        key: "slice",
        value: function() {
          var A = arguments.length > 0 && arguments[0] !== void 0 ? arguments[0] : 0, C = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : this.maps.length;
          return new G(this._maps, this.mirror, A, C);
        }
      }, {
        key: "appendMap",
        value: function(A, C) {
          if (!this.ownData)
            this._maps = this._maps.slice(), this.mirror = this.mirror && this.mirror.slice(), this.ownData = !0;
          if (this.to = this._maps.push(A), C != null)
            this.setMirror(this._maps.length - 1, C);
        }
      }, {
        key: "appendMapping",
        value: function(A) {
          for (var C = 0, D = this._maps.length;C < A._maps.length; C++) {
            var z = A.getMirror(C);
            this.appendMap(A._maps[C], z != null && z < C ? D + z : void 0);
          }
        }
      }, {
        key: "getMirror",
        value: function(A) {
          if (this.mirror) {
            for (var C = 0;C < this.mirror.length; C++)
              if (this.mirror[C] == A)
                return this.mirror[C + (C % 2 ? -1 : 1)];
          }
        }
      }, {
        key: "setMirror",
        value: function(A, C) {
          if (!this.mirror)
            this.mirror = [];
          this.mirror.push(A, C);
        }
      }, {
        key: "appendMappingInverted",
        value: function(A) {
          for (var C = A.maps.length - 1, D = this._maps.length + A._maps.length;C >= 0; C--) {
            var z = A.getMirror(C);
            this.appendMap(A._maps[C].invert(), z != null && z > C ? D - z - 1 : void 0);
          }
        }
      }, {
        key: "invert",
        value: function() {
          var A = new G;
          return A.appendMappingInverted(this), A;
        }
      }, {
        key: "map",
        value: function(A) {
          var C = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : 1;
          if (this.mirror)
            return this._map(A, C, !0);
          for (var D = this.from;D < this.to; D++)
            A = this._maps[D].map(A, C);
          return A;
        }
      }, {
        key: "mapResult",
        value: function(A) {
          var C = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : 1;
          return this._map(A, C, !1);
        }
      }, {
        key: "_map",
        value: function(A, C, D) {
          var z = 0;
          for (var fe = this.from;fe < this.to; fe++) {
            var je = this._maps[fe], Ye = je.mapResult(A, C);
            if (Ye.recover != null) {
              var tt = this.getMirror(fe);
              if (tt != null && tt > fe && tt < this.to) {
                fe = tt, A = this._maps[tt].recover(Ye.recover);
                continue;
              }
            }
            z |= Ye.delInfo, A = Ye.pos;
          }
          return D ? A : new ne(A, z, null);
        }
      }]), G;
    }(), pe = Object.create(null), xe = function() {
      function G() {
        I(this, G);
      }
      return ve(G, [{
        key: "getMap",
        value: function() {
          return Ne.empty;
        }
      }, {
        key: "merge",
        value: function(A) {
          return null;
        }
      }], [{
        key: "fromJSON",
        value: function(A, C) {
          if (!C || !C.stepType)
            throw RangeError("Invalid input for Step.fromJSON");
          var D = pe[C.stepType];
          if (!D)
            throw RangeError("No step type ".concat(C.stepType, " defined"));
          return D.fromJSON(A, C);
        }
      }, {
        key: "jsonID",
        value: function(A, C) {
          if (A in pe)
            throw RangeError("Duplicate use of step JSON ID " + A);
          return pe[A] = C, C.prototype.jsonID = A, C;
        }
      }]), G;
    }(), ye = function() {
      function G(U, A) {
        I(this, G), this.doc = U, this.failed = A;
      }
      return ve(G, null, [{
        key: "ok",
        value: function(A) {
          return new G(A, null);
        }
      }, {
        key: "fail",
        value: function(A) {
          return new G(null, A);
        }
      }, {
        key: "fromReplace",
        value: function(A, C, D, z) {
          try {
            return G.ok(A.replace(C, D, z));
          } catch (fe) {
            if (fe instanceof F.ReplaceError)
              return G.fail(fe.message);
            throw fe;
          }
        }
      }]), G;
    }();
    function me(G, U, A) {
      var C = [];
      for (var D = 0;D < G.childCount; D++) {
        var z = G.child(D);
        if (z.content.size)
          z = z.copy(me(z.content, U, z));
        if (z.isInline)
          z = U(z, A, D);
        C.push(z);
      }
      return F.Fragment.fromArray(C);
    }
    var et = function(G) {
      h(A, G);
      var U = p(A);
      function A(C, D, z) {
        var fe;
        return I(this, A), fe = U.call(this), fe.from = C, fe.to = D, fe.mark = z, fe;
      }
      return ve(A, [{
        key: "apply",
        value: function(D) {
          var z = this, fe = D.slice(this.from, this.to), je = D.resolve(this.from), Ye = je.node(je.sharedDepth(this.to)), tt = new F.Slice(me(fe.content, function(dt, xt) {
            if (!dt.isAtom || !xt.type.allowsMarkType(z.mark.type))
              return dt;
            return dt.mark(z.mark.addToSet(dt.marks));
          }, Ye), fe.openStart, fe.openEnd);
          return ye.fromReplace(D, this.from, this.to, tt);
        }
      }, {
        key: "invert",
        value: function() {
          return new Ve(this.from, this.to, this.mark);
        }
      }, {
        key: "map",
        value: function(D) {
          var z = D.mapResult(this.from, 1), fe = D.mapResult(this.to, -1);
          if (z.deleted && fe.deleted || z.pos >= fe.pos)
            return null;
          return new A(z.pos, fe.pos, this.mark);
        }
      }, {
        key: "merge",
        value: function(D) {
          if (D instanceof A && D.mark.eq(this.mark) && this.from <= D.to && this.to >= D.from)
            return new A(Math.min(this.from, D.from), Math.max(this.to, D.to), this.mark);
          return null;
        }
      }, {
        key: "toJSON",
        value: function() {
          return {
            stepType: "addMark",
            mark: this.mark.toJSON(),
            from: this.from,
            to: this.to
          };
        }
      }], [{
        key: "fromJSON",
        value: function(D, z) {
          if (typeof z.from != "number" || typeof z.to != "number")
            throw RangeError("Invalid input for AddMarkStep.fromJSON");
          return new A(z.from, z.to, D.markFromJSON(z.mark));
        }
      }]), A;
    }(xe);
    xe.jsonID("addMark", et);
    var Ve = function(G) {
      h(A, G);
      var U = p(A);
      function A(C, D, z) {
        var fe;
        return I(this, A), fe = U.call(this), fe.from = C, fe.to = D, fe.mark = z, fe;
      }
      return ve(A, [{
        key: "apply",
        value: function(D) {
          var z = this, fe = D.slice(this.from, this.to), je = new F.Slice(me(fe.content, function(Ye) {
            return Ye.mark(z.mark.removeFromSet(Ye.marks));
          }, D), fe.openStart, fe.openEnd);
          return ye.fromReplace(D, this.from, this.to, je);
        }
      }, {
        key: "invert",
        value: function() {
          return new et(this.from, this.to, this.mark);
        }
      }, {
        key: "map",
        value: function(D) {
          var z = D.mapResult(this.from, 1), fe = D.mapResult(this.to, -1);
          if (z.deleted && fe.deleted || z.pos >= fe.pos)
            return null;
          return new A(z.pos, fe.pos, this.mark);
        }
      }, {
        key: "merge",
        value: function(D) {
          if (D instanceof A && D.mark.eq(this.mark) && this.from <= D.to && this.to >= D.from)
            return new A(Math.min(this.from, D.from), Math.max(this.to, D.to), this.mark);
          return null;
        }
      }, {
        key: "toJSON",
        value: function() {
          return {
            stepType: "removeMark",
            mark: this.mark.toJSON(),
            from: this.from,
            to: this.to
          };
        }
      }], [{
        key: "fromJSON",
        value: function(D, z) {
          if (typeof z.from != "number" || typeof z.to != "number")
            throw RangeError("Invalid input for RemoveMarkStep.fromJSON");
          return new A(z.from, z.to, D.markFromJSON(z.mark));
        }
      }]), A;
    }(xe);
    xe.jsonID("removeMark", Ve);
    var J = function(G) {
      h(A, G);
      var U = p(A);
      function A(C, D) {
        var z;
        return I(this, A), z = U.call(this), z.pos = C, z.mark = D, z;
      }
      return ve(A, [{
        key: "apply",
        value: function(D) {
          var z = D.nodeAt(this.pos);
          if (!z)
            return ye.fail("No node at mark step's position");
          var fe = z.type.create(z.attrs, null, this.mark.addToSet(z.marks));
          return ye.fromReplace(D, this.pos, this.pos + 1, new F.Slice(F.Fragment.from(fe), 0, z.isLeaf ? 0 : 1));
        }
      }, {
        key: "invert",
        value: function(D) {
          var z = D.nodeAt(this.pos);
          if (z) {
            var fe = this.mark.addToSet(z.marks);
            if (fe.length == z.marks.length) {
              for (var je = 0;je < z.marks.length; je++)
                if (!z.marks[je].isInSet(fe))
                  return new A(this.pos, z.marks[je]);
              return new A(this.pos, this.mark);
            }
          }
          return new ge(this.pos, this.mark);
        }
      }, {
        key: "map",
        value: function(D) {
          var z = D.mapResult(this.pos, 1);
          return z.deletedAfter ? null : new A(z.pos, this.mark);
        }
      }, {
        key: "toJSON",
        value: function() {
          return {
            stepType: "addNodeMark",
            pos: this.pos,
            mark: this.mark.toJSON()
          };
        }
      }], [{
        key: "fromJSON",
        value: function(D, z) {
          if (typeof z.pos != "number")
            throw RangeError("Invalid input for AddNodeMarkStep.fromJSON");
          return new A(z.pos, D.markFromJSON(z.mark));
        }
      }]), A;
    }(xe);
    xe.jsonID("addNodeMark", J);
    var ge = function(G) {
      h(A, G);
      var U = p(A);
      function A(C, D) {
        var z;
        return I(this, A), z = U.call(this), z.pos = C, z.mark = D, z;
      }
      return ve(A, [{
        key: "apply",
        value: function(D) {
          var z = D.nodeAt(this.pos);
          if (!z)
            return ye.fail("No node at mark step's position");
          var fe = z.type.create(z.attrs, null, this.mark.removeFromSet(z.marks));
          return ye.fromReplace(D, this.pos, this.pos + 1, new F.Slice(F.Fragment.from(fe), 0, z.isLeaf ? 0 : 1));
        }
      }, {
        key: "invert",
        value: function(D) {
          var z = D.nodeAt(this.pos);
          if (!z || !this.mark.isInSet(z.marks))
            return this;
          return new J(this.pos, this.mark);
        }
      }, {
        key: "map",
        value: function(D) {
          var z = D.mapResult(this.pos, 1);
          return z.deletedAfter ? null : new A(z.pos, this.mark);
        }
      }, {
        key: "toJSON",
        value: function() {
          return {
            stepType: "removeNodeMark",
            pos: this.pos,
            mark: this.mark.toJSON()
          };
        }
      }], [{
        key: "fromJSON",
        value: function(D, z) {
          if (typeof z.pos != "number")
            throw RangeError("Invalid input for RemoveNodeMarkStep.fromJSON");
          return new A(z.pos, D.markFromJSON(z.mark));
        }
      }]), A;
    }(xe);
    xe.jsonID("removeNodeMark", ge);
    var Me = function(G) {
      h(A, G);
      var U = p(A);
      function A(C, D, z) {
        var fe, je = arguments.length > 3 && arguments[3] !== void 0 ? arguments[3] : !1;
        return I(this, A), fe = U.call(this), fe.from = C, fe.to = D, fe.slice = z, fe.structure = je, fe;
      }
      return ve(A, [{
        key: "apply",
        value: function(D) {
          if (this.structure && Fe(D, this.from, this.to))
            return ye.fail("Structure replace would overwrite content");
          return ye.fromReplace(D, this.from, this.to, this.slice);
        }
      }, {
        key: "getMap",
        value: function() {
          return new Ne([this.from, this.to - this.from, this.slice.size]);
        }
      }, {
        key: "invert",
        value: function(D) {
          return new A(this.from, this.from + this.slice.size, D.slice(this.from, this.to));
        }
      }, {
        key: "map",
        value: function(D) {
          var z = D.mapResult(this.to, -1), fe = this.from == this.to && A.MAP_BIAS < 0 ? z : D.mapResult(this.from, 1);
          if (fe.deletedAcross && z.deletedAcross)
            return null;
          return new A(fe.pos, Math.max(fe.pos, z.pos), this.slice, this.structure);
        }
      }, {
        key: "merge",
        value: function(D) {
          if (!(D instanceof A) || D.structure || this.structure)
            return null;
          if (this.from + this.slice.size == D.from && !this.slice.openEnd && !D.slice.openStart) {
            var z = this.slice.size + D.slice.size == 0 ? F.Slice.empty : new F.Slice(this.slice.content.append(D.slice.content), this.slice.openStart, D.slice.openEnd);
            return new A(this.from, this.to + (D.to - D.from), z, this.structure);
          } else if (D.to == this.from && !this.slice.openStart && !D.slice.openEnd) {
            var fe = this.slice.size + D.slice.size == 0 ? F.Slice.empty : new F.Slice(D.slice.content.append(this.slice.content), D.slice.openStart, this.slice.openEnd);
            return new A(D.from, this.to, fe, this.structure);
          } else
            return null;
        }
      }, {
        key: "toJSON",
        value: function() {
          var D = {
            stepType: "replace",
            from: this.from,
            to: this.to
          };
          if (this.slice.size)
            D.slice = this.slice.toJSON();
          if (this.structure)
            D.structure = !0;
          return D;
        }
      }], [{
        key: "fromJSON",
        value: function(D, z) {
          if (typeof z.from != "number" || typeof z.to != "number")
            throw RangeError("Invalid input for ReplaceStep.fromJSON");
          return new A(z.from, z.to, F.Slice.fromJSON(D, z.slice), !!z.structure);
        }
      }]), A;
    }(xe);
    Me.MAP_BIAS = 1, xe.jsonID("replace", Me);
    var Re = function(G) {
      h(A, G);
      var U = p(A);
      function A(C, D, z, fe, je, Ye) {
        var tt, dt = arguments.length > 6 && arguments[6] !== void 0 ? arguments[6] : !1;
        return I(this, A), tt = U.call(this), tt.from = C, tt.to = D, tt.gapFrom = z, tt.gapTo = fe, tt.slice = je, tt.insert = Ye, tt.structure = dt, tt;
      }
      return ve(A, [{
        key: "apply",
        value: function(D) {
          if (this.structure && (Fe(D, this.from, this.gapFrom) || Fe(D, this.gapTo, this.to)))
            return ye.fail("Structure gap-replace would overwrite content");
          var z = D.slice(this.gapFrom, this.gapTo);
          if (z.openStart || z.openEnd)
            return ye.fail("Gap is not a flat range");
          var fe = this.slice.insertAt(this.insert, z.content);
          if (!fe)
            return ye.fail("Content does not fit in gap");
          return ye.fromReplace(D, this.from, this.to, fe);
        }
      }, {
        key: "getMap",
        value: function() {
          return new Ne([this.from, this.gapFrom - this.from, this.insert, this.gapTo, this.to - this.gapTo, this.slice.size - this.insert]);
        }
      }, {
        key: "invert",
        value: function(D) {
          var z = this.gapTo - this.gapFrom;
          return new A(this.from, this.from + this.slice.size + z, this.from + this.insert, this.from + this.insert + z, D.slice(this.from, this.to).removeBetween(this.gapFrom - this.from, this.gapTo - this.from), this.gapFrom - this.from, this.structure);
        }
      }, {
        key: "map",
        value: function(D) {
          var z = D.mapResult(this.from, 1), fe = D.mapResult(this.to, -1), je = this.from == this.gapFrom ? z.pos : D.map(this.gapFrom, -1), Ye = this.to == this.gapTo ? fe.pos : D.map(this.gapTo, 1);
          if (z.deletedAcross && fe.deletedAcross || je < z.pos || Ye > fe.pos)
            return null;
          return new A(z.pos, fe.pos, je, Ye, this.slice, this.insert, this.structure);
        }
      }, {
        key: "toJSON",
        value: function() {
          var D = {
            stepType: "replaceAround",
            from: this.from,
            to: this.to,
            gapFrom: this.gapFrom,
            gapTo: this.gapTo,
            insert: this.insert
          };
          if (this.slice.size)
            D.slice = this.slice.toJSON();
          if (this.structure)
            D.structure = !0;
          return D;
        }
      }], [{
        key: "fromJSON",
        value: function(D, z) {
          if (typeof z.from != "number" || typeof z.to != "number" || typeof z.gapFrom != "number" || typeof z.gapTo != "number" || typeof z.insert != "number")
            throw RangeError("Invalid input for ReplaceAroundStep.fromJSON");
          return new A(z.from, z.to, z.gapFrom, z.gapTo, F.Slice.fromJSON(D, z.slice), z.insert, !!z.structure);
        }
      }]), A;
    }(xe);
    xe.jsonID("replaceAround", Re);
    function Fe(G, U, A) {
      var C = G.resolve(U), D = A - U, z = C.depth;
      while (D > 0 && z > 0 && C.indexAfter(z) == C.node(z).childCount)
        z--, D--;
      if (D > 0) {
        var fe = C.node(z).maybeChild(C.indexAfter(z));
        while (D > 0) {
          if (!fe || fe.isLeaf)
            return !0;
          fe = fe.firstChild, D--;
        }
      }
      return !1;
    }
    function Ke(G, U, A, C) {
      var D = [], z = [], fe, je;
      G.doc.nodesBetween(U, A, function(Ye, tt, dt) {
        if (!Ye.isInline)
          return;
        var xt = Ye.marks;
        if (!C.isInSet(xt) && dt.type.allowsMarkType(C.type)) {
          var ht = Math.max(tt, U), At = Math.min(tt + Ye.nodeSize, A), It = C.addToSet(xt);
          for (var wt = 0;wt < xt.length; wt++)
            if (!xt[wt].isInSet(It))
              if (fe && fe.to == ht && fe.mark.eq(xt[wt]))
                fe.to = At;
              else
                D.push(fe = new Ve(ht, At, xt[wt]));
          if (je && je.to == ht)
            je.to = At;
          else
            z.push(je = new et(ht, At, C));
        }
      }), D.forEach(function(Ye) {
        return G.step(Ye);
      }), z.forEach(function(Ye) {
        return G.step(Ye);
      });
    }
    function nt(G, U, A, C) {
      var D = [], z = 0;
      G.doc.nodesBetween(U, A, function(fe, je) {
        if (!fe.isInline)
          return;
        z++;
        var Ye = null;
        if (C instanceof F.MarkType) {
          var tt = fe.marks, dt;
          while (dt = C.isInSet(tt))
            (Ye || (Ye = [])).push(dt), tt = dt.removeFromSet(tt);
        } else if (C) {
          if (C.isInSet(fe.marks))
            Ye = [C];
        } else
          Ye = fe.marks;
        if (Ye && Ye.length) {
          var xt = Math.min(je + fe.nodeSize, A);
          for (var ht = 0;ht < Ye.length; ht++) {
            var At = Ye[ht], It = void 0;
            for (var wt = 0;wt < D.length; wt++) {
              var Vt = D[wt];
              if (Vt.step == z - 1 && At.eq(D[wt].style))
                It = Vt;
            }
            if (It)
              It.to = xt, It.step = z;
            else
              D.push({
                style: At,
                from: Math.max(je, U),
                to: xt,
                step: z
              });
          }
        }
      }), D.forEach(function(fe) {
        return G.step(new Ve(fe.from, fe.to, fe.style));
      });
    }
    function ke(G, U, A) {
      var C = arguments.length > 3 && arguments[3] !== void 0 ? arguments[3] : A.contentMatch, D = arguments.length > 4 && arguments[4] !== void 0 ? arguments[4] : !0, z = G.doc.nodeAt(U), fe = [], je = U + 1;
      for (var Ye = 0;Ye < z.childCount; Ye++) {
        var tt = z.child(Ye), dt = je + tt.nodeSize, xt = C.matchType(tt.type);
        if (!xt)
          fe.push(new Me(je, dt, F.Slice.empty));
        else {
          C = xt;
          for (var ht = 0;ht < tt.marks.length; ht++)
            if (!A.allowsMarkType(tt.marks[ht].type))
              G.step(new Ve(je, dt, tt.marks[ht]));
          if (D && tt.isText && A.whitespace != "pre") {
            var At = void 0, It = /\r?\n|\r/g, wt = void 0;
            while (At = It.exec(tt.text)) {
              if (!wt)
                wt = new F.Slice(F.Fragment.from(A.schema.text(" ", A.allowedMarks(tt.marks))), 0, 0);
              fe.push(new Me(je + At.index, je + At.index + At[0].length, wt));
            }
          }
        }
        je = dt;
      }
      if (!C.validEnd) {
        var Vt = C.fillBefore(F.Fragment.empty, !0);
        G.replace(je, je, new F.Slice(Vt, 0, 0));
      }
      for (var R = fe.length - 1;R >= 0; R--)
        G.step(fe[R]);
    }
    function $e(G, U, A) {
      return (U == 0 || G.canReplace(U, G.childCount)) && (A == G.childCount || G.canReplace(0, A));
    }
    function be(G) {
      var U = G.parent, A = U.content.cutByIndex(G.startIndex, G.endIndex);
      for (var C = G.depth, D = 0, z = 0;; --C) {
        var fe = G.$from.node(C), je = G.$from.index(C) + D, Ye = G.$to.indexAfter(C) - z;
        if (C < G.depth && fe.canReplace(je, Ye, A))
          return C;
        if (C == 0 || fe.type.spec.isolating || !$e(fe, je, Ye))
          break;
        if (je)
          D = 1;
        if (Ye < fe.childCount)
          z = 1;
      }
      return null;
    }
    function X(G, U, A) {
      var { $from: C, $to: D, depth: z } = U, fe = C.before(z + 1), je = D.after(z + 1), Ye = fe, tt = je, dt = F.Fragment.empty, xt = 0;
      for (var ht = z, At = !1;ht > A; ht--)
        if (At || C.index(ht) > 0)
          At = !0, dt = F.Fragment.from(C.node(ht).copy(dt)), xt++;
        else
          Ye--;
      var It = F.Fragment.empty, wt = 0;
      for (var Vt = z, R = !1;Vt > A; Vt--)
        if (R || D.after(Vt + 1) < D.end(Vt))
          R = !0, It = F.Fragment.from(D.node(Vt).copy(It)), wt++;
        else
          tt++;
      G.step(new Re(Ye, tt, fe, je, new F.Slice(dt.append(It), xt, wt), dt.size - xt, !0));
    }
    function oe(G, U) {
      var A = arguments.length > 2 && arguments[2] !== void 0 ? arguments[2] : null, C = arguments.length > 3 && arguments[3] !== void 0 ? arguments[3] : G, D = re(G, U), z = D && Z(C, U);
      if (!z)
        return null;
      return D.map(ie).concat({
        type: U,
        attrs: A
      }).concat(z.map(ie));
    }
    function ie(G) {
      return {
        type: G,
        attrs: null
      };
    }
    function re(G, U) {
      var { parent: A, startIndex: C, endIndex: D } = G, z = A.contentMatchAt(C).findWrapping(U);
      if (!z)
        return null;
      var fe = z.length ? z[0] : U;
      return A.canReplaceWith(C, D, fe) ? z : null;
    }
    function Z(G, U) {
      var { parent: A, startIndex: C, endIndex: D } = G, z = A.child(C), fe = U.contentMatch.findWrapping(z.type);
      if (!fe)
        return null;
      var je = fe.length ? fe[fe.length - 1] : U, Ye = je.contentMatch;
      for (var tt = C;Ye && tt < D; tt++)
        Ye = Ye.matchType(A.child(tt).type);
      if (!Ye || !Ye.validEnd)
        return null;
      return fe;
    }
    function K(G, U, A) {
      var C = F.Fragment.empty;
      for (var D = A.length - 1;D >= 0; D--) {
        if (C.size) {
          var z = A[D].type.contentMatch.matchFragment(C);
          if (!z || !z.validEnd)
            throw RangeError("Wrapper type given to Transform.wrap does not form valid content of its parent wrapper");
        }
        C = F.Fragment.from(A[D].type.create(A[D].attrs, C));
      }
      var { start: fe, end: je } = U;
      G.step(new Re(fe, je, fe, je, new F.Slice(C, 0, 0), A.length, !0));
    }
    function se(G, U, A, C, D) {
      if (!C.isTextblock)
        throw RangeError("Type given to setBlockType should be a textblock");
      var z = G.steps.length;
      G.doc.nodesBetween(U, A, function(fe, je) {
        var Ye = typeof D == "function" ? D(fe) : D;
        if (fe.isTextblock && !fe.hasMarkup(C, Ye) && De(G.doc, G.mapping.slice(z).map(je), C)) {
          var tt = null;
          if (C.schema.linebreakReplacement) {
            var dt = C.whitespace == "pre", xt = !!C.contentMatch.matchType(C.schema.linebreakReplacement);
            if (dt && !xt)
              tt = !1;
            else if (!dt && xt)
              tt = !0;
          }
          if (tt === !1)
            Pe(G, fe, je, z);
          ke(G, G.mapping.slice(z).map(je, 1), C, void 0, tt === null);
          var ht = G.mapping.slice(z), At = ht.map(je, 1), It = ht.map(je + fe.nodeSize, 1);
          if (G.step(new Re(At, It, At + 1, It - 1, new F.Slice(F.Fragment.from(C.create(Ye, null, fe.marks)), 0, 0), 1, !0)), tt === !0)
            ze(G, fe, je, z);
          return !1;
        }
      });
    }
    function ze(G, U, A, C) {
      U.forEach(function(D, z) {
        if (D.isText) {
          var fe, je = /\r?\n|\r/g;
          while (fe = je.exec(D.text)) {
            var Ye = G.mapping.slice(C).map(A + 1 + z + fe.index);
            G.replaceWith(Ye, Ye + 1, U.type.schema.linebreakReplacement.create());
          }
        }
      });
    }
    function Pe(G, U, A, C) {
      U.forEach(function(D, z) {
        if (D.type == D.type.schema.linebreakReplacement) {
          var fe = G.mapping.slice(C).map(A + 1 + z);
          G.replaceWith(fe, fe + 1, U.type.schema.text(`
`));
        }
      });
    }
    function De(G, U, A) {
      var C = G.resolve(U), D = C.index();
      return C.parent.canReplaceWith(D, D + 1, A);
    }
    function Ge(G, U, A, C, D) {
      var z = G.doc.nodeAt(U);
      if (!z)
        throw RangeError("No node at given position");
      if (!A)
        A = z.type;
      var fe = A.create(C, null, D || z.marks);
      if (z.isLeaf)
        return G.replaceWith(U, U + z.nodeSize, fe);
      if (!A.validContent(z.content))
        throw RangeError("Invalid content for node type " + A.name);
      G.step(new Re(U, U + z.nodeSize, U + 1, U + z.nodeSize - 1, new F.Slice(F.Fragment.from(fe), 0, 0), 1, !0));
    }
    function st(G, U) {
      var A = arguments.length > 2 && arguments[2] !== void 0 ? arguments[2] : 1, C = arguments.length > 3 ? arguments[3] : void 0, D = G.resolve(U), z = D.depth - A, fe = C && C[C.length - 1] || D.parent;
      if (z < 0 || D.parent.type.spec.isolating || !D.parent.canReplace(D.index(), D.parent.childCount) || !fe.type.validContent(D.parent.content.cutByIndex(D.index(), D.parent.childCount)))
        return !1;
      for (var je = D.depth - 1, Ye = A - 2;je > z; je--, Ye--) {
        var tt = D.node(je), dt = D.index(je);
        if (tt.type.spec.isolating)
          return !1;
        var xt = tt.content.cutByIndex(dt, tt.childCount), ht = C && C[Ye + 1];
        if (ht)
          xt = xt.replaceChild(0, ht.type.create(ht.attrs));
        var At = C && C[Ye] || tt;
        if (!tt.canReplace(dt + 1, tt.childCount) || !At.type.validContent(xt))
          return !1;
      }
      var It = D.indexAfter(z), wt = C && C[0];
      return D.node(z).canReplaceWith(It, It, wt ? wt.type : D.node(z + 1).type);
    }
    function it(G, U) {
      var A = arguments.length > 2 && arguments[2] !== void 0 ? arguments[2] : 1, C = arguments.length > 3 ? arguments[3] : void 0, D = G.doc.resolve(U), z = F.Fragment.empty, fe = F.Fragment.empty;
      for (var je = D.depth, Ye = D.depth - A, tt = A - 1;je > Ye; je--, tt--) {
        z = F.Fragment.from(D.node(je).copy(z));
        var dt = C && C[tt];
        fe = F.Fragment.from(dt ? dt.type.create(dt.attrs, fe) : D.node(je).copy(fe));
      }
      G.step(new Me(U, U, new F.Slice(z.append(fe), A, A), !0));
    }
    function Mt(G, U) {
      var A = G.resolve(U), C = A.index();
      return Et(A.nodeBefore, A.nodeAfter) && A.parent.canReplace(C, C + 1);
    }
    function gt(G, U) {
      if (!U.content.size)
        G.type.compatibleContent(U.type);
      var A = G.contentMatchAt(G.childCount), C = G.type.schema.linebreakReplacement;
      for (var D = 0;D < U.childCount; D++) {
        var z = U.child(D), fe = z.type == C ? G.type.schema.nodes.text : z.type;
        if (A = A.matchType(fe), !A)
          return !1;
        if (!G.type.allowsMarks(z.marks))
          return !1;
      }
      return A.validEnd;
    }
    function Et(G, U) {
      return !!(G && U && !G.isLeaf && gt(G, U));
    }
    function _e(G, U) {
      var A = arguments.length > 2 && arguments[2] !== void 0 ? arguments[2] : -1, C = G.resolve(U);
      for (var D = C.depth;; D--) {
        var z = void 0, fe = void 0, je = C.index(D);
        if (D == C.depth)
          z = C.nodeBefore, fe = C.nodeAfter;
        else if (A > 0)
          z = C.node(D + 1), je++, fe = C.node(D).maybeChild(je);
        else
          z = C.node(D).maybeChild(je - 1), fe = C.node(D + 1);
        if (z && !z.isTextblock && Et(z, fe) && C.node(D).canReplace(je, je + 1))
          return U;
        if (D == 0)
          break;
        U = A < 0 ? C.before(D) : C.after(D);
      }
    }
    function Ae(G, U, A) {
      var C = null, D = G.doc.type.schema.linebreakReplacement, z = G.doc.resolve(U - A), fe = z.node().type;
      if (D && fe.inlineContent) {
        var je = fe.whitespace == "pre", Ye = !!fe.contentMatch.matchType(D);
        if (je && !Ye)
          C = !1;
        else if (!je && Ye)
          C = !0;
      }
      var tt = G.steps.length;
      if (C === !1) {
        var dt = G.doc.resolve(U + A);
        Pe(G, dt.node(), dt.before(), tt);
      }
      if (fe.inlineContent)
        ke(G, U + A - 1, fe, z.node().contentMatchAt(z.index()), C == null);
      var xt = G.mapping.slice(tt), ht = xt.map(U - A);
      if (G.step(new Me(ht, xt.map(U + A, -1), F.Slice.empty, !0)), C === !0) {
        var At = G.doc.resolve(ht);
        ze(G, At.node(), At.before(), G.steps.length);
      }
      return G;
    }
    function Xe(G, U, A) {
      var C = G.resolve(U);
      if (C.parent.canReplaceWith(C.index(), C.index(), A))
        return U;
      if (C.parentOffset == 0)
        for (var D = C.depth - 1;D >= 0; D--) {
          var z = C.index(D);
          if (C.node(D).canReplaceWith(z, z, A))
            return C.before(D + 1);
          if (z > 0)
            return null;
        }
      if (C.parentOffset == C.parent.content.size)
        for (var fe = C.depth - 1;fe >= 0; fe--) {
          var je = C.indexAfter(fe);
          if (C.node(fe).canReplaceWith(je, je, A))
            return C.after(fe + 1);
          if (je < C.node(fe).childCount)
            return null;
        }
      return null;
    }
    function Nt(G, U, A) {
      var C = G.resolve(U);
      if (!A.content.size)
        return U;
      var D = A.content;
      for (var z = 0;z < A.openStart; z++)
        D = D.firstChild.content;
      for (var fe = 1;fe <= (A.openStart == 0 && A.size ? 2 : 1); fe++)
        for (var je = C.depth;je >= 0; je--) {
          var Ye = je == C.depth ? 0 : C.pos <= (C.start(je + 1) + C.end(je + 1)) / 2 ? -1 : 1, tt = C.index(je) + (Ye > 0 ? 1 : 0), dt = C.node(je), xt = !1;
          if (fe == 1)
            xt = dt.canReplace(tt, tt, D);
          else {
            var ht = dt.contentMatchAt(tt).findWrapping(D.firstChild.type);
            xt = ht && dt.canReplaceWith(tt, tt, ht[0]);
          }
          if (xt)
            return Ye == 0 ? C.pos : Ye < 0 ? C.before(je + 1) : C.after(je + 1);
        }
      return null;
    }
    function kt(G, U) {
      var A = arguments.length > 2 && arguments[2] !== void 0 ? arguments[2] : U, C = arguments.length > 3 && arguments[3] !== void 0 ? arguments[3] : F.Slice.empty;
      if (U == A && !C.size)
        return null;
      var D = G.resolve(U), z = G.resolve(A);
      if (bt(D, z, C))
        return new Me(U, A, C);
      return new Bt(D, z, C).fit();
    }
    function bt(G, U, A) {
      return !A.openStart && !A.openEnd && G.start() == U.start() && G.parent.canReplace(G.index(), U.index(), A.content);
    }
    var Bt = function() {
      function G(U, A, C) {
        I(this, G), this.$from = U, this.$to = A, this.unplaced = C, this.frontier = [], this.placed = F.Fragment.empty;
        for (var D = 0;D <= U.depth; D++) {
          var z = U.node(D);
          this.frontier.push({
            type: z.type,
            match: z.contentMatchAt(U.indexAfter(D))
          });
        }
        for (var fe = U.depth;fe > 0; fe--)
          this.placed = F.Fragment.from(U.node(fe).copy(this.placed));
      }
      return ve(G, [{
        key: "depth",
        get: function() {
          return this.frontier.length - 1;
        }
      }, {
        key: "fit",
        value: function() {
          while (this.unplaced.size) {
            var A = this.findFittable();
            if (A)
              this.placeNodes(A);
            else
              this.openMore() || this.dropNode();
          }
          var C = this.mustMoveInline(), D = this.placed.size - this.depth - this.$from.depth, z = this.$from, fe = this.close(C < 0 ? this.$to : z.doc.resolve(C));
          if (!fe)
            return null;
          var je = this.placed, Ye = z.depth, tt = fe.depth;
          while (Ye && tt && je.childCount == 1)
            je = je.firstChild.content, Ye--, tt--;
          var dt = new F.Slice(je, Ye, tt);
          if (C > -1)
            return new Re(z.pos, C, this.$to.pos, this.$to.end(), dt, D);
          if (dt.size || z.pos != this.$to.pos)
            return new Me(z.pos, fe.pos, dt);
          return null;
        }
      }, {
        key: "findFittable",
        value: function() {
          var A = this.unplaced.openStart;
          for (var C = this.unplaced.content, D = 0, z = this.unplaced.openEnd;D < A; D++) {
            var fe = C.firstChild;
            if (C.childCount > 1)
              z = 0;
            if (fe.type.spec.isolating && z <= D) {
              A = D;
              break;
            }
            C = fe.content;
          }
          for (var je = 1;je <= 2; je++)
            for (var Ye = je == 1 ? A : this.unplaced.openStart;Ye >= 0; Ye--) {
              var tt = void 0, dt = null;
              if (Ye)
                dt = qt(this.unplaced.content, Ye - 1).firstChild, tt = dt.content;
              else
                tt = this.unplaced.content;
              var xt = tt.firstChild;
              for (var ht = this.depth;ht >= 0; ht--) {
                var At = this.frontier[ht], { type: It, match: wt } = At, Vt = void 0, R = null;
                if (je == 1 && (xt ? wt.matchType(xt.type) || (R = wt.fillBefore(F.Fragment.from(xt), !1)) : dt && It.compatibleContent(dt.type)))
                  return {
                    sliceDepth: Ye,
                    frontierDepth: ht,
                    parent: dt,
                    inject: R
                  };
                else if (je == 2 && xt && (Vt = wt.findWrapping(xt.type)))
                  return {
                    sliceDepth: Ye,
                    frontierDepth: ht,
                    parent: dt,
                    wrap: Vt
                  };
                if (dt && wt.matchType(dt.type))
                  break;
              }
            }
        }
      }, {
        key: "openMore",
        value: function() {
          var A = this.unplaced, { content: C, openStart: D, openEnd: z } = A;
          if (Ut(C, -1) <= D)
            return !1;
          if (this.unplaced.size > 1 && Ut(C, 1) > z)
            z++;
          return this.unplaced = new F.Slice(C, D + 1, z), !0;
        }
      }, {
        key: "dropNode",
        value: function() {
          var A = this.unplaced, { content: C, openStart: D, openEnd: z } = A, fe = qt(C, D);
          if (fe.childCount <= 1 && D > 0) {
            var je = C.size - D <= D + fe.size;
            this.unplaced = new F.Slice(Ct(C, D - 1, 1), D - 1, je ? D - 1 : z);
          } else
            this.unplaced = new F.Slice(Ct(C, D, 1), D, z);
        }
      }, {
        key: "placeNodes",
        value: function(A) {
          var { sliceDepth: C, frontierDepth: D, parent: z, inject: fe, wrap: je } = A;
          while (this.depth > D)
            this.closeFrontierNode();
          if (je)
            for (var Ye = 0;Ye < je.length; Ye++)
              this.openFrontierNode(je[Ye]);
          var tt = this.unplaced, dt = z ? z.content : tt.content, xt = tt.openStart - C, ht = 0, At = [], It = this.frontier[D], { match: wt, type: Vt } = It;
          if (fe) {
            for (var R = 0;R < fe.childCount; R++)
              At.push(fe.child(R));
            wt = wt.matchFragment(fe);
          }
          var x = dt.size + C - (tt.content.size - tt.openEnd);
          while (ht < dt.childCount) {
            var f = dt.child(ht), g = wt.matchType(f.type);
            if (!g)
              break;
            if (ht++, ht > 1 || xt == 0 || f.content.size)
              wt = g, At.push(Wt(f.mark(Vt.allowedMarks(f.marks)), ht == 1 ? xt : 0, ht == dt.childCount ? x : -1));
          }
          var E = ht == dt.childCount;
          if (!E)
            x = -1;
          if (this.placed = Jt(this.placed, D, F.Fragment.from(At)), this.frontier[D].match = wt, E && x < 0 && z && z.type == this.frontier[this.depth].type && this.frontier.length > 1)
            this.closeFrontierNode();
          for (var B = 0, ee = dt;B < x; B++) {
            var ce = ee.lastChild;
            this.frontier.push({
              type: ce.type,
              match: ce.contentMatchAt(ce.childCount)
            }), ee = ce.content;
          }
          this.unplaced = !E ? new F.Slice(Ct(tt.content, C, ht), tt.openStart, tt.openEnd) : C == 0 ? F.Slice.empty : new F.Slice(Ct(tt.content, C - 1, 1), C - 1, x < 0 ? tt.openEnd : C - 1);
        }
      }, {
        key: "mustMoveInline",
        value: function() {
          if (!this.$to.parent.isTextblock)
            return -1;
          var A = this.frontier[this.depth], C;
          if (!A.type.isTextblock || !Qt(this.$to, this.$to.depth, A.type, A.match, !1) || this.$to.depth == this.depth && (C = this.findCloseLevel(this.$to)) && C.depth == this.depth)
            return -1;
          var D = this.$to.depth, z = this.$to.after(D);
          while (D > 1 && z == this.$to.end(--D))
            ++z;
          return z;
        }
      }, {
        key: "findCloseLevel",
        value: function(A) {
          e:
            for (var C = Math.min(this.depth, A.depth);C >= 0; C--) {
              var D = this.frontier[C], { match: z, type: fe } = D, je = C < A.depth && A.end(C + 1) == A.pos + (A.depth - (C + 1)), Ye = Qt(A, C, fe, z, je);
              if (!Ye)
                continue;
              for (var tt = C - 1;tt >= 0; tt--) {
                var dt = this.frontier[tt], { match: xt, type: ht } = dt, At = Qt(A, tt, ht, xt, !0);
                if (!At || At.childCount)
                  continue e;
              }
              return {
                depth: C,
                fit: Ye,
                move: je ? A.doc.resolve(A.after(C + 1)) : A
              };
            }
        }
      }, {
        key: "close",
        value: function(A) {
          var C = this.findCloseLevel(A);
          if (!C)
            return null;
          while (this.depth > C.depth)
            this.closeFrontierNode();
          if (C.fit.childCount)
            this.placed = Jt(this.placed, C.depth, C.fit);
          A = C.move;
          for (var D = C.depth + 1;D <= A.depth; D++) {
            var z = A.node(D), fe = z.type.contentMatch.fillBefore(z.content, !0, A.index(D));
            this.openFrontierNode(z.type, z.attrs, fe);
          }
          return A;
        }
      }, {
        key: "openFrontierNode",
        value: function(A) {
          var C = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : null, D = arguments.length > 2 ? arguments[2] : void 0, z = this.frontier[this.depth];
          z.match = z.match.matchType(A), this.placed = Jt(this.placed, this.depth, F.Fragment.from(A.create(C, D))), this.frontier.push({
            type: A,
            match: A.contentMatch
          });
        }
      }, {
        key: "closeFrontierNode",
        value: function() {
          var A = this.frontier.pop(), C = A.match.fillBefore(F.Fragment.empty, !0);
          if (C.childCount)
            this.placed = Jt(this.placed, this.frontier.length, C);
        }
      }]), G;
    }();
    function Ct(G, U, A) {
      if (U == 0)
        return G.cutByIndex(A, G.childCount);
      return G.replaceChild(0, G.firstChild.copy(Ct(G.firstChild.content, U - 1, A)));
    }
    function Jt(G, U, A) {
      if (U == 0)
        return G.append(A);
      return G.replaceChild(G.childCount - 1, G.lastChild.copy(Jt(G.lastChild.content, U - 1, A)));
    }
    function qt(G, U) {
      for (var A = 0;A < U; A++)
        G = G.firstChild.content;
      return G;
    }
    function Wt(G, U, A) {
      if (U <= 0)
        return G;
      var C = G.content;
      if (U > 1)
        C = C.replaceChild(0, Wt(C.firstChild, U - 1, C.childCount == 1 ? A - 1 : 0));
      if (U > 0) {
        if (C = G.type.contentMatch.fillBefore(C).append(C), A <= 0)
          C = C.append(G.type.contentMatch.matchFragment(C).fillBefore(F.Fragment.empty, !0));
      }
      return G.copy(C);
    }
    function Qt(G, U, A, C, D) {
      var z = G.node(U), fe = D ? G.indexAfter(U) : G.index(U);
      if (fe == z.childCount && !A.compatibleContent(z.type))
        return null;
      var je = C.fillBefore(z.content, !0, fe);
      return je && !Dt(A, z.content, fe) ? je : null;
    }
    function Dt(G, U, A) {
      for (var C = A;C < U.childCount; C++)
        if (!G.allowsMarks(U.child(C).marks))
          return !0;
      return !1;
    }
    function Rt(G) {
      return G.spec.defining || G.spec.definingForContent;
    }
    function Ut(G, U) {
      for (var A = 0;; A++) {
        var C = U < 0 ? G.firstChild : G.lastChild;
        if (!C || C.isAtom)
          return A;
        G = C.content;
      }
    }
    function pn(G, U, A, C) {
      if (!C.size)
        return G.deleteRange(U, A);
      var D = G.doc.resolve(U), z = G.doc.resolve(A);
      if (bt(D, z, C))
        return G.step(new Me(U, A, C));
      var fe = Qn(D, z);
      if (fe[fe.length - 1] == 0)
        fe.pop();
      var je = -(D.depth + 1);
      fe.unshift(je);
      for (var Ye = D.depth, tt = D.pos - 1;Ye > 0; Ye--, tt--) {
        var dt = D.node(Ye).type.spec;
        if (dt.defining || dt.definingAsContext || dt.isolating)
          break;
        if (fe.indexOf(Ye) > -1)
          je = Ye;
        else if (D.before(Ye) == tt)
          fe.splice(1, 0, -Ye);
      }
      var xt = fe.indexOf(je), ht = [], At = C.openStart;
      for (var It = C.content, wt = 0;; wt++) {
        var Vt = It.firstChild;
        if (ht.push(Vt), wt == C.openStart)
          break;
        It = Vt.content;
      }
      for (var R = At - 1;R >= 0; R--) {
        var x = ht[R], f = Rt(x.type);
        if (f && !x.sameMarkup(D.node(Math.abs(je) - 1)))
          At = R;
        else if (f || !x.type.isTextblock)
          break;
      }
      for (var g = C.openStart;g >= 0; g--) {
        var E = (g + At + 1) % (C.openStart + 1), B = ht[E];
        if (!B)
          continue;
        for (var ee = 0;ee < fe.length; ee++) {
          var ce = fe[(ee + xt) % fe.length], Te = !0;
          if (ce < 0)
            Te = !1, ce = -ce;
          var qe = D.node(ce - 1), rt = D.index(ce - 1);
          if (qe.canReplaceWith(rt, rt, B.type, B.marks))
            return G.replace(D.before(ce), Te ? z.after(ce) : A, new F.Slice(An(C.content, 0, C.openStart, E), E, C.openEnd));
        }
      }
      var ot = G.steps.length;
      for (var pt = fe.length - 1;pt >= 0; pt--) {
        if (G.replace(U, A, C), G.steps.length > ot)
          break;
        var Ot = fe[pt];
        if (Ot < 0)
          continue;
        U = D.before(Ot), A = z.after(Ot);
      }
    }
    function An(G, U, A, C, D) {
      if (U < A) {
        var z = G.firstChild;
        G = G.replaceChild(0, z.copy(An(z.content, U + 1, A, C, z)));
      }
      if (U > C) {
        var fe = D.contentMatchAt(0), je = fe.fillBefore(G).append(G);
        G = je.append(fe.matchFragment(je).fillBefore(F.Fragment.empty, !0));
      }
      return G;
    }
    function kr(G, U, A, C) {
      if (!C.isInline && U == A && G.doc.resolve(U).parent.content.size) {
        var D = Xe(G.doc, U, C.type);
        if (D != null)
          U = A = D;
      }
      G.replaceRange(U, A, new F.Slice(F.Fragment.from(C), 0, 0));
    }
    function jn(G, U, A) {
      var C = G.doc.resolve(U), D = G.doc.resolve(A);
      if (C.parent.isTextblock && D.parent.isTextblock && C.start() != D.start() && C.parentOffset == 0 && D.parentOffset == 0) {
        var z = C.sharedDepth(A), fe = !1;
        for (var je = C.depth;je > z; je--)
          if (C.node(je).type.spec.isolating)
            fe = !0;
        for (var Ye = D.depth;Ye > z; Ye--)
          if (D.node(Ye).type.spec.isolating)
            fe = !0;
        if (!fe) {
          for (var tt = C.depth;tt > 0 && U == C.start(tt); tt--)
            U = C.before(tt);
          for (var dt = D.depth;dt > 0 && A == D.start(dt); dt--)
            A = D.before(dt);
          C = G.doc.resolve(U), D = G.doc.resolve(A);
        }
      }
      var xt = Qn(C, D);
      for (var ht = 0;ht < xt.length; ht++) {
        var At = xt[ht], It = ht == xt.length - 1;
        if (It && At == 0 || C.node(At).type.contentMatch.validEnd)
          return G.delete(C.start(At), D.end(At));
        if (At > 0 && (It || C.node(At - 1).canReplace(C.index(At - 1), D.indexAfter(At - 1))))
          return G.delete(C.before(At), D.after(At));
      }
      for (var wt = 1;wt <= C.depth && wt <= D.depth; wt++)
        if (U - C.start(wt) == C.depth - wt && A > C.end(wt) && D.end(wt) - A != D.depth - wt && C.start(wt - 1) == D.start(wt - 1) && C.node(wt - 1).canReplace(C.index(wt - 1), D.index(wt - 1)))
          return G.delete(C.before(wt), A);
      G.delete(U, A);
    }
    function Qn(G, U) {
      var A = [], C = Math.min(G.depth, U.depth);
      for (var D = C;D >= 0; D--) {
        var z = G.start(D);
        if (z < G.pos - (G.depth - D) || U.end(D) > U.pos + (U.depth - D) || G.node(D).type.spec.isolating || U.node(D).type.spec.isolating)
          break;
        if (z == U.start(D) || D == G.depth && D == U.depth && G.parent.inlineContent && U.parent.inlineContent && D && U.start(D - 1) == z - 1)
          A.push(D);
      }
      return A;
    }
    var qn = function(G) {
      h(A, G);
      var U = p(A);
      function A(C, D, z) {
        var fe;
        return I(this, A), fe = U.call(this), fe.pos = C, fe.attr = D, fe.value = z, fe;
      }
      return ve(A, [{
        key: "apply",
        value: function(D) {
          var z = D.nodeAt(this.pos);
          if (!z)
            return ye.fail("No node at attribute step's position");
          var fe = Object.create(null);
          for (var je in z.attrs)
            fe[je] = z.attrs[je];
          fe[this.attr] = this.value;
          var Ye = z.type.create(fe, null, z.marks);
          return ye.fromReplace(D, this.pos, this.pos + 1, new F.Slice(F.Fragment.from(Ye), 0, z.isLeaf ? 0 : 1));
        }
      }, {
        key: "getMap",
        value: function() {
          return Ne.empty;
        }
      }, {
        key: "invert",
        value: function(D) {
          return new A(this.pos, this.attr, D.nodeAt(this.pos).attrs[this.attr]);
        }
      }, {
        key: "map",
        value: function(D) {
          var z = D.mapResult(this.pos, 1);
          return z.deletedAfter ? null : new A(z.pos, this.attr, this.value);
        }
      }, {
        key: "toJSON",
        value: function() {
          return {
            stepType: "attr",
            pos: this.pos,
            attr: this.attr,
            value: this.value
          };
        }
      }], [{
        key: "fromJSON",
        value: function(D, z) {
          if (typeof z.pos != "number" || typeof z.attr != "string")
            throw RangeError("Invalid input for AttrStep.fromJSON");
          return new A(z.pos, z.attr, z.value);
        }
      }]), A;
    }(xe);
    xe.jsonID("attr", qn);
    var zn = function(G) {
      h(A, G);
      var U = p(A);
      function A(C, D) {
        var z;
        return I(this, A), z = U.call(this), z.attr = C, z.value = D, z;
      }
      return ve(A, [{
        key: "apply",
        value: function(D) {
          var z = Object.create(null);
          for (var fe in D.attrs)
            z[fe] = D.attrs[fe];
          z[this.attr] = this.value;
          var je = D.type.create(z, D.content, D.marks);
          return ye.ok(je);
        }
      }, {
        key: "getMap",
        value: function() {
          return Ne.empty;
        }
      }, {
        key: "invert",
        value: function(D) {
          return new A(this.attr, D.attrs[this.attr]);
        }
      }, {
        key: "map",
        value: function(D) {
          return this;
        }
      }, {
        key: "toJSON",
        value: function() {
          return {
            stepType: "docAttr",
            attr: this.attr,
            value: this.value
          };
        }
      }], [{
        key: "fromJSON",
        value: function(D, z) {
          if (typeof z.attr != "string")
            throw RangeError("Invalid input for DocAttrStep.fromJSON");
          return new A(z.attr, z.value);
        }
      }]), A;
    }(xe);
    xe.jsonID("docAttr", zn), t.TransformError = function(G) {
      h(A, G);
      var U = p(A);
      function A() {
        return I(this, A), U.apply(this, arguments);
      }
      return ve(A);
    }(r(Error)), t.TransformError = function G(U) {
      var A = Error.call(this, U);
      return A.__proto__ = G.prototype, A;
    }, t.TransformError.prototype = Object.create(Error.prototype), t.TransformError.prototype.constructor = t.TransformError, t.TransformError.prototype.name = "TransformError";
    var mn = function() {
      function G(U) {
        I(this, G), this.doc = U, this.steps = [], this.docs = [], this.mapping = new he;
      }
      return ve(G, [{
        key: "before",
        get: function() {
          return this.docs.length ? this.docs[0] : this.doc;
        }
      }, {
        key: "step",
        value: function(A) {
          var C = this.maybeStep(A);
          if (C.failed)
            throw new t.TransformError(C.failed);
          return this;
        }
      }, {
        key: "maybeStep",
        value: function(A) {
          var C = A.apply(this.doc);
          if (!C.failed)
            this.addStep(A, C.doc);
          return C;
        }
      }, {
        key: "docChanged",
        get: function() {
          return this.steps.length > 0;
        }
      }, {
        key: "changedRange",
        value: function() {
          var A = 1e9, C = -1e9;
          for (var D = 0;D < this.mapping.maps.length; D++) {
            var z = this.mapping.maps[D];
            if (D)
              A = z.map(A, 1), C = z.map(C, -1);
            z.forEach(function(fe, je, Ye, tt) {
              A = Math.min(A, Ye), C = Math.max(C, tt);
            });
          }
          return A == 1e9 ? null : {
            from: A,
            to: C
          };
        }
      }, {
        key: "addStep",
        value: function(A, C) {
          this.docs.push(this.doc), this.steps.push(A), this.mapping.appendMap(A.getMap()), this.doc = C;
        }
      }, {
        key: "replace",
        value: function(A) {
          var C = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : A, D = arguments.length > 2 && arguments[2] !== void 0 ? arguments[2] : F.Slice.empty, z = kt(this.doc, A, C, D);
          if (z)
            this.step(z);
          return this;
        }
      }, {
        key: "replaceWith",
        value: function(A, C, D) {
          return this.replace(A, C, new F.Slice(F.Fragment.from(D), 0, 0));
        }
      }, {
        key: "delete",
        value: function(A, C) {
          return this.replace(A, C, F.Slice.empty);
        }
      }, {
        key: "insert",
        value: function(A, C) {
          return this.replaceWith(A, A, C);
        }
      }, {
        key: "replaceRange",
        value: function(A, C, D) {
          return pn(this, A, C, D), this;
        }
      }, {
        key: "replaceRangeWith",
        value: function(A, C, D) {
          return kr(this, A, C, D), this;
        }
      }, {
        key: "deleteRange",
        value: function(A, C) {
          return jn(this, A, C), this;
        }
      }, {
        key: "lift",
        value: function(A, C) {
          return X(this, A, C), this;
        }
      }, {
        key: "join",
        value: function(A) {
          var C = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : 1;
          return Ae(this, A, C), this;
        }
      }, {
        key: "wrap",
        value: function(A, C) {
          return K(this, A, C), this;
        }
      }, {
        key: "setBlockType",
        value: function(A) {
          var C = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : A, D = arguments.length > 2 ? arguments[2] : void 0, z = arguments.length > 3 && arguments[3] !== void 0 ? arguments[3] : null;
          return se(this, A, C, D, z), this;
        }
      }, {
        key: "setNodeMarkup",
        value: function(A, C) {
          var D = arguments.length > 2 && arguments[2] !== void 0 ? arguments[2] : null, z = arguments.length > 3 ? arguments[3] : void 0;
          return Ge(this, A, C, D, z), this;
        }
      }, {
        key: "setNodeAttribute",
        value: function(A, C, D) {
          return this.step(new qn(A, C, D)), this;
        }
      }, {
        key: "setDocAttribute",
        value: function(A, C) {
          return this.step(new zn(A, C)), this;
        }
      }, {
        key: "addNodeMark",
        value: function(A, C) {
          return this.step(new J(A, C)), this;
        }
      }, {
        key: "removeNodeMark",
        value: function(A, C) {
          var D = this.doc.nodeAt(A);
          if (!D)
            throw RangeError("No node at position " + A);
          if (C instanceof F.Mark) {
            if (C.isInSet(D.marks))
              this.step(new ge(A, C));
          } else {
            var z = D.marks, fe, je = [];
            while (fe = C.isInSet(z))
              je.push(new ge(A, fe)), z = fe.removeFromSet(z);
            for (var Ye = je.length - 1;Ye >= 0; Ye--)
              this.step(je[Ye]);
          }
          return this;
        }
      }, {
        key: "split",
        value: function(A) {
          var C = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : 1, D = arguments.length > 2 ? arguments[2] : void 0;
          return it(this, A, C, D), this;
        }
      }, {
        key: "addMark",
        value: function(A, C, D) {
          return Ke(this, A, C, D), this;
        }
      }, {
        key: "removeMark",
        value: function(A, C, D) {
          return nt(this, A, C, D), this;
        }
      }, {
        key: "clearIncompatible",
        value: function(A, C, D) {
          return ke(this, A, C, D), this;
        }
      }]), G;
    }();
    t.AddMarkStep = et, t.AddNodeMarkStep = J, t.AttrStep = qn, t.DocAttrStep = zn, t.MapResult = ne, t.Mapping = he, t.RemoveMarkStep = Ve, t.RemoveNodeMarkStep = ge, t.ReplaceAroundStep = Re, t.ReplaceStep = Me, t.Step = xe, t.StepMap = Ne, t.StepResult = ye, t.Transform = mn, t.canJoin = Mt, t.canSplit = st, t.dropPoint = Nt, t.findWrapping = oe, t.insertPoint = Xe, t.joinPoint = _e, t.liftTarget = be, t.replaceStep = kt;
  };
  xn["prosemirror-state"] = function(e, t, n) {
    function r() {
      if (typeof Reflect < "u" && Reflect.get)
        r = Reflect.get.bind();
      else
        r = function(X, oe, ie) {
          var re = s(X, oe);
          if (!re)
            return;
          var Z = Object.getOwnPropertyDescriptor(re, oe);
          if (Z.get)
            return Z.get.call(arguments.length < 3 ? X : ie);
          return Z.value;
        };
      return r.apply(this, arguments);
    }
    function s(be, X) {
      while (!Object.prototype.hasOwnProperty.call(be, X))
        if (be = M(be), be === null)
          break;
      return be;
    }
    function c(be, X) {
      if (typeof X !== "function" && X !== null)
        throw TypeError("Super expression must either be null or a function");
      if (be.prototype = Object.create(X && X.prototype, { constructor: { value: be, writable: !0, configurable: !0 } }), Object.defineProperty(be, "prototype", { writable: !1 }), X)
        h(be, X);
    }
    function h(be, X) {
      return h = Object.setPrototypeOf ? Object.setPrototypeOf.bind() : function(ie, re) {
        return ie.__proto__ = re, ie;
      }, h(be, X);
    }
    function d(be) {
      var X = v();
      return function() {
        var ie = M(be), re;
        if (X) {
          var Z = M(this).constructor;
          re = Reflect.construct(ie, arguments, Z);
        } else
          re = ie.apply(this, arguments);
        return p(this, re);
      };
    }
    function p(be, X) {
      if (X && (T(X) === "object" || typeof X === "function"))
        return X;
      else if (X !== void 0)
        throw TypeError("Derived constructors may only return object or undefined");
      return y(be);
    }
    function y(be) {
      if (be === void 0)
        throw ReferenceError("this hasn't been initialised - super() hasn't been called");
      return be;
    }
    function v() {
      if (typeof Reflect > "u" || !Reflect.construct)
        return !1;
      if (Reflect.construct.sham)
        return !1;
      if (typeof Proxy === "function")
        return !0;
      try {
        return Boolean.prototype.valueOf.call(Reflect.construct(Boolean, [], function() {})), !0;
      } catch (be) {
        return !1;
      }
    }
    function M(be) {
      return M = Object.setPrototypeOf ? Object.getPrototypeOf.bind() : function(oe) {
        return oe.__proto__ || Object.getPrototypeOf(oe);
      }, M(be);
    }
    function T(be) {
      return T = typeof Symbol == "function" && typeof Symbol.iterator == "symbol" ? function(X) {
        return typeof X;
      } : function(X) {
        return X && typeof Symbol == "function" && X.constructor === Symbol && X !== Symbol.prototype ? "symbol" : typeof X;
      }, T(be);
    }
    function P(be, X) {
      if (!(be instanceof X))
        throw TypeError("Cannot call a class as a function");
    }
    function I(be, X) {
      for (var oe = 0;oe < X.length; oe++) {
        var ie = X[oe];
        if (ie.enumerable = ie.enumerable || !1, ie.configurable = !0, "value" in ie)
          ie.writable = !0;
        Object.defineProperty(be, ve(ie.key), ie);
      }
    }
    function Y(be, X, oe) {
      if (X)
        I(be.prototype, X);
      if (oe)
        I(be, oe);
      return Object.defineProperty(be, "prototype", { writable: !1 }), be;
    }
    function ve(be) {
      var X = V(be, "string");
      return T(X) === "symbol" ? X : String(X);
    }
    function V(be, X) {
      if (T(be) !== "object" || be === null)
        return be;
      var oe = be[Symbol.toPrimitive];
      if (oe !== void 0) {
        var ie = oe.call(be, X || "default");
        if (T(ie) !== "object")
          return ie;
        throw TypeError("@@toPrimitive must return a primitive value.");
      }
      return (X === "string" ? String : Number)(be);
    }
    var q = n("prosemirror-model"), F = n("prosemirror-transform"), H = Object.create(null), Q = function() {
      function be(X, oe, ie) {
        P(this, be), this.$anchor = X, this.$head = oe, this.ranges = ie || [new le(X.min(oe), X.max(oe))];
      }
      return Y(be, [{
        key: "anchor",
        get: function() {
          return this.$anchor.pos;
        }
      }, {
        key: "head",
        get: function() {
          return this.$head.pos;
        }
      }, {
        key: "from",
        get: function() {
          return this.$from.pos;
        }
      }, {
        key: "to",
        get: function() {
          return this.$to.pos;
        }
      }, {
        key: "$from",
        get: function() {
          return this.ranges[0].$from;
        }
      }, {
        key: "$to",
        get: function() {
          return this.ranges[0].$to;
        }
      }, {
        key: "empty",
        get: function() {
          var oe = this.ranges;
          for (var ie = 0;ie < oe.length; ie++)
            if (oe[ie].$from.pos != oe[ie].$to.pos)
              return !1;
          return !0;
        }
      }, {
        key: "content",
        value: function() {
          return this.$from.doc.slice(this.from, this.to, !0);
        }
      }, {
        key: "replace",
        value: function(oe) {
          var ie = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : q.Slice.empty, re = ie.content.lastChild, Z = null;
          for (var K = 0;K < ie.openEnd; K++)
            Z = re, re = re.lastChild;
          var se = oe.steps.length, ze = this.ranges;
          for (var Pe = 0;Pe < ze.length; Pe++) {
            var De = ze[Pe], { $from: Ge, $to: st } = De, it = oe.mapping.slice(se);
            if (oe.replaceRange(it.map(Ge.pos), it.map(st.pos), Pe ? q.Slice.empty : ie), Pe == 0)
              pe(oe, se, (re ? re.isInline : Z && Z.isTextblock) ? -1 : 1);
          }
        }
      }, {
        key: "replaceWith",
        value: function(oe, ie) {
          var re = oe.steps.length, Z = this.ranges;
          for (var K = 0;K < Z.length; K++) {
            var se = Z[K], { $from: ze, $to: Pe } = se, De = oe.mapping.slice(re), Ge = De.map(ze.pos), st = De.map(Pe.pos);
            if (K)
              oe.deleteRange(Ge, st);
            else
              oe.replaceRangeWith(Ge, st, ie), pe(oe, re, ie.isInline ? -1 : 1);
          }
        }
      }, {
        key: "getBookmark",
        value: function() {
          return He.between(this.$anchor, this.$head).getBookmark();
        }
      }], [{
        key: "findFrom",
        value: function(oe, ie) {
          var re = arguments.length > 2 && arguments[2] !== void 0 ? arguments[2] : !1, Z = oe.parent.inlineContent ? new He(oe) : he(oe.node(0), oe.parent, oe.pos, oe.index(), ie, re);
          if (Z)
            return Z;
          for (var K = oe.depth - 1;K >= 0; K--) {
            var se = ie < 0 ? he(oe.node(0), oe.node(K), oe.before(K + 1), oe.index(K), ie, re) : he(oe.node(0), oe.node(K), oe.after(K + 1), oe.index(K) + 1, ie, re);
            if (se)
              return se;
          }
          return null;
        }
      }, {
        key: "near",
        value: function(oe) {
          var ie = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : 1;
          return this.findFrom(oe, ie) || this.findFrom(oe, -ie) || new ne(oe.node(0));
        }
      }, {
        key: "atStart",
        value: function(oe) {
          return he(oe, oe, 0, 0, 1) || new ne(oe);
        }
      }, {
        key: "atEnd",
        value: function(oe) {
          return he(oe, oe, oe.content.size, oe.childCount, -1) || new ne(oe);
        }
      }, {
        key: "fromJSON",
        value: function(oe, ie) {
          if (!ie || !ie.type)
            throw RangeError("Invalid input for Selection.fromJSON");
          var re = H[ie.type];
          if (!re)
            throw RangeError("No selection type ".concat(ie.type, " defined"));
          return re.fromJSON(oe, ie);
        }
      }, {
        key: "jsonID",
        value: function(oe, ie) {
          if (oe in H)
            throw RangeError("Duplicate use of selection JSON ID " + oe);
          return H[oe] = ie, ie.prototype.jsonID = oe, ie;
        }
      }]), be;
    }();
    Q.prototype.visible = !0;
    var le = Y(function be(X, oe) {
      P(this, be), this.$from = X, this.$to = oe;
    }), Ce = !1;
    function Qe(be) {
      if (!Ce && !be.parent.inlineContent)
        Ce = !0, console.warn("TextSelection endpoint not pointing into a node with inline content (" + be.parent.type.name + ")");
    }
    var He = function(be) {
      c(oe, be);
      var X = d(oe);
      function oe(ie) {
        var re = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : ie;
        return P(this, oe), Qe(ie), Qe(re), X.call(this, ie, re);
      }
      return Y(oe, [{
        key: "$cursor",
        get: function() {
          return this.$anchor.pos == this.$head.pos ? this.$head : null;
        }
      }, {
        key: "map",
        value: function(re, Z) {
          var K = re.resolve(Z.map(this.head));
          if (!K.parent.inlineContent)
            return Q.near(K);
          var se = re.resolve(Z.map(this.anchor));
          return new oe(se.parent.inlineContent ? se : K, K);
        }
      }, {
        key: "replace",
        value: function(re) {
          var Z = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : q.Slice.empty;
          if (r(M(oe.prototype), "replace", this).call(this, re, Z), Z == q.Slice.empty) {
            var K = this.$from.marksAcross(this.$to);
            if (K)
              re.ensureMarks(K);
          }
        }
      }, {
        key: "eq",
        value: function(re) {
          return re instanceof oe && re.anchor == this.anchor && re.head == this.head;
        }
      }, {
        key: "getBookmark",
        value: function() {
          return new Be(this.anchor, this.head);
        }
      }, {
        key: "toJSON",
        value: function() {
          return {
            type: "text",
            anchor: this.anchor,
            head: this.head
          };
        }
      }], [{
        key: "fromJSON",
        value: function(re, Z) {
          if (typeof Z.anchor != "number" || typeof Z.head != "number")
            throw RangeError("Invalid input for TextSelection.fromJSON");
          return new oe(re.resolve(Z.anchor), re.resolve(Z.head));
        }
      }, {
        key: "create",
        value: function(re, Z) {
          var K = arguments.length > 2 && arguments[2] !== void 0 ? arguments[2] : Z, se = re.resolve(Z);
          return new this(se, K == Z ? se : re.resolve(K));
        }
      }, {
        key: "between",
        value: function(re, Z, K) {
          var se = re.pos - Z.pos;
          if (!K || se)
            K = se >= 0 ? 1 : -1;
          if (!Z.parent.inlineContent) {
            var ze = Q.findFrom(Z, K, !0) || Q.findFrom(Z, -K, !0);
            if (ze)
              Z = ze.$head;
            else
              return Q.near(Z, K);
          }
          if (!re.parent.inlineContent) {
            if (se == 0)
              re = Z;
            else if (re = (Q.findFrom(re, -K, !0) || Q.findFrom(re, K, !0)).$anchor, re.pos < Z.pos != se < 0)
              re = Z;
          }
          return new oe(re, Z);
        }
      }]), oe;
    }(Q);
    Q.jsonID("text", He);
    var Be = function() {
      function be(X, oe) {
        P(this, be), this.anchor = X, this.head = oe;
      }
      return Y(be, [{
        key: "map",
        value: function(oe) {
          return new be(oe.map(this.anchor), oe.map(this.head));
        }
      }, {
        key: "resolve",
        value: function(oe) {
          return He.between(oe.resolve(this.anchor), oe.resolve(this.head));
        }
      }]), be;
    }(), We = function(be) {
      c(oe, be);
      var X = d(oe);
      function oe(ie) {
        var re;
        P(this, oe);
        var Z = ie.nodeAfter, K = ie.node(0).resolve(ie.pos + Z.nodeSize);
        return re = X.call(this, ie, K), re.node = Z, re;
      }
      return Y(oe, [{
        key: "map",
        value: function(re, Z) {
          var K = Z.mapResult(this.anchor), { deleted: se, pos: ze } = K, Pe = re.resolve(ze);
          if (se)
            return Q.near(Pe);
          return new oe(Pe);
        }
      }, {
        key: "content",
        value: function() {
          return new q.Slice(q.Fragment.from(this.node), 0, 0);
        }
      }, {
        key: "eq",
        value: function(re) {
          return re instanceof oe && re.anchor == this.anchor;
        }
      }, {
        key: "toJSON",
        value: function() {
          return {
            type: "node",
            anchor: this.anchor
          };
        }
      }, {
        key: "getBookmark",
        value: function() {
          return new Oe(this.anchor);
        }
      }], [{
        key: "fromJSON",
        value: function(re, Z) {
          if (typeof Z.anchor != "number")
            throw RangeError("Invalid input for NodeSelection.fromJSON");
          return new oe(re.resolve(Z.anchor));
        }
      }, {
        key: "create",
        value: function(re, Z) {
          return new oe(re.resolve(Z));
        }
      }, {
        key: "isSelectable",
        value: function(re) {
          return !re.isText && re.type.spec.selectable !== !1;
        }
      }]), oe;
    }(Q);
    We.prototype.visible = !1, Q.jsonID("node", We);
    var Oe = function() {
      function be(X) {
        P(this, be), this.anchor = X;
      }
      return Y(be, [{
        key: "map",
        value: function(oe) {
          var ie = oe.mapResult(this.anchor), { deleted: re, pos: Z } = ie;
          return re ? new Be(Z, Z) : new be(Z);
        }
      }, {
        key: "resolve",
        value: function(oe) {
          var ie = oe.resolve(this.anchor), re = ie.nodeAfter;
          if (re && We.isSelectable(re))
            return new We(ie);
          return Q.near(ie);
        }
      }]), be;
    }(), ne = function(be) {
      c(oe, be);
      var X = d(oe);
      function oe(ie) {
        return P(this, oe), X.call(this, ie.resolve(0), ie.resolve(ie.content.size));
      }
      return Y(oe, [{
        key: "replace",
        value: function(re) {
          var Z = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : q.Slice.empty;
          if (Z == q.Slice.empty) {
            re.delete(0, re.doc.content.size);
            var K = Q.atStart(re.doc);
            if (!K.eq(re.selection))
              re.setSelection(K);
          } else
            r(M(oe.prototype), "replace", this).call(this, re, Z);
        }
      }, {
        key: "toJSON",
        value: function() {
          return {
            type: "all"
          };
        }
      }, {
        key: "map",
        value: function(re) {
          return new oe(re);
        }
      }, {
        key: "eq",
        value: function(re) {
          return re instanceof oe;
        }
      }, {
        key: "getBookmark",
        value: function() {
          return Ne;
        }
      }], [{
        key: "fromJSON",
        value: function(re) {
          return new oe(re);
        }
      }]), oe;
    }(Q);
    Q.jsonID("all", ne);
    var Ne = {
      map: function() {
        return this;
      },
      resolve: function(X) {
        return new ne(X);
      }
    };
    function he(be, X, oe, ie, re) {
      var Z = arguments.length > 5 && arguments[5] !== void 0 ? arguments[5] : !1;
      if (X.inlineContent)
        return He.create(be, oe);
      for (var K = ie - (re > 0 ? 0 : 1);re > 0 ? K < X.childCount : K >= 0; K += re) {
        var se = X.child(K);
        if (!se.isAtom) {
          var ze = he(be, se, oe + re, re < 0 ? se.childCount : 0, re, Z);
          if (ze)
            return ze;
        } else if (!Z && We.isSelectable(se))
          return We.create(be, oe - (re < 0 ? se.nodeSize : 0));
        oe += se.nodeSize * re;
      }
      return null;
    }
    function pe(be, X, oe) {
      var ie = be.steps.length - 1;
      if (ie < X)
        return;
      var re = be.steps[ie];
      if (!(re instanceof F.ReplaceStep || re instanceof F.ReplaceAroundStep))
        return;
      var Z = be.mapping.maps[ie], K;
      Z.forEach(function(se, ze, Pe, De) {
        if (K == null)
          K = De;
      }), be.setSelection(Q.near(be.doc.resolve(K), oe));
    }
    var xe = 1, ye = 2, me = 4, et = function(be) {
      c(oe, be);
      var X = d(oe);
      function oe(ie) {
        var re;
        return P(this, oe), re = X.call(this, ie.doc), re.curSelectionFor = 0, re.updated = 0, re.meta = Object.create(null), re.time = Date.now(), re.curSelection = ie.selection, re.storedMarks = ie.storedMarks, re;
      }
      return Y(oe, [{
        key: "selection",
        get: function() {
          if (this.curSelectionFor < this.steps.length)
            this.curSelection = this.curSelection.map(this.doc, this.mapping.slice(this.curSelectionFor)), this.curSelectionFor = this.steps.length;
          return this.curSelection;
        }
      }, {
        key: "setSelection",
        value: function(re) {
          if (re.$from.doc != this.doc)
            throw RangeError("Selection passed to setSelection must point at the current document");
          return this.curSelection = re, this.curSelectionFor = this.steps.length, this.updated = (this.updated | xe) & ~ye, this.storedMarks = null, this;
        }
      }, {
        key: "selectionSet",
        get: function() {
          return (this.updated & xe) > 0;
        }
      }, {
        key: "setStoredMarks",
        value: function(re) {
          return this.storedMarks = re, this.updated |= ye, this;
        }
      }, {
        key: "ensureMarks",
        value: function(re) {
          if (!q.Mark.sameSet(this.storedMarks || this.selection.$from.marks(), re))
            this.setStoredMarks(re);
          return this;
        }
      }, {
        key: "addStoredMark",
        value: function(re) {
          return this.ensureMarks(re.addToSet(this.storedMarks || this.selection.$head.marks()));
        }
      }, {
        key: "removeStoredMark",
        value: function(re) {
          return this.ensureMarks(re.removeFromSet(this.storedMarks || this.selection.$head.marks()));
        }
      }, {
        key: "storedMarksSet",
        get: function() {
          return (this.updated & ye) > 0;
        }
      }, {
        key: "addStep",
        value: function(re, Z) {
          r(M(oe.prototype), "addStep", this).call(this, re, Z), this.updated = this.updated & ~ye, this.storedMarks = null;
        }
      }, {
        key: "setTime",
        value: function(re) {
          return this.time = re, this;
        }
      }, {
        key: "replaceSelection",
        value: function(re) {
          return this.selection.replace(this, re), this;
        }
      }, {
        key: "replaceSelectionWith",
        value: function(re) {
          var Z = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : !0, K = this.selection;
          if (Z)
            re = re.mark(this.storedMarks || (K.empty ? K.$from.marks() : K.$from.marksAcross(K.$to) || q.Mark.none));
          return K.replaceWith(this, re), this;
        }
      }, {
        key: "deleteSelection",
        value: function() {
          return this.selection.replace(this), this;
        }
      }, {
        key: "insertText",
        value: function(re, Z, K) {
          var se = this.doc.type.schema;
          if (Z == null) {
            if (!re)
              return this.deleteSelection();
            return this.replaceSelectionWith(se.text(re), !0);
          } else {
            if (K == null)
              K = Z;
            if (!re)
              return this.deleteRange(Z, K);
            var ze = this.storedMarks;
            if (!ze) {
              var Pe = this.doc.resolve(Z);
              ze = K == Z ? Pe.marks() : Pe.marksAcross(this.doc.resolve(K));
            }
            if (this.replaceRangeWith(Z, K, se.text(re, ze)), !this.selection.empty && this.selection.to == Z + re.length)
              this.setSelection(Q.near(this.selection.$to));
            return this;
          }
        }
      }, {
        key: "setMeta",
        value: function(re, Z) {
          return this.meta[typeof re == "string" ? re : re.key] = Z, this;
        }
      }, {
        key: "getMeta",
        value: function(re) {
          return this.meta[typeof re == "string" ? re : re.key];
        }
      }, {
        key: "isGeneric",
        get: function() {
          for (var re in this.meta)
            return !1;
          return !0;
        }
      }, {
        key: "scrollIntoView",
        value: function() {
          return this.updated |= me, this;
        }
      }, {
        key: "scrolledIntoView",
        get: function() {
          return (this.updated & me) > 0;
        }
      }]), oe;
    }(F.Transform);
    function Ve(be, X) {
      return !X || !be ? be : be.bind(X);
    }
    var J = Y(function be(X, oe, ie) {
      P(this, be), this.name = X, this.init = Ve(oe.init, ie), this.apply = Ve(oe.apply, ie);
    }), ge = [new J("doc", {
      init: function(X) {
        return X.doc || X.schema.topNodeType.createAndFill();
      },
      apply: function(X) {
        return X.doc;
      }
    }), new J("selection", {
      init: function(X, oe) {
        return X.selection || Q.atStart(oe.doc);
      },
      apply: function(X) {
        return X.selection;
      }
    }), new J("storedMarks", {
      init: function(X) {
        return X.storedMarks || null;
      },
      apply: function(X, oe, ie, re) {
        return re.selection.$cursor ? X.storedMarks : null;
      }
    }), new J("scrollToSelection", {
      init: function() {
        return 0;
      },
      apply: function(X, oe) {
        return X.scrolledIntoView ? oe + 1 : oe;
      }
    })], Me = Y(function be(X, oe) {
      var ie = this;
      if (P(this, be), this.schema = X, this.plugins = [], this.pluginsByKey = Object.create(null), this.fields = ge.slice(), oe)
        oe.forEach(function(re) {
          if (ie.pluginsByKey[re.key])
            throw RangeError("Adding different instances of a keyed plugin (" + re.key + ")");
          if (ie.plugins.push(re), ie.pluginsByKey[re.key] = re, re.spec.state)
            ie.fields.push(new J(re.key, re.spec.state, re));
        });
    }), Re = function() {
      function be(X) {
        P(this, be), this.config = X;
      }
      return Y(be, [{
        key: "schema",
        get: function() {
          return this.config.schema;
        }
      }, {
        key: "plugins",
        get: function() {
          return this.config.plugins;
        }
      }, {
        key: "apply",
        value: function(oe) {
          return this.applyTransaction(oe).state;
        }
      }, {
        key: "filterTransaction",
        value: function(oe) {
          var ie = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : -1;
          for (var re = 0;re < this.config.plugins.length; re++)
            if (re != ie) {
              var Z = this.config.plugins[re];
              if (Z.spec.filterTransaction && !Z.spec.filterTransaction.call(Z, oe, this))
                return !1;
            }
          return !0;
        }
      }, {
        key: "applyTransaction",
        value: function(oe) {
          if (!this.filterTransaction(oe))
            return {
              state: this,
              transactions: []
            };
          var ie = [oe], re = this.applyInner(oe), Z = null;
          for (;; ) {
            var K = !1;
            for (var se = 0;se < this.config.plugins.length; se++) {
              var ze = this.config.plugins[se];
              if (ze.spec.appendTransaction) {
                var Pe = Z ? Z[se].n : 0, De = Z ? Z[se].state : this, Ge = Pe < ie.length && ze.spec.appendTransaction.call(ze, Pe ? ie.slice(Pe) : ie, De, re);
                if (Ge && re.filterTransaction(Ge, se)) {
                  if (Ge.setMeta("appendedTransaction", oe), !Z) {
                    Z = [];
                    for (var st = 0;st < this.config.plugins.length; st++)
                      Z.push(st < se ? {
                        state: re,
                        n: ie.length
                      } : {
                        state: this,
                        n: 0
                      });
                  }
                  ie.push(Ge), re = re.applyInner(Ge), K = !0;
                }
                if (Z)
                  Z[se] = {
                    state: re,
                    n: ie.length
                  };
              }
            }
            if (!K)
              return {
                state: re,
                transactions: ie
              };
          }
        }
      }, {
        key: "applyInner",
        value: function(oe) {
          if (!oe.before.eq(this.doc))
            throw RangeError("Applying a mismatched transaction");
          var ie = new be(this.config), re = this.config.fields;
          for (var Z = 0;Z < re.length; Z++) {
            var K = re[Z];
            ie[K.name] = K.apply(oe, this[K.name], this, ie);
          }
          return ie;
        }
      }, {
        key: "tr",
        get: function() {
          return new et(this);
        }
      }, {
        key: "reconfigure",
        value: function(oe) {
          var ie = new Me(this.schema, oe.plugins), re = ie.fields, Z = new be(ie);
          for (var K = 0;K < re.length; K++) {
            var se = re[K].name;
            Z[se] = this.hasOwnProperty(se) ? this[se] : re[K].init(oe, Z);
          }
          return Z;
        }
      }, {
        key: "toJSON",
        value: function(oe) {
          var ie = {
            doc: this.doc.toJSON(),
            selection: this.selection.toJSON()
          };
          if (this.storedMarks)
            ie.storedMarks = this.storedMarks.map(function(se) {
              return se.toJSON();
            });
          if (oe && T(oe) == "object")
            for (var re in oe) {
              if (re == "doc" || re == "selection")
                throw RangeError("The JSON fields `doc` and `selection` are reserved");
              var Z = oe[re], K = Z.spec.state;
              if (K && K.toJSON)
                ie[re] = K.toJSON.call(Z, this[Z.key]);
            }
          return ie;
        }
      }], [{
        key: "create",
        value: function(oe) {
          var ie = new Me(oe.doc ? oe.doc.type.schema : oe.schema, oe.plugins), re = new be(ie);
          for (var Z = 0;Z < ie.fields.length; Z++)
            re[ie.fields[Z].name] = ie.fields[Z].init(oe, re);
          return re;
        }
      }, {
        key: "fromJSON",
        value: function(oe, ie, re) {
          if (!ie)
            throw RangeError("Invalid input for EditorState.fromJSON");
          if (!oe.schema)
            throw RangeError("Required config field 'schema' missing");
          var Z = new Me(oe.schema, oe.plugins), K = new be(Z);
          return Z.fields.forEach(function(se) {
            if (se.name == "doc")
              K.doc = q.Node.fromJSON(oe.schema, ie.doc);
            else if (se.name == "selection")
              K.selection = Q.fromJSON(K.doc, ie.selection);
            else if (se.name == "storedMarks") {
              if (ie.storedMarks)
                K.storedMarks = ie.storedMarks.map(oe.schema.markFromJSON);
            } else {
              if (re)
                for (var ze in re) {
                  var Pe = re[ze], De = Pe.spec.state;
                  if (Pe.key == se.name && De && De.fromJSON && Object.prototype.hasOwnProperty.call(ie, ze)) {
                    K[se.name] = De.fromJSON.call(Pe, oe, ie[ze], K);
                    return;
                  }
                }
              K[se.name] = se.init(oe, K);
            }
          }), K;
        }
      }]), be;
    }();
    function Fe(be, X, oe) {
      for (var ie in be) {
        var re = be[ie];
        if (re instanceof Function)
          re = re.bind(X);
        else if (ie == "handleDOMEvents")
          re = Fe(re, X, {});
        oe[ie] = re;
      }
      return oe;
    }
    var Ke = function() {
      function be(X) {
        if (P(this, be), this.spec = X, this.props = {}, X.props)
          Fe(X.props, this, this.props);
        this.key = X.key ? X.key.key : ke("plugin");
      }
      return Y(be, [{
        key: "getState",
        value: function(oe) {
          return oe[this.key];
        }
      }]), be;
    }(), nt = Object.create(null);
    function ke(be) {
      if (be in nt)
        return be + "$" + ++nt[be];
      return nt[be] = 0, be + "$";
    }
    var $e = function() {
      function be() {
        var X = arguments.length > 0 && arguments[0] !== void 0 ? arguments[0] : "key";
        P(this, be), this.key = ke(X);
      }
      return Y(be, [{
        key: "get",
        value: function(oe) {
          return oe.config.pluginsByKey[this.key];
        }
      }, {
        key: "getState",
        value: function(oe) {
          return oe[this.key];
        }
      }]), be;
    }();
    t.AllSelection = ne, t.EditorState = Re, t.NodeSelection = We, t.Plugin = Ke, t.PluginKey = $e, t.Selection = Q, t.SelectionRange = le, t.TextSelection = He, t.Transaction = et;
  };
  xn["prosemirror-view"] = function(e, t, n) {
    function r(o, l) {
      return h(o) || c(o, l) || p(o, l) || s();
    }
    function s() {
      throw TypeError(`Invalid attempt to destructure non-iterable instance.
In order to be iterable, non-array objects must have a [Symbol.iterator]() method.`);
    }
    function c(o, l) {
      var i = o == null ? null : typeof Symbol < "u" && o[Symbol.iterator] || o["@@iterator"];
      if (i != null) {
        var a, u, m, w, S = [], L = !0, j = !1;
        try {
          if (m = (i = i.call(o)).next, l === 0) {
            if (Object(i) !== i)
              return;
            L = !1;
          } else
            for (;!(L = (a = m.call(i)).done) && (S.push(a.value), S.length !== l); L = !0)
              ;
        } catch (ue) {
          j = !0, u = ue;
        } finally {
          try {
            if (!L && i.return != null && (w = i.return(), Object(w) !== w))
              return;
          } finally {
            if (j)
              throw u;
          }
        }
        return S;
      }
    }
    function h(o) {
      if (Array.isArray(o))
        return o;
    }
    function d(o, l) {
      var i = typeof Symbol < "u" && o[Symbol.iterator] || o["@@iterator"];
      if (!i) {
        if (Array.isArray(o) || (i = p(o)) || l && o && typeof o.length === "number") {
          if (i)
            o = i;
          var a = 0, u = function() {};
          return { s: u, n: function() {
            if (a >= o.length)
              return { done: !0 };
            return { done: !1, value: o[a++] };
          }, e: function(j) {
            throw j;
          }, f: u };
        }
        throw TypeError(`Invalid attempt to iterate non-iterable instance.
In order to be iterable, non-array objects must have a [Symbol.iterator]() method.`);
      }
      var m = !0, w = !1, S;
      return { s: function() {
        i = i.call(o);
      }, n: function() {
        var j = i.next();
        return m = j.done, j;
      }, e: function(j) {
        w = !0, S = j;
      }, f: function() {
        try {
          if (!m && i.return != null)
            i.return();
        } finally {
          if (w)
            throw S;
        }
      } };
    }
    function p(o, l) {
      if (!o)
        return;
      if (typeof o === "string")
        return y(o, l);
      var i = Object.prototype.toString.call(o).slice(8, -1);
      if (i === "Object" && o.constructor)
        i = o.constructor.name;
      if (i === "Map" || i === "Set")
        return Array.from(o);
      if (i === "Arguments" || /^(?:Ui|I)nt(?:8|16|32)(?:Clamped)?Array$/.test(i))
        return y(o, l);
    }
    function y(o, l) {
      if (l == null || l > o.length)
        l = o.length;
      for (var i = 0, a = Array(l);i < l; i++)
        a[i] = o[i];
      return a;
    }
    function v() {
      if (typeof Reflect < "u" && Reflect.get)
        v = Reflect.get.bind();
      else
        v = function(l, i, a) {
          var u = M(l, i);
          if (!u)
            return;
          var m = Object.getOwnPropertyDescriptor(u, i);
          if (m.get)
            return m.get.call(arguments.length < 3 ? l : a);
          return m.value;
        };
      return v.apply(this, arguments);
    }
    function M(o, l) {
      while (!Object.prototype.hasOwnProperty.call(o, l))
        if (o = q(o), o === null)
          break;
      return o;
    }
    function T(o, l) {
      if (typeof l !== "function" && l !== null)
        throw TypeError("Super expression must either be null or a function");
      if (o.prototype = Object.create(l && l.prototype, { constructor: { value: o, writable: !0, configurable: !0 } }), Object.defineProperty(o, "prototype", { writable: !1 }), l)
        P(o, l);
    }
    function P(o, l) {
      return P = Object.setPrototypeOf ? Object.setPrototypeOf.bind() : function(a, u) {
        return a.__proto__ = u, a;
      }, P(o, l);
    }
    function I(o) {
      var l = V();
      return function() {
        var a = q(o), u;
        if (l) {
          var m = q(this).constructor;
          u = Reflect.construct(a, arguments, m);
        } else
          u = a.apply(this, arguments);
        return Y(this, u);
      };
    }
    function Y(o, l) {
      if (l && (F(l) === "object" || typeof l === "function"))
        return l;
      else if (l !== void 0)
        throw TypeError("Derived constructors may only return object or undefined");
      return ve(o);
    }
    function ve(o) {
      if (o === void 0)
        throw ReferenceError("this hasn't been initialised - super() hasn't been called");
      return o;
    }
    function V() {
      if (typeof Reflect > "u" || !Reflect.construct)
        return !1;
      if (Reflect.construct.sham)
        return !1;
      if (typeof Proxy === "function")
        return !0;
      try {
        return Boolean.prototype.valueOf.call(Reflect.construct(Boolean, [], function() {})), !0;
      } catch (o) {
        return !1;
      }
    }
    function q(o) {
      return q = Object.setPrototypeOf ? Object.getPrototypeOf.bind() : function(i) {
        return i.__proto__ || Object.getPrototypeOf(i);
      }, q(o);
    }
    function F(o) {
      return F = typeof Symbol == "function" && typeof Symbol.iterator == "symbol" ? function(l) {
        return typeof l;
      } : function(l) {
        return l && typeof Symbol == "function" && l.constructor === Symbol && l !== Symbol.prototype ? "symbol" : typeof l;
      }, F(o);
    }
    function H(o, l) {
      if (!(o instanceof l))
        throw TypeError("Cannot call a class as a function");
    }
    function Q(o, l) {
      for (var i = 0;i < l.length; i++) {
        var a = l[i];
        if (a.enumerable = a.enumerable || !1, a.configurable = !0, "value" in a)
          a.writable = !0;
        Object.defineProperty(o, Ce(a.key), a);
      }
    }
    function le(o, l, i) {
      if (l)
        Q(o.prototype, l);
      if (i)
        Q(o, i);
      return Object.defineProperty(o, "prototype", { writable: !1 }), o;
    }
    function Ce(o) {
      var l = Qe(o, "string");
      return F(l) === "symbol" ? l : String(l);
    }
    function Qe(o, l) {
      if (F(o) !== "object" || o === null)
        return o;
      var i = o[Symbol.toPrimitive];
      if (i !== void 0) {
        var a = i.call(o, l || "default");
        if (F(a) !== "object")
          return a;
        throw TypeError("@@toPrimitive must return a primitive value.");
      }
      return (l === "string" ? String : Number)(o);
    }
    var He = n("prosemirror-state"), Be = n("prosemirror-model"), We = n("prosemirror-transform"), Oe = function(l) {
      for (var i = 0;; i++)
        if (l = l.previousSibling, !l)
          return i;
    }, ne = function(l) {
      var i = l.assignedSlot || l.parentNode;
      return i && i.nodeType == 11 ? i.host : i;
    }, Ne = null, he = function(l, i, a) {
      var u = Ne || (Ne = document.createRange());
      return u.setEnd(l, a == null ? l.nodeValue.length : a), u.setStart(l, i || 0), u;
    }, pe = function() {
      Ne = null;
    }, xe = function(l, i, a, u) {
      return a && (me(l, i, a, u, -1) || me(l, i, a, u, 1));
    }, ye = /^(img|br|input|textarea|hr)$/i;
    function me(o, l, i, a, u) {
      var m;
      for (;; ) {
        if (o == i && l == a)
          return !0;
        if (l == (u < 0 ? 0 : et(o))) {
          var w = o.parentNode;
          if (!w || !Ve(w) || Ke(o) || ye.test(o.nodeName) || o.contentEditable == "false")
            return !1;
          l = Oe(o) + (u < 0 ? 0 : 1), o = w;
        } else if (Ve(o)) {
          var S = o.childNodes[l + (u < 0 ? -1 : 0)];
          if (Ve(S) && S.contentEditable == "false")
            if ((m = S.pmViewDesc) === null || m === void 0 ? void 0 : m.ignoreForSelection)
              l += u;
            else
              return !1;
          else
            o = S, l = u < 0 ? et(o) : 0;
        } else
          return !1;
      }
    }
    function et(o) {
      return o.nodeType == 3 ? o.nodeValue.length : o.childNodes.length;
    }
    function Ve(o) {
      return o.nodeType == 1;
    }
    function J(o) {
      return o.nodeType == 3;
    }
    function ge(o, l) {
      return l ? o.contains(Ve(l) ? l : l.parentNode) : !1;
    }
    function Me(o, l) {
      for (;; ) {
        if (J(o) && l)
          return o;
        if (Ve(o) && l > 0) {
          if (o.contentEditable == "false")
            return null;
          o = o.childNodes[l - 1], l = et(o);
        } else if (o.parentNode && !Ke(o))
          l = Oe(o), o = o.parentNode;
        else
          return null;
      }
    }
    function Re(o, l) {
      for (;; ) {
        if (J(o) && l < o.nodeValue.length)
          return o;
        if (Ve(o) && l < o.childNodes.length) {
          if (o.contentEditable == "false")
            return null;
          o = o.childNodes[l], l = 0;
        } else if (o.parentNode && !Ke(o))
          l = Oe(o) + 1, o = o.parentNode;
        else
          return null;
      }
    }
    function Fe(o, l, i) {
      for (var a = l == 0, u = l == et(o);a || u; ) {
        if (o == i)
          return !0;
        var m = Oe(o);
        if (o = o.parentNode, !o)
          return !1;
        a = a && m == 0, u = u && m == et(o);
      }
    }
    function Ke(o) {
      var l;
      for (var i = o;i; i = i.parentNode)
        if (l = i.pmViewDesc)
          break;
      return l && l.node && l.node.isBlock && (l.dom == o || l.contentDOM == o);
    }
    var nt = function(l) {
      return l.focusNode && xe(l.focusNode, l.focusOffset, l.anchorNode, l.anchorOffset);
    };
    function ke(o, l) {
      var i = document.createEvent("Event");
      return i.initEvent("keydown", !0, !0), i.keyCode = o, i.key = i.code = l, i;
    }
    function $e(o) {
      var l = o.activeElement;
      while (l && l.shadowRoot)
        l = l.shadowRoot.activeElement;
      return l;
    }
    function be(o, l, i) {
      if (o.caretPositionFromPoint)
        try {
          var a = o.caretPositionFromPoint(l, i);
          if (a)
            return {
              node: a.offsetNode,
              offset: Math.min(et(a.offsetNode), a.offset)
            };
        } catch (m) {}
      if (o.caretRangeFromPoint) {
        var u = o.caretRangeFromPoint(l, i);
        if (u)
          return {
            node: u.startContainer,
            offset: Math.min(et(u.startContainer), u.startOffset)
          };
      }
    }
    var X = typeof navigator < "u" ? navigator : null, oe = typeof document < "u" ? document : null, ie = X && X.userAgent || "", re = /Edge\/(\d+)/.exec(ie), Z = /MSIE \d/.exec(ie), K = /Trident\/(?:[7-9]|\d{2,})\..*rv:(\d+)/.exec(ie), se = !!(Z || K || re), ze = Z ? document.documentMode : K ? +K[1] : re ? +re[1] : 0, Pe = !se && /gecko\/(\d+)/i.test(ie);
    Pe && +(/Firefox\/(\d+)/.exec(ie) || [0, 0])[1];
    var De = !se && /Chrome\/(\d+)/.exec(ie), Ge = !!De, st = De ? +De[1] : 0, it = !se && !!X && /Apple Computer/.test(X.vendor), Mt = it && (/Mobile\/\w+/.test(ie) || !!X && X.maxTouchPoints > 2), gt = Mt || (X ? /Mac/.test(X.platform) : !1), Et = X ? /Win/.test(X.platform) : !1, _e = /Android \d/.test(ie), Ae = !!oe && "webkitFontSmoothing" in oe.documentElement.style, Xe = Ae ? +(/\bAppleWebKit\/(\d+)/.exec(navigator.userAgent) || [0, 0])[1] : 0;
    function Nt(o) {
      var l = o.defaultView && o.defaultView.visualViewport;
      if (l)
        return {
          left: 0,
          right: l.width,
          top: 0,
          bottom: l.height
        };
      return {
        left: 0,
        right: o.documentElement.clientWidth,
        top: 0,
        bottom: o.documentElement.clientHeight
      };
    }
    function kt(o, l) {
      return typeof o == "number" ? o : o[l];
    }
    function bt(o) {
      var l = o.getBoundingClientRect(), i = l.width / o.offsetWidth || 1, a = l.height / o.offsetHeight || 1;
      return {
        left: l.left,
        right: l.left + o.clientWidth * i,
        top: l.top,
        bottom: l.top + o.clientHeight * a
      };
    }
    function Bt(o, l, i) {
      if (!zn(l) && l.left == 0)
        return;
      var a = o.someProp("scrollThreshold") || 0, u = o.someProp("scrollMargin") || 5, m = o.dom.ownerDocument;
      for (var w = i || o.dom;; ) {
        if (!w)
          break;
        if (!Ve(w)) {
          w = ne(w);
          continue;
        }
        var S = w == m.body, L = S ? Nt(m) : bt(w), j = 0, ue = 0;
        if (l.top < L.top + kt(a, "top"))
          ue = -(L.top - l.top + kt(u, "top"));
        else if (l.bottom > L.bottom - kt(a, "bottom"))
          ue = l.bottom - l.top > L.bottom - L.top ? l.top + kt(u, "top") - L.top : l.bottom - L.bottom + kt(u, "bottom");
        if (l.left < L.left + kt(a, "left"))
          j = -(L.left - l.left + kt(u, "left"));
        else if (l.right > L.right - kt(a, "right"))
          j = l.right - L.right + kt(u, "right");
        if (j || ue)
          if (S)
            m.defaultView.scrollBy(j, ue);
          else {
            var Ie = w.scrollLeft, Se = w.scrollTop;
            if (ue)
              w.scrollTop += ue;
            if (j)
              w.scrollLeft += j;
            var Je = w.scrollLeft - Ie, at = w.scrollTop - Se;
            l = {
              left: l.left - Je,
              top: l.top - at,
              right: l.right - Je,
              bottom: l.bottom - at
            };
          }
        var ut = S ? "fixed" : getComputedStyle(w).position;
        if (/^(fixed|sticky)$/.test(ut))
          break;
        w = ut == "absolute" ? w.offsetParent : ne(w);
      }
    }
    function Ct(o) {
      var l = o.dom.getBoundingClientRect(), i = Math.max(0, l.top), a, u;
      for (var m = (l.left + l.right) / 2, w = i + 1;w < Math.min(innerHeight, l.bottom); w += 5) {
        var S = o.root.elementFromPoint(m, w);
        if (!S || S == o.dom || !o.dom.contains(S))
          continue;
        var L = S.getBoundingClientRect();
        if (L.top >= i - 20) {
          a = S, u = L.top;
          break;
        }
      }
      return {
        refDOM: a,
        refTop: u,
        stack: Jt(o.dom)
      };
    }
    function Jt(o) {
      var l = [], i = o.ownerDocument;
      for (var a = o;a; a = ne(a))
        if (l.push({
          dom: a,
          top: a.scrollTop,
          left: a.scrollLeft
        }), o == i)
          break;
      return l;
    }
    function qt(o) {
      var { refDOM: l, refTop: i, stack: a } = o, u = l ? l.getBoundingClientRect().top : 0;
      Wt(a, u == 0 ? 0 : u - i);
    }
    function Wt(o, l) {
      for (var i = 0;i < o.length; i++) {
        var a = o[i], { dom: u, top: m, left: w } = a;
        if (u.scrollTop != m + l)
          u.scrollTop = m + l;
        if (u.scrollLeft != w)
          u.scrollLeft = w;
      }
    }
    var Qt = null;
    function Dt(o) {
      if (o.setActive)
        return o.setActive();
      if (Qt)
        return o.focus(Qt);
      var l = Jt(o);
      if (o.focus(Qt == null ? {
        get preventScroll() {
          return Qt = {
            preventScroll: !0
          }, !0;
        }
      } : void 0), !Qt)
        Qt = !1, Wt(l, 0);
    }
    function Rt(o, l) {
      var i, a = 200000000, u, m = 0, { top: w, top: S } = l, L, j;
      for (var ue = o.firstChild, Ie = 0;ue; ue = ue.nextSibling, Ie++) {
        var Se = void 0;
        if (Ve(ue))
          Se = ue.getClientRects();
        else if (J(ue))
          Se = he(ue).getClientRects();
        else
          continue;
        for (var Je = 0;Je < Se.length; Je++) {
          var at = Se[Je];
          if (at.top <= w && at.bottom >= S) {
            w = Math.max(at.bottom, w), S = Math.min(at.top, S);
            var ut = at.left > l.left ? at.left - l.left : at.right < l.left ? l.left - at.right : 0;
            if (ut < a) {
              if (i = ue, a = ut, u = ut && J(i) ? {
                left: at.right < l.left ? at.right : at.left,
                top: l.top
              } : l, Ve(ue) && ut)
                m = Ie + (l.left >= (at.left + at.right) / 2 ? 1 : 0);
              continue;
            }
          } else if (at.top > l.top && !L && at.left <= l.left && at.right >= l.left)
            L = ue, j = {
              left: Math.max(at.left, Math.min(at.right, l.left)),
              top: at.top
            };
          if (!i && (l.left >= at.right && l.top >= at.top || l.left >= at.left && l.top >= at.bottom))
            m = Ie + 1;
        }
      }
      if (!i && L)
        i = L, u = j, a = 0;
      if (i && J(i))
        return Ut(i, u);
      if (!i || a)
        return {
          node: o,
          offset: m
        };
      return Rt(i, u);
    }
    function Ut(o, l) {
      var i = o.nodeValue.length, a = document.createRange(), u;
      for (var m = 0;m < i; m++) {
        a.setEnd(o, m + 1), a.setStart(o, m);
        var w = mn(a, 1);
        if (w.top == w.bottom)
          continue;
        if (pn(l, w)) {
          u = {
            node: o,
            offset: m + (l.left >= (w.left + w.right) / 2 ? 1 : 0)
          };
          break;
        }
      }
      return a.detach(), u || {
        node: o,
        offset: 0
      };
    }
    function pn(o, l) {
      return o.left >= l.left - 1 && o.left <= l.right + 1 && o.top >= l.top - 1 && o.top <= l.bottom + 1;
    }
    function An(o, l) {
      var i = o.parentNode;
      if (i && /^li$/i.test(i.nodeName) && l.left < o.getBoundingClientRect().left)
        return i;
      return o;
    }
    function kr(o, l, i) {
      var a = Rt(l, i), { node: u, offset: m } = a, w = -1;
      if (Ve(u) && !u.firstChild) {
        var S = u.getBoundingClientRect();
        w = S.left != S.right && i.left > (S.left + S.right) / 2 ? 1 : -1;
      }
      return o.docView.posFromDOM(u, m, w);
    }
    function jn(o, l, i, a) {
      var u = -1;
      for (var m = l, w = !1;; ) {
        if (m == o.dom)
          break;
        var S = o.docView.nearestDesc(m, !0), L = void 0;
        if (!S)
          return null;
        if (Ve(S.dom) && (S.node.isBlock && S.parent || !S.contentDOM) && ((L = S.dom.getBoundingClientRect()).width || L.height)) {
          if (S.node.isBlock && S.parent && !/^T(R|BODY|HEAD|FOOT)$/.test(S.dom.nodeName)) {
            if (!w && L.left > a.left || L.top > a.top)
              u = S.posBefore;
            else if (!w && L.right < a.left || L.bottom < a.top)
              u = S.posAfter;
            w = !0;
          }
          if (!S.contentDOM && u < 0 && !S.node.isText) {
            var j = S.node.isBlock ? a.top < (L.top + L.bottom) / 2 : a.left < (L.left + L.right) / 2;
            return j ? S.posBefore : S.posAfter;
          }
        }
        m = S.dom.parentNode;
      }
      return u > -1 ? u : o.docView.posFromDOM(l, i, -1);
    }
    function Qn(o, l, i) {
      var a = o.childNodes.length;
      if (a && i.top < i.bottom)
        for (var u = Math.max(0, Math.min(a - 1, Math.floor(a * (l.top - i.top) / (i.bottom - i.top)) - 2)), m = u;; ) {
          var w = o.childNodes[m];
          if (Ve(w)) {
            var S = w.getClientRects();
            for (var L = 0;L < S.length; L++) {
              var j = S[L];
              if (pn(l, j))
                return Qn(w, l, j);
            }
          }
          if ((m = (m + 1) % a) == u)
            break;
        }
      return o;
    }
    function qn(o, l) {
      var i = o.dom.ownerDocument, a, u = 0, m = be(i, l.left, l.top);
      if (m)
        a = m.node, u = m.offset;
      var w = (o.root.elementFromPoint ? o.root : i).elementFromPoint(l.left, l.top), S;
      if (!w || !o.dom.contains(w)) {
        var L = o.dom.getBoundingClientRect();
        if (!pn(l, L))
          return null;
        if (w = Qn(o.dom, l, L), !w)
          return null;
      }
      if (it) {
        for (var j = w;a && j; j = ne(j))
          if (j.draggable)
            a = void 0;
      }
      if (w = An(w, l), a) {
        if (Pe && Ve(a)) {
          if (u = Math.min(u, a.childNodes.length), u < a.childNodes.length) {
            var ue = a.childNodes[u], Ie;
            if (ue.nodeName == "IMG" && (Ie = ue.getBoundingClientRect()).right <= l.left && Ie.bottom > l.top)
              u++;
          }
        }
        var Se;
        if (Ae && u && Ve(a) && Ve(Se = a.childNodes[u - 1]) && Se.contentEditable == "false" && Se.getBoundingClientRect().top >= l.top)
          u--;
        if (a == o.dom && u == a.childNodes.length - 1 && Ve(a.lastChild) && l.top > a.lastChild.getBoundingClientRect().bottom)
          S = o.state.doc.content.size;
        else if (u == 0 || !Ve(a) || a.childNodes[u - 1].nodeName != "BR")
          S = jn(o, a, u, l);
      }
      if (S == null)
        S = kr(o, w, l);
      var Je = o.docView.nearestDesc(w, !0);
      return {
        pos: S,
        inside: Je ? Je.posAtStart - Je.border : -1
      };
    }
    function zn(o) {
      return o.top < o.bottom || o.left < o.right;
    }
    function mn(o, l) {
      var i = o.getClientRects();
      if (i.length) {
        var a = i[l < 0 ? 0 : i.length - 1];
        if (zn(a))
          return a;
      }
      return Array.prototype.find.call(i, zn) || o.getBoundingClientRect();
    }
    var G = /[\u0590-\u05f4\u0600-\u06ff\u0700-\u08ac]/;
    function U(o, l, i) {
      var a = o.docView.domFromPos(l, i < 0 ? -1 : 1), { node: u, offset: m, atom: w } = a, S = Ae || Pe;
      if (J(u))
        if (S && (G.test(u.nodeValue) || (i < 0 ? !m : m == u.nodeValue.length))) {
          var L = mn(he(u, m, m), i);
          if (Pe && m && /\s/.test(u.nodeValue[m - 1]) && m < u.nodeValue.length) {
            var j = mn(he(u, m - 1, m - 1), -1);
            if (j.top == L.top) {
              var ue = mn(he(u, m, m + 1), -1);
              if (ue.top != L.top)
                return A(ue, ue.left < j.left);
            }
          }
          return L;
        } else {
          var Ie = m, Se = m, Je = i < 0 ? 1 : -1;
          if (i < 0 && !m)
            Se++, Je = -1;
          else if (i >= 0 && m == u.nodeValue.length)
            Ie--, Je = 1;
          else if (i < 0)
            Ie--;
          else
            Se++;
          return A(mn(he(u, Ie, Se), Je), Je < 0);
        }
      var at = o.state.doc.resolve(l - (w || 0));
      if (!at.parent.inlineContent) {
        if (w == null && m && (i < 0 || m == et(u))) {
          var ut = u.childNodes[m - 1];
          if (Ve(ut))
            return C(ut.getBoundingClientRect(), !1);
        }
        if (w == null && m < et(u)) {
          var St = u.childNodes[m];
          if (Ve(St))
            return C(St.getBoundingClientRect(), !0);
        }
        return C(u.getBoundingClientRect(), i >= 0);
      }
      if (w == null && m && (i < 0 || m == et(u))) {
        var ft = u.childNodes[m - 1], Pt = J(ft) ? he(ft, et(ft) - (S ? 0 : 1)) : Ve(ft) && (ft.nodeName != "BR" || !ft.nextSibling) ? ft : null;
        if (Pt)
          return A(mn(Pt, 1), !1);
      }
      if (w == null && m < et(u)) {
        var zt = u.childNodes[m];
        while (zt.pmViewDesc && zt.pmViewDesc.ignoreForCoords)
          zt = zt.nextSibling;
        var Lt = !zt ? null : J(zt) ? he(zt, 0, S ? 0 : 1) : Ve(zt) ? zt : null;
        if (Lt)
          return A(mn(Lt, -1), !0);
      }
      return A(mn(J(u) ? he(u) : u, -i), i >= 0);
    }
    function A(o, l) {
      if (o.width == 0)
        return o;
      var i = l ? o.left : o.right;
      return {
        top: o.top,
        bottom: o.bottom,
        left: i,
        right: i
      };
    }
    function C(o, l) {
      if (o.height == 0)
        return o;
      var i = l ? o.top : o.bottom;
      return {
        top: i,
        bottom: i,
        left: o.left,
        right: o.right
      };
    }
    function D(o, l, i) {
      var a = o.state, u = o.root.activeElement;
      if (a != l)
        o.updateState(l);
      if (u != o.dom)
        o.focus();
      try {
        return i();
      } finally {
        if (a != l)
          o.updateState(a);
        if (u != o.dom && u)
          u.focus();
      }
    }
    function z(o, l, i) {
      var a = l.selection, u = i == "up" ? a.$from : a.$to;
      return D(o, l, function() {
        var m = o.docView.domFromPos(u.pos, i == "up" ? -1 : 1), w = m.node;
        for (;; ) {
          var S = o.docView.nearestDesc(w, !0);
          if (!S)
            break;
          if (S.node.isBlock) {
            w = S.contentDOM || S.dom;
            break;
          }
          w = S.dom.parentNode;
        }
        var L = U(o, u.pos, 1);
        for (var j = w.firstChild;j; j = j.nextSibling) {
          var ue = void 0;
          if (Ve(j))
            ue = j.getClientRects();
          else if (J(j))
            ue = he(j, 0, j.nodeValue.length).getClientRects();
          else
            continue;
          for (var Ie = 0;Ie < ue.length; Ie++) {
            var Se = ue[Ie];
            if (Se.bottom > Se.top + 1 && (i == "up" ? L.top - Se.top > (Se.bottom - L.top) * 2 : Se.bottom - L.bottom > (L.bottom - Se.top) * 2))
              return !1;
          }
        }
        return !0;
      });
    }
    var fe = /[\u0590-\u08ac]/;
    function je(o, l, i) {
      var a = l.selection.$head;
      if (!a.parent.isTextblock)
        return !1;
      var u = a.parentOffset, m = !u, w = u == a.parent.content.size, S = o.domSelection();
      if (!S)
        return a.pos == a.start() || a.pos == a.end();
      if (!fe.test(a.parent.textContent) || !S.modify)
        return i == "left" || i == "backward" ? m : w;
      return D(o, l, function() {
        var L = o.domSelectionRange(), { focusNode: j, focusOffset: ue, anchorNode: Ie, anchorOffset: Se } = L, Je = S.caretBidiLevel;
        S.modify("move", i, "character");
        var at = a.depth ? o.docView.domAfterPos(a.before()) : o.dom, ut = o.domSelectionRange(), { focusNode: St, focusOffset: ft } = ut, Pt = St && !ge(at, St) || j == St && ue == ft;
        try {
          if (S.collapse(Ie, Se), j && (j != Ie || ue != Se) && S.extend)
            S.extend(j, ue);
        } catch (zt) {}
        if (Je != null)
          S.caretBidiLevel = Je;
        return Pt;
      });
    }
    var Ye = null, tt = null, dt = !1;
    function xt(o, l, i) {
      if (Ye == l && tt == i)
        return dt;
      return Ye = l, tt = i, dt = i == "up" || i == "down" ? z(o, l, i) : je(o, l, i);
    }
    var ht = 0, At = 1, It = 2, wt = 3, Vt = function() {
      function o(l, i, a, u) {
        H(this, o), this.parent = l, this.children = i, this.dom = a, this.contentDOM = u, this.dirty = ht, a.pmViewDesc = this;
      }
      return le(o, [{
        key: "matchesWidget",
        value: function(i) {
          return !1;
        }
      }, {
        key: "matchesMark",
        value: function(i) {
          return !1;
        }
      }, {
        key: "matchesNode",
        value: function(i, a, u) {
          return !1;
        }
      }, {
        key: "matchesHack",
        value: function(i) {
          return !1;
        }
      }, {
        key: "parseRule",
        value: function(i) {
          return null;
        }
      }, {
        key: "stopEvent",
        value: function(i) {
          return !1;
        }
      }, {
        key: "size",
        get: function() {
          var i = 0;
          for (var a = 0;a < this.children.length; a++)
            i += this.children[a].size;
          return i;
        }
      }, {
        key: "border",
        get: function() {
          return 0;
        }
      }, {
        key: "destroy",
        value: function() {
          if (this.parent = void 0, this.dom.pmViewDesc == this)
            this.dom.pmViewDesc = void 0;
          for (var i = 0;i < this.children.length; i++)
            this.children[i].destroy();
        }
      }, {
        key: "posBeforeChild",
        value: function(i) {
          for (var a = 0, u = this.posAtStart;; a++) {
            var m = this.children[a];
            if (m == i)
              return u;
            u += m.size;
          }
        }
      }, {
        key: "posBefore",
        get: function() {
          return this.parent.posBeforeChild(this);
        }
      }, {
        key: "posAtStart",
        get: function() {
          return this.parent ? this.parent.posBeforeChild(this) + this.border : 0;
        }
      }, {
        key: "posAfter",
        get: function() {
          return this.posBefore + this.size;
        }
      }, {
        key: "posAtEnd",
        get: function() {
          return this.posAtStart + this.size - 2 * this.border;
        }
      }, {
        key: "localPosFromDOM",
        value: function(i, a, u) {
          if (this.contentDOM && ge(this.contentDOM, i))
            if (u < 0) {
              var m, w;
              if (i == this.contentDOM)
                m = i.childNodes[a - 1];
              else {
                while (i.parentNode != this.contentDOM)
                  i = i.parentNode;
                m = i.previousSibling;
              }
              while (m && !((w = m.pmViewDesc) && w.parent == this))
                m = m.previousSibling;
              return m ? this.posBeforeChild(w) + w.size : this.posAtStart;
            } else {
              var S, L;
              if (i == this.contentDOM)
                S = i.childNodes[a];
              else {
                while (i.parentNode != this.contentDOM)
                  i = i.parentNode;
                S = i.nextSibling;
              }
              while (S && !((L = S.pmViewDesc) && L.parent == this))
                S = S.nextSibling;
              return S ? this.posBeforeChild(L) : this.posAtEnd;
            }
          var j;
          if (i == this.dom && this.contentDOM)
            j = a > Oe(this.contentDOM);
          else if (this.contentDOM && this.contentDOM != this.dom && this.dom.contains(this.contentDOM))
            j = !!(i.compareDocumentPosition(this.contentDOM) & 4);
          else if (this.dom.firstChild) {
            if (a == 0)
              for (var ue = i;; ue = ue.parentNode) {
                if (ue == this.dom) {
                  j = !1;
                  break;
                }
                if (ue.previousSibling)
                  break;
              }
            if (j == null && a == i.childNodes.length)
              for (var Ie = i;; Ie = Ie.parentNode) {
                if (Ie == this.dom) {
                  j = !0;
                  break;
                }
                if (Ie.nextSibling)
                  break;
              }
          }
          return (j == null ? u > 0 : j) ? this.posAtEnd : this.posAtStart;
        }
      }, {
        key: "nearestDesc",
        value: function(i) {
          var a = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : !1;
          for (var u = !0, m = i;m; m = m.parentNode) {
            var w = this.getDesc(m), S = void 0;
            if (w && (!a || w.node))
              if (u && (S = w.nodeDOM) && !(Ve(S) ? ge(S, i) : S == i))
                u = !1;
              else
                return w;
          }
        }
      }, {
        key: "getDesc",
        value: function(i) {
          var a = i.pmViewDesc;
          for (var u = a;u; u = u.parent)
            if (u == this)
              return a;
        }
      }, {
        key: "posFromDOM",
        value: function(i, a, u) {
          for (var m = i;m; m = m.parentNode) {
            var w = this.getDesc(m);
            if (w)
              return w.localPosFromDOM(i, a, u);
          }
          return -1;
        }
      }, {
        key: "descAt",
        value: function(i) {
          for (var a = 0, u = 0;a < this.children.length; a++) {
            var m = this.children[a], w = u + m.size;
            if (u == i && w != u) {
              while (!m.border && m.children.length)
                for (var S = 0;S < m.children.length; S++) {
                  var L = m.children[S];
                  if (L.size) {
                    m = L;
                    break;
                  }
                }
              return m;
            }
            if (i < w)
              return m.descAt(i - u - m.border);
            u = w;
          }
        }
      }, {
        key: "domFromPos",
        value: function(i, a) {
          if (!this.contentDOM)
            return {
              node: this.dom,
              offset: 0,
              atom: i + 1
            };
          var u = 0, m = 0;
          for (var w = 0;u < this.children.length; u++) {
            var S = this.children[u], L = w + S.size;
            if (L > i) {
              m = i - w;
              break;
            }
            w = L;
          }
          if (m)
            return this.children[u].domFromPos(m - this.children[u].border, a);
          for (;u > 0; u--) {
            var j = this.children[u - 1];
            if (j.size || !(j instanceof ee || j instanceof R && j.side >= 0))
              break;
          }
          if (a <= 0) {
            var ue, Ie = !0;
            for (;; u--, Ie = !1)
              if (ue = u ? this.children[u - 1] : null, !ue || ue.dom.parentNode == this.contentDOM)
                break;
            if (ue && a && Ie && !ue.border && !ue.domAtom)
              return ue.domFromPos(ue.size, a);
            return {
              node: this.contentDOM,
              offset: ue ? Oe(ue.dom) + 1 : 0
            };
          } else {
            var Se, Je = !0;
            for (;; u++, Je = !1)
              if (Se = u < this.children.length ? this.children[u] : null, !Se || Se.dom.parentNode == this.contentDOM)
                break;
            if (Se && Je && !Se.border && !Se.domAtom)
              return Se.domFromPos(0, a);
            return {
              node: this.contentDOM,
              offset: Se ? Oe(Se.dom) : this.contentDOM.childNodes.length
            };
          }
        }
      }, {
        key: "parseRange",
        value: function(i, a) {
          var u = arguments.length > 2 && arguments[2] !== void 0 ? arguments[2] : 0;
          if (this.children.length == 0)
            return {
              node: this.contentDOM,
              from: i,
              to: a,
              fromOffset: 0,
              toOffset: this.contentDOM.childNodes.length
            };
          var m = -1, w = -1;
          for (var S = u, L = 0;; L++) {
            var j = this.children[L], ue = S + j.size;
            if (m == -1 && i <= ue) {
              var Ie = S + j.border;
              if (i >= Ie && a <= ue - j.border && j.node && j.contentDOM && this.contentDOM.contains(j.contentDOM))
                return j.parseRange(i, a, Ie);
              i = S;
              for (var Se = L;Se > 0; Se--) {
                var Je = this.children[Se - 1];
                if (Je.size && Je.dom.parentNode == this.contentDOM && !Je.emptyChildAt(1)) {
                  m = Oe(Je.dom) + 1;
                  break;
                }
                i -= Je.size;
              }
              if (m == -1)
                m = 0;
            }
            if (m > -1 && (ue > a || L == this.children.length - 1)) {
              a = ue;
              for (var at = L + 1;at < this.children.length; at++) {
                var ut = this.children[at];
                if (ut.size && ut.dom.parentNode == this.contentDOM && !ut.emptyChildAt(-1)) {
                  w = Oe(ut.dom);
                  break;
                }
                a += ut.size;
              }
              if (w == -1)
                w = this.contentDOM.childNodes.length;
              break;
            }
            S = ue;
          }
          return {
            node: this.contentDOM,
            from: i,
            to: a,
            fromOffset: m,
            toOffset: w
          };
        }
      }, {
        key: "emptyChildAt",
        value: function(i) {
          if (this.border || !this.contentDOM || !this.children.length)
            return !1;
          var a = this.children[i < 0 ? 0 : this.children.length - 1];
          return a.size == 0 || a.emptyChildAt(i);
        }
      }, {
        key: "domAfterPos",
        value: function(i) {
          var a = this.domFromPos(i, 0), { node: u, offset: m } = a;
          if (!Ve(u) || m == u.childNodes.length)
            throw RangeError("No node after pos " + i);
          return u.childNodes[m];
        }
      }, {
        key: "setSelection",
        value: function(i, a, u) {
          var m = arguments.length > 3 && arguments[3] !== void 0 ? arguments[3] : !1, w = Math.min(i, a), S = Math.max(i, a);
          for (var L = 0, j = 0;L < this.children.length; L++) {
            var ue = this.children[L], Ie = j + ue.size;
            if (w > j && S < Ie)
              return ue.setSelection(i - j - ue.border, a - j - ue.border, u, m);
            j = Ie;
          }
          var Se = this.domFromPos(i, i ? -1 : 1), Je = a == i ? Se : this.domFromPos(a, a ? -1 : 1), at = u.root.getSelection(), ut = u.domSelectionRange(), St = !1;
          if ((Pe || it) && i == a) {
            var ft = Se, { node: Pt, offset: zt } = ft;
            if (J(Pt)) {
              if (St = !!(zt && Pt.nodeValue[zt - 1] == `
`), St && zt == Pt.nodeValue.length)
                for (var Lt = Pt, Ht;Lt; Lt = Lt.parentNode) {
                  if (Ht = Lt.nextSibling) {
                    if (Ht.nodeName == "BR")
                      Se = Je = {
                        node: Ht.parentNode,
                        offset: Oe(Ht) + 1
                      };
                    break;
                  }
                  var Kt = Lt.pmViewDesc;
                  if (Kt && Kt.node && Kt.node.isBlock)
                    break;
                }
            } else {
              var Zt = Pt.childNodes[zt - 1];
              St = Zt && (Zt.nodeName == "BR" || Zt.contentEditable == "false");
            }
          }
          if (Pe && ut.focusNode && ut.focusNode != Je.node && Ve(ut.focusNode)) {
            var sn = ut.focusNode.childNodes[ut.focusOffset];
            if (sn && sn.contentEditable == "false")
              m = !0;
          }
          if (!(m || St && it) && xe(Se.node, Se.offset, ut.anchorNode, ut.anchorOffset) && xe(Je.node, Je.offset, ut.focusNode, ut.focusOffset))
            return;
          var ln = !1;
          if ((at.extend || i == a) && !(St && Pe)) {
            at.collapse(Se.node, Se.offset);
            try {
              if (i != a)
                at.extend(Je.node, Je.offset);
              ln = !0;
            } catch (zs) {}
          }
          if (!ln) {
            if (i > a) {
              var nn = Se;
              Se = Je, Je = nn;
            }
            var Kn = document.createRange();
            Kn.setEnd(Je.node, Je.offset), Kn.setStart(Se.node, Se.offset), at.removeAllRanges(), at.addRange(Kn);
          }
        }
      }, {
        key: "ignoreMutation",
        value: function(i) {
          return !this.contentDOM && i.type != "selection";
        }
      }, {
        key: "contentLost",
        get: function() {
          return this.contentDOM && this.contentDOM != this.dom && !this.dom.contains(this.contentDOM);
        }
      }, {
        key: "markDirty",
        value: function(i, a) {
          for (var u = 0, m = 0;m < this.children.length; m++) {
            var w = this.children[m], S = u + w.size;
            if (u == S ? i <= S && a >= u : i < S && a > u) {
              var L = u + w.border, j = S - w.border;
              if (i >= L && a <= j) {
                if (this.dirty = i == u || a == S ? It : At, i == L && a == j && (w.contentLost || w.dom.parentNode != this.contentDOM))
                  w.dirty = wt;
                else
                  w.markDirty(i - L, a - L);
                return;
              } else
                w.dirty = w.dom == w.contentDOM && w.dom.parentNode == this.contentDOM && !w.children.length ? It : wt;
            }
            u = S;
          }
          this.dirty = It;
        }
      }, {
        key: "markParentsDirty",
        value: function() {
          var i = 1;
          for (var a = this.parent;a; a = a.parent, i++) {
            var u = i == 1 ? It : At;
            if (a.dirty < u)
              a.dirty = u;
          }
        }
      }, {
        key: "domAtom",
        get: function() {
          return !1;
        }
      }, {
        key: "ignoreForCoords",
        get: function() {
          return !1;
        }
      }, {
        key: "ignoreForSelection",
        get: function() {
          return !1;
        }
      }, {
        key: "isText",
        value: function(i) {
          return !1;
        }
      }]), o;
    }(), R = function(o) {
      T(i, o);
      var l = I(i);
      function i(a, u, m, w) {
        var S;
        H(this, i);
        var L, j = u.type.toDOM;
        if (typeof j == "function")
          j = j(m, function() {
            if (!L)
              return w;
            if (L.parent)
              return L.parent.posBeforeChild(L);
          });
        if (!u.type.spec.raw) {
          var ue = Ve(j) ? j : document.createElement("span");
          if (ue != j)
            ue.appendChild(j);
          if (!ue.hasAttribute("contenteditable"))
            ue.contentEditable = "false";
          ue.classList.add("ProseMirror-widget");
        }
        return S = l.call(this, a, [], j, null), S.widget = u, S.widget = u, L = ve(S), S;
      }
      return le(i, [{
        key: "matchesWidget",
        value: function(u) {
          return this.dirty == ht && u.type.eq(this.widget.type);
        }
      }, {
        key: "parseRule",
        value: function() {
          return {
            ignore: !0
          };
        }
      }, {
        key: "stopEvent",
        value: function(u) {
          var m = this.widget.spec.stopEvent;
          return m ? m(u) : !1;
        }
      }, {
        key: "ignoreMutation",
        value: function(u) {
          return u.type != "selection" || this.widget.spec.ignoreSelection;
        }
      }, {
        key: "destroy",
        value: function() {
          this.widget.type.destroy(this.dom), v(q(i.prototype), "destroy", this).call(this);
        }
      }, {
        key: "domAtom",
        get: function() {
          return !0;
        }
      }, {
        key: "ignoreForSelection",
        get: function() {
          return !!this.widget.type.spec.relaxedSide;
        }
      }, {
        key: "side",
        get: function() {
          return this.widget.type.side;
        }
      }]), i;
    }(Vt), x = function(o) {
      T(i, o);
      var l = I(i);
      function i(a, u, m, w) {
        var S;
        return H(this, i), S = l.call(this, a, [], u, null), S.textDOM = m, S.text = w, S;
      }
      return le(i, [{
        key: "size",
        get: function() {
          return this.text.length;
        }
      }, {
        key: "localPosFromDOM",
        value: function(u, m) {
          if (u != this.textDOM)
            return this.posAtStart + (m ? this.size : 0);
          return this.posAtStart + m;
        }
      }, {
        key: "domFromPos",
        value: function(u) {
          return {
            node: this.textDOM,
            offset: u
          };
        }
      }, {
        key: "ignoreMutation",
        value: function(u) {
          return u.type === "characterData" && u.target.nodeValue == u.oldValue;
        }
      }]), i;
    }(Vt), f = function(o) {
      T(i, o);
      var l = I(i);
      function i(a, u, m, w, S) {
        var L;
        return H(this, i), L = l.call(this, a, [], m, w), L.mark = u, L.spec = S, L;
      }
      return le(i, [{
        key: "parseRule",
        value: function() {
          if (this.dirty & wt || this.mark.type.spec.reparseInView)
            return null;
          return {
            mark: this.mark.type.name,
            attrs: this.mark.attrs,
            contentElement: this.contentDOM
          };
        }
      }, {
        key: "matchesMark",
        value: function(u) {
          return this.dirty != wt && this.mark.eq(u);
        }
      }, {
        key: "markDirty",
        value: function(u, m) {
          if (v(q(i.prototype), "markDirty", this).call(this, u, m), this.dirty != ht) {
            var w = this.parent;
            while (!w.node)
              w = w.parent;
            if (w.dirty < this.dirty)
              w.dirty = this.dirty;
            this.dirty = ht;
          }
        }
      }, {
        key: "slice",
        value: function(u, m, w) {
          var S = i.create(this.parent, this.mark, !0, w), L = this.children, j = this.size;
          if (m < j)
            L = zo(L, m, j, w);
          if (u > 0)
            L = zo(L, 0, u, w);
          for (var ue = 0;ue < L.length; ue++)
            L[ue].parent = S;
          return S.children = L, S;
        }
      }, {
        key: "ignoreMutation",
        value: function(u) {
          return this.spec.ignoreMutation ? this.spec.ignoreMutation(u) : v(q(i.prototype), "ignoreMutation", this).call(this, u);
        }
      }, {
        key: "destroy",
        value: function() {
          if (this.spec.destroy)
            this.spec.destroy();
          v(q(i.prototype), "destroy", this).call(this);
        }
      }], [{
        key: "create",
        value: function(u, m, w, S) {
          var L = S.nodeViews[m.type.name], j = L && L(m, S, w);
          if (!j || !j.dom)
            j = Be.DOMSerializer.renderSpec(document, m.type.spec.toDOM(m, w), null, m.attrs);
          return new i(u, m, j.dom, j.contentDOM || j.dom, j);
        }
      }]), i;
    }(Vt), g = function(o) {
      T(i, o);
      var l = I(i);
      function i(a, u, m, w, S, L, j) {
        var ue;
        return H(this, i), ue = l.call(this, a, [], S, L), ue.node = u, ue.outerDeco = m, ue.innerDeco = w, ue.nodeDOM = j, ue;
      }
      return le(i, [{
        key: "parseRule",
        value: function(u) {
          var m = this;
          if (this.node.type.spec.reparseInView)
            return null;
          var w = {
            node: this.node.type.name,
            attrs: this.node.attrs
          };
          if (this.node.type.whitespace == "pre")
            w.preserveWhitespace = "full";
          if (!this.contentDOM)
            w.getContent = function() {
              return m.node.content;
            };
          else if (!this.contentLost)
            w.contentElement = this.contentDOM;
          else {
            for (var S = this.children.length - 1;S >= 0; S--) {
              var L = this.children[S];
              if (this.dom.contains(L.dom.parentNode)) {
                w.contentElement = L.dom.parentNode;
                break;
              }
            }
            if (!w.contentElement) {
              var j = u && u.find(function(ue) {
                return Ve(ue) && u.indexOf(ue.parentNode) < 0 && m.dom.contains(ue);
              });
              if (j)
                w.contentElement = j;
              else
                w.getContent = function() {
                  return Be.Fragment.empty;
                };
            }
          }
          return w;
        }
      }, {
        key: "matchesNode",
        value: function(u, m, w) {
          return this.dirty == ht && u.eq(this.node) && cn(m, this.outerDeco) && w.eq(this.innerDeco);
        }
      }, {
        key: "size",
        get: function() {
          return this.node.nodeSize;
        }
      }, {
        key: "border",
        get: function() {
          return this.node.isLeaf ? 0 : 1;
        }
      }, {
        key: "updateChildren",
        value: function(u, m) {
          var w = this, S = this.node.inlineContent, L = m, j = u.composing ? this.localCompositionInfo(u, m) : null, ue = j && j.pos > -1 ? j : null, Ie = j && j.pos < 0, Se = new Zn(this, ue && ue.node, u), Je = this.node.inlineContent, at = Je && this.node.isBlock;
          if (Ls(this.node, this.innerDeco, function(ut, St, ft) {
            if (ut.spec.marks)
              Se.syncToMarks(ut.spec.marks, S, u, St);
            else if (ut.type.side >= 0 && !ft)
              Se.syncToMarks(St == w.node.childCount ? Be.Mark.none : w.node.child(St).marks, S, u, St);
            Se.placeWidget(ut, u, L);
          }, function(ut, St, ft, Pt) {
            if (Se.syncToMarks(ut.marks, S, u, Pt), at && ut.isAtom && !ut.isText)
              Se.addHackNode("IMG", Se.top);
            var zt;
            if (Se.findNodeMatch(ut, St, ft, Pt))
              ;
            else if (Ie && u.state.selection.from > L && u.state.selection.to < L + ut.nodeSize && (zt = Se.findIndexWithChild(j.node)) > -1 && Se.updateNodeAt(ut, St, ft, zt, u))
              ;
            else if (Se.updateNextNode(ut, St, ft, u, Pt, L))
              ;
            else
              Se.addNode(ut, St, ft, u, L);
            if (L += ut.nodeSize, Je)
              at = ut.isAtom && !ut.isText;
          }), Se.syncToMarks([], S, u, 0), this.node.isTextblock)
            Se.addTextblockHacks();
          if (Se.destroyRest(), Se.changed || this.dirty == It) {
            if (ue)
              this.protectLocalComposition(u, ue);
            if (Te(this.contentDOM, this.children, u), Mt)
              ia(this.dom);
          }
        }
      }, {
        key: "localCompositionInfo",
        value: function(u, m) {
          var w = u.state.selection, { from: S, to: L } = w;
          if (!(u.state.selection instanceof He.TextSelection) || S < m || L > m + this.node.content.size)
            return null;
          var j = u.input.compositionNode;
          if (!j || !this.dom.contains(j.parentNode))
            return null;
          if (this.node.inlineContent) {
            var ue = j.nodeValue, Ie = aa(this.node.content, ue, S - m, L - m);
            return Ie < 0 ? null : {
              node: j,
              pos: Ie,
              text: ue
            };
          } else
            return {
              node: j,
              pos: -1,
              text: ""
            };
        }
      }, {
        key: "protectLocalComposition",
        value: function(u, m) {
          var { node: w, pos: S, text: L } = m;
          if (this.getDesc(w))
            return;
          var j = w;
          for (;; j = j.parentNode) {
            if (j.parentNode == this.contentDOM)
              break;
            while (j.previousSibling)
              j.parentNode.removeChild(j.previousSibling);
            while (j.nextSibling)
              j.parentNode.removeChild(j.nextSibling);
            if (j.pmViewDesc)
              j.pmViewDesc = void 0;
          }
          var ue = new x(this, j, w, L);
          u.input.compositionNodes.push(ue), this.children = zo(this.children, S, S + L.length, u, ue);
        }
      }, {
        key: "update",
        value: function(u, m, w, S) {
          if (this.dirty == wt || !u.sameMarkup(this.node))
            return !1;
          return this.updateInner(u, m, w, S), !0;
        }
      }, {
        key: "updateInner",
        value: function(u, m, w, S) {
          if (this.updateOuterDeco(m), this.node = u, this.innerDeco = w, this.contentDOM)
            this.updateChildren(S, this.posAtStart);
          this.dirty = ht;
        }
      }, {
        key: "updateOuterDeco",
        value: function(u) {
          if (cn(u, this.outerDeco))
            return;
          var m = !Ve(this.nodeDOM), w = this.dom;
          if (this.dom = pt(this.dom, this.nodeDOM, ot(this.outerDeco, this.node, m), ot(u, this.node, m)), this.dom != w)
            w.pmViewDesc = void 0, this.dom.pmViewDesc = this;
          this.outerDeco = u;
        }
      }, {
        key: "selectNode",
        value: function() {
          if (Ve(this.nodeDOM)) {
            if (this.nodeDOM.classList.add("ProseMirror-selectednode"), this.contentDOM || !this.node.type.spec.draggable)
              this.nodeDOM.draggable = !0;
          }
        }
      }, {
        key: "deselectNode",
        value: function() {
          if (Ve(this.nodeDOM)) {
            if (this.nodeDOM.classList.remove("ProseMirror-selectednode"), this.contentDOM || !this.node.type.spec.draggable)
              this.nodeDOM.removeAttribute("draggable");
          }
        }
      }, {
        key: "domAtom",
        get: function() {
          return this.node.isAtom;
        }
      }], [{
        key: "create",
        value: function(u, m, w, S, L, j) {
          var ue = L.nodeViews[m.type.name], Ie, Se = ue && ue(m, L, function() {
            if (!Ie)
              return j;
            if (Ie.parent)
              return Ie.parent.posBeforeChild(Ie);
          }, w, S), Je = Se && Se.dom, at = Se && Se.contentDOM;
          if (m.isText) {
            if (!Je)
              Je = document.createTextNode(m.text);
            else if (!J(Je))
              throw RangeError("Text must be rendered as a DOM text node");
          } else if (!Je) {
            var ut = Be.DOMSerializer.renderSpec(document, m.type.spec.toDOM(m), null, m.attrs);
            Je = ut.dom, at = ut.contentDOM;
          }
          if (!at && !m.isText && Je.nodeName != "BR") {
            if (!Je.hasAttribute("contenteditable"))
              Je.contentEditable = "false";
            if (m.type.spec.draggable)
              Je.draggable = !0;
          }
          var St = Je;
          if (Je = Gt(Je, w, m), Se)
            return Ie = new ce(u, m, w, S, Je, at || null, St, Se);
          else if (m.isText)
            return new B(u, m, w, S, Je, St);
          else
            return new i(u, m, w, S, Je, at || null, St);
        }
      }]), i;
    }(Vt);
    function E(o, l, i, a, u) {
      Gt(a, l, o);
      var m = new g(void 0, o, l, i, a, a, a);
      if (m.contentDOM)
        m.updateChildren(u, 0);
      return m;
    }
    var B = function(o) {
      T(i, o);
      var l = I(i);
      function i(a, u, m, w, S, L) {
        return H(this, i), l.call(this, a, u, m, w, S, null, L);
      }
      return le(i, [{
        key: "parseRule",
        value: function() {
          var u = this.nodeDOM.parentNode;
          while (u && u != this.dom && !u.pmIsDeco)
            u = u.parentNode;
          return {
            skip: u || !0
          };
        }
      }, {
        key: "update",
        value: function(u, m, w, S) {
          if (this.dirty == wt || this.dirty != ht && !this.inParent() || !u.sameMarkup(this.node))
            return !1;
          if (this.updateOuterDeco(m), (this.dirty != ht || u.text != this.node.text) && u.text != this.nodeDOM.nodeValue) {
            if (this.nodeDOM.nodeValue = u.text, S.trackWrites == this.nodeDOM)
              S.trackWrites = null;
          }
          return this.node = u, this.dirty = ht, !0;
        }
      }, {
        key: "inParent",
        value: function() {
          var u = this.parent.contentDOM;
          for (var m = this.nodeDOM;m; m = m.parentNode)
            if (m == u)
              return !0;
          return !1;
        }
      }, {
        key: "domFromPos",
        value: function(u) {
          return {
            node: this.nodeDOM,
            offset: u
          };
        }
      }, {
        key: "localPosFromDOM",
        value: function(u, m, w) {
          if (u == this.nodeDOM)
            return this.posAtStart + Math.min(m, this.node.text.length);
          return v(q(i.prototype), "localPosFromDOM", this).call(this, u, m, w);
        }
      }, {
        key: "ignoreMutation",
        value: function(u) {
          return u.type != "characterData" && u.type != "selection";
        }
      }, {
        key: "slice",
        value: function(u, m, w) {
          var S = this.node.cut(u, m), L = document.createTextNode(S.text);
          return new i(this.parent, S, this.outerDeco, this.innerDeco, L, L);
        }
      }, {
        key: "markDirty",
        value: function(u, m) {
          if (v(q(i.prototype), "markDirty", this).call(this, u, m), this.dom != this.nodeDOM && (u == 0 || m == this.nodeDOM.nodeValue.length))
            this.dirty = wt;
        }
      }, {
        key: "domAtom",
        get: function() {
          return !1;
        }
      }, {
        key: "isText",
        value: function(u) {
          return this.node.text == u;
        }
      }]), i;
    }(g), ee = function(o) {
      T(i, o);
      var l = I(i);
      function i() {
        return H(this, i), l.apply(this, arguments);
      }
      return le(i, [{
        key: "parseRule",
        value: function() {
          return {
            ignore: !0
          };
        }
      }, {
        key: "matchesHack",
        value: function(u) {
          return this.dirty == ht && this.dom.nodeName == u;
        }
      }, {
        key: "domAtom",
        get: function() {
          return !0;
        }
      }, {
        key: "ignoreForCoords",
        get: function() {
          return this.dom.nodeName == "IMG";
        }
      }]), i;
    }(Vt), ce = function(o) {
      T(i, o);
      var l = I(i);
      function i(a, u, m, w, S, L, j, ue) {
        var Ie;
        return H(this, i), Ie = l.call(this, a, u, m, w, S, L, j), Ie.spec = ue, Ie;
      }
      return le(i, [{
        key: "update",
        value: function(u, m, w, S) {
          if (this.dirty == wt)
            return !1;
          if (this.spec.update && (this.node.type == u.type || this.spec.multiType)) {
            var L = this.spec.update(u, m, w);
            if (L)
              this.updateInner(u, m, w, S);
            return L;
          } else if (!this.contentDOM && !u.isLeaf)
            return !1;
          else
            return v(q(i.prototype), "update", this).call(this, u, m, w, S);
        }
      }, {
        key: "selectNode",
        value: function() {
          this.spec.selectNode ? this.spec.selectNode() : v(q(i.prototype), "selectNode", this).call(this);
        }
      }, {
        key: "deselectNode",
        value: function() {
          this.spec.deselectNode ? this.spec.deselectNode() : v(q(i.prototype), "deselectNode", this).call(this);
        }
      }, {
        key: "setSelection",
        value: function(u, m, w, S) {
          this.spec.setSelection ? this.spec.setSelection(u, m, w.root) : v(q(i.prototype), "setSelection", this).call(this, u, m, w, S);
        }
      }, {
        key: "destroy",
        value: function() {
          if (this.spec.destroy)
            this.spec.destroy();
          v(q(i.prototype), "destroy", this).call(this);
        }
      }, {
        key: "stopEvent",
        value: function(u) {
          return this.spec.stopEvent ? this.spec.stopEvent(u) : !1;
        }
      }, {
        key: "ignoreMutation",
        value: function(u) {
          return this.spec.ignoreMutation ? this.spec.ignoreMutation(u) : v(q(i.prototype), "ignoreMutation", this).call(this, u);
        }
      }]), i;
    }(g);
    function Te(o, l, i) {
      var a = o.firstChild, u = !1;
      for (var m = 0;m < l.length; m++) {
        var w = l[m], S = w.dom;
        if (S.parentNode == o) {
          while (S != a)
            a = Bn(a), u = !0;
          a = a.nextSibling;
        } else
          u = !0, o.insertBefore(S, a);
        if (w instanceof f) {
          var L = a ? a.previousSibling : o.lastChild;
          Te(w.contentDOM, w.children, i), a = L ? L.nextSibling : o.firstChild;
        }
      }
      while (a)
        a = Bn(a), u = !0;
      if (u && i.trackWrites == o)
        i.trackWrites = null;
    }
    var qe = function(l) {
      if (l)
        this.nodeName = l;
    };
    qe.prototype = Object.create(null);
    var rt = [new qe];
    function ot(o, l, i) {
      if (o.length == 0)
        return rt;
      var a = i ? rt[0] : new qe, u = [a];
      for (var m = 0;m < o.length; m++) {
        var w = o[m].type.attrs;
        if (!w)
          continue;
        if (w.nodeName)
          u.push(a = new qe(w.nodeName));
        for (var S in w) {
          var L = w[S];
          if (L == null)
            continue;
          if (i && u.length == 1)
            u.push(a = new qe(l.isInline ? "span" : "div"));
          if (S == "class")
            a.class = (a.class ? a.class + " " : "") + L;
          else if (S == "style")
            a.style = (a.style ? a.style + ";" : "") + L;
          else if (S != "nodeName")
            a[S] = L;
        }
      }
      return u;
    }
    function pt(o, l, i, a) {
      if (i == rt && a == rt)
        return l;
      var u = l;
      for (var m = 0;m < a.length; m++) {
        var w = a[m], S = i[m];
        if (m) {
          var L = void 0;
          if (S && S.nodeName == w.nodeName && u != o && (L = u.parentNode) && L.nodeName.toLowerCase() == w.nodeName)
            u = L;
          else
            L = document.createElement(w.nodeName), L.pmIsDeco = !0, L.appendChild(u), S = rt[0], u = L;
        }
        Ot(u, S || rt[0], w);
      }
      return u;
    }
    function Ot(o, l, i) {
      for (var a in l)
        if (a != "class" && a != "style" && a != "nodeName" && !(a in i))
          o.removeAttribute(a);
      for (var u in i)
        if (u != "class" && u != "style" && u != "nodeName" && i[u] != l[u])
          o.setAttribute(u, i[u]);
      if (l.class != i.class) {
        var m = l.class ? l.class.split(" ").filter(Boolean) : [], w = i.class ? i.class.split(" ").filter(Boolean) : [];
        for (var S = 0;S < m.length; S++)
          if (w.indexOf(m[S]) == -1)
            o.classList.remove(m[S]);
        for (var L = 0;L < w.length; L++)
          if (m.indexOf(w[L]) == -1)
            o.classList.add(w[L]);
        if (o.classList.length == 0)
          o.removeAttribute("class");
      }
      if (l.style != i.style) {
        if (l.style) {
          var j = /\s*([\w\-\xa1-\uffff]+)\s*:(?:"(?:\x5c.|[^"])*"|'(?:\x5c.|[^'])*'|\(.*?\)|[^;])*/g, ue;
          while (ue = j.exec(l.style))
            o.style.removeProperty(ue[1]);
        }
        if (i.style)
          o.style.cssText += i.style;
      }
    }
    function Gt(o, l, i) {
      return pt(o, o, rt, ot(l, i, !Ve(o)));
    }
    function cn(o, l) {
      if (o.length != l.length)
        return !1;
      for (var i = 0;i < o.length; i++)
        if (!o[i].type.eq(l[i].type))
          return !1;
      return !0;
    }
    function Bn(o) {
      var l = o.nextSibling;
      return o.parentNode.removeChild(o), l;
    }
    var Zn = function() {
      function o(l, i, a) {
        H(this, o), this.lock = i, this.view = a, this.index = 0, this.stack = [], this.changed = !1, this.top = l, this.preMatch = eo(l.node.content, l);
      }
      return le(o, [{
        key: "destroyBetween",
        value: function(i, a) {
          if (i == a)
            return;
          for (var u = i;u < a; u++)
            this.top.children[u].destroy();
          this.top.children.splice(i, a - i), this.changed = !0;
        }
      }, {
        key: "destroyRest",
        value: function() {
          this.destroyBetween(this.index, this.top.children.length);
        }
      }, {
        key: "syncToMarks",
        value: function(i, a, u, m) {
          var w = 0, S = this.stack.length >> 1, L = Math.min(S, i.length);
          while (w < L && (w == S - 1 ? this.top : this.stack[w + 1 << 1]).matchesMark(i[w]) && i[w].type.spec.spanning !== !1)
            w++;
          while (w < S)
            this.destroyRest(), this.top.dirty = ht, this.index = this.stack.pop(), this.top = this.stack.pop(), S--;
          while (S < i.length) {
            this.stack.push(this.top, this.index + 1);
            var j = -1, ue = this.top.children.length;
            if (m < this.preMatch.index)
              ue = Math.min(this.index + 3, ue);
            for (var Ie = this.index;Ie < ue; Ie++) {
              var Se = this.top.children[Ie];
              if (Se.matchesMark(i[S]) && !this.isLocked(Se.dom)) {
                j = Ie;
                break;
              }
            }
            if (j < 0 && this.index < this.top.children.length) {
              var Je = this.top.children[this.index];
              if (Je instanceof f && Je.dirty != wt && Je.mark.type == i[S].type && Je.spec.update && !this.isLocked(Je.dom) && Je.spec.update(i[S]))
                Je.mark = i[S], j = this.index, this.changed = !0;
            }
            if (j > -1) {
              if (j > this.index)
                this.changed = !0, this.destroyBetween(this.index, j);
              this.top = this.top.children[this.index];
            } else {
              var at = f.create(this.top, i[S], a, u);
              this.top.children.splice(this.index, 0, at), this.top = at, this.changed = !0;
            }
            this.index = 0, S++;
          }
        }
      }, {
        key: "findNodeMatch",
        value: function(i, a, u, m) {
          var w = -1, S;
          if (m >= this.preMatch.index && (S = this.preMatch.matches[m - this.preMatch.index]).parent == this.top && S.matchesNode(i, a, u))
            w = this.top.children.indexOf(S, this.index);
          else
            for (var L = this.index, j = Math.min(this.top.children.length, L + 5);L < j; L++) {
              var ue = this.top.children[L];
              if (ue.matchesNode(i, a, u) && !this.preMatch.matched.has(ue)) {
                w = L;
                break;
              }
            }
          if (w < 0)
            return !1;
          return this.destroyBetween(this.index, w), this.index++, !0;
        }
      }, {
        key: "updateNodeAt",
        value: function(i, a, u, m, w) {
          var S = this.top.children[m];
          if (S.dirty == wt && S.dom == S.contentDOM)
            S.dirty = It;
          if (!S.update(i, a, u, w))
            return !1;
          return this.destroyBetween(this.index, m), this.index++, !0;
        }
      }, {
        key: "findIndexWithChild",
        value: function(i) {
          for (;; ) {
            var a = i.parentNode;
            if (!a)
              return -1;
            if (a == this.top.contentDOM) {
              var u = i.pmViewDesc;
              if (u) {
                for (var m = this.index;m < this.top.children.length; m++)
                  if (this.top.children[m] == u)
                    return m;
              }
              return -1;
            }
            i = a;
          }
        }
      }, {
        key: "updateNextNode",
        value: function(i, a, u, m, w, S) {
          for (var L = this.index;L < this.top.children.length; L++) {
            var j = this.top.children[L];
            if (j instanceof g) {
              var ue = this.preMatch.matched.get(j);
              if (ue != null && ue != w)
                return !1;
              var Ie = j.dom, Se = void 0, Je = this.isLocked(Ie) && !(i.isText && j.node && j.node.isText && j.nodeDOM.nodeValue == i.text && j.dirty != wt && cn(a, j.outerDeco));
              if (!Je && j.update(i, a, u, m)) {
                if (this.destroyBetween(this.index, L), j.dom != Ie)
                  this.changed = !0;
                return this.index++, !0;
              } else if (!Je && (Se = this.recreateWrapper(j, i, a, u, m, S))) {
                if (this.destroyBetween(this.index, L), this.top.children[this.index] = Se, Se.contentDOM)
                  Se.dirty = It, Se.updateChildren(m, S + 1), Se.dirty = ht;
                return this.changed = !0, this.index++, !0;
              }
              break;
            }
          }
          return !1;
        }
      }, {
        key: "recreateWrapper",
        value: function(i, a, u, m, w, S) {
          if (i.dirty || a.isAtom || !i.children.length || !i.node.content.eq(a.content) || !cn(u, i.outerDeco) || !m.eq(i.innerDeco))
            return null;
          var L = g.create(this.top, a, u, m, w, S);
          if (L.contentDOM) {
            L.children = i.children, i.children = [];
            var j = d(L.children), ue;
            try {
              for (j.s();!(ue = j.n()).done; ) {
                var Ie = ue.value;
                Ie.parent = L;
              }
            } catch (Se) {
              j.e(Se);
            } finally {
              j.f();
            }
          }
          return i.destroy(), L;
        }
      }, {
        key: "addNode",
        value: function(i, a, u, m, w) {
          var S = g.create(this.top, i, a, u, m, w);
          if (S.contentDOM)
            S.updateChildren(m, w + 1);
          this.top.children.splice(this.index++, 0, S), this.changed = !0;
        }
      }, {
        key: "placeWidget",
        value: function(i, a, u) {
          var m = this.index < this.top.children.length ? this.top.children[this.index] : null;
          if (m && m.matchesWidget(i) && (i == m.widget || !m.widget.type.toDOM.parentNode))
            this.index++;
          else {
            var w = new R(this.top, i, a, u);
            this.top.children.splice(this.index++, 0, w), this.changed = !0;
          }
        }
      }, {
        key: "addTextblockHacks",
        value: function() {
          var i = this.top.children[this.index - 1], a = this.top;
          while (i instanceof f)
            a = i, i = a.children[a.children.length - 1];
          if (!i || !(i instanceof B) || /\n$/.test(i.node.text) || this.view.requiresGeckoHackNode && /\s$/.test(i.node.text)) {
            if ((it || Ge) && i && i.dom.contentEditable == "false")
              this.addHackNode("IMG", a);
            this.addHackNode("BR", this.top);
          }
        }
      }, {
        key: "addHackNode",
        value: function(i, a) {
          if (a == this.top && this.index < a.children.length && a.children[this.index].matchesHack(i))
            this.index++;
          else {
            var u = document.createElement(i);
            if (i == "IMG")
              u.className = "ProseMirror-separator", u.alt = "";
            if (i == "BR")
              u.className = "ProseMirror-trailingBreak";
            var m = new ee(this.top, [], u, null);
            if (a != this.top)
              a.children.push(m);
            else
              a.children.splice(this.index++, 0, m);
            this.changed = !0;
          }
        }
      }, {
        key: "isLocked",
        value: function(i) {
          return this.lock && (i == this.lock || Ve(i) && i.contains(this.lock.parentNode));
        }
      }]), o;
    }();
    function eo(o, l) {
      var i = l, a = i.children.length, u = o.childCount, m = /* @__PURE__ */ new Map, w = [];
      e:
        while (u > 0) {
          var S = void 0;
          for (;; )
            if (a) {
              var L = i.children[a - 1];
              if (L instanceof f)
                i = L, a = L.children.length;
              else {
                S = L, a--;
                break;
              }
            } else if (i == l)
              break e;
            else
              a = i.parent.children.indexOf(i), i = i.parent;
          var j = S.node;
          if (!j)
            continue;
          if (j != o.child(u - 1))
            break;
          --u, m.set(S, u), w.push(S);
        }
      return {
        index: u,
        matched: m,
        matches: w.reverse()
      };
    }
    function sa(o, l) {
      return o.type.side - l.type.side;
    }
    function Ls(o, l, i, a) {
      var u = l.locals(o), m = 0;
      if (u.length == 0) {
        for (var w = 0;w < o.childCount; w++) {
          var S = o.child(w);
          a(S, u, l.forChild(m, S), w), m += S.nodeSize;
        }
        return;
      }
      var L = 0, j = [], ue = null;
      for (var Ie = 0;; ) {
        var Se = void 0, Je = void 0;
        while (L < u.length && u[L].to == m) {
          var at = u[L++];
          if (at.widget)
            if (!Se)
              Se = at;
            else
              (Je || (Je = [Se])).push(at);
        }
        if (Se)
          if (Je) {
            Je.sort(sa);
            for (var ut = 0;ut < Je.length; ut++)
              i(Je[ut], Ie, !!ue);
          } else
            i(Se, Ie, !!ue);
        var St = void 0, ft = void 0;
        if (ue)
          ft = -1, St = ue, ue = null;
        else if (Ie < o.childCount)
          ft = Ie, St = o.child(Ie++);
        else
          break;
        for (var Pt = 0;Pt < j.length; Pt++)
          if (j[Pt].to <= m)
            j.splice(Pt--, 1);
        while (L < u.length && u[L].from <= m && u[L].to > m)
          j.push(u[L++]);
        var zt = m + St.nodeSize;
        if (St.isText) {
          var Lt = zt;
          if (L < u.length && u[L].from < Lt)
            Lt = u[L].from;
          for (var Ht = 0;Ht < j.length; Ht++)
            if (j[Ht].to < Lt)
              Lt = j[Ht].to;
          if (Lt < zt)
            ue = St.cut(Lt - m), St = St.cut(0, Lt - m), zt = Lt, ft = -1;
        } else
          while (L < u.length && u[L].to < zt)
            L++;
        var Kt = St.isInline && !St.isLeaf ? j.filter(function(Zt) {
          return !Zt.inline;
        }) : j.slice();
        a(St, Kt, l.forChild(m, St), ft), m = zt;
      }
    }
    function ia(o) {
      if (o.nodeName == "UL" || o.nodeName == "OL") {
        var l = o.style.cssText;
        o.style.cssText = l + "; list-style: square !important", window.getComputedStyle(o).listStyle, o.style.cssText = l;
      }
    }
    function aa(o, l, i, a) {
      for (var u = 0, m = 0;u < o.childCount && m <= a; ) {
        var w = o.child(u++), S = m;
        if (m += w.nodeSize, !w.isText)
          continue;
        var L = w.text;
        while (u < o.childCount) {
          var j = o.child(u++);
          if (m += j.nodeSize, !j.isText)
            break;
          L += j.text;
        }
        if (m >= i) {
          if (m >= a && L.slice(a - l.length - S, a - S) == l)
            return a - l.length;
          var ue = S < a ? L.lastIndexOf(l, a - S - 1) : -1;
          if (ue >= 0 && ue + l.length + S >= i)
            return S + ue;
          if (i == a && L.length >= a + l.length - S && L.slice(a - S, a - S + l.length) == l)
            return a;
        }
      }
      return -1;
    }
    function zo(o, l, i, a, u) {
      var m = [];
      for (var w = 0, S = 0;w < o.length; w++) {
        var L = o[w], j = S, ue = S += L.size;
        if (j >= i || ue <= l)
          m.push(L);
        else {
          if (j < l)
            m.push(L.slice(0, l - j, a));
          if (u)
            m.push(u), u = void 0;
          if (ue > i)
            m.push(L.slice(i - j, L.size, a));
        }
      }
      return m;
    }
    function k(o) {
      var l = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : null, i = o.domSelectionRange(), a = o.state.doc;
      if (!i.focusNode)
        return null;
      var u = o.docView.nearestDesc(i.focusNode), m = u && u.size == 0, w = o.docView.posFromDOM(i.focusNode, i.focusOffset, 1);
      if (w < 0)
        return null;
      var S = a.resolve(w), L, j;
      if (nt(i)) {
        L = w;
        while (u && !u.node)
          u = u.parent;
        if (u && u.node.isAtom && He.NodeSelection.isSelectable(u.node) && u.parent && !(u.node.isInline && Fe(i.focusNode, i.focusOffset, u.dom))) {
          var ue = u.posBefore;
          j = new He.NodeSelection(w == ue ? S : a.resolve(ue));
        } else if (Pe && l == "key" && w > o.state.selection.to && Ve(i.focusNode) && i.focusOffset == i.focusNode.childNodes.length && u && u.posAtStart > o.state.selection.to)
          for (var Ie = i.focusNode;; Ie = Ie.parentNode) {
            if (getComputedStyle(Ie).overflow != "visible") {
              j = He.Selection.findFrom(a.resolve(u.posAtStart), 1);
              break;
            }
            if (Ie == u.dom || Ie.nextSibling || !Ie.parentNode || !Ve(Ie.parentNode))
              break;
          }
      } else {
        if (i instanceof o.dom.ownerDocument.defaultView.Selection && i.rangeCount > 1) {
          var Se = w, Je = w;
          for (var at = 0;at < i.rangeCount; at++) {
            var ut = i.getRangeAt(at);
            Se = Math.min(Se, o.docView.posFromDOM(ut.startContainer, ut.startOffset, 1)), Je = Math.max(Je, o.docView.posFromDOM(ut.endContainer, ut.endOffset, -1));
          }
          if (Se < 0)
            return null;
          var St = Je == o.state.selection.anchor ? [Je, Se] : [Se, Je], ft = r(St, 2);
          L = ft[0], w = ft[1], S = a.resolve(w);
        } else
          L = o.docView.posFromDOM(i.anchorNode, i.anchorOffset, 1);
        if (L < 0)
          return null;
      }
      var Pt = a.resolve(L);
      if (!j) {
        var zt = l == "pointer" || o.state.selection.head < S.pos && !m ? 1 : -1;
        j = Le(o, Pt, S, zt);
      }
      return j;
    }
    function b(o) {
      return o.editable ? o.hasFocus() : lt(o) && document.activeElement && document.activeElement.contains(o.dom);
    }
    function N(o) {
      var l = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : !1, i = o.state.selection;
      if (we(o, i), !b(o))
        return;
      var a = o.input.mouseDown;
      if (!l && Ge && a) {
        var u = o.domSelectionRange(), m = o.domObserver.currentSelection;
        if (u.anchorNode && m.anchorNode && xe(u.anchorNode, u.anchorOffset, m.anchorNode, m.anchorOffset) && a.delaySelUpdate()) {
          o.domObserver.setCurSelection();
          return;
        }
      }
      if (o.domObserver.disconnectSelection(), o.cursorWrapper)
        ae(o);
      else {
        var { anchor: w, head: S } = i, L, j;
        if (O && !(i instanceof He.TextSelection)) {
          if (!i.$from.parent.inlineContent)
            L = _(o, i.from);
          if (!i.empty && !i.$from.parent.inlineContent)
            j = _(o, i.to);
        }
        if (o.docView.setSelection(w, S, o, l), O) {
          if (L)
            te(L);
          if (j)
            te(j);
        }
        if (i.visible)
          o.dom.classList.remove("ProseMirror-hideselection");
        else if (o.dom.classList.add("ProseMirror-hideselection"), "onselectionchange" in document)
          de(o);
      }
      o.domObserver.setCurSelection(), o.domObserver.connectSelection();
    }
    var O = it || Ge && st < 63;
    function _(o, l) {
      var i = o.docView.domFromPos(l, 0), { node: a, offset: u } = i, m = u < a.childNodes.length ? a.childNodes[u] : null, w = u ? a.childNodes[u - 1] : null;
      if (it && m && m.contentEditable == "false")
        return W(m);
      if ((!m || m.contentEditable == "false") && (!w || w.contentEditable == "false")) {
        if (m)
          return W(m);
        else if (w)
          return W(w);
      }
    }
    function W(o) {
      if (o.contentEditable = "true", it && o.draggable)
        o.draggable = !1, o.wasDraggable = !0;
      return o;
    }
    function te(o) {
      if (o.contentEditable = "false", o.wasDraggable)
        o.draggable = !0, o.wasDraggable = null;
    }
    function de(o) {
      var l = o.dom.ownerDocument;
      l.removeEventListener("selectionchange", o.input.hideSelectionGuard);
      var i = o.domSelectionRange(), { anchorNode: a, anchorOffset: u } = i;
      l.addEventListener("selectionchange", o.input.hideSelectionGuard = function() {
        if (i.anchorNode != a || i.anchorOffset != u)
          l.removeEventListener("selectionchange", o.input.hideSelectionGuard), setTimeout(function() {
            if (!b(o) || o.state.selection.visible)
              o.dom.classList.remove("ProseMirror-hideselection");
          }, 20);
      });
    }
    function ae(o) {
      var l = o.domSelection();
      if (!l)
        return;
      var i = o.cursorWrapper.dom, a = i.nodeName == "IMG";
      if (a)
        l.collapse(i.parentNode, Oe(i) + 1);
      else
        l.collapse(i, 0);
      if (!a && !o.state.selection.visible && se && ze <= 11)
        i.disabled = !0, i.disabled = !1;
    }
    function we(o, l) {
      if (l instanceof He.NodeSelection) {
        var i = o.docView.descAt(l.from);
        if (i != o.lastSelectedViewDesc) {
          if (Ee(o), i)
            i.selectNode();
          o.lastSelectedViewDesc = i;
        }
      } else
        Ee(o);
    }
    function Ee(o) {
      if (o.lastSelectedViewDesc) {
        if (o.lastSelectedViewDesc.parent)
          o.lastSelectedViewDesc.deselectNode();
        o.lastSelectedViewDesc = void 0;
      }
    }
    function Le(o, l, i, a) {
      return o.someProp("createSelectionBetween", function(u) {
        return u(o, l, i);
      }) || He.TextSelection.between(l, i, a);
    }
    function Ue(o) {
      if (o.editable && !o.hasFocus())
        return !1;
      return lt(o);
    }
    function lt(o) {
      var l = o.domSelectionRange();
      if (!l.anchorNode)
        return !1;
      try {
        return ge(o.dom, l.anchorNode) && (o.editable || ge(o.dom, l.focusNode));
      } catch (i) {
        return !1;
      }
    }
    function yt(o) {
      var l = o.docView.domFromPos(o.state.selection.anchor, 0), i = o.domSelectionRange();
      return xe(l.node, l.offset, i.anchorNode, i.anchorOffset);
    }
    function jt(o, l) {
      var i = o.selection, { $anchor: a, $head: u } = i, m = l > 0 ? a.max(u) : a.min(u), w = !m.parent.inlineContent ? m : m.depth ? o.doc.resolve(l > 0 ? m.after() : m.before()) : null;
      return w && He.Selection.findFrom(w, l);
    }
    function Ft(o, l) {
      return o.dispatch(o.state.tr.setSelection(l).scrollIntoView()), !0;
    }
    function Xt(o, l, i) {
      var a = o.state.selection;
      if (a instanceof He.TextSelection) {
        if (i.indexOf("s") > -1) {
          var u = a.$head, m = u.textOffset ? null : l < 0 ? u.nodeBefore : u.nodeAfter;
          if (!m || m.isText || !m.isLeaf)
            return !1;
          var w = o.state.doc.resolve(u.pos + m.nodeSize * (l < 0 ? -1 : 1));
          return Ft(o, new He.TextSelection(a.$anchor, w));
        } else if (!a.empty)
          return !1;
        else if (o.endOfTextblock(l > 0 ? "forward" : "backward")) {
          var S = jt(o.state, l);
          if (S && S instanceof He.NodeSelection)
            return Ft(o, S);
          return !1;
        } else if (!(gt && i.indexOf("m") > -1)) {
          var L = a.$head, j = L.textOffset ? null : l < 0 ? L.nodeBefore : L.nodeAfter, ue;
          if (!j || j.isText)
            return !1;
          var Ie = l < 0 ? L.pos - j.nodeSize : L.pos;
          if (!(j.isAtom || (ue = o.docView.descAt(Ie)) && !ue.contentDOM))
            return !1;
          if (He.NodeSelection.isSelectable(j))
            return Ft(o, new He.NodeSelection(l < 0 ? o.state.doc.resolve(L.pos - j.nodeSize) : L));
          else
            return Ft(o, new He.TextSelection(o.state.doc.resolve(l < 0 ? Ie : Ie + j.nodeSize)));
        }
      } else if (a instanceof He.NodeSelection && a.node.isInline)
        return Ft(o, new He.TextSelection(l > 0 ? a.$to : a.$from));
      else {
        var Se = jt(o.state, l);
        if (Se)
          return Ft(o, Se);
        return !1;
      }
    }
    function gn(o, l) {
      var i = o.pmViewDesc;
      return i ? i.size == 0 && (l < 0 || o.nextSibling || o.nodeName != "BR") : Ve(o) && o.contentEditable == "false";
    }
    function On(o, l) {
      return l < 0 ? Bo(o) : er(o);
    }
    function Bo(o) {
      var l = o.domSelectionRange(), { focusNode: i, focusOffset: a } = l;
      if (!i)
        return;
      var u, m, w = !1;
      if (Pe && Ve(i) && a < et(i) && gn(i.childNodes[a], -1))
        w = !0;
      for (;; )
        if (a > 0) {
          if (!Ve(i))
            break;
          var S = i.childNodes[a - 1];
          if (gn(S, -1))
            u = i, m = --a;
          else if (J(S))
            i = S, a = i.nodeValue.length;
          else
            break;
        } else if (Ir(i))
          break;
        else {
          var L = i.previousSibling;
          while (L && gn(L, -1))
            u = i.parentNode, m = Oe(L), L = L.previousSibling;
          if (!L) {
            if (i = i.parentNode, i == o.dom)
              break;
            a = 0;
          } else
            i = L, a = et(i);
        }
      if (w)
        la(o, i, a);
      else if (u)
        la(o, u, m);
    }
    function er(o) {
      var l = o.domSelectionRange(), { focusNode: i, focusOffset: a } = l;
      if (!i)
        return;
      var u = et(i), m, w;
      for (;; )
        if (a < u) {
          if (!Ve(i))
            break;
          var S = i.childNodes[a];
          if (gn(S, 1))
            m = i, w = ++a;
          else
            break;
        } else if (Ir(i))
          break;
        else {
          var L = i.nextSibling;
          while (L && gn(L, 1))
            m = L.parentNode, w = Oe(L) + 1, L = L.nextSibling;
          if (!L) {
            if (i = i.parentNode, i == o.dom)
              break;
            a = u = 0;
          } else
            i = L, a = 0, u = et(i);
        }
      if (m)
        la(o, m, w);
    }
    function Ir(o) {
      var l = o.pmViewDesc;
      return l && l.node && l.node.isBlock;
    }
    function Lr(o, l) {
      while (o && l == o.childNodes.length && !Ke(o))
        l = Oe(o) + 1, o = o.parentNode;
      while (o && l < o.childNodes.length) {
        var i = o.childNodes[l];
        if (J(i))
          return i;
        if (Ve(i) && i.contentEditable == "false")
          break;
        o = i, l = 0;
      }
    }
    function Fo(o, l) {
      while (o && !l && !Ke(o))
        l = Oe(o), o = o.parentNode;
      while (o && l) {
        var i = o.childNodes[l - 1];
        if (J(i))
          return i;
        if (Ve(i) && i.contentEditable == "false")
          break;
        o = i, l = o.childNodes.length;
      }
    }
    function la(o, l, i) {
      if (!J(l)) {
        var a, u;
        if (u = Lr(l, i))
          l = u, i = 0;
        else if (a = Fo(l, i))
          l = a, i = a.nodeValue.length;
      }
      var m = o.domSelection();
      if (!m)
        return;
      if (nt(m)) {
        var w = document.createRange();
        w.setEnd(l, i), w.setStart(l, i), m.removeAllRanges(), m.addRange(w);
      } else if (m.extend)
        m.extend(l, i);
      o.domObserver.setCurSelection();
      var S = o.state;
      setTimeout(function() {
        if (o.state == S)
          N(o);
      }, 50);
    }
    function bc(o, l) {
      var i = o.state.doc.resolve(l);
      if (!(Ge || Et) && i.parent.inlineContent) {
        var a = o.coordsAtPos(l);
        if (l > i.start()) {
          var u = o.coordsAtPos(l - 1), m = (u.top + u.bottom) / 2;
          if (m > a.top && m < a.bottom && Math.abs(u.left - a.left) > 1)
            return u.left < a.left ? "ltr" : "rtl";
        }
        if (l < i.end()) {
          var w = o.coordsAtPos(l + 1), S = (w.top + w.bottom) / 2;
          if (S > a.top && S < a.bottom && Math.abs(w.left - a.left) > 1)
            return w.left > a.left ? "ltr" : "rtl";
        }
      }
      var L = getComputedStyle(o.dom).direction;
      return L == "rtl" ? "rtl" : "ltr";
    }
    function wc(o, l, i) {
      var a = o.state.selection;
      if (a instanceof He.TextSelection && !a.empty || i.indexOf("s") > -1)
        return !1;
      if (gt && i.indexOf("m") > -1)
        return !1;
      var { $from: u, $to: m } = a;
      if (!u.parent.inlineContent || o.endOfTextblock(l < 0 ? "up" : "down")) {
        var w = jt(o.state, l);
        if (w && w instanceof He.NodeSelection)
          return Ft(o, w);
      }
      if (!u.parent.inlineContent) {
        var S = l < 0 ? u : m, L = a instanceof He.AllSelection ? He.Selection.near(S, l) : He.Selection.findFrom(S, l);
        return L ? Ft(o, L) : !1;
      }
      return !1;
    }
    function Sc(o, l) {
      if (!(o.state.selection instanceof He.TextSelection))
        return !0;
      var i = o.state.selection, { $head: a, $anchor: u, empty: m } = i;
      if (!a.sameParent(u))
        return !0;
      if (!m)
        return !1;
      if (o.endOfTextblock(l > 0 ? "forward" : "backward"))
        return !0;
      var w = !a.textOffset && (l < 0 ? a.nodeBefore : a.nodeAfter);
      if (w && !w.isText) {
        var S = o.state.tr;
        if (l < 0)
          S.delete(a.pos - w.nodeSize, a.pos);
        else
          S.delete(a.pos, a.pos + w.nodeSize);
        return o.dispatch(S), !0;
      }
      return !1;
    }
    function xc(o, l, i) {
      o.domObserver.stop(), l.contentEditable = i, o.domObserver.start();
    }
    function Ch(o) {
      if (!it || o.state.selection.$head.parentOffset > 0)
        return !1;
      var l = o.domSelectionRange(), { focusNode: i, focusOffset: a } = l;
      if (i && Ve(i) && a == 0 && i.firstChild && Ve(i.firstChild) && i.firstChild.contentEditable == "false") {
        var u = i.firstChild;
        xc(o, u, "true"), setTimeout(function() {
          return xc(o, u, "false");
        }, 20);
      }
      return !1;
    }
    function Eh(o) {
      var l = "";
      if (o.ctrlKey)
        l += "c";
      if (o.metaKey)
        l += "m";
      if (o.altKey)
        l += "a";
      if (o.shiftKey)
        l += "s";
      return l;
    }
    function Nh(o, l) {
      var i = l.keyCode, a = Eh(l);
      if (i == 8 || gt && i == 72 && a == "c")
        return Sc(o, -1) || On(o, -1);
      else if (i == 46 && !l.shiftKey || gt && i == 68 && a == "c")
        return Sc(o, 1) || On(o, 1);
      else if (i == 13 || i == 27)
        return !0;
      else if (i == 37 || gt && i == 66 && a == "c") {
        var u = i == 37 ? bc(o, o.state.selection.from) == "ltr" ? -1 : 1 : -1;
        return Xt(o, u, a) || On(o, u);
      } else if (i == 39 || gt && i == 70 && a == "c") {
        var m = i == 39 ? bc(o, o.state.selection.from) == "ltr" ? 1 : -1 : 1;
        return Xt(o, m, a) || On(o, m);
      } else if (i == 38 || gt && i == 80 && a == "c")
        return wc(o, -1, a) || On(o, -1);
      else if (i == 40 || gt && i == 78 && a == "c")
        return Ch(o) || wc(o, 1, a) || On(o, 1);
      else if (a == (gt ? "m" : "c") && (i == 66 || i == 73 || i == 89 || i == 90))
        return !0;
      return !1;
    }
    function ca(o, l) {
      o.someProp("transformCopied", function(ft) {
        l = ft(l, o);
      });
      var i = [], a = l, { content: u, openStart: m, openEnd: w } = a;
      while (m > 1 && w > 1 && u.childCount == 1 && u.firstChild.childCount == 1) {
        m--, w--;
        var S = u.firstChild;
        i.push(S.type.name, S.attrs != S.type.defaultAttrs ? S.attrs : null), u = S.content;
      }
      var L = o.someProp("clipboardSerializer") || Be.DOMSerializer.fromSchema(o.state.schema), j = Oc(), ue = j.createElement("div");
      ue.appendChild(L.serializeFragment(u, {
        document: j
      }));
      var Ie = ue.firstChild, Se, Je = 0;
      while (Ie && Ve(Ie) && (Se = Ac[Ie.nodeName.toLowerCase()])) {
        for (var at = Se.length - 1;at >= 0; at--) {
          var ut = j.createElement(Se[at]);
          while (ue.firstChild)
            ut.appendChild(ue.firstChild);
          ue.appendChild(ut), Je++;
        }
        Ie = ue.firstChild;
      }
      if (Ie && Ve(Ie))
        Ie.setAttribute("data-pm-slice", "".concat(m, " ").concat(w).concat(Je ? " -".concat(Je) : "", " ").concat(JSON.stringify(i)));
      var St = o.someProp("clipboardTextSerializer", function(ft) {
        return ft(l, o);
      }) || l.content.textBetween(0, l.content.size, `

`);
      return {
        dom: ue,
        text: St,
        slice: l
      };
    }
    function ua(o, l, i, a, u) {
      var m = u.parent.type.spec.code, w, S;
      if (!i && !l)
        return null;
      var L = !!l && (a || m || !i);
      if (L) {
        if (o.someProp("transformPastedText", function(Kt) {
          l = Kt(l, m || a, o);
        }), m)
          return S = new Be.Slice(Be.Fragment.from(o.state.schema.text(l.replace(/\r\n?/g, `
`))), 0, 0), o.someProp("transformPasted", function(Kt) {
            S = Kt(S, o, !0);
          }), S;
        var j = o.someProp("clipboardTextParser", function(Kt) {
          return Kt(l, u, a, o);
        });
        if (j)
          S = j;
        else {
          var ue = u.marks(), Ie = o.state.schema, Se = Be.DOMSerializer.fromSchema(Ie);
          w = document.createElement("div"), l.split(/(?:\r\n?|\n)+/).forEach(function(Kt) {
            var Zt = w.appendChild(document.createElement("p"));
            if (Kt)
              Zt.appendChild(Se.serializeNode(Ie.text(Kt, ue)));
          });
        }
      } else if (o.someProp("transformPastedHTML", function(Kt) {
        i = Kt(i, o);
      }), w = Dh(i), Ae)
        _h(w);
      var Je = w && w.querySelector("[data-pm-slice]"), at = Je && /^(\d+) (\d+)(?: -(\d+))? (.*)/.exec(Je.getAttribute("data-pm-slice") || "");
      if (at && at[3])
        for (var ut = +at[3];ut > 0; ut--) {
          var St = w.firstChild;
          while (St && !Ve(St))
            St = St.nextSibling;
          if (!St)
            break;
          w = St;
        }
      if (!S) {
        var ft = o.someProp("clipboardParser") || o.someProp("domParser") || Be.DOMParser.fromSchema(o.state.schema);
        S = ft.parseSlice(w, {
          preserveWhitespace: !!(L || at),
          context: u,
          ruleFromNode: function(Zt) {
            if (Zt.nodeName == "BR" && !Zt.nextSibling && Zt.parentNode && !Ah.test(Zt.parentNode.nodeName))
              return {
                ignore: !0
              };
            return null;
          }
        });
      }
      if (at)
        S = Rh(Nc(S, +at[1], +at[2]), at[4]);
      else if (S = Be.Slice.maxOpen(Oh(S.content, u), !0), S.openStart || S.openEnd) {
        var Pt = 0, zt = 0;
        for (var Lt = S.content.firstChild;Pt < S.openStart && !Lt.type.spec.isolating; Pt++, Lt = Lt.firstChild)
          ;
        for (var Ht = S.content.lastChild;zt < S.openEnd && !Ht.type.spec.isolating; zt++, Ht = Ht.lastChild)
          ;
        S = Nc(S, Pt, zt);
      }
      return o.someProp("transformPasted", function(Kt) {
        S = Kt(S, o, L);
      }), S;
    }
    var Ah = /^(a|abbr|acronym|b|cite|code|del|em|i|ins|kbd|label|output|q|ruby|s|samp|span|strong|sub|sup|time|u|tt|var)$/i;
    function Oh(o, l) {
      if (o.childCount < 2)
        return o;
      var i = function() {
        var w = l.node(u), S = w.contentMatchAt(l.index(u)), L, j = [];
        if (o.forEach(function(ue) {
          if (!j)
            return;
          var Ie = S.findWrapping(ue.type), Se;
          if (!Ie)
            return j = null;
          if (Se = j.length && L.length && Cc(Ie, L, ue, j[j.length - 1], 0))
            j[j.length - 1] = Se;
          else {
            if (j.length)
              j[j.length - 1] = Ec(j[j.length - 1], L.length);
            var Je = Mc(ue, Ie);
            j.push(Je), S = S.matchType(Je.type), L = Ie;
          }
        }), j)
          return {
            v: Be.Fragment.from(j)
          };
      }, a;
      for (var u = l.depth;u >= 0; u--)
        if (a = i(), a)
          return a.v;
      return o;
    }
    function Mc(o, l) {
      var i = arguments.length > 2 && arguments[2] !== void 0 ? arguments[2] : 0;
      for (var a = l.length - 1;a >= i; a--)
        o = l[a].create(null, Be.Fragment.from(o));
      return o;
    }
    function Cc(o, l, i, a, u) {
      if (u < o.length && u < l.length && o[u] == l[u]) {
        var m = Cc(o, l, i, a.lastChild, u + 1);
        if (m)
          return a.copy(a.content.replaceChild(a.childCount - 1, m));
        var w = a.contentMatchAt(a.childCount);
        if (w.matchType(u == o.length - 1 ? i.type : o[u + 1]))
          return a.copy(a.content.append(Be.Fragment.from(Mc(i, o, u + 1))));
      }
    }
    function Ec(o, l) {
      if (l == 0)
        return o;
      var i = o.content.replaceChild(o.childCount - 1, Ec(o.lastChild, l - 1)), a = o.contentMatchAt(o.childCount).fillBefore(Be.Fragment.empty, !0);
      return o.copy(i.append(a));
    }
    function fa(o, l, i, a, u, m) {
      var w = l < 0 ? o.firstChild : o.lastChild, S = w.content;
      if (o.childCount > 1)
        m = 0;
      if (u < a - 1)
        S = fa(S, l, i, a, u + 1, m);
      if (u >= i)
        S = l < 0 ? w.contentMatchAt(0).fillBefore(S, m <= u).append(S) : S.append(w.contentMatchAt(w.childCount).fillBefore(Be.Fragment.empty, !0));
      return o.replaceChild(l < 0 ? 0 : o.childCount - 1, w.copy(S));
    }
    function Nc(o, l, i) {
      if (l < o.openStart)
        o = new Be.Slice(fa(o.content, -1, l, o.openStart, 0, o.openEnd), l, o.openEnd);
      if (i < o.openEnd)
        o = new Be.Slice(fa(o.content, 1, i, o.openEnd, 0, 0), o.openStart, i);
      return o;
    }
    var Ac = {
      thead: ["table"],
      tbody: ["table"],
      tfoot: ["table"],
      caption: ["table"],
      colgroup: ["table"],
      col: ["table", "colgroup"],
      tr: ["table", "tbody"],
      td: ["table", "tbody", "tr"],
      th: ["table", "tbody", "tr"]
    };
    function Oc() {
      return document.implementation.createHTMLDocument("title");
    }
    var $o = null;
    function Th(o) {
      var l = window.trustedTypes;
      if (!l)
        return o;
      if (!$o) {
        if ($o = l.defaultPolicy)
          try {
            return $o.createHTML(o);
          } catch (i) {}
        $o = l.createPolicy("ProseMirrorClipboard", {
          createHTML: function(a) {
            return a;
          }
        });
      }
      return $o.createHTML(o);
    }
    function Dh(o) {
      var l = /^(\s*<meta [^>]*>)*/.exec(o);
      if (l)
        o = o.slice(l[0].length);
      var i = Oc(), a = i.body, u = /<([a-z][^>\s]+)/i.exec(o), m;
      if (m = u && Ac[u[1].toLowerCase()])
        o = m.map(function(Je) {
          return "<" + Je + ">";
        }).join("") + o + m.map(function(Je) {
          return "</" + Je + ">";
        }).reverse().join("");
      if (a.innerHTML = Th(o), m)
        for (var w = 0;w < m.length; w++)
          a = a.querySelector(m[w]) || a;
      for (var S = 0;S < i.styleSheets.length; S++) {
        var L = i.styleSheets[S];
        for (var j = 0;j < L.rules.length; j++) {
          var ue = L.rules[j];
          if (ue instanceof CSSStyleRule) {
            var Ie = a.querySelectorAll(ue.selectorText);
            for (var Se = 0;Se < Ie.length; Se++)
              Ie[Se].style.cssText += ue.style.cssText;
          }
        }
      }
      return a;
    }
    function _h(o) {
      var l = o.querySelectorAll(Ge ? "span:not([class]):not([style])" : "span.Apple-converted-space");
      for (var i = 0;i < l.length; i++) {
        var a = l[i];
        if (a.childNodes.length == 1 && a.textContent == " " && a.parentNode)
          a.parentNode.replaceChild(o.ownerDocument.createTextNode(" "), a);
      }
    }
    function Rh(o, l) {
      if (!o.size)
        return o;
      var i = o.content.firstChild.type.schema, a;
      try {
        a = JSON.parse(l);
      } catch (j) {
        return o;
      }
      var { content: u, openStart: m, openEnd: w } = o;
      for (var S = a.length - 2;S >= 0; S -= 2) {
        var L = i.nodes[a[S]];
        if (!L || L.hasRequiredAttrs())
          break;
        try {
          u = Be.Fragment.from(L.create(a[S + 1], u));
        } catch (j) {
          break;
        }
        m++, w++;
      }
      return new Be.Slice(u, m, w);
    }
    var vn = {}, yn = {}, Ih = {
      touchstart: !0,
      touchmove: !0
    }, Lh = le(function o() {
      H(this, o), this.shiftKey = !1, this.mouseDown = null, this.lastKeyCode = null, this.lastKeyCodeTime = 0, this.lastClick = {
        time: 0,
        x: 0,
        y: 0,
        type: "",
        button: 0
      }, this.lastSelectionOrigin = null, this.lastSelectionTime = 0, this.lastIOSEnter = 0, this.lastIOSEnterFallbackTimeout = -1, this.lastFocus = 0, this.lastTouch = 0, this.lastChromeDelete = 0, this.composing = !1, this.compositionNode = null, this.composingTimeout = -1, this.compositionNodes = [], this.compositionEndedAt = -200000000, this.compositionID = 1, this.badSafariComposition = !1, this.compositionPendingChanges = 0, this.domChangeCount = 0, this.eventHandlers = Object.create(null), this.hideSelectionGuard = null;
    });
    function Ph(o) {
      var l = function() {
        var u = vn[i];
        o.dom.addEventListener(i, o.input.eventHandlers[i] = function(m) {
          if (Bh(o, m) && !ha(o, m) && (o.editable || !(m.type in yn)))
            u(o, m);
        }, Ih[i] ? {
          passive: !0
        } : void 0);
      };
      for (var i in vn)
        l();
      if (it)
        o.dom.addEventListener("input", function() {
          return null;
        });
      da(o);
    }
    function tr(o, l) {
      o.input.lastSelectionOrigin = l, o.input.lastSelectionTime = Date.now();
    }
    function zh(o) {
      if (o.input.mouseDown)
        o.input.mouseDown.done();
      o.domObserver.stop();
      for (var l in o.input.eventHandlers)
        o.dom.removeEventListener(l, o.input.eventHandlers[l]);
      clearTimeout(o.input.composingTimeout), clearTimeout(o.input.lastIOSEnterFallbackTimeout);
    }
    function da(o) {
      o.someProp("handleDOMEvents", function(l) {
        for (var i in l)
          if (!o.input.eventHandlers[i])
            o.dom.addEventListener(i, o.input.eventHandlers[i] = function(a) {
              return ha(o, a);
            });
      });
    }
    function ha(o, l) {
      return o.someProp("handleDOMEvents", function(i) {
        var a = i[l.type];
        return a ? a(o, l) || l.defaultPrevented : !1;
      });
    }
    function Bh(o, l) {
      if (!l.bubbles)
        return !0;
      if (l.defaultPrevented)
        return !1;
      for (var i = l.target;i != o.dom; i = i.parentNode)
        if (!i || i.nodeType == 11 || i.pmViewDesc && i.pmViewDesc.stopEvent(l))
          return !1;
      return !0;
    }
    function Fh(o, l) {
      if (!ha(o, l) && vn[l.type] && (o.editable || !(l.type in yn)))
        vn[l.type](o, l);
    }
    yn.keydown = function(o, l) {
      var i = l;
      if (o.input.shiftKey = i.keyCode == 16 || i.shiftKey, Rc(o))
        return;
      if (o.input.lastKeyCode = i.keyCode, o.input.lastKeyCodeTime = Date.now(), _e && Ge && i.keyCode == 13)
        return;
      if (i.keyCode != 229)
        o.domObserver.forceFlush();
      if (Mt && i.keyCode == 13 && !i.ctrlKey && !i.altKey && !i.metaKey) {
        var a = Date.now();
        o.input.lastIOSEnter = a, o.input.lastIOSEnterFallbackTimeout = setTimeout(function() {
          if (o.input.lastIOSEnter == a)
            o.someProp("handleKeyDown", function(u) {
              return u(o, ke(13, "Enter"));
            }), o.input.lastIOSEnter = 0;
        }, 200);
      } else if (o.someProp("handleKeyDown", function(u) {
        return u(o, i);
      }) || Nh(o, i))
        i.preventDefault();
      else
        tr(o, "key");
    }, yn.keyup = function(o, l) {
      if (l.keyCode == 16)
        o.input.shiftKey = !1;
    }, yn.keypress = function(o, l) {
      var i = l;
      if (Rc(o) || !i.charCode || i.ctrlKey && !i.altKey || gt && i.metaKey)
        return;
      if (o.someProp("handleKeyPress", function(w) {
        return w(o, i);
      })) {
        i.preventDefault();
        return;
      }
      var a = o.state.selection;
      if (!(a instanceof He.TextSelection) || !a.$from.sameParent(a.$to)) {
        var u = String.fromCharCode(i.charCode), m = function() {
          return o.state.tr.insertText(u).scrollIntoView();
        };
        if (!/[\r\n]/.test(u) && !o.someProp("handleTextInput", function(w) {
          return w(o, a.$from.pos, a.$to.pos, u, m);
        }))
          o.dispatch(m());
        i.preventDefault();
      }
    };
    function Vo(o) {
      return {
        left: o.clientX,
        top: o.clientY
      };
    }
    function $h(o, l) {
      var i = l.x - o.clientX, a = l.y - o.clientY;
      return i * i + a * a < 100;
    }
    function pa(o, l, i, a, u) {
      if (a == -1)
        return !1;
      var m = o.state.doc.resolve(a), w = function(ue) {
        if (o.someProp(l, function(Ie) {
          return ue > m.depth ? Ie(o, i, m.nodeAfter, m.before(ue), u, !0) : Ie(o, i, m.node(ue), m.before(ue), u, !1);
        }))
          return {
            v: !0
          };
      }, S;
      for (var L = m.depth + 1;L > 0; L--)
        if (S = w(L), S)
          return S.v;
      return !1;
    }
    function Ho(o, l, i) {
      if (!o.focused)
        o.focus();
      if (o.state.selection.eq(l))
        return;
      var a = o.state.tr.setSelection(l);
      a.setMeta("pointer", !0), o.dispatch(a);
    }
    function Vh(o, l) {
      if (l == -1)
        return !1;
      var i = o.state.doc.resolve(l), a = i.nodeAfter;
      if (a && a.isAtom && He.NodeSelection.isSelectable(a))
        return Ho(o, new He.NodeSelection(i)), !0;
      return !1;
    }
    function Hh(o, l) {
      if (l == -1)
        return !1;
      var i = o.state.selection, a, u;
      if (i instanceof He.NodeSelection)
        a = i.node;
      var m = o.state.doc.resolve(l);
      for (var w = m.depth + 1;w > 0; w--) {
        var S = w > m.depth ? m.nodeAfter : m.node(w);
        if (He.NodeSelection.isSelectable(S)) {
          if (a && i.$from.depth > 0 && w >= i.$from.depth && m.before(i.$from.depth + 1) == i.$from.pos)
            u = m.before(i.$from.depth);
          else
            u = m.before(w);
          break;
        }
      }
      if (u != null)
        return Ho(o, He.NodeSelection.create(o.state.doc, u)), !0;
      else
        return !1;
    }
    function Wh(o, l, i, a, u) {
      return pa(o, "handleClickOn", l, i, a) || o.someProp("handleClick", function(m) {
        return m(o, l, a);
      }) || (u ? Hh(o, i) : Vh(o, i));
    }
    function jh(o, l, i, a) {
      return pa(o, "handleDoubleClickOn", l, i, a) || o.someProp("handleDoubleClick", function(u) {
        return u(o, l, a);
      });
    }
    function qh(o, l, i, a) {
      return pa(o, "handleTripleClickOn", l, i, a) || o.someProp("handleTripleClick", function(u) {
        return u(o, l, a);
      }) || Kh(o, i, a);
    }
    function Kh(o, l, i) {
      if (i.button != 0)
        return !1;
      var a = Tc(o, l, !0), u = o.state.doc;
      if (!a)
        return !1;
      if (Ho(o, a), a instanceof He.TextSelection && u.eq(o.state.doc))
        o.input.mouseDown = new Uh(o, a);
      return !0;
    }
    function Tc(o, l, i) {
      var a = o.state.doc;
      if (l == -1)
        return a.inlineContent ? He.TextSelection.create(a, 0, a.content.size) : null;
      var u = a.resolve(l);
      for (var m = u.depth + 1;m > 0; m--) {
        var w = m > u.depth ? u.nodeAfter : u.node(m), S = u.before(m);
        if (w.inlineContent)
          return He.TextSelection.create(a, S + 1, S + 1 + w.content.size);
        else if (i && He.NodeSelection.isSelectable(w))
          return He.NodeSelection.create(a, S);
      }
      return null;
    }
    function ma(o) {
      return Wo(o);
    }
    var Dc = gt ? "metaKey" : "ctrlKey";
    vn.mousedown = function(o, l) {
      var i = l;
      o.input.shiftKey = i.shiftKey;
      var a = ma(o), u = Date.now(), m = "singleClick";
      if (u - o.input.lastClick.time < 500 && $h(i, o.input.lastClick) && !i[Dc] && o.input.lastClick.button == i.button) {
        if (o.input.lastClick.type == "singleClick")
          m = "doubleClick";
        else if (o.input.lastClick.type == "doubleClick")
          m = "tripleClick";
      }
      if (o.input.lastClick = {
        time: u,
        x: i.clientX,
        y: i.clientY,
        type: m,
        button: i.button
      }, o.input.mouseDown)
        o.input.mouseDown.done();
      var w = o.posAtCoords(Vo(i));
      if (!w)
        return;
      if (m == "singleClick")
        o.input.mouseDown = new Jh(o, w, i, !!a);
      else if ((m == "doubleClick" ? jh : qh)(o, w.pos, w.inside, i))
        i.preventDefault();
      else
        tr(o, "pointer");
    };
    var _c = function() {
      function o(l) {
        H(this, o), this.view = l, this.mightDrag = null, l.root.addEventListener("mouseup", this.up = this.up.bind(this)), l.root.addEventListener("mousemove", this.move = this.move.bind(this));
      }
      return le(o, [{
        key: "up",
        value: function(i) {
          this.done();
        }
      }, {
        key: "move",
        value: function(i) {
          if (i.buttons == 0)
            this.done();
        }
      }, {
        key: "done",
        value: function() {
          if (this.view.root.removeEventListener("mouseup", this.up), this.view.root.removeEventListener("mousemove", this.move), this.view.input.mouseDown == this)
            this.view.input.mouseDown = null;
        }
      }, {
        key: "delaySelUpdate",
        value: function() {
          return !1;
        }
      }]), o;
    }(), Jh = function(o) {
      T(i, o);
      var l = I(i);
      function i(a, u, m, w) {
        var S;
        H(this, i), S = l.call(this, a), S.pos = u, S.event = m, S.flushed = w, S.delayedSelectionSync = !1, S.startDoc = a.state.doc, S.selectNode = !!m[Dc], S.allowDefault = m.shiftKey;
        var L, j;
        if (u.inside > -1)
          L = a.state.doc.nodeAt(u.inside), j = u.inside;
        else {
          var ue = a.state.doc.resolve(u.pos);
          L = ue.parent, j = ue.depth ? ue.before() : 0;
        }
        var Ie = w ? null : m.target, Se = Ie ? a.docView.nearestDesc(Ie, !0) : null;
        S.target = Se && Ve(Se.nodeDOM) ? Se.nodeDOM : null;
        var Je = a.state.selection;
        if (m.button == 0 && (L.type.spec.draggable && L.type.spec.selectable !== !1 || Je instanceof He.NodeSelection && Je.from <= j && Je.to > j))
          S.mightDrag = {
            node: L,
            pos: j,
            addAttr: !!(S.target && !S.target.draggable),
            setUneditable: !!(S.target && Pe && !S.target.hasAttribute("contentEditable"))
          };
        if (S.target && S.mightDrag && (S.mightDrag.addAttr || S.mightDrag.setUneditable)) {
          if (S.view.domObserver.stop(), S.mightDrag.addAttr)
            S.target.draggable = !0;
          if (S.mightDrag.setUneditable)
            setTimeout(function() {
              if (S.view.input.mouseDown == ve(S))
                S.target.setAttribute("contentEditable", "false");
            }, 20);
          S.view.domObserver.start();
        }
        return tr(a, "pointer"), S;
      }
      return le(i, [{
        key: "done",
        value: function() {
          var u = this;
          if (v(q(i.prototype), "done", this).call(this), this.mightDrag && this.target) {
            if (this.view.domObserver.stop(), this.mightDrag.addAttr)
              this.target.removeAttribute("draggable");
            if (this.mightDrag.setUneditable)
              this.target.removeAttribute("contentEditable");
            this.view.domObserver.start();
          }
          if (this.delayedSelectionSync)
            setTimeout(function() {
              if (!u.view.isDestroyed)
                N(u.view);
            });
        }
      }, {
        key: "up",
        value: function(u) {
          if (this.done(), !this.view.dom.contains(u.target))
            return;
          var m = this.pos;
          if (this.view.state.doc != this.startDoc)
            m = this.view.posAtCoords(Vo(u));
          if (this.updateAllowDefault(u), this.allowDefault || !m)
            tr(this.view, "pointer");
          else if (Wh(this.view, m.pos, m.inside, u, this.selectNode))
            u.preventDefault();
          else if (u.button == 0 && (this.flushed || it && this.mightDrag && !this.mightDrag.node.isAtom || Ge && !this.view.state.selection.visible && Math.min(Math.abs(m.pos - this.view.state.selection.from), Math.abs(m.pos - this.view.state.selection.to)) <= 2))
            Ho(this.view, He.Selection.near(this.view.state.doc.resolve(m.pos))), u.preventDefault();
          else
            tr(this.view, "pointer");
        }
      }, {
        key: "move",
        value: function(u) {
          this.updateAllowDefault(u), tr(this.view, "pointer"), v(q(i.prototype), "move", this).call(this, u);
        }
      }, {
        key: "updateAllowDefault",
        value: function(u) {
          if (!this.allowDefault && (Math.abs(this.event.x - u.clientX) > 4 || Math.abs(this.event.y - u.clientY) > 4))
            this.allowDefault = !0;
        }
      }, {
        key: "delaySelUpdate",
        value: function() {
          if (!this.allowDefault)
            return !1;
          return this.delayedSelectionSync = !0, !0;
        }
      }]), i;
    }(_c), Uh = function(o) {
      T(i, o);
      var l = I(i);
      function i(a, u) {
        var m;
        return H(this, i), m = l.call(this, a), m.startSelection = u, m.startDoc = a.state.doc, m;
      }
      return le(i, [{
        key: "move",
        value: function(u) {
          if (u.buttons == 0 || this.view.isDestroyed || !this.view.state.doc.eq(this.startDoc)) {
            this.done();
            return;
          }
          u.preventDefault(), tr(this.view, "pointer");
          var m = this.view.posAtCoords(Vo(u)), w = m && Tc(this.view, m.inside, !1);
          if (!w)
            return;
          var S = this.view.state.doc, L = this.startSelection, j = w.from < L.from ? [L.to, w.from] : [L.from, w.to], ue = r(j, 2), Ie = ue[0], Se = ue[1];
          Ho(this.view, He.TextSelection.create(S, Ie, Se));
        }
      }]), i;
    }(_c);
    vn.touchstart = function(o) {
      o.input.lastTouch = Date.now(), ma(o), tr(o, "pointer");
    }, vn.touchmove = function(o) {
      o.input.lastTouch = Date.now(), tr(o, "pointer");
    }, vn.contextmenu = function(o) {
      return ma(o);
    };
    function Rc(o, l) {
      if (o.composing)
        return !0;
      if (it && Math.abs(Date.now() - o.input.compositionEndedAt) < 500)
        return o.input.compositionEndedAt = -200000000, !0;
      return !1;
    }
    var Gh = _e ? 5000 : -1;
    yn.compositionstart = yn.compositionupdate = function(o) {
      if (!o.composing) {
        o.domObserver.flush();
        var l = o.state, i = l.selection.$to;
        if (l.selection instanceof He.TextSelection && l.selection.empty && (l.storedMarks || !i.textOffset && i.parentOffset && i.nodeBefore.marks.some(function(L) {
          return L.type.spec.inclusive === !1;
        }) || Ge && Et && Xh(o)))
          o.markCursor = o.state.storedMarks || i.marks(), Wo(o, !0), o.markCursor = null;
        else if (Wo(o, !l.selection.empty), Pe && l.selection.empty && i.parentOffset && !i.textOffset && i.nodeBefore.marks.length) {
          var a = o.domSelectionRange();
          for (var { focusNode: u, focusOffset: m } = a;u && Ve(u) && m != 0; ) {
            var w = m < 0 ? u.lastChild : u.childNodes[m - 1];
            if (!w)
              break;
            if (J(w)) {
              var S = o.domSelection();
              if (S)
                S.collapse(w, w.nodeValue.length);
              break;
            } else
              u = w, m = -1;
          }
        }
        o.input.composing = !0;
      }
      Ic(o, Gh);
    };
    function Xh(o) {
      var l = o.domSelectionRange(), { focusNode: i, focusOffset: a } = l;
      if (!i || !Ve(i) || a >= i.childNodes.length)
        return !1;
      var u = i.childNodes[a];
      return Ve(u) && u.contentEditable == "false";
    }
    yn.compositionend = function(o, l) {
      if (o.composing) {
        if (o.input.composing = !1, o.input.compositionEndedAt = Date.now(), o.input.compositionPendingChanges = o.domObserver.pendingRecords().length ? o.input.compositionID : 0, o.input.compositionNode = null, o.input.badSafariComposition)
          o.domObserver.forceFlush();
        else if (o.input.compositionPendingChanges)
          Promise.resolve().then(function() {
            return o.domObserver.flush();
          });
        o.input.compositionID++, Ic(o, 20);
      }
    };
    function Ic(o, l) {
      if (clearTimeout(o.input.composingTimeout), l > -1)
        o.input.composingTimeout = setTimeout(function() {
          return Wo(o);
        }, l);
    }
    function Lc(o) {
      if (o.composing)
        o.input.composing = !1, o.input.compositionEndedAt = Date.now();
      while (o.input.compositionNodes.length > 0)
        o.input.compositionNodes.pop().markParentsDirty();
    }
    function Yh(o) {
      var l = o.domSelectionRange();
      if (!l.focusNode)
        return null;
      var i = Me(l.focusNode, l.focusOffset), a = Re(l.focusNode, l.focusOffset);
      if (i && a && i != a) {
        var u = a.pmViewDesc, m = o.domObserver.lastChangedTextNode;
        if (i == m || a == m)
          return m;
        if (!u || !u.isText(a.nodeValue))
          return a;
        else if (o.input.compositionNode == a) {
          var w = i.pmViewDesc;
          if (!(!w || !w.isText(i.nodeValue)))
            return a;
        }
      }
      return i || a;
    }
    function Wo(o) {
      var l = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : !1;
      if (_e && o.domObserver.flushingSoon >= 0)
        return;
      if (o.domObserver.forceFlush(), Lc(o), l || o.docView && o.docView.dirty) {
        var i = k(o), a = o.state.selection;
        if (i && !i.eq(a))
          o.dispatch(o.state.tr.setSelection(i));
        else if ((o.markCursor || l) && !a.$from.node(a.$from.sharedDepth(a.to)).inlineContent)
          o.dispatch(o.state.tr.deleteSelection());
        else
          o.updateState(o.state);
        return !0;
      }
      return !1;
    }
    function Qh(o, l) {
      if (!o.dom.parentNode)
        return;
      var i = o.dom.parentNode.appendChild(document.createElement("div"));
      i.appendChild(l), i.style.cssText = "position: fixed; left: -10000px; top: 10px";
      var a = getSelection(), u = document.createRange();
      u.selectNodeContents(l), o.dom.blur(), a.removeAllRanges(), a.addRange(u), setTimeout(function() {
        if (i.parentNode)
          i.parentNode.removeChild(i);
        o.focus();
      }, 50);
    }
    var jo = se && ze < 15 || Mt && Xe < 604;
    vn.copy = yn.cut = function(o, l) {
      var i = l, a = o.state.selection, u = i.type == "cut";
      if (a.empty)
        return;
      var m = jo ? null : i.clipboardData, w = a.content(), S = ca(o, w), { dom: L, text: j } = S;
      if (m)
        i.preventDefault(), m.clearData(), m.setData("text/html", L.innerHTML), m.setData("text/plain", j);
      else
        Qh(o, L);
      if (u)
        o.dispatch(o.state.tr.deleteSelection().scrollIntoView().setMeta("uiEvent", "cut"));
    };
    function Zh(o) {
      return o.openStart == 0 && o.openEnd == 0 && o.content.childCount == 1 ? o.content.firstChild : null;
    }
    function ep(o, l) {
      if (!o.dom.parentNode)
        return;
      var i = o.input.shiftKey || o.state.selection.$from.parent.type.spec.code, a = o.dom.parentNode.appendChild(document.createElement(i ? "textarea" : "div"));
      if (!i)
        a.contentEditable = "true";
      a.style.cssText = "position: fixed; left: -10000px; top: 10px", a.focus();
      var u = o.input.shiftKey && o.input.lastKeyCode != 45;
      setTimeout(function() {
        if (o.focus(), a.parentNode)
          a.parentNode.removeChild(a);
        if (i)
          qo(o, a.value, null, u, l);
        else
          qo(o, a.textContent, a.innerHTML, u, l);
      }, 50);
    }
    function qo(o, l, i, a, u) {
      var m = ua(o, l, i, a, o.state.selection.$from);
      if (o.someProp("handlePaste", function(L) {
        return L(o, u, m || Be.Slice.empty);
      }))
        return !0;
      if (!m)
        return !1;
      var w = Zh(m), S = w ? o.state.tr.replaceSelectionWith(w, a) : o.state.tr.replaceSelection(m);
      return o.dispatch(S.scrollIntoView().setMeta("paste", !0).setMeta("uiEvent", "paste")), !0;
    }
    function Pc(o) {
      var l = o.getData("text/plain") || o.getData("Text");
      if (l)
        return l;
      var i = o.getData("text/uri-list");
      return i ? i.replace(/\r?\n/g, " ") : "";
    }
    yn.paste = function(o, l) {
      var i = l;
      if (o.composing && !_e)
        return;
      var a = jo ? null : i.clipboardData, u = o.input.shiftKey && o.input.lastKeyCode != 45;
      if (a && qo(o, Pc(a), a.getData("text/html"), u, i))
        i.preventDefault();
      else
        ep(o, i);
    };
    var zc = le(function o(l, i, a) {
      H(this, o), this.slice = l, this.move = i, this.node = a;
    }), tp = gt ? "altKey" : "ctrlKey";
    function Bc(o, l) {
      var i;
      return o.someProp("dragCopies", function(a) {
        i = i || a(l);
      }), i != null ? !i : !l[tp];
    }
    vn.dragstart = function(o, l) {
      var i = l, a = o.input.mouseDown;
      if (a)
        a.done();
      if (!i.dataTransfer)
        return;
      var u = o.state.selection, m = u.empty ? null : o.posAtCoords(Vo(i)), w;
      if (m && m.pos >= u.from && m.pos <= (u instanceof He.NodeSelection ? u.to - 1 : u.to))
        ;
      else if (a && a.mightDrag)
        w = He.NodeSelection.create(o.state.doc, a.mightDrag.pos);
      else if (i.target && Ve(i.target)) {
        var S = o.docView.nearestDesc(i.target, !0);
        if (S && S.node.type.spec.draggable && S != o.docView)
          w = He.NodeSelection.create(o.state.doc, S.posBefore);
      }
      var L = (w || o.state.selection).content(), j = ca(o, L), { dom: ue, text: Ie, slice: Se } = j;
      if (!i.dataTransfer.files.length || !Ge || st > 120)
        i.dataTransfer.clearData();
      if (i.dataTransfer.setData(jo ? "Text" : "text/html", ue.innerHTML), i.dataTransfer.effectAllowed = "copyMove", !jo)
        i.dataTransfer.setData("text/plain", Ie);
      o.dragging = new zc(Se, Bc(o, i), w);
    }, vn.dragend = function(o) {
      var l = o.dragging;
      window.setTimeout(function() {
        if (o.dragging == l)
          o.dragging = null;
      }, 50);
    }, yn.dragover = yn.dragenter = function(o, l) {
      return l.preventDefault();
    }, yn.drop = function(o, l) {
      try {
        np(o, l, o.dragging);
      } finally {
        o.dragging = null;
      }
    };
    function np(o, l, i) {
      if (!l.dataTransfer)
        return;
      var a = o.posAtCoords(Vo(l));
      if (!a)
        return;
      var u = o.state.doc.resolve(a.pos), m = i && i.slice;
      if (m)
        o.someProp("transformPasted", function(ut) {
          m = ut(m, o, !1);
        });
      else
        m = ua(o, Pc(l.dataTransfer), jo ? null : l.dataTransfer.getData("text/html"), !1, u);
      var w = !!(i && Bc(o, l));
      if (o.someProp("handleDrop", function(ut) {
        return ut(o, l, m || Be.Slice.empty, w);
      })) {
        l.preventDefault();
        return;
      }
      if (!m)
        return;
      l.preventDefault();
      var S = m ? We.dropPoint(o.state.doc, u.pos, m) : u.pos;
      if (S == null)
        S = u.pos;
      var L = o.state.tr;
      if (w) {
        var j = i.node;
        if (j)
          j.replace(L);
        else
          L.deleteSelection();
      }
      var ue = L.mapping.map(S), Ie = m.openStart == 0 && m.openEnd == 0 && m.content.childCount == 1, Se = L.doc;
      if (Ie)
        L.replaceRangeWith(ue, ue, m.content.firstChild);
      else
        L.replaceRange(ue, ue, m);
      if (L.doc.eq(Se))
        return;
      var Je = L.doc.resolve(ue);
      if (Ie && He.NodeSelection.isSelectable(m.content.firstChild) && Je.nodeAfter && Je.nodeAfter.sameMarkup(m.content.firstChild))
        L.setSelection(new He.NodeSelection(Je));
      else {
        var at = L.mapping.map(S);
        L.mapping.maps[L.mapping.maps.length - 1].forEach(function(ut, St, ft, Pt) {
          return at = Pt;
        }), L.setSelection(Le(o, Je, L.doc.resolve(at)));
      }
      o.focus(), o.dispatch(L.setMeta("uiEvent", "drop"));
    }
    vn.focus = function(o) {
      if (o.input.lastFocus = Date.now(), !o.focused)
        o.domObserver.stop(), o.dom.classList.add("ProseMirror-focused"), o.domObserver.start(), o.focused = !0, setTimeout(function() {
          if (o.docView && o.hasFocus() && !o.domObserver.currentSelection.eq(o.domSelectionRange()))
            N(o);
        }, 20);
    }, vn.blur = function(o, l) {
      var i = l;
      if (o.focused) {
        if (o.domObserver.stop(), o.dom.classList.remove("ProseMirror-focused"), o.domObserver.start(), i.relatedTarget && o.dom.contains(i.relatedTarget))
          o.domObserver.currentSelection.clear();
        o.focused = !1;
      }
    }, vn.beforeinput = function(o, l) {
      var i = l;
      if (_e && i.inputType == "deleteContentBackward") {
        o.domObserver.flushSoon();
        var a = o.input.domChangeCount;
        setTimeout(function() {
          if (o.input.domChangeCount != a)
            return;
          if (o.dom.blur(), o.focus(), o.someProp("handleKeyDown", function(m) {
            return m(o, ke(8, "Backspace"));
          }))
            return;
          var u = o.state.selection.$cursor;
          if (u && u.pos > 0)
            o.dispatch(o.state.tr.delete(u.pos - 1, u.pos).scrollIntoView());
        }, 50);
      }
    };
    for (var Fc in yn)
      vn[Fc] = yn[Fc];
    function Ko(o, l) {
      if (o == l)
        return !0;
      for (var i in o)
        if (o[i] !== l[i])
          return !1;
      for (var a in l)
        if (!(a in o))
          return !1;
      return !0;
    }
    var $c = function() {
      function o(l, i) {
        H(this, o), this.toDOM = l, this.spec = i || zr, this.side = this.spec.side || 0;
      }
      return le(o, [{
        key: "map",
        value: function(i, a, u, m) {
          var w = i.mapResult(a.from + m, this.side < 0 ? -1 : 1), { pos: S, deleted: L } = w;
          return L ? null : new Pr(S - u, S - u, this);
        }
      }, {
        key: "valid",
        value: function() {
          return !0;
        }
      }, {
        key: "eq",
        value: function(i) {
          return this == i || i instanceof o && (this.spec.key && this.spec.key == i.spec.key || this.toDOM == i.toDOM && Ko(this.spec, i.spec));
        }
      }, {
        key: "destroy",
        value: function(i) {
          if (this.spec.destroy)
            this.spec.destroy(i);
        }
      }]), o;
    }(), Jo = function() {
      function o(l, i) {
        H(this, o), this.attrs = l, this.spec = i || zr;
      }
      return le(o, [{
        key: "map",
        value: function(i, a, u, m) {
          var w = i.map(a.from + m, this.spec.inclusiveStart ? -1 : 1) - u, S = i.map(a.to + m, this.spec.inclusiveEnd ? 1 : -1) - u;
          return w >= S ? null : new Pr(w, S, this);
        }
      }, {
        key: "valid",
        value: function(i, a) {
          return a.from < a.to;
        }
      }, {
        key: "eq",
        value: function(i) {
          return this == i || i instanceof o && Ko(this.attrs, i.attrs) && Ko(this.spec, i.spec);
        }
      }, {
        key: "destroy",
        value: function() {}
      }], [{
        key: "is",
        value: function(i) {
          return i.type instanceof o;
        }
      }]), o;
    }(), rp = function() {
      function o(l, i) {
        H(this, o), this.attrs = l, this.spec = i || zr;
      }
      return le(o, [{
        key: "map",
        value: function(i, a, u, m) {
          var w = i.mapResult(a.from + m, 1);
          if (w.deleted)
            return null;
          var S = i.mapResult(a.to + m, -1);
          if (S.deleted || S.pos <= w.pos)
            return null;
          return new Pr(w.pos - u, S.pos - u, this);
        }
      }, {
        key: "valid",
        value: function(i, a) {
          var u = i.content.findIndex(a.from), { index: m, offset: w } = u, S;
          return w == a.from && !(S = i.child(m)).isText && w + S.nodeSize == a.to;
        }
      }, {
        key: "eq",
        value: function(i) {
          return this == i || i instanceof o && Ko(this.attrs, i.attrs) && Ko(this.spec, i.spec);
        }
      }, {
        key: "destroy",
        value: function() {}
      }]), o;
    }(), Pr = function() {
      function o(l, i, a) {
        H(this, o), this.from = l, this.to = i, this.type = a;
      }
      return le(o, [{
        key: "copy",
        value: function(i, a) {
          return new o(i, a, this.type);
        }
      }, {
        key: "eq",
        value: function(i) {
          var a = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : 0;
          return this.type.eq(i.type) && this.from + a == i.from && this.to + a == i.to;
        }
      }, {
        key: "map",
        value: function(i, a, u) {
          return this.type.map(i, this, a, u);
        }
      }, {
        key: "spec",
        get: function() {
          return this.type.spec;
        }
      }, {
        key: "inline",
        get: function() {
          return this.type instanceof Jo;
        }
      }, {
        key: "widget",
        get: function() {
          return this.type instanceof $c;
        }
      }], [{
        key: "widget",
        value: function(i, a, u) {
          return new o(i, i, new $c(a, u));
        }
      }, {
        key: "inline",
        value: function(i, a, u, m) {
          return new o(i, a, new Jo(u, m));
        }
      }, {
        key: "node",
        value: function(i, a, u, m) {
          return new o(i, a, new rp(u, m));
        }
      }]), o;
    }(), to = [], zr = {}, Fn = function() {
      function o(l, i) {
        H(this, o), this.local = l.length ? l : to, this.children = i.length ? i : to;
      }
      return le(o, [{
        key: "find",
        value: function(i, a, u) {
          var m = [];
          return this.findInner(i == null ? 0 : i, a == null ? 1e9 : a, m, 0, u), m;
        }
      }, {
        key: "findInner",
        value: function(i, a, u, m, w) {
          for (var S = 0;S < this.local.length; S++) {
            var L = this.local[S];
            if (L.from <= a && L.to >= i && (!w || w(L.spec)))
              u.push(L.copy(L.from + m, L.to + m));
          }
          for (var j = 0;j < this.children.length; j += 3)
            if (this.children[j] < a && this.children[j + 1] > i) {
              var ue = this.children[j] + 1;
              this.children[j + 2].findInner(i - ue, a - ue, u, m + ue, w);
            }
        }
      }, {
        key: "map",
        value: function(i, a, u) {
          if (this == hn || i.maps.length == 0)
            return this;
          return this.mapInner(i, a, 0, 0, u || zr);
        }
      }, {
        key: "mapInner",
        value: function(i, a, u, m, w) {
          var S;
          for (var L = 0;L < this.local.length; L++) {
            var j = this.local[L].map(i, u, m);
            if (j && j.type.valid(a, j))
              (S || (S = [])).push(j);
            else if (w.onRemove)
              w.onRemove(this.local[L].spec);
          }
          if (this.children.length)
            return op(this.children, S || [], i, a, u, m, w);
          else
            return S ? new o(S.sort(Br), to) : hn;
        }
      }, {
        key: "add",
        value: function(i, a) {
          if (!a.length)
            return this;
          if (this == hn)
            return o.create(i, a);
          return this.addInner(i, a, 0);
        }
      }, {
        key: "addInner",
        value: function(i, a, u) {
          var m = this, w, S = 0;
          i.forEach(function(ue, Ie) {
            var Se = Ie + u, Je;
            if (!(Je = Wc(a, ue, Se)))
              return;
            if (!w)
              w = m.children.slice();
            while (S < w.length && w[S] < Ie)
              S += 3;
            if (w[S] == Ie)
              w[S + 2] = w[S + 2].addInner(ue, Je, Se + 1);
            else
              w.splice(S, 0, Ie, Ie + ue.nodeSize, Ps(Je, ue, Se + 1, zr));
            S += 3;
          });
          var L = Hc(S ? jc(a) : a, -u);
          for (var j = 0;j < L.length; j++)
            if (!L[j].type.valid(i, L[j]))
              L.splice(j--, 1);
          return new o(L.length ? this.local.concat(L).sort(Br) : this.local, w || this.children);
        }
      }, {
        key: "remove",
        value: function(i) {
          if (i.length == 0 || this == hn)
            return this;
          return this.removeInner(i, 0);
        }
      }, {
        key: "removeInner",
        value: function(i, a) {
          var u = this.children, m = this.local;
          for (var w = 0;w < u.length; w += 3) {
            var S = void 0, L = u[w] + a, j = u[w + 1] + a;
            for (var ue = 0, Ie;ue < i.length; ue++)
              if (Ie = i[ue]) {
                if (Ie.from > L && Ie.to < j)
                  i[ue] = null, (S || (S = [])).push(Ie);
              }
            if (!S)
              continue;
            if (u == this.children)
              u = this.children.slice();
            var Se = u[w + 2].removeInner(S, L + 1);
            if (Se != hn)
              u[w + 2] = Se;
            else
              u.splice(w, 3), w -= 3;
          }
          if (m.length) {
            for (var Je = 0, at;Je < i.length; Je++)
              if (at = i[Je]) {
                for (var ut = 0;ut < m.length; ut++)
                  if (m[ut].eq(at, a)) {
                    if (m == this.local)
                      m = this.local.slice();
                    m.splice(ut--, 1);
                  }
              }
          }
          if (u == this.children && m == this.local)
            return this;
          return m.length || u.length ? new o(m, u) : hn;
        }
      }, {
        key: "forChild",
        value: function(i, a) {
          if (this == hn)
            return this;
          if (a.isLeaf)
            return o.empty;
          var u, m;
          for (var w = 0;w < this.children.length; w += 3)
            if (this.children[w] >= i) {
              if (this.children[w] == i)
                u = this.children[w + 2];
              break;
            }
          var S = i + 1, L = S + a.content.size;
          for (var j = 0;j < this.local.length; j++) {
            var ue = this.local[j];
            if (ue.from < L && ue.to > S && ue.type instanceof Jo) {
              var Ie = Math.max(S, ue.from) - S, Se = Math.min(L, ue.to) - S;
              if (Ie < Se)
                (m || (m = [])).push(ue.copy(Ie, Se));
            }
          }
          if (m) {
            var Je = new o(m.sort(Br), to);
            return u ? new Vc([Je, u]) : Je;
          }
          return u || hn;
        }
      }, {
        key: "eq",
        value: function(i) {
          if (this == i)
            return !0;
          if (!(i instanceof o) || this.local.length != i.local.length || this.children.length != i.children.length)
            return !1;
          for (var a = 0;a < this.local.length; a++)
            if (!this.local[a].eq(i.local[a]))
              return !1;
          for (var u = 0;u < this.children.length; u += 3)
            if (this.children[u] != i.children[u] || this.children[u + 1] != i.children[u + 1] || !this.children[u + 2].eq(i.children[u + 2]))
              return !1;
          return !0;
        }
      }, {
        key: "locals",
        value: function(i) {
          return ga(this.localsInner(i));
        }
      }, {
        key: "localsInner",
        value: function(i) {
          if (this == hn)
            return to;
          if (i.inlineContent || !this.local.some(Jo.is))
            return this.local;
          var a = [];
          for (var u = 0;u < this.local.length; u++)
            if (!(this.local[u].type instanceof Jo))
              a.push(this.local[u]);
          return a;
        }
      }, {
        key: "forEachSet",
        value: function(i) {
          i(this);
        }
      }], [{
        key: "create",
        value: function(i, a) {
          return a.length ? Ps(a, i, 0, zr) : hn;
        }
      }]), o;
    }();
    Fn.empty = new Fn([], []), Fn.removeOverlap = ga;
    var hn = Fn.empty, Vc = function() {
      function o(l) {
        H(this, o), this.members = l;
      }
      return le(o, [{
        key: "map",
        value: function(i, a) {
          var u = this.members.map(function(m) {
            return m.map(i, a, zr);
          });
          return o.from(u);
        }
      }, {
        key: "forChild",
        value: function(i, a) {
          if (a.isLeaf)
            return Fn.empty;
          var u = [];
          for (var m = 0;m < this.members.length; m++) {
            var w = this.members[m].forChild(i, a);
            if (w == hn)
              continue;
            if (w instanceof o)
              u = u.concat(w.members);
            else
              u.push(w);
          }
          return o.from(u);
        }
      }, {
        key: "eq",
        value: function(i) {
          if (!(i instanceof o) || i.members.length != this.members.length)
            return !1;
          for (var a = 0;a < this.members.length; a++)
            if (!this.members[a].eq(i.members[a]))
              return !1;
          return !0;
        }
      }, {
        key: "locals",
        value: function(i) {
          var a, u = !0;
          for (var m = 0;m < this.members.length; m++) {
            var w = this.members[m].localsInner(i);
            if (!w.length)
              continue;
            if (!a)
              a = w;
            else {
              if (u)
                a = a.slice(), u = !1;
              for (var S = 0;S < w.length; S++)
                a.push(w[S]);
            }
          }
          return a ? ga(u ? a : a.sort(Br)) : to;
        }
      }, {
        key: "forEachSet",
        value: function(i) {
          for (var a = 0;a < this.members.length; a++)
            this.members[a].forEachSet(i);
        }
      }], [{
        key: "from",
        value: function(i) {
          switch (i.length) {
            case 0:
              return hn;
            case 1:
              return i[0];
            default:
              return new o(i.every(function(a) {
                return a instanceof Fn;
              }) ? i : i.reduce(function(a, u) {
                return a.concat(u instanceof Fn ? u : u.members);
              }, []));
          }
        }
      }]), o;
    }();
    function op(o, l, i, a, u, m, w) {
      var S = o.slice(), L = function(nr) {
        var Fr = 0;
        i.maps[j].forEach(function($r, Uo, an, ka) {
          var Jn = ka - an - (Uo - $r);
          for (var kn = 0;kn < S.length; kn += 3) {
            var nu = S[kn + 1];
            if (nu < 0 || $r > nu + nr - Fr)
              continue;
            var ru = S[kn] + nr - Fr;
            if (Uo >= ru)
              S[kn + 1] = $r <= ru ? -2 : -1;
            else if ($r >= nr && Jn)
              S[kn] += Jn, S[kn + 1] += Jn;
          }
          Fr += Jn;
        }), nr = i.maps[j].map(nr, -1), ue = nr;
      };
      for (var j = 0, ue = m;j < i.maps.length; j++)
        L(ue);
      var Ie = !1;
      for (var Se = 0;Se < S.length; Se += 3)
        if (S[Se + 1] < 0) {
          if (S[Se + 1] == -2) {
            Ie = !0, S[Se + 1] = -1;
            continue;
          }
          var Je = i.map(o[Se] + m), at = Je - u;
          if (at < 0 || at >= a.content.size) {
            Ie = !0;
            continue;
          }
          var ut = i.map(o[Se + 1] + m, -1), St = ut - u, ft = a.content.findIndex(at), { index: Pt, offset: zt } = ft, Lt = a.maybeChild(Pt);
          if (Lt && zt == at && zt + Lt.nodeSize == St) {
            var Ht = S[Se + 2].mapInner(i, Lt, Je + 1, o[Se] + m + 1, w);
            if (Ht != hn)
              S[Se] = at, S[Se + 1] = St, S[Se + 2] = Ht;
            else
              S[Se + 1] = -2, Ie = !0;
          } else
            Ie = !0;
        }
      if (Ie) {
        var Kt = sp(S, o, l, i, u, m, w), Zt = Ps(Kt, a, 0, w);
        l = Zt.local;
        for (var sn = 0;sn < S.length; sn += 3)
          if (S[sn + 1] < 0)
            S.splice(sn, 3), sn -= 3;
        for (var ln = 0, nn = 0;ln < Zt.children.length; ln += 3) {
          var Kn = Zt.children[ln];
          while (nn < S.length && S[nn] < Kn)
            nn += 3;
          S.splice(nn, 0, Zt.children[ln], Zt.children[ln + 1], Zt.children[ln + 2]);
        }
      }
      return new Fn(l.sort(Br), S);
    }
    function Hc(o, l) {
      if (!l || !o.length)
        return o;
      var i = [];
      for (var a = 0;a < o.length; a++) {
        var u = o[a];
        i.push(new Pr(u.from + l, u.to + l, u.type));
      }
      return i;
    }
    function sp(o, l, i, a, u, m, w) {
      function S(j, ue) {
        for (var Ie = 0;Ie < j.local.length; Ie++) {
          var Se = j.local[Ie].map(a, u, ue);
          if (Se)
            i.push(Se);
          else if (w.onRemove)
            w.onRemove(j.local[Ie].spec);
        }
        for (var Je = 0;Je < j.children.length; Je += 3)
          S(j.children[Je + 2], j.children[Je] + ue + 1);
      }
      for (var L = 0;L < o.length; L += 3)
        if (o[L + 1] == -1)
          S(o[L + 2], l[L] + m + 1);
      return i;
    }
    function Wc(o, l, i) {
      if (l.isLeaf)
        return null;
      var a = i + l.nodeSize, u = null;
      for (var m = 0, w;m < o.length; m++)
        if ((w = o[m]) && w.from > i && w.to < a)
          (u || (u = [])).push(w), o[m] = null;
      return u;
    }
    function jc(o) {
      var l = [];
      for (var i = 0;i < o.length; i++)
        if (o[i] != null)
          l.push(o[i]);
      return l;
    }
    function Ps(o, l, i, a) {
      var u = [], m = !1;
      l.forEach(function(L, j) {
        var ue = Wc(o, L, j + i);
        if (ue) {
          m = !0;
          var Ie = Ps(ue, L, i + j + 1, a);
          if (Ie != hn)
            u.push(j, j + L.nodeSize, Ie);
        }
      });
      var w = Hc(m ? jc(o) : o, -i).sort(Br);
      for (var S = 0;S < w.length; S++)
        if (!w[S].type.valid(l, w[S])) {
          if (a.onRemove)
            a.onRemove(w[S].spec);
          w.splice(S--, 1);
        }
      return w.length || u.length ? new Fn(w, u) : hn;
    }
    function Br(o, l) {
      return o.from - l.from || o.to - l.to;
    }
    function ga(o) {
      var l = o;
      for (var i = 0;i < l.length - 1; i++) {
        var a = l[i];
        if (a.from != a.to)
          for (var u = i + 1;u < l.length; u++) {
            var m = l[u];
            if (m.from == a.from) {
              if (m.to != a.to) {
                if (l == o)
                  l = o.slice();
                l[u] = m.copy(m.from, a.to), qc(l, u + 1, m.copy(a.to, m.to));
              }
              continue;
            } else {
              if (m.from < a.to) {
                if (l == o)
                  l = o.slice();
                l[i] = a.copy(a.from, m.from), qc(l, u, a.copy(m.from, a.to));
              }
              break;
            }
          }
      }
      return l;
    }
    function qc(o, l, i) {
      while (l < o.length && Br(i, o[l]) > 0)
        l++;
      o.splice(l, 0, i);
    }
    function va(o) {
      var l = [];
      if (o.someProp("decorations", function(i) {
        var a = i(o.state);
        if (a && a != hn)
          l.push(a);
      }), o.cursorWrapper)
        l.push(Fn.create(o.state.doc, [o.cursorWrapper.deco]));
      return Vc.from(l);
    }
    var ip = {
      childList: !0,
      characterData: !0,
      characterDataOldValue: !0,
      attributes: !0,
      attributeOldValue: !0,
      subtree: !0
    }, ap = se && ze <= 11, lp = function() {
      function o() {
        H(this, o), this.anchorNode = null, this.anchorOffset = 0, this.focusNode = null, this.focusOffset = 0;
      }
      return le(o, [{
        key: "set",
        value: function(i) {
          this.anchorNode = i.anchorNode, this.anchorOffset = i.anchorOffset, this.focusNode = i.focusNode, this.focusOffset = i.focusOffset;
        }
      }, {
        key: "clear",
        value: function() {
          this.anchorNode = this.focusNode = null;
        }
      }, {
        key: "eq",
        value: function(i) {
          return i.anchorNode == this.anchorNode && i.anchorOffset == this.anchorOffset && i.focusNode == this.focusNode && i.focusOffset == this.focusOffset;
        }
      }]), o;
    }(), cp = function() {
      function o(l, i) {
        var a = this;
        if (H(this, o), this.view = l, this.handleDOMChange = i, this.queue = [], this.flushingSoon = -1, this.observer = null, this.currentSelection = new lp, this.onCharData = null, this.suppressingSelectionUpdates = !1, this.lastChangedTextNode = null, this.observer = window.MutationObserver && new window.MutationObserver(function(u) {
          for (var m = 0;m < u.length; m++)
            a.queue.push(u[m]);
          if (se && ze <= 11 && u.some(function(w) {
            return w.type == "childList" && w.removedNodes.length || w.type == "characterData" && w.oldValue.length > w.target.nodeValue.length;
          }))
            a.flushSoon();
          else if (it && l.composing && u.some(function(w) {
            return w.type == "childList" && w.target.nodeName == "TR";
          }))
            l.input.badSafariComposition = !0, a.flushSoon();
          else
            a.flush();
        }), ap)
          this.onCharData = function(u) {
            a.queue.push({
              target: u.target,
              type: "characterData",
              oldValue: u.prevValue
            }), a.flushSoon();
          };
        this.onSelectionChange = this.onSelectionChange.bind(this);
      }
      return le(o, [{
        key: "flushSoon",
        value: function() {
          var i = this;
          if (this.flushingSoon < 0)
            this.flushingSoon = window.setTimeout(function() {
              i.flushingSoon = -1, i.flush();
            }, 20);
        }
      }, {
        key: "forceFlush",
        value: function() {
          if (this.flushingSoon > -1)
            window.clearTimeout(this.flushingSoon), this.flushingSoon = -1, this.flush();
        }
      }, {
        key: "start",
        value: function() {
          if (this.observer)
            this.observer.takeRecords(), this.observer.observe(this.view.dom, ip);
          if (this.onCharData)
            this.view.dom.addEventListener("DOMCharacterDataModified", this.onCharData);
          this.connectSelection();
        }
      }, {
        key: "stop",
        value: function() {
          var i = this;
          if (this.observer) {
            var a = this.observer.takeRecords();
            if (a.length) {
              for (var u = 0;u < a.length; u++)
                this.queue.push(a[u]);
              window.setTimeout(function() {
                return i.flush();
              }, 20);
            }
            this.observer.disconnect();
          }
          if (this.onCharData)
            this.view.dom.removeEventListener("DOMCharacterDataModified", this.onCharData);
          this.disconnectSelection();
        }
      }, {
        key: "connectSelection",
        value: function() {
          this.view.dom.ownerDocument.addEventListener("selectionchange", this.onSelectionChange);
        }
      }, {
        key: "disconnectSelection",
        value: function() {
          this.view.dom.ownerDocument.removeEventListener("selectionchange", this.onSelectionChange);
        }
      }, {
        key: "suppressSelectionUpdates",
        value: function() {
          var i = this;
          this.suppressingSelectionUpdates = !0, setTimeout(function() {
            return i.suppressingSelectionUpdates = !1;
          }, 50);
        }
      }, {
        key: "onSelectionChange",
        value: function() {
          if (!Ue(this.view))
            return;
          if (this.suppressingSelectionUpdates)
            return N(this.view);
          if (se && ze <= 11 && !this.view.state.selection.empty) {
            var i = this.view.domSelectionRange();
            if (i.focusNode && xe(i.focusNode, i.focusOffset, i.anchorNode, i.anchorOffset))
              return this.flushSoon();
          }
          this.flush();
        }
      }, {
        key: "setCurSelection",
        value: function() {
          this.currentSelection.set(this.view.domSelectionRange());
        }
      }, {
        key: "ignoreSelectionChange",
        value: function(i) {
          if (!i.focusNode)
            return !0;
          var a = /* @__PURE__ */ new Set, u;
          for (var m = i.focusNode;m; m = ne(m))
            a.add(m);
          for (var w = i.anchorNode;w; w = ne(w))
            if (a.has(w)) {
              u = w;
              break;
            }
          var S = u && this.view.docView.nearestDesc(u);
          if (S && S.ignoreMutation({
            type: "selection",
            target: J(u) ? u.parentNode : u
          }))
            return this.setCurSelection(), !0;
        }
      }, {
        key: "pendingRecords",
        value: function() {
          if (this.observer) {
            var i = d(this.observer.takeRecords()), a;
            try {
              for (i.s();!(a = i.n()).done; ) {
                var u = a.value;
                this.queue.push(u);
              }
            } catch (m) {
              i.e(m);
            } finally {
              i.f();
            }
          }
          return this.queue;
        }
      }, {
        key: "flush",
        value: function() {
          var i = this.view;
          if (!i.docView || this.flushingSoon > -1)
            return;
          var a = this.pendingRecords();
          if (a.length)
            this.queue = [];
          var u = i.domSelectionRange(), m = !this.suppressingSelectionUpdates && !this.currentSelection.eq(u) && Ue(i) && !this.ignoreSelectionChange(u), w = -1, S = -1, L = !1, j = [];
          if (i.editable)
            for (var ue = 0;ue < a.length; ue++) {
              var Ie = this.registerMutation(a[ue], j);
              if (Ie) {
                if (w = w < 0 ? Ie.from : Math.min(Ie.from, w), S = S < 0 ? Ie.to : Math.max(Ie.to, S), Ie.typeOver)
                  L = !0;
              }
            }
          if (j.some(function(nn) {
            return nn.nodeName == "BR";
          }) && (i.input.lastKeyCode == 8 || i.input.lastKeyCode == 46 || Ge && (i.composing || i.input.compositionEndedAt > Date.now() - 50) && a.some(function(nn) {
            return nn.type == "childList" && nn.removedNodes.length;
          }))) {
            var Se = d(j), Je;
            try {
              for (Se.s();!(Je = Se.n()).done; ) {
                var at = Je.value;
                if (at.nodeName == "BR" && at.parentNode) {
                  var ut = at.nextSibling;
                  while (ut && Ve(ut)) {
                    if (ut.contentEditable == "false") {
                      at.parentNode.removeChild(at);
                      break;
                    }
                    ut = ut.firstChild;
                  }
                }
              }
            } catch (nn) {
              Se.e(nn);
            } finally {
              Se.f();
            }
          } else if (Pe && j.length) {
            var St = j.filter(function(nn) {
              return nn.nodeName == "BR";
            });
            if (St.length == 2) {
              var ft = r(St, 2), Pt = ft[0], zt = ft[1];
              if (Pt.parentNode && Pt.parentNode.parentNode == zt.parentNode)
                zt.remove();
              else
                Pt.remove();
            } else {
              var Lt = this.currentSelection.focusNode, Ht = d(St), Kt;
              try {
                for (Ht.s();!(Kt = Ht.n()).done; ) {
                  var Zt = Kt.value, sn = Zt.parentNode;
                  if (sn && sn.nodeName == "LI" && (!Lt || dp(i, Lt) != sn))
                    Zt.remove();
                }
              } catch (nn) {
                Ht.e(nn);
              } finally {
                Ht.f();
              }
            }
          }
          var ln = null;
          if (w < 0 && m && i.input.lastFocus > Date.now() - 200 && Math.max(i.input.lastTouch, i.input.lastClick.time) < Date.now() - 300 && nt(u) && (ln = k(i)) && ln.eq(He.Selection.near(i.state.doc.resolve(0), 1)))
            i.input.lastFocus = 0, N(i), this.currentSelection.set(u), i.scrollToSelection();
          else if (w > -1 || m) {
            if (w > -1)
              i.docView.markDirty(w, S), up(i);
            if (i.input.badSafariComposition)
              i.input.badSafariComposition = !1, hp(i, j);
            if (this.handleDOMChange(w, S, L, j), i.docView && i.docView.dirty)
              i.updateState(i.state);
            else if (!this.currentSelection.eq(u))
              N(i);
            this.currentSelection.set(u);
          }
        }
      }, {
        key: "registerMutation",
        value: function(i, a) {
          if (a.indexOf(i.target) > -1)
            return null;
          var u = this.view.docView.nearestDesc(i.target);
          if (i.type == "attributes" && (u == this.view.docView || i.attributeName == "contenteditable" || i.attributeName == "style" && !i.oldValue && !i.target.getAttribute("style")))
            return null;
          if (!u || u.ignoreMutation(i))
            return null;
          if (i.type == "childList") {
            for (var m = 0;m < i.addedNodes.length; m++) {
              var w = i.addedNodes[m];
              if (a.push(w), J(w))
                this.lastChangedTextNode = w;
            }
            if (u.contentDOM && u.contentDOM != u.dom && !u.contentDOM.contains(i.target))
              return {
                from: u.posBefore,
                to: u.posAfter
              };
            var { previousSibling: S, nextSibling: L } = i;
            if (se && ze <= 11 && i.addedNodes.length)
              for (var j = 0;j < i.addedNodes.length; j++) {
                var ue = i.addedNodes[j], { previousSibling: Ie, nextSibling: Se } = ue;
                if (!Ie || Array.prototype.indexOf.call(i.addedNodes, Ie) < 0)
                  S = Ie;
                if (!Se || Array.prototype.indexOf.call(i.addedNodes, Se) < 0)
                  L = Se;
              }
            var Je = S && S.parentNode == i.target ? Oe(S) + 1 : 0, at = u.localPosFromDOM(i.target, Je, -1), ut = L && L.parentNode == i.target ? Oe(L) : i.target.childNodes.length, St = u.localPosFromDOM(i.target, ut, 1);
            return {
              from: at,
              to: St
            };
          } else if (i.type == "attributes")
            return {
              from: u.posAtStart - u.border,
              to: u.posAtEnd + u.border
            };
          else
            return this.lastChangedTextNode = i.target, {
              from: u.posAtStart,
              to: u.posAtEnd,
              typeOver: i.target.nodeValue == i.oldValue
            };
        }
      }]), o;
    }(), Kc = /* @__PURE__ */ new WeakMap, Jc = !1;
    function up(o) {
      if (Kc.has(o))
        return;
      if (Kc.set(o, null), ["normal", "nowrap", "pre-line"].indexOf(getComputedStyle(o.dom).whiteSpace) !== -1) {
        if (o.requiresGeckoHackNode = Pe, Jc)
          return;
        console.warn("ProseMirror expects the CSS white-space property to be set, preferably to 'pre-wrap'. It is recommended to load style/prosemirror.css from the prosemirror-view package."), Jc = !0;
      }
    }
    function Uc(o, l) {
      var { startContainer: i, startOffset: a, endContainer: u, endOffset: m } = l, w = o.domAtPos(o.state.selection.anchor);
      if (xe(w.node, w.offset, u, m)) {
        var S = [u, m, i, a];
        i = S[0], a = S[1], u = S[2], m = S[3];
      }
      return {
        anchorNode: i,
        anchorOffset: a,
        focusNode: u,
        focusOffset: m
      };
    }
    function fp(o, l) {
      if (l.getComposedRanges) {
        var i = l.getComposedRanges(o.root)[0];
        if (i)
          return Uc(o, i);
      }
      var a;
      function u(m) {
        m.preventDefault(), m.stopImmediatePropagation(), a = m.getTargetRanges()[0];
      }
      return o.dom.addEventListener("beforeinput", u, !0), document.execCommand("indent"), o.dom.removeEventListener("beforeinput", u, !0), a ? Uc(o, a) : null;
    }
    function dp(o, l) {
      for (var i = l.parentNode;i && i != o.dom; i = i.parentNode) {
        var a = o.docView.nearestDesc(i, !0);
        if (a && a.node.isBlock)
          return i;
      }
      return null;
    }
    function hp(o, l) {
      var i, a = o.domSelectionRange(), { focusNode: u, focusOffset: m } = a, w = d(l), S;
      try {
        for (w.s();!(S = w.n()).done; ) {
          var L = S.value;
          if (((i = L.parentNode) === null || i === void 0 ? void 0 : i.nodeName) == "TR") {
            var j = L.nextSibling;
            while (j && j.nodeName != "TD" && j.nodeName != "TH")
              j = j.nextSibling;
            if (j) {
              var ue = j;
              for (;; ) {
                var Ie = ue.firstChild;
                if (!Ie || !Ve(Ie) || Ie.contentEditable == "false" || /^(BR|IMG)$/.test(Ie.nodeName))
                  break;
                ue = Ie;
              }
              if (ue.insertBefore(L, ue.firstChild), u == L)
                o.domSelection().collapse(L, m);
            } else
              L.parentNode.removeChild(L);
          }
        }
      } catch (Se) {
        w.e(Se);
      } finally {
        w.f();
      }
    }
    function pp(o, l, i, a) {
      var u = o.docView.parseRange(l, i), { node: m, fromOffset: w, toOffset: S, from: L, to: j } = u, ue = o.domSelectionRange(), Ie, Se = ue.anchorNode;
      if (Se && ge(o.dom, Se)) {
        if (Ie = [{
          node: Se,
          offset: ue.anchorOffset
        }], !nt(ue))
          Ie.push({
            node: ue.focusNode,
            offset: ue.focusOffset
          });
      }
      if (Ge && o.input.lastKeyCode === 8)
        for (var Je = S;Je > w; Je--) {
          var at = m.childNodes[Je - 1], ut = at.pmViewDesc;
          if (at.nodeName == "BR" && !ut) {
            S = Je;
            break;
          }
          if (!ut || ut.size)
            break;
        }
      var St = o.state.doc, ft = o.someProp("domParser") || Be.DOMParser.fromSchema(o.state.schema), Pt = St.resolve(L), zt = null, Lt = ft.parse(m, {
        topNode: Pt.parent,
        topMatch: Pt.parent.contentMatchAt(Pt.index()),
        topOpen: !0,
        from: w,
        to: S,
        preserveWhitespace: Pt.parent.type.whitespace == "pre" ? "full" : !0,
        findPositions: Ie,
        ruleFromNode: mp(a),
        context: Pt
      });
      if (Ie && Ie[0].pos != null) {
        var Ht = Ie[0].pos, Kt = Ie[1] && Ie[1].pos;
        if (Kt == null)
          Kt = Ht;
        zt = {
          anchor: Ht + L,
          head: Kt + L
        };
      }
      return {
        doc: Lt,
        sel: zt,
        from: L,
        to: j
      };
    }
    var mp = function(l) {
      return function(i) {
        var a = i.pmViewDesc;
        if (a)
          return a.parseRule(l);
        else if (i.nodeName == "BR" && i.parentNode) {
          if (it && /^(ul|ol)$/i.test(i.parentNode.nodeName)) {
            var u = document.createElement("div");
            return u.appendChild(document.createElement("li")), {
              skip: u
            };
          } else if (i.parentNode.lastChild == i || it && /^(tr|table)$/i.test(i.parentNode.nodeName))
            return {
              ignore: !0
            };
        } else if (i.nodeName == "IMG" && i.getAttribute("mark-placeholder"))
          return {
            ignore: !0
          };
        return null;
      };
    }, gp = /^(a|abbr|acronym|b|bd[io]|big|br|button|cite|code|data(list)?|del|dfn|em|i|img|ins|kbd|label|map|mark|meter|output|q|ruby|s|samp|small|span|strong|su[bp]|time|u|tt|var)$/i;
    function vp(o, l, i, a, u) {
      var m = o.input.compositionPendingChanges || (o.composing ? o.input.compositionID : 0);
      if (o.input.compositionPendingChanges = 0, l < 0) {
        var w = o.input.lastSelectionTime > Date.now() - 50 ? o.input.lastSelectionOrigin : null, S = k(o, w);
        if (S && !o.state.selection.eq(S)) {
          if (Ge && _e && o.input.lastKeyCode === 13 && Date.now() - 100 < o.input.lastKeyCodeTime && o.someProp("handleKeyDown", function(an) {
            return an(o, ke(13, "Enter"));
          }))
            return;
          var L = o.state.tr.setSelection(S);
          if (w == "pointer")
            L.setMeta("pointer", !0);
          else if (w == "key")
            L.scrollIntoView();
          if (m)
            L.setMeta("composition", m);
          o.dispatch(L);
        }
        return;
      }
      var j = o.state.doc.resolve(l), ue = j.sharedDepth(i);
      l = j.before(ue + 1), i = o.state.doc.resolve(i).after(ue + 1);
      var Ie = o.state.selection, Se = pp(o, l, i, u), Je = o.state.doc, at = Je.slice(Se.from, Se.to), ut, St;
      if (o.input.lastKeyCode === 8 && Date.now() - 100 < o.input.lastKeyCodeTime)
        ut = o.state.selection.to, St = "end";
      else
        ut = o.state.selection.from, St = "start";
      o.input.lastKeyCode = null;
      var ft = wp(at.content, Se.doc.content, Se.from, ut, St);
      if (ft)
        o.input.domChangeCount++;
      if ((Mt && o.input.lastIOSEnter > Date.now() - 225 || _e) && u.some(function(an) {
        return Ve(an) && !gp.test(an.nodeName);
      }) && (!ft || ft.endA >= ft.endB) && o.someProp("handleKeyDown", function(an) {
        return an(o, ke(13, "Enter"));
      })) {
        o.input.lastIOSEnter = 0;
        return;
      }
      if (!ft)
        if (a && Ie instanceof He.TextSelection && !Ie.empty && Ie.$head.sameParent(Ie.$anchor) && !o.composing && !(Se.sel && Se.sel.anchor != Se.sel.head))
          ft = {
            start: Ie.from,
            endA: Ie.to,
            endB: Ie.to
          };
        else {
          if (Se.sel) {
            var Pt = Gc(o, o.state.doc, Se.sel);
            if (Pt && !Pt.eq(o.state.selection)) {
              var zt = o.state.tr.setSelection(Pt);
              if (m)
                zt.setMeta("composition", m);
              o.dispatch(zt);
            }
          }
          return;
        }
      if (o.state.selection.from < o.state.selection.to && ft.start == ft.endB && o.state.selection instanceof He.TextSelection) {
        if (ft.start > o.state.selection.from && ft.start <= o.state.selection.from + 2 && o.state.selection.from >= Se.from)
          ft.start = o.state.selection.from;
        else if (ft.endA < o.state.selection.to && ft.endA >= o.state.selection.to - 2 && o.state.selection.to <= Se.to)
          ft.endB += o.state.selection.to - ft.endA, ft.endA = o.state.selection.to;
      }
      if (se && ze <= 11 && ft.endB == ft.start + 1 && ft.endA == ft.start && ft.start > Se.from && Se.doc.textBetween(ft.start - Se.from - 1, ft.start - Se.from + 1) == "  ")
        ft.start--, ft.endA--, ft.endB--;
      var Lt = Se.doc.resolveNoCache(ft.start - Se.from), Ht = Se.doc.resolveNoCache(ft.endB - Se.from), Kt = Je.resolve(ft.start), Zt = Lt.sameParent(Ht) && Lt.parent.inlineContent && Kt.end() >= ft.endA;
      if ((Mt && o.input.lastIOSEnter > Date.now() - 225 && (!Zt || u.some(function(an) {
        return an.nodeName == "DIV" || an.nodeName == "P";
      })) || !Zt && bp(Se.doc, Lt.pos, Ht.pos)) && o.someProp("handleKeyDown", function(an) {
        return an(o, ke(13, "Enter"));
      })) {
        o.input.lastIOSEnter = 0;
        return;
      }
      if (o.state.selection.anchor > ft.start && kp(Je, ft.start, ft.endA, Lt, Ht) && o.someProp("handleKeyDown", function(an) {
        return an(o, ke(8, "Backspace"));
      })) {
        if (_e && Ge)
          o.domObserver.suppressSelectionUpdates();
        return;
      }
      if (Ge && ft.endB == ft.start)
        o.input.lastChromeDelete = Date.now();
      if (_e && !Zt && Lt.start() != Ht.start() && Ht.parentOffset == 0 && Lt.depth == Ht.depth && Se.sel && Se.sel.anchor == Se.sel.head && Se.sel.head == ft.endA)
        ft.endB -= 2, Ht = Se.doc.resolveNoCache(ft.endB - Se.from), setTimeout(function() {
          o.someProp("handleKeyDown", function(an) {
            return an(o, ke(13, "Enter"));
          });
        }, 20);
      var sn = ft.start, ln = ft.endA, nn = function(ka) {
        var Jn = ka || o.state.tr.replace(sn, ln, Se.doc.slice(ft.start - Se.from, ft.endB - Se.from));
        if (Se.sel) {
          var kn = Gc(o, Jn.doc, Se.sel);
          if (kn && !(Ge && o.composing && kn.empty && (ft.start != ft.endB || o.input.lastChromeDelete < Date.now() - 100) && (kn.head == sn || kn.head == Jn.mapping.map(ln) - 1) || se && kn.empty && kn.head == sn))
            Jn.setSelection(kn);
        }
        if (m)
          Jn.setMeta("composition", m);
        return Jn.scrollIntoView();
      }, Kn;
      if (Zt)
        if (Lt.pos == Ht.pos) {
          if (se && ze <= 11 && Lt.parentOffset == 0)
            o.domObserver.suppressSelectionUpdates(), setTimeout(function() {
              return N(o);
            }, 20);
          var zs = nn(o.state.tr.delete(sn, ln)), nr = Je.resolve(ft.start).marksAcross(Je.resolve(ft.endA));
          if (nr)
            zs.ensureMarks(nr);
          o.dispatch(zs);
        } else if (ft.endA == ft.endB && (Kn = yp(Lt.parent.content.cut(Lt.parentOffset, Ht.parentOffset), Kt.parent.content.cut(Kt.parentOffset, ft.endA - Kt.start())))) {
          var Fr = nn(o.state.tr);
          if (Kn.type == "add")
            Fr.addMark(sn, ln, Kn.mark);
          else
            Fr.removeMark(sn, ln, Kn.mark);
          o.dispatch(Fr);
        } else if (Lt.parent.child(Lt.index()).isText && Lt.index() == Ht.index() - (Ht.textOffset ? 0 : 1)) {
          var $r = Lt.parent.textBetween(Lt.parentOffset, Ht.parentOffset), Uo = function() {
            return nn(o.state.tr.insertText($r, sn, ln));
          };
          if (!o.someProp("handleTextInput", function(an) {
            return an(o, sn, ln, $r, Uo);
          }))
            o.dispatch(Uo());
        } else
          o.dispatch(nn());
      else
        o.dispatch(nn());
    }
    function Gc(o, l, i) {
      if (Math.max(i.anchor, i.head) > l.content.size)
        return null;
      return Le(o, l.resolve(i.anchor), l.resolve(i.head));
    }
    function yp(o, l) {
      var i = o.firstChild.marks, a = l.firstChild.marks, u = i, m = a, w, S, L;
      for (var j = 0;j < a.length; j++)
        u = a[j].removeFromSet(u);
      for (var ue = 0;ue < i.length; ue++)
        m = i[ue].removeFromSet(m);
      if (u.length == 1 && m.length == 0)
        S = u[0], w = "add", L = function(at) {
          return at.mark(S.addToSet(at.marks));
        };
      else if (u.length == 0 && m.length == 1)
        S = m[0], w = "remove", L = function(at) {
          return at.mark(S.removeFromSet(at.marks));
        };
      else
        return null;
      var Ie = [];
      for (var Se = 0;Se < l.childCount; Se++)
        Ie.push(L(l.child(Se)));
      if (Be.Fragment.from(Ie).eq(o))
        return {
          mark: S,
          type: w
        };
    }
    function kp(o, l, i, a, u) {
      if (i - l <= u.pos - a.pos || ya(a, !0, !1) < u.pos)
        return !1;
      var m = o.resolve(l);
      if (!a.parent.isTextblock) {
        var w = m.nodeAfter;
        return w != null && i == l + w.nodeSize;
      }
      if (m.parentOffset < m.parent.content.size || !m.parent.isTextblock)
        return !1;
      var S = o.resolve(ya(m, !0, !0));
      if (!S.parent.isTextblock || S.pos > i || ya(S, !0, !1) < i)
        return !1;
      return a.parent.content.cut(a.parentOffset).eq(S.parent.content);
    }
    function bp(o, l, i) {
      var a = 0, u = 0;
      return o.nodesBetween(l, i, function(m, w) {
        if (m.isTextblock && w >= l && w < i)
          a++;
        else if (m.isText ? /\S/.test(m.text.slice(Math.max(0, l - w), Math.min(m.nodeSize, i - w))) : m.isLeaf)
          u++;
      }), u == 0 && a == 1;
    }
    function ya(o, l, i) {
      var a = o.depth, u = l ? o.end() : o.pos;
      while (a > 0 && (l || o.indexAfter(a) == o.node(a).childCount))
        a--, u++, l = !1;
      if (i) {
        var m = o.node(a).maybeChild(o.indexAfter(a));
        while (m && !m.isLeaf)
          m = m.firstChild, u++;
      }
      return u;
    }
    function wp(o, l, i, a, u) {
      var m = o.findDiffStart(l, i), w = i + o.size, S = i + l.size;
      if (m == null)
        return null;
      var L = o.findDiffEnd(l, w, S), { a: j, b: ue } = L;
      if (u == "end") {
        var Ie = Math.max(0, m - Math.min(j, ue));
        a -= j + Ie - m;
      }
      if (j < m && w < S) {
        var Se = a <= m && a >= j ? m - a : 0;
        m -= Se, ue = m + (ue - j), j = m;
      } else if (ue < m) {
        var Je = a <= m && a >= ue ? m - a : 0;
        m -= Je, j = m + (j - ue), ue = m;
      }
      return {
        start: m,
        endA: j,
        endB: ue
      };
    }
    var Sp = ua, xp = Wo, Xc = function() {
      function o(l, i) {
        var a = this;
        if (H(this, o), this._root = null, this.focused = !1, this.trackWrites = null, this.mounted = !1, this.markCursor = null, this.cursorWrapper = null, this.lastSelectedViewDesc = void 0, this.input = new Lh, this.prevDirectPlugins = [], this.pluginViews = [], this.requiresGeckoHackNode = !1, this.dragging = null, this._props = i, this.state = i.state, this.directPlugins = i.plugins || [], this.directPlugins.forEach(tu), this.dispatch = this.dispatch.bind(this), this.dom = l && l.mount || document.createElement("div"), l) {
          if (l.appendChild)
            l.appendChild(this.dom);
          else if (typeof l == "function")
            l(this.dom);
          else if (l.mount)
            this.mounted = !0;
        }
        this.editable = Zc(this), Qc(this), this.nodeViews = eu(this), this.docView = E(this.state.doc, Yc(this), va(this), this.dom, this), this.domObserver = new cp(this, function(u, m, w, S) {
          return vp(a, u, m, w, S);
        }), this.domObserver.start(), Ph(this), this.updatePluginViews();
      }
      return le(o, [{
        key: "composing",
        get: function() {
          return this.input.composing;
        }
      }, {
        key: "props",
        get: function() {
          if (this._props.state != this.state) {
            var i = this._props;
            this._props = {};
            for (var a in i)
              this._props[a] = i[a];
            this._props.state = this.state;
          }
          return this._props;
        }
      }, {
        key: "update",
        value: function(i) {
          if (i.handleDOMEvents != this._props.handleDOMEvents)
            da(this);
          var a = this._props;
          if (this._props = i, i.plugins)
            i.plugins.forEach(tu), this.directPlugins = i.plugins;
          this.updateStateInner(i.state, a);
        }
      }, {
        key: "setProps",
        value: function(i) {
          var a = {};
          for (var u in this._props)
            a[u] = this._props[u];
          a.state = this.state;
          for (var m in i)
            a[m] = i[m];
          this.update(a);
        }
      }, {
        key: "updateState",
        value: function(i) {
          this.updateStateInner(i, this._props);
        }
      }, {
        key: "updateStateInner",
        value: function(i, a) {
          var u, m = this.state, w = !1, S = !1;
          if (i.storedMarks && this.composing)
            Lc(this), S = !0;
          this.state = i;
          var L = m.plugins != i.plugins || this._props.plugins != a.plugins;
          if (L || this._props.plugins != a.plugins || this._props.nodeViews != a.nodeViews) {
            var j = eu(this);
            if (Cp(j, this.nodeViews))
              this.nodeViews = j, w = !0;
          }
          if (L || a.handleDOMEvents != this._props.handleDOMEvents)
            da(this);
          this.editable = Zc(this), Qc(this);
          var ue = va(this), Ie = Yc(this), Se = m.plugins != i.plugins && !m.doc.eq(i.doc) ? "reset" : i.scrollToSelection > m.scrollToSelection ? "to selection" : "preserve", Je = w || !this.docView.matchesNode(i.doc, Ie, ue);
          if (Je || !i.selection.eq(m.selection))
            S = !0;
          var at = Se == "preserve" && S && this.dom.style.overflowAnchor == null && Ct(this);
          if (S) {
            this.domObserver.stop();
            var ut = Je && (se || Ge) && !this.composing && !m.selection.empty && !i.selection.empty && Mp(m.selection, i.selection);
            if (Je) {
              var St = Ge ? this.trackWrites = this.domSelectionRange().focusNode : null;
              if (this.composing)
                this.input.compositionNode = Yh(this);
              if (w || !this.docView.update(i.doc, Ie, ue, this))
                this.docView.updateOuterDeco(Ie), this.docView.destroy(), this.docView = E(i.doc, Ie, ue, this.dom, this);
              if (St && (!this.trackWrites || !this.dom.contains(this.trackWrites)))
                ut = !0;
            }
            var ft = this.input.mouseDown;
            if (ut || !(ft && this.domObserver.currentSelection.eq(this.domSelectionRange()) && yt(this) && ft.delaySelUpdate()))
              N(this, ut);
            else
              we(this, i.selection), this.domObserver.setCurSelection();
            this.domObserver.start();
          }
          if (this.updatePluginViews(m), ((u = this.dragging) === null || u === void 0 ? void 0 : u.node) && !m.doc.eq(i.doc))
            this.updateDraggedNode(this.dragging, m);
          if (Se == "reset")
            this.dom.scrollTop = 0;
          else if (Se == "to selection")
            this.scrollToSelection();
          else if (at)
            qt(at);
        }
      }, {
        key: "scrollToSelection",
        value: function() {
          var i = this, a = this.domSelectionRange().focusNode;
          if (!a || !ge(this.dom, a))
            ;
          else if (this.someProp("handleScrollToSelection", function(m) {
            return m(i);
          }))
            ;
          else if (this.state.selection instanceof He.NodeSelection) {
            var u = this.docView.domAfterPos(this.state.selection.from);
            if (Ve(u))
              Bt(this, u.getBoundingClientRect(), a);
          } else
            Bt(this, this.coordsAtPos(this.state.selection.head, 1), a);
        }
      }, {
        key: "destroyPluginViews",
        value: function() {
          var i;
          while (i = this.pluginViews.pop())
            if (i.destroy)
              i.destroy();
        }
      }, {
        key: "updatePluginViews",
        value: function(i) {
          if (!i || i.plugins != this.state.plugins || this.directPlugins != this.prevDirectPlugins) {
            this.prevDirectPlugins = this.directPlugins, this.destroyPluginViews();
            for (var a = 0;a < this.directPlugins.length; a++) {
              var u = this.directPlugins[a];
              if (u.spec.view)
                this.pluginViews.push(u.spec.view(this));
            }
            for (var m = 0;m < this.state.plugins.length; m++) {
              var w = this.state.plugins[m];
              if (w.spec.view)
                this.pluginViews.push(w.spec.view(this));
            }
          } else
            for (var S = 0;S < this.pluginViews.length; S++) {
              var L = this.pluginViews[S];
              if (L.update)
                L.update(this, i);
            }
        }
      }, {
        key: "updateDraggedNode",
        value: function(i, a) {
          var u = i.node, m = -1;
          if (u.from < this.state.doc.content.size && this.state.doc.nodeAt(u.from) == u.node)
            m = u.from;
          else {
            var w = u.from + (this.state.doc.content.size - a.doc.content.size), S = w > 0 && w < this.state.doc.content.size && this.state.doc.nodeAt(w);
            if (S == u.node)
              m = w;
          }
          this.dragging = new zc(i.slice, i.move, m < 0 ? void 0 : He.NodeSelection.create(this.state.doc, m));
        }
      }, {
        key: "someProp",
        value: function(i, a) {
          var u = this._props && this._props[i], m;
          if (u != null && (m = a ? a(u) : u))
            return m;
          for (var w = 0;w < this.directPlugins.length; w++) {
            var S = this.directPlugins[w].props[i];
            if (S != null && (m = a ? a(S) : S))
              return m;
          }
          var L = this.state.plugins;
          if (L)
            for (var j = 0;j < L.length; j++) {
              var ue = L[j].props[i];
              if (ue != null && (m = a ? a(ue) : ue))
                return m;
            }
        }
      }, {
        key: "hasFocus",
        value: function() {
          if (se) {
            var i = this.root.activeElement;
            if (i == this.dom)
              return !0;
            if (!i || !this.dom.contains(i))
              return !1;
            while (i && this.dom != i && this.dom.contains(i)) {
              if (i.contentEditable == "false")
                return !1;
              i = i.parentElement;
            }
            return !0;
          }
          return this.root.activeElement == this.dom;
        }
      }, {
        key: "focus",
        value: function() {
          if (this.domObserver.stop(), this.editable)
            Dt(this.dom);
          N(this), this.domObserver.start();
        }
      }, {
        key: "root",
        get: function() {
          var i = this, a = this._root;
          if (a == null) {
            var u = function(L) {
              if (L.nodeType == 9 || L.nodeType == 11 && L.host) {
                if (!L.getSelection)
                  Object.getPrototypeOf(L).getSelection = function() {
                    return L.ownerDocument.getSelection();
                  };
                return {
                  v: i._root = L
                };
              }
            }, m;
            for (var w = this.dom.parentNode;w; w = w.parentNode)
              if (m = u(w), m)
                return m.v;
          }
          return a || document;
        }
      }, {
        key: "updateRoot",
        value: function() {
          this._root = null;
        }
      }, {
        key: "posAtCoords",
        value: function(i) {
          return qn(this, i);
        }
      }, {
        key: "coordsAtPos",
        value: function(i) {
          var a = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : 1;
          return U(this, i, a);
        }
      }, {
        key: "domAtPos",
        value: function(i) {
          var a = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : 0;
          return this.docView.domFromPos(i, a);
        }
      }, {
        key: "nodeDOM",
        value: function(i) {
          var a = this.docView.descAt(i);
          return a ? a.nodeDOM : null;
        }
      }, {
        key: "posAtDOM",
        value: function(i, a) {
          var u = arguments.length > 2 && arguments[2] !== void 0 ? arguments[2] : -1, m = this.docView.posFromDOM(i, a, u);
          if (m == null)
            throw RangeError("DOM position not inside the editor");
          return m;
        }
      }, {
        key: "endOfTextblock",
        value: function(i, a) {
          return xt(this, a || this.state, i);
        }
      }, {
        key: "pasteHTML",
        value: function(i, a) {
          return qo(this, "", i, !1, a || new ClipboardEvent("paste"));
        }
      }, {
        key: "pasteText",
        value: function(i, a) {
          return qo(this, i, null, !0, a || new ClipboardEvent("paste"));
        }
      }, {
        key: "serializeForClipboard",
        value: function(i) {
          return ca(this, i);
        }
      }, {
        key: "destroy",
        value: function() {
          if (!this.docView)
            return;
          if (zh(this), this.destroyPluginViews(), this.mounted)
            this.docView.update(this.state.doc, [], va(this), this), this.dom.textContent = "";
          else if (this.dom.parentNode)
            this.dom.parentNode.removeChild(this.dom);
          this.docView.destroy(), this.docView = null, pe();
        }
      }, {
        key: "isDestroyed",
        get: function() {
          return this.docView == null;
        }
      }, {
        key: "dispatchEvent",
        value: function(i) {
          return Fh(this, i);
        }
      }, {
        key: "domSelectionRange",
        value: function() {
          var i = this.dom.isConnected !== !1 && this.domSelection();
          if (!i)
            return {
              focusNode: null,
              focusOffset: 0,
              anchorNode: null,
              anchorOffset: 0
            };
          return it && this.root.nodeType === 11 && $e(this.dom.ownerDocument) == this.dom && fp(this, i) || i;
        }
      }, {
        key: "domSelection",
        value: function() {
          return this.root.getSelection();
        }
      }]), o;
    }();
    Xc.prototype.dispatch = function(o) {
      var l = this._props.dispatchTransaction;
      if (l)
        l.call(this, o);
      else
        this.updateState(this.state.apply(o));
    };
    function Yc(o) {
      var l = Object.create(null);
      if (l.class = "ProseMirror", l.contenteditable = String(o.editable), o.someProp("attributes", function(i) {
        if (typeof i == "function")
          i = i(o.state);
        if (i) {
          for (var a in i)
            if (a == "class")
              l.class += " " + i[a];
            else if (a == "style")
              l.style = (l.style ? l.style + ";" : "") + i[a];
            else if (!l[a] && a != "contenteditable" && a != "nodeName")
              l[a] = String(i[a]);
        }
      }), !l.translate)
        l.translate = "no";
      return [Pr.node(0, o.state.doc.content.size, l)];
    }
    function Qc(o) {
      if (o.markCursor) {
        var l = document.createElement("img");
        l.className = "ProseMirror-separator", l.setAttribute("mark-placeholder", "true"), l.setAttribute("alt", ""), o.cursorWrapper = {
          dom: l,
          deco: Pr.widget(o.state.selection.from, l, {
            raw: !0,
            marks: o.markCursor
          })
        };
      } else
        o.cursorWrapper = null;
    }
    function Zc(o) {
      return !o.someProp("editable", function(l) {
        return l(o.state) === !1;
      });
    }
    function Mp(o, l) {
      var i = Math.min(o.$anchor.sharedDepth(o.head), l.$anchor.sharedDepth(l.head));
      return o.$anchor.start(i) != l.$anchor.start(i);
    }
    function eu(o) {
      var l = Object.create(null);
      function i(a) {
        for (var u in a)
          if (!Object.prototype.hasOwnProperty.call(l, u))
            l[u] = a[u];
      }
      return o.someProp("nodeViews", i), o.someProp("markViews", i), l;
    }
    function Cp(o, l) {
      var i = 0, a = 0;
      for (var u in o) {
        if (o[u] != l[u])
          return !0;
        i++;
      }
      for (var m in l)
        a++;
      return i != a;
    }
    function tu(o) {
      if (o.spec.state || o.spec.filterTransaction || o.spec.appendTransaction)
        throw RangeError("Plugins passed directly to the view must not have a state component");
    }
    t.Decoration = Pr, t.DecorationSet = Fn, t.EditorView = Xc, t.__endComposition = xp, t.__parseFromClipboard = Sp;
  };
  xn["rope-sequence"] = function(e, t, n) {
    var r = 200, s = function() {};
    s.prototype.append = function(p) {
      if (!p.length)
        return this;
      return p = s.from(p), !this.length && p || p.length < r && this.leafAppend(p) || this.length < r && p.leafPrepend(this) || this.appendInner(p);
    }, s.prototype.prepend = function(p) {
      if (!p.length)
        return this;
      return s.from(p).append(this);
    }, s.prototype.appendInner = function(p) {
      return new h(this, p);
    }, s.prototype.slice = function(p, y) {
      if (p === void 0)
        p = 0;
      if (y === void 0)
        y = this.length;
      if (p >= y)
        return s.empty;
      return this.sliceInner(Math.max(0, p), Math.min(this.length, y));
    }, s.prototype.get = function(p) {
      if (p < 0 || p >= this.length)
        return;
      return this.getInner(p);
    }, s.prototype.forEach = function(p, y, v) {
      if (y === void 0)
        y = 0;
      if (v === void 0)
        v = this.length;
      if (y <= v)
        this.forEachInner(p, y, v, 0);
      else
        this.forEachInvertedInner(p, y, v, 0);
    }, s.prototype.map = function(p, y, v) {
      if (y === void 0)
        y = 0;
      if (v === void 0)
        v = this.length;
      var M = [];
      return this.forEach(function(T, P) {
        return M.push(p(T, P));
      }, y, v), M;
    }, s.from = function(p) {
      if (p instanceof s)
        return p;
      return p && p.length ? new c(p) : s.empty;
    };
    var c = /* @__PURE__ */ function(d) {
      function p(v) {
        d.call(this), this.values = v;
      }
      if (d)
        p.__proto__ = d;
      p.prototype = Object.create(d && d.prototype), p.prototype.constructor = p;
      var y = { length: { configurable: !0 }, depth: { configurable: !0 } };
      return p.prototype.flatten = function() {
        return this.values;
      }, p.prototype.sliceInner = function(M, T) {
        if (M == 0 && T == this.length)
          return this;
        return new p(this.values.slice(M, T));
      }, p.prototype.getInner = function(M) {
        return this.values[M];
      }, p.prototype.forEachInner = function(M, T, P, I) {
        for (var Y = T;Y < P; Y++)
          if (M(this.values[Y], I + Y) === !1)
            return !1;
      }, p.prototype.forEachInvertedInner = function(M, T, P, I) {
        for (var Y = T - 1;Y >= P; Y--)
          if (M(this.values[Y], I + Y) === !1)
            return !1;
      }, p.prototype.leafAppend = function(M) {
        if (this.length + M.length <= r)
          return new p(this.values.concat(M.flatten()));
      }, p.prototype.leafPrepend = function(M) {
        if (this.length + M.length <= r)
          return new p(M.flatten().concat(this.values));
      }, y.length.get = function() {
        return this.values.length;
      }, y.depth.get = function() {
        return 0;
      }, Object.defineProperties(p.prototype, y), p;
    }(s);
    s.empty = new c([]);
    var h = /* @__PURE__ */ function(d) {
      function p(y, v) {
        d.call(this), this.left = y, this.right = v, this.length = y.length + v.length, this.depth = Math.max(y.depth, v.depth) + 1;
      }
      if (d)
        p.__proto__ = d;
      return p.prototype = Object.create(d && d.prototype), p.prototype.constructor = p, p.prototype.flatten = function() {
        return this.left.flatten().concat(this.right.flatten());
      }, p.prototype.getInner = function(v) {
        return v < this.left.length ? this.left.get(v) : this.right.get(v - this.left.length);
      }, p.prototype.forEachInner = function(v, M, T, P) {
        var I = this.left.length;
        if (M < I && this.left.forEachInner(v, M, Math.min(T, I), P) === !1)
          return !1;
        if (T > I && this.right.forEachInner(v, Math.max(M - I, 0), Math.min(this.length, T) - I, P + I) === !1)
          return !1;
      }, p.prototype.forEachInvertedInner = function(v, M, T, P) {
        var I = this.left.length;
        if (M > I && this.right.forEachInvertedInner(v, M - I, Math.max(T, I) - I, P + I) === !1)
          return !1;
        if (T < I && this.left.forEachInvertedInner(v, Math.min(M, I), T, P) === !1)
          return !1;
      }, p.prototype.sliceInner = function(v, M) {
        if (v == 0 && M == this.length)
          return this;
        var T = this.left.length;
        if (M <= T)
          return this.left.slice(v, M);
        if (v >= T)
          return this.right.slice(v - T, M - T);
        return this.left.slice(v, T).append(this.right.slice(0, M - T));
      }, p.prototype.leafAppend = function(v) {
        var M = this.right.leafAppend(v);
        if (M)
          return new p(this.left, M);
      }, p.prototype.leafPrepend = function(v) {
        var M = this.left.leafPrepend(v);
        if (M)
          return new p(M, this.right);
      }, p.prototype.appendInner = function(v) {
        if (this.left.depth >= Math.max(this.right.depth, v.depth) + 1)
          return new p(this.left, new p(this.right, v));
        return new p(this, v);
      }, p;
    }(s);
    e.exports = s;
  };
  xn["prosemirror-history"] = function(e, t, n) {
    function r(J) {
      return r = typeof Symbol == "function" && typeof Symbol.iterator == "symbol" ? function(ge) {
        return typeof ge;
      } : function(ge) {
        return ge && typeof Symbol == "function" && ge.constructor === Symbol && ge !== Symbol.prototype ? "symbol" : typeof ge;
      }, r(J);
    }
    function s(J, ge) {
      if (!(J instanceof ge))
        throw TypeError("Cannot call a class as a function");
    }
    function c(J, ge) {
      for (var Me = 0;Me < ge.length; Me++) {
        var Re = ge[Me];
        if (Re.enumerable = Re.enumerable || !1, Re.configurable = !0, "value" in Re)
          Re.writable = !0;
        Object.defineProperty(J, d(Re.key), Re);
      }
    }
    function h(J, ge, Me) {
      if (ge)
        c(J.prototype, ge);
      if (Me)
        c(J, Me);
      return Object.defineProperty(J, "prototype", { writable: !1 }), J;
    }
    function d(J) {
      var ge = p(J, "string");
      return r(ge) === "symbol" ? ge : String(ge);
    }
    function p(J, ge) {
      if (r(J) !== "object" || J === null)
        return J;
      var Me = J[Symbol.toPrimitive];
      if (Me !== void 0) {
        var Re = Me.call(J, ge || "default");
        if (r(Re) !== "object")
          return Re;
        throw TypeError("@@toPrimitive must return a primitive value.");
      }
      return (ge === "string" ? String : Number)(J);
    }
    var y = n("rope-sequence"), v = n("prosemirror-transform"), M = n("prosemirror-state"), T = 500, P = function() {
      function J(ge, Me) {
        s(this, J), this.items = ge, this.eventCount = Me;
      }
      return h(J, [{
        key: "popEvent",
        value: function(Me, Re) {
          var Fe = this;
          if (this.eventCount == 0)
            return null;
          var Ke = this.items.length;
          for (;; Ke--) {
            var nt = this.items.get(Ke - 1);
            if (nt.selection) {
              --Ke;
              break;
            }
          }
          var ke, $e;
          if (Re)
            ke = this.remapping(Ke, this.items.length), $e = ke.maps.length;
          var be = Me.tr, X, oe, ie = [], re = [];
          return this.items.forEach(function(Z, K) {
            if (!Z.step) {
              if (!ke)
                ke = Fe.remapping(Ke, K + 1), $e = ke.maps.length;
              $e--, re.push(Z);
              return;
            }
            if (ke) {
              re.push(new Y(Z.map));
              var se = Z.step.map(ke.slice($e)), ze;
              if (se && be.maybeStep(se).doc)
                ze = be.mapping.maps[be.mapping.maps.length - 1], ie.push(new Y(ze, void 0, void 0, ie.length + re.length));
              if ($e--, ze)
                ke.appendMap(ze, $e);
            } else
              be.maybeStep(Z.step);
            if (Z.selection)
              return X = ke ? Z.selection.map(ke.slice($e)) : Z.selection, oe = new J(Fe.items.slice(0, Ke).append(re.reverse().concat(ie)), Fe.eventCount - 1), !1;
          }, this.items.length, 0), {
            remaining: oe,
            transform: be,
            selection: X
          };
        }
      }, {
        key: "addTransform",
        value: function(Me, Re, Fe, Ke) {
          var nt = [], ke = this.eventCount, $e = this.items, be = !Ke && $e.length ? $e.get($e.length - 1) : null;
          for (var X = 0;X < Me.steps.length; X++) {
            var oe = Me.steps[X].invert(Me.docs[X]), ie = new Y(Me.mapping.maps[X], oe, Re), re = void 0;
            if (re = be && be.merge(ie))
              if (ie = re, X)
                nt.pop();
              else
                $e = $e.slice(0, $e.length - 1);
            if (nt.push(ie), Re)
              ke++, Re = void 0;
            if (!Ke)
              be = ie;
          }
          var Z = ke - Fe.depth;
          if (Z > V)
            $e = I($e, Z), ke -= Z;
          return new J($e.append(nt), ke);
        }
      }, {
        key: "remapping",
        value: function(Me, Re) {
          var Fe = new v.Mapping;
          return this.items.forEach(function(Ke, nt) {
            var ke = Ke.mirrorOffset != null && nt - Ke.mirrorOffset >= Me ? Fe.maps.length - Ke.mirrorOffset : void 0;
            Fe.appendMap(Ke.map, ke);
          }, Me, Re), Fe;
        }
      }, {
        key: "addMaps",
        value: function(Me) {
          if (this.eventCount == 0)
            return this;
          return new J(this.items.append(Me.map(function(Re) {
            return new Y(Re);
          })), this.eventCount);
        }
      }, {
        key: "rebased",
        value: function(Me, Re) {
          if (!this.eventCount)
            return this;
          Re = Math.min(this.items.length, Re);
          var Fe = [], Ke = this.items.length - Re, nt = Me.mapping, ke = Me.steps.length, $e = this.eventCount;
          this.items.forEach(function(Z) {
            if (Z.selection)
              $e--;
          }, Ke);
          var be = Re;
          this.items.forEach(function(Z) {
            var K = nt.getMirror(--be);
            if (K == null)
              return;
            ke = Math.min(ke, K);
            var se = nt.maps[K];
            if (Z.step) {
              var ze = Me.steps[K].invert(Me.docs[K]), Pe = Z.selection && Z.selection.map(nt.slice(be + 1, K));
              if (Pe)
                $e++;
              Fe.push(new Y(se, ze, Pe));
            } else
              Fe.push(new Y(se));
          }, Ke);
          var X = [];
          for (var oe = Re;oe < ke; oe++)
            X.push(new Y(nt.maps[oe]));
          var ie = this.items.slice(0, Ke).append(X).append(Fe), re = new J(ie, $e);
          if (re.emptyItemCount() > T)
            re = re.compress(this.items.length - Fe.length);
          return re;
        }
      }, {
        key: "emptyItemCount",
        value: function() {
          var Me = 0;
          return this.items.forEach(function(Re) {
            if (!Re.step)
              Me++;
          }), Me;
        }
      }, {
        key: "compress",
        value: function() {
          var Me = arguments.length > 0 && arguments[0] !== void 0 ? arguments[0] : this.items.length, Re = this.remapping(0, Me), Fe = Re.maps.length, Ke = [], nt = 0;
          return this.items.forEach(function(ke, $e) {
            if ($e >= Me) {
              if (Ke.push(ke), ke.selection)
                nt++;
            } else if (ke.step) {
              var be = ke.step.map(Re.slice(Fe)), X = be && be.getMap();
              if (Fe--, X)
                Re.appendMap(X, Fe);
              if (be) {
                var oe = ke.selection && ke.selection.map(Re.slice(Fe));
                if (oe)
                  nt++;
                var ie = new Y(X.invert(), be, oe), re, Z = Ke.length - 1;
                if (re = Ke.length && Ke[Z].merge(ie))
                  Ke[Z] = re;
                else
                  Ke.push(ie);
              }
            } else if (ke.map)
              Fe--;
          }, this.items.length, 0), new J(y.from(Ke.reverse()), nt);
        }
      }]), J;
    }();
    P.empty = new P(y.empty, 0);
    function I(J, ge) {
      var Me;
      return J.forEach(function(Re, Fe) {
        if (Re.selection && ge-- == 0)
          return Me = Fe, !1;
      }), J.slice(Me);
    }
    var Y = function() {
      function J(ge, Me, Re, Fe) {
        s(this, J), this.map = ge, this.step = Me, this.selection = Re, this.mirrorOffset = Fe;
      }
      return h(J, [{
        key: "merge",
        value: function(Me) {
          if (this.step && Me.step && !Me.selection) {
            var Re = Me.step.merge(this.step);
            if (Re)
              return new J(Re.getMap().invert(), Re, this.selection);
          }
        }
      }]), J;
    }(), ve = h(function J(ge, Me, Re, Fe, Ke) {
      s(this, J), this.done = ge, this.undone = Me, this.prevRanges = Re, this.prevTime = Fe, this.prevComposition = Ke;
    }), V = 20;
    function q(J, ge, Me, Re) {
      var Fe = Me.getMeta(We), Ke;
      if (Fe)
        return Fe.historyState;
      if (Me.getMeta(Oe))
        J = new ve(J.done, J.undone, null, 0, -1);
      var nt = Me.getMeta("appendedTransaction");
      if (Me.steps.length == 0)
        return J;
      else if (nt && nt.getMeta(We))
        if (nt.getMeta(We).redo)
          return new ve(J.done.addTransform(Me, void 0, Re, He(ge)), J.undone, H(Me.mapping.maps), J.prevTime, J.prevComposition);
        else
          return new ve(J.done, J.undone.addTransform(Me, void 0, Re, He(ge)), null, J.prevTime, J.prevComposition);
      else if (Me.getMeta("addToHistory") !== !1 && !(nt && nt.getMeta("addToHistory") === !1)) {
        var ke = Me.getMeta("composition"), $e = J.prevTime == 0 || !nt && J.prevComposition != ke && (J.prevTime < (Me.time || 0) - Re.newGroupDelay || !F(Me, J.prevRanges)), be = nt ? Q(J.prevRanges, Me.mapping) : H(Me.mapping.maps);
        return new ve(J.done.addTransform(Me, $e ? ge.selection.getBookmark() : void 0, Re, He(ge)), P.empty, be, Me.time, ke == null ? J.prevComposition : ke);
      } else if (Ke = Me.getMeta("rebased"))
        return new ve(J.done.rebased(Me, Ke), J.undone.rebased(Me, Ke), Q(J.prevRanges, Me.mapping), J.prevTime, J.prevComposition);
      else
        return new ve(J.done.addMaps(Me.mapping.maps), J.undone.addMaps(Me.mapping.maps), Q(J.prevRanges, Me.mapping), J.prevTime, J.prevComposition);
    }
    function F(J, ge) {
      if (!ge)
        return !1;
      if (!J.docChanged)
        return !0;
      var Me = !1;
      return J.mapping.maps[0].forEach(function(Re, Fe) {
        for (var Ke = 0;Ke < ge.length; Ke += 2)
          if (Re <= ge[Ke + 1] && Fe >= ge[Ke])
            Me = !0;
      }), Me;
    }
    function H(J) {
      var ge = [];
      for (var Me = J.length - 1;Me >= 0 && ge.length == 0; Me--)
        J[Me].forEach(function(Re, Fe, Ke, nt) {
          return ge.push(Ke, nt);
        });
      return ge;
    }
    function Q(J, ge) {
      if (!J)
        return null;
      var Me = [];
      for (var Re = 0;Re < J.length; Re += 2) {
        var Fe = ge.map(J[Re], 1), Ke = ge.map(J[Re + 1], -1);
        if (Fe <= Ke)
          Me.push(Fe, Ke);
      }
      return Me;
    }
    function le(J, ge, Me) {
      var Re = He(ge), Fe = We.get(ge).spec.config, Ke = (Me ? J.undone : J.done).popEvent(ge, Re);
      if (!Ke)
        return null;
      var nt = Ke.selection.resolve(Ke.transform.doc), ke = (Me ? J.done : J.undone).addTransform(Ke.transform, ge.selection.getBookmark(), Fe, Re), $e = new ve(Me ? ke : Ke.remaining, Me ? Ke.remaining : ke, null, 0, -1);
      return Ke.transform.setSelection(nt).setMeta(We, {
        redo: Me,
        historyState: $e
      });
    }
    var Ce = !1, Qe = null;
    function He(J) {
      var ge = J.plugins;
      if (Qe != ge) {
        Ce = !1, Qe = ge;
        for (var Me = 0;Me < ge.length; Me++)
          if (ge[Me].spec.historyPreserveItems) {
            Ce = !0;
            break;
          }
      }
      return Ce;
    }
    function Be(J) {
      return J.setMeta(Oe, !0);
    }
    var We = new M.PluginKey("history"), Oe = new M.PluginKey("closeHistory");
    function ne() {
      var J = arguments.length > 0 && arguments[0] !== void 0 ? arguments[0] : {};
      return J = {
        depth: J.depth || 100,
        newGroupDelay: J.newGroupDelay || 500
      }, new M.Plugin({
        key: We,
        state: {
          init: function() {
            return new ve(P.empty, P.empty, null, 0, -1);
          },
          apply: function(Me, Re, Fe) {
            return q(Re, Fe, Me, J);
          }
        },
        config: J,
        props: {
          handleDOMEvents: {
            beforeinput: function(Me, Re) {
              var Fe = Re.inputType, Ke = Fe == "historyUndo" ? he : Fe == "historyRedo" ? pe : null;
              if (!Ke || !Me.editable)
                return !1;
              return Re.preventDefault(), Ke(Me.state, Me.dispatch);
            }
          }
        }
      });
    }
    function Ne(J, ge) {
      return function(Me, Re) {
        var Fe = We.getState(Me);
        if (!Fe || (J ? Fe.undone : Fe.done).eventCount == 0)
          return !1;
        if (Re) {
          var Ke = le(Fe, Me, J);
          if (Ke)
            Re(ge ? Ke.scrollIntoView() : Ke);
        }
        return !0;
      };
    }
    var he = Ne(!1, !0), pe = Ne(!0, !0), xe = Ne(!1, !1), ye = Ne(!0, !1);
    function me(J) {
      var ge = We.getState(J);
      return ge ? ge.done.eventCount : 0;
    }
    function et(J) {
      var ge = We.getState(J);
      return ge ? ge.undone.eventCount : 0;
    }
    function Ve(J) {
      return J.getMeta(We) != null;
    }
    t.closeHistory = Be, t.history = ne, t.isHistoryTransaction = Ve, t.redo = pe, t.redoDepth = et, t.redoNoScroll = ye, t.undo = he, t.undoDepth = me, t.undoNoScroll = xe;
  };
  xn["w3c-keyname"] = function(e, t, n) {
    Object.defineProperty(t, "__esModule", { value: !0 });
    var r = {
      8: "Backspace",
      9: "Tab",
      10: "Enter",
      12: "NumLock",
      13: "Enter",
      16: "Shift",
      17: "Control",
      18: "Alt",
      20: "CapsLock",
      27: "Escape",
      32: " ",
      33: "PageUp",
      34: "PageDown",
      35: "End",
      36: "Home",
      37: "ArrowLeft",
      38: "ArrowUp",
      39: "ArrowRight",
      40: "ArrowDown",
      44: "PrintScreen",
      45: "Insert",
      46: "Delete",
      59: ";",
      61: "=",
      91: "Meta",
      92: "Meta",
      106: "*",
      107: "+",
      108: ",",
      109: "-",
      110: ".",
      111: "/",
      144: "NumLock",
      145: "ScrollLock",
      160: "Shift",
      161: "Shift",
      162: "Control",
      163: "Control",
      164: "Alt",
      165: "Alt",
      173: "-",
      186: ";",
      187: "=",
      188: ",",
      189: "-",
      190: ".",
      191: "/",
      192: "`",
      219: "[",
      220: "\\",
      221: "]",
      222: "'"
    }, s = {
      48: ")",
      49: "!",
      50: "@",
      51: "#",
      52: "$",
      53: "%",
      54: "^",
      55: "&",
      56: "*",
      57: "(",
      59: ":",
      61: "+",
      173: "_",
      186: ":",
      187: "+",
      188: "<",
      189: "_",
      190: ">",
      191: "?",
      192: "~",
      219: "{",
      220: "|",
      221: "}",
      222: '"'
    }, c = typeof navigator < "u" && /Mac/.test(navigator.platform), h = typeof navigator < "u" && /MSIE \d|Trident\/(?:[7-9]|\d{2,})\..*rv:(\d+)/.exec(navigator.userAgent);
    for (var d = 0;d < 10; d++)
      r[48 + d] = r[96 + d] = String(d);
    for (var d = 1;d <= 24; d++)
      r[d + 111] = "F" + d;
    for (var d = 65;d <= 90; d++)
      r[d] = String.fromCharCode(d + 32), s[d] = String.fromCharCode(d);
    for (var p in r)
      if (!s.hasOwnProperty(p))
        s[p] = r[p];
    function y(v) {
      var M = c && v.metaKey && v.shiftKey && !v.ctrlKey && !v.altKey || h && v.shiftKey && v.key && v.key.length == 1 || v.key == "Unidentified", T = !M && v.key || (v.shiftKey ? s : r)[v.keyCode] || v.key || "Unidentified";
      if (T == "Esc")
        T = "Escape";
      if (T == "Del")
        T = "Delete";
      if (T == "Left")
        T = "ArrowLeft";
      if (T == "Up")
        T = "ArrowUp";
      if (T == "Right")
        T = "ArrowRight";
      if (T == "Down")
        T = "ArrowDown";
      return T;
    }
    t.base = r, t.keyName = y, t.shift = s;
  };
  xn["prosemirror-keymap"] = function(e, t, n) {
    var r = n("w3c-keyname"), s = n("prosemirror-state"), c = typeof navigator < "u" && /Mac|iP(hone|[oa]d)/.test(navigator.platform), h = typeof navigator < "u" && /Win/.test(navigator.platform);
    function d(T) {
      var P = T.split(/-(?!$)/), I = P[P.length - 1];
      if (I == "Space")
        I = " ";
      var Y, ve, V, q;
      for (var F = 0;F < P.length - 1; F++) {
        var H = P[F];
        if (/^(cmd|meta|m)$/i.test(H))
          q = !0;
        else if (/^a(lt)?$/i.test(H))
          Y = !0;
        else if (/^(c|ctrl|control)$/i.test(H))
          ve = !0;
        else if (/^s(hift)?$/i.test(H))
          V = !0;
        else if (/^mod$/i.test(H))
          if (c)
            q = !0;
          else
            ve = !0;
        else
          throw Error("Unrecognized modifier name: " + H);
      }
      if (Y)
        I = "Alt-" + I;
      if (ve)
        I = "Ctrl-" + I;
      if (q)
        I = "Meta-" + I;
      if (V)
        I = "Shift-" + I;
      return I;
    }
    function p(T) {
      var P = Object.create(null);
      for (var I in T)
        P[d(I)] = T[I];
      return P;
    }
    function y(T, P) {
      var I = arguments.length > 2 && arguments[2] !== void 0 ? arguments[2] : !0;
      if (P.altKey)
        T = "Alt-" + T;
      if (P.ctrlKey)
        T = "Ctrl-" + T;
      if (P.metaKey)
        T = "Meta-" + T;
      if (I && P.shiftKey)
        T = "Shift-" + T;
      return T;
    }
    function v(T) {
      return new s.Plugin({
        props: {
          handleKeyDown: M(T)
        }
      });
    }
    function M(T) {
      var P = p(T);
      return function(I, Y) {
        var ve = r.keyName(Y), V, q = P[y(ve, Y)];
        if (q && q(I.state, I.dispatch, I))
          return !0;
        if (ve.length == 1 && ve != " ") {
          if (Y.shiftKey) {
            var F = P[y(ve, Y, !1)];
            if (F && F(I.state, I.dispatch, I))
              return !0;
          }
          if ((Y.altKey || Y.metaKey || Y.ctrlKey) && !(h && Y.ctrlKey && Y.altKey) && (V = r.base[Y.keyCode]) && V != ve) {
            var H = P[y(V, Y)];
            if (H && H(I.state, I.dispatch, I))
              return !0;
          }
        }
        return !1;
      };
    }
    t.keydownHandler = M, t.keymap = v;
  };
  xn["prosemirror-commands"] = function(e, t, n) {
    var r = n("prosemirror-transform"), s = n("prosemirror-model"), c = n("prosemirror-state"), h = function(K, se) {
      if (K.selection.empty)
        return !1;
      if (se)
        se(K.tr.deleteSelection().scrollIntoView());
      return !0;
    };
    function d(Z, K) {
      var se = Z.selection.$cursor;
      if (!se || (K ? !K.endOfTextblock("backward", Z) : se.parentOffset > 0))
        return null;
      return se;
    }
    var p = function(K, se, ze) {
      var Pe = d(K, ze);
      if (!Pe)
        return !1;
      var De = I(Pe);
      if (!De) {
        var Ge = Pe.blockRange(), st = Ge && r.liftTarget(Ge);
        if (st == null)
          return !1;
        if (se)
          se(K.tr.lift(Ge, st).scrollIntoView());
        return !0;
      }
      var it = De.nodeBefore;
      if (xe(K, De, se, -1))
        return !0;
      if (Pe.parent.content.size == 0 && (T(it, "end") || c.NodeSelection.isSelectable(it)))
        for (var Mt = Pe.depth;; Mt--) {
          var gt = r.replaceStep(K.doc, Pe.before(Mt), Pe.after(Mt), s.Slice.empty);
          if (gt && gt.slice.size < gt.to - gt.from) {
            if (se) {
              var Et = K.tr.step(gt);
              Et.setSelection(T(it, "end") ? c.Selection.findFrom(Et.doc.resolve(Et.mapping.map(De.pos, -1)), -1) : c.NodeSelection.create(Et.doc, De.pos - it.nodeSize)), se(Et.scrollIntoView());
            }
            return !0;
          }
          if (Mt == 1 || Pe.node(Mt - 1).childCount > 1)
            break;
        }
      if (it.isAtom && De.depth == Pe.depth - 1) {
        if (se)
          se(K.tr.delete(De.pos - it.nodeSize, De.pos).scrollIntoView());
        return !0;
      }
      return !1;
    }, y = function(K, se, ze) {
      var Pe = d(K, ze);
      if (!Pe)
        return !1;
      var De = I(Pe);
      return De ? M(K, De, se) : !1;
    }, v = function(K, se, ze) {
      var Pe = Y(K, ze);
      if (!Pe)
        return !1;
      var De = q(Pe);
      return De ? M(K, De, se) : !1;
    };
    function M(Z, K, se) {
      var ze = K.nodeBefore, Pe = ze, De = K.pos - 1;
      for (;!Pe.isTextblock; De--) {
        if (Pe.type.spec.isolating)
          return !1;
        var Ge = Pe.lastChild;
        if (!Ge)
          return !1;
        Pe = Ge;
      }
      var st = K.nodeAfter, it = st, Mt = K.pos + 1;
      for (;!it.isTextblock; Mt++) {
        if (it.type.spec.isolating)
          return !1;
        var gt = it.firstChild;
        if (!gt)
          return !1;
        it = gt;
      }
      var Et = r.replaceStep(Z.doc, De, Mt, s.Slice.empty);
      if (!Et || Et.from != De || Et instanceof r.ReplaceStep && Et.slice.size >= Mt - De)
        return !1;
      if (se) {
        var _e = Z.tr.step(Et);
        _e.setSelection(c.TextSelection.create(_e.doc, De)), se(_e.scrollIntoView());
      }
      return !0;
    }
    function T(Z, K) {
      var se = arguments.length > 2 && arguments[2] !== void 0 ? arguments[2] : !1;
      for (var ze = Z;ze; ze = K == "start" ? ze.firstChild : ze.lastChild) {
        if (ze.isTextblock)
          return !0;
        if (se && ze.childCount != 1)
          return !1;
      }
      return !1;
    }
    var P = function(K, se, ze) {
      var Pe = K.selection, { $head: De, empty: Ge } = Pe, st = De;
      if (!Ge)
        return !1;
      if (De.parent.isTextblock) {
        if (ze ? !ze.endOfTextblock("backward", K) : De.parentOffset > 0)
          return !1;
        st = I(De);
      }
      var it = st && st.nodeBefore;
      if (!it || !c.NodeSelection.isSelectable(it))
        return !1;
      if (se)
        se(K.tr.setSelection(c.NodeSelection.create(K.doc, st.pos - it.nodeSize)).scrollIntoView());
      return !0;
    };
    function I(Z) {
      if (!Z.parent.type.spec.isolating)
        for (var K = Z.depth - 1;K >= 0; K--) {
          if (Z.index(K) > 0)
            return Z.doc.resolve(Z.before(K + 1));
          if (Z.node(K).type.spec.isolating)
            break;
        }
      return null;
    }
    function Y(Z, K) {
      var se = Z.selection.$cursor;
      if (!se || (K ? !K.endOfTextblock("forward", Z) : se.parentOffset < se.parent.content.size))
        return null;
      return se;
    }
    var ve = function(K, se, ze) {
      var Pe = Y(K, ze);
      if (!Pe)
        return !1;
      var De = q(Pe);
      if (!De)
        return !1;
      var Ge = De.nodeAfter;
      if (xe(K, De, se, 1))
        return !0;
      if (Pe.parent.content.size == 0 && (T(Ge, "start") || c.NodeSelection.isSelectable(Ge))) {
        var st = r.replaceStep(K.doc, Pe.before(), Pe.after(), s.Slice.empty);
        if (st && st.slice.size < st.to - st.from) {
          if (se) {
            var it = K.tr.step(st);
            it.setSelection(T(Ge, "start") ? c.Selection.findFrom(it.doc.resolve(it.mapping.map(De.pos)), 1) : c.NodeSelection.create(it.doc, it.mapping.map(De.pos))), se(it.scrollIntoView());
          }
          return !0;
        }
      }
      if (Ge.isAtom && De.depth == Pe.depth - 1) {
        if (se)
          se(K.tr.delete(De.pos, De.pos + Ge.nodeSize).scrollIntoView());
        return !0;
      }
      return !1;
    }, V = function(K, se, ze) {
      var Pe = K.selection, { $head: De, empty: Ge } = Pe, st = De;
      if (!Ge)
        return !1;
      if (De.parent.isTextblock) {
        if (ze ? !ze.endOfTextblock("forward", K) : De.parentOffset < De.parent.content.size)
          return !1;
        st = q(De);
      }
      var it = st && st.nodeAfter;
      if (!it || !c.NodeSelection.isSelectable(it))
        return !1;
      if (se)
        se(K.tr.setSelection(c.NodeSelection.create(K.doc, st.pos)).scrollIntoView());
      return !0;
    };
    function q(Z) {
      if (!Z.parent.type.spec.isolating)
        for (var K = Z.depth - 1;K >= 0; K--) {
          var se = Z.node(K);
          if (Z.index(K) + 1 < se.childCount)
            return Z.doc.resolve(Z.after(K + 1));
          if (se.type.spec.isolating)
            break;
        }
      return null;
    }
    var F = function(K, se) {
      var ze = K.selection, Pe = ze instanceof c.NodeSelection, De;
      if (Pe) {
        if (ze.node.isTextblock || !r.canJoin(K.doc, ze.from))
          return !1;
        De = ze.from;
      } else if (De = r.joinPoint(K.doc, ze.from, -1), De == null)
        return !1;
      if (se) {
        var Ge = K.tr.join(De);
        if (Pe)
          Ge.setSelection(c.NodeSelection.create(Ge.doc, De - K.doc.resolve(De).nodeBefore.nodeSize));
        se(Ge.scrollIntoView());
      }
      return !0;
    }, H = function(K, se) {
      var ze = K.selection, Pe;
      if (ze instanceof c.NodeSelection) {
        if (ze.node.isTextblock || !r.canJoin(K.doc, ze.to))
          return !1;
        Pe = ze.to;
      } else if (Pe = r.joinPoint(K.doc, ze.to, 1), Pe == null)
        return !1;
      if (se)
        se(K.tr.join(Pe).scrollIntoView());
      return !0;
    }, Q = function(K, se) {
      var ze = K.selection, { $from: Pe, $to: De } = ze, Ge = Pe.blockRange(De), st = Ge && r.liftTarget(Ge);
      if (st == null)
        return !1;
      if (se)
        se(K.tr.lift(Ge, st).scrollIntoView());
      return !0;
    }, le = function(K, se) {
      var ze = K.selection, { $head: Pe, $anchor: De } = ze;
      if (!Pe.parent.type.spec.code || !Pe.sameParent(De))
        return !1;
      if (se)
        se(K.tr.insertText(`
`).scrollIntoView());
      return !0;
    };
    function Ce(Z) {
      for (var K = 0;K < Z.edgeCount; K++) {
        var se = Z.edge(K), ze = se.type;
        if (ze.isTextblock && !ze.hasRequiredAttrs())
          return ze;
      }
      return null;
    }
    var Qe = function(K, se) {
      var ze = K.selection, { $head: Pe, $anchor: De } = ze;
      if (!Pe.parent.type.spec.code || !Pe.sameParent(De))
        return !1;
      var Ge = Pe.node(-1), st = Pe.indexAfter(-1), it = Ce(Ge.contentMatchAt(st));
      if (!it || !Ge.canReplaceWith(st, st, it))
        return !1;
      if (se) {
        var Mt = Pe.after(), gt = K.tr.replaceWith(Mt, Mt, it.createAndFill());
        gt.setSelection(c.Selection.near(gt.doc.resolve(Mt), 1)), se(gt.scrollIntoView());
      }
      return !0;
    }, He = function(K, se) {
      var ze = K.selection, { $from: Pe, $to: De } = ze;
      if (ze instanceof c.AllSelection || Pe.parent.inlineContent || De.parent.inlineContent)
        return !1;
      var Ge = Ce(De.parent.contentMatchAt(De.indexAfter()));
      if (!Ge || !Ge.isTextblock)
        return !1;
      if (se) {
        var st = (!Pe.parentOffset && De.index() < De.parent.childCount ? Pe : De).pos, it = K.tr.insert(st, Ge.createAndFill());
        it.setSelection(c.TextSelection.create(it.doc, st + 1)), se(it.scrollIntoView());
      }
      return !0;
    }, Be = function(K, se) {
      var ze = K.selection.$cursor;
      if (!ze || ze.parent.content.size)
        return !1;
      if (ze.depth > 1 && ze.after() != ze.end(-1)) {
        var Pe = ze.before();
        if (r.canSplit(K.doc, Pe)) {
          if (se)
            se(K.tr.split(Pe).scrollIntoView());
          return !0;
        }
      }
      var De = ze.blockRange(), Ge = De && r.liftTarget(De);
      if (Ge == null)
        return !1;
      if (se)
        se(K.tr.lift(De, Ge).scrollIntoView());
      return !0;
    };
    function We(Z) {
      return function(K, se) {
        if (K.selection instanceof c.NodeSelection && K.selection.node.isBlock) {
          var ze = K.selection.$from;
          if (!ze.parentOffset || !r.canSplit(K.doc, ze.pos))
            return !1;
          if (se)
            se(K.tr.split(ze.pos).scrollIntoView());
          return !0;
        }
        if (!K.selection.$from.depth)
          return !1;
        var Pe = K.tr;
        if (!K.selection.empty && (K.selection instanceof c.TextSelection || K.selection instanceof c.AllSelection))
          Pe.deleteSelection();
        var De = Pe.selection.$from, Ge = Pe.steps.length, st = [], it, Mt, gt = !1, Et = !1;
        for (var _e = De.depth;; _e--) {
          var Ae = De.node(_e);
          if (Ae.isBlock) {
            gt = De.end(_e) == De.pos + (De.depth - _e), Et = De.start(_e) == De.pos - (De.depth - _e), Mt = Ce(De.node(_e - 1).contentMatchAt(De.indexAfter(_e - 1)));
            var Xe = Z && Z(De.parent, gt, De);
            st.unshift(Xe || (gt && Mt ? {
              type: Mt
            } : null)), it = _e;
            break;
          } else {
            if (_e == 1)
              return !1;
            st.unshift(null);
          }
        }
        var Nt = De.pos, kt = r.canSplit(Pe.doc, Nt, st.length, st);
        if (!kt)
          st[0] = Mt ? {
            type: Mt
          } : null, kt = r.canSplit(Pe.doc, Nt, st.length, st);
        if (!kt)
          return !1;
        if (Pe.split(Nt, st.length, st), !gt && Et && De.node(it).type != Mt) {
          var bt = Pe.mapping.slice(Ge), Bt = bt.map(De.before(it)), Ct = Pe.doc.resolve(Bt);
          if (Mt && De.node(it - 1).canReplaceWith(Ct.index(), Ct.index() + 1, Mt))
            Pe.setNodeMarkup(bt.map(De.before(it)), Mt);
        }
        if (se)
          se(Pe.scrollIntoView());
        return !0;
      };
    }
    var Oe = We(), ne = function(K, se) {
      return Oe(K, se && function(ze) {
        var Pe = K.storedMarks || K.selection.$to.parentOffset && K.selection.$from.marks();
        if (Pe)
          ze.ensureMarks(Pe);
        se(ze);
      });
    }, Ne = function(K, se) {
      var ze = K.selection, { $from: Pe, to: De } = ze, Ge, st = Pe.sharedDepth(De);
      if (st == 0)
        return !1;
      if (Ge = Pe.before(st), se)
        se(K.tr.setSelection(c.NodeSelection.create(K.doc, Ge)));
      return !0;
    }, he = function(K, se) {
      if (se)
        se(K.tr.setSelection(new c.AllSelection(K.doc)));
      return !0;
    };
    function pe(Z, K, se) {
      var { nodeBefore: ze, nodeAfter: Pe } = K, De = K.index();
      if (!ze || !Pe || !ze.type.compatibleContent(Pe.type))
        return !1;
      if (!ze.content.size && K.parent.canReplace(De - 1, De)) {
        if (se)
          se(Z.tr.delete(K.pos - ze.nodeSize, K.pos).scrollIntoView());
        return !0;
      }
      if (!K.parent.canReplace(De, De + 1) || !(Pe.isTextblock || r.canJoin(Z.doc, K.pos)))
        return !1;
      if (se)
        se(Z.tr.join(K.pos).scrollIntoView());
      return !0;
    }
    function xe(Z, K, se, ze) {
      var { nodeBefore: Pe, nodeAfter: De } = K, Ge, st, it = Pe.type.spec.isolating || De.type.spec.isolating;
      if (!it && pe(Z, K, se))
        return !0;
      var Mt = !it && K.parent.canReplace(K.index(), K.index() + 1);
      if (Mt && (Ge = (st = Pe.contentMatchAt(Pe.childCount)).findWrapping(De.type)) && st.matchType(Ge[0] || De.type).validEnd) {
        if (se) {
          var gt = K.pos + De.nodeSize, Et = s.Fragment.empty;
          for (var _e = Ge.length - 1;_e >= 0; _e--)
            Et = s.Fragment.from(Ge[_e].create(null, Et));
          Et = s.Fragment.from(Pe.copy(Et));
          var Ae = Z.tr.step(new r.ReplaceAroundStep(K.pos - 1, gt, K.pos, gt, new s.Slice(Et, 1, 0), Ge.length, !0)), Xe = Ae.doc.resolve(gt + 2 * Ge.length);
          if (Xe.nodeAfter && Xe.nodeAfter.type == Pe.type && r.canJoin(Ae.doc, Xe.pos))
            Ae.join(Xe.pos);
          se(Ae.scrollIntoView());
        }
        return !0;
      }
      var Nt = De.type.spec.isolating || ze > 0 && it ? null : c.Selection.findFrom(K, 1), kt = Nt && Nt.$from.blockRange(Nt.$to), bt = kt && r.liftTarget(kt);
      if (bt != null && bt >= K.depth) {
        if (se)
          se(Z.tr.lift(kt, bt).scrollIntoView());
        return !0;
      }
      if (Mt && T(De, "start", !0) && T(Pe, "end")) {
        var Bt = Pe, Ct = [];
        for (;; ) {
          if (Ct.push(Bt), Bt.isTextblock)
            break;
          Bt = Bt.lastChild;
        }
        var Jt = De, qt = 1;
        for (;!Jt.isTextblock; Jt = Jt.firstChild)
          qt++;
        if (Bt.canReplace(Bt.childCount, Bt.childCount, Jt.content)) {
          if (se) {
            var Wt = s.Fragment.empty;
            for (var Qt = Ct.length - 1;Qt >= 0; Qt--)
              Wt = s.Fragment.from(Ct[Qt].copy(Wt));
            var Dt = Z.tr.step(new r.ReplaceAroundStep(K.pos - Ct.length, K.pos + De.nodeSize, K.pos + qt, K.pos + De.nodeSize - qt, new s.Slice(Wt, Ct.length, 0), 0, !0));
            se(Dt.scrollIntoView());
          }
          return !0;
        }
      }
      return !1;
    }
    function ye(Z) {
      return function(K, se) {
        var ze = K.selection, Pe = Z < 0 ? ze.$from : ze.$to, De = Pe.depth;
        while (Pe.node(De).isInline) {
          if (!De)
            return !1;
          De--;
        }
        if (!Pe.node(De).isTextblock)
          return !1;
        if (se)
          se(K.tr.setSelection(c.TextSelection.create(K.doc, Z < 0 ? Pe.start(De) : Pe.end(De))));
        return !0;
      };
    }
    var me = ye(-1), et = ye(1);
    function Ve(Z) {
      var K = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : null;
      return function(se, ze) {
        var Pe = se.selection, { $from: De, $to: Ge } = Pe, st = De.blockRange(Ge), it = st && r.findWrapping(st, Z, K);
        if (!it)
          return !1;
        if (ze)
          ze(se.tr.wrap(st, it).scrollIntoView());
        return !0;
      };
    }
    function J(Z) {
      var K = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : null;
      return function(se, ze) {
        var Pe = !1;
        for (var De = 0;De < se.selection.ranges.length && !Pe; De++) {
          var Ge = se.selection.ranges[De], st = Ge.$from.pos, it = Ge.$to.pos;
          se.doc.nodesBetween(st, it, function(Xe, Nt) {
            if (Pe)
              return !1;
            if (!Xe.isTextblock || Xe.hasMarkup(Z, K))
              return;
            if (Xe.type == Z)
              Pe = !0;
            else {
              var kt = se.doc.resolve(Nt), bt = kt.index();
              Pe = kt.parent.canReplaceWith(bt, bt + 1, Z);
            }
          });
        }
        if (!Pe)
          return !1;
        if (ze) {
          var Mt = se.tr;
          for (var gt = 0;gt < se.selection.ranges.length; gt++) {
            var Et = se.selection.ranges[gt], _e = Et.$from.pos, Ae = Et.$to.pos;
            Mt.setBlockType(_e, Ae, Z, K);
          }
          ze(Mt.scrollIntoView());
        }
        return !0;
      };
    }
    function ge(Z, K, se, ze) {
      var Pe = function() {
        var it = K[Ge], { $from: Mt, $to: gt } = it, Et = Mt.depth == 0 ? Z.inlineContent && Z.type.allowsMarkType(se) : !1;
        if (Z.nodesBetween(Mt.pos, gt.pos, function(_e, Ae) {
          if (Et || !ze && _e.isAtom && _e.isInline && Ae >= Mt.pos && Ae + _e.nodeSize <= gt.pos)
            return !1;
          Et = _e.inlineContent && _e.type.allowsMarkType(se);
        }), Et)
          return {
            v: !0
          };
      }, De;
      for (var Ge = 0;Ge < K.length; Ge++)
        if (De = Pe(), De)
          return De.v;
      return !1;
    }
    function Me(Z) {
      var K = [], se = function() {
        var De = Z[ze], { $from: Ge, $to: st } = De;
        if (Ge.doc.nodesBetween(Ge.pos, st.pos, function(it, Mt) {
          if (it.isAtom && it.content.size && it.isInline && Mt >= Ge.pos && Mt + it.nodeSize <= st.pos) {
            if (Mt + 1 > Ge.pos)
              K.push(new c.SelectionRange(Ge, Ge.doc.resolve(Mt + 1)));
            return Ge = Ge.doc.resolve(Mt + 1 + it.content.size), !1;
          }
        }), Ge.pos < st.pos)
          K.push(new c.SelectionRange(Ge, st));
      };
      for (var ze = 0;ze < Z.length; ze++)
        se();
      return K;
    }
    function Re(Z) {
      var K = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : null, se = arguments.length > 2 ? arguments[2] : void 0, ze = (se && se.removeWhenPresent) !== !1, Pe = (se && se.enterInlineAtoms) !== !1, De = !(se && se.includeWhitespace);
      return function(Ge, st) {
        var it = Ge.selection, { empty: Mt, $cursor: gt, ranges: Et } = it;
        if (Mt && !gt || !ge(Ge.doc, Et, Z, Pe))
          return !1;
        if (st)
          if (gt)
            if (Z.isInSet(Ge.storedMarks || gt.marks()))
              st(Ge.tr.removeStoredMark(Z));
            else
              st(Ge.tr.addStoredMark(Z.create(K)));
          else {
            var _e, Ae = Ge.tr;
            if (!Pe)
              Et = Me(Et);
            if (ze)
              _e = !Et.some(function(Dt) {
                return Ge.doc.rangeHasMark(Dt.$from.pos, Dt.$to.pos, Z);
              });
            else
              _e = !Et.every(function(Dt) {
                var Rt = !1;
                return Ae.doc.nodesBetween(Dt.$from.pos, Dt.$to.pos, function(Ut, pn, An) {
                  if (Rt)
                    return !1;
                  Rt = !Z.isInSet(Ut.marks) && !!An && An.type.allowsMarkType(Z) && !(Ut.isText && /^\s*$/.test(Ut.textBetween(Math.max(0, Dt.$from.pos - pn), Math.min(Ut.nodeSize, Dt.$to.pos - pn))));
                }), !Rt;
              });
            for (var Xe = 0;Xe < Et.length; Xe++) {
              var Nt = Et[Xe], { $from: kt, $to: bt } = Nt;
              if (!_e)
                Ae.removeMark(kt.pos, bt.pos, Z);
              else {
                var Bt = kt.pos, Ct = bt.pos, Jt = kt.nodeAfter, qt = bt.nodeBefore, Wt = De && Jt && Jt.isText ? /^\s*/.exec(Jt.text)[0].length : 0, Qt = De && qt && qt.isText ? /\s*$/.exec(qt.text)[0].length : 0;
                if (Bt + Wt < Ct)
                  Bt += Wt, Ct -= Qt;
                Ae.addMark(Bt, Ct, Z.create(K));
              }
            }
            st(Ae.scrollIntoView());
          }
        return !0;
      };
    }
    function Fe(Z, K) {
      return function(se) {
        if (!se.isGeneric)
          return Z(se);
        var ze = [];
        for (var Pe = 0;Pe < se.mapping.maps.length; Pe++) {
          var De = se.mapping.maps[Pe];
          for (var Ge = 0;Ge < ze.length; Ge++)
            ze[Ge] = De.map(ze[Ge]);
          De.forEach(function(Ct, Jt, qt, Wt) {
            return ze.push(qt, Wt);
          });
        }
        var st = [];
        for (var it = 0;it < ze.length; it += 2) {
          var Mt = ze[it], gt = ze[it + 1], Et = se.doc.resolve(Mt), _e = Et.sharedDepth(gt), Ae = Et.node(_e);
          for (var Xe = Et.indexAfter(_e), Nt = Et.after(_e + 1);Nt <= gt; ++Xe) {
            var kt = Ae.maybeChild(Xe);
            if (!kt)
              break;
            if (Xe && st.indexOf(Nt) == -1) {
              var bt = Ae.child(Xe - 1);
              if (bt.type == kt.type && K(bt, kt))
                st.push(Nt);
            }
            Nt += kt.nodeSize;
          }
        }
        st.sort(function(Ct, Jt) {
          return Ct - Jt;
        });
        for (var Bt = st.length - 1;Bt >= 0; Bt--)
          if (r.canJoin(se.doc, st[Bt]))
            se.join(st[Bt]);
        Z(se);
      };
    }
    function Ke(Z, K) {
      var se = Array.isArray(K) ? function(ze) {
        return K.indexOf(ze.type.name) > -1;
      } : K;
      return function(ze, Pe, De) {
        return Z(ze, Pe && Fe(Pe, se), De);
      };
    }
    function nt() {
      for (var Z = arguments.length, K = Array(Z), se = 0;se < Z; se++)
        K[se] = arguments[se];
      return function(ze, Pe, De) {
        for (var Ge = 0;Ge < K.length; Ge++)
          if (K[Ge](ze, Pe, De))
            return !0;
        return !1;
      };
    }
    var ke = nt(h, p, P), $e = nt(h, ve, V), be = {
      Enter: nt(le, He, Be, Oe),
      "Mod-Enter": Qe,
      Backspace: ke,
      "Mod-Backspace": ke,
      "Shift-Backspace": ke,
      Delete: $e,
      "Mod-Delete": $e,
      "Mod-a": he
    }, X = {
      "Ctrl-h": be.Backspace,
      "Alt-Backspace": be["Mod-Backspace"],
      "Ctrl-d": be.Delete,
      "Ctrl-Alt-Backspace": be["Mod-Delete"],
      "Alt-Delete": be["Mod-Delete"],
      "Alt-d": be["Mod-Delete"],
      "Ctrl-a": me,
      "Ctrl-e": et
    };
    for (var oe in be)
      X[oe] = be[oe];
    var ie = typeof navigator < "u" ? /Mac|iP(hone|[oa]d)/.test(navigator.platform) : typeof os < "u" && os.platform ? os.platform() == "darwin" : !1, re = ie ? X : be;
    t.autoJoin = Ke, t.baseKeymap = re, t.chainCommands = nt, t.createParagraphNear = He, t.deleteSelection = h, t.exitCode = Qe, t.joinBackward = p, t.joinDown = H, t.joinForward = ve, t.joinTextblockBackward = y, t.joinTextblockForward = v, t.joinUp = F, t.lift = Q, t.liftEmptyBlock = Be, t.macBaseKeymap = X, t.newlineInCode = le, t.pcBaseKeymap = be, t.selectAll = he, t.selectNodeBackward = P, t.selectNodeForward = V, t.selectParentNode = Ne, t.selectTextblockEnd = et, t.selectTextblockStart = me, t.setBlockType = J, t.splitBlock = Oe, t.splitBlockAs = We, t.splitBlockKeepMarks = ne, t.toggleMark = Re, t.wrapIn = Ve;
  };
  xn["prosemirror-inputrules"] = function(e, t, n) {
    function r(Be) {
      return r = typeof Symbol == "function" && typeof Symbol.iterator == "symbol" ? function(We) {
        return typeof We;
      } : function(We) {
        return We && typeof Symbol == "function" && We.constructor === Symbol && We !== Symbol.prototype ? "symbol" : typeof We;
      }, r(Be);
    }
    function s(Be, We) {
      for (var Oe = 0;Oe < We.length; Oe++) {
        var ne = We[Oe];
        if (ne.enumerable = ne.enumerable || !1, ne.configurable = !0, "value" in ne)
          ne.writable = !0;
        Object.defineProperty(Be, h(ne.key), ne);
      }
    }
    function c(Be, We, Oe) {
      if (We)
        s(Be.prototype, We);
      if (Oe)
        s(Be, Oe);
      return Object.defineProperty(Be, "prototype", { writable: !1 }), Be;
    }
    function h(Be) {
      var We = d(Be, "string");
      return r(We) === "symbol" ? We : String(We);
    }
    function d(Be, We) {
      if (r(Be) !== "object" || Be === null)
        return Be;
      var Oe = Be[Symbol.toPrimitive];
      if (Oe !== void 0) {
        var ne = Oe.call(Be, We || "default");
        if (r(ne) !== "object")
          return ne;
        throw TypeError("@@toPrimitive must return a primitive value.");
      }
      return (We === "string" ? String : Number)(Be);
    }
    function p(Be, We) {
      if (!(Be instanceof We))
        throw TypeError("Cannot call a class as a function");
    }
    var y = n("prosemirror-state"), v = n("prosemirror-transform"), M = c(function Be(We, Oe) {
      var ne = arguments.length > 2 && arguments[2] !== void 0 ? arguments[2] : {};
      p(this, Be), this.match = We, this.match = We, this.handler = typeof Oe == "string" ? T(Oe) : Oe, this.undoable = ne.undoable !== !1, this.inCode = ne.inCode || !1, this.inCodeMark = ne.inCodeMark !== !1;
    });
    function T(Be) {
      return function(We, Oe, ne, Ne) {
        var he = Be;
        if (Oe[1]) {
          var pe = Oe[0].lastIndexOf(Oe[1]);
          he += Oe[0].slice(pe + Oe[1].length), ne += pe;
          var xe = ne - Ne;
          if (xe > 0)
            he = Oe[0].slice(pe - xe, pe) + he, ne = Ne;
        }
        return We.tr.insertText(he, ne, Ne);
      };
    }
    var P = 500;
    function I(Be) {
      var We = Be.rules, Oe = new y.Plugin({
        state: {
          init: function() {
            return null;
          },
          apply: function(Ne, he) {
            var pe = Ne.getMeta(this);
            if (pe)
              return pe;
            return Ne.selectionSet || Ne.docChanged ? null : he;
          }
        },
        props: {
          handleTextInput: function(Ne, he, pe, xe) {
            return Y(Ne, he, pe, xe, We, Oe);
          },
          handleDOMEvents: {
            compositionend: function(Ne) {
              setTimeout(function() {
                var he = Ne.state.selection.$cursor;
                if (he)
                  Y(Ne, he.pos, he.pos, "", We, Oe);
              });
            }
          }
        },
        isInputRules: !0
      });
      return Oe;
    }
    function Y(Be, We, Oe, ne, Ne, he) {
      if (Be.composing)
        return !1;
      var pe = Be.state, xe = pe.doc.resolve(We), ye = xe.parent.textBetween(Math.max(0, xe.parentOffset - P), xe.parentOffset, null, "￼") + ne, me = function() {
        var ge = Ne[Ve];
        if (!ge.inCodeMark && xe.marks().some(function(nt) {
          return nt.type.spec.code;
        }))
          return 0;
        if (xe.parent.type.spec.code) {
          if (!ge.inCode)
            return 0;
        } else if (ge.inCode === "only")
          return 0;
        var Me = ge.match.exec(ye);
        if (!Me || Me[0].length < ne.length)
          return 0;
        var Re = We - (Me[0].length - ne.length);
        if (!ge.inCodeMark) {
          var Fe = !1;
          if (pe.doc.nodesBetween(Re, xe.pos, function(nt) {
            if (nt.isInline && nt.marks.some(function(ke) {
              return ke.type.spec.code;
            }))
              Fe = !0;
          }), Fe)
            return 0;
        }
        var Ke = ge.handler(pe, Me, Re, Oe);
        if (!Ke)
          return 0;
        if (ge.undoable)
          Ke.setMeta(he, {
            transform: Ke,
            from: We,
            to: Oe,
            text: ne
          });
        return Be.dispatch(Ke), {
          v: !0
        };
      }, et;
      for (var Ve = 0;Ve < Ne.length; Ve++) {
        if (et = me(), et === 0)
          continue;
        if (et)
          return et.v;
      }
      return !1;
    }
    var ve = function(We, Oe) {
      var ne = We.plugins;
      for (var Ne = 0;Ne < ne.length; Ne++) {
        var he = ne[Ne], pe = void 0;
        if (he.spec.isInputRules && (pe = he.getState(We))) {
          if (Oe) {
            var xe = We.tr, ye = pe.transform;
            for (var me = ye.steps.length - 1;me >= 0; me--)
              xe.step(ye.steps[me].invert(ye.docs[me]));
            if (pe.text) {
              var et = xe.doc.resolve(pe.from).marks();
              xe.replaceWith(pe.from, pe.to, We.schema.text(pe.text, et));
            } else
              xe.delete(pe.from, pe.to);
            Oe(xe);
          }
          return !0;
        }
      }
      return !1;
    }, V = new M(/--$/, "—", {
      inCodeMark: !1
    }), q = new M(/\.\.\.$/, "…", {
      inCodeMark: !1
    }), F = new M(/(?:^|[\s\{\[\(\<'"\u2018\u201C])(")$/, "“", {
      inCodeMark: !1
    }), H = new M(/"$/, "”", {
      inCodeMark: !1
    }), Q = new M(/(?:^|[\s\{\[\(\<'"\u2018\u201C])(')$/, "‘", {
      inCodeMark: !1
    }), le = new M(/'$/, "’", {
      inCodeMark: !1
    }), Ce = [F, H, Q, le];
    function Qe(Be, We) {
      var Oe = arguments.length > 2 && arguments[2] !== void 0 ? arguments[2] : null, ne = arguments.length > 3 ? arguments[3] : void 0;
      return new M(Be, function(Ne, he, pe, xe) {
        var ye = Oe instanceof Function ? Oe(he) : Oe, me = Ne.tr.delete(pe, xe), et = me.doc.resolve(pe), Ve = et.blockRange(), J = Ve && v.findWrapping(Ve, We, ye);
        if (!J)
          return null;
        me.wrap(Ve, J);
        var ge = me.doc.resolve(pe - 1).nodeBefore;
        if (ge && ge.type == We && v.canJoin(me.doc, pe - 1) && (!ne || ne(he, ge)))
          me.join(pe - 1);
        return me;
      });
    }
    function He(Be, We) {
      var Oe = arguments.length > 2 && arguments[2] !== void 0 ? arguments[2] : null;
      return new M(Be, function(ne, Ne, he, pe) {
        var xe = ne.doc.resolve(he), ye = Oe instanceof Function ? Oe(Ne) : Oe;
        if (!xe.node(-1).canReplaceWith(xe.index(-1), xe.indexAfter(-1), We))
          return null;
        return ne.tr.delete(he, pe).setBlockType(he, he, We, ye);
      });
    }
    t.InputRule = M, t.closeDoubleQuote = H, t.closeSingleQuote = le, t.ellipsis = q, t.emDash = V, t.inputRules = I, t.openDoubleQuote = F, t.openSingleQuote = Q, t.smartQuotes = Ce, t.textblockTypeInputRule = He, t.undoInputRule = ve, t.wrappingInputRule = Qe;
  };
  xn["prosemirror-gapcursor"] = function(e, t, n) {
    function r(he) {
      return r = typeof Symbol == "function" && typeof Symbol.iterator == "symbol" ? function(pe) {
        return typeof pe;
      } : function(pe) {
        return pe && typeof Symbol == "function" && pe.constructor === Symbol && pe !== Symbol.prototype ? "symbol" : typeof pe;
      }, r(he);
    }
    function s(he, pe) {
      if (!(he instanceof pe))
        throw TypeError("Cannot call a class as a function");
    }
    function c(he, pe) {
      for (var xe = 0;xe < pe.length; xe++) {
        var ye = pe[xe];
        if (ye.enumerable = ye.enumerable || !1, ye.configurable = !0, "value" in ye)
          ye.writable = !0;
        Object.defineProperty(he, d(ye.key), ye);
      }
    }
    function h(he, pe, xe) {
      if (pe)
        c(he.prototype, pe);
      if (xe)
        c(he, xe);
      return Object.defineProperty(he, "prototype", { writable: !1 }), he;
    }
    function d(he) {
      var pe = p(he, "string");
      return r(pe) === "symbol" ? pe : String(pe);
    }
    function p(he, pe) {
      if (r(he) !== "object" || he === null)
        return he;
      var xe = he[Symbol.toPrimitive];
      if (xe !== void 0) {
        var ye = xe.call(he, pe || "default");
        if (r(ye) !== "object")
          return ye;
        throw TypeError("@@toPrimitive must return a primitive value.");
      }
      return (pe === "string" ? String : Number)(he);
    }
    function y(he, pe) {
      if (typeof pe !== "function" && pe !== null)
        throw TypeError("Super expression must either be null or a function");
      if (he.prototype = Object.create(pe && pe.prototype, { constructor: { value: he, writable: !0, configurable: !0 } }), Object.defineProperty(he, "prototype", { writable: !1 }), pe)
        v(he, pe);
    }
    function v(he, pe) {
      return v = Object.setPrototypeOf ? Object.setPrototypeOf.bind() : function(ye, me) {
        return ye.__proto__ = me, ye;
      }, v(he, pe);
    }
    function M(he) {
      var pe = I();
      return function() {
        var ye = Y(he), me;
        if (pe) {
          var et = Y(this).constructor;
          me = Reflect.construct(ye, arguments, et);
        } else
          me = ye.apply(this, arguments);
        return T(this, me);
      };
    }
    function T(he, pe) {
      if (pe && (r(pe) === "object" || typeof pe === "function"))
        return pe;
      else if (pe !== void 0)
        throw TypeError("Derived constructors may only return object or undefined");
      return P(he);
    }
    function P(he) {
      if (he === void 0)
        throw ReferenceError("this hasn't been initialised - super() hasn't been called");
      return he;
    }
    function I() {
      if (typeof Reflect > "u" || !Reflect.construct)
        return !1;
      if (Reflect.construct.sham)
        return !1;
      if (typeof Proxy === "function")
        return !0;
      try {
        return Boolean.prototype.valueOf.call(Reflect.construct(Boolean, [], function() {})), !0;
      } catch (he) {
        return !1;
      }
    }
    function Y(he) {
      return Y = Object.setPrototypeOf ? Object.getPrototypeOf.bind() : function(xe) {
        return xe.__proto__ || Object.getPrototypeOf(xe);
      }, Y(he);
    }
    var ve = n("prosemirror-keymap"), V = n("prosemirror-state"), q = n("prosemirror-model"), F = n("prosemirror-view"), H = function(he) {
      y(xe, he);
      var pe = M(xe);
      function xe(ye) {
        return s(this, xe), pe.call(this, ye, ye);
      }
      return h(xe, [{
        key: "map",
        value: function(me, et) {
          var Ve = me.resolve(et.map(this.head));
          return xe.valid(Ve) ? new xe(Ve) : V.Selection.near(Ve);
        }
      }, {
        key: "content",
        value: function() {
          return q.Slice.empty;
        }
      }, {
        key: "eq",
        value: function(me) {
          return me instanceof xe && me.head == this.head;
        }
      }, {
        key: "toJSON",
        value: function() {
          return {
            type: "gapcursor",
            pos: this.head
          };
        }
      }, {
        key: "getBookmark",
        value: function() {
          return new Q(this.anchor);
        }
      }], [{
        key: "fromJSON",
        value: function(me, et) {
          if (typeof et.pos != "number")
            throw RangeError("Invalid input for GapCursor.fromJSON");
          return new xe(me.resolve(et.pos));
        }
      }, {
        key: "valid",
        value: function(me) {
          var et = me.parent;
          if (et.inlineContent || !Ce(me) || !Qe(me))
            return !1;
          var Ve = et.type.spec.allowGapCursor;
          if (Ve != null)
            return Ve;
          var J = et.contentMatchAt(me.index()).defaultType;
          return J && J.isTextblock;
        }
      }, {
        key: "findGapCursorFrom",
        value: function(me, et) {
          var Ve = arguments.length > 2 && arguments[2] !== void 0 ? arguments[2] : !1;
          e:
            for (;; ) {
              if (!Ve && xe.valid(me))
                return me;
              var J = me.pos, ge = null;
              for (var Me = me.depth;; Me--) {
                var Re = me.node(Me);
                if (et > 0 ? me.indexAfter(Me) < Re.childCount : me.index(Me) > 0) {
                  ge = Re.child(et > 0 ? me.indexAfter(Me) : me.index(Me) - 1);
                  break;
                } else if (Me == 0)
                  return null;
                J += et;
                var Fe = me.doc.resolve(J);
                if (xe.valid(Fe))
                  return Fe;
              }
              for (;; ) {
                var Ke = et > 0 ? ge.firstChild : ge.lastChild;
                if (!Ke) {
                  if (ge.isAtom && !ge.isText && !V.NodeSelection.isSelectable(ge)) {
                    me = me.doc.resolve(J + ge.nodeSize * et), Ve = !1;
                    continue e;
                  }
                  break;
                }
                ge = Ke, J += et;
                var nt = me.doc.resolve(J);
                if (xe.valid(nt))
                  return nt;
              }
              return null;
            }
        }
      }]), xe;
    }(V.Selection);
    H.prototype.visible = !1, H.findFrom = H.findGapCursorFrom, V.Selection.jsonID("gapcursor", H);
    var Q = function() {
      function he(pe) {
        s(this, he), this.pos = pe;
      }
      return h(he, [{
        key: "map",
        value: function(xe) {
          return new he(xe.map(this.pos));
        }
      }, {
        key: "resolve",
        value: function(xe) {
          var ye = xe.resolve(this.pos);
          return H.valid(ye) ? new H(ye) : V.Selection.near(ye);
        }
      }]), he;
    }();
    function le(he) {
      return he.isAtom || he.spec.isolating || he.spec.createGapCursor;
    }
    function Ce(he) {
      for (var pe = he.depth;pe >= 0; pe--) {
        var xe = he.index(pe), ye = he.node(pe);
        if (xe == 0) {
          if (ye.type.spec.isolating)
            return !0;
          continue;
        }
        for (var me = ye.child(xe - 1);; me = me.lastChild) {
          if (me.childCount == 0 && !me.inlineContent || le(me.type))
            return !0;
          if (me.inlineContent)
            return !1;
        }
      }
      return !0;
    }
    function Qe(he) {
      for (var pe = he.depth;pe >= 0; pe--) {
        var xe = he.indexAfter(pe), ye = he.node(pe);
        if (xe == ye.childCount) {
          if (ye.type.spec.isolating)
            return !0;
          continue;
        }
        for (var me = ye.child(xe);; me = me.firstChild) {
          if (me.childCount == 0 && !me.inlineContent || le(me.type))
            return !0;
          if (me.inlineContent)
            return !1;
        }
      }
      return !0;
    }
    function He() {
      return new V.Plugin({
        props: {
          decorations: Ne,
          createSelectionBetween: function(pe, xe, ye) {
            return xe.pos == ye.pos && H.valid(ye) ? new H(ye) : null;
          },
          handleClick: Oe,
          handleKeyDown: Be,
          handleDOMEvents: {
            beforeinput: ne
          }
        }
      });
    }
    var Be = ve.keydownHandler({
      ArrowLeft: We("horiz", -1),
      ArrowRight: We("horiz", 1),
      ArrowUp: We("vert", -1),
      ArrowDown: We("vert", 1)
    });
    function We(he, pe) {
      var xe = he == "vert" ? pe > 0 ? "down" : "up" : pe > 0 ? "right" : "left";
      return function(ye, me, et) {
        var Ve = ye.selection, J = pe > 0 ? Ve.$to : Ve.$from, ge = Ve.empty;
        if (Ve instanceof V.TextSelection) {
          if (!et.endOfTextblock(xe) || J.depth == 0)
            return !1;
          ge = !1, J = ye.doc.resolve(pe > 0 ? J.after() : J.before());
        }
        var Me = H.findGapCursorFrom(J, pe, ge);
        if (!Me)
          return !1;
        if (me)
          me(ye.tr.setSelection(new H(Me)));
        return !0;
      };
    }
    function Oe(he, pe, xe) {
      if (!he || !he.editable)
        return !1;
      var ye = he.state.doc.resolve(pe);
      if (!H.valid(ye))
        return !1;
      var me = he.posAtCoords({
        left: xe.clientX,
        top: xe.clientY
      });
      if (me && me.inside > -1 && V.NodeSelection.isSelectable(he.state.doc.nodeAt(me.inside)))
        return !1;
      return he.dispatch(he.state.tr.setSelection(new H(ye))), !0;
    }
    function ne(he, pe) {
      if (pe.inputType != "insertCompositionText" || !(he.state.selection instanceof H))
        return !1;
      var xe = he.state.selection.$from, ye = xe.parent.contentMatchAt(xe.index()).findWrapping(he.state.schema.nodes.text);
      if (!ye)
        return !1;
      var me = q.Fragment.empty;
      for (var et = ye.length - 1;et >= 0; et--)
        me = q.Fragment.from(ye[et].createAndFill(null, me));
      var Ve = he.state.tr.replace(xe.pos, xe.pos, new q.Slice(me, 0, 0));
      return Ve.setSelection(V.TextSelection.near(Ve.doc.resolve(xe.pos + 1))), he.dispatch(Ve), !1;
    }
    function Ne(he) {
      if (!(he.selection instanceof H))
        return null;
      var pe = document.createElement("div");
      return pe.className = "ProseMirror-gapcursor", F.DecorationSet.create(he.doc, [F.Decoration.widget(he.selection.head, pe, {
        key: "gapcursor"
      })]);
    }
    t.GapCursor = H, t.gapCursor = He;
  };
  xn["prosemirror-tables"] = function(e, t, n) {
    let r = n("prosemirror-state"), s = n("prosemirror-model"), c = n("prosemirror-view"), h = n("prosemirror-keymap"), d = n("prosemirror-transform"), p, y;
    if (typeof WeakMap < "u") {
      let k = /* @__PURE__ */ new WeakMap;
      p = (b) => k.get(b), y = (b, N) => (k.set(b, N), N);
    } else {
      let k = [], b = 10, N = 0;
      p = (O) => {
        for (let _ = 0;_ < k.length; _ += 2)
          if (k[_] == O)
            return k[_ + 1];
      }, y = (O, _) => {
        if (N == 10)
          N = 0;
        return k[N++] = O, k[N++] = _;
      };
    }
    var v = class {
      constructor(k, b, N, O) {
        this.width = k, this.height = b, this.map = N, this.problems = O;
      }
      findCell(k) {
        for (let b = 0;b < this.map.length; b++) {
          let N = this.map[b];
          if (N != k)
            continue;
          let O = b % this.width, _ = b / this.width | 0, W = O + 1, te = _ + 1;
          for (let de = 1;W < this.width && this.map[b + de] == N; de++)
            W++;
          for (let de = 1;te < this.height && this.map[b + this.width * de] == N; de++)
            te++;
          return {
            left: O,
            top: _,
            right: W,
            bottom: te
          };
        }
        throw RangeError(`No cell with offset ${k} found`);
      }
      colCount(k) {
        for (let b = 0;b < this.map.length; b++)
          if (this.map[b] == k)
            return b % this.width;
        throw RangeError(`No cell with offset ${k} found`);
      }
      nextCell(k, b, N) {
        let { left: O, right: _, top: W, bottom: te } = this.findCell(k);
        if (b == "horiz") {
          if (N < 0 ? O == 0 : _ == this.width)
            return null;
          return this.map[W * this.width + (N < 0 ? O - 1 : _)];
        } else {
          if (N < 0 ? W == 0 : te == this.height)
            return null;
          return this.map[O + this.width * (N < 0 ? W - 1 : te)];
        }
      }
      rectBetween(k, b) {
        let { left: N, right: O, top: _, bottom: W } = this.findCell(k), { left: te, right: de, top: ae, bottom: we } = this.findCell(b);
        return {
          left: Math.min(N, te),
          top: Math.min(_, ae),
          right: Math.max(O, de),
          bottom: Math.max(W, we)
        };
      }
      cellsInRect(k) {
        let b = [], N = {};
        for (let O = k.top;O < k.bottom; O++)
          for (let _ = k.left;_ < k.right; _++) {
            let W = O * this.width + _, te = this.map[W];
            if (N[te])
              continue;
            if (N[te] = !0, _ == k.left && _ && this.map[W - 1] == te || O == k.top && O && this.map[W - this.width] == te)
              continue;
            b.push(te);
          }
        return b;
      }
      positionAt(k, b, N) {
        for (let O = 0, _ = 0;; O++) {
          let W = _ + N.child(O).nodeSize;
          if (O == k) {
            let te = b + k * this.width, de = (k + 1) * this.width;
            while (te < de && this.map[te] < _)
              te++;
            return te == de ? W - 1 : this.map[te];
          }
          _ = W;
        }
      }
      static get(k) {
        return p(k) || y(k, M(k));
      }
    };
    function M(k) {
      if (k.type.spec.tableRole != "table")
        throw RangeError("Not a table node: " + k.type.name);
      let b = T(k), N = k.childCount, O = [], _ = 0, W = null, te = [];
      for (let we = 0, Ee = b * N;we < Ee; we++)
        O[we] = 0;
      for (let we = 0, Ee = 0;we < N; we++) {
        let Le = k.child(we);
        Ee++;
        for (let yt = 0;; yt++) {
          while (_ < O.length && O[_] != 0)
            _++;
          if (yt == Le.childCount)
            break;
          let jt = Le.child(yt), { colspan: Ft, rowspan: Xt, colwidth: gn } = jt.attrs;
          for (let On = 0;On < Xt; On++) {
            if (On + we >= N) {
              (W || (W = [])).push({
                type: "overlong_rowspan",
                pos: Ee,
                n: Xt - On
              });
              break;
            }
            let Bo = _ + On * b;
            for (let er = 0;er < Ft; er++) {
              if (O[Bo + er] == 0)
                O[Bo + er] = Ee;
              else
                (W || (W = [])).push({
                  type: "collision",
                  row: we,
                  pos: Ee,
                  n: Ft - er
                });
              let Ir = gn && gn[er];
              if (Ir) {
                let Lr = (Bo + er) % b * 2, Fo = te[Lr];
                if (Fo == null || Fo != Ir && te[Lr + 1] == 1)
                  te[Lr] = Ir, te[Lr + 1] = 1;
                else if (Fo == Ir)
                  te[Lr + 1]++;
              }
            }
          }
          _ += Ft, Ee += jt.nodeSize;
        }
        let Ue = (we + 1) * b, lt = 0;
        while (_ < Ue)
          if (O[_++] == 0)
            lt++;
        if (lt)
          (W || (W = [])).push({
            type: "missing",
            row: we,
            n: lt
          });
        Ee++;
      }
      if (b === 0 || N === 0)
        (W || (W = [])).push({ type: "zero_sized" });
      let de = new v(b, N, O, W), ae = !1;
      for (let we = 0;!ae && we < te.length; we += 2)
        if (te[we] != null && te[we + 1] < N)
          ae = !0;
      if (ae)
        P(de, te, k);
      return de;
    }
    function T(k) {
      let b = -1, N = !1;
      for (let O = 0;O < k.childCount; O++) {
        let _ = k.child(O), W = 0;
        if (N)
          for (let te = 0;te < O; te++) {
            let de = k.child(te);
            for (let ae = 0;ae < de.childCount; ae++) {
              let we = de.child(ae);
              if (te + we.attrs.rowspan > O)
                W += we.attrs.colspan;
            }
          }
        for (let te = 0;te < _.childCount; te++) {
          let de = _.child(te);
          if (W += de.attrs.colspan, de.attrs.rowspan > 1)
            N = !0;
        }
        if (b == -1)
          b = W;
        else if (b != W)
          b = Math.max(b, W);
      }
      return b;
    }
    function P(k, b, N) {
      if (!k.problems)
        k.problems = [];
      let O = {};
      for (let _ = 0;_ < k.map.length; _++) {
        let W = k.map[_];
        if (O[W])
          continue;
        O[W] = !0;
        let te = N.nodeAt(W);
        if (!te)
          throw RangeError(`No cell with offset ${W} found`);
        let de = null, ae = te.attrs;
        for (let we = 0;we < ae.colspan; we++) {
          let Ee = b[(_ + we) % k.width * 2];
          if (Ee != null && (!ae.colwidth || ae.colwidth[we] != Ee))
            (de || (de = I(ae)))[we] = Ee;
        }
        if (de)
          k.problems.unshift({
            type: "colwidth mismatch",
            pos: W,
            colwidth: de
          });
      }
    }
    function I(k) {
      if (k.colwidth)
        return k.colwidth.slice();
      let b = [];
      for (let N = 0;N < k.colspan; N++)
        b.push(0);
      return b;
    }
    function Y(k, b) {
      if (typeof k === "string")
        return {};
      let N = k.getAttribute("data-colwidth"), O = N && /^\d+(,\d+)*$/.test(N) ? N.split(",").map((te) => Number(te)) : null, _ = Number(k.getAttribute("colspan") || 1), W = {
        colspan: _,
        rowspan: Number(k.getAttribute("rowspan") || 1),
        colwidth: O && O.length == _ ? O : null
      };
      for (let te in b) {
        let de = b[te].getFromDOM, ae = de && de(k);
        if (ae != null)
          W[te] = ae;
      }
      return W;
    }
    function ve(k, b) {
      let N = {};
      if (k.attrs.colspan != 1)
        N.colspan = k.attrs.colspan;
      if (k.attrs.rowspan != 1)
        N.rowspan = k.attrs.rowspan;
      if (k.attrs.colwidth)
        N["data-colwidth"] = k.attrs.colwidth.join(",");
      for (let O in b) {
        let _ = b[O].setDOMAttr;
        if (_)
          _(k.attrs[O], N);
      }
      return N;
    }
    function V(k) {
      if (k === null)
        return;
      if (!Array.isArray(k))
        throw TypeError("colwidth must be null or an array");
      for (let b of k)
        if (typeof b !== "number")
          throw TypeError("colwidth must be null or an array of numbers");
    }
    function q(k) {
      let b = k.cellAttributes || {}, N = {
        colspan: {
          default: 1,
          validate: "number"
        },
        rowspan: {
          default: 1,
          validate: "number"
        },
        colwidth: {
          default: null,
          validate: V
        }
      };
      for (let O in b)
        N[O] = {
          default: b[O].default,
          validate: b[O].validate
        };
      return {
        table: {
          content: "table_row+",
          tableRole: "table",
          isolating: !0,
          group: k.tableGroup,
          parseDOM: [{ tag: "table" }],
          toDOM() {
            return ["table", ["tbody", 0]];
          }
        },
        table_row: {
          content: "(table_cell | table_header)*",
          tableRole: "row",
          parseDOM: [{ tag: "tr" }],
          toDOM() {
            return ["tr", 0];
          }
        },
        table_cell: {
          content: k.cellContent,
          attrs: N,
          tableRole: "cell",
          isolating: !0,
          parseDOM: [{
            tag: "td",
            getAttrs: (O) => Y(O, b)
          }],
          toDOM(O) {
            return [
              "td",
              ve(O, b),
              0
            ];
          }
        },
        table_header: {
          content: k.cellContent,
          attrs: N,
          tableRole: "header_cell",
          isolating: !0,
          parseDOM: [{
            tag: "th",
            getAttrs: (O) => Y(O, b)
          }],
          toDOM(O) {
            return [
              "th",
              ve(O, b),
              0
            ];
          }
        }
      };
    }
    function F(k) {
      let b = k.cached.tableNodeTypes;
      if (!b) {
        b = k.cached.tableNodeTypes = {};
        for (let N in k.nodes) {
          let O = k.nodes[N], _ = O.spec.tableRole;
          if (_)
            b[_] = O;
        }
      }
      return b;
    }
    let H = new r.PluginKey("selectingCells");
    function Q(k) {
      for (let b = k.depth - 1;b > 0; b--)
        if (k.node(b).type.spec.tableRole == "row")
          return k.node(0).resolve(k.before(b + 1));
      return null;
    }
    function le(k) {
      for (let b = k.depth;b > 0; b--) {
        let N = k.node(b).type.spec.tableRole;
        if (N === "cell" || N === "header_cell")
          return k.node(b);
      }
      return null;
    }
    function Ce(k) {
      let b = k.selection.$head;
      for (let N = b.depth;N > 0; N--)
        if (b.node(N).type.spec.tableRole == "row")
          return !0;
      return !1;
    }
    function Qe(k) {
      let b = k.selection;
      if ("$anchorCell" in b && b.$anchorCell)
        return b.$anchorCell.pos > b.$headCell.pos ? b.$anchorCell : b.$headCell;
      else if ("node" in b && b.node && b.node.type.spec.tableRole == "cell")
        return b.$anchor;
      let N = Q(b.$head) || He(b.$head);
      if (N)
        return N;
      throw RangeError(`No cell found around position ${b.head}`);
    }
    function He(k) {
      for (let { nodeAfter: b, pos: N } = k;b; b = b.firstChild, N++) {
        let O = b.type.spec.tableRole;
        if (O == "cell" || O == "header_cell")
          return k.doc.resolve(N);
      }
      for (let { nodeBefore: b, pos: N } = k;b; b = b.lastChild, N--) {
        let O = b.type.spec.tableRole;
        if (O == "cell" || O == "header_cell")
          return k.doc.resolve(N - b.nodeSize);
      }
    }
    function Be(k) {
      return k.parent.type.spec.tableRole == "row" && !!k.nodeAfter;
    }
    function We(k) {
      return k.node(0).resolve(k.pos + k.nodeAfter.nodeSize);
    }
    function Oe(k, b) {
      return k.depth == b.depth && k.pos >= b.start(-1) && k.pos <= b.end(-1);
    }
    function ne(k) {
      return v.get(k.node(-1)).findCell(k.pos - k.start(-1));
    }
    function Ne(k) {
      return v.get(k.node(-1)).colCount(k.pos - k.start(-1));
    }
    function he(k, b, N) {
      let O = k.node(-1), _ = v.get(O), W = k.start(-1), te = _.nextCell(k.pos - W, b, N);
      return te == null ? null : k.node(0).resolve(W + te);
    }
    function pe(k, b, N = 1) {
      let O = {
        ...k,
        colspan: k.colspan - N
      };
      if (O.colwidth) {
        if (O.colwidth = O.colwidth.slice(), O.colwidth.splice(b, N), !O.colwidth.some((_) => _ > 0))
          O.colwidth = null;
      }
      return O;
    }
    function xe(k, b, N = 1) {
      let O = {
        ...k,
        colspan: k.colspan + N
      };
      if (O.colwidth) {
        O.colwidth = O.colwidth.slice();
        for (let _ = 0;_ < N; _++)
          O.colwidth.splice(b, 0, 0);
      }
      return O;
    }
    function ye(k, b, N) {
      let O = F(b.type.schema).header_cell;
      for (let _ = 0;_ < k.height; _++)
        if (b.nodeAt(k.map[N + _ * k.width]).type != O)
          return !1;
      return !0;
    }
    var me = class k extends r.Selection {
      constructor(b, N = b) {
        let O = b.node(-1), _ = v.get(O), W = b.start(-1), te = _.rectBetween(b.pos - W, N.pos - W), de = b.node(0), ae = _.cellsInRect(te).filter((Ee) => Ee != N.pos - W);
        ae.unshift(N.pos - W);
        let we = ae.map((Ee) => {
          let Le = O.nodeAt(Ee);
          if (!Le)
            throw RangeError(`No cell with offset ${Ee} found`);
          let Ue = W + Ee + 1;
          return new r.SelectionRange(de.resolve(Ue), de.resolve(Ue + Le.content.size));
        });
        super(we[0].$from, we[0].$to, we);
        this.$anchorCell = b, this.$headCell = N;
      }
      map(b, N) {
        let O = b.resolve(N.map(this.$anchorCell.pos)), _ = b.resolve(N.map(this.$headCell.pos));
        if (Be(O) && Be(_) && Oe(O, _)) {
          let W = this.$anchorCell.node(-1) != O.node(-1);
          if (W && this.isRowSelection())
            return k.rowSelection(O, _);
          else if (W && this.isColSelection())
            return k.colSelection(O, _);
          else
            return new k(O, _);
        }
        return r.TextSelection.between(O, _);
      }
      content() {
        let b = this.$anchorCell.node(-1), N = v.get(b), O = this.$anchorCell.start(-1), _ = N.rectBetween(this.$anchorCell.pos - O, this.$headCell.pos - O), W = {}, te = [];
        for (let ae = _.top;ae < _.bottom; ae++) {
          let we = [];
          for (let Ee = ae * N.width + _.left, Le = _.left;Le < _.right; Le++, Ee++) {
            let Ue = N.map[Ee];
            if (W[Ue])
              continue;
            W[Ue] = !0;
            let lt = N.findCell(Ue), yt = b.nodeAt(Ue);
            if (!yt)
              throw RangeError(`No cell with offset ${Ue} found`);
            let jt = _.left - lt.left, Ft = lt.right - _.right;
            if (jt > 0 || Ft > 0) {
              let Xt = yt.attrs;
              if (jt > 0)
                Xt = pe(Xt, 0, jt);
              if (Ft > 0)
                Xt = pe(Xt, Xt.colspan - Ft, Ft);
              if (lt.left < _.left) {
                if (yt = yt.type.createAndFill(Xt), !yt)
                  throw RangeError(`Could not create cell with attrs ${JSON.stringify(Xt)}`);
              } else
                yt = yt.type.create(Xt, yt.content);
            }
            if (lt.top < _.top || lt.bottom > _.bottom) {
              let Xt = {
                ...yt.attrs,
                rowspan: Math.min(lt.bottom, _.bottom) - Math.max(lt.top, _.top)
              };
              if (lt.top < _.top)
                yt = yt.type.createAndFill(Xt);
              else
                yt = yt.type.create(Xt, yt.content);
            }
            we.push(yt);
          }
          te.push(b.child(ae).copy(s.Fragment.from(we)));
        }
        let de = this.isColSelection() && this.isRowSelection() ? b : te;
        return new s.Slice(s.Fragment.from(de), 1, 1);
      }
      replace(b, N = s.Slice.empty) {
        let O = b.steps.length, _ = this.ranges;
        for (let te = 0;te < _.length; te++) {
          let { $from: de, $to: ae } = _[te], we = b.mapping.slice(O);
          b.replace(we.map(de.pos), we.map(ae.pos), te ? s.Slice.empty : N);
        }
        let W = r.Selection.findFrom(b.doc.resolve(b.mapping.slice(O).map(this.to)), -1);
        if (W)
          b.setSelection(W);
      }
      replaceWith(b, N) {
        this.replace(b, new s.Slice(s.Fragment.from(N), 0, 0));
      }
      forEachCell(b) {
        let N = this.$anchorCell.node(-1), O = v.get(N), _ = this.$anchorCell.start(-1), W = O.cellsInRect(O.rectBetween(this.$anchorCell.pos - _, this.$headCell.pos - _));
        for (let te = 0;te < W.length; te++)
          b(N.nodeAt(W[te]), _ + W[te]);
      }
      isColSelection() {
        let b = this.$anchorCell.index(-1), N = this.$headCell.index(-1);
        if (Math.min(b, N) > 0)
          return !1;
        let O = b + this.$anchorCell.nodeAfter.attrs.rowspan, _ = N + this.$headCell.nodeAfter.attrs.rowspan;
        return Math.max(O, _) == this.$headCell.node(-1).childCount;
      }
      static colSelection(b, N = b) {
        let O = b.node(-1), _ = v.get(O), W = b.start(-1), te = _.findCell(b.pos - W), de = _.findCell(N.pos - W), ae = b.node(0);
        if (te.top <= de.top) {
          if (te.top > 0)
            b = ae.resolve(W + _.map[te.left]);
          if (de.bottom < _.height)
            N = ae.resolve(W + _.map[_.width * (_.height - 1) + de.right - 1]);
        } else {
          if (de.top > 0)
            N = ae.resolve(W + _.map[de.left]);
          if (te.bottom < _.height)
            b = ae.resolve(W + _.map[_.width * (_.height - 1) + te.right - 1]);
        }
        return new k(b, N);
      }
      isRowSelection() {
        let b = this.$anchorCell.node(-1), N = v.get(b), O = this.$anchorCell.start(-1), _ = N.colCount(this.$anchorCell.pos - O), W = N.colCount(this.$headCell.pos - O);
        if (Math.min(_, W) > 0)
          return !1;
        let te = _ + this.$anchorCell.nodeAfter.attrs.colspan, de = W + this.$headCell.nodeAfter.attrs.colspan;
        return Math.max(te, de) == N.width;
      }
      eq(b) {
        return b instanceof k && b.$anchorCell.pos == this.$anchorCell.pos && b.$headCell.pos == this.$headCell.pos;
      }
      static rowSelection(b, N = b) {
        let O = b.node(-1), _ = v.get(O), W = b.start(-1), te = _.findCell(b.pos - W), de = _.findCell(N.pos - W), ae = b.node(0);
        if (te.left <= de.left) {
          if (te.left > 0)
            b = ae.resolve(W + _.map[te.top * _.width]);
          if (de.right < _.width)
            N = ae.resolve(W + _.map[_.width * (de.top + 1) - 1]);
        } else {
          if (de.left > 0)
            N = ae.resolve(W + _.map[de.top * _.width]);
          if (te.right < _.width)
            b = ae.resolve(W + _.map[_.width * (te.top + 1) - 1]);
        }
        return new k(b, N);
      }
      toJSON() {
        return {
          type: "cell",
          anchor: this.$anchorCell.pos,
          head: this.$headCell.pos
        };
      }
      static fromJSON(b, N) {
        return new k(b.resolve(N.anchor), b.resolve(N.head));
      }
      static create(b, N, O = N) {
        return new k(b.resolve(N), b.resolve(O));
      }
      getBookmark() {
        return new et(this.$anchorCell.pos, this.$headCell.pos);
      }
    };
    me.prototype.visible = !1, r.Selection.jsonID("cell", me);
    var et = class k {
      constructor(b, N) {
        this.anchor = b, this.head = N;
      }
      map(b) {
        return new k(b.map(this.anchor), b.map(this.head));
      }
      resolve(b) {
        let N = b.resolve(this.anchor), O = b.resolve(this.head);
        if (N.parent.type.spec.tableRole == "row" && O.parent.type.spec.tableRole == "row" && N.index() < N.parent.childCount && O.index() < O.parent.childCount && Oe(N, O))
          return new me(N, O);
        else
          return r.Selection.near(O, 1);
      }
    };
    function Ve(k) {
      if (!(k.selection instanceof me))
        return null;
      let b = [];
      return k.selection.forEachCell((N, O) => {
        b.push(c.Decoration.node(O, O + N.nodeSize, { class: "selectedCell" }));
      }), c.DecorationSet.create(k.doc, b);
    }
    function J({ $from: k, $to: b }) {
      if (k.pos == b.pos || k.pos < b.pos - 6)
        return !1;
      let N = k.pos, O = b.pos, _ = k.depth;
      for (;_ >= 0; _--, N++)
        if (k.after(_ + 1) < k.end(_))
          break;
      for (let W = b.depth;W >= 0; W--, O--)
        if (b.before(W + 1) > b.start(W))
          break;
      return N == O && /row|table/.test(k.node(_).type.spec.tableRole);
    }
    function ge({ $from: k, $to: b }) {
      let N, O;
      for (let _ = k.depth;_ > 0; _--) {
        let W = k.node(_);
        if (W.type.spec.tableRole === "cell" || W.type.spec.tableRole === "header_cell") {
          N = W;
          break;
        }
      }
      for (let _ = b.depth;_ > 0; _--) {
        let W = b.node(_);
        if (W.type.spec.tableRole === "cell" || W.type.spec.tableRole === "header_cell") {
          O = W;
          break;
        }
      }
      return N !== O && b.parentOffset === 0;
    }
    function Me(k, b, N) {
      let O = (b || k).selection, _ = (b || k).doc, W, te;
      if (O instanceof r.NodeSelection && (te = O.node.type.spec.tableRole)) {
        if (te == "cell" || te == "header_cell")
          W = me.create(_, O.from);
        else if (te == "row") {
          let de = _.resolve(O.from + 1);
          W = me.rowSelection(de, de);
        } else if (!N) {
          let de = v.get(O.node), ae = O.from + 1, we = ae + de.map[de.width * de.height - 1];
          W = me.create(_, ae + 1, we);
        }
      } else if (O instanceof r.TextSelection && J(O))
        W = r.TextSelection.create(_, O.from);
      else if (O instanceof r.TextSelection && ge(O))
        W = r.TextSelection.create(_, O.$from.start(), O.$from.end());
      if (W)
        (b || (b = k.tr)).setSelection(W);
      return b;
    }
    let Re = new r.PluginKey("fix-tables");
    function Fe(k, b, N, O) {
      let _ = k.childCount, W = b.childCount;
      e:
        for (let te = 0, de = 0;te < W; te++) {
          let ae = b.child(te);
          for (let we = de, Ee = Math.min(_, te + 3);we < Ee; we++)
            if (k.child(we) == ae) {
              de = we + 1, N += ae.nodeSize;
              continue e;
            }
          if (O(ae, N), de < _ && k.child(de).sameMarkup(ae))
            Fe(k.child(de), ae, N + 1, O);
          else
            ae.nodesBetween(0, ae.content.size, O, N + 1);
          N += ae.nodeSize;
        }
    }
    function Ke(k, b) {
      let N, O = (_, W) => {
        if (_.type.spec.tableRole == "table")
          N = nt(k, _, W, N);
      };
      if (!b)
        k.doc.descendants(O);
      else if (b.doc != k.doc)
        Fe(b.doc, k.doc, 0, O);
      return N;
    }
    function nt(k, b, N, O) {
      let _ = v.get(b);
      if (!_.problems)
        return O;
      if (!O)
        O = k.tr;
      let W = [];
      for (let ae = 0;ae < _.height; ae++)
        W.push(0);
      for (let ae = 0;ae < _.problems.length; ae++) {
        let we = _.problems[ae];
        if (we.type == "collision") {
          let Ee = b.nodeAt(we.pos);
          if (!Ee)
            continue;
          let Le = Ee.attrs;
          for (let Ue = 0;Ue < Le.rowspan; Ue++)
            W[we.row + Ue] += we.n;
          O.setNodeMarkup(O.mapping.map(N + 1 + we.pos), null, pe(Le, Le.colspan - we.n, we.n));
        } else if (we.type == "missing")
          W[we.row] += we.n;
        else if (we.type == "overlong_rowspan") {
          let Ee = b.nodeAt(we.pos);
          if (!Ee)
            continue;
          O.setNodeMarkup(O.mapping.map(N + 1 + we.pos), null, {
            ...Ee.attrs,
            rowspan: Ee.attrs.rowspan - we.n
          });
        } else if (we.type == "colwidth mismatch") {
          let Ee = b.nodeAt(we.pos);
          if (!Ee)
            continue;
          O.setNodeMarkup(O.mapping.map(N + 1 + we.pos), null, {
            ...Ee.attrs,
            colwidth: we.colwidth
          });
        } else if (we.type == "zero_sized") {
          let Ee = O.mapping.map(N);
          O.delete(Ee, Ee + b.nodeSize);
        }
      }
      let te, de;
      for (let ae = 0;ae < W.length; ae++)
        if (W[ae]) {
          if (te == null)
            te = ae;
          de = ae;
        }
      for (let ae = 0, we = N + 1;ae < _.height; ae++) {
        let Ee = b.child(ae), Le = we + Ee.nodeSize, Ue = W[ae];
        if (Ue > 0) {
          let lt = "cell";
          if (Ee.firstChild)
            lt = Ee.firstChild.type.spec.tableRole;
          let yt = [];
          for (let Ft = 0;Ft < Ue; Ft++) {
            let Xt = F(k.schema)[lt].createAndFill();
            if (Xt)
              yt.push(Xt);
          }
          let jt = (ae == 0 || te == ae - 1) && de == ae ? we + 1 : Le - 1;
          O.insert(O.mapping.map(jt), yt);
        }
        we = Le;
      }
      return O.setMeta(Re, { fixTables: !0 });
    }
    function ke(k) {
      let b = v.get(k), N = [], { height: O, width: _ } = b;
      for (let W = 0;W < O; W++) {
        let te = [];
        for (let de = 0;de < _; de++) {
          let ae = W * _ + de, we = b.map[ae];
          if (W > 0) {
            let Ee = ae - _;
            if (we === b.map[Ee]) {
              te.push(null);
              continue;
            }
          }
          if (de > 0) {
            let Ee = ae - 1;
            if (we === b.map[Ee]) {
              te.push(null);
              continue;
            }
          }
          te.push(k.nodeAt(we));
        }
        N.push(te);
      }
      return N;
    }
    function $e(k, b) {
      let N = [], O = v.get(k), { height: _, width: W } = O;
      for (let te = 0;te < _; te++) {
        let de = k.child(te), ae = [];
        for (let Ee = 0;Ee < W; Ee++) {
          let Le = b[te][Ee];
          if (!Le)
            continue;
          let Ue = O.map[te * O.width + Ee], lt = k.nodeAt(Ue);
          if (!lt)
            continue;
          let yt = lt.type.createChecked(Le.attrs, Le.content, Le.marks);
          ae.push(yt);
        }
        let we = de.type.createChecked(de.attrs, ae, de.marks);
        N.push(we);
      }
      return k.type.createChecked(k.attrs, N, k.marks);
    }
    function be(k, b, N, O) {
      let _ = b[0] > N[0] ? -1 : 1, W = k.splice(b[0], b.length), te = W.length % 2 === 0 ? 1 : 0, de;
      if (O === -1 && _ === 1)
        de = N[0] - 1;
      else if (O === 1 && _ === -1)
        de = N[N.length - 1] - te + 1;
      else
        de = _ === -1 ? N[0] : N[N.length - 1] - te;
      return k.splice(de, 0, ...W), k;
    }
    function X(k) {
      return k instanceof me;
    }
    function oe(k) {
      return Z((b) => b.type.spec.tableRole === "table", k);
    }
    function ie(k, b, N) {
      var O, _;
      if (b == null && N == null && X(k))
        return [k.$anchorCell, k.$headCell];
      let W = (O = b !== null && b !== void 0 ? b : N) !== null && O !== void 0 ? O : k.anchor, te = (_ = N !== null && N !== void 0 ? N : b) !== null && _ !== void 0 ? _ : k.head, de = k.$head.doc, ae = re(de, W), we = re(de, te);
      if (ae && we && Oe(ae, we))
        return [ae, we];
      return null;
    }
    function re(k, b) {
      let N = k.resolve(b);
      return Q(N) || He(N);
    }
    function Z(k, b) {
      for (let N = b.depth;N >= 0; N -= 1) {
        let O = b.node(N);
        if (k(O))
          return {
            node: O,
            pos: N === 0 ? 0 : b.before(N),
            start: b.start(N),
            depth: N
          };
      }
      return null;
    }
    function K(k, b) {
      let N = oe(b.$from);
      if (!N)
        return;
      let O = v.get(N.node);
      if (k < 0 || k > O.width - 1)
        return;
      return O.cellsInRect({
        left: k,
        right: k + 1,
        top: 0,
        bottom: O.height
      }).map((_) => {
        let W = N.node.nodeAt(_), te = _ + N.start;
        return {
          pos: te,
          start: te + 1,
          node: W,
          depth: N.depth + 2
        };
      });
    }
    function se(k, b) {
      let N = oe(b.$from);
      if (!N)
        return;
      let O = v.get(N.node);
      if (k < 0 || k > O.height - 1)
        return;
      return O.cellsInRect({
        left: 0,
        right: O.width,
        top: k,
        bottom: k + 1
      }).map((_) => {
        let W = N.node.nodeAt(_), te = _ + N.start;
        return {
          pos: te,
          start: te + 1,
          node: W,
          depth: N.depth + 2
        };
      });
    }
    function ze(k, b, N = b) {
      let O = b, _ = N;
      for (let Ee = b;Ee >= 0; Ee--) {
        let Le = K(Ee, k.selection);
        if (Le)
          Le.forEach((Ue) => {
            let lt = Ue.node.attrs.colspan + Ee - 1;
            if (lt >= O)
              O = Ee;
            if (lt > _)
              _ = lt;
          });
      }
      for (let Ee = b;Ee <= _; Ee++) {
        let Le = K(Ee, k.selection);
        if (Le)
          Le.forEach((Ue) => {
            let lt = Ue.node.attrs.colspan + Ee - 1;
            if (Ue.node.attrs.colspan > 1 && lt > _)
              _ = lt;
          });
      }
      let W = [];
      for (let Ee = O;Ee <= _; Ee++) {
        let Le = K(Ee, k.selection);
        if (Le && Le.length > 0)
          W.push(Ee);
      }
      O = W[0], _ = W[W.length - 1];
      let te = K(O, k.selection), de = se(0, k.selection);
      if (!te || !de)
        return;
      let ae = k.doc.resolve(te[te.length - 1].pos), we;
      for (let Ee = _;Ee >= O; Ee--) {
        let Le = K(Ee, k.selection);
        if (Le && Le.length > 0) {
          for (let Ue = de.length - 1;Ue >= 0; Ue--)
            if (de[Ue].pos === Le[0].pos) {
              we = Le[0];
              break;
            }
          if (we)
            break;
        }
      }
      if (!we)
        return;
      return {
        $anchor: ae,
        $head: k.doc.resolve(we.pos),
        indexes: W
      };
    }
    function Pe(k, b, N = b) {
      let O = b, _ = N;
      for (let Ee = b;Ee >= 0; Ee--) {
        let Le = se(Ee, k.selection);
        if (Le)
          Le.forEach((Ue) => {
            let lt = Ue.node.attrs.rowspan + Ee - 1;
            if (lt >= O)
              O = Ee;
            if (lt > _)
              _ = lt;
          });
      }
      for (let Ee = b;Ee <= _; Ee++) {
        let Le = se(Ee, k.selection);
        if (Le)
          Le.forEach((Ue) => {
            let lt = Ue.node.attrs.rowspan + Ee - 1;
            if (Ue.node.attrs.rowspan > 1 && lt > _)
              _ = lt;
          });
      }
      let W = [];
      for (let Ee = O;Ee <= _; Ee++) {
        let Le = se(Ee, k.selection);
        if (Le && Le.length > 0)
          W.push(Ee);
      }
      O = W[0], _ = W[W.length - 1];
      let te = se(O, k.selection), de = K(0, k.selection);
      if (!te || !de)
        return;
      let ae = k.doc.resolve(te[te.length - 1].pos), we;
      for (let Ee = _;Ee >= O; Ee--) {
        let Le = se(Ee, k.selection);
        if (Le && Le.length > 0) {
          for (let Ue = de.length - 1;Ue >= 0; Ue--)
            if (de[Ue].pos === Le[0].pos) {
              we = Le[0];
              break;
            }
          if (we)
            break;
        }
      }
      if (!we)
        return;
      return {
        $anchor: ae,
        $head: k.doc.resolve(we.pos),
        indexes: W
      };
    }
    function De(k) {
      return k[0].map((b, N) => k.map((O) => O[N]));
    }
    function Ge(k) {
      var b, N;
      let { tr: O, originIndex: _, targetIndex: W, select: te, pos: de } = k, ae = oe(O.doc.resolve(de));
      if (!ae)
        return !1;
      let we = (b = ze(O, _)) === null || b === void 0 ? void 0 : b.indexes, Ee = (N = ze(O, W)) === null || N === void 0 ? void 0 : N.indexes;
      if (!we || !Ee)
        return !1;
      if (we.includes(W))
        return !1;
      let Le = st(ae.node, we, Ee, 0);
      if (O.replaceWith(ae.pos, ae.pos + ae.node.nodeSize, Le), !te)
        return !0;
      let Ue = v.get(Le), lt = ae.start, yt = W, jt = Ue.positionAt(Ue.height - 1, yt, Le), Ft = O.doc.resolve(lt + jt), Xt = Ue.positionAt(0, yt, Le), gn = O.doc.resolve(lt + Xt);
      return O.setSelection(me.colSelection(Ft, gn)), !0;
    }
    function st(k, b, N, O) {
      let _ = De(ke(k));
      return _ = be(_, b, N, O), _ = De(_), $e(k, _);
    }
    function it(k) {
      var b, N;
      let { tr: O, originIndex: _, targetIndex: W, select: te, pos: de } = k, ae = oe(O.doc.resolve(de));
      if (!ae)
        return !1;
      let we = (b = Pe(O, _)) === null || b === void 0 ? void 0 : b.indexes, Ee = (N = Pe(O, W)) === null || N === void 0 ? void 0 : N.indexes;
      if (!we || !Ee)
        return !1;
      if (we.includes(W))
        return !1;
      let Le = Mt(ae.node, we, Ee, 0);
      if (O.replaceWith(ae.pos, ae.pos + ae.node.nodeSize, Le), !te)
        return !0;
      let Ue = v.get(Le), lt = ae.start, yt = W, jt = Ue.positionAt(yt, Ue.width - 1, Le), Ft = O.doc.resolve(lt + jt), Xt = Ue.positionAt(yt, 0, Le), gn = O.doc.resolve(lt + Xt);
      return O.setSelection(me.rowSelection(Ft, gn)), !0;
    }
    function Mt(k, b, N, O) {
      let _ = ke(k);
      return _ = be(_, b, N, O), $e(k, _);
    }
    function gt(k) {
      let b = k.selection, N = Qe(k), O = N.node(-1), _ = N.start(-1), W = v.get(O);
      return {
        ...b instanceof me ? W.rectBetween(b.$anchorCell.pos - _, b.$headCell.pos - _) : W.findCell(N.pos - _),
        tableStart: _,
        map: W,
        table: O
      };
    }
    function Et(k, { map: b, tableStart: N, table: O }, _) {
      let W = _ > 0 ? -1 : 0;
      if (ye(b, O, _ + W))
        W = _ == 0 || _ == b.width ? null : 0;
      for (let te = 0;te < b.height; te++) {
        let de = te * b.width + _;
        if (_ > 0 && _ < b.width && b.map[de - 1] == b.map[de]) {
          let ae = b.map[de], we = O.nodeAt(ae);
          k.setNodeMarkup(k.mapping.map(N + ae), null, xe(we.attrs, _ - b.colCount(ae))), te += we.attrs.rowspan - 1;
        } else {
          let ae = W == null ? F(O.type.schema).cell : O.nodeAt(b.map[de + W]).type, we = b.positionAt(te, _, O);
          k.insert(k.mapping.map(N + we), ae.createAndFill());
        }
      }
      return k;
    }
    function _e(k, b) {
      if (!Ce(k))
        return !1;
      if (b) {
        let N = gt(k);
        b(Et(k.tr, N, N.left));
      }
      return !0;
    }
    function Ae(k, b) {
      if (!Ce(k))
        return !1;
      if (b) {
        let N = gt(k);
        b(Et(k.tr, N, N.right));
      }
      return !0;
    }
    function Xe(k, { map: b, table: N, tableStart: O }, _) {
      let W = k.mapping.maps.length;
      for (let te = 0;te < b.height; ) {
        let de = te * b.width + _, ae = b.map[de], we = N.nodeAt(ae), Ee = we.attrs;
        if (_ > 0 && b.map[de - 1] == ae || _ < b.width - 1 && b.map[de + 1] == ae)
          k.setNodeMarkup(k.mapping.slice(W).map(O + ae), null, pe(Ee, _ - b.colCount(ae)));
        else {
          let Le = k.mapping.slice(W).map(O + ae);
          k.delete(Le, Le + we.nodeSize);
        }
        te += Ee.rowspan;
      }
    }
    function Nt(k, b) {
      if (!Ce(k))
        return !1;
      if (b) {
        let N = gt(k), O = k.tr;
        if (N.left == 0 && N.right == N.map.width)
          return !1;
        for (let _ = N.right - 1;; _--) {
          if (Xe(O, N, _), _ == N.left)
            break;
          let W = N.tableStart ? O.doc.nodeAt(N.tableStart - 1) : O.doc;
          if (!W)
            throw RangeError("No table found");
          N.table = W, N.map = v.get(W);
        }
        b(O);
      }
      return !0;
    }
    function kt(k, b, N) {
      var O;
      let _ = F(b.type.schema).header_cell;
      for (let W = 0;W < k.width; W++)
        if (((O = b.nodeAt(k.map[W + N * k.width])) === null || O === void 0 ? void 0 : O.type) != _)
          return !1;
      return !0;
    }
    function bt(k, { map: b, tableStart: N, table: O }, _) {
      let W = N;
      for (let we = 0;we < _; we++)
        W += O.child(we).nodeSize;
      let te = [], de = _ > 0 ? -1 : 0;
      if (kt(b, O, _ + de))
        de = _ == 0 || _ == b.height ? null : 0;
      for (let we = 0, Ee = b.width * _;we < b.width; we++, Ee++)
        if (_ > 0 && _ < b.height && b.map[Ee] == b.map[Ee - b.width]) {
          let Le = b.map[Ee], Ue = O.nodeAt(Le).attrs;
          k.setNodeMarkup(N + Le, null, {
            ...Ue,
            rowspan: Ue.rowspan + 1
          }), we += Ue.colspan - 1;
        } else {
          var ae;
          let Le = de == null ? F(O.type.schema).cell : (ae = O.nodeAt(b.map[Ee + de * b.width])) === null || ae === void 0 ? void 0 : ae.type, Ue = Le === null || Le === void 0 ? void 0 : Le.createAndFill();
          if (Ue)
            te.push(Ue);
        }
      return k.insert(W, F(O.type.schema).row.create(null, te)), k;
    }
    function Bt(k, b) {
      if (!Ce(k))
        return !1;
      if (b) {
        let N = gt(k);
        b(bt(k.tr, N, N.top));
      }
      return !0;
    }
    function Ct(k, b) {
      if (!Ce(k))
        return !1;
      if (b) {
        let N = gt(k);
        b(bt(k.tr, N, N.bottom));
      }
      return !0;
    }
    function Jt(k, { map: b, table: N, tableStart: O }, _) {
      let W = 0;
      for (let we = 0;we < _; we++)
        W += N.child(we).nodeSize;
      let te = W + N.child(_).nodeSize, de = k.mapping.maps.length;
      k.delete(W + O, te + O);
      let ae = /* @__PURE__ */ new Set;
      for (let we = 0, Ee = _ * b.width;we < b.width; we++, Ee++) {
        let Le = b.map[Ee];
        if (ae.has(Le))
          continue;
        if (ae.add(Le), _ > 0 && Le == b.map[Ee - b.width]) {
          let Ue = N.nodeAt(Le).attrs;
          k.setNodeMarkup(k.mapping.slice(de).map(Le + O), null, {
            ...Ue,
            rowspan: Ue.rowspan - 1
          }), we += Ue.colspan - 1;
        } else if (_ < b.height && Le == b.map[Ee + b.width]) {
          let Ue = N.nodeAt(Le), lt = Ue.attrs, yt = Ue.type.create({
            ...lt,
            rowspan: Ue.attrs.rowspan - 1
          }, Ue.content), jt = b.positionAt(_ + 1, we, N);
          k.insert(k.mapping.slice(de).map(O + jt), yt), we += lt.colspan - 1;
        }
      }
    }
    function qt(k, b) {
      if (!Ce(k))
        return !1;
      if (b) {
        let N = gt(k), O = k.tr;
        if (N.top == 0 && N.bottom == N.map.height)
          return !1;
        for (let _ = N.bottom - 1;; _--) {
          if (Jt(O, N, _), _ == N.top)
            break;
          let W = N.tableStart ? O.doc.nodeAt(N.tableStart - 1) : O.doc;
          if (!W)
            throw RangeError("No table found");
          N.table = W, N.map = v.get(N.table);
        }
        b(O);
      }
      return !0;
    }
    function Wt(k) {
      let b = k.content;
      return b.childCount == 1 && b.child(0).isTextblock && b.child(0).childCount == 0;
    }
    function Qt({ width: k, height: b, map: N }, O) {
      let _ = O.top * k + O.left, W = _, te = (O.bottom - 1) * k + O.left, de = _ + (O.right - O.left - 1);
      for (let ae = O.top;ae < O.bottom; ae++) {
        if (O.left > 0 && N[W] == N[W - 1] || O.right < k && N[de] == N[de + 1])
          return !0;
        W += k, de += k;
      }
      for (let ae = O.left;ae < O.right; ae++) {
        if (O.top > 0 && N[_] == N[_ - k] || O.bottom < b && N[te] == N[te + k])
          return !0;
        _++, te++;
      }
      return !1;
    }
    function Dt(k, b) {
      let N = k.selection;
      if (!(N instanceof me) || N.$anchorCell.pos == N.$headCell.pos)
        return !1;
      let O = gt(k), { map: _ } = O;
      if (Qt(_, O))
        return !1;
      if (b) {
        let W = k.tr, te = {}, de = s.Fragment.empty, ae, we;
        for (let Ee = O.top;Ee < O.bottom; Ee++)
          for (let Le = O.left;Le < O.right; Le++) {
            let Ue = _.map[Ee * _.width + Le], lt = O.table.nodeAt(Ue);
            if (te[Ue] || !lt)
              continue;
            if (te[Ue] = !0, ae == null)
              ae = Ue, we = lt;
            else {
              if (!Wt(lt))
                de = de.append(lt.content);
              let yt = W.mapping.map(Ue + O.tableStart);
              W.delete(yt, yt + lt.nodeSize);
            }
          }
        if (ae == null || we == null)
          return !0;
        if (W.setNodeMarkup(ae + O.tableStart, null, {
          ...xe(we.attrs, we.attrs.colspan, O.right - O.left - we.attrs.colspan),
          rowspan: O.bottom - O.top
        }), de.size > 0) {
          let Ee = ae + 1 + we.content.size, Le = Wt(we) ? ae + 1 : Ee;
          W.replaceWith(Le + O.tableStart, Ee + O.tableStart, de);
        }
        W.setSelection(new me(W.doc.resolve(ae + O.tableStart))), b(W);
      }
      return !0;
    }
    function Rt(k, b) {
      let N = F(k.schema);
      return Ut(({ node: O }) => N[O.type.spec.tableRole])(k, b);
    }
    function Ut(k) {
      return (b, N) => {
        let O = b.selection, _, W;
        if (!(O instanceof me)) {
          var te;
          if (_ = le(O.$from), !_)
            return !1;
          W = (te = Q(O.$from)) === null || te === void 0 ? void 0 : te.pos;
        } else {
          if (O.$anchorCell.pos != O.$headCell.pos)
            return !1;
          _ = O.$anchorCell.nodeAfter, W = O.$anchorCell.pos;
        }
        if (_ == null || W == null)
          return !1;
        if (_.attrs.colspan == 1 && _.attrs.rowspan == 1)
          return !1;
        if (N) {
          let de = _.attrs, ae = [], we = de.colwidth;
          if (de.rowspan > 1)
            de = {
              ...de,
              rowspan: 1
            };
          if (de.colspan > 1)
            de = {
              ...de,
              colspan: 1
            };
          let Ee = gt(b), Le = b.tr;
          for (let lt = 0;lt < Ee.right - Ee.left; lt++)
            ae.push(we ? {
              ...de,
              colwidth: we && we[lt] ? [we[lt]] : null
            } : de);
          let Ue;
          for (let lt = Ee.top;lt < Ee.bottom; lt++) {
            let yt = Ee.map.positionAt(lt, Ee.left, Ee.table);
            if (lt == Ee.top)
              yt += _.nodeSize;
            for (let jt = Ee.left, Ft = 0;jt < Ee.right; jt++, Ft++) {
              if (jt == Ee.left && lt == Ee.top)
                continue;
              Le.insert(Ue = Le.mapping.map(yt + Ee.tableStart, 1), k({
                node: _,
                row: lt,
                col: jt
              }).createAndFill(ae[Ft]));
            }
          }
          if (Le.setNodeMarkup(W, k({
            node: _,
            row: Ee.top,
            col: Ee.left
          }), ae[0]), O instanceof me)
            Le.setSelection(new me(Le.doc.resolve(O.$anchorCell.pos), Ue ? Le.doc.resolve(Ue) : void 0));
          N(Le);
        }
        return !0;
      };
    }
    function pn(k, b) {
      return function(N, O) {
        if (!Ce(N))
          return !1;
        let _ = Qe(N);
        if (_.nodeAfter.attrs[k] === b)
          return !1;
        if (O) {
          let W = N.tr;
          if (N.selection instanceof me)
            N.selection.forEachCell((te, de) => {
              if (te.attrs[k] !== b)
                W.setNodeMarkup(de, null, {
                  ...te.attrs,
                  [k]: b
                });
            });
          else
            W.setNodeMarkup(_.pos, null, {
              ..._.nodeAfter.attrs,
              [k]: b
            });
          O(W);
        }
        return !0;
      };
    }
    function An(k) {
      return function(b, N) {
        if (!Ce(b))
          return !1;
        if (N) {
          let O = F(b.schema), _ = gt(b), W = b.tr, te = _.map.cellsInRect(k == "column" ? {
            left: _.left,
            top: 0,
            right: _.right,
            bottom: _.map.height
          } : k == "row" ? {
            left: 0,
            top: _.top,
            right: _.map.width,
            bottom: _.bottom
          } : _), de = te.map((ae) => _.table.nodeAt(ae));
          for (let ae = 0;ae < te.length; ae++)
            if (de[ae].type == O.header_cell)
              W.setNodeMarkup(_.tableStart + te[ae], O.cell, de[ae].attrs);
          if (W.steps.length === 0)
            for (let ae = 0;ae < te.length; ae++)
              W.setNodeMarkup(_.tableStart + te[ae], O.header_cell, de[ae].attrs);
          N(W);
        }
        return !0;
      };
    }
    function kr(k, b, N) {
      let O = b.map.cellsInRect({
        left: 0,
        top: 0,
        right: k == "row" ? b.map.width : 1,
        bottom: k == "column" ? b.map.height : 1
      });
      for (let _ = 0;_ < O.length; _++) {
        let W = b.table.nodeAt(O[_]);
        if (W && W.type !== N.header_cell)
          return !1;
      }
      return !0;
    }
    function jn(k, b) {
      if (b = b || { useDeprecatedLogic: !1 }, b.useDeprecatedLogic)
        return An(k);
      return function(N, O) {
        if (!Ce(N))
          return !1;
        if (O) {
          let _ = F(N.schema), W = gt(N), te = N.tr, de = kr("row", W, _), ae = kr("column", W, _), we = (k === "column" ? de : k === "row" ? ae : !1) ? 1 : 0, Ee = k == "column" ? {
            left: 0,
            top: we,
            right: 1,
            bottom: W.map.height
          } : k == "row" ? {
            left: we,
            top: 0,
            right: W.map.width,
            bottom: 1
          } : W, Le = k == "column" ? ae ? _.cell : _.header_cell : k == "row" ? de ? _.cell : _.header_cell : _.cell;
          W.map.cellsInRect(Ee).forEach((Ue) => {
            let lt = Ue + W.tableStart, yt = te.doc.nodeAt(lt);
            if (yt)
              te.setNodeMarkup(lt, Le, yt.attrs);
          }), O(te);
        }
        return !0;
      };
    }
    let Qn = jn("row", { useDeprecatedLogic: !0 }), qn = jn("column", { useDeprecatedLogic: !0 }), zn = jn("cell", { useDeprecatedLogic: !0 });
    function mn(k, b) {
      if (b < 0) {
        let N = k.nodeBefore;
        if (N)
          return k.pos - N.nodeSize;
        for (let O = k.index(-1) - 1, _ = k.before();O >= 0; O--) {
          let W = k.node(-1).child(O), te = W.lastChild;
          if (te)
            return _ - 1 - te.nodeSize;
          _ -= W.nodeSize;
        }
      } else {
        if (k.index() < k.parent.childCount - 1)
          return k.pos + k.nodeAfter.nodeSize;
        let N = k.node(-1);
        for (let O = k.indexAfter(-1), _ = k.after();O < N.childCount; O++) {
          let W = N.child(O);
          if (W.childCount)
            return _ + 1;
          _ += W.nodeSize;
        }
      }
      return null;
    }
    function G(k) {
      return function(b, N) {
        if (!Ce(b))
          return !1;
        let O = mn(Qe(b), k);
        if (O == null)
          return !1;
        if (N) {
          let _ = b.doc.resolve(O);
          N(b.tr.setSelection(r.TextSelection.between(_, We(_))).scrollIntoView());
        }
        return !0;
      };
    }
    function U(k, b) {
      let N = k.selection.$anchor;
      for (let O = N.depth;O > 0; O--)
        if (N.node(O).type.spec.tableRole == "table") {
          if (b)
            b(k.tr.delete(N.before(O), N.after(O)).scrollIntoView());
          return !0;
        }
      return !1;
    }
    function A(k, b) {
      let N = k.selection;
      if (!(N instanceof me))
        return !1;
      if (b) {
        let O = k.tr, _ = F(k.schema).cell.createAndFill().content;
        if (N.forEachCell((W, te) => {
          if (!W.content.eq(_))
            O.replace(O.mapping.map(te + 1), O.mapping.map(te + W.nodeSize - 1), new s.Slice(_, 0, 0));
        }), O.docChanged)
          b(O);
      }
      return !0;
    }
    function C(k) {
      return (b, N) => {
        let { from: O, to: _, select: W = !0, pos: te = b.selection.from } = k, de = b.tr;
        if (it({
          tr: de,
          originIndex: O,
          targetIndex: _,
          select: W,
          pos: te
        }))
          return N === null || N === void 0 || N(de), !0;
        return !1;
      };
    }
    function D(k) {
      return (b, N) => {
        let { from: O, to: _, select: W = !0, pos: te = b.selection.from } = k, de = b.tr;
        if (Ge({
          tr: de,
          originIndex: O,
          targetIndex: _,
          select: W,
          pos: te
        }))
          return N === null || N === void 0 || N(de), !0;
        return !1;
      };
    }
    function z(k) {
      if (k.size === 0)
        return null;
      let { content: b, openStart: N, openEnd: O } = k;
      while (b.childCount == 1 && (N > 0 && O > 0 || b.child(0).type.spec.tableRole == "table"))
        N--, O--, b = b.child(0).content;
      let _ = b.child(0), W = _.type.spec.tableRole, te = _.type.schema, de = [];
      if (W == "row")
        for (let ae = 0;ae < b.childCount; ae++) {
          let we = b.child(ae).content, Ee = ae ? 0 : Math.max(0, N - 1), Le = ae < b.childCount - 1 ? 0 : Math.max(0, O - 1);
          if (Ee || Le)
            we = je(F(te).row, new s.Slice(we, Ee, Le)).content;
          de.push(we);
        }
      else if (W == "cell" || W == "header_cell")
        de.push(N || O ? je(F(te).row, new s.Slice(b, N, O)).content : b);
      else
        return null;
      return fe(te, de);
    }
    function fe(k, b) {
      let N = [];
      for (let _ = 0;_ < b.length; _++) {
        let W = b[_];
        for (let te = W.childCount - 1;te >= 0; te--) {
          let { rowspan: de, colspan: ae } = W.child(te).attrs;
          for (let we = _;we < _ + de; we++)
            N[we] = (N[we] || 0) + ae;
        }
      }
      let O = 0;
      for (let _ = 0;_ < N.length; _++)
        O = Math.max(O, N[_]);
      for (let _ = 0;_ < N.length; _++) {
        if (_ >= b.length)
          b.push(s.Fragment.empty);
        if (N[_] < O) {
          let W = F(k).cell.createAndFill(), te = [];
          for (let de = N[_];de < O; de++)
            te.push(W);
          b[_] = b[_].append(s.Fragment.from(te));
        }
      }
      return {
        height: b.length,
        width: O,
        rows: b
      };
    }
    function je(k, b) {
      let N = k.createAndFill();
      return new d.Transform(N).replace(0, N.content.size, b).doc;
    }
    function Ye({ width: k, height: b, rows: N }, O, _) {
      if (k != O) {
        let W = [], te = [];
        for (let de = 0;de < N.length; de++) {
          let ae = N[de], we = [];
          for (let Ee = W[de] || 0, Le = 0;Ee < O; Le++) {
            let Ue = ae.child(Le % ae.childCount);
            if (Ee + Ue.attrs.colspan > O)
              Ue = Ue.type.createChecked(pe(Ue.attrs, Ue.attrs.colspan, Ee + Ue.attrs.colspan - O), Ue.content);
            we.push(Ue), Ee += Ue.attrs.colspan;
            for (let lt = 1;lt < Ue.attrs.rowspan; lt++)
              W[de + lt] = (W[de + lt] || 0) + Ue.attrs.colspan;
          }
          te.push(s.Fragment.from(we));
        }
        N = te, k = O;
      }
      if (b != _) {
        let W = [];
        for (let te = 0, de = 0;te < _; te++, de++) {
          let ae = [], we = N[de % b];
          for (let Ee = 0;Ee < we.childCount; Ee++) {
            let Le = we.child(Ee);
            if (te + Le.attrs.rowspan > _)
              Le = Le.type.create({
                ...Le.attrs,
                rowspan: Math.max(1, _ - Le.attrs.rowspan)
              }, Le.content);
            ae.push(Le);
          }
          W.push(s.Fragment.from(ae));
        }
        N = W, b = _;
      }
      return {
        width: k,
        height: b,
        rows: N
      };
    }
    function tt(k, b, N, O, _, W, te) {
      let de = k.doc.type.schema, ae = F(de), we, Ee;
      if (_ > b.width)
        for (let Le = 0, Ue = 0;Le < b.height; Le++) {
          let lt = N.child(Le);
          Ue += lt.nodeSize;
          let yt = [], jt;
          if (lt.lastChild == null || lt.lastChild.type == ae.cell)
            jt = we || (we = ae.cell.createAndFill());
          else
            jt = Ee || (Ee = ae.header_cell.createAndFill());
          for (let Ft = b.width;Ft < _; Ft++)
            yt.push(jt);
          k.insert(k.mapping.slice(te).map(Ue - 1 + O), yt);
        }
      if (W > b.height) {
        let Le = [];
        for (let yt = 0, jt = (b.height - 1) * b.width;yt < Math.max(b.width, _); yt++) {
          let Ft = yt >= b.width ? !1 : N.nodeAt(b.map[jt + yt]).type == ae.header_cell;
          Le.push(Ft ? Ee || (Ee = ae.header_cell.createAndFill()) : we || (we = ae.cell.createAndFill()));
        }
        let Ue = ae.row.create(null, s.Fragment.from(Le)), lt = [];
        for (let yt = b.height;yt < W; yt++)
          lt.push(Ue);
        k.insert(k.mapping.slice(te).map(O + N.nodeSize - 2), lt);
      }
      return !!(we || Ee);
    }
    function dt(k, b, N, O, _, W, te, de) {
      if (te == 0 || te == b.height)
        return !1;
      let ae = !1;
      for (let we = _;we < W; we++) {
        let Ee = te * b.width + we, Le = b.map[Ee];
        if (b.map[Ee - b.width] == Le) {
          ae = !0;
          let Ue = N.nodeAt(Le), { top: lt, left: yt } = b.findCell(Le);
          k.setNodeMarkup(k.mapping.slice(de).map(Le + O), null, {
            ...Ue.attrs,
            rowspan: te - lt
          }), k.insert(k.mapping.slice(de).map(b.positionAt(te, yt, N)), Ue.type.createAndFill({
            ...Ue.attrs,
            rowspan: lt + Ue.attrs.rowspan - te
          })), we += Ue.attrs.colspan - 1;
        }
      }
      return ae;
    }
    function xt(k, b, N, O, _, W, te, de) {
      if (te == 0 || te == b.width)
        return !1;
      let ae = !1;
      for (let we = _;we < W; we++) {
        let Ee = we * b.width + te, Le = b.map[Ee];
        if (b.map[Ee - 1] == Le) {
          ae = !0;
          let Ue = N.nodeAt(Le), lt = b.colCount(Le), yt = k.mapping.slice(de).map(Le + O);
          k.setNodeMarkup(yt, null, pe(Ue.attrs, te - lt, Ue.attrs.colspan - (te - lt))), k.insert(yt + Ue.nodeSize, Ue.type.createAndFill(pe(Ue.attrs, 0, te - lt))), we += Ue.attrs.rowspan - 1;
        }
      }
      return ae;
    }
    function ht(k, b, N, O, _) {
      let W = N ? k.doc.nodeAt(N - 1) : k.doc;
      if (!W)
        throw Error("No table found");
      let te = v.get(W), { top: de, left: ae } = O, we = ae + _.width, Ee = de + _.height, Le = k.tr, Ue = 0;
      function lt() {
        if (W = N ? Le.doc.nodeAt(N - 1) : Le.doc, !W)
          throw Error("No table found");
        te = v.get(W), Ue = Le.mapping.maps.length;
      }
      if (tt(Le, te, W, N, we, Ee, Ue))
        lt();
      if (dt(Le, te, W, N, ae, we, de, Ue))
        lt();
      if (dt(Le, te, W, N, ae, we, Ee, Ue))
        lt();
      if (xt(Le, te, W, N, de, Ee, ae, Ue))
        lt();
      if (xt(Le, te, W, N, de, Ee, we, Ue))
        lt();
      for (let yt = de;yt < Ee; yt++) {
        let jt = te.positionAt(yt, ae, W), Ft = te.positionAt(yt, we, W);
        Le.replace(Le.mapping.slice(Ue).map(jt + N), Le.mapping.slice(Ue).map(Ft + N), new s.Slice(_.rows[yt - de], 0, 0));
      }
      lt(), Le.setSelection(new me(Le.doc.resolve(N + te.positionAt(de, ae, W)), Le.doc.resolve(N + te.positionAt(Ee - 1, we - 1, W)))), b(Le);
    }
    let At = (0, h.keydownHandler)({
      ArrowLeft: wt("horiz", -1),
      ArrowRight: wt("horiz", 1),
      ArrowUp: wt("vert", -1),
      ArrowDown: wt("vert", 1),
      "Shift-ArrowLeft": Vt("horiz", -1),
      "Shift-ArrowRight": Vt("horiz", 1),
      "Shift-ArrowUp": Vt("vert", -1),
      "Shift-ArrowDown": Vt("vert", 1),
      Backspace: A,
      "Mod-Backspace": A,
      Delete: A,
      "Mod-Delete": A
    });
    function It(k, b, N) {
      if (N.eq(k.selection))
        return !1;
      if (b)
        b(k.tr.setSelection(N).scrollIntoView());
      return !0;
    }
    function wt(k, b) {
      return (N, O, _) => {
        if (!_)
          return !1;
        let W = N.selection;
        if (W instanceof me)
          return It(N, O, r.Selection.near(W.$headCell, b));
        if (k != "horiz" && !W.empty)
          return !1;
        let te = g(_, k, b);
        if (te == null)
          return !1;
        if (k == "horiz")
          return It(N, O, r.Selection.near(N.doc.resolve(W.head + b), b));
        else {
          let de = N.doc.resolve(te), ae = he(de, k, b), we;
          if (ae)
            we = r.Selection.near(ae, 1);
          else if (b < 0)
            we = r.Selection.near(N.doc.resolve(de.before(-1)), -1);
          else
            we = r.Selection.near(N.doc.resolve(de.after(-1)), 1);
          return It(N, O, we);
        }
      };
    }
    function Vt(k, b) {
      return (N, O, _) => {
        if (!_)
          return !1;
        let W = N.selection, te;
        if (W instanceof me)
          te = W;
        else {
          let ae = g(_, k, b);
          if (ae == null)
            return !1;
          te = new me(N.doc.resolve(ae));
        }
        let de = he(te.$headCell, k, b);
        if (!de)
          return !1;
        return It(N, O, new me(te.$anchorCell, de));
      };
    }
    function R(k, b) {
      let N = k.state.doc, O = Q(N.resolve(b));
      if (!O)
        return !1;
      return k.dispatch(k.state.tr.setSelection(new me(O))), !0;
    }
    function x(k, b, N) {
      if (!Ce(k.state))
        return !1;
      let O = z(N), _ = k.state.selection;
      if (_ instanceof me) {
        if (!O)
          O = {
            width: 1,
            height: 1,
            rows: [s.Fragment.from(je(F(k.state.schema).cell, N))]
          };
        let W = _.$anchorCell.node(-1), te = _.$anchorCell.start(-1), de = v.get(W).rectBetween(_.$anchorCell.pos - te, _.$headCell.pos - te);
        return O = Ye(O, de.right - de.left, de.bottom - de.top), ht(k.state, k.dispatch, te, de, O), !0;
      } else if (O) {
        let W = Qe(k.state), te = W.start(-1);
        return ht(k.state, k.dispatch, te, v.get(W.node(-1)).findCell(W.pos - te), O), !0;
      } else
        return !1;
    }
    function f(k, b) {
      var N;
      if (b.button != 0)
        return;
      if (b.ctrlKey || b.metaKey)
        return;
      let O = E(k, b.target), _;
      if (b.shiftKey && k.state.selection instanceof me)
        W(k.state.selection.$anchorCell, b), b.preventDefault();
      else if (b.shiftKey && O && (_ = Q(k.state.selection.$anchor)) != null && ((N = B(k, b)) === null || N === void 0 ? void 0 : N.pos) != _.pos)
        W(_, b), b.preventDefault();
      else if (!O)
        return;
      function W(ae, we) {
        let Ee = B(k, we), Le = H.getState(k.state) == null;
        if (!Ee || !Oe(ae, Ee))
          if (Le)
            Ee = ae;
          else
            return;
        let Ue = new me(ae, Ee);
        if (Le || !k.state.selection.eq(Ue)) {
          let lt = k.state.tr.setSelection(Ue);
          if (Le)
            lt.setMeta(H, ae.pos);
          k.dispatch(lt);
        }
      }
      function te() {
        if (k.root.removeEventListener("mouseup", te), k.root.removeEventListener("dragstart", te), k.root.removeEventListener("mousemove", de), H.getState(k.state) != null)
          k.dispatch(k.state.tr.setMeta(H, -1));
      }
      function de(ae) {
        let we = ae, Ee = H.getState(k.state), Le;
        if (Ee != null)
          Le = k.state.doc.resolve(Ee);
        else if (E(k, we.target) != O) {
          if (Le = B(k, b), !Le)
            return te();
        }
        if (Le)
          W(Le, we);
      }
      k.root.addEventListener("mouseup", te), k.root.addEventListener("dragstart", te), k.root.addEventListener("mousemove", de);
    }
    function g(k, b, N) {
      if (!(k.state.selection instanceof r.TextSelection))
        return null;
      let { $head: O } = k.state.selection;
      for (let _ = O.depth - 1;_ >= 0; _--) {
        let W = O.node(_);
        if ((N < 0 ? O.index(_) : O.indexAfter(_)) != (N < 0 ? 0 : W.childCount))
          return null;
        if (W.type.spec.tableRole == "cell" || W.type.spec.tableRole == "header_cell") {
          let te = O.before(_), de = b == "vert" ? N > 0 ? "down" : "up" : N > 0 ? "right" : "left";
          return k.endOfTextblock(de) ? te : null;
        }
      }
      return null;
    }
    function E(k, b) {
      for (;b && b != k.dom; b = b.parentNode)
        if (b.nodeName == "TD" || b.nodeName == "TH")
          return b;
      return null;
    }
    function B(k, b) {
      let N = k.posAtCoords({
        left: b.clientX,
        top: b.clientY
      });
      if (!N)
        return null;
      let { inside: O, pos: _ } = N;
      return O >= 0 && Q(k.state.doc.resolve(O)) || Q(k.state.doc.resolve(_));
    }
    var ee = class {
      constructor(k, b) {
        this.node = k, this.defaultCellMinWidth = b, this.dom = document.createElement("div"), this.dom.className = "tableWrapper", this.table = this.dom.appendChild(document.createElement("table")), this.table.style.setProperty("--default-cell-min-width", `${b}px`), this.colgroup = this.table.appendChild(document.createElement("colgroup")), ce(k, this.colgroup, this.table, b), this.contentDOM = this.table.appendChild(document.createElement("tbody"));
      }
      update(k) {
        if (k.type != this.node.type)
          return !1;
        return this.node = k, ce(k, this.colgroup, this.table, this.defaultCellMinWidth), !0;
      }
      ignoreMutation(k) {
        return k.type == "attributes" && (k.target == this.table || this.colgroup.contains(k.target));
      }
    };
    function ce(k, b, N, O, _, W) {
      let te = 0, de = !0, ae = b.firstChild, we = k.firstChild;
      if (!we)
        return;
      for (let Le = 0, Ue = 0;Le < we.childCount; Le++) {
        let { colspan: lt, colwidth: yt } = we.child(Le).attrs;
        for (let jt = 0;jt < lt; jt++, Ue++) {
          let Ft = _ == Ue ? W : yt && yt[jt], Xt = Ft ? Ft + "px" : "";
          if (te += Ft || O, !Ft)
            de = !1;
          if (!ae) {
            let gn = document.createElement("col");
            gn.style.width = Xt, b.appendChild(gn);
          } else {
            if (ae.style.width != Xt)
              ae.style.width = Xt;
            ae = ae.nextSibling;
          }
        }
      }
      while (ae) {
        var Ee;
        let Le = ae.nextSibling;
        (Ee = ae.parentNode) === null || Ee === void 0 || Ee.removeChild(ae), ae = Le;
      }
      if (de)
        N.style.width = te + "px", N.style.minWidth = "";
      else
        N.style.width = "", N.style.minWidth = te + "px";
    }
    let Te = new r.PluginKey("tableColumnResizing");
    function qe({ handleWidth: k = 5, cellMinWidth: b = 25, defaultCellMinWidth: N = 100, View: O = ee, lastColumnResizable: _ = !0 } = {}) {
      let W = new r.Plugin({
        key: Te,
        state: {
          init(te, de) {
            var ae;
            let we = (ae = W.spec) === null || ae === void 0 || (ae = ae.props) === null || ae === void 0 ? void 0 : ae.nodeViews, Ee = F(de.schema).table.name;
            if (O && we)
              we[Ee] = (Le, Ue) => new O(Le, N, Ue);
            return new rt(-1, !1);
          },
          apply(te, de) {
            return de.apply(te);
          }
        },
        props: {
          attributes: (te) => {
            let de = Te.getState(te);
            return de && de.activeHandle > -1 ? { class: "resize-cursor" } : {};
          },
          handleDOMEvents: {
            mousemove: (te, de) => {
              ot(te, de, k, _);
            },
            mouseleave: (te) => {
              pt(te);
            },
            mousedown: (te, de) => {
              Ot(te, de, b, N);
            }
          },
          decorations: (te) => {
            let de = Te.getState(te);
            if (de && de.activeHandle > -1)
              return aa(te, de.activeHandle);
          },
          nodeViews: {}
        }
      });
      return W;
    }
    var rt = class k {
      constructor(b, N) {
        this.activeHandle = b, this.dragging = N;
      }
      apply(b) {
        let N = this, O = b.getMeta(Te);
        if (O && O.setHandle != null)
          return new k(O.setHandle, !1);
        if (O && O.setDragging !== void 0)
          return new k(N.activeHandle, O.setDragging);
        if (N.activeHandle > -1 && b.docChanged) {
          let _ = b.mapping.map(N.activeHandle, -1);
          if (!Be(b.doc.resolve(_)))
            _ = -1;
          return new k(_, N.dragging);
        }
        return N;
      }
    };
    function ot(k, b, N, O) {
      if (!k.editable)
        return;
      let _ = Te.getState(k.state);
      if (!_)
        return;
      if (!_.dragging) {
        let W = cn(b.target), te = -1;
        if (W) {
          let { left: de, right: ae } = W.getBoundingClientRect();
          if (b.clientX - de <= N)
            te = Bn(k, b, "left", N);
          else if (ae - b.clientX <= N)
            te = Bn(k, b, "right", N);
        }
        if (te != _.activeHandle) {
          if (!O && te !== -1) {
            let de = k.state.doc.resolve(te), ae = de.node(-1), we = v.get(ae), Ee = de.start(-1);
            if (we.colCount(de.pos - Ee) + de.nodeAfter.attrs.colspan - 1 == we.width - 1)
              return;
          }
          eo(k, te);
        }
      }
    }
    function pt(k) {
      if (!k.editable)
        return;
      let b = Te.getState(k.state);
      if (b && b.activeHandle > -1 && !b.dragging)
        eo(k, -1);
    }
    function Ot(k, b, N, O) {
      var _;
      if (!k.editable)
        return !1;
      let W = (_ = k.dom.ownerDocument.defaultView) !== null && _ !== void 0 ? _ : window, te = Te.getState(k.state);
      if (!te || te.activeHandle == -1 || te.dragging)
        return !1;
      let de = k.state.doc.nodeAt(te.activeHandle), ae = Gt(k, te.activeHandle, de.attrs);
      k.dispatch(k.state.tr.setMeta(Te, { setDragging: {
        startX: b.clientX,
        startWidth: ae
      } }));
      function we(Le) {
        W.removeEventListener("mouseup", we), W.removeEventListener("mousemove", Ee);
        let Ue = Te.getState(k.state);
        if (Ue === null || Ue === void 0 ? void 0 : Ue.dragging)
          sa(k, Ue.activeHandle, Zn(Ue.dragging, Le, N)), k.dispatch(k.state.tr.setMeta(Te, { setDragging: null }));
      }
      function Ee(Le) {
        if (!Le.which)
          return we(Le);
        let Ue = Te.getState(k.state);
        if (!Ue)
          return;
        if (Ue.dragging) {
          let lt = Zn(Ue.dragging, Le, N);
          Ls(k, Ue.activeHandle, lt, O);
        }
      }
      return Ls(k, te.activeHandle, ae, O), W.addEventListener("mouseup", we), W.addEventListener("mousemove", Ee), b.preventDefault(), !0;
    }
    function Gt(k, b, { colspan: N, colwidth: O }) {
      let _ = O && O[O.length - 1];
      if (_)
        return _;
      let W = k.domAtPos(b), te = W.node.childNodes[W.offset].offsetWidth, de = N;
      if (O) {
        for (let ae = 0;ae < N; ae++)
          if (O[ae])
            te -= O[ae], de--;
      }
      return te / de;
    }
    function cn(k) {
      while (k && k.nodeName != "TD" && k.nodeName != "TH")
        k = k.classList && k.classList.contains("ProseMirror") ? null : k.parentNode;
      return k;
    }
    function Bn(k, b, N, O) {
      let _ = N == "right" ? -O : O, W = k.posAtCoords({
        left: b.clientX + _,
        top: b.clientY
      });
      if (!W)
        return -1;
      let { pos: te } = W, de = Q(k.state.doc.resolve(te));
      if (!de)
        return -1;
      if (N == "right")
        return de.pos;
      let ae = v.get(de.node(-1)), we = de.start(-1), Ee = ae.map.indexOf(de.pos - we);
      return Ee % ae.width == 0 ? -1 : we + ae.map[Ee - 1];
    }
    function Zn(k, b, N) {
      let O = b.clientX - k.startX;
      return Math.max(N, k.startWidth + O);
    }
    function eo(k, b) {
      k.dispatch(k.state.tr.setMeta(Te, { setHandle: b }));
    }
    function sa(k, b, N) {
      let O = k.state.doc.resolve(b), _ = O.node(-1), W = v.get(_), te = O.start(-1), de = W.colCount(O.pos - te) + O.nodeAfter.attrs.colspan - 1, ae = k.state.tr;
      for (let we = 0;we < W.height; we++) {
        let Ee = we * W.width + de;
        if (we && W.map[Ee] == W.map[Ee - W.width])
          continue;
        let Le = W.map[Ee], Ue = _.nodeAt(Le).attrs, lt = Ue.colspan == 1 ? 0 : de - W.colCount(Le);
        if (Ue.colwidth && Ue.colwidth[lt] == N)
          continue;
        let yt = Ue.colwidth ? Ue.colwidth.slice() : ia(Ue.colspan);
        yt[lt] = N, ae.setNodeMarkup(te + Le, null, {
          ...Ue,
          colwidth: yt
        });
      }
      if (ae.docChanged)
        k.dispatch(ae);
    }
    function Ls(k, b, N, O) {
      let _ = k.state.doc.resolve(b), W = _.node(-1), te = _.start(-1), de = v.get(W).colCount(_.pos - te) + _.nodeAfter.attrs.colspan - 1, ae = k.domAtPos(_.start(-1)).node;
      while (ae && ae.nodeName != "TABLE")
        ae = ae.parentNode;
      if (!ae)
        return;
      ce(W, ae.firstChild, ae, O, de, N);
    }
    function ia(k) {
      return Array(k).fill(0);
    }
    function aa(k, b) {
      let N = [], O = k.doc.resolve(b), _ = O.node(-1);
      if (!_)
        return c.DecorationSet.empty;
      let W = v.get(_), te = O.start(-1), de = W.colCount(O.pos - te) + O.nodeAfter.attrs.colspan - 1;
      for (let we = 0;we < W.height; we++) {
        let Ee = de + we * W.width;
        if ((de == W.width - 1 || W.map[Ee] != W.map[Ee + 1]) && (we == 0 || W.map[Ee] != W.map[Ee - W.width])) {
          var ae;
          let Le = W.map[Ee], Ue = te + Le + _.nodeAt(Le).nodeSize - 1, lt = document.createElement("div");
          if (lt.className = "column-resize-handle", (ae = Te.getState(k)) === null || ae === void 0 ? void 0 : ae.dragging)
            N.push(c.Decoration.node(te + Le, te + Le + _.nodeAt(Le).nodeSize, { class: "column-resize-dragging" }));
          N.push(c.Decoration.widget(Ue, lt));
        }
      }
      return c.DecorationSet.create(k.doc, N);
    }
    function zo({ allowTableNodeSelection: k = !1 } = {}) {
      return new r.Plugin({
        key: H,
        state: {
          init() {
            return null;
          },
          apply(b, N) {
            let O = b.getMeta(H);
            if (O != null)
              return O == -1 ? null : O;
            if (N == null || !b.docChanged)
              return N;
            let { deleted: _, pos: W } = b.mapping.mapResult(N);
            return _ ? null : W;
          }
        },
        props: {
          decorations: Ve,
          handleDOMEvents: { mousedown: f },
          createSelectionBetween(b) {
            return H.getState(b.state) != null ? b.state.selection : null;
          },
          handleTripleClick: R,
          handleKeyDown: At,
          handlePaste: x
        },
        appendTransaction(b, N, O) {
          return Me(O, Ke(O, N), k);
        }
      });
    }
    t.CellBookmark = et, t.CellSelection = me, t.ResizeState = rt, t.TableMap = v, t.TableView = ee, t.__clipCells = Ye, t.__insertCells = ht, t.__pastedCells = z, t.addColSpan = xe, t.addColumn = Et, t.addColumnAfter = Ae, t.addColumnBefore = _e, t.addRow = bt, t.addRowAfter = Ct, t.addRowBefore = Bt, t.cellAround = Q, t.cellNear = He, t.colCount = Ne, t.columnIsHeader = ye, t.columnResizing = qe, t.columnResizingPluginKey = Te, t.deleteCellSelection = A, t.deleteColumn = Nt, t.deleteRow = qt, t.deleteTable = U, t.findCell = ne, t.findCellPos = re, t.findCellRange = ie, t.findTable = oe, t.fixTables = Ke, t.fixTablesKey = Re, t.goToNextCell = G, t.handlePaste = x, t.inSameTable = Oe, t.isInTable = Ce, t.mergeCells = Dt, t.moveCellForward = We, t.moveTableColumn = D, t.moveTableRow = C, t.nextCell = he, t.pointsAtCell = Be, t.removeColSpan = pe, t.removeColumn = Xe, t.removeRow = Jt, t.rowIsHeader = kt, t.selectedRect = gt, t.selectionCell = Qe, t.setCellAttr = pn, t.splitCell = Rt, t.splitCellWithType = Ut, t.tableEditing = zo, t.tableEditingKey = H, t.tableNodeTypes = F, t.tableNodes = q, t.toggleHeader = jn, t.toggleHeaderCell = zn, t.toggleHeaderColumn = qn, t.toggleHeaderRow = Qn, t.updateColumnsOnResize = ce;
  };
  var Bf = Object.create(null), Wn = (e) => {
    let t = Bf[e];
    if (t)
      return t.exports;
    let n = xn[e];
    if (!n)
      throw Error(`prosemirror: ${e} is not in the vendored closure`);
    let r = { exports: {} };
    return Bf[e] = r, n.call(r.exports, r, r.exports, Wn), r.exports;
  }, ct = {
    get model() {
      return Wn("prosemirror-model");
    },
    get transform() {
      return Wn("prosemirror-transform");
    },
    get state() {
      return Wn("prosemirror-state");
    },
    get view() {
      return Wn("prosemirror-view");
    },
    get history() {
      return Wn("prosemirror-history");
    },
    get keymap() {
      return Wn("prosemirror-keymap");
    },
    get commands() {
      return Wn("prosemirror-commands");
    },
    get inputrules() {
      return Wn("prosemirror-inputrules");
    },
    get gapcursor() {
      return Wn("prosemirror-gapcursor");
    },
    get tables() {
      return Wn("prosemirror-tables");
    }
  };

  ar();

  ar();
  en();
  var { model: Lv } = ct, Hf = ["strong", "em", "strike", "code"], Pv = /^(?:https?|mailto):/i, zv = /(?:^|\s)language-(\S+)/, Bv = /\s/, Fv = 32, $v = ["iframe", "embed", "img", "svg", "video", "audio", "canvas", "template", "picture", "frame", "frameset", "math"], Vv = [...$v.map((e) => ({ tag: e, ignore: !0 })), { tag: "br", closeParent: !0, getAttrs: (e) => e.closest("pre") ? !1 : null }], ps = (e, t) => {
    let n = Number.parseInt(e, 10);
    return Number.isFinite(n) ? n : t;
  }, Wf = (e, t) => {
    let n = 0;
    for (let r = e.parentElement;r; r = r.parentElement)
      if (r.matches(t))
        n++;
    return n;
  }, jf = (e) => {
    let [t] = ts([{ type: "item", ...e, level: 0, runs: [] }]);
    return { ordered: t.ordered, marker: t.marker, number: t.number, task: t.task, due: t.due, level: Number.isInteger(e.level) && e.level > 0 ? e.level : 0 };
  }, Hv = (e) => {
    let t = e.dataset;
    return jf({ ordered: t.ordered === "true", marker: t.marker, number: ps(t.number, null), task: t.task, due: t.due, level: ps(t.level, 0) });
  }, Wv = (e) => {
    let t = e.parentElement, n = !!t && t.nodeName === "OL", r = null;
    if (n) {
      let c = ps(e.getAttribute("value"), null), h = [...t.children].filter((d) => d.nodeName === "LI").indexOf(e);
      r = c ?? ps(t.getAttribute("start"), 1) + Math.max(0, h);
    }
    let s = [...e.querySelectorAll("input[type=checkbox]")].find((c) => c.closest("li") === e);
    return jf({ ordered: n, marker: n ? "." : "-", number: r, task: s ? s.checked ? "done" : "open" : null, level: Wf(e, "ul, ol") - 1 });
  }, Ff = (e) => Math.min(Fv, Math.max(1, ps(e.dataset.depth, Wf(e, "blockquote") + 1))), jv = /* @__PURE__ */ new Map([
    ["left", "left"],
    ["center", "center"],
    ["right", "right"],
    ["end", "right"],
    ["-webkit-left", "left"],
    ["-webkit-center", "center"],
    ["-webkit-right", "right"]
  ]), Pl = (e) => jv.get(`${e.getAttribute("data-align") ?? (e.style.textAlign || e.getAttribute("align")) ?? ""}`.trim().toLowerCase()) ?? null, qv = (e) => ts([{ type: "code", info: e, code: "" }])[0].info, $f = (e, t, n) => {
    if (typeof e !== "string" || !(Pv.test(e) || n && !URL.canParse(e)))
      return !1;
    return { href: e, title: t.getAttribute("title"), auto: n ? t.hasAttribute("data-auto") : t.textContent === e };
  }, hs = (e) => ({ group: "block", ...e, attrs: { src: { default: null }, ...e.attrs } }), Si = (e) => hs({ content: "text*", ...e }), Vf = (e, t) => ({
    content: "text*",
    tableRole: t,
    isolating: !0,
    attrs: { colspan: { default: 1 }, rowspan: { default: 1 }, colwidth: { default: null }, align: { default: null } },
    parseDOM: [{ tag: e, getAttrs: (n) => ({ colspan: 1, rowspan: 1, colwidth: null, align: Pl(n) }) }],
    toDOM: (n) => [e, { "data-align": n.attrs.align }, 0]
  }), _t = new Lv.Schema({
    nodes: {
      doc: { content: "block+", attrs: { eol: { default: `
` } } },
      paragraph: Si({
        parseDOM: [{ tag: "p" }, ...Vv],
        toDOM: () => ["p", 0]
      }),
      heading: Si({
        attrs: { level: { default: 1 } },
        parseDOM: [1, 2, 3, 4, 5, 6].map((e) => ({ tag: `h${e}`, attrs: { level: e } })),
        toDOM: (e) => [`h${e.attrs.level}`, 0]
      }),
      item: Si({
        attrs: { ordered: { default: !1 }, marker: { default: "-" }, number: { default: null }, task: { default: null }, due: { default: null }, level: { default: 0 } },
        parseDOM: [
          { tag: "div.pm-item", getAttrs: Hv },
          { tag: "li", getAttrs: Wv },
          { tag: "li > p:first-of-type", skip: !0, priority: 60 }
        ],
        toDOM: (e) => {
          let t = e.attrs;
          return [
            "div",
            {
              class: "pm-item",
              "data-level": String(t.level),
              "data-ordered": String(t.ordered),
              "data-marker": t.marker,
              "data-number": t.number === null ? null : String(t.number),
              "data-task": t.task,
              "data-due": t.due
            },
            0
          ];
        }
      }),
      quote: Si({
        attrs: { depth: { default: 1 } },
        parseDOM: [
          { tag: "blockquote", getAttrs: (e) => ({ depth: Ff(e) }) },
          { tag: "blockquote > p:first-of-type", skip: !0, priority: 60 },
          { tag: "blockquote > p", priority: 55, getAttrs: (e) => ({ depth: Ff(e.parentElement) }) }
        ],
        toDOM: (e) => ["blockquote", { "data-depth": String(e.attrs.depth) }, 0]
      }),
      rule: hs({ parseDOM: [{ tag: "hr" }], toDOM: () => ["hr"] }),
      code_block: hs({
        content: "text*",
        marks: "",
        code: !0,
        defining: !0,
        attrs: { info: { default: "" } },
        parseDOM: [
          {
            tag: "pre",
            preserveWhitespace: "full",
            getAttrs: (e) => {
              let t = zv.exec(e.querySelector("code")?.className || "");
              return { info: qv(e.dataset.info ?? (t ? t[1] : "")) };
            }
          }
        ],
        toDOM: (e) => ["pre", { "data-info": e.attrs.info || null }, ["code", 0]]
      }),
      table: hs({
        content: "table_row+",
        tableRole: "table",
        isolating: !0,
        attrs: { delimiter: { default: null } },
        parseDOM: [{ tag: "table" }],
        toDOM: () => ["div", { class: "notes-table" }, ["table", ["tbody", 0]]]
      }),
      table_row: {
        content: "(table_cell | table_header)*",
        tableRole: "row",
        allowGapCursor: !1,
        attrs: { src: { default: null } },
        parseDOM: [{ tag: "tr" }],
        toDOM: () => ["tr", 0]
      },
      table_header: Vf("th", "header_cell"),
      table_cell: Vf("td", "cell"),
      image: hs({
        atom: !0,
        draggable: !1,
        attrs: { alt: { default: "" }, href: { default: "" }, title: { default: null } },
        parseDOM: [{ tag: "div.pm-image[data-image]", getAttrs: (e) => Er(e.getAttribute("data-image")) ? { href: e.getAttribute("data-image"), alt: "", title: null } : !1 }],
        toDOM: (e) => ["div", { class: "pm-image", "data-image": e.attrs.href }]
      }),
      text: { group: "inline" }
    },
    marks: {
      link: {
        attrs: { href: {}, title: { default: null }, auto: { default: !1 } },
        inclusive: !1,
        parseDOM: [
          { tag: "a[data-href]", getAttrs: (e) => $f(e.dataset.href, e, !0) },
          { tag: "a[href]", getAttrs: (e) => $f(e.getAttribute("href"), e, !1) }
        ],
        toDOM: (e) => ["a", { "data-href": e.attrs.href, title: e.attrs.title, "data-auto": e.attrs.auto ? "" : null }, 0]
      },
      strong: { parseDOM: [{ tag: "strong" }, { tag: "b", getAttrs: (e) => e.style.fontWeight !== "normal" && null }], toDOM: () => ["strong", 0] },
      em: { parseDOM: [{ tag: "em" }, { tag: "i" }], toDOM: () => ["em", 0] },
      strike: { parseDOM: [{ tag: "s" }, { tag: "del" }, { tag: "strike" }], toDOM: () => ["s", 0] },
      code: { code: !0, parseDOM: [{ tag: "code" }], toDOM: () => ["code", 0] }
    }
  }), qf = { paragraph: [], heading: ["level"], item: ["ordered", "marker", "number", "task", "due", "level"], quote: ["depth"], rule: [], code: ["info"], image: ["alt", "href", "title"] }, Kf = (e) => {
    let t = Hf.filter((n) => e.marks.includes(n)).map((n) => _t.marks[n].create());
    if (e.link)
      t.push(_t.marks.link.create({ href: e.link.href, title: e.link.title ?? null, auto: !!e.link.auto }));
    return _t.text(e.text, t);
  }, xi = (e) => typeof e === "string" ? e : null, Kv = (e) => _t.nodes.table.create({ src: xi(e.src), delimiter: xi(e.delimiter) }, e.rows.map((t, n) => _t.nodes.table_row.create({ src: xi(t.src) }, t.cells.map((r, s) => _t.nodes[n ? "table_cell" : "table_header"].create({ align: e.align[s] ?? null }, r.map(Kf)))))), Jv = (e) => {
    if (e.type === "table")
      return Kv(e);
    let t = { src: xi(e.src) };
    for (let n of qf[e.type])
      t[n] = e[n];
    if (e.type === "rule" || e.type === "image")
      return _t.nodes[e.type].create(t);
    if (e.type === "code")
      return _t.nodes.code_block.create(t, e.code ? _t.text(e.code) : null);
    return _t.nodes[e.type].create(t, e.runs.map(Kf));
  }, ms = ({ blocks: e, eol: t = `
` }) => _t.nodes.doc.create({ eol: t }, (e.length ? e : [{ type: "paragraph", runs: [] }]).map(Jv)), Uv = (e) => {
    let t = e.marks.find((n) => n.type.name === "link");
    return {
      text: e.text,
      marks: Hf.filter((n) => e.marks.some((r) => r.type.name === n)),
      link: t ? { href: t.attrs.href, title: t.attrs.title, auto: t.attrs.auto } : null
    };
  }, gs = (e) => {
    let t = [];
    return e.forEach((n) => t.push(Uv(n))), t;
  }, Gv = (e) => {
    let t = { type: "table", align: [], rows: [] };
    if (e.firstChild.forEach((n) => t.align.push(n.attrs.align)), e.forEach((n) => {
      let r = { cells: [] };
      if (n.forEach((s) => r.cells.push(gs(s))), typeof n.attrs.src === "string")
        r.src = n.attrs.src;
      t.rows.push(r);
    }), typeof e.attrs.delimiter === "string")
      t.delimiter = e.attrs.delimiter;
    if (typeof e.attrs.src === "string")
      t.src = e.attrs.src;
    return t;
  }, Xv = (e) => {
    if (e.type === _t.nodes.table)
      return Gv(e);
    let t = { type: e.type.name === "code_block" ? "code" : e.type.name };
    for (let n of qf[t.type])
      t[n] = e.attrs[n];
    if (t.type === "code")
      t.code = e.textContent;
    else if (t.type !== "rule" && t.type !== "image")
      t.runs = gs(e);
    if (typeof e.attrs.src === "string")
      t.src = e.attrs.src;
    return t;
  }, vs = (e) => {
    if (e.type !== _t.nodes.paragraph)
      return !1;
    let t = e.firstChild;
    return !t || Bv.test(t.text[0]) && Ga(gs(e));
  }, Oo = (e) => e.depth ? e.after(1) : e.pos, To = (e) => {
    let t = [];
    return e.forEach((n) => t.push(Xv(n))), ts(t);
  }, Jf = (e) => ({ blocks: To(e.content), eol: e.attrs.eol });

  ar();

  var { paragraph: Ci, table: zl, table_row: Yv, table_header: Bl, table_cell: Ei } = _t.nodes, Gf = (e) => e.type === Ei || e.type === Bl, pr = (e) => Gf(e.parent) ? e.before() : -1;

  class ys extends ct.state.TextSelection {
    replace(e, t = ct.model.Slice.empty) {
      let { $from: n, $to: r } = this, s = pr(n) < 0, c = pr(r) < 0, h = e.steps.length, d = s ? n.after(1) : n.before(1), p = c ? r.before(1) : r.after(1);
      if (c)
        e.delete(r.start(), r.pos);
      if (s || c)
        e.delete(d, p);
      else
        e.replace(d, p, t);
      if (s)
        e.delete(n.pos, n.end());
      let y = e.mapping.slice(h), v = s ? y.map(n.pos) : c ? y.map(r.start()) : y.map(p, 1);
      if ((s || c) && t.size) {
        let M = e.steps.length;
        e.replace(v, v, t), v = e.mapping.slice(M).map(v, 1);
      }
      e.setSelection(ct.state.Selection.near(e.doc.resolve(v), t.size ? -1 : 1));
    }
    replaceWith(e, t) {
      this.replace(e, new ct.model.Slice(ct.model.Fragment.from(t), 0, 0));
    }
  }
  var Qv = (e) => {
    let t = e.selection;
    if (!(t instanceof ct.state.TextSelection) || t.empty || t instanceof ys)
      return null;
    let { $anchor: n, $head: r } = t, s = pr(n), c = pr(r);
    if (s === c)
      return null;
    let { doc: h } = e;
    if (s >= 0 && c >= 0 && n.before(1) === r.before(1))
      return new ct.tables.CellSelection(h.resolve(s), h.resolve(c));
    let d = (p, y) => {
      if (pr(p) < 0)
        return p;
      let v = p.before(1);
      return h.resolve(y.pos < p.pos ? v + p.node(1).nodeSize - 3 : v + 3);
    };
    return new ys(d(n, r), d(r, n));
  }, ks = (e) => e.selection instanceof ys, Zv = (e) => {
    let t = e.selection;
    if (!(t instanceof ct.state.TextSelection) || t instanceof ys)
      return -1;
    let n = pr(t.$head);
    return n >= 0 && pr(t.$anchor) === n ? n : -1;
  }, En = (e) => ct.tables.isInTable(e) && !ks(e), Xf = () => {
    let { tableEditing: e, fixTables: t } = ct.tables, n = e(), r = n.spec.appendTransaction, s = null;
    return [
      new ct.state.Plugin({
        appendTransaction: (c, h, d) => {
          let p = Qv(d);
          return p ? d.tr.setSelection(p) : null;
        },
        props: {
          decorations(c) {
            let h = Zv(c);
            if (h < 0)
              return s = null, null;
            if (s?.at !== h || s.doc !== c.doc) {
              let { Decoration: d, DecorationSet: p } = ct.view;
              s = { at: h, doc: c.doc, set: p.create(c.doc, [d.node(h, h + c.doc.nodeAt(h).nodeSize, { class: "notes-cell-active" })]) };
            }
            return s.set;
          },
          handleKeyDown: ct.keymap.keydownHandler({
            ArrowUp: Uf(-1),
            ArrowDown: Uf(1),
            "Shift-ArrowLeft": Mi("horiz", -1),
            "Shift-ArrowRight": Mi("horiz", 1),
            "Shift-ArrowUp": Mi("vert", -1),
            "Shift-ArrowDown": Mi("vert", 1)
          })
        }
      }),
      new ct.state.Plugin({ ...n.spec, appendTransaction: (c, h, d) => ks(d) ? t(d, h) : r(c, h, d) })
    ];
  }, Yf = (e, t, n, r) => {
    let { selection: s } = e;
    if (!(s instanceof ct.state.TextSelection))
      return -1;
    let c = pr(s.$head);
    if (c < 0 || pr(s.$anchor) !== c)
      return -1;
    return t.endOfTextblock(n === "vert" ? r > 0 ? "down" : "up" : r > 0 ? "right" : "left") ? c : -1;
  }, Mi = (e, t) => (n, r, s) => {
    let { CellSelection: c, nextCell: h } = ct.tables, d = n.selection, p = null;
    if (d instanceof c)
      p = d.$anchorCell;
    else {
      let v = s ? Yf(n, s, e, t) : -1;
      if (v < 0)
        return !1;
      p = n.doc.resolve(v);
    }
    let y = h(d instanceof c ? d.$headCell : p, e, t);
    if (y && r)
      r(n.tr.setSelection(new c(p, y)).scrollIntoView());
    return !0;
  }, Uf = (e) => (t, n, r) => {
    let s = r && t.selection.empty ? Yf(t, r, "vert", e) : -1;
    if (s < 0)
      return !1;
    if (!n)
      return !0;
    let { $head: c } = t.selection, h = ct.tables.nextCell(t.doc.resolve(s), "vert", e), d;
    if (h) {
      let p = h.pos + 1, y = p + h.nodeAfter.content.size, v = r.coordsAtPos(e > 0 ? p : y), M = r.posAtCoords({ left: r.coordsAtPos(c.pos).left, top: (v.top + v.bottom) / 2 });
      d = ct.state.TextSelection.create(t.doc, M && M.pos >= p && M.pos <= y ? M.pos : e > 0 ? p : y);
    } else {
      let { GapCursor: p } = ct.gapcursor, y = t.doc.resolve(e > 0 ? c.after(1) : c.before(1));
      d = p.valid(y) ? new p(y) : ct.state.Selection.near(y, e);
    }
    return n(t.tr.setSelection(d).scrollIntoView()), !0;
  }, Qf = (e, t, n, r) => {
    let { TextSelection: s } = ct.state, c = e.doc.nodeAt(t - 1), h = t + ct.tables.TableMap.get(c).positionAt(n, r, c);
    return e.setSelection(s.create(e.doc, h + 1));
  }, e0 = (e, t) => {
    let { TextSelection: n } = ct.state, r = t.mapping.map(e.selection.$head.after(1)), s = t.doc.resolve(r).nodeAfter;
    if (!(s && s.type === Ci))
      t.insert(r, Ci.create());
    return t.setSelection(n.create(t.doc, r + 1));
  }, Fl = (e) => (t, n) => {
    let { tables: r } = ct;
    if (!En(t))
      return !1;
    if (r.goToNextCell(e)(t, n) || e < 0)
      return !0;
    if (n) {
      let s = r.selectedRect(t), c = r.addRow(t.tr, s, s.map.height);
      n(Qf(c, s.tableStart, s.map.height, 0).scrollIntoView());
    }
    return !0;
  }, Zf = (e, t) => {
    let { tables: n } = ct;
    if (!En(e))
      return !1;
    if (!t)
      return !0;
    let r = n.selectedRect(e), { map: s, table: c, tableStart: h, top: d, left: p } = r, y = d === s.height - 1;
    if (y && d > 0 && c.child(d).textContent === "") {
      let M = e.tr;
      return n.removeRow(M, r, d), t(e0(e, M).scrollIntoView()), !0;
    }
    let v = y ? n.addRow(e.tr, r, s.height) : e.tr;
    return t(Qf(v, h, d + 1, p).scrollIntoView()), !0;
  }, ed = (e, t) => {
    if (!En(e))
      return !1;
    if (t) {
      let { TextSelection: n } = ct.state, r = e.selection.$head.after(1), s = e.tr.insert(r, Ci.create());
      t(s.setSelection(n.create(s.doc, r + 1)).scrollIntoView());
    }
    return !0;
  }, bs = (e) => (t) => {
    let { $cursor: n } = t.selection;
    if (!n || !Gf(n.parent))
      return !1;
    return e < 0 ? n.parentOffset === 0 : n.parentOffset === n.parent.content.size;
  }, ws = (e) => (t, n) => {
    let { $cursor: r } = t.selection;
    if (!r || r.depth !== 1 || r.parent.content.size === 0)
      return !1;
    if (r.parentOffset !== (e < 0 ? 0 : r.parent.content.size))
      return !1;
    let s = t.doc.resolve(e < 0 ? r.before(1) : r.after(1)), c = e < 0 ? s.nodeBefore : s.nodeAfter;
    if (!c || c.type !== zl)
      return !1;
    if (n)
      n(t.tr.setSelection(ct.state.Selection.findFrom(s, e, !0)).scrollIntoView());
    return !0;
  }, td = (e, t) => {
    if (En(e))
      return !1;
    if (t) {
      let { TextSelection: n } = ct.state, r = (p) => Yv.create(null, [p.create(), p.create(), p.create()]), s = zl.create(null, [r(Bl), r(Ei), r(Ei)]), { $cursor: c } = e.selection, h = e.tr, d;
      if (c && c.depth === 1 && c.parent.type === Ci && c.parent.content.size === 0)
        d = c.before(1), h.replaceWith(d, d + c.parent.nodeSize, s);
      else
        d = Oo(e.selection.$to), h.insert(d, s);
      t(h.setSelection(n.create(h.doc, d + 3)).scrollIntoView());
    }
    return !0;
  }, Ss = (e) => En(e) ? ct.tables.selectedRect(e) : null, t0 = (e) => !!e && e.right - e.left < e.map.width, $l = (e) => {
    let t = Ss(e);
    if (!t)
      return null;
    let n = t.table.nodeAt(t.map.map[t.left]).attrs.align;
    for (let r = t.left + 1;r < t.right; r++)
      if (t.table.nodeAt(t.map.map[r]).attrs.align !== n)
        return null;
    return n;
  }, Ni = (e) => (t, n) => {
    let r = Ss(t);
    if (!r)
      return !1;
    if (n) {
      let s = $l(t) === e ? null : e, c = t.tr;
      for (let h = r.left;h < r.right; h++)
        for (let d = 0;d < r.map.height; d++) {
          let p = r.map.map[d * r.map.width + h];
          c.setNodeMarkup(r.tableStart + p, null, { ...r.table.nodeAt(p).attrs, align: s });
        }
      n(c);
    }
    return !0;
  }, nd = (e) => new ct.state.Plugin({
    appendTransaction(t, n, r) {
      if (!t.some((p) => p.docChanged && !p.getMeta(e)))
        return null;
      let s = n.doc.content.findDiffStart(r.doc.content);
      if (s === null)
        return null;
      let c = n.doc.content.findDiffEnd(r.doc.content), h = Math.max(s, c ? c.b : r.doc.content.size), d = null;
      return r.doc.nodesBetween(s, h, (p, y) => {
        if (p.type !== zl)
          return !1;
        let v = p.firstChild;
        return p.forEach((M, T, P) => {
          let I = P ? Ei : Bl;
          M.forEach((Y, ve, V) => {
            let q = V < v.childCount ? v.child(V).attrs.align : null;
            if (Y.type !== I || Y.attrs.align !== q)
              (d ||= r.tr).setNodeMarkup(y + 2 + T + ve, I, { ...Y.attrs, align: q });
          });
        }), !1;
      }), d;
    }
  }), rd = (e, t) => !!Ss(e)?.top && ct.tables.addRowBefore(e, t), od = (e, t) => ct.tables.addRowAfter(e, t), sd = (e, t) => ct.tables.addColumnBefore(e, t), id = (e, t) => ct.tables.addColumnAfter(e, t), ad = (e, t) => !!Ss(e)?.top && ct.tables.deleteRow(e, t), ld = (e, t) => t0(Ss(e)) && ct.tables.deleteColumn(e, t), cd = (e, t) => ct.tables.deleteTable(e, t);

  var { paragraph: fn, heading: Do, item: bn, quote: _o, rule: Hl, code_block: Tr, table: hd, image: Ti } = _t.nodes, Vl = "notes-enter-rule", n0 = /^(?:---|\*\*\*|___)$/, r0 = (e) => {
    let [t] = $n(e).blocks;
    return t.type === "code" && t.code === "" ? t.info : null;
  }, Wl = (e) => {
    let { $from: t, $to: n, empty: r } = e.selection, s = t.index(0), c = n.depth ? n.index(0) : Math.max(s, n.index(0) - 1);
    if (!r && n.depth && n.parentOffset === 0 && c > s)
      c--;
    let h = [], d = t.depth ? t.before(1) : t.pos;
    for (let p = s;p <= c && p < e.doc.childCount; p++) {
      let y = e.doc.child(p);
      h.push({ node: y, pos: d }), d += y.nodeSize;
    }
    return h;
  }, pd = (e, t) => {
    let n = e.attrs;
    switch (t) {
      case "paragraph":
        return e.type === fn;
      case "h1":
      case "h2":
      case "h3":
        return e.type === Do && n.level === Number(t[1]);
      case "bullet":
        return e.type === bn && !n.ordered && n.task === null;
      case "ordered":
        return e.type === bn && n.ordered && n.task === null;
      case "task":
        return e.type === bn && n.task !== null;
      case "quote":
        return e.type === _o;
      default:
        return !1;
    }
  }, o0 = (e) => e.type === bn ? e.attrs.level : 0, Oi = (e, t) => ({ type: bn, attrs: { ordered: !1, marker: "-", number: null, task: null, level: o0(e), ...t } }), s0 = (e, t, n) => {
    if (t === "paragraph")
      return { type: fn, attrs: {} };
    if (t[0] === "h")
      return { type: Do, attrs: { level: Number(t[1]) } };
    if (t === "bullet")
      return Oi(e, {});
    if (t === "ordered")
      return Oi(e, { ordered: !0, marker: ".", number: n });
    if (t === "task")
      return e.type === bn && e.attrs.task ? { type: bn, attrs: { ...e.attrs } } : Oi(e, { task: "open" });
    return { type: _o, attrs: { depth: e.type === _o ? e.attrs.depth : 1 } };
  }, i0 = (e, t) => t === "task" ? Oi(e, {}) : { type: fn, attrs: {} }, jl = (e) => Wl(e).filter((t) => t.node.type !== Tr && t.node.type !== Hl && t.node.type !== hd && t.node.type !== Ti), a0 = (e, t, n) => e.type === t && Object.keys(n).every((r) => e.attrs[r] === n[r]), Ms = (e, t) => {
    let n = jl(e);
    return n.length > 0 && n.every((r) => pd(r.node, t));
  }, Nn = (e) => (t, n) => {
    let r = jl(t);
    if (!r.length)
      return !1;
    if (n) {
      let s = r.every((h) => pd(h.node, e)), c = t.tr;
      if (r.forEach((h, d) => {
        let { type: p, attrs: y } = s ? i0(h.node, e) : s0(h.node, e, d + 1);
        if (!a0(h.node, p, y))
          c.setNodeMarkup(h.pos, p, { ...y, src: null });
      }), c.docChanged)
        n(c.scrollIntoView());
    }
    return !0;
  }, l0 = ["h1", "h2", "h3"], Di = (e) => {
    let t = jl(e)[0];
    return t && t.node.type === Do ? t.node.attrs.level : 0;
  }, ql = (e) => l0[Di(e)] || "paragraph", md = (e, t) => Nn(ql(e))(e, t), mr = (e) => ct.commands.toggleMark(_t.marks[e], null, { removeWhenPresent: !1 }), Cs = (e, t) => {
    let n = _t.marks[t], { empty: r, $from: s, ranges: c } = e.selection;
    if (r)
      return !!n.isInSet(e.storedMarks || s.marks());
    let h = !1, d = !1;
    for (let p of c)
      e.doc.nodesBetween(p.$from.pos, p.$to.pos, (y, v, M) => {
        if (d)
          return !1;
        if (!y.isText || !M.type.allowsMarkType(n))
          return !0;
        if (/^\s*$/.test(y.textBetween(Math.max(0, p.$from.pos - v), Math.min(y.nodeSize, p.$to.pos - v))))
          return !0;
        return h = !0, d = !n.isInSet(y.marks), !0;
      });
    return h && !d;
  }, gd = (e) => {
    let t = [[]];
    for (let n of Wl(e))
      if (n.node.type === hd || n.node.type === Ti)
        t.push([]);
      else
        t[t.length - 1].push(n);
    return t.filter((n) => n.length);
  }, vd = (e) => {
    let t = gd(e).flat();
    return t.length > 0 && t.every((n) => n.node.type === Tr);
  }, yd = (e, t) => {
    let n = gd(e);
    if (!n.length)
      return !1;
    if (t) {
      let { TextSelection: r } = ct.state, s = n.flat().every((d) => d.node.type === Tr), c = e.tr, h = null;
      for (let d = n.length - 1;d >= 0; d--) {
        let p = n[d], y = p[0].pos, v = p[p.length - 1], M = v.pos + v.node.nodeSize;
        if (s) {
          let T = p.flatMap((P) => P.node.textContent.split(`
`));
          c.replaceWith(y, M, T.map((P) => fn.create(null, P ? _t.text(P) : null))), h = y + 1;
        } else {
          let T = p.map((P) => P.node.textContent).join(`
`);
          c.replaceWith(y, M, Tr.create({ info: "" }, T ? _t.text(T) : null)), h = y + 1 + T.length;
        }
      }
      c.setSelection(r.create(c.doc, h)), t(c.scrollIntoView());
    }
    return !0;
  }, kd = (e, t) => {
    if (t) {
      let { TextSelection: n } = ct.state, r = Oo(e.selection.$to), s = e.tr.insert(r, [Hl.create(), fn.create()]);
      s.setSelection(n.create(s.doc, r + 2)), t(s.scrollIntoView());
    }
    return !0;
  };
  var c0 = "notes-images-end", bd = (e, { at: t = null, sel: n = null, numberAt: r = null } = {}) => (s, c) => {
    if (!Array.isArray(e) || !e.length)
      return !1;
    if (!c)
      return !0;
    let { TextSelection: h, NodeSelection: d } = ct.state, p = s.tr, y = t === null ? null : Oo(s.doc.resolve(t)), v = y;
    if (y === null) {
      if (n)
        p.setSelection(n);
      if (!p.selection.empty && !(p.selection instanceof d) && !(p.selection instanceof ct.tables.CellSelection))
        p.deleteSelection();
      let I = p.selection, Y = I.$from, ve = Y.parent;
      if (I instanceof d && Y.depth === 0)
        y = v = I.to;
      else if (Y.depth !== 1 || ve.type === Tr)
        y = v = Oo(Y);
      else if (ve.type === fn && ve.content.size === 0)
        y = Y.before(1), v = Y.after(1);
      else if (Y.parentOffset === 0)
        y = v = Y.before(1);
      else if (Y.parentOffset === ve.content.size)
        y = v = Y.after(1);
      else {
        let V = ve.attrs, q = ve.type === bn ? { ...V, task: V.task ? "open" : null, due: null, number: V.ordered && r ? r(p.doc, Y.before(1)) + 1 : V.number } : V;
        p.split(Y.pos, 1, [{ type: ve.type, attrs: { ...q, src: null } }]), y = v = Y.pos + 1;
      }
    }
    let M = e.map((I) => Ti.create({ href: I, alt: "", title: null }));
    p.replaceWith(y, v, M);
    let T = y + M.reduce((I, Y) => I + Y.nodeSize, 0);
    if (T === p.doc.content.size)
      p.insert(T, fn.create());
    let P = p.doc.nodeAt(T);
    return p.setSelection(P && P.isTextblock ? h.create(p.doc, T + 1) : d.create(p.doc, T - M[M.length - 1].nodeSize)), c(p.setMeta(c0, T).scrollIntoView()), !0;
  }, wd = (e) => e.selection instanceof ct.state.NodeSelection && e.selection.node.type === Ti ? e.selection : null, u0 = (e, t) => {
    let n = wd(e);
    if (!n)
      return !1;
    if (t) {
      let r = e.doc.nodeAt(n.to), s = r && r.type === fn && r.content.size === 0 ? e.tr : e.tr.insert(n.to, fn.create());
      s.setSelection(ct.state.TextSelection.create(s.doc, n.to + 1)), t(s.scrollIntoView());
    }
    return !0;
  }, f0 = (e, t) => {
    let n = wd(e);
    if (!n)
      return !1;
    let { Selection: r } = ct.state, s = r.findFrom(e.doc.resolve(n.to), 1, !0) || r.findFrom(e.doc.resolve(n.from), -1, !0);
    if (t && s)
      t(e.tr.setSelection(s));
    return !0;
  }, Sd = (e) => {
    let { $cursor: t } = e.selection;
    if (!t || t.depth !== 1)
      return null;
    return { node: t.parent, pos: t.before(1), $cursor: t };
  }, Kl = (e) => {
    let { $from: t, $to: n, empty: r } = e.selection;
    if (t.depth !== 1 || !t.sameParent(n))
      return null;
    return { node: t.parent, pos: t.before(1), empty: r };
  }, xs = (e, t, n, r) => {
    let s = e.tr;
    if (!e.selection.empty)
      s.deleteSelection();
    let c = s.selection.from;
    if (s.split(c, 1, [{ type: n, attrs: { ...r, src: null } }]), t)
      t(s.scrollIntoView());
    return !0;
  }, d0 = (e, t) => {
    let n = Sd(e);
    if (!n || n.node.type !== fn || n.$cursor.parentOffset !== n.node.content.size)
      return !1;
    let r = n.node.textContent, s = r0(r);
    if (s === null && !n0.test(r))
      return !1;
    if (t) {
      let { TextSelection: c } = ct.state, h = e.tr;
      if (s !== null)
        h.replaceWith(n.pos, n.pos + n.node.nodeSize, Tr.create({ info: s })), h.setSelection(c.create(h.doc, n.pos + 1));
      else
        h.replaceWith(n.pos, n.pos + n.node.nodeSize, [Hl.create(), fn.create()]), h.setSelection(c.create(h.doc, n.pos + 2));
      ct.history.closeHistory(h), t(h.setMeta(Vl, !0).scrollIntoView());
    }
    return !0;
  }, xd = () => new ct.state.Plugin({
    key: new ct.state.PluginKey(Vl),
    state: { init: () => !1, apply: (e, t) => e.getMeta(Vl) ? !0 : e.docChanged || e.selectionSet ? !1 : t }
  }), h0 = (e, t) => {
    let n = Kl(e);
    if (!n || n.node.type !== Tr)
      return !1;
    if (!t)
      return !0;
    let r = n.node.textContent;
    if (!r)
      return t(e.tr.setNodeMarkup(n.pos, fn, { src: null }).scrollIntoView()), !0;
    if (n.empty && e.selection.$from.parentOffset === n.node.content.size && r.endsWith(`
`)) {
      let { TextSelection: c } = ct.state, h = n.pos + n.node.nodeSize, d = e.tr.delete(h - 2, h - 1).insert(h - 1, fn.create());
      return d.setSelection(c.create(d.doc, h)), t(d.scrollIntoView()), !0;
    }
    return t(e.tr.insertText(`
`).scrollIntoView()), !0;
  }, p0 = (e) => (t, n) => {
    let r = Kl(t);
    if (!r || r.node.type !== bn)
      return !1;
    let s = r.node.attrs;
    if (r.empty && r.node.content.size === 0) {
      if (n)
        n(t.tr.setNodeMarkup(r.pos, s.level > 0 ? null : fn, s.level > 0 ? { ...s, level: s.level - 1, src: null } : { src: null }));
      return !0;
    }
    if (s.task && r.empty && t.selection.$from.parentOffset === 0) {
      if (n)
        n(t.tr.insert(r.pos, bn.create({ ...s, task: "open", due: null, number: s.ordered ? e(t.doc, r.pos) : null, src: null })).scrollIntoView());
      return !0;
    }
    return xs(t, n, bn, { ...s, task: s.task ? "open" : null, due: null, number: s.ordered ? e(t.doc, r.pos) + 1 : null });
  }, m0 = (e, t) => {
    let n = Kl(e);
    if (!n || n.node.type !== _o)
      return !1;
    if (n.empty && n.node.content.size === 0) {
      if (t)
        t(e.tr.setNodeMarkup(n.pos, fn, { src: null }));
      return !0;
    }
    return xs(e, t, _o, { depth: n.node.attrs.depth });
  }, g0 = (e, t) => {
    let { $from: n } = e.selection;
    if (n.depth !== 1 && !ks(e))
      return !1;
    let r = n.parent;
    if (r.type === Do && n.parentOffset < r.content.size)
      return xs(e, t, Do, { level: r.attrs.level });
    return xs(e, t, fn, {});
  }, v0 = (e, t) => {
    let { $from: n } = e.selection;
    if (n.depth !== 1 && !ks(e))
      return !1;
    if (n.parent.type === Tr) {
      if (t)
        t(e.tr.insertText(`
`).scrollIntoView());
      return !0;
    }
    return xs(e, t, fn, {});
  }, y0 = (e, t) => {
    let n = Sd(e);
    if (!n || n.$cursor.parentOffset !== 0 || n.node.type !== bn && n.node.type !== Do && n.node.type !== _o)
      return !1;
    if (t)
      t(e.tr.setNodeMarkup(n.pos, fn, { src: null }));
    return !0;
  }, ud = (e) => (t, n) => {
    let { Selection: r, TextSelection: s } = ct.state, c = r.findFrom(t.doc.resolve(t.doc.content.size), -1, !0);
    if (!c)
      return !1;
    if (n)
      n(t.tr.setSelection(e ? s.between(t.selection.$anchor, c.$head) : c).scrollIntoView());
    return !0;
  }, fd = (e) => (t, n) => {
    let r = Wl(t).filter((s) => s.node.type === bn);
    if (!r.length)
      return !1;
    if (n) {
      let s = t.tr;
      for (let c of r) {
        let h = Math.max(0, c.node.attrs.level + e);
        if (h !== c.node.attrs.level)
          s.setNodeMarkup(c.pos, null, { ...c.node.attrs, level: h, src: null });
      }
      if (s.docChanged)
        n(s.scrollIntoView());
    }
    return !0;
  }, Md = (e) => new ct.state.Plugin({
    appendTransaction(t, n, r) {
      if (!t.some((P) => P.docChanged && !P.getMeta(e)))
        return null;
      let s = n.doc.content.findDiffStart(r.doc.content);
      if (s === null)
        return null;
      let c = n.doc.content.findDiffEnd(r.doc.content), h = c ? c.b : r.doc.content.size, d = r.doc, p = d.resolve(Math.min(s, d.content.size)), y = p.index(0), v = -1;
      for (let P = y - 1;P >= 0; P--) {
        let I = d.child(P);
        if (I.type === bn) {
          v = I.attrs.level;
          break;
        }
        if (!vs(I))
          break;
      }
      let M = p.posAtIndex(y, 0), T = null;
      for (let P = y;P < d.childCount; P++) {
        let I = d.child(P);
        if (I.type === bn) {
          let Y = Math.min(I.attrs.level, v + 1);
          if (Y !== I.attrs.level)
            (T ||= r.tr).setNodeMarkup(M, null, { ...I.attrs, level: Y, src: null });
          else if (M > h)
            break;
          v = Y;
        } else if (!vs(I)) {
          if (v = -1, M > h)
            break;
        }
        M += I.nodeSize;
      }
      return T;
    }
  }), dd = (e, t) => {
    let n = !1, r = (c) => (h, d, p) => n && d && p && t() ? c(p.state, d, p) : c(h, d, p), s = ct.keymap.keydownHandler(Object.fromEntries(Object.entries(e).map(([c, h]) => [c, r(h)])));
    return new ct.state.Plugin({
      props: {
        handleKeyDown(c, h) {
          n = h.isTrusted;
          try {
            return s(c, h);
          } finally {
            n = !1;
          }
        }
      }
    });
  }, Cd = (e, t, n, r) => {
    let { chainCommands: s, baseKeymap: c } = ct.commands, { undo: h, redo: d } = ct.history, { undoInputRule: p } = ct.inputrules, y = (v, M) => n.getState(v) === !0 && h(v, M);
    return [
      dd({
        "Mod-z": h,
        "Mod-y": d,
        "Mod-Shift-z": d,
        "Mod-b": mr("strong"),
        "Mod-i": mr("em"),
        "Mod-Shift-s": mr("strike"),
        "Mod-e": mr("code"),
        "Mod-Shift-0": Nn("paragraph"),
        "Mod-Shift-1": Nn("h1"),
        "Mod-Shift-2": Nn("h2"),
        "Mod-Shift-3": Nn("h3"),
        "Mod-Shift-7": Nn("ordered"),
        "Mod-Shift-8": Nn("bullet"),
        "Mod-Shift-9": Nn("task"),
        Enter: s(u0, Zf, d0, h0, p0(t), m0, g0),
        Escape: f0,
        "Shift-Enter": s(ed, v0),
        Backspace: s(p, y, y0, bs(-1), ws(-1)),
        "Mod-Backspace": s(bs(-1), ws(-1)),
        Delete: s(bs(1), ws(1)),
        "Mod-Delete": s(bs(1), ws(1)),
        Tab: s(Fl(1), fd(1)),
        "Shift-Tab": s(Fl(-1), fd(-1)),
        "Mod-End": ud(!1),
        "Mod-Shift-End": ud(!0),
        ...e
      }, r),
      dd(c, r)
    ];
  };

  ar();
  var { paragraph: k0, heading: b0, item: Ul, quote: w0, code_block: Gl } = _t.nodes, Xl = { inCodeMark: !1 }, _i = (e, t) => new ct.inputrules.InputRule(e, (n, r, s, c) => {
    let h = n.doc.resolve(s);
    if (h.depth !== 1 || h.parent.type !== k0)
      return null;
    let { type: d, attrs: p } = t(r);
    return n.tr.delete(s, c).setBlockType(s, s, d, { ...p, src: null });
  }, Xl), S0 = (e) => ({ type: Ul, attrs: { ordered: !1, marker: e, number: null, task: null, level: 0 } }), x0 = (e) => e === " " ? "open" : "done", Es = (e, t) => new ct.inputrules.InputRule(e, (n, r, s, c) => {
    let h = r[1], d = s + r[0].indexOf(h), p = n.tr;
    return p.delete(d + h.length, c), p.delete(s, d), p.addMark(s, s + h.length, _t.marks[t].create()), p.removeStoredMark(_t.marks[t]), p;
  }, Xl), Od = () => ct.inputrules.inputRules({
    rules: [
      _i(/^(#{1,6})\s$/, (e) => ({ type: b0, attrs: { level: e[1].length } })),
      _i(/^([-*+])\s$/, (e) => S0(e[1])),
      _i(/^(\d{1,9})([.)])\s$/, (e) => ({ type: Ul, attrs: { ordered: !0, marker: e[2], number: Number(e[1]), task: null, level: 0 } })),
      _i(/^>\s$/, () => ({ type: w0, attrs: { depth: 1 } })),
      new ct.inputrules.InputRule(/^\[([ xX])\]\s$/, (e, t, n, r) => {
        let s = e.doc.resolve(n), c = s.parent;
        if (s.depth !== 1 || c.type !== Ul || c.attrs.task !== null)
          return null;
        return e.tr.delete(n, r).setNodeMarkup(s.before(1), null, { ...c.attrs, task: x0(t[1]), src: null });
      }, Xl),
      Es(/(?<![*\p{L}\p{N}])\*\*([^*\s](?:[^*]*[^*\s])?)\*\*$/u, "strong"),
      Es(/(?<![*\p{L}\p{N}])\*([^*\s](?:[^*]*[^*\s])?)\*$/u, "em"),
      Es(/(?<![_\p{L}\p{N}])_([^_\s](?:[^_]*[^_\s])?)_$/u, "em"),
      Es(/(?<![~\p{L}\p{N}])~~([^~\s](?:[^~]*[^~\s])?)~~$/u, "strike"),
      Es(/(?<![`\p{L}\p{N}])`([^`]+)`$/u, "code")
    ]
  }), Td = "notes-unlink", Yl = (e, t, n) => e.setMeta(Td, [t, n]), M0 = (e) => e.type === _t.marks.link && e.attrs.auto, Ri = (e) => e && e.isText && e.marks.find(M0) || null, Nd = (e, t) => {
    let { ReplaceStep: n, ReplaceAroundStep: r } = ct.transform, s = [];
    return e.forEach((c, h) => {
      if (!c.docChanged || c.getMeta(t))
        return;
      c.steps.forEach((d, p) => {
        if (!(d instanceof n || d instanceof r))
          return;
        d.getMap().forEach((y, v, M, T) => {
          let P = c.mapping.slice(p + 1), I = P.map(M, -1), Y = P.map(T, 1);
          for (let ve of e.slice(h + 1))
            I = ve.mapping.map(I, -1), Y = ve.mapping.map(Y, 1);
          s.push([I, Y]);
        });
      });
    }), s;
  }, C0 = (e, t) => {
    let { ReplaceStep: n, ReplaceAroundStep: r } = ct.transform, s = [];
    return e.forEach((c, h) => {
      if (!c.docChanged || c.getMeta(t))
        return;
      c.steps.forEach((d, p) => {
        if (!(d instanceof n || d instanceof r))
          return;
        let y = c.docs[p], v = !1;
        if (d.to > d.from)
          y.nodesBetween(d.from, d.to, (I) => {
            if (Ri(I))
              v = !0;
            return !v;
          });
        if (!v) {
          let I = y.resolve(d.from), Y = Ri(I.nodeBefore), ve = Ri(I.nodeAfter);
          v = !!Y && !!ve && Y.eq(ve);
        }
        if (!v)
          return;
        let M = c.mapping.slice(p), T = M.map(d.from, -1), P = M.map(d.to, 1);
        for (let I of e.slice(h + 1))
          T = I.mapping.map(T, -1), P = I.mapping.map(P, 1);
        s.push([T, P]);
      });
    }), s;
  }, E0 = (e, t, n) => {
    let r = e.resolve(t);
    if (!r.parent.inlineContent)
      return null;
    let s = r.start(), c = [];
    r.parent.forEach((d, p) => {
      let y = Ri(d), v = c[c.length - 1], M = s + p;
      if (y && v && v.to === M && v.mark.eq(y))
        v.to = M + d.nodeSize;
      else if (y)
        c.push({ from: M, to: M + d.nodeSize, mark: y });
    });
    let h = c.filter((d) => d.from <= n && d.to >= t);
    return h.length ? { from: h[0].from, to: h[h.length - 1].to } : null;
  }, Ad = (e, t, n, r) => {
    let { link: s, code: c } = _t.marks;
    return e.nodesBetween(t, n, (h, d) => {
      if (!h.isTextblock)
        return !0;
      if (h.type === Gl)
        return !1;
      for (let p of oo(h.textContent)) {
        let y = d + 1 + p.start, v = d + 1 + p.end;
        if (!e.rangeHasMark(y, v, s) && !e.rangeHasMark(y, v, c))
          r.push({ from: y, to: v });
      }
      return !1;
    }), r;
  }, Dd = "notes-leave", _d = (e) => e.setMeta(Dd, !0), Jl = (e) => e.parent.inlineContent ? e.start() : -1, Rd = (e) => {
    let t = new ct.state.PluginKey("notes-autolinks"), { link: n, code: r } = _t.marks, s = (h, d, p, y) => {
      let v = h.nodeAt(d);
      if (!v || !v.isTextblock || v.type === Gl)
        return [];
      let M = v.content.size, T = [];
      for (let P of oo(v.textContent)) {
        let I = d + 1 + P.start, Y = d + 1 + P.end;
        if (P.token === M && p <= Y && y >= I)
          T.push({ s: I, e: Y, href: P.href });
      }
      return T;
    }, c = (h, d, p, y) => !h.rangeHasMark(d, p, n) && !h.rangeHasMark(d, p, r) && !y.some((v) => v.from < p && v.to > d);
    return new ct.state.Plugin({
      key: t,
      state: {
        init: (h, d) => ({ stays: Ad(d.doc, 0, d.doc.content.size, []), pending: [] }),
        apply(h, d, p, y) {
          let { stays: v, pending: M } = d;
          if (h.docChanged) {
            v = [];
            for (let P of d.stays) {
              let I = h.mapping.mapResult(P.from, 1), Y = h.mapping.mapResult(P.to, -1);
              if (I.pos < Y.pos && !(I.deletedAfter && Y.deletedBefore))
                v.push({ from: I.pos, to: Y.pos });
            }
            if (h.getMeta(e))
              h.steps.forEach((P, I) => P.getMap().forEach((Y, ve, V, q) => {
                let F = h.mapping.slice(I + 1);
                Ad(y.doc, F.map(V, -1), F.map(q, 1), v);
              }));
            M = [];
            for (let P of d.pending) {
              let I = h.mapping.mapResult(P.from, 1), Y = h.mapping.mapResult(P.to, 1);
              if (I.pos < Y.pos && !(I.deletedAfter && Y.deletedBefore))
                M.push({ from: I.pos, to: Y.pos });
            }
            for (let [P, I] of Nd([h], e))
              y.doc.nodesBetween(Math.max(0, P), Math.min(I, y.doc.content.size), (Y, ve) => {
                if (!Y.isTextblock)
                  return !0;
                for (let V of s(y.doc, ve, P, I))
                  if (c(y.doc, V.s, V.e, v) && !M.some((q) => q.from < V.e && q.to > V.s))
                    M.push({ from: V.s, to: V.e });
                return !1;
              });
          }
          let T = h.getMeta(Td);
          if (T)
            v = [...v, { from: T[0], to: T[1] }];
          if (M.length)
            M = M.filter((P) => {
              let I = y.doc.resolve(Math.min(P.from, y.doc.content.size)), Y = Jl(I);
              return Y > 0 && s(y.doc, Y - 1, P.from, P.to).some((ve) => c(y.doc, ve.s, ve.e, v));
            });
          return v === d.stays && M === d.pending ? d : { stays: v, pending: M };
        }
      },
      appendTransaction(h, d, p) {
        let y = Nd(h, e), v = C0(h, e), { stays: M, pending: T } = t.getState(p), P = h.some((Q) => Q.getMeta(Dd)), I = P || h.some((Q) => Q.selectionSet && !Q.getMeta(e));
        if (!y.length && !v.length && !(I && T.length))
          return null;
        let Y = p.doc, ve = null, V = Y.content.size, q = (Q) => Math.max(0, Math.min(Q, V)), F = /* @__PURE__ */ new Set;
        for (let [Q, le] of v) {
          let Ce = E0(Y, q(Q), q(le));
          if (!Ce || F.has(Ce.from))
            continue;
          F.add(Ce.from);
          let Qe = Y.textBetween(Ce.from, Ce.to), He = oo(Qe), Be = He.length === 1 ? He[0] : null;
          if (Be && Be.start === 0 && Be.end === Qe.length && Y.rangeHasMark(Ce.from, Ce.to, n.create({ href: Be.href, title: null, auto: !0 })))
            continue;
          if ((ve ||= p.tr).removeMark(Ce.from, Ce.to, n), Be)
            ve.addMark(Ce.from + Be.start, Ce.from + Be.end, n.create({ href: Be.href, title: null, auto: !0 }));
        }
        let H = /* @__PURE__ */ new Set;
        for (let [Q, le] of y) {
          let Ce = q(Q), Qe = Math.max(Ce, q(le));
          Y.nodesBetween(Ce, Qe, (He, Be) => {
            if (!He.isTextblock)
              return !0;
            if (He.type === Gl || H.has(Be))
              return !1;
            H.add(Be);
            for (let We of oo(He.textContent)) {
              let Oe = Be + 1 + We.start, ne = Be + 1 + We.end, Ne = Be + 1 + We.token, he = y.some(([ye, me]) => ye <= Ne && me > Ne), pe = y.some(([ye, me]) => ye <= Oe && me >= ne);
              if (!he && !pe)
                continue;
              let xe = ve ? ve.doc : Y;
              if (xe.rangeHasMark(Oe, ne, n) || xe.rangeHasMark(Oe, ne, r) || M.some((ye) => ye.from < ne && ye.to > Oe))
                continue;
              (ve ||= p.tr).addMark(Oe, ne, n.create({ href: We.href, title: null, auto: !0 }));
            }
            return !1;
          });
        }
        if (I) {
          let Q = P ? -1 : Jl(p.selection.$head);
          for (let le of T) {
            let Ce = Jl(Y.resolve(q(le.from)));
            if (Ce < 0 || Ce === Q)
              continue;
            for (let Qe of s(Y, Ce - 1, le.from, le.to)) {
              let He = ve ? ve.doc : Y;
              if (c(He, Qe.s, Qe.e, M))
                (ve ||= p.tr).addMark(Qe.s, Qe.e, n.create({ href: Qe.href, title: null, auto: !0 }));
            }
          }
        }
        return ve;
      }
    });
  };

  ar();
  var { item: Pi, code_block: A0, table: O0 } = _t.nodes, Ns = (e) => e.type !== Pi && !vs(e), Pd = (e, t, n, r) => {
    let s = [], c = 0;
    for (let h = 0;h < t; h++)
      c += e.child(h).nodeSize;
    for (let h = t;h < n; h++) {
      let d = e.child(h);
      if (d.type === Pi) {
        let { level: p, ordered: y, marker: v, number: M } = d.attrs;
        if (s.length = Math.min(s.length, p + 1), y) {
          let T = s[p], P = T && T.marker === v ? T.next : M ?? 1;
          s[p] = { marker: v, next: P + 1 }, r(c, P);
        } else
          s[p] = void 0;
      } else if (Ns(d))
        s.length = 0;
      c += d.nodeSize;
    }
  }, zd = (e, t) => {
    for (let n = Math.min(t, e.childCount - 1);n >= 0; n--)
      if (Ns(e.child(n)))
        return n;
    return -1;
  }, T0 = (e, t) => {
    for (let n = Math.max(0, t);n < e.childCount; n++)
      if (Ns(e.child(n)))
        return n;
    return e.childCount;
  }, zi = (e, t) => {
    let n = e.resolve(t).index(0), r = null;
    return Pd(e, zd(e, n - 1) + 1, n + 1, (s, c) => {
      if (s === t)
        r = c;
    }), r ?? e.nodeAt(t)?.attrs.number ?? 1;
  }, Ql = (e, t, n) => {
    if (e.type === O0) {
      e.descendants((r, s) => {
        if (!r.isTextblock)
          return !0;
        return Ql(r, t + 1 + s, n), !1;
      });
      return;
    }
    if (!e.isTextblock || e.type === A0)
      return;
    for (let r of Go(gs(e)))
      n.push(ct.view.Decoration.inline(t + 1 + r.start, t + 1 + r.end, { class: "notes-tag" }));
    e.forEach((r, s) => {
      if (!r.isText || r.marks.some((c) => c.type === _t.marks.code || c.type === _t.marks.link && c.attrs.auto))
        return;
      for (let c of ko(r.text)) {
        let h = t + 1 + s + c.index, d = ul(c[0]);
        n.push(ct.view.Decoration.inline(h, h + c[0].length, {
          class: "notes-emoji " + dl(d),
          "data-emoji-art": d
        }));
      }
    });
  }, Bd = (e, t, n) => ct.view.Decoration.node(e, e + t, { "data-n": String(n) }, { n }), Id = (e, t, n, r) => Pd(e, t, n, (s, c) => r.push(Bd(s, e.nodeAt(s).nodeSize, c))), Fd = (e, t, n) => {
    let r = t.content.findDiffStart(n.content);
    if (r === null)
      return null;
    let s = t.content.findDiffEnd(n.content), c = r, h = s ? s.b : n.content.size;
    e.mapping.maps.forEach((p, y) => p.forEach((v, M, T, P) => {
      let I = e.mapping.slice(y + 1);
      c = Math.min(c, I.map(T, -1)), h = Math.max(h, I.map(P, 1));
    }));
    let d = n.resolve(Math.min(c, n.content.size)).index(0);
    return { first: d, last: Math.max(d, n.resolve(Math.min(h, n.content.size)).index(0)) };
  }, Li = (e, t) => {
    let n = 0;
    for (let r = 0;r < t; r++)
      n += e.child(r).nodeSize;
    return n;
  }, D0 = ["level", "ordered", "marker", "number"], _0 = (e, t, { first: n, last: r }) => {
    if (e.childCount !== t.childCount)
      return !1;
    for (let s = n;s <= r && s < t.childCount; s++) {
      let c = e.child(s), h = t.child(s);
      if (c.type !== h.type || Ns(c) !== Ns(h))
        return !1;
      if (h.type === Pi && D0.some((d) => c.attrs[d] !== h.attrs[d]))
        return !1;
    }
    return !0;
  }, Ld = (e, t, n) => e.find(t, t + n).find((r) => r.from === t && r.to === t + n) || null, R0 = (e, t, n, r, { first: s, last: c }) => {
    let h = Li(r, s), d = Li(n, s), p = [];
    for (let y = s;y <= c && y < r.childCount; y++) {
      let v = n.child(y), M = r.child(y);
      if (M.type === Pi && M.attrs.ordered && !Ld(t, h, M.nodeSize)) {
        let T = Ld(e, d, v.nodeSize);
        if (T)
          p.push(Bd(h, M.nodeSize, T.spec.n));
      }
      d += v.nodeSize, h += M.nodeSize;
    }
    return p.length ? t.add(r, p) : t;
  }, Ii = (e) => `${e.from}:${e.to}:${e.spec.n}`, I0 = () => new ct.state.Plugin({
    state: {
      init: (e, t) => {
        let n = [];
        return t.doc.forEach((r, s) => Ql(r, s, n)), ct.view.DecorationSet.create(t.doc, n);
      },
      apply(e, t, n, r) {
        if (!e.docChanged)
          return t;
        let s = r.doc, c = Fd(e, n.doc, s);
        if (!c)
          return t;
        let h = t.map(e.mapping, s), d = Li(s, c.first), p = d, y = [];
        for (let v = c.first;v <= c.last && v < s.childCount; v++)
          Ql(s.child(v), p, y), p += s.child(v).nodeSize;
        return h.remove(h.find(d, p)).add(s, y);
      }
    },
    props: {
      decorations(e) {
        return this.getState(e);
      }
    }
  }), L0 = () => new ct.state.Plugin({
    state: {
      init: (e, t) => {
        let n = [];
        return Id(t.doc, 0, t.doc.childCount, n), ct.view.DecorationSet.create(t.doc, n);
      },
      apply(e, t, n, r) {
        if (!e.docChanged)
          return t;
        let s = r.doc, c = Fd(e, n.doc, s);
        if (!c)
          return t;
        let h = t.map(e.mapping, s);
        if (_0(n.doc, s, c))
          return R0(t, h, n.doc, s, c);
        let d = zd(s, c.first - 1) + 1, p = T0(s, c.last + 1), y = Li(s, d), v = y;
        for (let V = d;V < p; V++)
          v += s.child(V).nodeSize;
        let M = [];
        Id(s, d, p, M);
        let T = h.find(y, v).filter((V) => V.from >= y && V.from < v), P = new Set(M.map(Ii)), I = new Set(T.map(Ii)), Y = T.filter((V) => !P.has(Ii(V))), ve = M.filter((V) => !I.has(Ii(V)));
        return Y.length || ve.length ? h.remove(Y).add(s, ve) : h;
      }
    },
    props: {
      decorations(e) {
        return this.getState(e);
      }
    }
  }), Zl = () => [I0(), L0()];

  ar();
  var { paragraph: $d, table: tc, table_row: Fi, table_header: z0, table_cell: B0, code_block: qd, image: Vd } = _t.nodes, Kd = ["caption", "center", "details", "dialog", "dir", "dt", "legend", "listing", "main", "menu", "nav", "optgroup", "option", "plaintext", "search", "summary", "xmp"], F0 = new RegExp(`<(?:table|${Kd.join("|")})\\b`, "i"), Jd = /* @__PURE__ */ new Set(["script", "style", "template", "noscript", "title", "head"]), Ud = /^(?:address|article|aside|blockquote|br|dd|details|div|dl|dt|figcaption|figure|footer|h[1-6]|header|hr|li|main|nav|ol|p|pre|section|summary|table|td|th|tr|ul)$/, $0 = "http://www.w3.org/1999/xhtml", Hd = 100, ec = 50000, $i = (e) => {
    let t = "", n = (r) => {
      for (let s of r.childNodes)
        if (s.nodeType === 3)
          t += s.data;
        else if (s.nodeType === 1 && !Jd.has(s.localName)) {
          let c = Ud.test(s.localName);
          if (c)
            t += " ";
          if (n(s), c)
            t += " ";
        }
    };
    return n(e), t.replace(/\s+/g, " ").trim();
  }, V0 = (e) => {
    let t = e.ownerDocument;
    for (let n of e.querySelectorAll("table"))
      if (n.isConnected && e.contains(n))
        n.replaceWith(t.createTextNode(` ${$i(n)} `));
    for (let n of [...e.querySelectorAll("*")].reverse())
      if (Jd.has(n.localName))
        n.remove();
      else if (Ud.test(n.localName))
        n.replaceWith(" ", ...n.childNodes, " ");
  }, H0 = /* @__PURE__ */ new Set(["inherit", "unset", "revert", "revert-layer", "match-parent"]), Wd = (e, t) => {
    for (let n = e;; n = n.parentElement) {
      let r = n.style.textAlign;
      if (n.hasAttribute("data-align") || (r ? !H0.has(r) : n.hasAttribute("align")))
        return Pl(n);
      if (n === t)
        return null;
    }
  }, W0 = (e, t, n, r) => {
    let s = [];
    for (let c = 0;c < n; c++) {
      let h = /* @__PURE__ */ new Set;
      e.forEach((p, y) => {
        if (y !== t && p[c] && $i(p[c]))
          h.add(Wd(p[c], r));
      });
      let d = e[t][c];
      s.push(h.size > 1 ? null : h.size ? [...h][0] : d ? Wd(d, r) : null);
    }
    return s;
  }, jd = (e, t) => {
    if (e.length > ec)
      return null;
    let n = Array(e.length), r = e.length;
    for (let d = e.length - 1;d >= 0; d--) {
      if (d === e.length - 1 || e[d].parentElement !== e[d + 1].parentElement)
        r = d + 1;
      n[d] = r;
    }
    let s = e.map(() => []), c = 0, h = 0;
    for (let d = 0;d < e.length; d++) {
      let p = 0, y = n[d] - d;
      for (let v of e[d].cells) {
        while (s[d][p] !== void 0)
          p++;
        let M = t ? Math.min(Hd, Math.max(1, v.colSpan || 1)) : 1, T = t ? Math.min(Hd, y, v.rowSpan === 0 ? y : Math.max(1, v.rowSpan || 1)) : 1;
        if (c = Math.max(c, p + M), h += M * T, e.length * Math.max(1, c) > ec || h > ec)
          return null;
        for (let P = 0;P < T; P++)
          for (let I = 0;I < M; I++)
            s[d + P][p + I] = P || I ? null : v;
        p += M;
      }
    }
    return s;
  }, j0 = (e) => {
    let t = e.ownerDocument, n = e.caption ? $i(e.caption) : "";
    if (n) {
      let M = t.createElement("p");
      M.textContent = n, e.before(M);
    }
    let r = [...e.rows];
    if (!r.length) {
      e.remove();
      return;
    }
    let s = jd(r, !0) ?? jd(r, !1);
    if (!s) {
      let M = t.createDocumentFragment();
      for (let T of r) {
        let P = $i(T);
        if (!P)
          continue;
        let I = t.createElement("p");
        I.textContent = P, M.appendChild(I);
      }
      e.replaceWith(M);
      return;
    }
    let c = 1;
    for (let M = 0;M < s.length; M++)
      if (s[M].length > c)
        c = s[M].length;
    let h = r.indexOf(e.tHead?.rows[0] ?? r.find((M) => M.cells.length && [...M.cells].every((T) => T.localName === "th")) ?? r[0]), d = [h, ...r.keys()].filter((M, T) => !T || M !== h), p = W0(s, h, c, e), y = t.createElement("table"), v = y.appendChild(t.createElement("tbody"));
    for (let M of d) {
      let T = v.appendChild(t.createElement("tr"));
      for (let P = 0;P < c; P++) {
        let I = s[M][P] || null, Y = T.appendChild(t.createElement(M === h ? "th" : "td"));
        if (p[P])
          Y.setAttribute("data-align", p[P]);
        if (!I)
          continue;
        V0(I), Y.append(...I.childNodes);
      }
    }
    e.replaceWith(y);
  }, q0 = (e) => {
    let t = new DOMParser().parseFromString(e, "text/html");
    for (let n of [...t.body.querySelectorAll("table")].filter((r) => r.namespaceURI === $0 && !r.parentElement.closest("table")))
      j0(n);
    for (let n of t.body.querySelectorAll(Kd.join(","))) {
      let r = t.createElement("div");
      r.append(...n.childNodes), n.replaceWith(r);
    }
    return t.body.innerHTML;
  }, Bi = (e) => e.type === B0 || e.type === z0, K0 = (e) => {
    let t = [];
    return e.descendants((n) => {
      if (!n.isTextblock)
        return !0;
      if (n.content.size) {
        if (t.length)
          t.push(_t.text(" "));
        if (n.type === qd)
          t.push(_t.text(n.textContent.replace(/\r\n?|\n/g, " ")));
        else
          n.forEach((r) => t.push(r));
      }
      return !1;
    }), ct.model.Fragment.fromArray(t);
  }, J0 = (e) => tc.create(null, e.firstChild.type === Fi ? e : Fi.create(null, e)), Gd = (e) => {
    let { Slice: t } = ct.model, n = () => e().state.doc.attrs.eol, r = /* @__PURE__ */ new WeakSet, s = null;
    return {
      handleDOMEvents: {
        drop(c, h) {
          return s = c.posAtCoords({ left: h.clientX, top: h.clientY }) || !1, queueMicrotask(() => {
            s = null;
          }), !1;
        }
      },
      transformPastedHTML: (c) => F0.test(c) ? q0(c) : c,
      clipboardTextParser(c) {
        let h = n(), d = t.maxOpen(ms($n(c.replace(/\r\n?|\n/g, h))).content);
        return r.add(d), d;
      },
      transformPasted(c) {
        let h = c.content.firstChild;
        if (!h || !h.isBlock)
          return c;
        let d = e(), p = r.has(c) ? c.content : ms({ blocks: To(c.content), eol: d.state.doc.attrs.eol }).content, y = !1;
        if (s !== null) {
          if (s && s.pos >= 0 && s.pos <= d.state.doc.content.size)
            y = Bi(d.state.doc.resolve(s.pos).parent);
        } else {
          let { $from: M, $to: T } = d.state.selection;
          y = Bi(M.parent) && M.sameParent(T);
        }
        if (y && (s !== null || !(p.childCount === 1 && p.firstChild.type === tc)))
          return new t(K0(p), 0, 0);
        let v = p.firstChild.type === $d ? c.openStart : 0;
        return p === c.content && v === c.openStart ? c : new t(p, v, c.openEnd);
      },
      handleDrop: (c, h, d, p) => (s = null, !p && d.content.size === 0),
      clipboardTextSerializer(c) {
        let h = n(), { content: d, openStart: p, openEnd: y } = c;
        if (d.childCount > 1) {
          let M = [];
          if (d.forEach((T) => {
            if (T.type !== Vd)
              M.push(T);
          }), M.length < d.childCount)
            d = ct.model.Fragment.fromArray(M);
        } else if (d.firstChild && d.firstChild.type === Vd)
          return "";
        while (d.childCount === 1 && p > 0 && y > 0 && (d.firstChild.type === tc || d.firstChild.type === Fi))
          d = d.firstChild.content, p--, y--;
        let v = d.childCount === 1 ? d.firstChild : null;
        if (v && v.isTextblock && (p > 0 && y > 0 || Bi(v))) {
          if (v.type === qd)
            return v.textContent;
          return xr(To(ct.model.Fragment.from($d.create(null, v.content))), { eol: h });
        }
        if (d.firstChild && (d.firstChild.type === Fi || Bi(d.firstChild)))
          return xr(To(ct.model.Fragment.from(J0(d))), { eol: h });
        return xr(To(d), { eol: h });
      }
    };
  };

  en();
  var gr = "notes-own", Yr = (e) => ms($n(e)), ic = (e) => {
    let t = [];
    return e.forEach((n) => {
      if (n.type === _t.nodes.image)
        t.push(n.attrs.href);
    }), t;
  }, G0 = (e) => {
    let { blocks: t, eol: n } = Jf(e);
    return xr(t, { eol: n });
  }, nh = ["src", "delimiter"], oc = (e, t) => e.type === t.type && Object.keys(e.attrs).every((n) => nh.includes(n) || e.attrs[n] === t.attrs[n]) && (e.inlineContent || e.isLeaf ? e.content.eq(t.content) : e.childCount === t.childCount && e.content.content.every((n, r) => oc(n, t.child(r)))), sc = (e, t, n, r) => {
    for (let c of nh)
      if (Object.hasOwn(e.attrs, c) && e.attrs[c] !== t.attrs[c])
        r.push({ pos: n, k: c, val: t.attrs[c] });
    if (e.inlineContent || e.isLeaf)
      return;
    let s = n + 1;
    for (let c = 0;c < e.childCount; c++) {
      let h = e.child(c);
      sc(h, t.child(c), s, r), s += h.nodeSize;
    }
  }, Xd = (e) => !!e && (e.type.spec.tableRole === "cell" || e.type.spec.tableRole === "header_cell"), X0 = (e) => e.childCount === 1 && e.firstChild.type === _t.nodes.paragraph && e.firstChild.content.size === 0, Yd = (e, t, n) => e.type === _t.nodes.item && !!e.attrs.task && (n ? e.textContent === t : e.textContent.startsWith(t)), nc = (e) => {
    let t = [], n = 0;
    return e.forEach((r) => {
      t.push(n), n += r.nodeSize;
    }), t;
  }, Qd = (e, t) => {
    let n = 0, r = e.length - 1;
    while (n < r) {
      let s = n + r + 1 >> 1;
      if (e[s] <= t)
        n = s;
      else
        r = s - 1;
    }
    return [n, t - e[n]];
  }, Y0 = 2166136261, Q0 = 16777619, rc = (e, t) => {
    for (let n = 0;n < t.length; n++)
      e = Math.imul(e ^ t.charCodeAt(n), Q0);
    return e;
  }, rh = (e, t) => {
    if (e = rc(e, `${t.type.name}\x00${t.nodeSize}\x00${t.childCount}\x00`), t.isText)
      return rc(e, `${t.text}\x02`);
    for (let n = 0;n < t.childCount; n++)
      e = rh(e, t.child(n));
    return rc(e, "\x01");
  }, Zd = (e, t) => {
    let n = Y0;
    for (let r = 0;r <= t && r < e.childCount; r++)
      n = rh(n, e.child(r));
    return n >>> 0;
  }, eh = (e, t) => {
    for (let n = 0;n < e.childCount; n++)
      if (e.child(n).textContent === t)
        return n;
    return -1;
  }, th = (e, t) => e.getBoundingClientRect().top - t.getBoundingClientRect().top + t.scrollTop, oh = (e) => {
    let t = e.input.hideSelectionGuard;
    if (e.destroy(), t)
      e.dom.ownerDocument.removeEventListener("selectionchange", t);
  }, sh = (e, t) => {
    let { EditorView: n, Decoration: r, DecorationSet: s } = ct.view, { EditorState: c, Plugin: h, Selection: d, TextSelection: p, NodeSelection: y } = ct.state, { history: v } = ct.history, { gapCursor: M } = ct.gapcursor, T = new h({
      props: {
        decorations: (J) => X0(J.doc) ? s.create(J.doc, [r.node(0, J.doc.firstChild.nodeSize, { class: "notes-empty", "data-placeholder": t.placeholder })]) : null
      }
    }), P = (J) => J.depth ? J.before(1) : -1, I = (J, ge, Me) => {
      let Re = [];
      for (let Fe of ge === Me ? [ge] : [ge, Me])
        if (Fe >= 0)
          Re.push(r.node(Fe, Fe + J.doc.nodeAt(Fe).nodeSize, { class: "notes-caret" }));
      return { a: ge, b: Me, set: s.create(J.doc, Re) };
    }, Y = new h({
      state: {
        init: (J, ge) => I(ge, P(ge.selection.$from), P(ge.selection.$to)),
        apply(J, ge, Me, Re) {
          if (!J.docChanged && !J.selectionSet)
            return ge;
          let Fe = P(Re.selection.$from), Ke = P(Re.selection.$to);
          return !J.docChanged && Fe === ge.a && Ke === ge.b ? ge : I(Re, Fe, Ke);
        }
      },
      props: {
        decorations(J) {
          return this.getState(J).set;
        }
      }
    }), ve = xd(), V = [
      Od(),
      ...Xf(),
      ...Cd(t.keys, zi, ve, () => xe()),
      ve,
      Rd(gr),
      Md(gr),
      nd(gr),
      ...Zl(),
      v(),
      M(),
      T,
      Y,
      ...t.plugins
    ], q = (J, ge) => c.create({ doc: J, plugins: V, selection: ge ? d.atEnd(J) : d.atStart(J) }), F = yo(t.scroller), H = [], Q = null, le = null, Ce = (J, ge) => {
      for (let Me of ge) {
        let Re = Me.mapResult(J, -1);
        if (Re.deletedAcross)
          return null;
        J = Re.pos;
      }
      return J;
    }, Qe = (J, ge) => J.resolve(ge).index(0), He = () => ({ doc: ne.state.doc, at: H.length, follow: le }), Be = (J) => {
      H = H.slice(J.at), Q = { doc: J.doc, followed: J.follow === null ? null : Qe(J.doc, J.follow) };
    }, We = !0, Oe = Gd(() => ne), ne = new n({ mount: e }, {
      state: q(Yr(""), !1),
      editable: () => We,
      attributes: { class: "notes-text", spellcheck: "true" },
      nodeViews: Tl(() => xe(), t.due, F, t.pictureActions),
      ...Oe,
      ...t.props,
      dispatchTransaction(J) {
        if (!We && J.docChanged && !J.getMeta(gr))
          return;
        let ge = ne.state.doc, { state: Me, transactions: Re } = ne.state.applyTransaction(J);
        if (!We && Me.doc !== ge && !J.getMeta(gr))
          return;
        if (ne.updateState(Me), Me.doc !== ge) {
          for (let Fe of Re) {
            if (!Fe.docChanged)
              continue;
            if (H.push(...Fe.mapping.maps), le !== null)
              le = Ce(le, Fe.mapping.maps);
          }
          if (!J.getMeta(gr))
            t.edited();
        }
        t.changed();
      },
      handleDOMEvents: {
        ...Oe.handleDOMEvents,
        ...t.props && t.props.handleDOMEvents,
        focus: (J) => {
          if (!J.input.mouseDown)
            return !1;
          if (J.input.lastFocus = Date.now(), !J.focused)
            J.domObserver.stop(), J.dom.classList.add("ProseMirror-focused"), J.domObserver.start(), J.focused = !0;
          return !0;
        },
        blur: () => (ye(), t.blurred(), !1),
        input: () => !1
      }
    }), Ne = () => {
      if (!ne.hasFocus() || ne.composing)
        return null;
      let J = ne.domSelectionRange();
      if (!J.anchorNode || !J.focusNode || !ne.dom.contains(J.anchorNode) || !ne.dom.contains(J.focusNode))
        return null;
      try {
        let { doc: ge } = ne.state;
        return p.between(ge.resolve(ne.posAtDOM(J.anchorNode, J.anchorOffset)), ge.resolve(ne.posAtDOM(J.focusNode, J.focusOffset)));
      } catch (ge) {
        return null;
      }
    };
    Q = { doc: ne.state.doc, followed: null };
    let he = (J, ge) => {
      let Me = 0;
      for (let Re = 0;Re < ge; Re++)
        Me += J.child(Re).nodeSize;
      return Me;
    }, pe = (J, ge) => {
      let Me = Q.doc;
      if (!(Number.isInteger(J) && J >= 0 && J < Me.childCount) || !Yd(Me.child(J), ge, !1))
        return;
      let Re = Ce(he(Me, J) + 1, H);
      return Re === null ? null : Qe(ne.state.doc, Re);
    }, xe = () => {
      if (!(ne.state.selection instanceof p))
        return !1;
      let J = Ne();
      if (!J || J.eq(ne.state.selection))
        return !1;
      return ne.dispatch(ne.state.tr.setSelection(J)), !0;
    }, ye = () => {
      if (!ne.isDestroyed)
        ne.dispatch(_d(ne.state.tr));
    };
    return {
      view: ne,
      reveal: (J, ge, Me, { scrollOnly: Re = !1 } = {}) => {
        let { doc: Fe } = ne.state, Ke = (be, X) => Yd(Fe.child(be), ge, X), nt = -1;
        for (let be of [!0, !1]) {
          if (nt < 0 && J < Fe.childCount && Ke(J, be))
            nt = J;
          for (let X = 0;nt < 0 && X < Fe.childCount; X++)
            if (Ke(X, be))
              nt = X;
        }
        if (nt < 0)
          return !1;
        let ke = nc(Fe)[nt];
        if (!Re) {
          if (ne.dispatch(ne.state.tr.setSelection(p.create(Fe, ke + Fe.child(nt).nodeSize - 1)).setMeta(gr, !0).setMeta("addToHistory", !1)), ne.focus(), le = ke + 1, !H.length)
            Q.followed = nt;
        }
        let $e = ne.nodeDOM(ke);
        if (Me.scrollTop = th($e, Me) - (Me.clientHeight - $e.offsetHeight) / 2, !Re)
          $e.classList.remove("notes-flash"), $e.offsetWidth, $e.classList.add("notes-flash"), $e.addEventListener("animationend", () => $e.classList.remove("notes-flash"), { once: !0 });
        return !0;
      },
      load(J, { atEnd: ge = !1, focus: Me = !1, doc: Re = null } = {}) {
        if (ne.updateState(q(Re || Yr(J), ge)), H = [], le = null, Q = { doc: ne.state.doc, followed: null }, Me)
          ne.focus();
        t.changed();
      },
      text: () => G0(ne.state.doc),
      refresh(J) {
        let ge = ne.state.doc, Me = Yr(J), Re = 0;
        while (Re < ge.childCount && Re < Me.childCount && oc(ge.child(Re), Me.child(Re)))
          Re++;
        let Fe = ge.childCount, Ke = Me.childCount;
        while (Fe > Re && Ke > Re && oc(ge.child(Fe - 1), Me.child(Ke - 1)))
          Fe--, Ke--;
        let nt = [], ke = 0;
        for (let Z = 0;Z < Re; Z++) {
          let K = ge.child(Z);
          sc(K, Me.child(Z), ke, nt), ke += K.nodeSize;
        }
        let $e = ke;
        for (let Z = Re;Z < Fe; Z++)
          $e += ge.child(Z).nodeSize;
        let be = $e;
        for (let Z = Fe, K = Ke;Z < ge.childCount; Z++, K++) {
          let se = ge.child(Z);
          sc(se, Me.child(K), be, nt), be += se.nodeSize;
        }
        let X = ge.attrs.eol !== Me.attrs.eol, oe = Re !== Fe || Re !== Ke;
        if (!oe && !X && !nt.length)
          return !1;
        let ie = ne.state.tr, re = ne.state.selection instanceof p ? Ne() : null;
        if (re)
          ie.setSelection(re);
        for (let Z of nt)
          ie.setNodeAttribute(Z.pos, Z.k, Z.val);
        if (oe) {
          let Z = [];
          for (let K = Re;K < Ke; K++)
            Z.push(Me.child(K));
          ie.replaceWith(ke, $e, Z);
        }
        if (X)
          ie.setDocAttribute("eol", Me.attrs.eol);
        return ne.dispatch(ie.setMeta(gr, !0).setMeta("addToHistory", !1)), !0;
      },
      sync: xe,
      leave: ye,
      mark: (J) => {
        let { doc: ge, selection: Me } = ne.state, Re = nc(ge), Fe = Me instanceof ct.tables.CellSelection ? "cells" : Me instanceof y ? "node" : "text", Ke = Qd(Re, Fe === "cells" ? Me.$anchorCell.pos : Me.anchor), nt = Qd(Re, Fe === "cells" ? Me.$headCell.pos : Me.head), ke = J.getBoundingClientRect(), $e = 0, be = Re.length - 1;
        while ($e < be) {
          let ie = $e + be >> 1;
          if (ne.nodeDOM(Re[ie]).getBoundingClientRect().bottom > ke.top)
            be = ie;
          else
            $e = ie + 1;
        }
        let X = [];
        for (let ie = $e;ie < Re.length; ie++) {
          let re = ne.nodeDOM(Re[ie]);
          if (re.getBoundingClientRect().top >= ke.bottom)
            break;
          if (re.classList.contains("notes-table") && re.scrollLeft)
            X.push([ie, re.scrollLeft]);
        }
        let oe = Math.max(Ke[0], nt[0], $e);
        return {
          kind: Fe,
          anchor: Ke,
          head: nt,
          first: [$e, ke.top - ne.nodeDOM(Re[$e]).getBoundingClientRect().top],
          last: oe,
          sig: Zd(ge, oe),
          headText: ge.child(nt[0]).textContent,
          firstText: ge.child($e).textContent,
          tables: X,
          focused: ne.hasFocus()
        };
      },
      place: (J, ge, { scrollOnly: Me = !1 } = {}) => {
        let { doc: Re } = ne.state, Fe = nc(Re);
        if (!J || typeof J !== "object" || !Fe.length)
          return;
        let nt = Number.isInteger(J.last) && J.last >= 0 && J.last < Re.childCount && Zd(Re, J.last) === J.sig, ke = (re) => {
          if (!Array.isArray(re) || re.length < 2)
            return -1;
          let [Z, K] = re;
          if (!Number.isInteger(Z) || Z < 0 || Z >= Fe.length || Z > J.last)
            return -1;
          if (!Number.isInteger(K) || K < 0 || K > Re.child(Z).nodeSize)
            return -1;
          let se = Fe[Z] + K;
          return se <= Re.content.size ? se : -1;
        }, $e = Array.isArray(J.first) && J.first.length >= 2 && Number.isInteger(J.first[0]) && J.first[0] >= 0 && J.first[0] < Fe.length && Number.isFinite(J.first[1]), be = $e ? J.first[0] : 0, X = $e ? J.first[1] : 0, oe = null;
        if (nt) {
          let re = ke(J.anchor), Z = ke(J.head);
          if (re >= 0 && Z >= 0)
            try {
              if (J.kind === "cells") {
                let K = Re.resolve(re), se = Re.resolve(Z);
                if (K.depth >= 2 && se.depth >= 2 && K.parent.type.spec.tableRole === "row" && se.parent.type.spec.tableRole === "row" && Xd(K.nodeAfter) && Xd(se.nodeAfter) && K.node(-1).type.spec.tableRole === "table" && K.start(-1) === se.start(-1))
                  oe = ct.tables.CellSelection.create(Re, re, Z);
              } else if (J.kind === "node") {
                let K = Re.resolve(re);
                if (K.nodeAfter && y.isSelectable(K.nodeAfter))
                  oe = new y(K);
              } else
                oe = p.between(Re.resolve(re), Re.resolve(Z));
            } catch (K) {
              console.warn(`notes place selection fallback: ${K && K.name || typeof K}`);
            }
        }
        if (!oe) {
          let re = typeof J.headText === "string" ? eh(Re, J.headText) : -1;
          if (oe = re >= 0 && d.findFrom(Re.resolve(Fe[re]), 1) || d.atStart(Re), !nt || !$e) {
            let Z = typeof J.firstText === "string" ? eh(Re, J.firstText) : -1;
            if (Z >= 0) {
              if (be = Z, !$e)
                X = 0;
            } else
              be = Math.max(re, 0), X = 0;
          }
        }
        if (!Me)
          ne.dispatch(ne.state.tr.setSelection(oe).setMeta(gr, !0).setMeta("addToHistory", !1));
        let ie = ne.nodeDOM(Fe[be]);
        if (ie) {
          ge.scrollTop = th(ie, ge) + X;
          let re = ge.getBoundingClientRect().top - X - ie.getBoundingClientRect().top;
          if (Math.abs(re) >= 0.25) {
            let Z = (parseFloat(ge.style.getPropertyValue("--place-shim")) || 0) + re, K = Math.round(Z);
            Z -= K, ge.style.setProperty("--place-shim", `${Z}px`), ge.scrollTop -= K;
          }
        }
        if (F.now(), !nt || !Array.isArray(J.tables))
          return;
        for (let re of J.tables) {
          if (!Array.isArray(re) || re.length < 2)
            continue;
          let [Z, K] = re;
          if (!Number.isInteger(Z) || Z < 0 || Z >= Fe.length || !Number.isFinite(K))
            continue;
          let se = ne.nodeDOM(Fe[Z]);
          if (se && se.classList && se.classList.contains("notes-table"))
            se.scrollLeft = K;
        }
      },
      snap: He,
      rebase: Be,
      carry: pe,
      followed: () => Q.followed,
      now: () => F.now(),
      focus: () => ne.focus(),
      setEditable(J) {
        let ge = !!J;
        if (We === ge)
          return;
        if (We = ge, !ne.isDestroyed)
          ne.setProps({ editable: () => We });
      },
      relabel: () => Dl(ne.dom, t.due),
      destroy: () => {
        oh(ne), F.destroy();
      }
    };
  }, ih = (e, t, n) => {
    let { EditorView: r } = ct.view, { EditorState: s } = ct.state, c = Zl(), h = (y, v) => s.create({ doc: v || Yr(y), plugins: c }), d = yo(n), p = new r({ mount: e }, {
      state: h(""),
      editable: () => !1,
      attributes: { class: "notes-text notes-readonly" },
      nodeViews: Tl(() => {}, { ...t, open: null }, d),
      markViews: bi((y) => y.attrs.href, { interactive: !0 })
    });
    return {
      show: (y, v = null) => p.updateState(h(y, v)),
      now: () => d.now(),
      relabel: () => Dl(p.dom, t),
      destroy: () => {
        oh(p), d.destroy();
      }
    };
  };

  Cr();
  en();
  var Z0 = 8640000000000000, Dr = (e, t) => !!e && !!t && e.kind === t.kind && e.id === t.id, lh = (e, t, n) => {
    let { lang: r } = t, s = Ze("div", "notes-editor-bar"), c = Ze("span", "notes-meta"), h = Ze("button", "notes-btn", r("notes_restore"));
    h.type = "button";
    let d = Ze("button", "notes-btn danger", r("notes_purge"));
    d.type = "button", s.append(h, d);
    let p = Ze("div", "notes-editor-wrap"), y = Ze("div", "notes-editor-body"), v = Ze("div", "notes-preview"), M = Ze("div"), T = Ze("div");
    M.appendChild(T);
    let P = Ze("div", "notes-preview-text"), I = Ze("div", "notes-preview-meta");
    v.append(M, P, I), y.append(c, v), p.appendChild(y);
    let Y = Ze("div", "notes-blank"), ve = Ze("span", "notes-blank-icon");
    ve.appendChild(Tt("delete")), Y.append(ve, Ze("p", "notes-blank-text", r("notes_preview_empty"))), e.append(s, p, Y);
    let V = typeof t.attachScrollbar === "function" ? t.attachScrollbar(y) : () => {}, q = new Intl.DateTimeFormat(r.locale || "ru-RU", { dateStyle: "medium", timeStyle: "short" }), F = null, H = 0, Q = !0, le = null, Ce = !1, Qe = !1, He = (ye) => {
      c.textContent = Number.isFinite(ye) && Math.abs(ye) <= Z0 ? Vn(r("notes_in_trash"), { time: q.format(ye) }) : "";
    }, Be = (ye, me, et) => {
      F = ye;
      let Ve = ye.kind === "note";
      if (Ve)
        (le ||= ih(T, { lang: r, today: () => n.today() || Rn() }, y)).show(me, et);
      else if (le)
        le.show("");
      M.hidden = !Ve, P.hidden = Ve, cr(P, Ve ? "" : me), cr(I, ye.kind === "chaos" ? [ye.nick, ye.channel].filter(Boolean).join(" · ") : ""), I.hidden = !I.textContent, He(ye.trashedAt), Oe();
    }, We = (ye) => {
      if (!Q || !ye || !M.contains(ye))
        return;
      let me = ye.getAttribute("data-href");
      if (!me)
        return;
      let et = typeof t.openLink === "function" ? t.openLink : Gr;
      Promise.resolve(et(me, ye)).catch((Ve) => console.error("notes: preview link open failed", Ve));
    };
    M.addEventListener("click", (ye) => {
      let me = ye.target.closest && ye.target.closest("a[data-href]");
      if (!me || !M.contains(me))
        return;
      ye.preventDefault(), We(me);
    }), M.addEventListener("keydown", (ye) => {
      if (ye.key !== "Enter" || ye.repeat || ye.ctrlKey || ye.altKey || ye.metaKey || ye.shiftKey)
        return;
      let me = ye.target.closest && ye.target.closest("a[data-href]");
      if (!me || !M.contains(me))
        return;
      ye.preventDefault(), We(me);
    });
    let Oe = () => {
      s.hidden = !F, p.hidden = !F, Y.hidden = !!F;
    }, ne = () => {
      if (!Q)
        return;
      if (fr(s), H++, F = null, P.textContent = "", le)
        le.show("");
      Oe(), n.shown(null);
    }, Ne = async (ye) => {
      if (!Q)
        return;
      let me = ++H;
      if (!Dr(F, ye))
        fr(s);
      let et = ye.text ?? "", Ve = null, J = ye;
      if (ye.kind === "note") {
        let ge = await n.read("get", () => Qs(ye.id));
        if (!Q || me !== H)
          return;
        if (ge.error) {
          n.openFailed(ge.error);
          return;
        }
        if (!ge.note || ge.note.trashed !== !0) {
          ne();
          return;
        }
        if (et = ge.note.text ?? "", ge.note.trashedAt != null)
          J = { ...ye, trashedAt: ge.note.trashedAt };
        Ve = Yr(et);
        let Me = ic(Ve);
        if (Me.length)
          await Zs(Me);
        if (!Q || me !== H)
          return;
      }
      if (Be(J, et, Ve), y.scrollTop = 0, J.kind === "note")
        le.now();
      n.shown(`${J.kind}:${J.id}`);
    }, he = async () => {
      if (!Q || !F)
        return;
      if (Ce) {
        Qe = !0;
        return;
      }
      Ce = !0;
      try {
        do {
          Qe = !1;
          let ye = F;
          if (!ye)
            return;
          let me = H;
          if (ye.kind === "note") {
            let et = await n.read("get", () => Qs(ye.id));
            if (!Q || me !== H || !Dr(F, ye))
              continue;
            if (et.error) {
              if (et.error.reason === "not_found")
                ne();
              continue;
            }
            if (!et.note || et.note.trashed !== !0) {
              ne();
              continue;
            }
            let Ve = et.note.text ?? "", J = Yr(Ve), ge = ic(J);
            if (ge.length)
              await Zs(ge);
            if (!Q || me !== H || !Dr(F, ye))
              continue;
            let Me = { ...ye, text: Ve, trashedAt: et.note.trashedAt ?? ye.trashedAt }, Re = y.scrollTop;
            Be(Me, Ve, J), y.scrollTop = Re, le.now();
          } else if (ye.kind === "chaos") {
            let et = null, Ve = !1, J = !1, ge = 0;
            for (let Re = 0;Re < 50; Re++) {
              let Fe = await n.read("list", () => Ur({ view: "trash", offset: ge, limit: 100 }));
              if (!Q || me !== H || !Dr(F, ye) || Fe.error || Qe) {
                J = !0;
                break;
              }
              let nt = (Array.isArray(Fe.items) ? Fe.items : []).find((ke) => ke && ke.kind === "chaos" && ke.id === ye.id);
              if (nt) {
                et = nt;
                break;
              }
              if (Fe.next == null) {
                Ve = !0;
                break;
              }
              if (!Number.isInteger(Fe.next) || Fe.next <= ge) {
                J = !0;
                break;
              }
              ge = Fe.next;
            }
            if (!Q || me !== H || !Dr(F, ye) || J)
              continue;
            if (!et) {
              if (Ve)
                ne();
              continue;
            }
            let Me = y.scrollTop;
            Be(et, et.text ?? "", null), y.scrollTop = Me;
          }
        } while (Qe && Q);
      } finally {
        Ce = !1;
      }
    }, pe = !1, xe = async (ye) => {
      if (!Q || pe)
        return;
      let me = F;
      if (!me)
        return;
      pe = !0, fr(s), h.disabled = !0, d.disabled = !0;
      try {
        if (await n.act(ye, ye === "purge" ? { kind: me.kind, id: me.id, held: as() } : { kind: me.kind, id: me.id }) && Q && Dr(F, me))
          ne();
      } finally {
        if (pe = !1, Q)
          h.disabled = !1, d.disabled = !1;
      }
    };
    return h.addEventListener("click", () => xe("restore")), d.addEventListener("click", async () => {
      if (!Q || pe)
        return;
      let ye = F;
      if (!ye)
        return;
      if (await yi(s, r("notes_confirm_purge"), r) && Q && !pe && Dr(F, ye))
        xe("purge");
    }), Oe(), {
      show: Ne,
      refresh: he,
      async restore(ye) {
        if (await Ne(ye.item), !Q || !Dr(F, ye.item))
          return;
        if (y.scrollTop = ye.scroll, F.kind === "note")
          le.now();
      },
      snapshot: () => F ? { item: F, scroll: y.scrollTop } : null,
      clear: ne,
      relabel: () => {
        if (le)
          le.relabel();
      },
      dispose() {
        if (Q = !1, H++, fr(s), le)
          le.destroy();
        le = null, V();
      }
    };
  };

  Cr();

  dn();
  Cr();
  en();
  var Vi = "notes-due-target", Hi = "picked", ac = (e) => {
    let t = e.selection.$head;
    if (t.depth < 1)
      return null;
    let n = t.node(1);
    return n.type === _t.nodes.item && n.attrs.task ? t.before(1) : null;
  }, ch = (e, t, n) => {
    let { lang: r } = n, { Plugin: s, PluginKey: c } = ct.state, h = new c(Vi), d = null, p = !1, y = null, v = null, M = null, T = new s({
      key: h,
      state: {
        init: () => null,
        apply(ne, Ne) {
          let he = ne.getMeta(Vi);
          if (he !== void 0)
            return he;
          if (Ne === null || !ne.docChanged)
            return Ne;
          let pe = ne.mapping.mapResult(Ne, 1);
          return pe.deleted ? null : pe.pos;
        }
      },
      view: () => ({
        update(ne) {
          if (!p)
            return;
          let Ne = h.getState(ne.state), he = Ne === null ? null : ne.state.doc.nodeAt(Ne);
          if (!he || he.type !== _t.nodes.item || !he.attrs.task)
            He();
          else
            V();
        }
      })
    }), P = () => {
      let ne = t(), Ne = h.getState(ne.state), he = Ne === null ? null : ne.state.doc.nodeAt(Ne);
      return he && he.type === _t.nodes.item && he.attrs.task ? { pos: Ne, node: he } : null;
    }, I = (ne, Ne, he, pe) => {
      let xe = mt("button", ne);
      if (xe.type = "button", Ne)
        xe.appendChild(Tt(Ne));
      if (he != null)
        xe.appendChild(mt("span", "notes-due-label", he));
      if (pe !== void 0)
        xe.appendChild(mt("span", "notes-due-hint", pe));
      return xe;
    }, Y = () => {
      let ne = mt("div", "notes-due");
      ne.hidden = !0, ne.setAttribute("role", "dialog"), ne.setAttribute("aria-label", r("notes_due"));
      let Ne = I("notes-due-row", "notes-due-today", r("notes_due_today"), ""), he = I("notes-due-row", "notes-due-tomorrow", r("notes_due_tomorrow"), ""), pe = I("notes-due-row", "calendar", r("notes_due_next_week"), ""), xe = mt("div", "notes-due-head"), ye = mt("span", "notes-due-month"), me = I("notes-icon-btn notes-due-nav", "prev"), et = r("notes_due_prev_month");
      me.setAttribute("data-tooltip", et), me.setAttribute("aria-label", et);
      let Ve = I("notes-icon-btn notes-due-nav", "next"), J = r("notes_due_next_month");
      Ve.setAttribute("data-tooltip", J), Ve.setAttribute("aria-label", J), xe.append(ye, me, Ve);
      let ge = mt("div", "notes-due-grid");
      ge.setAttribute("role", "grid");
      let Me = [];
      for (let Ke = 0;Ke < 7; Ke++)
        Me.push(ge.appendChild(mt("span", "notes-due-wd")));
      let Re = mt("div", "notes-due-sep"), Fe = I("notes-due-row", "close", r("notes_due_remove"));
      return ne.append(Ne, he, pe, mt("div", "notes-due-sep"), xe, ge, Re, Fe), e.appendChild(ne), Ne.addEventListener("click", () => We(n.today())), he.addEventListener("click", () => We(lr(n.today(), 1))), pe.addEventListener("click", () => We(tl(n.today(), r.locale))), Fe.addEventListener("click", () => We(null)), me.addEventListener("click", () => F(-1)), Ve.addEventListener("click", () => F(1)), ge.addEventListener("click", (Ke) => {
        let nt = Ke.target.closest?.("[data-day]");
        if (nt && ge.contains(nt))
          We(nt.getAttribute("data-day"));
      }), ne.addEventListener("keydown", le), ne.addEventListener("focusout", (Ke) => {
        if (!ne.contains(Ke.relatedTarget))
          Be(!1);
      }), ne.addEventListener("mousedown", (Ke) => {
        if (!Ke.target.closest("button"))
          Ke.preventDefault();
      }), { box: ne, today: Ne, tomorrow: he, nextWeek: pe, title: ye, prev: me, next: Ve, grid: ge, weekdays: Me, days: [], removeSep: Re, remove: Fe };
    }, ve = () => {
      let { grid: ne, days: Ne } = d, he = el(r.locale), pe = n.today(), xe = P(), ye = xe ? xe.node.attrs.due : null, me = new Set(n.dueDays()), et = Jr(y), Ve = (Za(y) - he + 7) % 7, J = Math.ceil((Ve + Hu(y)) / 7) * 7;
      d.weekdays.forEach((Ke, nt) => {
        Ke.textContent = rs(lr("2024-01-07", he + nt), r, !0);
      });
      while (Ne.length < J) {
        let Ke = ne.appendChild(mt("button", "notes-due-day"));
        Ke.type = "button", Ke.setAttribute("role", "gridcell"), Ne.push(Ke);
      }
      let ge = [];
      for (let Ke = 0;Ke < J; Ke++) {
        let nt = et + (Ke - Ve) * Ru, ke = Ne[Ke];
        if (nt < Xa || nt > Ya) {
          ke.textContent = "", ke.tabIndex = -1, ke.removeAttribute("data-day"), ke.className = "notes-due-day out", ge.push(ke);
          continue;
        }
        let $e = Qa(nt);
        if (ke.disabled = !1, ke.textContent = String(Mr($e)[2]), ke.tabIndex = $e === v ? 0 : -1, ke.setAttribute("data-day", $e), ke.className = "notes-due-day", $e.slice(0, 7) !== y.slice(0, 7))
          ke.classList.add("out");
        if ($e === pe)
          ke.classList.add("today");
        if ($e === ye)
          ke.classList.add("sel");
        if (me.has($e))
          ke.classList.add("has");
      }
      let Me = Ne.splice(J);
      if (ge.includes(document.activeElement) || Me.includes(document.activeElement))
        Ne.find((Ke) => Ke.getAttribute("data-day") === v)?.focus();
      for (let Ke of ge)
        Ke.disabled = !0;
      for (let Ke of Me)
        Ke.remove();
      d.title.textContent = Vu(y, r);
      let Re = y <= Iu, Fe = y >= "9999-12-01";
      if (!Fe)
        d.next.disabled = !1;
      if (!Re)
        d.prev.disabled = !1;
      if (Re && document.activeElement === d.prev)
        d.next.focus();
      else if (Fe && document.activeElement === d.next)
        d.prev.focus();
      d.prev.disabled = Re, d.next.disabled = Fe;
    }, V = () => {
      let ne = P();
      if (!ne)
        return;
      let Ne = n.today();
      d.today.lastChild.textContent = rs(Ne, r), d.tomorrow.lastChild.textContent = rs(lr(Ne, 1), r);
      let he = tl(Ne, r.locale);
      d.nextWeek.lastChild.textContent = `${rs(he, r)}, ${$u(he, r)}`;
      let pe = !!ne.node.attrs.due;
      d.remove.hidden = !pe, d.removeSep.hidden = !pe;
    }, q = (ne) => {
      y = `${ne.slice(0, 7)}-01`, ve();
    }, F = (ne) => {
      let Ne = Lu(y, ne);
      v = Ne, q(Ne);
    }, H = (ne) => {
      if (v = lr(v, ne), v.slice(0, 7) !== y.slice(0, 7))
        q(v);
      else
        for (let he of d.grid.querySelectorAll("[data-day]"))
          he.tabIndex = he.getAttribute("data-day") === v ? 0 : -1;
      let Ne = d.grid.querySelector(`[data-day="${v}"]`);
      if (Ne)
        Ne.focus();
    }, Q = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }, le = (ne) => {
      if (ne.key === "Escape") {
        ne.preventDefault(), ne.stopPropagation(), Be(!0);
        return;
      }
      if (ne.key in Q && d.grid.contains(ne.target)) {
        ne.preventDefault(), v = ne.target.getAttribute("data-day") || v, H(Q[ne.key]);
        return;
      }
      if (ne.key === "Tab") {
        let Ne = [...d.box.querySelectorAll("button")].filter((pe) => !pe.hidden && !pe.disabled && pe.tabIndex >= 0 && pe.getClientRects().length), he = Ne.indexOf(document.activeElement);
        if (he < 0)
          return;
        ne.preventDefault(), Ne[(he + (ne.shiftKey ? Ne.length - 1 : 1)) % Ne.length].focus();
      }
    }, Ce = () => {
      let ne = P(), Ne = ne ? t().nodeDOM(ne.pos) : null;
      if (!Ne)
        return null;
      return Ne.querySelector(":scope > .pm-due, :scope > .pm-due-add") || Ne;
    }, Qe = () => {
      if (!p)
        return;
      if (!M || !M.isConnected) {
        if (M)
          M.classList.remove(Hi);
        if (M = Ce(), M)
          M.classList.add(Hi);
      }
      if (!M)
        return;
      let ne = M.getBoundingClientRect(), Ne = e.getBoundingClientRect(), he = e.currentCSSZoom || 1, pe = d.box.offsetWidth, xe = d.box.offsetHeight, ye = (ne.bottom - Ne.top) / he + 6;
      if (ye + xe > e.clientHeight - 8)
        ye = Math.max(8, (ne.top - Ne.top) / he - xe - 6);
      let me = Math.min(Math.max(8, (ne.left - Ne.left) / he - 8), Math.max(8, e.clientWidth - pe - 8));
      d.box.style.top = `${Math.round(ye)}px`, d.box.style.left = `${Math.round(me)}px`;
    }, He = () => {
      if (!p)
        return !1;
      if (p = !1, d.box.hidden = !0, n.scroller.removeEventListener("scroll", Qe), window.removeEventListener("resize", Qe), M)
        M.classList.remove(Hi);
      return M = null, !0;
    }, Be = (ne) => {
      if (!He())
        return;
      let Ne = t();
      if (!Ne.isDestroyed && h.getState(Ne.state) !== null)
        Ne.dispatch(Ne.state.tr.setMeta(Vi, null));
      if (ne)
        Ne.focus();
    }, We = (ne) => {
      let Ne = t(), he = P();
      if (Be(!1), he && he.node.attrs.due !== ne)
        Ne.dispatch(Ne.state.tr.setNodeMarkup(he.pos, null, { ...he.node.attrs, due: ne }));
      Ne.focus();
    }, Oe = (ne, Ne) => {
      let he = typeof ne === "function" ? ne() : ne, pe = t(), xe = he === void 0 || he === null ? null : pe.state.doc.nodeAt(he);
      if (!xe || xe.type !== _t.nodes.item || !xe.attrs.task)
        return !1;
      if (d ||= Y(), p)
        Be(!1);
      if (pe.dispatch(pe.state.tr.setMeta(Vi, he)), p = !0, v = xe.attrs.due || n.today(), q(v), V(), d.box.hidden = !1, M = Ne || Ce(), M)
        M.classList.add(Hi);
      return Qe(), n.scroller.addEventListener("scroll", Qe, { passive: !0 }), window.addEventListener("resize", Qe), d.today.focus(), !0;
    };
    return {
      plugin: T,
      open: Oe,
      command: (ne, Ne) => {
        let he = ac(ne);
        if (he === null)
          return !1;
        if (Ne)
          Oe(he, null);
        return !0;
      },
      active: (ne) => p && ac(ne) !== null && h.getState(ne) === ac(ne),
      close: () => Be(!1),
      relabel() {
        if (!p)
          return;
        ve(), V();
      },
      dispose() {
        if (Be(!1), d)
          d.box.remove();
        d = null;
      }
    };
  };

  en();
  dn();
  var n1 = ["notes-fmt-text", "notes-fmt-h1", "notes-fmt-h2", "notes-fmt-h3", "notes-fmt-h4", "notes-fmt-h5", "notes-fmt-h6"], r1 = { paragraph: "Ctrl+Shift+0", h1: "Ctrl+Shift+1", h2: "Ctrl+Shift+2", h3: "Ctrl+Shift+3" }, uh = (e, t) => {
    let { lang: n } = t, r = document.createElement("div");
    r.className = "notes-tools", r.addEventListener("mousedown", (V) => V.preventDefault());
    let s = document.createElement("button");
    s.type = "button", s.className = "notes-icon-btn notes-tool notes-tool-more", s.setAttribute("aria-label", n("notes_more_formatting")), s.title = n("notes_more_formatting"), s.appendChild(Tt("more"));
    let c = document.createElement("div");
    c.className = "notes-tools-extra";
    let h = (V) => s.setAttribute("aria-expanded", String(V));
    h(!1), s.addEventListener("click", () => {
      s.focus({ preventScroll: !0 }), h(s.getAttribute("aria-expanded") !== "true");
    }), r.addEventListener("focusout", (V) => {
      if (!r.contains(V.relatedTarget))
        h(!1);
    }), r.addEventListener("keydown", (V) => {
      if (V.key !== "Escape" || s.getAttribute("aria-expanded") !== "true")
        return;
      V.preventDefault(), V.stopPropagation(), h(!1), s.focus({ preventScroll: !0 });
    });
    let d = r, p = [], y = (V, q, F) => {
      let H = document.createElement("button");
      if (H.type = "button", H.className = "notes-icon-btn notes-tool", H.appendChild(Tt(V)), q)
        H.setAttribute("data-tooltip", q), H.setAttribute("aria-label", q);
      return H.addEventListener("click", () => {
        let Q = e();
        if (t.sync(), F.run(Q.state, Q.dispatch, Q), h(!1), !F.keepFocus)
          Q.focus();
      }), d.appendChild(H), p.push({ btn: H, ...F }), H;
    }, v = () => {
      let V = document.createElement("span");
      V.className = "notes-tools-sep", r.appendChild(V);
    }, M = (V, q) => q ? `${n(V)} (${q})` : n(V), T = y("notes-fmt-text", null, { run: md, active: (V) => Di(V) > 0 });
    v(), y("notes-fmt-bold", M("notes_fmt_bold", "Ctrl+B"), { run: mr("strong"), active: (V) => Cs(V, "strong") }), y("notes-fmt-italic", M("common:italic", "Ctrl+I"), { run: mr("em"), active: (V) => Cs(V, "em") }), y("notes-fmt-strike", M("notes_fmt_strike", "Ctrl+Shift+S"), { run: mr("strike"), active: (V) => Cs(V, "strike") }), y("notes-fmt-code", M("notes_fmt_code", "Ctrl+E"), { run: mr("code"), active: (V) => Cs(V, "code") }), y("link", M("notes_fmt_link", "Ctrl+K"), { run: t.link.command, active: t.link.active, keepFocus: !0 }), v(), r.append(s, c), d = c, y("notes-fmt-bullet", M("notes_fmt_bullet", "Ctrl+Shift+8"), { run: Nn("bullet"), active: (V) => Ms(V, "bullet") }), y("notes-fmt-ordered", M("notes_fmt_ordered", "Ctrl+Shift+7"), { run: Nn("ordered"), active: (V) => Ms(V, "ordered") }), y("notes-fmt-task", M("notes_fmt_task", "Ctrl+Shift+9"), { run: Nn("task"), active: (V) => Ms(V, "task") }), y("calendar", M("notes_due"), { run: t.due.command, active: t.due.active, keepFocus: !0 }), y("notes-fmt-quote", M("notes_fmt_quote"), { run: Nn("quote"), active: (V) => Ms(V, "quote") }), y("notes-fmt-code-block", M("notes_fmt_code_block"), { run: yd, active: vd });
    let P = y("notes-fmt-table", null, {
      run: (V, q, F) => {
        if (!En(V)) {
          if (!td(V, q))
            return !1;
          if (q)
            F.focus();
          return !0;
        }
        if (q) {
          let H = P.getBoundingClientRect();
          t.table.open({ x: H.left, y: H.bottom });
        }
        return !0;
      },
      active: En,
      keepFocus: !0
    });
    y("notes-image-plus", M("notes_image"), {
      run: (V, q) => {
        if (q)
          t.pick();
        return !0;
      },
      active: () => !1
    }), y("notes-fmt-rule", M("notes_fmt_rule"), { run: kd, active: () => !1 });
    let I = null, Y = -1;
    return { el: r, update: () => {
      let { state: V } = e();
      if (I && I.doc === V.doc && I.selection.eq(V.selection) && I.storedMarks === V.storedMarks)
        return;
      I = { doc: V.doc, selection: V.selection, storedMarks: V.storedMarks };
      for (let le of p) {
        let Ce = le.run(V), Qe = Ce && le.active(V);
        le.btn.disabled = !Ce, le.btn.classList.toggle("active", Qe), le.btn.setAttribute("aria-pressed", String(Qe));
      }
      let q = Di(V);
      if (q !== Y)
        T.replaceChildren(Tt(n1[q]));
      Y = q;
      let F = ql(V), H = `${F === "paragraph" ? n("notes_fmt_text") : Vn(n("notes_fmt_heading"), { n: F[1] })} (${r1[F]})`;
      T.setAttribute("data-tooltip", H), T.setAttribute("aria-label", H);
      let Q = n(En(V) ? "notes_table_menu" : "notes_fmt_table");
      P.setAttribute("data-tooltip", Q), P.setAttribute("aria-label", Q);
    } };
  };

  en();
  dn();
  var Wi = "notes-link-target", s1 = /^[^\s/:?#@]+\.[^\s/:?#.]{2,}(?:[/:?#]\S*)?$/u, i1 = /^(?:localhost|\[[0-9a-f:.]+\]|[^\s/:?#@]+\.[^\s/:?#.]{2,}|(?:\d{1,3}\.){3}\d{1,3}):\d{1,5}(?:[/?#]\S*)?$/iu, As = (e) => {
    let { $from: t, $to: n } = e.selection;
    if (!t.sameParent(n) || !t.parent.inlineContent)
      return null;
    let r = _t.marks.link, s = t.start(), c = t.parentOffset, h = n.parentOffset, d = null, p = null, y = (v) => !!v && v.from <= c && h <= v.to;
    if (t.parent.forEach((v, M) => {
      let T = r.isInSet(v.marks);
      if (d && T && d.mark.eq(T)) {
        d.to = M + v.nodeSize;
        return;
      }
      if (!p && y(d))
        p = d;
      d = T ? { from: M, to: M + v.nodeSize, mark: T } : null;
    }), !p && y(d))
      p = d;
    return p && { from: s + p.from, to: s + p.to, mark: p.mark };
  }, a1 = (e) => {
    let { $from: t, $to: n, empty: r, $cursor: s } = e.selection, c = _t.marks.link;
    if (r)
      return !!s && s.parent.type.allowsMarkType(c);
    let h = !1;
    return e.doc.nodesBetween(t.pos, n.pos, (d) => {
      if (d.inlineContent && d.type.allowsMarkType(c))
        h = !0;
      return !h && !d.inlineContent;
    }), h;
  }, l1 = (e) => {
    let t = e.trim();
    if (!t)
      return "";
    if ((i1.test(t) || !URL.canParse(t) && s1.test(t)) && URL.canParse(`https://${t}`))
      return `https://${t}`;
    return t;
  }, fh = (e, t, n) => {
    let r = n && typeof n.openLink === "function" ? n.openLink : Gr;
    Promise.resolve(r(e, t)).catch((s) => console.error("notes: link open failed", s));
  }, dh = (e, t, n) => {
    let { lang: r } = n, { Plugin: s, PluginKey: c } = ct.state, h = new c(Wi), d = null, p = !1, y = new s({
      key: h,
      state: {
        init: () => null,
        apply(V, q) {
          let F = V.getMeta(Wi);
          if (F !== void 0)
            return F;
          if (!q || !V.docChanged)
            return q;
          let H = V.mapping.map(q.from, 1), Q = V.mapping.map(q.to, -1);
          return H < Q ? { from: H, to: Q } : null;
        }
      },
      props: {
        decorations(V) {
          let q = h.getState(V), { Decoration: F, DecorationSet: H } = ct.view;
          return q ? H.create(V.doc, [F.inline(q.from, q.to, { class: Wi })]) : null;
        }
      }
    }), v = (V) => {
      let q = t();
      if (h.getState(q.state) !== V)
        q.dispatch(q.state.tr.setMeta(Wi, V));
    }, M = () => {
      if (!p)
        return;
      let V = t(), { from: q, to: F } = V.state.selection, H = V.coordsAtPos(q), Q = V.coordsAtPos(F), le = e.getBoundingClientRect(), Ce = e.currentCSSZoom || 1, Qe = d.el.offsetWidth, He = d.el.offsetHeight, Be = (Q.bottom - le.top) / Ce + 6;
      if (Be + He > e.clientHeight - 8)
        Be = Math.max(8, (H.top - le.top) / Ce - He - 6);
      let We = Math.min(Math.max(8, (H.left - le.left) / Ce), Math.max(8, e.clientWidth - Qe - 8));
      d.el.style.top = `${Math.round(Be)}px`, d.el.style.left = `${Math.round(We)}px`;
    }, T = (V) => {
      if (!p)
        return;
      if (p = !1, d.el.hidden = !0, n.scroller.removeEventListener("scroll", M), window.removeEventListener("resize", M), v(null), V)
        t().focus();
    }, P = () => {
      let V = t(), q = l1(d.input.value);
      T(!1);
      let { state: F } = V, H = _t.marks.link, Q = As(F), le = F.tr;
      if (!q) {
        if (Q)
          Yl(le.removeMark(Q.from, Q.to, H), Q.from, Q.to);
      } else if (Q)
        le.removeMark(Q.from, Q.to, H).addMark(Q.from, Q.to, H.create({ href: q, title: Q.mark.attrs.title, auto: !1 }));
      else if (!F.selection.empty) {
        let { from: Ce, to: Qe } = F.selection;
        le.removeMark(Ce, Qe, H).addMark(Ce, Qe, H.create({ href: q, title: null, auto: !1 }));
      } else {
        let Ce = F.selection.from;
        le.insertText(q, Ce).addMark(Ce, Ce + q.length, H.create({ href: q, title: null, auto: !1 }));
      }
      if (le.docChanged)
        V.dispatch(le.scrollIntoView());
      V.focus();
    }, I = (V, q, F) => {
      let H = document.createElement("button");
      return H.type = "button", H.className = F ? "notes-icon-btn danger" : "notes-icon-btn", H.appendChild(Tt(V)), H.setAttribute("data-tooltip", q), H.setAttribute("aria-label", q), H.addEventListener("mousedown", (Q) => Q.preventDefault()), H;
    }, Y = () => {
      let V = document.createElement("div");
      V.className = "notes-link", V.hidden = !0;
      let q = document.createElement("input");
      q.type = "text", q.className = "notes-link-input", q.spellcheck = !1, q.placeholder = r("notes_link_address");
      let F = I("notes-check", `${r("common:apply")} (Enter)`), H = I("external", r("notes_link_open")), Q = I("notes-unlink", r("notes_link_remove"), !0);
      return V.append(q, F, H, Q), e.appendChild(V), V.addEventListener("keydown", (le) => {
        if (le.key === "Enter" && le.target === q)
          le.preventDefault(), P();
        else if (le.key === "Escape")
          le.preventDefault(), le.stopPropagation(), T(!0);
      }), F.addEventListener("click", P), H.addEventListener("click", () => {
        let le = As(t().state);
        if (le)
          fh(le.mark.attrs.href, t().dom, n);
        T(!0);
      }), Q.addEventListener("click", () => {
        let le = t(), Ce = As(le.state);
        if (T(!1), Ce)
          le.dispatch(Yl(le.state.tr.removeMark(Ce.from, Ce.to, _t.marks.link), Ce.from, Ce.to).scrollIntoView());
        le.focus();
      }), V.addEventListener("focusout", (le) => {
        if (!V.contains(le.relatedTarget))
          T(!1);
      }), { el: V, input: q, openBtn: H, removeBtn: Q };
    };
    return {
      command: (V, q) => {
        if (!a1(V))
          return !1;
        if (!q)
          return !0;
        d ||= Y();
        let F = As(V);
        d.input.value = F ? F.mark.attrs.href : "", d.openBtn.hidden = !F, d.removeBtn.hidden = !F;
        let { from: H, to: Q, empty: le } = V.selection;
        return v(F ? { from: F.from, to: F.to } : le ? null : { from: H, to: Q }), p = !0, d.el.hidden = !1, M(), n.scroller.addEventListener("scroll", M, { passive: !0 }), window.addEventListener("resize", M), d.input.focus(), d.input.select(), !0;
      },
      plugin: y,
      props: {
        markViews: bi((V) => `${V.attrs.href} (${r("notes_link_hint")})`),
        handleClick(V, q, F) {
          if (!F.ctrlKey || F.altKey || F.shiftKey || F.metaKey)
            return !1;
          let H = F.target.closest && F.target.closest("a[data-href]");
          if (!H || !V.dom.contains(H))
            return !1;
          return fh(H.getAttribute("data-href"), V.dom, n), !0;
        }
      },
      active: (V) => !!As(V),
      close: () => T(!1),
      dispose() {
        if (T(!1), d)
          d.el.remove();
        d = null;
      }
    };
  };

  en();
  var u1 = (e) => [
    ["rowAbove", e("notes_table_row_above"), rd, "notes-table-row-above"],
    ["rowBelow", e("notes_table_row_below"), od, "notes-table-row-below"],
    ["colLeft", e("notes_table_col_left"), sd, "notes-table-col-left"],
    ["colRight", e("notes_table_col_right"), id, "notes-table-col-right"],
    null,
    ["notes-align-left", e("notes_table_align_left"), Ni("left"), "notes-align-left", "left"],
    ["notes-align-center", e("notes_table_align_center"), Ni("center"), "notes-align-center", "center"],
    ["notes-align-right", e("notes_table_align_right"), Ni("right"), "notes-align-right", "right"],
    null,
    ["deleteRow", e("notes_table_row_delete"), ad, "delete"],
    ["deleteColumn", e("notes_table_col_delete"), ld, "delete"],
    ["deleteTable", e("notes_table_delete"), cd, "delete"]
  ], hh = (e) => {
    let t = e && e.nodeType === 3 ? e.parentElement : e;
    return t && t.closest ? t.closest("td, th") : null;
  }, ph = (e, t) => {
    let n = u1(t.lang), r = new Map(n.filter(Boolean).map(([y, , v]) => [y, v])), s = 0, c = async (y) => {
      let { state: v } = e();
      if (!En(v))
        return !1;
      let M = ++s, T = $l(v), P = n.map((V) => {
        if (!V)
          return null;
        let [q, F, H, Q, le] = V;
        return { id: q, label: F, enabled: H(v), icon: le && le === T ? "notes-check" : Q };
      }), Y = await (t && typeof t.contextMenu === "function" ? t.contextMenu : ll)(P, y);
      if (M !== s)
        return !0;
      let ve = e();
      if (Y && r.has(Y) && En(ve.state))
        r.get(Y)(ve.state, ve.dispatch, ve);
      return ve.focus(), !0;
    }, h = (y) => c(y).catch((v) => (console.error("notes table menu failed", v), !1)), d = (y, v, M) => {
      let { CellSelection: T } = ct.tables;
      if (y.state.selection instanceof T) {
        if (M.classList.contains("selectedCell"))
          return;
      } else
        t.sync();
      let { doc: P, selection: I } = y.state, Y = P.resolve(y.posAtDOM(M, 0));
      if (!(I instanceof T) && I.from >= Y.start() && I.to <= Y.end())
        return;
      let ve = y.posAtCoords({ left: v.clientX, top: v.clientY }), V = ve && ve.pos >= Y.start() && ve.pos <= Y.end() ? ve.pos : Y.end();
      y.dispatch(y.state.tr.setSelection(ct.state.TextSelection.create(P, V)));
    };
    return {
      plugin: new ct.state.Plugin({
        props: {
          handleDOMEvents: {
            mousedown(y, v) {
              if (v.button !== 2 || !(y.state.selection instanceof ct.tables.CellSelection))
                return !1;
              let M = hh(v.target);
              if (M && y.dom.contains(M) && M.classList.contains("selectedCell"))
                v.preventDefault();
              return !1;
            },
            contextmenu(y, v) {
              let M = hh(v.target), T = v.button === 2;
              if (T) {
                if (!M || !y.dom.contains(M))
                  return !1;
                d(y, v, M);
              } else
                t.sync();
              if (!En(y.state))
                return !1;
              v.preventDefault();
              let P = T ? null : y.coordsAtPos(y.state.selection.head);
              return h(T ? { x: v.clientX, y: v.clientY } : { x: P.left, y: P.bottom }), !0;
            }
          }
        }
      }),
      open: h,
      close: () => {
        s++;
      }
    };
  };

  ar();
  en();
  var lc = Rn, d1 = new Intl.DateTimeFormat(un.locale, { dateStyle: "medium", timeStyle: "short" }), ji = { lang: un };
  function mh({ $: e, showList: t, setMode: n, follow: r, badge: s }) {
    let c = mt("div", "notes"), h = mt("div", "notes-columns"), d = mt("div", "notes-list-pane"), p = mt("div", "notes-list-pane"), y = mt("div", "notes-editor-pane"), v = mt("div", "notes-editor-pane"), M = mt("div", "notes-chaos-pane");
    h.append(d, p, y, v), c.append(h, M), e("#notes-main").append(c), c.addEventListener("demo-source", (X) => r(X.detail.target));
    let T = null, P = "all", I = /* @__PURE__ */ new Set, Y = e("#notes-sidebar");
    e("#notes-new-btn").onclick = Me;
    let ve = mt("div", "notes-editor-bar"), V = mt("div", "notes-editor-wrap"), q = mt("div", "notes-editor-body"), F = mt("div", "notes-meta"), H = mt("div", "notes-sources"), Q = mt("div");
    q.append(F, H, Q), V.append(q);
    let le = mt("div", "notes-blank");
    le.append(mt("p", "notes-blank-text", un("notes_editor_empty")), on("notes-btn primary", un("notes_new"), Me, "compose")), y.append(ve, V, le);
    let Ce = on("notes-icon-btn", "", () => {
      T.pinned = !T.pinned, ke();
    }, "pin"), Qe = on("notes-icon-btn danger", "", () => be("trash", T), "delete"), He = on("notes-icon-btn", "", () => ss("note.md", pe.text()), "save");
    Sn(Qe, un("notes_to_trash")), Sn(He, un("notes_export_md"));
    let Be = () => pe.view, We = () => pe.sync(), Oe = dh(V, Be, { lang: un, scroller: q }), ne = ch(V, Be, { lang: un, scroller: q, today: lc, dueDays: () => rn.outline().due }), Ne = ph(Be, { lang: un, sync: We }), he = uh(Be, {
      lang: un,
      sync: We,
      link: Oe,
      due: ne,
      table: Ne,
      pick() {
        bd(["logo.png"], { numberAt: zi })(Be().state, Be().dispatch), In("Вставили изображение из примера. Файлы с устройства не нужны.");
      }
    });
    ve.append(he.el, He, Ce, Qe);
    let pe = sh(Q, {
      placeholder: un("notes_placeholder"),
      scroller: q,
      keys: { "Mod-k": Oe.command },
      plugins: [Oe.plugin, ne.plugin, Ne.plugin],
      props: Oe.props,
      due: { lang: un, today: lc, open: ne.open },
      changed() {
        he.update();
        for (let X of he.el.querySelectorAll("[data-tooltip]"))
          X.title = X.dataset.tooltip;
      },
      edited() {
        if (!T)
          return;
        rn.update(T, pe.text()), pe.rebase(pe.snap()), ke();
      },
      blurred() {
        pe.now();
      }
    });
    Q.setAttribute("aria-label", "Текст заметки"), Q.setAttribute("role", "textbox"), Q.setAttribute("aria-multiline", "true"), Sn(he.el.querySelector('[aria-label="' + un("notes_image") + '"]'), "Вставить изображение из примера");
    let xe = {
      read: (X, oe) => oe(),
      today: lc,
      newNote: Me,
      act: be,
      ahead: (X) => rn.get(X.id),
      current: () => T?.id ?? null,
      openFailed: () => In("Заметка уже удалена")
    }, ye = lh(v, ji, { ...xe, shown: (X) => me.setActive(X) }), me = Df(d, ji, {
      ...xe,
      emptied: ye.clear,
      open(X) {
        if (t(!1), P === "trash")
          ye.show(X);
        else
          J(X);
      }
    }), et = zf(M, ji, { ...xe, beforeAppend: (X) => !!rn.get(X) }), Ve = If(p, ji, {
      ...xe,
      beforeTask: (X) => X,
      followed: (X) => T?.id === X ? pe.followed() : void 0,
      open(X) {
        t(!1), J(rn.get(X.id)), pe.reveal(X.b, X.text, q);
      }
    });
    function J(X, oe = !1) {
      Oe.close(), ne.close(), Ne.close(), T = X, ve.hidden = V.hidden = !X, le.hidden = !!X, pe.load(X?.text || "", { focus: oe, atEnd: oe }), q.scrollTop = 0, pi(H, X?.sources, un), me.setActive(X ? "note:" + X.id : null), Ve.setNote(X?.id), ge();
    }
    function ge() {
      if (!T)
        return;
      F.textContent = Vn(un("notes_edited"), { time: d1.format(T.updatedAt) }), Sn(Ce, un(T.pinned ? "notes_unpin" : "notes_pin")), Ce.classList.toggle("on", !!T.pinned), Ce.setAttribute("aria-pressed", String(!!T.pinned));
    }
    function Me() {
      let X = P.startsWith("#") ? P + " " : "", oe = rn.create(X);
      if (!X)
        P = "all";
      Ke(P, oe, !0), t(!1), pe.focus();
    }
    function Re() {
      return P.startsWith("#") ? { view: "tag", tag: P.slice(1) } : { view: P };
    }
    function Fe() {
      return ["todo", "today", "overdue"].includes(P);
    }
    function Ke(X, oe, ie = !1) {
      if (wi(), fr(), P = X, h.hidden = X === "chaos", M.hidden = !h.hidden, d.hidden = Fe(), p.hidden = !Fe(), y.hidden = X === "trash", v.hidden = !y.hidden, ye.clear(), X === "chaos")
        et.show(), t(!1);
      else if (Fe())
        Ve.show(X === "todo" ? null : X);
      else {
        let re = rn.list(Re()).items[0];
        if (X === "trash") {
          if (re)
            ye.show(re);
        } else
          J(oe || re, ie);
        me.show(Re());
      }
      nt();
    }
    function nt() {
      let { counts: X, tags: oe, tone: ie } = rn.outline();
      s("notes", X.todo, ie), me.setCount(rn.list(Re()).items.length), et.setCount(X.chaos), Ve.setCount(X[P]);
      let re = mt("div", "notes-nav-group"), Z = mt("div", "notes-nav-tags"), K = mt("div", "notes-nav-tag-list"), se = Y.contains(document.activeElement) ? document.activeElement.closest("[data-folder]")?.dataset.folder : null, ze = /* @__PURE__ */ new Map;
      function Pe(De, Ge, st, it, Mt = "notes-nav-item") {
        let gt = on(Mt, "", () => {
          if (De === "tags")
            toggle.setAttribute("aria-expanded", "true");
          Ke(De);
        }), Et = mt("span", "notes-nav-icon");
        Et.append(Tt(st)), gt.dataset.folder = De, gt.classList.toggle("active", De === P), gt.setAttribute("aria-current", De === P ? "page" : "false");
        let _e = De === "overdue" && it > 0;
        gt.classList.toggle("alert", _e);
        let Ae = mt("span", "notes-nav-badge", it);
        return Ae.hidden = it == null, Ae.classList.toggle("alert", _e), Ae.classList.toggle("single", _e && it < 10), Sn(gt, Ge + (it != null ? " · " + it : "")), gt.append(Et, mt("span", "notes-nav-label", Ge), Ae), ze.set(De, gt), gt;
      }
      for (let [De, Ge, st, it] of [
        ["all", "Все", "docs"],
        ["chaos", "Хаос", "notes-chaos", X.chaos || null],
        ["untagged", "Без тегов", "file"],
        ["todo", "Задачи", "notes-todo", X.todo || null],
        ["today", "Сегодня", "notes-due-today", X.today],
        ["overdue", "Просрочено", "notes-due-overdue", X.overdue],
        ["trash", "Корзина", "delete"]
      ]) {
        let Mt = mt("div", "notes-nav-row" + (De === "today" || De === "overdue" ? " sub" : ""));
        Mt.append(Pe(De, Ge, st, it)), re.append(Mt);
      }
      Z.append(Pe("tags", "Теги", "notes-tags", null, "notes-nav-section-head"), K);
      for (let De of Ef(oe, un.locale, null, I)) {
        let Ge = mt("div", "notes-nav-row notes-nav-tag-row");
        Ge.style.setProperty("--depth", String(De.depth));
        let st = on("notes-nav-chevron", "", () => {
          if (I.has(De.key))
            I.delete(De.key);
          else
            I.add(De.key);
          nt();
        }, "next");
        st.dataset.folder = "branch:" + De.key, ze.set(st.dataset.folder, st), st.disabled = De.expanded === null, st.classList.toggle("leaf", st.disabled), st.classList.toggle("open", !!De.expanded), st.setAttribute("aria-expanded", String(!!De.expanded)), Sn(st, "Вложенные теги · " + De.title), Ge.append(st, Pe("#" + De.key, De.title, De.icon, De.count, "notes-nav-item notes-nav-tag")), K.append(Ge);
      }
      if (Y.replaceChildren(re, Z), se)
        ze.get(se)?.focus({ preventScroll: !0 });
    }
    function ke() {
      if (ge(), nt(), P === "chaos")
        et.refresh();
      else if (Fe())
        Ve.refresh();
      else
        me.refresh();
    }
    function $e(X, { b: oe, key: ie, done: re, expectedDue: Z }) {
      if (!X.tasks.find((se) => se.b === oe && se.key === ie && se.due === Z))
        return !1;
      if (T === X) {
        let { state: se, dispatch: ze } = Be(), Pe = se.doc.child(oe), De = 0;
        for (let Ge = 0;Ge < oe; Ge++)
          De += se.doc.child(Ge).nodeSize;
        ze(se.tr.setNodeMarkup(De, null, { ...Pe.attrs, task: re ? "done" : "open" }));
      } else {
        let se = $n(X.text).blocks;
        se[oe].src = se[oe].src.replace(/\[[ xX]\]/, re ? "[x]" : "[ ]"), rn.update(X, se.map((ze) => ze.src).join("")), ke();
      }
      return !0;
    }
    function be(X, oe) {
      if (X === "empty-trash")
        return rn.list({ view: "trash" }).items.forEach(rn.remove), ke(), !0;
      let ie = rn.get(oe.id);
      if (!ie)
        return !1;
      if (X === "task")
        return $e(ie, oe);
      if (X === "trash") {
        if (ie.trashed = !0, ie.trashedAt = Date.now(), T === ie)
          J(rn.list().items[0]);
      } else if (X === "restore")
        return ie.trashed = !1, Ke(ie.kind === "chaos" ? "chaos" : "all", ie), t(!1), !0;
      else if (X === "purge")
        rn.remove(ie);
      else if (["to-note", "append", "to-task"].includes(X)) {
        let re = rn.promote(ie, X === "to-task", oe.target);
        if (!re)
          return !1;
        return Ke("all", re), t(!1), !0;
      } else
        return !1;
      return ke(), !0;
    }
    return e("#notes-view").addEventListener("keydown", (X) => {
      if (!X.ctrlKey || X.altKey || X.shiftKey)
        return;
      if (X.key.toLowerCase() === "f" && !Fe()) {
        if (X.preventDefault(), P !== "chaos")
          t(!0);
        (P === "chaos" ? et : me).focusSearch();
      }
    }), c.addEventListener("mouseover", (X) => {
      let oe = X.target.closest("[data-tooltip]");
      if (oe)
        oe.title = oe.dataset.tooltip;
    }), Ke("all"), {
      hide() {
        ne.close(), Oe.close(), Ne.close(), wi(), fr(), he.el.querySelector(".notes-tool-more").setAttribute("aria-expanded", "false");
      },
      wake() {
        pe.relabel(), ne.relabel(), ye.relabel(), ke();
      },
      capture(X, oe, ie, re) {
        let Z = { mode: X, item: oe, index: ie }, K = X === "dm" ? { kind: "vk_message", chatTitle: oe.title, target: Z } : { kind: ie == null ? "transcript_session" : "transcript_segment", title: oe.title, target: Z };
        rn.create(re, {
          kind: "chaos",
          platform: X === "dm" ? "vk" : "transcripts",
          channel: oe.title,
          addedAt: Date.now(),
          task: { text: re.replace(/\s+/g, " ") },
          sources: [K]
        }), Ke("chaos"), n("notes"), M.querySelector(".notes-feed").scrollTop = 0;
      }
    };
  }

  var Qi = document.getElementById("demo"), vt = (e) => Qi.querySelector(e), Zi = (e) => Qi.querySelectorAll(e);
  function Xn(e, t) {
    return e.classList.toggle("active", t), e.setAttribute("aria-pressed", String(t)), e;
  }
  var gh = (e) => e.trim().toLowerCase().replaceAll("ё", "е"), ea = (e, t) => gh(e).includes(gh(t)), vh = () => (/* @__PURE__ */ new Date()).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
  for (let e of Zi("[data-icon]"))
    e.prepend(Tt(e.dataset.icon));
  var yr = vt("#main"), Ts = vt("#demo-list"), Ki = vt("#demo-settings"), Zr = vt("#emoji-picker"), h1 = { dm: "Беседы", docs: "Файлы", transcripts: "Записи", notes: "Заметки" }, yh = { dm: vt("#messages-view"), docs: vt("#docs-view"), transcripts: vt("#transcripts-view"), notes: vt("#notes-view") }, vr = Array.from(Zi("#rail .rail-item")), p1 = new Map(vr.map((e) => [e.dataset.place, e.title]));
  for (let e of vr)
    e.onclick = () => _s(e.dataset.place), e.onkeydown = (t) => {
      let n = vr.indexOf(e), r = (n + vr.length - 1) % vr.length, s = (n + 1) % vr.length, c = {
        ArrowLeft: r,
        ArrowUp: r,
        ArrowRight: s,
        ArrowDown: s,
        Home: 0,
        End: vr.length - 1
      }[t.key];
      if (!Number.isInteger(c))
        return;
      t.preventDefault(), vr[c].focus(), _s(vr[c].dataset.place);
    };
  function Po(e) {
    if (e && yr.dataset.view === "notes")
      Rs.hide();
    if (yr.classList.toggle("show-list", e), Ts.setAttribute("aria-expanded", String(e)), Ts.lastElementChild.textContent = e ? "Назад" : h1[yr.dataset.view], Ts.offsetWidth && yr.contains(document.activeElement))
      Ts.focus({ preventScroll: !0 });
  }
  Ts.onclick = () => Po(!yr.classList.contains("show-list"));
  function Pn(e, t, n) {
    t.hidden = !n, e.setAttribute("aria-expanded", String(n));
  }
  function _s(e) {
    if (yr.dataset.view === "notes" && e !== "notes")
      Rs.hide();
    if (yr.dataset.view === "dm" && e !== "dm")
      na(!1);
    yr.dataset.view = e, Po(!1), Pn(vt("#composer-emoji"), Zr, !1), Pn(vt("#user-panel-settings"), Ki, !1);
    for (let [t, n] of Object.entries(yh)) {
      let r = t === e;
      n.hidden = !r;
      let s = vt("#rail-" + t);
      if (s.parentElement.classList.toggle("active", r), r)
        s.setAttribute("aria-current", "page");
      else
        s.removeAttribute("aria-current");
    }
    if (e === "notes")
      Rs.wake();
    if (e === "dm")
      Rr();
  }
  var cc = vt("#user-panel-settings");
  cc.onclick = () => {
    vt("#demo-light").checked = document.documentElement.dataset.theme === "light", Pn(cc, Ki, Ki.hidden);
  };
  vt("#demo-light").onchange = () => document.getElementById("theme-toggle").click();
  vt("#demo-large").onchange = (e) => yr.classList.toggle("large", e.target.checked);
  for (let [e, t] of [[cc, Ki], [vt("#composer-emoji"), Zr]])
    document.addEventListener("pointerdown", (n) => {
      if (!t.hidden && !t.contains(n.target) && !e.contains(n.target))
        Pn(e, t, !1);
    }), Qi.addEventListener("keydown", (n) => {
      if (n.key === "Escape" && !t.hidden)
        Pn(e, t, !1), e.focus({ preventScroll: !0 });
    });
  var hc = ["Маша", "Даша", "Антон", "Саша"], qi = [
    { title: "Киноклуб", people: [0, 1, 2, 3], messages: [
      [1, "14:02", "Выбрали двор у библиотеки. В субботу там будет наш первый показ под открытым небом!"],
      [2, "14:05", "Я привезу проектор и экран. Кто займётся светом?"],
      [0, "14:07", "Возьму гирлянды. Давайте соберёмся к семи, пока ещё светло."],
      [3, "14:09", "Сбор в 19:00, фильм начнётся в 20:30. Пледы берём с собой.", 2],
      [1, "14:12", "Договорились! Вечером пришлю афишу."]
    ] },
    { title: "Субботний маршрут", unread: 2, people: [0, 2, 3], messages: [
      [3, "11:40", "Предлагаю пройти вдоль реки до старого моста."],
      [0, "11:42", "Отлично, встретимся у причала."],
      [2, "11:45", "Захвачу термос с чаем! ☕", 1]
    ] },
    { title: "Даша", unread: 1, people: [0, 1], messages: [
      [1, "12:10", "Какой цвет берём для афиши?"],
      [0, "12:15", "Тёмно-синий, как небо после заката."],
      [1, "12:16", "Тогда сделаю надписи белыми.", 1]
    ] },
    { title: "Антон", archived: !0, people: [0, 2], messages: [
      [2, "10:24", "Забрал экран. Поможешь его установить?"],
      [0, "10:25", "Да, подойду пораньше."]
    ] },
    { title: "Избранное", people: [0], messages: [[0, "09:00", "Идея на лето — устроить вечер короткометражек во дворе."]] }
  ], Ji = (e) => mt("span", "avatar", hc[e][0]), Ro = vt("#feed"), Yt = vt("#composer-input"), Qr = vt("#message-search"), tn = qi[0];
  function kh(e, t, n) {
    let r = vt('.rail-slot[data-key="' + e + '"]'), s = r.querySelector("button");
    r.classList.toggle("unread", !!t), s.querySelector(".rail-badge")?.remove();
    let c = p1.get(e);
    if (Sn(s, t ? c + (e === "notes" ? " · открытых задач: " : " · непрочитанных: ") + t : c), !t)
      return;
    let h = mt("span", "rail-badge", t > 99 ? "99+" : t);
    if (h.dataset.chars = String(h.textContent.length), n)
      h.dataset.tone = n;
    s.append(h);
  }
  var _r = "", Os = /* @__PURE__ */ new Set;
  function Ui() {
    let e = vt("#convo-list"), t = qi.reduce((c, h) => c + (h.unread || 0), 0);
    kh("dm", t), e.replaceChildren();
    function n(c) {
      let h = on("convo", c.title, () => Gi(c));
      if (h.prepend(Ji(c.people[1])), c.unread)
        h.append(mt("span", "convo-unread", c.unread));
      return Xn(h, c === tn);
    }
    let r = qi.find((c) => c.people.length === 1);
    e.append(Xn(on("convo", r.title, () => Gi(r), "favorites"), r === tn));
    for (let [c, h] of [["unread", "Непрочитанное"], ["archive", "Архив"]]) {
      let d = on("convo", h, () => {
        _r = _r === c ? "" : c, Ui();
      }, c);
      if (c === "unread" && t)
        d.append(mt("span", "convo-unread", t));
      e.append(Xn(d, _r === c));
    }
    let s = 0;
    for (let c of ["Беседы", "Личные"]) {
      let h = qi.filter((p) => {
        if (p.people.length < 2 || (p.people.length > 2 ? "Беседы" : "Личные") !== c)
          return !1;
        if (_r === "unread" ? !p.unread : !!p.archived !== (_r === "archive"))
          return !1;
        return ea(p.title, vt("#convo-search").value);
      });
      if (!h.length)
        continue;
      s += h.length;
      let d = on("list-label", c, () => {
        if (Os.has(c))
          Os.delete(c);
        else
          Os.add(c);
        Ui();
      });
      if (d.append(Tt("expand")), d.setAttribute("aria-expanded", String(!Os.has(c))), e.append(d), !Os.has(c))
        for (let p of h)
          e.append(n(p));
    }
    if (!s)
      e.append(mt("p", "empty", "Бесед не найдено"));
  }
  function bh(e, t, n, r) {
    return on("to-note", "В заметки", () => Rs.capture(e, t, n, r), "notes");
  }
  function ta() {
    if (Ro.replaceChildren(), tn.messages.forEach(([e, t, n, r], s) => {
      if (!ea(n, Qr.value))
        return;
      let c = mt("article", "msg-row");
      if (c.dataset.index = s, tn.messages[s - 1]?.[0] === e && !Qr.value)
        c.classList.add("grouped");
      let h = mt("div", "msg-content"), d = mt("div", "msg-meta");
      if (d.append(mt("strong", "", e ? hc[e] : "Вы"), mt("time", "", t), bh("dm", tn, s, n)), h.append(d, mt("div", "msg-text", n)), r) {
        let y = function() {
          p.textContent = "❤️ " + (r + Number(!!tn.liked)), Xn(p, !!tn.liked), Sn(p, tn.liked ? "Убрать реакцию" : "Поставить сердечко");
        }, p = on("reaction", "", () => {
          tn.liked = !tn.liked, y();
        });
        y(), h.append(p);
      }
      c.append(Ji(e), h), Ro.append(c);
    }), !Ro.childElementCount)
      Ro.append(mt("p", "empty", "Нет совпадений"));
    Ro.scrollTop = Qr.value ? 0 : Ro.scrollHeight;
  }
  function pc(e) {
    Pn(vt("#members-toggle"), vt("#side-panel"), e), vt("#feed-header-identity").setAttribute("aria-expanded", String(e));
  }
  function Gi(e) {
    if (tn = e, tn.unread = 0, _r === "unread")
      _r = "";
    na(!1), Po(!1), pc(!1), Qr.value = "", Yt.value = tn.draft || "";
    let t = mt("span", "detail-title");
    t.append(mt("strong", "", tn.title), mt("small", "", tn.people.length === 4 ? "4 участника" : tn.people.length === 3 ? "3 участника" : tn.people.length === 2 ? "в сети" : "Личные записи")), vt("#feed-header-identity").replaceChildren(Ji(tn.people[1] || 0), t), vt("#side-panel-members").replaceChildren(...tn.people.map((n) => {
      let r = mt("div", "member", hc[n]);
      return r.prepend(Ji(n)), r;
    })), Ui(), ta(), Rr();
  }
  vt("#members-toggle").onclick = vt("#feed-header-identity").onclick = () => pc(vt("#side-panel").hidden);
  vt("#side-panel-close").onclick = () => {
    pc(!1), vt("#members-toggle").focus({ preventScroll: !0 });
  };
  vt("#convo-search").oninput = Ui;
  Qr.oninput = ta;
  function Rr() {
    tn.draft = Yt.value, Yt.style.height = "auto", Yt.style.height = Math.min(108, Yt.scrollHeight) + "px", vt("#demo-send").hidden = !tn.draft.trim();
  }
  Yt.oninput = Rr;
  Yt.onkeydown = (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing)
      e.preventDefault(), Yt.form.requestSubmit();
  };
  Yt.form.onsubmit = (e) => {
    e.preventDefault();
    let t = Yt.value.trim();
    if (!t)
      return;
    tn.messages.push([0, vh(), t]), Yt.value = Qr.value = "", Rr(), ta(), Yt.focus({ preventScroll: !0 });
  };
  vt("#composer-emoji").onclick = () => Pn(vt("#composer-emoji"), Zr, Zr.hidden);
  for (let e of ["\uD83D\uDE42", "\uD83D\uDE0A", "\uD83D\uDE0D", "\uD83D\uDE02", "\uD83D\uDE05", "\uD83E\uDD73", "\uD83D\uDC4D", "\uD83D\uDE4C", "\uD83D\uDC4F", "\uD83E\uDD1D", "❤️", "✨", "\uD83C\uDFAC", "\uD83C\uDF7F", "☕", "\uD83C\uDF3F"])
    Zr.append(on("", e, () => {
      if (Yt.value.length - (Yt.selectionEnd - Yt.selectionStart) + e.length <= Yt.maxLength)
        Yt.setRangeText(e, Yt.selectionStart, Yt.selectionEnd, "end"), Rr();
      Pn(vt("#composer-emoji"), Zr, !1), Yt.focus({ preventScroll: !0 });
    }));
  function m1({ mode: e, item: t, index: n }) {
    if (_s(e), e === "dm")
      vt("#convo-search").value = "", _r = t.archived ? "archive" : "", Gi(t);
    else
      oa(t);
    if (n == null)
      return;
    let r = yh[e].querySelector('[data-index="' + n + '"]');
    if (!r)
      return;
    r.tabIndex = -1, r.focus({ preventScroll: !0 }), r.scrollIntoView({ block: "nearest" }), r.classList.add("jump-flash"), setTimeout(() => r.classList.remove("jump-flash"), 1800);
  }
  var uc = vt("#composer-ai"), Ln = vt("#composer-ai-input"), Io = vt("#composer-ai-turns"), mc = vt("#composer-ai-add");
  function gc() {
    Ln.style.height = "auto", Ln.style.height = Ln.scrollHeight + "px", mc.disabled = !Ln.value.trim();
  }
  function na(e, t = !1) {
    if (uc.inert = !e && t, Pn(vt("#composer-ai-toggle"), uc, e), Pn(vt("#composer-emoji"), Zr, !1), vt("#composer-chat-row").hidden = e, vt("#composer").classList.toggle("ai-draft", e), e)
      gc(), Ln.focus({ preventScroll: !0 });
    else
      Ln.value = "", Io.hidden = !0, Io.replaceChildren();
  }
  vt("#composer-ai-toggle").onclick = () => na(!0);
  vt("#composer-ai-close").onclick = vt("#composer-ai-back").onclick = () => {
    na(!1, !0), Rr(), Yt.focus({ preventScroll: !0 });
  };
  Ln.oninput = gc;
  uc.onkeydown = (e) => {
    if (e.isComposing || e.keyCode === 229)
      return;
    if (e.key === "Escape")
      vt("#composer-ai-close").click();
    else if (e.target === Ln && e.key === "Enter" && !e.shiftKey && !e.altKey) {
      if (e.preventDefault(), !e.repeat)
        mc.click();
    }
  };
  mc.onclick = () => {
    if (!Ln.value.trim())
      return;
    Io.hidden = !1, Io.append(ou(Ln.value.trim())), Io.scrollTop = Io.scrollHeight, Ln.value = "", gc(), Ln.focus({ preventScroll: !0 });
  };
  vt("#composer-voice").onclick = () => {
    Yt.setRangeText("Давайте встретимся в семь.", Yt.selectionStart, Yt.selectionEnd, "end"), Rr(), Yt.focus({ preventScroll: !0 }), In("Пример диктовки. Микрофон не включается.");
  };
  vt("#composer-voice-record").onclick = () => {
    tn.messages.push([0, vh(), "Пример расшифровки голосового сообщения · Я уже в пути."]), Qr.value = "", ta(), In("Пример голосового сообщения. Микрофон не включается.");
  };
  vt("#attachment-btn").onclick = () => {
    Yt.setRangeText("Программа.md", Yt.selectionStart, Yt.selectionEnd, "end"), Rr(), In("Добавили название файла из примера. Его можно открыть в разделе «Документы».");
  };
  var Rs = mh({ $: vt, showList: Po, setMode: _s, follow: m1, badge: kh }), vc = [
    {
      title: "Показ во дворе",
      type: "Звонок",
      source: "both",
      time: "13:30",
      report: "Показ в субботу в 20:30. Антон отвечает за технику, Даша за афишу. Команда собирается в 19:00.",
      lines: [
        ["Вы", "13:30", "Во сколько начнём? Хочется успеть всё проверить до темноты."],
        ["Собеседник", "13:31", "В семь собираемся, а в половине девятого включаем фильм.", !0],
        ["Вы", "13:32", "Хорошо. Антон привезёт проектор и экран. Даша делает афишу."],
        ["Собеседник", "13:33", "Напомни всем про пледы. Вечером у реки уже прохладно."],
        ["Вы", "13:34", "Сейчас напишу в чат."]
      ]
    },
    {
      title: "Идеи для афиши",
      type: "Микрофон",
      source: "mic",
      time: "11:20",
      report: "Для афиши выбрали звёздное небо. Ко входу нужны указатели.",
      lines: [["Вы", "11:20", "Нарисовать дом, экран и звёздное небо над крышей."], ["Вы", "11:21", "На обороте добавить карту и отметить вход во двор. Нужны указатели.", !0]]
    },
    {
      title: "Как выбрать проектор",
      type: "Звук ПК",
      source: "system",
      time: "09:42",
      report: "Проверить яркость и расстояние до экрана на площадке.",
      lines: [["Собеседник", "09:42", "Для показа на улице важно заранее оценить освещение."], ["Собеседник", "09:43", "Поставьте проектор на выбранном расстоянии и проверьте яркость.", !0]]
    }
  ], Yn = vc[0], Lo = vt("#transcripts-seg-hl-only"), yc = vt("#transcripts-seg-filter"), Xi = vt("#demo-report"), fc = vt("#transcripts-ai-summarize-btn"), kc = vt("#transcripts-search"), Ds = vt("#transcripts-highlights"), Yi = vt("#transcripts-filter"), dc = vt("#transcripts-title-input");
  function wh(e) {
    return Math.max(1, e.lines.length - 1) + " мин";
  }
  function Is() {
    let e = vt("#transcripts-list"), t = mt("div", "transcripts-day-head");
    t.append(mt("strong", "transcripts-day-title", "Сегодня")), e.replaceChildren(t);
    for (let n of vc) {
      let r = n.lines.filter((h) => h[3]).length;
      if (Ds.classList.contains("active") && !r)
        continue;
      if (Yi.value !== "all" && n.source !== Yi.value)
        continue;
      if (!ea(n.title + " " + n.lines.map((h) => h[2]).join(" "), kc.value))
        continue;
      let s = on("transcripts-card", "", () => oa(n)), c = mt("div", "transcripts-card-time-row");
      if (c.append(mt("span", "transcripts-card-time", n.time + " · " + wh(n) + " · " + n.type)), r) {
        let h = mt("span", "transcripts-card-mark", r);
        h.prepend(Tt("favorites")), c.append(h);
      }
      s.classList.toggle("selected", n === Yn), s.append(c, mt("div", "transcripts-card-title", n.title || n.lines[0][2])), e.append(Xn(s, n === Yn));
    }
    if (e.childElementCount === 1)
      e.append(mt("p", "transcripts-list-empty", "Нет совпадений"));
  }
  function ra() {
    let e = vt("#transcripts-segments");
    if (e.replaceChildren(), Yn.lines.forEach((t, n) => {
      let [r, s, c, h] = t;
      if (!h && Lo.classList.contains("active") || !ea(c, yc.value))
        return;
      let d = mt("article", "transcripts-seg");
      d.dataset.index = n, d.dataset.channel = r === "Вы" ? "mic" : "system";
      let p = mt("div", "transcripts-seg-head"), y = mt("div", "transcripts-seg-meta"), v = mt("div", "transcripts-seg-actions"), M = on("transcripts-seg-btn", "", () => {
        if (t[3] = !t[3], Lo.classList.contains("active"))
          ra();
        else
          T();
        Is();
      }, "favorites");
      function T() {
        Xn(M, !!t[3]), M.classList.toggle("starred", !!t[3]), d.classList.toggle("highlighted", !!t[3]), Sn(M, t[3] ? "Убрать из важных" : "Отметить как важное");
      }
      T();
      let P = bh("transcripts", Yn, n, c);
      P.dataset.segAction = "to-notes", P.classList.add("transcripts-seg-btn");
      let I = mt("span", "transcripts-speaker-btn", r);
      y.append(I, mt("span", "transcripts-seg-time", s)), v.append(P, M), p.append(y, v), d.append(mt("span", "transcripts-seg-dot"), p, mt("p", "transcripts-seg-text", c)), e.append(d);
    }), !e.childElementCount)
      e.append(mt("p", "empty", "Нет подходящих фраз"));
  }
  var Sh = vt("#transcripts-rec-btn"), g1 = { mic: "речи", both: "звонка", system: "звука ПК" };
  function xh(e) {
    vt("#transcripts-source-" + e).checked = !0, Sh.replaceChildren(Tt({ mic: "voice", both: "call", system: "sound" }[e]), "Открыть пример " + g1[e]);
  }
  function oa(e) {
    Po(!1), Yn = e, xh(e.source), dc.value = e.title, vt("#transcripts-info").textContent = "Сегодня, " + e.time + " · " + wh(e) + " · " + e.type, yc.value = "", Xn(Lo, !1), Xi.textContent = e.report, Pn(fc, Xi, !1), Is(), ra(), vt("#transcripts-detail-scroll").scrollTop = 0;
  }
  Sh.onclick = () => {
    kc.value = "", Yi.value = "all", Xn(Ds, !1), oa(vc.find((e) => e.source === vt('[name="transcripts-source"]:checked').value));
  };
  dc.oninput = () => {
    Yn.title = dc.value.trim() || Yn.lines[0][2], Is();
  };
  for (let e of Zi('[name="transcripts-source"]'))
    e.onchange = () => xh(e.value);
  yc.oninput = ra;
  kc.oninput = Yi.onchange = Is;
  Ds.onclick = () => {
    Xn(Ds, !Ds.classList.contains("active")), Is();
  };
  Lo.onclick = () => {
    Xn(Lo, !Lo.classList.contains("active")), ra();
  };
  fc.onclick = () => {
    Pn(fc, Xi, Xi.hidden), vt("#transcripts-detail-scroll").scrollTop = 0;
  };
  vt("#transcripts-to-notes").onclick = () => Rs.capture("transcripts", Yn, null, Yn.lines.map(([e, t, n]) => t + " " + e + " — " + n).join(`
`));
  Cf({ $: vt, all: Zi, showList: Po });
  Qi.hidden = !1;
  oa(Yn);
  Gi(tn);
  _s("dm");
  var Mh = () => {
    if (window.location.hash === "#local-search")
      document.getElementById("local-search").open = !0;
  };
  Mh();
  window.addEventListener("hashchange", Mh);
})();
}
/* End generated preview. */
