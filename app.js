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
  var xn = (e, t, n) => () => {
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
    let t = cp[e], n = t || lp[e], r = t ? fp : up, i = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    if (i.setAttribute("viewBox", "0 0 24 24"), i.setAttribute("fill", "none"), i.setAttribute("stroke", "currentColor"), i.setAttribute("stroke-width", String(r.width)), i.setAttribute("stroke-linecap", r.cap), i.setAttribute("stroke-linejoin", r.join), i.setAttribute("aria-hidden", "true"), !n)
      return console.error("icons: unknown sign", e), i;
    for (let f of n.d || []) {
      let h = document.createElementNS("http://www.w3.org/2000/svg", "path");
      h.setAttribute("d", f), i.append(h);
    }
    for (let [f, h, d] of n.c || []) {
      let p = document.createElementNS("http://www.w3.org/2000/svg", "circle");
      p.setAttribute("cx", String(f)), p.setAttribute("cy", String(h)), p.setAttribute("r", String(d)), i.append(p);
    }
    for (let [f, h, d, p, v] of n.r || []) {
      let y = document.createElementNS("http://www.w3.org/2000/svg", "rect");
      y.setAttribute("x", String(f)), y.setAttribute("y", String(h)), y.setAttribute("width", String(d)), y.setAttribute("height", String(p)), y.setAttribute("rx", String(v)), y.setAttribute("ry", String(v)), i.append(y);
    }
    for (let [f, h, d, p] of n.l || []) {
      let v = document.createElementNS("http://www.w3.org/2000/svg", "line");
      v.setAttribute("x1", String(f)), v.setAttribute("y1", String(h)), v.setAttribute("x2", String(d)), v.setAttribute("y2", String(p)), i.append(v);
    }
    return i;
  }
  var lp, cp, up, fp;
  var dn = xn(() => {
    lp = {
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
      "protect-fragment": {
        from: "eye-off",
        d: [
          "M10.733 5.076a10.744 10.744 0 0 1 11.205 6.575 1 1 0 0 1 0 .696 10.747 10.747 0 0 1-1.444 2.49",
          "M14.084 14.158a3 3 0 0 1-4.242-4.242",
          "M17.479 17.499a10.75 10.75 0 0 1-15.417-5.151 1 1 0 0 1 0-.696 10.75 10.75 0 0 1 4.446-5.143",
          "m2 2 20 20"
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
      "video-call": {
        from: "video",
        d: ["m16 13 5.223 3.482a.5.5 0 0 0 .777-.416V7.87a.5.5 0 0 0-.752-.432L16 10.5"],
        r: [[2, 6, 14, 12, 2]]
      },
      "file-book": {
        from: "book-text",
        d: ["M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H19a1 1 0 0 1 1 1v18a1 1 0 0 1-1 1H6.5a1 1 0 0 1 0-5H20", "M8 11h8", "M8 7h6"]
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
    }, cp = {
      "window-minimize": { l: [[5, 12, 19, 12]] },
      "window-maximize": { r: [[5, 5, 14, 14, 0]] },
      "window-restore": { r: [[5, 8, 11, 11, 0]], d: ["M8 8V5h11v11h-3"] },
      "window-close": { l: [[6, 6, 18, 18], [18, 6, 6, 18]] }
    }, up = { width: 2, cap: "round", join: "round" }, fp = { width: 1.5, cap: "butt", join: "miter" };
  });

  var ca, Ns, ua, pp, mp, gp, Fc, $c, vp, Os, yp, kp, bp, fa = (e, t) => {
    if (t <= 0)
      return "";
    let n = e.charCodeAt(t - 1);
    return n >= 56320 && n <= 57343 && t >= 2 ? e.slice(t - 2, t) : e[t - 1];
  }, wp = (e, t) => t >= e.length ? "" : String.fromCodePoint(e.codePointAt(t)), Es = (e) => e === "" || ua.test(e), nr = (e) => e !== "" && pp.test(e), On = (e, t) => Object.assign({ type: e, prev: null, next: null }, t), As = () => ({ head: null, tail: null }), Tn = (e, t) => {
    if (t.prev = e.tail, t.next = null, e.tail)
      e.tail.next = t;
    else
      e.head = t;
    return e.tail = t, t;
  }, kr = (e, t) => {
    if (t.prev)
      t.prev.next = t.next;
    else
      e.head = t.next;
    if (t.next)
      t.next.prev = t.prev;
    else
      e.tail = t.prev;
    t.prev = t.next = null;
  }, la = (e, t, n) => {
    let r = As(), i = t.next;
    while (i && i !== n) {
      let f = i.next;
      kr(e, i), Tn(r, i), i = f;
    }
    return r;
  }, Vc = (e, t, n) => {
    if (n.prev = t, n.next = t.next, t.next)
      t.next.prev = n;
    else
      e.tail = n;
    t.next = n;
  }, Sp = (e, t) => {
    let n = 0;
    while (e[t + n] === "`")
      n++;
    for (let r = t + n;r < e.length; ) {
      if (e[r] !== "`") {
        r++;
        continue;
      }
      let i = 0;
      while (e[r + i] === "`")
        i++;
      if (i === n) {
        let f = e.slice(t + n, r);
        if (f.length >= 2 && f[0] === " " && f[f.length - 1] === " " && f.trim() !== "")
          f = f.slice(1, -1);
        return { end: r + i, content: f, ticks: n };
      }
      r += i;
    }
    return { end: -1, ticks: n };
  }, aa = (e) => e.replace(/\\([!-/:-@[-`{-~])/g, "$1"), xp = (e, t) => {
    let n = (d) => {
      while (d < e.length && (e[d] === " " || e[d] === "\t"))
        d++;
      return d;
    }, r = n(t), i = "";
    if (e[r] === "<") {
      let d = r + 1;
      for (;d < e.length; d++) {
        if (e[d] === "\\" && d + 1 < e.length && Ns.test(e[d + 1])) {
          d++;
          continue;
        }
        if (e[d] === ">" || e[d] === "<")
          break;
      }
      if (e[d] !== ">")
        return null;
      i = aa(e.slice(r + 1, d)), r = d + 1;
    } else {
      let d = 0, p = r;
      for (;p < e.length; p++) {
        let v = e[p];
        if (v === "\\" && p + 1 < e.length && Ns.test(e[p + 1])) {
          p++;
          continue;
        }
        if (v === " " || v === "\t" || v.charCodeAt(0) < 32 || v === "")
          break;
        if (v === "(")
          d++;
        else if (v === ")") {
          if (d === 0)
            break;
          d--;
        }
      }
      if (d !== 0)
        return null;
      i = aa(e.slice(r, p)), r = p;
    }
    let f = r;
    r = n(r);
    let h = null;
    if (r > f && (e[r] === '"' || e[r] === "'" || e[r] === "(")) {
      let d = e[r] === "(" ? ")" : e[r], p = r + 1;
      for (;p < e.length; p++) {
        if (e[p] === "\\" && p + 1 < e.length && Ns.test(e[p + 1])) {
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
      h = aa(e.slice(r + 1, p)), r = n(p + 1);
    }
    if (e[r] !== ")")
      return null;
    return { end: r + 1, href: i, title: h };
  }, Hc = (e, t, n) => {
    let r = t;
    while (r < e.length && !Os.test(e[r]) && e[r] !== "<" && !(n && e[r] === "]"))
      r++;
    let i = r, f = 0;
    for (let C = t;C < i; C++)
      f += e[C] === "(" ? 1 : e[C] === ")" ? -1 : 0;
    for (;; ) {
      let C = e[i - 1];
      if ("?!.,:*_~".includes(C)) {
        i--;
        continue;
      }
      if (C === ")" && f < 0) {
        i--, f++;
        continue;
      }
      if (C === ";") {
        let R = i - 2;
        while (R > t && yp.test(e[R]))
          R--;
        if (R < i - 2 && e[R] === "&") {
          i = R;
          continue;
        }
      }
      break;
    }
    let h = e.startsWith("https://", t) ? 8 : 7, y = e.slice(t + h, i).split(kp)[0].replace(bp, "").split(".");
    if (y.length < 2 || y.some((C) => !vp.test(C)) || y.slice(-2).some((C) => C.includes("_")))
      return null;
    return { end: i, token: r };
  }, da = (e, t, n) => {
    let r = fa(e, t), i = wp(e, n), f = !Es(i) && (!nr(i) || Es(r) || nr(r)), h = !Es(r) && (!nr(r) || Es(i) || nr(i));
    return { left: f, right: h, prev: r, next: i };
  }, Bc = (e, t) => {
    let n = /* @__PURE__ */ new Map, r = t ? t.nextDelim : e.delims;
    while (r) {
      if (!r.canClose) {
        r = r.nextDelim;
        continue;
      }
      let i = `${r.ch}${r.orig % 3}${r.canOpen ? 1 : 0}`, f = n.has(i) ? n.get(i) : t, h = r.prevDelim, d = null;
      while (h && h !== t && h !== f) {
        if (h.ch === r.ch && h.canOpen) {
          let C = (h.canClose || r.canOpen) && (h.orig + r.orig) % 3 === 0 && !(h.orig % 3 === 0 && r.orig % 3 === 0);
          if (r.ch === "~" ? h.n === r.n : !C) {
            d = h;
            break;
          }
        }
        h = h.prevDelim;
      }
      if (!d) {
        n.set(i, r.prevDelim);
        let C = r.nextDelim;
        if (!r.canOpen)
          Gr(e, r);
        r = C;
        continue;
      }
      let p = r.ch === "~" ? 2 : d.n >= 2 && r.n >= 2 ? 2 : 1, v = r.ch === "~" ? "strike" : p === 2 ? "strong" : "em";
      d.n -= p, r.n -= p, d.node.text = d.node.text.slice(0, d.n), r.node.text = r.node.text.slice(0, r.n);
      let y = On(v, { children: la(e.nodes, d.node, r.node) });
      Vc(e.nodes, d.node, y);
      for (let C = d.nextDelim;C && C !== r; ) {
        let R = C.nextDelim;
        Gr(e, C), C = R;
      }
      if (d.n === 0)
        kr(e.nodes, d.node), Gr(e, d);
      if (r.n === 0) {
        let C = r.nextDelim;
        kr(e.nodes, r.node), Gr(e, r), r = C;
      }
    }
    for (let i = t ? t.nextDelim : e.delims;i; ) {
      let f = i.nextDelim;
      Gr(e, i), i = f;
    }
  }, Gr = (e, t) => {
    if (t.prevDelim)
      t.prevDelim.nextDelim = t.nextDelim;
    else
      e.delims = t.nextDelim;
    if (t.nextDelim)
      t.nextDelim.prevDelim = t.prevDelim;
    else
      e.lastDelim = t.prevDelim;
    t.prevDelim = t.nextDelim = null;
  }, Mp = (e, t) => {
    if (t.prevDelim = e.lastDelim, t.nextDelim = null, e.lastDelim)
      e.lastDelim.nextDelim = t;
    else
      e.delims = t;
    e.lastDelim = t;
  }, Cp = (e) => {
    let t = [e];
    while (t.length) {
      let n = t.pop();
      for (let r = n.head;r; ) {
        let i = r.next;
        if (r.type === "link") {
          for (let f = r.children.head;f; ) {
            let h = f.next;
            kr(r.children, f), i ? Ep(n, i, f) : Tn(n, f), f = h;
          }
          kr(n, r);
        } else if (r.children)
          t.push(r.children);
        r = i;
      }
    }
  }, Ep = (e, t, n) => {
    if (n.next = t, n.prev = t.prev, t.prev)
      t.prev.next = n;
    else
      e.head = n;
    t.prev = n;
  }, Wc = (e) => {
    let t = { nodes: As(), delims: null, lastDelim: null, brackets: null }, n = "", r = () => {
      if (n)
        Tn(t.nodes, On("text", { text: n }));
      n = "";
    };
    for (let i = 0;i < e.length; ) {
      let f = e[i];
      if (f === "\\" && i + 1 < e.length && Ns.test(e[i + 1])) {
        n += e[i + 1], i += 2;
        continue;
      }
      if (f === "`") {
        let h = Sp(e, i);
        if (h.end < 0) {
          n += "`".repeat(h.ticks), i += h.ticks;
          continue;
        }
        r(), Tn(t.nodes, On("code", { text: h.content })), i = h.end;
        continue;
      }
      if (f === "<") {
        let h = mp.exec(e.slice(i));
        if (h && gp.has(h[1].toLowerCase())) {
          r();
          let d = `${h[1]}:${h[2]}`, p = On("link", { href: d, title: null, auto: !0, children: As() });
          Tn(p.children, On("text", { text: d })), Tn(t.nodes, p), i += h[0].length;
          continue;
        }
      }
      if (f === "h" && Fc.test(e.slice(i, i + 8)) && (i === 0 || $c.test(fa(e, i)))) {
        let h = Hc(e, i, !!t.brackets);
        if (h) {
          r();
          let d = e.slice(i, h.end), p = On("link", { href: d, title: null, auto: !0, children: As() });
          Tn(p.children, On("text", { text: d })), Tn(t.nodes, p), i = h.end;
          continue;
        }
      }
      if (f === "*" || f === "_" || f === "~") {
        let h = 0;
        while (e[i + h] === f)
          h++;
        if (f === "~" && h !== 2) {
          n += f.repeat(h), i += h;
          continue;
        }
        r();
        let d = da(e, i, i + h), { left: p, right: v } = d;
        if (f === "_")
          p = d.left && (!d.right || nr(d.prev)), v = d.right && (!d.left || nr(d.next));
        let y = Tn(t.nodes, On("text", { text: f.repeat(h) }));
        if (p || v)
          Mp(t, { ch: f, n: h, orig: h, canOpen: p, canClose: v, node: y, prevDelim: null, nextDelim: null });
        i += h;
        continue;
      }
      if (f === "[" || f === "!" && e[i + 1] === "[") {
        r();
        let h = f === "!", d = Tn(t.nodes, On("text", { text: h ? "![" : "[" }));
        t.brackets = { node: d, image: h, start: i, active: !0, prev: t.brackets, delim: t.lastDelim }, i += h ? 2 : 1;
        continue;
      }
      if (f === "]") {
        r();
        let h = t.brackets;
        if (!h) {
          n += "]", i++;
          continue;
        }
        t.brackets = h.prev;
        let d = e[i + 1] === "(" && h.active ? xp(e, i + 2) : null;
        if (!d) {
          n += "]", i++;
          continue;
        }
        if (h.image) {
          h.node.image = { start: h.start, end: d.end, desc: e.slice(h.start + 2, i), href: d.href, title: d.title };
          let C = Tn(t.nodes, On("text", { text: "]" }));
          la(t.nodes, h.node, C);
          for (let R = h.delim ? h.delim.nextDelim : t.delims;R; ) {
            let L = R.nextDelim;
            Gr(t, R), R = L;
          }
          h.node.text = e.slice(h.start, d.end), kr(t.nodes, C), i = d.end;
          continue;
        }
        let p = Tn(t.nodes, On("text", { text: "" }));
        Bc(t, h.delim);
        let v = la(t.nodes, h.node, p);
        Cp(v);
        let y = On("link", { href: d.href, title: d.title, auto: !1, children: v });
        Vc(t.nodes, h.node, y), kr(t.nodes, h.node), kr(t.nodes, p);
        for (let C = t.brackets;C; C = C.prev)
          if (!C.image)
            C.active = !1;
        i = d.end;
        continue;
      }
      n += f, i++;
    }
    return r(), Bc(t, null), t.nodes;
  }, rr = (e, t) => e === t || !!e && !!t && e.href === t.href && e.title === t.title && e.auto === t.auto, Xr = (e, t) => e.length === t.length && e.every((n, r) => n === t[r]), Np = (e) => {
    let t = [], n = (i, f, h) => {
      if (!i)
        return;
      let d = ca.filter((v) => f.includes(v)), p = t[t.length - 1];
      if (p && Xr(p.marks, d) && rr(p.link, h))
        p.text += i;
      else
        t.push({ text: i, marks: d, link: h ? { href: h.href, title: h.title, auto: h.auto } : null });
    }, r = [{ node: e.head, marks: [], link: null }];
    while (r.length) {
      let i = r[r.length - 1], f = i.node;
      if (!f) {
        r.pop();
        continue;
      }
      if (i.node = f.next, f.type === "text")
        n(f.text, i.marks, i.link);
      else if (f.type === "code")
        n(f.text, [...i.marks, "code"], i.link);
      else if (f.type === "link")
        r.push({ node: f.children.head, marks: i.marks, link: { href: f.href, title: f.title, auto: f.auto } });
      else
        r.push({ node: f.children.head, marks: i.marks.includes(f.type) ? i.marks : [...i.marks, f.type], link: i.link });
    }
    return t;
  }, wn = (e) => Np(Wc(typeof e === "string" ? e : "")), Ts = (e) => e.map((t) => t.text).join(""), jc = (e) => {
    if (typeof e !== "string" || !e.startsWith("!["))
      return null;
    let t = e.length;
    while (t > 0 && (e.charCodeAt(t - 1) === 32 || e.charCodeAt(t - 1) === 9))
      t--;
    let n = e.slice(0, t), i = Wc(n).head;
    if (!i || i.next || !i.image || i.image.start !== 0 || i.image.end !== n.length)
      return null;
    return { alt: Ts(wn(i.image.desc)), href: i.image.href, title: i.image.title };
  }, Yr = (e) => {
    let t = typeof e === "string" ? e : "", n = [];
    for (let r = t.indexOf("http");r >= 0; r = t.indexOf("http", r + 1)) {
      if (!Fc.test(t.slice(r, r + 8)) || r > 0 && !$c.test(fa(t, r)))
        continue;
      let i = Hc(t, r, !1);
      if (!i)
        continue;
      n.push({ start: r, end: i.end, href: t.slice(r, i.end), token: i.token }), r = i.end - 1;
    }
    return n;
  };
  var Qr = xn(() => {
    ca = ["strong", "em", "strike", "code"], Ns = /[!-/:-@[-`{-~]/, ua = /[\t\n\f\r\p{Zs}]/u, pp = /[\p{P}\p{S}]/u, mp = /^<([A-Za-z][A-Za-z0-9+.-]{1,31}):([^\x00-\x20<>]*)>/, gp = /* @__PURE__ */ new Set(["http", "https", "mailto"]), Fc = /^https?:\/\//, $c = /[\s*_~(]/u, vp = /^[\p{L}\p{N}_-]+$/u, Os = /\s/u, yp = /[A-Za-z0-9]/, kp = /[/?#]/, bp = /:\d+$/;
  });

  var ha, pa, Ap, Op, Fo = (e) => {
    let t = "";
    for (let i of e)
      t += i.link || i.marks.includes("code") ? "\x00".repeat(i.text.length) : i.text;
    let n = [], r = t.length;
    for (let i = t.indexOf("#");i !== -1; i = t.indexOf("#", i)) {
      if (i > 0 && !Op.test(t[i - 1])) {
        i++;
        continue;
      }
      let f = [], h = 0, d = !1, p = i + 1;
      while (p < r) {
        if (ha.lastIndex = p, !ha.test(t))
          break;
        let v = ha.lastIndex, y = v - p;
        if (h + (f.length ? 1 : 0) + y > 256) {
          p = v, d = !0;
          break;
        }
        let C = t.slice(p, v);
        if (f.length === 0 && !Ap.test(C)) {
          p = v;
          break;
        }
        if (p = v, f.length >= 16) {
          d = !0;
          break;
        }
        if (f.push(C), h += (f.length > 1 ? 1 : 0) + y, p >= r || t.charCodeAt(p) !== 47)
          break;
        p++;
      }
      if (d) {
        if (pa.lastIndex = p, pa.test(t))
          p = pa.lastIndex;
      } else if (f.length) {
        let v = f.length === 1 ? f[0] : f.join("/");
        n.push({ start: i, end: i + 1 + v.length, path: v });
      }
      i = p;
    }
    return n;
  };
  var Kc = xn(() => {
    ha = /[\p{L}\p{M}\p{N}_-]+/uy, pa = /[\p{L}\p{M}\p{N}_/-]+/uy, Ap = /\p{L}/u, Op = /[\s(]/u;
  });

  var Tp, Dp, _p, Rp, Ip, ma, Lp, Pp, zr = (e) => e === 32 || e === 9, ga = (e) => {
    let t = 0;
    while (t < e.length && zr(e.charCodeAt(t)))
      t++;
    return t === 0 ? e : e.slice(t);
  }, va = (e) => {
    let t = e.length;
    while (t > 0 && zr(e.charCodeAt(t - 1)))
      t--;
    return t === e.length ? e : e.slice(0, t);
  }, Zr = (e) => {
    let t = 0, n = e.length;
    while (t < n && zr(e.charCodeAt(t)))
      t++;
    while (n > t && zr(e.charCodeAt(n - 1)))
      n--;
    return t === 0 && n === e.length ? e : e.slice(t, n);
  }, zp = (e) => {
    let t = e.length;
    while (t > 0 && zr(e.charCodeAt(t - 1)))
      t--;
    let n = t;
    while (t > 0 && e.charCodeAt(t - 1) === 35)
      t--;
    if (t === n)
      return e;
    if (t === 0)
      return "";
    if (!zr(e.charCodeAt(t - 1)))
      return e;
    while (t > 0 && zr(e.charCodeAt(t - 1)))
      t--;
    return e.slice(0, t);
  }, Ds = (e) => {
    let t = 0, n = 0;
    for (;n < e.length; n++)
      if (e[n] === " ")
        t++;
      else if (e[n] === "\t")
        t += 4 - t % 4;
      else
        break;
    return { cols: t, len: n };
  }, ya = (e) => {
    let t = typeof e === "string" ? Pp.exec(e) : null;
    if (!t)
      return !1;
    let n = Number(t[1]), r = Number(t[2]), i = Number(t[3]), f = n % 4 === 0 && (n % 100 !== 0 || n % 400 === 0) ? 29 : 28;
    return r >= 1 && r <= 12 && i >= 1 && i <= [31, f, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][r - 1];
  }, Bp = (e) => {
    let t = e.lastIndexOf("\uD83D\uDCC5");
    if (t < 0 || t > 0 && e[t - 1] !== " " && e[t - 1] !== "\t")
      return { content: e, due: null };
    let n = Lp.exec(e.slice(t));
    if (!n || !ya(n[1]))
      return { content: e, due: null };
    let r = t;
    while (r > 0 && (e[r - 1] === " " || e[r - 1] === "\t"))
      r--;
    return { content: e.slice(0, r), due: n[1] };
  }, Br = (e) => {
    let t = [], n = 0;
    ma.lastIndex = 0;
    for (let r = ma.exec(e);r; r = ma.exec(e))
      t.push({ text: e.slice(n, r.index), eol: r[0] }), n = r.index + r[0].length;
    return t.push({ text: e.slice(n), eol: "" }), t;
  }, Fp = (e) => {
    let t = 0, n = 0;
    while (e[n] === ">")
      if (t++, n++, e[n] === " " || e[n] === "\t")
        n++;
    return t ? { depth: t, len: n } : null;
  }, $p = (e) => {
    let t = Ds(e.text), n = e.text.slice(t.len), r = { text: e.text, indent: t.cols }, i = (h) => ({ ...r, kind: h, content: n });
    if (n.trim().length === 0)
      return { ...r, kind: "blank", content: "" };
    if (t.cols <= 3) {
      let h = Tp.exec(n);
      if (h && !(h[1][0] === "`" && h[2].includes("`"))) {
        let v = h[2].trim();
        return { ...i("fence"), content: v, fence: { char: h[1][0], size: h[1].length, info: v, closing: !1 } };
      }
      let d = Fp(n);
      if (d)
        return { ...r, kind: "quote", depth: d.depth, content: n.slice(d.len) };
      let p = Dp.exec(n);
      if (p) {
        let v = zp(p[2] ?? "").trim();
        return { ...r, kind: "heading", level: p[1].length, content: v };
      }
      if (_p.test(n))
        return i("rule");
    }
    let f = Rp.exec(n);
    if (f) {
      let h = f[3] ?? "", d = null, p = Ip.exec(h);
      if (p)
        d = p[1] === " " ? "open" : "done", h = h.slice(p[0].length);
      let v = f[1], y = d ? Bp(h) : { content: h, due: null };
      return { ...r, kind: "item", marker: v, ordered: !"-*+".includes(v), task: d, due: y.due, content: y.content };
    }
    return i("text");
  }, Vp = (e, t) => {
    let n = Ds(e.text);
    if (n.cols > 3)
      return !1;
    let r = e.text.slice(n.len), i = 0;
    while (i < r.length && r[i] === t.char)
      i++;
    return i >= t.size && r.slice(i).trim().length === 0;
  }, qc, Hp = (e, t, n) => {
    for (let r = t;r < e.length; ) {
      if (e[r] !== "`") {
        r++;
        continue;
      }
      let i = 0;
      while (e[r + i] === "`")
        i++;
      if (i === n)
        return r;
      r += i;
    }
    return -1;
  }, Wp = (e) => {
    for (let t = 0;t < e.length; ) {
      let n = e[t];
      if (n === "\\")
        t += 2;
      else if (n === "`") {
        let r = 0;
        while (e[t + r] === "`")
          r++;
        let i = Hp(e, t + r, r);
        t = i < 0 ? t + r : i + r;
      } else if (n === "|")
        return !0;
      else
        t++;
    }
    return !1;
  }, or = (e) => {
    if (!Wp(e))
      return null;
    let t = Zr(e);
    if (t[0] === "|")
      t = t.slice(1);
    if (t[t.length - 1] === "|" && t[t.length - 2] !== "\\")
      t = t.slice(0, -1);
    let n = [], r = "";
    for (let i = 0;i < t.length; i++)
      if (t[i] === "\\" && t[i + 1] === "|")
        r += "|", i++;
      else if (t[i] === "|")
        n.push(Zr(r)), r = "";
      else
        r += t[i];
    return n.push(Zr(r)), n;
  }, ka = (e) => {
    let t = or(e);
    if (!t || !t.every((n) => qc.test(n)))
      return null;
    return t.map((n) => {
      let r = qc.exec(n);
      return r[1] && r[2] ? "center" : r[1] ? "left" : r[2] ? "right" : null;
    });
  }, Fr = (e, t) => {
    if (t) {
      if (Vp(e, t))
        return { line: { kind: "fence", text: e.text, indent: Ds(e.text).cols, content: "", fence: { char: t.char, size: t.size, info: "", closing: !0 } }, open: null };
      return { line: { kind: "code", text: e.text, indent: Ds(e.text).cols, content: e.text }, open: t };
    }
    let n = $p(e);
    return { line: n, open: n.kind === "fence" ? n.fence : null };
  };
  var $o = xn(() => {
    Tp = /^(`{3,}|~{3,})([\s\S]*)$/, Dp = /^(#{1,6})(?:[ \t]+([\s\S]*))?$/, _p = /^(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/, Rp = /^([-*+]|\d{1,9}[.)])(?:([ \t]+)([\s\S]*))?$/, Ip = /^\[([ xX])\](?:[ \t]+|$)/, ma = /\r\n|\r|\n/g, Lp = /^\u{1F4C5}[ \t]?(\d{4}-\d{2}-\d{2})[ \t]*$/u, Pp = /^(\d{4})-(\d{2})-(\d{2})$/, qc = /^(:?)-+(:?)$/;
  });

  var eo = 1e5, jp = (e, t) => {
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
        let r = e.ordered, i = r ? e.marker.slice(-1) : e.marker;
        return { type: "item", ordered: r, marker: i, number: r ? Number(e.marker.slice(0, -1)) : null, task: e.task, due: e.due, level: n, runs: wn(e.content) };
      }
      default:
        if (e.text.length > 0 && e.indent === 0 && e.kind === "text")
          t.stack.length = 0;
        return { type: "paragraph", runs: wn(e.text) };
    }
  }, to = (e) => e.kind === "text" && e.indent <= 3 ? ka(e.text) : null, no = (e, t) => {
    if (!(e.kind === "text" && (e.indent === 0 || e.indent <= 3 && t.length === 0)))
      return null;
    let n = or(e.text);
    return n && n.length <= eo ? n : null;
  }, Jc = (e, t, n, r) => {
    let i = no(n, r);
    if (!i || !e[t + 1])
      return null;
    let f = to(Fr(e[t + 1], null).line);
    return f && f.length === i.length ? i : null;
  }, Kp = (e, t) => e.kind === "text" && (e.indent === 0 || e.indent <= 3 && t.length === 0) ? jc(e.content) : null, qp = (e, t, n, r) => {
    r.stack.length = 0;
    let i = (y) => e[y].text + e[y].eol, f = [{ raw: n, src: i(t) }], h = n.length, d = t + 2;
    for (;d < e.length; d++) {
      let { line: y } = Fr(e[d], null), C = y.kind === "text" ? or(y.text) : null;
      if (!C)
        break;
      if (Jc(e, d, y, r.stack))
        break;
      let R = C.length > h ? C.length : h;
      if ((f.length + 1) * R > eo)
        break;
      h = R, f.push({ raw: C, src: i(d) });
    }
    let p = ka(e[t + 1].text);
    while (p.length < h)
      p.push(null);
    return { block: {
      type: "table",
      align: p,
      rows: f.map((y) => {
        let C = y.raw.map(wn);
        while (C.length < h)
          C.push([]);
        return { cells: C, src: y.src };
      }),
      delimiter: i(t + 1)
    }, next: d };
  }, ba = (e, t, n) => {
    let r = Fr(e[t], null);
    if (r.line.kind !== "fence") {
      let h = Jc(e, t, r.line, n.stack);
      if (h)
        return qp(e, t, h, n);
      let d = Kp(r.line, n.stack);
      if (d)
        return n.stack.length = 0, { block: { type: "image", ...d }, next: t + 1 };
      return { block: jp(r.line, n), next: t + 1 };
    }
    n.stack.length = 0;
    let i = [], f = t + 1;
    for (;f < e.length; f++) {
      let h = Fr(e[f], r.open);
      if (h.line.kind === "fence") {
        f++;
        break;
      }
      i.push(h.line.text);
    }
    return { block: { type: "code", info: r.line.fence.info, code: i.join(`
`) }, next: f };
  }, Bn = (e) => {
    let n = Br(typeof e === "string" ? e : ""), r = { stack: [] }, i = [];
    for (let f = 0;f < n.length; ) {
      let h = ba(n, f, r);
      h.block.src = n.slice(f, h.next).map((d) => d.text + d.eol).join(""), i.push(h.block), f = h.next;
    }
    return { blocks: i, eol: n.length > 1 ? n[0].eol : `
` };
  };
  var _s = xn(() => {
    $o();
    Qr();
  });

  var ro, Is, Jp, br, Vo = (e) => e.map((t) => t.text).join(""), Rs = (e, t) => e.marks.filter((n) => n !== "code" && !t.has(n)), wa = (e) => e === " " || e === "\t" || e === `
` || e === "\f" || e === "\r" || e.charCodeAt(0) >= 128 && ua.test(e), Up = (e) => {
    let t = 0;
    while (t < e.length && wa(e[t]))
      t++;
    return t;
  }, Gp = (e) => {
    let t = e.length;
    while (t > 0 && wa(e[t - 1]))
      t--;
    return t;
  }, Uc = (e, t, n) => (n.plain || !e.marks.includes("code")) && e.text.length > 0 && wa(e.text[t ? 0 : e.text.length - 1]), Xp, Gc = (e, t, n) => t.auto && t.title === null && Vo(e) === t.href && Xp.test(t.href) && e.every((r) => !r.marks.includes("code") && Xr(n(r), n(e[0]))), Ho = (e, t) => {
    let n = [], r = [], i = (v) => t.plain ? null : v.link, f = (v) => r.some((y) => y.kind === v), h = (v, y, C) => v.kind === "link" || v.kind === "auto" ? rr(v.link, C) : y.includes(v.kind), d = (v, y) => {
      r.push({ kind: v, link: y }), n.push(v === "auto" ? { auto: y } : { open: v, link: y });
    }, p = (v, y) => {
      let C = (R) => {
        let L = v;
        while (L + 1 < e.length && Rs(e[L + 1], t.drop).includes(R))
          L++;
        return L;
      };
      return ro.filter((R) => y.includes(R) && !f(R)).map((R) => [R, C(R)]).sort((R, L) => L[1] - R[1]).map(([R]) => R);
    };
    for (let v = 0;v < e.length; v++) {
      let y = i(e[v]), C = Rs(e[v], t.drop), R = 0;
      while (R < r.length && h(r[R], C, y))
        R++;
      while (r.length > R) {
        let L = r.pop();
        n.push({ close: L.kind, link: L.link });
      }
      if (y && !f("link") && !f("auto")) {
        let L = v;
        while (L + 1 < e.length && rr(i(e[L + 1]), y))
          L++;
        let B = e.slice(v, L + 1), Y = Gc(B, y, (V) => Rs(V, t.drop));
        if (Y || Uc(B[0], !0, t) || Uc(B[B.length - 1], !1, t)) {
          for (let V of p(v, C))
            if (B.every((q) => Rs(q, t.drop).includes(V)))
              d(V);
        }
        if (Y) {
          d("auto", y), n[n.length - 1].runs = [v, L], v = L;
          continue;
        }
        d("link", y);
      }
      for (let L of p(v, C))
        d(L);
      n.push({ run: v });
    }
    while (r.length) {
      let v = r.pop();
      n.push({ close: v.kind, link: v.link });
    }
    return n;
  }, sr = (e) => {
    let t = [];
    for (let n of e) {
      if (!n || typeof n.text !== "string" || n.text === "")
        continue;
      let r = n.text.replace(br, " "), i = ca.filter((d) => (n.marks || []).includes(d)), f = n.link ? { href: `${n.link.href ?? ""}`.replace(br, ""), title: typeof n.link.title === "string" ? n.link.title.replace(br, " ") : null, auto: !!n.link.auto } : null, h = t[t.length - 1];
      if (h && Xr(h.marks, i) && rr(h.link, f))
        h.text += r;
      else
        t.push({ text: r, marks: i, link: f });
    }
    return t;
  }, Ls = (e) => {
    let t = e.map((n) => ({ ...n }));
    for (let n = 0;n < t.length; ) {
      if (!t[n].link) {
        n++;
        continue;
      }
      let r = n;
      while (r < t.length && rr(t[r].link, t[n].link))
        r++;
      let i = t.slice(n, r);
      if (t[n].link.auto && !Gc(i, t[n].link, (f) => f.marks))
        for (let f = n;f < r; f++)
          t[f].link = { ...t[f].link, auto: !1 };
      n = r;
    }
    return sr(t);
  }, $r = (e) => {
    let t = e;
    for (;; ) {
      let n = Ho(t, Jp), r = null;
      for (let d = 0;d < n.length && !r; d++) {
        let p = n[d].run;
        if (p === void 0 || t[p].marks.includes("code"))
          continue;
        let v = [];
        for (let B = d - 1;B >= 0 && ro.includes(n[B].open); B--)
          v.push(n[B].open);
        let y = [];
        for (let B = d + 1;B < n.length && ro.includes(n[B].close); B++)
          y.push(n[B].close);
        let C = t[p].text, R = v.length ? Up(C) : 0, L = y.length ? Gp(C) : C.length;
        if (R > 0)
          r = { i: p, at: R, ws: "head", marks: v };
        else if (L < C.length)
          r = { i: p, at: L, ws: "tail", marks: y };
      }
      if (!r)
        return t;
      let i = t[r.i], f = { ...i, marks: i.marks.filter((d) => !r.marks.includes(d)) }, h = [
        { ...r.ws === "head" ? f : i, text: i.text.slice(0, r.at) },
        { ...r.ws === "head" ? i : f, text: i.text.slice(r.at) }
      ];
      t = sr([...t.slice(0, r.i), ...h, ...t.slice(r.i + 1)]);
    }
  }, Vr = (e, t, n) => {
    let r = e.map((i) => ({ ...i }));
    while (r.length) {
      let i = n ? 0 : r.length - 1;
      if (r[i].link || r[i].marks.length)
        break;
      if (r[i].text = t(r[i].text), r[i].text)
        break;
      r.splice(i, 1);
    }
    return r;
  };
  var Sa = xn(() => {
    Qr();
    ro = ["strong", "em", "strike"], Is = /* @__PURE__ */ new Set, Jp = { drop: Is, plain: !1 }, br = /\r\n|\r|\n/g, Xp = /^(?:https?|mailto):[^\x00-\x20<>]*$/i;
  });

  function* Ps(e) {
    yield* zs, yield* sm(e);
  }
  var Yp, Qc, Qp = 4000000, jo = (e, t) => e.length === t.length && e.every((n, r) => n.text === t[r].text && Xr(n.marks, t[r].marks) && rr(n.link, t[r].link)), Zp = (e, t) => e.align.length === t.align.length && e.align.every((n, r) => n === t.align[r]) && e.rows.length === t.rows.length && e.rows.every((n, r) => n.cells.length === t.rows[r].cells.length && n.cells.every((i, f) => jo(i, t.rows[r].cells[f]))), so = (e, t) => !!e && !!t && e.type === t.type && (e.type === "table" ? Zp(e, t) : Yp[e.type].every((n) => e[n] === t[n]) && (e.type === "rule" || e.type === "code" || e.type === "image" || jo(e.runs, t.runs))), Kn = (e, t) => {
    let n = Br(e), r = { stack: t.slice() }, i = ba(n, 0, r), f = i.next === n.length, h = i.next === n.length - 1 && n[i.next].text === "";
    return f || h ? { block: i.block, stack: r.stack, hasBreak: h } : null;
  }, em = (e) => {
    let t = 0;
    for (let n of e)
      if (n === "(")
        t++;
      else if (n === ")" && --t < 0)
        return !1;
    return t === 0;
  }, Zc = (e) => e === "" || /[\s<>\x5c\x00-\x1f\x7f]/.test(e) || !em(e) ? `<${e.replace(/[\\<>]/g, (t) => "\\" + t)}>` : e, eu = (e) => e === null || e === void 0 ? "" : ` "${e.replace(/[\x5c"]/g, (t) => "\\" + t)}"`, tm = (e) => {
    let t = 0;
    for (let i of e.match(/`+/g) || [])
      t = Math.max(t, i.length);
    let n = "`".repeat(t + 1), r = e[0] === "`" || e[e.length - 1] === "`" || e[0] === " " && e[e.length - 1] === " " && e.trim() !== "" ? " " : "";
    return n + r + e + r + n;
  }, oo = (e, t, n = Ho(e, t)) => {
    let r = [], i = (p, v = null) => r.push({ s: p, esc: null, d: v }), f = { strong: t.strong, em: t.em, strike: "~~" }, h = (p, v) => t.per && t.per.has(p) ? t.per.get(p) : f[v], d = !1;
    for (let p = 0;p < n.length; p++) {
      let v = n[p];
      if (v.run !== void 0) {
        let y = e[v.run];
        if (!t.plain && y.marks.includes("code"))
          i(tm(y.text));
        else
          for (let C of y.text) {
            if (d && Os.test(C))
              d = !1;
            if (r.push({ s: C, esc: Qc.test(C) ? !d : null, d: null }), C === "<")
              d = !1;
          }
      } else if (v.auto)
        i(t.bare ? v.auto.href : `<${v.auto.href}>`), d = t.bare;
      else if (v.open)
        i(v.open === "link" ? "[" : h(p, v.open), v.open === "link" ? null : { open: !0, tok: p });
      else if (v.close === "link")
        i(`](${Zc(v.link.href)}${eu(v.link.title)})`);
      else if (v.close !== "auto")
        i(h(p, v.close), { open: !1, tok: p });
    }
    return r;
  }, Dn = (e) => {
    let t = "";
    for (let n of e)
      t += n.esc ? "\\" + n.s : n.s;
    return t;
  }, nm, rm = (e) => {
    let t = e.info.includes("`") ? "~" : "`", n = 0;
    for (let r of e.code.split(`
`)) {
      let i = nm[t].exec(r);
      if (i)
        n = Math.max(n, i[1].length);
    }
    return t.repeat(Math.max(3, n + 1));
  }, om = (e, t) => {
    switch (e.type) {
      case "heading":
        return "#".repeat(e.level) + (e.runs.length ? " " : "");
      case "quote":
        return e.runs.length ? "> ".repeat(e.depth) : ">" + " >".repeat(e.depth - 1);
      case "item": {
        let n = Math.min(e.level, t.stack.length), r = n > 0 ? t.stack[n - 1] + 1 : 0, i = t.stack.length > n ? t.stack[n] : 1 / 0, f = Math.min(Math.max(n > 0 ? t.cols[n - 1] ?? r : 0, r), i), h = e.ordered ? `${e.number}${e.marker}` : e.marker, d = e.task === "open" ? " [ ]" : e.task === "done" ? " [x]" : "";
        return " ".repeat(f) + h + d + (e.runs.length ? " " : "");
      }
      default:
        return "";
    }
  }, Ca = (e) => e.type === "item" && e.due ? ` \uD83D\uDCC5 ${e.due}` : "", zs, Wo, Xc = (e) => e.runs ? Vo(e.runs) : e.code ?? "", Yc, sm = (e) => [!0, !1].map((t) => {
    let n = { em: "*", strong: "**", bare: t, drop: Is, plain: !1 }, r = Ho(e, n), i = /* @__PURE__ */ new Map, f = (d, p) => {
      let v = d + p;
      while (v >= 0 && v < r.length && r[v].close === "auto")
        v += p;
      return v >= 0 && v < r.length ? v : -1;
    }, h = (d, p) => {
      let v = f(d, p);
      if (v < 0)
        return { cls: "edge", ch: null };
      let y = r[v], C = null;
      if (y.run !== void 0)
        C = e[y.run].marks.includes("code") ? "`" : p < 0 ? Array.from(e[y.run].text).pop() : String.fromCodePoint(e[y.run].text.codePointAt(0));
      else if (y.auto)
        C = !t ? "<" : p < 0 ? Array.from(y.auto.href).pop() : y.auto.href[0];
      else if (Yc.has(y.open || y.close))
        return { cls: "punct", ch: i.has(v) ? i.get(v)[0] : null };
      else
        return { cls: "punct", ch: null };
      return { cls: Os.test(C) ? "ws" : nr(C) ? "punct" : "word", ch: null };
    };
    for (let d = 0;d < r.length; d++) {
      let p = r[d].open;
      if (!Yc.has(p))
        continue;
      let v = d + 1;
      while (r[v].close !== p)
        v++;
      let y = [h(d, -1), h(d, 1), h(v, -1), h(v, 1)], C = y[0].cls !== "word" && y[3].cls !== "word", R = (Y) => y.some((ue) => ue.ch === Y), L = C && !R("_") ? "_" : !R("*") ? "*" : C ? "_" : "*", B = p === "strong" ? L + L : L;
      i.set(d, B), i.set(v, B);
    }
    return n.per = i, n;
  }), Na = (e, t, n) => {
    let r = Math.max(16, Math.floor(Qp / Math.max(1, n))), i = null, f = (h) => {
      if (!h.length || r <= 0)
        return;
      r--;
      for (let v of h)
        v.esc = !1;
      let d = t();
      if (d) {
        i = d;
        return;
      }
      for (let v of h)
        v.esc = !0;
      if (h.length === 1)
        return;
      let p = h.length >> 1;
      f(h.slice(0, p)), f(h.slice(p));
    };
    return f(e.filter((h) => h.esc)), i;
  }, Aa = (e) => {
    let t = Ho(e, zs[0]), n = oo(e, zs[0], t), r = "", i = [];
    for (let d of n)
      i.push(r.length), r += d.esc ? "\\" + d.s : d.s;
    let f = /* @__PURE__ */ new Set;
    for (let d = 0;d < n.length; ) {
      if (!n[d].d) {
        d++;
        continue;
      }
      let p = d;
      while (p + 1 < n.length && n[p + 1].d && n[p + 1].s[0] === n[d].s[0])
        p++;
      let v = da(r, i[d], i[p] + n[p].s.length);
      for (let y = d;y <= p; y++)
        if (!(n[y].d.open ? v.left : v.right))
          f.add(n[y].d.tok);
      d = p + 1;
    }
    let h = [];
    for (let d = 0;d < t.length; d++) {
      let p = t[d].open;
      if (!p || p === "link")
        continue;
      let v = d + 1;
      while (t[v].close !== p)
        v++;
      if (!f.has(d) && !f.has(v))
        continue;
      let y = 1 / 0, C = -1 / 0;
      for (let R = d + 1;R < v; R++) {
        let L = t[R];
        if (L.run !== void 0) {
          if (L.run < y)
            y = L.run;
          if (L.run > C)
            C = L.run;
        } else if (L.runs)
          for (let B of L.runs) {
            if (B < y)
              y = B;
            if (B > C)
              C = B;
          }
      }
      h.push({ mark: p, from: y, to: C, open: f.has(d), close: f.has(v) });
    }
    return h;
  }, Ea = (e, t) => ({ ...e, marks: e.marks.filter((n) => n !== t) }), tu = (e, t) => {
    let n = [], r = [];
    e.forEach((f) => {
      let h = n.length;
      if (f.marks.includes("code"))
        n.push(f);
      else
        for (let d of f.text)
          n.push({ text: d, marks: f.marks, link: f.link });
      r.push([h, n.length - 1]);
    });
    let i = (f, h) => !f.marks.includes("code") && nr(f.text) && rr(f.link, h.link);
    for (let f of t) {
      let h = r[f.from][0], d = r[f.to][1];
      if (f.open)
        for (let p = h;p <= d && i(n[p], n[h]); p++)
          n[p] = Ea(n[p], f.mark);
      if (f.close)
        for (let p = d;p >= h && i(n[p], n[d]); p--)
          n[p] = Ea(n[p], f.mark);
    }
    return $r(sr(n));
  }, nu = (e) => {
    let t = e;
    for (let n = 0;n < 4; n++) {
      let r = Aa(t);
      if (!r.length)
        break;
      t = t.slice();
      for (let i of r)
        for (let f = i.from;f <= i.to; f++)
          t[f] = Ea(t[f], i.mark);
      t = $r(sr(t));
    }
    return t;
  }, xa = (e, t, n, r, i, f) => {
    let h = n === e.runs ? e : { ...e, runs: n };
    for (let d of Ps(n)) {
      let p = e.type === "rule" ? [] : oo(n, d), v = () => e.type === "rule" ? "---" : t + Dn(p) + Ca(e), y = () => {
        let L = v(), B = Kn(L + i, r.stack);
        return B && B.hasBreak === i.length > 0 && so(B.block, h) && f(L) ? B : null;
      }, C = y();
      if (!C)
        continue;
      let R = Na(p, y, v().length) || C;
      return { line: v(), parsed: R };
    }
    return null;
  }, im, am = (e, t, n, r) => {
    let i = [{ s: "![", esc: null }];
    for (let p of e.alt)
      i.push({ s: p, esc: Qc.test(p) ? !0 : null });
    i.push({ s: `](${`${Zc(e.href)}${eu(e.title)}`.replace(im, "\\|")})`, esc: null });
    let f = () => {
      let p = Dn(i), v = Kn(p + n, t.stack);
      return v && v.hasBreak === n.length > 0 && so(v.block, e) && r(p) ? v : null;
    }, h = f();
    if (!h)
      return { line: Dn(i), parsed: Kn(Dn(i) + n, t.stack), lossy: !0 };
    let d = Na(i, f, Dn(i).length) || h;
    return { line: Dn(i), parsed: d, lossy: !1 };
  }, Oa = (e, t, n, r) => {
    if (e.type === "image")
      return am(e, t, n, r);
    let i = om(e, t), f = xa(e, i, e.runs, t, n, r);
    if (f)
      return { ...f, lossy: !1 };
    let h = Aa(e.runs);
    if (h.length) {
      let p = tu(e.runs, h), v = xa(e, i, p, t, n, r) || xa(e, i, nu(p), t, n, r);
      if (v)
        return { ...v, lossy: !0 };
    }
    for (let p of Wo) {
      let v = i + Dn(oo(e.runs, p)) + Ca(e), y = Kn(v + n, t.stack);
      if (y && y.block.type === e.type && Xc(y.block) === Xc(e) && r(v))
        return { line: v, parsed: y, lossy: !0 };
    }
    let d = i + Dn(oo(e.runs || [], Wo[1])) + Ca(e);
    return { line: d, parsed: Kn(d + n, t.stack), lossy: !0 };
  }, ru = (e, t, n) => {
    let r = rm(e), i = e.code === "" ? [] : e.code.split(`
`), f = [r + (e.info[0] === r[0] ? " " : "") + e.info, ...i, r].join(t.eol), h = Kn(f + n, t.stack);
    return { line: f, parsed: h, lossy: !(h && so(h.block, e)) };
  }, Ma = (e, t) => {
    for (let n of t) {
      let r = oo(e, n);
      for (let f of r)
        if (f.s === "|")
          f.esc = null;
      let i = () => jo(wn(Zr(Dn(r))), e);
      if (!i())
        continue;
      return Na(r, i, Dn(r).length), Dn(r);
    }
    return null;
  }, ou = (e) => {
    let t = Ma(e, Ps(e));
    if (t !== null)
      return { text: t.replace(/\|/g, "\\|"), lossy: !1 };
    let n = Aa(e);
    if (n.length) {
      let r = tu(e, n);
      if (t = Ma(r, Ps(r)), t === null) {
        let i = nu(r);
        t = Ma(i, Ps(i));
      }
    }
    for (let r = 0;t === null && r < Wo.length; r++) {
      let i = oo(e, Wo[r]);
      for (let h of i)
        if (h.s === "|")
          h.esc = null;
      let f = Dn(i);
      if (Vo(wn(Zr(f))) === Vo(e) || r === Wo.length - 1)
        t = f;
    }
    return { text: t.replace(/\|/g, "\\|"), lossy: !0 };
  };
  var su = xn(() => {
    $o();
    _s();
    Qr();
    Sa();
    Yp = {
      paragraph: [],
      heading: ["level"],
      item: ["ordered", "marker", "number", "task", "due", "level"],
      quote: ["depth"],
      rule: [],
      code: ["info", "code"],
      table: [],
      image: ["alt", "href", "title"]
    }, Qc = /[!-/:-@[-`{-~]/, nm = { "`": /^[ \t]*(`+)/, "~": /^[ \t]*(~+)/ }, zs = [];
    for (let e of [!0, !1])
      for (let [t, n] of [
        ["*", "**"],
        ["_", "__"],
        ["*", "__"],
        ["_", "**"]
      ])
        zs.push({ em: t, strong: n, bare: e, drop: Is, plain: !1 });
    Wo = [
      { em: "*", strong: "**", bare: !1, drop: new Set(ro), plain: !1 },
      { em: "*", strong: "**", bare: !1, drop: new Set(ro), plain: !0 }
    ], Yc = /* @__PURE__ */ new Set(["em", "strong"]);
    im = /\|/g;
  });

  var _a, lm = (e, t, n) => {
    let r = _a.exec(e);
    if (t)
      return r ? e.slice(0, -r[1].length) : null;
    return r ? null : e + n;
  }, wr = (e) => Fr({ text: e, eol: "" }, null).line, cm, um = (e) => {
    let t = `| ${e.join(" | ")} |`;
    return to(wr(t)) ? `| \\${t.slice(2)}` : t;
  }, fm = (e, t, n, r) => {
    let i = e.align.length, f = (pe) => {
      let Ne = _a.exec(pe);
      return Ne ? { text: pe.slice(0, -Ne[1].length), brk: Ne[1] } : { text: pe, brk: t.eol };
    }, h = (pe, Ne, et) => {
      if (typeof pe !== "string")
        return null;
      let $e = f(pe);
      if (/[\r\n]/.test($e.text))
        return null;
      let ze = wr($e.text), Ve = et ? no(ze, t.stack) : ze.kind === "text" ? or($e.text) : null;
      if (!Ve || Ve.length > i)
        return null;
      for (let Oe = 0;Oe < i; Oe++)
        if (Oe < Ve.length ? !jo(wn(Ve[Oe]), Ne.cells[Oe]) : Ne.cells[Oe].length)
          return null;
      return { ...$e, n: Ve.length, shown: Ne.cells };
    }, d = (pe) => {
      let Ne = pe.cells.map(ou), et = um(Ne.map((ze) => ze.text)), $e = Ne.some((ze) => ze.lossy);
      return { text: et, brk: t.eol, lossy: $e, canonical: !0, shown: $e ? or(et).map(wn) : pe.cells };
    }, [p, ...v] = e.rows, y = (pe) => ({
      text: `| ${e.align.slice(0, pe).map((Ne) => cm[Ne] || "---").join(" | ")} |`,
      brk: t.eol,
      canonical: !0
    });
    if (e.rows.length * i > eo)
      return { line: [d(p), y(i), ...v.map(d)].map((et) => et.text).join(t.eol), terminator: n, parsed: null, lossy: !0, kept: 0 };
    let C = 0, R = (pe) => {
      if (typeof pe !== "string")
        return;
      let Ne = or(f(pe).text)?.length ?? 0;
      if (Ne > C)
        C = Ne;
    };
    R(p.src), R(e.delimiter);
    for (let pe of v)
      R(pe.src);
    let L = C === i ? h(p.src, p, !0) : null, B = null;
    if (typeof e.delimiter === "string") {
      let pe = f(e.delimiter), Ne = to(wr(pe.text));
      if (Ne && Ne.length <= i && e.align.every((et, $e) => et === ($e < Ne.length ? Ne[$e] : null)))
        B = { ...pe, n: Ne.length };
    }
    let Y = d(p), ue = y(i), V = v.map(d), q = [];
    for (let pe = 0;pe < v.length; pe++) {
      let Ne = h(v[pe].src, v[pe], !1), et = pe > 0 ? no(wr(q[pe - 1].text), []) : null, $e = Ne && et ? to(wr(Ne.text)) : null;
      q.push(Ne && !($e && $e.length === et.length) ? Ne : V[pe]);
    }
    let F = [];
    if (L && B && B.n === L.n)
      F.push([L, B, ...q]);
    if (L && e.align.every((pe, Ne) => Ne < L.n || pe === null))
      F.push([L, y(L.n), ...q]);
    if (B && B.n === i)
      F.push([Y, B, ...q]);
    F.push([Y, ue, ...q], [Y, ue, ...V]);
    for (let pe of F) {
      if (!r(pe[0].text))
        continue;
      let Ne = pe.map((Ve, Oe) => Ve.text + (Oe < pe.length - 1 ? Ve.brk : "")).join(""), et = n ? pe[pe.length - 1].brk : "", $e = Kn(Ne + et, t.stack), ze = { ...e, rows: [pe[0], ...pe.slice(2)].map((Ve) => ({ cells: Ve.shown })) };
      if ($e && $e.hasBreak === et.length > 0 && so($e.block, ze))
        return { line: Ne, terminator: et, parsed: $e, lossy: pe.some((Ve) => Ve.lossy), kept: pe.filter((Ve) => !Ve.canonical).length };
    }
    let ce = [Y, ue, ...V].map((pe) => pe.text).join(t.eol);
    return { line: ce, terminator: n, parsed: Kn(ce + n, t.stack), lossy: !0, kept: 0 };
  }, Ta = (e, t, n) => {
    if (e.type === "table") {
      let i = Br(t), f = i.length > 2 ? no(wr(i[i.length - 1].text), []) : null;
      return { table: f ? f.length : 0, rows: e.rows.length, width: e.align.length };
    }
    if (e.type !== "paragraph" && e.type !== "image")
      return null;
    let r = no(wr(t), n);
    return r ? { header: r.length } : null;
  }, Da = (e, t, n) => {
    if (!e)
      return !1;
    let r = wr(t), i = to(r);
    if (e.header !== void 0)
      return !!i && i.length === e.header;
    if (e.table > 0 && i && i.length === e.table)
      return !0;
    if (n || r.kind !== "text")
      return !1;
    let f = or(t);
    if (f === null)
      return !1;
    let h = f.length > e.width ? f.length : e.width;
    return (e.rows + 1) * h <= eo;
  }, iu = (e) => {
    let t = /\r\n|\r|\n/.exec(e);
    return t ? e.slice(0, t.index) : e;
  }, dm = (e) => {
    let t = /^([ \t]*)([-*+]|\d{1,9}[.)])([ \t]*)/.exec(e);
    if (!t)
      return null;
    let n = 0;
    for (let i of t[1])
      n += i === "\t" ? 4 - n % 4 : 1;
    let r = t[3].length;
    return n + t[2].length + (r >= 1 && r <= 4 ? r : 1);
  }, Hr = (e, t, n = 1) => {
    if (e)
      e[t] = (e[t] || 0) + n;
  }, Sr = (e, t = {}) => {
    let n = t.eol === `\r
` || t.eol === "\r" ? t.eol : `
`, r = { stack: [], cols: [], eol: n }, i = t.stats || null, f = [], h = null, d = Array.isArray(e) && e.length ? e : [{ type: "paragraph", runs: [] }], p = (v) => {
      let y = f[f.length - 1];
      if (!y || !y.canonical || y.block.type !== "paragraph" && y.block.type !== "image")
        return !1;
      let { stack: C, cols: R, seq: L } = y.before, B = (ue) => !Da(L, ue, !1) && Ta(y.block, ue, C)?.header !== v, Y = Oa(y.block, { stack: C, cols: R, eol: n }, y.terminator, B);
      if (!Y.parsed || !B(Y.line))
        return !1;
      return y.body = Y.line, h = Ta(y.block, y.body, C), Hr(i, "seqBack"), !0;
    };
    for (let v = 0;v < d.length; v++) {
      let y = d[v], C = v === d.length - 1, R = y.type === "table", L = null, B = C ? "" : n, Y = null, ue = !1;
      if (typeof y.src === "string" && !(R && y.rows.length * y.align.length > eo))
        for (let q of [y.src, lm(y.src, C, n)]) {
          if (q === null)
            continue;
          let F = _a.exec(q), Q = Kn(q, r.stack);
          if (!(Q && so(Q.block, y) && Q.hasBreak === !C))
            continue;
          let ce = iu(q);
          if (Da(h, ce, R) && !(h.header !== void 0 && p(h.header)))
            continue;
          if (L = F && Q.hasBreak ? q.slice(0, -F[1].length) : q, B = Q.hasBreak ? F[1] : "", Y = Q, Hr(i, "src"), R)
            Hr(i, "rowsKept", y.rows.length + 1);
          break;
        }
      if (L === null) {
        let q = h, F = (ce) => !Da(q, iu(ce), R), Q = y.type === "code" ? ru(y, r, B) : R ? fm(y, r, B, F) : Oa(y, r, B, F);
        if (L = Q.line, Y = Q.parsed, ue = !0, Q.terminator !== void 0)
          B = Q.terminator;
        if (Hr(i, "canonical"), Q.lossy)
          Hr(i, "lossy");
        if (R)
          Hr(i, "rowsKept", Q.kept), Hr(i, "rowsCanonical", y.rows.length + 1 - Q.kept);
      }
      let V = f[f.length - 1];
      if (V && V.terminator === "\r" && (L + B)[0] === `
`)
        V.terminator = `\r
`;
      if (f.push({ body: L, terminator: B, block: y, before: { stack: r.stack.slice(), cols: r.cols.slice(), seq: h }, canonical: ue }), h = Ta(y, L, r.stack), Y)
        r.stack = Y.stack;
      else if (R)
        r.stack = [];
      if (y.type === "item" && Y && Y.block.type === "item") {
        let q = dm(L);
        if (r.cols.length = Y.block.level, q !== null)
          r.cols[Y.block.level] = q;
      } else if (!r.stack.length)
        r.cols.length = 0;
    }
    return f.map((v) => v.body + v.terminator).join("");
  }, Bs = (e) => {
    let t = (Array.isArray(e) ? e : []).map((n) => ({ type: "paragraph", runs: typeof n === "string" && n ? [{ text: n, marks: [], link: null }] : [] }));
    return t.length ? Br(Sr(t)).map((n) => n.text) : [];
  };
  var au = xn(() => {
    $o();
    _s();
    Qr();
    su();
    _a = /(\r\n|\r|\n)$/, cm = { left: ":--", center: ":-:", right: "--:" };
  });

  var hm = (e) => e.trimStart(), pm = (e) => e.trimEnd(), lu, mm, Ra = (e, t, n, r) => Number.isInteger(e) ? Math.min(n, Math.max(t, e)) : r, gm = (e) => Vr(Vr($r(Ls(sr(Array.isArray(e) ? e : []))), ga, !0), va, !1), vm = (e) => {
    let t = (Array.isArray(e.rows) && e.rows.length ? e.rows : [{ cells: [] }]).map((i) => {
      let f = { cells: (Array.isArray(i?.cells) ? i.cells : []).map(gm) };
      if (typeof i?.src === "string")
        f.src = i.src;
      return f;
    }), n = 1;
    for (let i of t)
      if (i.cells.length > n)
        n = i.cells.length;
    for (let i of t)
      while (i.cells.length < n)
        i.cells.push([]);
    let r = { ...e, align: Array.from({ length: n }, (i, f) => Array.isArray(e.align) && mm.has(e.align[f]) ? e.align[f] : null), rows: t };
    if (typeof r.delimiter !== "string")
      delete r.delimiter;
    return delete r.runs, r;
  }, ym = (e) => {
    let t = { ...e, alt: `${e.alt ?? ""}`.replace(br, " "), href: `${e.href ?? ""}`.replace(br, ""), title: typeof e.title === "string" ? e.title.replace(br, " ") : null };
    return delete t.runs, t;
  }, cu = (e) => {
    if (e.every((n) => !n.link && !n.marks.length && n.text.trim() === ""))
      return !1;
    let t = e[0];
    return !(t && !t.link && !t.marks.length && /^[ \t]/.test(t.text));
  }, Ia = (e) => !cu($r(Ls(sr(e)))), Ko = (e) => {
    let t = [], n = -1;
    for (let r of Array.isArray(e) ? e : []) {
      if (r.type === "table" || r.type === "image") {
        t.push(r.type === "table" ? vm(r) : ym(r)), n = -1;
        continue;
      }
      let i = { ...r };
      if (i.type !== "rule" && i.type !== "code")
        i.runs = $r(Ls(sr(Array.isArray(i.runs) ? i.runs : [])));
      if (i.type === "heading")
        i.runs = Vr(Vr(i.runs, hm, !0), pm, !1), i.level = Ra(i.level, 1, 6, 1);
      if (i.type === "quote")
        i.depth = Ra(i.depth, 1, 1 / 0, 1);
      if (i.type === "code")
        i.code = `${i.code ?? ""}`.replace(/\r\n?/g, `
`), i.info = `${i.info ?? ""}`.replace(br, " ").trim();
      if (i.type === "item") {
        if (i.runs = Vr(i.runs, ga, !0), i.ordered = !!i.ordered, typeof i.marker !== "string" || i.marker.length !== 1 || !lu[i.ordered].includes(i.marker))
          i.marker = lu[i.ordered][0];
        if (i.number = i.ordered ? Ra(i.number, 0, 999999999, 1) : null, i.task !== "open" && i.task !== "done")
          i.task = null;
        if (i.due = i.task && ya(i.due) ? i.due : null, i.due)
          i.runs = Vr(i.runs, va, !1);
        i.level = Math.max(0, Math.min(Number.isInteger(i.level) ? i.level : 0, n + 1)), n = i.level;
      } else if (i.type !== "paragraph" || cu(i.runs))
        n = -1;
      t.push(i);
    }
    return t.length ? t : [{ type: "paragraph", runs: [] }];
  };
  var uu = xn(() => {
    Sa();
    $o();
    lu = { true: ".)", false: "-*+" }, mm = /* @__PURE__ */ new Set(["left", "center", "right"]);
  });

  var ir = xn(() => {
    Qr();
    Kc();
    _s();
    au();
    uu();
  });

  var du = 86400000, km, qo = (e) => String(e).padStart(2, "0"), Fs = (e, t, n) => {
    let r = /* @__PURE__ */ new Date(0);
    return r.setUTCFullYear(e, t, n), r.getTime();
  }, La, Pa, hu = "0000-01-01", xr = (e) => {
    let t = km.exec(e);
    return [Number(t[1]), Number(t[2]), Number(t[3])];
  }, Wr = (e) => {
    let [t, n, r] = xr(e);
    return Fs(t, n - 1, r);
  }, za = (e) => {
    let t = new Date(Math.min(Pa, Math.max(La, e)));
    return `${String(t.getUTCFullYear()).padStart(4, "0")}-${qo(t.getUTCMonth() + 1)}-${qo(t.getUTCDate())}`;
  }, Ba = (e) => new Date(Wr(e)).getUTCDay(), pu = (e, t) => {
    let [n, r] = xr(e), i = Math.min(119999, Math.max(0, n * 12 + (r - 1) + t));
    return `${String(Math.floor(i / 12)).padStart(4, "0")}-${qo(i % 12 + 1)}-01`;
  }, _n = () => {
    let e = /* @__PURE__ */ new Date;
    return `${String(e.getFullYear()).padStart(4, "0")}-${qo(e.getMonth() + 1)}-${qo(e.getDate())}`;
  }, ar = (e, t) => za(Wr(e) + t * 86400000), bm = (e, t) => Math.round((Wr(e) - Wr(t)) / 86400000), fu, wm = (e, t) => {
    let n = `${e}\x00${t}`, r = fu.get(n);
    if (!r) {
      let i = {
        weekday: { weekday: "short", day: "numeric", month: "short" },
        date: { day: "numeric", month: "short" },
        year: { day: "numeric", month: "short", year: "numeric" },
        short: { weekday: "short" },
        long: { weekday: "long" },
        month: { month: "long", year: "numeric" }
      }[t];
      r = new Intl.DateTimeFormat(e, { ...i, timeZone: "UTC" }), fu.set(n, r);
    }
    return r;
  }, Sm, ao = (e, t, n, r = !0) => {
    let i = xr(n)[0] === 0, f = wm(e, t).formatToParts(Wr(n)).filter((h) => h.type !== "literal" || !Sm.test(h.value)).map((h) => h.type === "year" && i ? "0000" : h.value).join("").trim();
    return r ? f.charAt(0).toLocaleUpperCase(e) + f.slice(1) : f;
  }, mu = (e, t, n) => {
    let r = bm(e, t);
    if (r === 0)
      return n("notes_due_today");
    if (r === 1)
      return n("notes_due_tomorrow");
    if (r === -1)
      return n("notes_due_yesterday");
    if (Math.abs(r) <= 6)
      return ao(n.locale, "weekday", e);
    return ao(n.locale, xr(e)[0] === xr(t)[0] ? "date" : "year", e);
  }, gu = (e, t, n) => n ? "done" : e === t ? "today" : e < t ? "overdue" : "", vu, Jo = (e, t, n = !1) => ao(t.locale, "short", e, n), yu = (e, t) => ao(t.locale, "long", e, !1), ku = (e, t) => ao(t.locale, "date", e, !1), bu = (e, t) => ao(t.locale, "month", e), wu = (e) => {
    let [t, n] = xr(e);
    return new Date(Fs(t, n, 0)).getUTCDate();
  }, Fa = (e) => {
    try {
      let t = new Intl.Locale(e).getWeekInfo?.();
      if (t && Number.isInteger(t.firstDay))
        return t.firstDay % 7;
    } catch (t) {}
    return 1;
  }, $a = (e, t) => {
    let r = (Fa(t) - Ba(e) + 7) % 7 || 7;
    return ar(e, r);
  };
  var Mr = xn(() => {
    km = /^(\d{4})-(\d{2})-(\d{2})$/, La = Fs(0, 0, 1), Pa = Fs(9999, 11, 31), fu = /* @__PURE__ */ new Map, Sm = /\p{L}/u, vu = ["done", "today", "overdue"];
  });

  function xm(e) {
    let t = /* @__PURE__ */ new Set, n = [], r = [];
    Bn(e).blocks.forEach((h, d) => {
      if (!h.runs)
        return;
      let p = Ts(h.runs).trim();
      if (p)
        n.push(p);
      for (let v of Fo(h.runs))
        t.add(v.path.toLowerCase());
      if (h.task)
        r.push({ b: d, text: p, key: p, due: h.due, done: h.task === "done" });
    });
    let i = r.filter((h) => h.done).length, f = r.filter((h) => h.due && !h.done).map((h) => h.due).sort();
    return { title: n[0] || "", excerpt: n.slice(1).join(" "), tags: [...t], tasks: r, done: i, todo: r.length - i, due: f };
  }
  function Su(e = _n()) {
    let t = 0, n = 0, r = [], i = () => r.filter((L) => !L.trashed && L.kind === "note"), f = (L) => r.find((B) => B.id === L);
    function h(L, B) {
      return Object.assign(L, xm(B), { text: B, updatedAt: Date.now() }), n++, L;
    }
    function d(L, B) {
      let Y = h({ id: ++t, kind: "note", sources: [], ...B }, L);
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
- [ ] Взять гирлянды \uD83D\uDCC5 ` + ar(e, 1) + `
- [ ] Проверить проектор \uD83D\uDCC5 ` + ar(e, -1));
    function p({ view: L = "all", tag: B, q: Y = "" } = {}) {
      return { items: r.filter((V) => {
        if (Y && !V.text.toLowerCase().includes(Y.toLowerCase()))
          return !1;
        if (L === "trash")
          return V.trashed;
        if (V.trashed)
          return !1;
        if (L === "chaos")
          return V.kind === "chaos";
        if (V.kind !== "note")
          return !1;
        if (L === "untagged")
          return !V.tags.length;
        if (L === "tags")
          return !!V.tags.length;
        if (L === "tag")
          return V.tags.some((q) => q === B || q.startsWith(B + "/"));
        return !0;
      }).sort((V, q) => Number(!!q.pinned) - Number(!!V.pinned)), rev: n, next: null };
    }
    function v(L = _n()) {
      let B = /* @__PURE__ */ new Map, Y = { todo: 0, today: 0, overdue: 0, chaos: p({ view: "chaos" }).items.length }, ue = [];
      for (let q of i()) {
        Y.todo += q.todo, ue.push(...q.due);
        let F = /* @__PURE__ */ new Set;
        for (let Q of q.tags) {
          let ce = Q.split("/");
          while (ce.length)
            F.add(ce.join("/")), ce.pop();
        }
        for (let Q of F)
          B.set(Q, (B.get(Q) || 0) + 1);
      }
      Y.today = ue.filter((q) => q <= L).length, Y.overdue = ue.filter((q) => q < L).length;
      let V = Y.overdue ? "overdue" : Y.today ? "today" : "later";
      return { counts: Y, due: ue, tone: V, tags: Array.from(B, ([q, F]) => ({ path: q, count: F })) };
    }
    function y(L, B = _n()) {
      return { items: L === "all" ? i() : i().flatMap((ue) => ue.tasks.filter((V) => V.due && (V.due < B && !V.done || L === "today" && V.due === B)).map((V) => ({ ...V, id: ue.id, title: ue.title }))), rev: n, today: B };
    }
    function C(L) {
      let B = r.indexOf(L);
      if (B >= 0)
        r.splice(B, 1);
      n++;
    }
    function R(L, B, Y) {
      let ue = B ? "- [ ] " + Bs([L.task.text]).join(" ") : Bs(L.text.split(`
`)).join(`
`), V = Y != null ? f(Y) : d(B ? "Задачи из чата" : "");
      if (!V || V.trashed || V.kind !== "note")
        return null;
      return V.sources.push(...L.sources), h(V, V.text ? V.text + `

` + ue : ue), C(L), V;
    }
    return { create: d, get: f, update: h, list: p, tasks: y, outline: v, remove: C, promote: R };
  }
  var xu = xn(() => {
    ir();
    Mr();
  });

  function mt(e, t, n) {
    let r = document.createElement(e);
    if (t)
      r.className = t;
    if (n != null)
      r.textContent = n;
    return r;
  }
  function an(e, t, n, r) {
    let i = mt("button", e, t);
    if (i.type = "button", r)
      i.prepend(Tt(r));
    return i.addEventListener("click", n), i;
  }
  function Mn(e, t) {
    e.title = t, e.setAttribute("aria-label", t);
  }
  function Jn(e) {
    let t = document.getElementById("preview-notice");
    t.textContent = e, t.hidden = !1, clearTimeout(Mu), Mu = setTimeout(() => {
      t.hidden = !0;
    }, 4800);
  }
  function Vs(e, t) {
    let n = mt("a");
    n.download = e, n.href = URL.createObjectURL(new Blob([t], { type: "text/plain;charset=utf-8" })), n.click(), setTimeout(() => URL.revokeObjectURL(n.href), 30000);
  }
  function Go() {
    let e = /* @__PURE__ */ new Map;
    function t() {
      for (let [n, r] of e)
        if (n.isConnected && !r.hasAttribute("src"))
          r.src = Uo("logo.png");
    }
    return {
      add(n, r, i) {
        if (i !== Uo("logo.png"))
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
  function _u(e, t) {
    let n = mt("div", "demo-table-menu"), r = document.getElementById("main"), i = r.getBoundingClientRect();
    return new Promise((f) => {
      let h = new AbortController;
      function d(p) {
        h.abort(), n.remove(), f(p);
      }
      for (let p of e) {
        if (!p)
          continue;
        let v = an("", p.label, () => d(p.id), p.icon);
        v.disabled = !p.enabled, n.append(v);
      }
      r.append(n), n.style.left = Math.max(0, Math.min(t.x - i.left, i.width - n.offsetWidth)) + "px", n.style.top = Math.max(0, Math.min(t.y - i.top, i.height - n.offsetHeight)) + "px", n.onkeydown = (p) => {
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
  var sn, $s, Cu, Eu = (e) => ({ note: sn.get(e) }), qn = (e, t) => e.replace(/\{([^{}]+)\}/g, (n, r) => t[r] ?? n), Mu, co = (e) => Jn("Адрес в примере · " + e), jr = (e) => e === "logo.png", Uo = (e) => jr(e) ? "assets/logo.png" : "", Nu = (e) => e, Hs = (e) => jr(e) ? { w: null, h: null } : null, Au = (e, t) => t(Hs(e)), Ws = () => ["logo.png"], Ou = (e) => e.map(Hs), Tu, Du = (e) => jr(e);
  var nn = xn(() => {
    xu();
    dn();
    sn = Su(), $s = sn.list, Cu = sn.tasks;
    Tu = Uo;
  });

  dn();

  dn();

  var ia = {
    "clipboard.error": "Не удалось скопировать в буфер обмена.",
    "assistant.request": "Запрос",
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
  }, qt = (e, ...t) => typeof ia[e] === "function" ? ia[e](...t) : ia[e] ?? e, dp = { "common:apply": "Применить", "common:cancel": "Отмена", "common:close": "Закрыть", "common:copy": "Копировать", "common:delete": "Удалить", "common:italic": "Курсив", "common:no_results_found": "Ничего не найдено", "common:notes_add_storage": "Не удалось сохранить заметку", "common:notes_add_unavailable": "База данных приложения сейчас недоступна — попробуйте чуть позже", "common:notes_tasks_from_chat": "Задачи из чата", "common:search": "Поиск", notes_action_failed: "Действие не выполнено.", notes_all: "Все заметки", notes_append: "Дописать в заметку…", notes_chaos: "Хаос", notes_chaos_hint: "Записи, добавленные в «Хаос» из чатов и транскриптов: сделайте из них заметку, допишите в заметку, превратите в задачу или удалите", notes_clear_trash: "Очистить корзину", notes_conflict_banner: "Заметка изменилась в другом месте. Можно продолжить правку или выбрать, как сохранить изменения:", notes_conflict_copy: "Сохранить копией", notes_conflict_overwrite: "Сохранить мою версию", notes_conflict_reload: "Загрузить сохранённую", notes_confirm_empty: "Удалить всё из корзины навсегда? Это нельзя отменить.", notes_confirm_purge: "Удалить навсегда? Это нельзя отменить.", notes_drop_formats: "PNG, JPG, GIF, WebP, AVIF · до 25 МБ", notes_drop_hint: "Отпустите — картинка встанет на отмеченное место", notes_due: "Срок", notes_due_next_month: "Следующий месяц", notes_due_next_week: "Следующая неделя", notes_due_prev_month: "Предыдущий месяц", notes_due_remove: "Убрать срок", notes_due_today: "Сегодня", notes_due_tomorrow: "Завтра", notes_due_yesterday: "Вчера", notes_edited: "Изменено {time}", notes_editor_empty: "Выберите заметку или создайте новую", notes_empty_all: "Заметок пока нет — создайте первую кнопкой «Новая заметка»", notes_empty_chaos: "«Хаос» пуст", notes_empty_overdue: "Просроченных задач нет", notes_empty_tag: "Заметок с этой меткой нет", notes_empty_tags: "Заметок с метками нет — напишите #метку в любом месте заметки", notes_empty_today: "На сегодня задач нет", notes_empty_todo: "Задач нет", notes_empty_trash: "Корзина пуста", notes_empty_untagged: "У всех заметок есть метки", notes_export_failed: "Не удалось экспортировать заметку.", notes_export_md: "Экспорт в Markdown (.md)", notes_export_missing_images: "Заметка сохранена, но часть картинок ({missing}) недоступна.", notes_export_with_images: "Заметка и картинки ({count}) сохранены.", notes_fmt_bold: "Жирный", notes_more_formatting: "Ещё инструменты форматирования", notes_fmt_bullet: "Маркированный список", notes_fmt_code: "Код в строке", notes_fmt_code_block: "Блок кода", notes_fmt_heading: "Заголовок {n}", notes_fmt_link: "Вставить ссылку", notes_fmt_ordered: "Нумерованный список", notes_fmt_quote: "Цитата", notes_fmt_rule: "Разделитель", notes_fmt_strike: "Зачёркнутый", notes_fmt_table: "Вставить таблицу", notes_fmt_task: "Список задач", notes_fmt_text: "Обычный текст", notes_image: "Картинка", notes_image_adding: "Картинка добавляется…", notes_image_adding_many: "Картинки добавляются…", notes_image_cap: "Взяты первые {max} из {total}: за раз — не больше {max}", notes_image_copy_failed: "Не удалось скопировать картинку.", notes_image_corrupt: "{file}: повреждённое или неподдерживаемое изображение", notes_image_failed: "{file}: не удалось добавить", notes_image_kb: "{n} КБ", notes_image_link: "Картинку со страницы так не добавить — скопируйте и вставьте её или сохраните в файл", notes_image_mb: "{n} МБ", notes_image_missing: "Картинка недоступна", notes_image_not_image: "{file}: не картинка PNG, JPG, GIF, WebP или AVIF", notes_image_open: "Открыть", notes_image_open_app: "Открыть в программе", notes_image_open_failed: "Не удалось открыть картинку в программе.", notes_image_pasted: "Картинка из буфера обмена", notes_image_pick_failed: "Не удалось добавить картинки.", notes_image_too_big: "{file}: больше 25 МБ", notes_image_too_large_pixels: "{file}: разрешение картинки больше 40 мегапикселей", notes_image_unreadable: "{file}: файл не читается", notes_in_trash: "В корзине с {time}", notes_link_address: "Адрес ссылки", notes_link_hint: "Ctrl+щелчок — открыть", notes_link_open: "Открыть в браузере", notes_link_remove: "Убрать ссылку", notes_load_failed: "Не удалось загрузить заметки.", notes_long_note: "Длинная заметка — редактор может отвечать медленнее", notes_new: "Новая заметка", notes_open_failed: "Не удалось открыть заметку.", notes_overdue: "Просрочено", notes_pick_none: "Заметок пока нет", notes_pick_search: "Найти заметку", notes_pin: "Закрепить сверху", notes_placeholder: "Начните писать — первая строка станет заголовком, #метка разложит заметку", notes_preview_empty: "Выберите запись, чтобы посмотреть её", notes_purge: "Удалить навсегда", notes_reason_changed: "Задача изменилась в заметке.", notes_reason_db_unavailable: "Заметки сейчас недоступны. Попробуйте позже.", notes_reason_not_found: "Этой записи уже нет.", notes_reason_target_gone: "Эта заметка удалена или в корзине.", notes_reason_too_long: "Заметка длиннее 1 000 000 символов.", notes_restore: "Вернуть", notes_retry: "Повторить", notes_retry_save: "Повторить сохранение", notes_save_conflict: "Заметка изменилась в другом месте — ваши правки остались в редакторе. Выберите действие на панели выше.", notes_save_failed: "Заметка не сохранена — текст остался в редакторе.", notes_source_message: "Сообщение", notes_source_transcript: "Транскрипт", notes_table_align_center: "По центру", notes_table_align_left: "По левому краю", notes_table_align_right: "По правому краю", notes_table_col_delete: "Удалить столбец", notes_table_col_left: "Столбец слева", notes_table_col_right: "Столбец справа", notes_table_delete: "Удалить таблицу", notes_table_menu: "Действия с таблицей", notes_table_row_above: "Строка выше", notes_table_row_below: "Строка ниже", notes_table_row_delete: "Удалить строку", notes_tags: "Метки", notes_task_new: "Новая заметка «{title}»", notes_task_pick: "Задача в заметку — выберите заметку или создайте новую", notes_tasks_done: "Выполненные · {n}", notes_tasks_done_today: "Выполненные сегодня · {n}", notes_to_note: "Сделать заметкой", notes_to_task: "Сделать задачей", notes_to_trash: "В корзину", notes_todo: "Задачи", notes_trash: "Корзина", notes_truncated: "Показаны 200 лучших совпадений — уточните поиск, чтобы увидеть остальные", notes_unpin: "Открепить", notes_untagged: "Без меток", notes_untitled: "Без названия", show_more: "Показать ещё" }, un = Object.assign((e) => dp[e] ?? e, { locale: "ru-RU" });

  var hp = /* @__PURE__ */ new Map([
    ["ask", ["dm", qt("assistant.ask")]],
    ["search", ["search", qt("assistant.search")]],
    ["summary", ["notes-fmt-bullet", qt("assistant.summary")]],
    ["message", ["compose", qt("assistant.message")]],
    ["write", ["docs", qt("assistant.write")]],
    ["rephrase", ["redo", qt("assistant.rephrase")]],
    ["tone", ["notes-fmt-text", qt("assistant.tone")]],
    ["style", ["notes-fmt-quote", qt("assistant.style")]],
    ["web", ["external", qt("assistant.web")]],
    ["ask-chats", ["members", qt("assistant.askChats")]],
    ["find-chats", ["chat", qt("assistant.findChats")]],
    ["help", ["note", qt("assistant.help")]],
    ["note", ["add", qt("assistant.note")]],
    ["ask-notes", ["notes", qt("assistant.askNotes")]],
    ["find-notes", ["notes-tags", qt("assistant.findNotes")]],
    ["control", ["command", qt("assistant.control")]]
  ]);
  function Pc([e, t]) {
    let n = document.createElement("span");
    n.className = "composer-ai-activity";
    let r = document.createElement("span");
    return r.textContent = t, n.append(Tt(e), r), n;
  }
  function zc(e, t = []) {
    let n = document.createElement("div"), r = document.createElement("span");
    r.className = "composer-ai-activities";
    for (let f of new Set(t)) {
      let h = hp.get(f);
      if (h)
        r.append(Pc(h));
    }
    if (!r.children.length)
      r.append(Pc(["dm", qt("assistant.request")]));
    let i = document.createElement("span");
    return i.textContent = e, n.append(r, i), n;
  }

  nn();

  function Ru(e, t, n) {
    let r = { editRevision: 0 }, i = () => !1, f = () => n(r.text);
    function h(y, C) {
      let R = document.createRange();
      R.selectNodeContents(C), R.collapse(!0), y.removeAllRanges(), y.addRange(R);
    }
    function d(y, C) {
      if (y.classList.add("editing"), !y.children.length)
        y.append(document.createElement("p"));
      for (let R of y.children)
        R.contentEditable = i(C) ? "false" : "plaintext-only";
      y.addEventListener("input", () => {
        if (i(C))
          return;
        C.text = t(y), C.editRevision += 1, f();
      }), y.addEventListener("keydown", (R) => {
        if (i(C))
          return;
        if (R.key !== "Enter" || R.shiftKey || R.isComposing || R.keyCode === 229)
          return;
        let L = R.target.closest?.("[contenteditable]");
        if (!L || L === y)
          return;
        R.preventDefault(), v(L, y, C);
      });
    }
    function p(y) {
      return [...y.childNodes].filter((C) => !(C.nodeType === 1 && (C.tagName === "UL" || C.tagName === "OL" || C.tagName === "INPUT"))).map((C) => C.textContent ?? "").join("").trim();
    }
    function v(y, C, R) {
      let L = window.getSelection();
      if (!L.rangeCount)
        return;
      let B = L.getRangeAt(0), Y = B.startContainer, ue = Y.nodeType === 1 ? Y : Y.parentElement, V = () => {
        if (i(R))
          return;
        R.text = t(C), R.editRevision += 1, f();
      };
      if (y.tagName === "PRE") {
        B.deleteContents();
        let Q = document.createTextNode(`
`);
        B.insertNode(Q);
        let ce = document.createRange();
        ce.setStartAfter(Q), ce.collapse(!0), L.removeAllRanges(), L.addRange(ce), V();
        return;
      }
      if (y.classList.contains("doc-table") || ue?.closest?.("td, th")) {
        let Q = y.querySelector("table"), ce = ue?.closest?.("td, th"), pe = ce?.closest?.("tr");
        if (!Q || !ce || !pe)
          return;
        let Ne = [...Q.querySelectorAll("tr")], et = Ne.indexOf(pe), $e = [...pe.children].indexOf(ce);
        if (et < 0 || $e < 0)
          return;
        if (et + 1 < Ne.length) {
          let de = Ne[et + 1].children[$e] ?? Ne[et + 1].children[0];
          if (de)
            h(L, de);
          return;
        }
        let ze = Q.querySelector("tbody");
        if (!ze)
          ze = document.createElement("tbody"), Q.append(ze);
        let Ve = [...Q.querySelectorAll("thead th")], Oe = Math.max(Ve.length, pe.children.length, 1), K = document.createElement("tr");
        for (let de = 0;de < Oe; de += 1) {
          let me = document.createElement("td");
          if (Ve[de]?.style?.textAlign)
            me.style.textAlign = Ve[de].style.textAlign;
          K.append(me);
        }
        ze.append(K);
        let ke = K.children[$e] ?? K.children[0];
        if (ke)
          h(L, ke);
        V();
        return;
      }
      if (y.tagName === "UL" || y.tagName === "OL") {
        let Q = ue?.closest?.("li"), ce = Q?.parentElement;
        if (!Q || !ce)
          return;
        if (p(Q) === "") {
          let $e = [...ce.children], ze = $e.indexOf(Q), Ve = $e.slice(ze + 1);
          Q.remove();
          let Oe = document.createElement("p");
          if (Oe.contentEditable = "plaintext-only", ce === y)
            if (!ce.children.length)
              y.replaceWith(Oe);
            else if (Ve.length && ze > 0) {
              let K = document.createElement(ce.tagName.toLowerCase());
              K.contentEditable = "plaintext-only";
              for (let ke of Ve)
                K.append(ke);
              y.after(Oe, K);
            } else if (ze === 0)
              y.before(Oe);
            else
              y.after(Oe);
          else
            y.after(Oe);
          h(L, Oe), V();
          return;
        }
        B.deleteContents();
        let pe = B.cloneRange(), Ne = [...Q.children].find(($e) => $e.tagName === "UL" || $e.tagName === "OL");
        if (Ne)
          pe.setStart(B.endContainer, B.endOffset), pe.setEndBefore(Ne);
        else
          pe.selectNodeContents(Q), pe.setStart(B.endContainer, B.endOffset);
        let et = document.createElement("li");
        et.append(pe.extractContents()), Q.after(et), h(L, et), V();
        return;
      }
      if (y.tagName === "BLOCKQUOTE") {
        let Q = ue;
        while (Q && Q.parentElement !== y)
          Q = Q.parentElement;
        if (Q && (Q.textContent ?? "").trim() === "") {
          Q.remove();
          let et = document.createElement("p");
          if (et.contentEditable = "plaintext-only", !y.children.length)
            y.replaceWith(et);
          else
            y.after(et);
          h(L, et), V();
          return;
        }
        B.deleteContents();
        let ce = Q ?? y, pe = B.cloneRange();
        pe.selectNodeContents(ce), pe.setStart(B.endContainer, B.endOffset);
        let Ne = document.createElement("p");
        if (Ne.append(pe.extractContents()), Q)
          Q.after(Ne);
        else
          y.append(Ne);
        h(L, Ne), V();
        return;
      }
      B.deleteContents();
      let q = B.cloneRange();
      q.selectNodeContents(y), q.setStart(B.endContainer, B.endOffset);
      let F = document.createElement("p");
      F.contentEditable = "plaintext-only", F.append(q.extractContents()), y.after(F), h(L, F), V();
    }
    d(e, r);
  }

  var Mm = {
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
  }, Xo = (e) => `${String.fromCharCode(92)}b(?:${e})${String.fromCharCode(92)}b`;
  var Cm = {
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
        [Xo("async|await|break|case|catch|class|const|continue|debugger|default|delete|do|else|export|extends|false|finally|for|from|function|get|if|import|in|instanceof|let|new|null|of|return|set|static|super|switch|this|throw|true|try|typeof|undefined|var|void|while|with|yield"), "keyword"],
        [/\b[A-Z][A-Za-z0-9_$]*\b/, "type"],
        [/\b[a-z_$][\w$]*(?=[ \t]*\()/, "func"]
      ]
    },
    rust: {
      rules: [
        [/\/\/[^\n]*|\/\*[\s\S]*?\*\//, "comment"],
        [/'(?:[^'\x5c\n]|\x5c.)'/, "string"],
        [/r#*"[\s\S]*?"#*|"(?:[^"\x5c]|\x5c[\s\S])*"/, "string"],
        [/#!?\[[^\]\n]*\]|'[a-z_]\w*/, "meta"],
        [/\b(?:0[xXbBoO][0-9a-fA-F_]+|\d[\d_]*(?:\.\d+)?)(?:[iuf](?:8|16|32|64|128|size))?\b/, "number"],
        [Xo("as|async|await|break|const|continue|crate|dyn|else|enum|extern|false|fn|for|if|impl|in|let|loop|match|mod|move|mut|pub|ref|return|self|Self|static|struct|super|trait|true|type|unsafe|use|where|while"), "keyword"],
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
        [Xo("and|as|assert|async|await|break|class|continue|def|del|elif|else|except|False|finally|for|from|global|if|import|in|is|lambda|None|nonlocal|not|or|pass|raise|return|True|try|while|with|yield"), "keyword"],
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
        [Xo("add|all|alter|and|as|asc|between|by|case|create|delete|desc|distinct|drop|else|end|exists|foreign|from|full|group|having|in|index|inner|insert|into|is|join|key|left|like|limit|not|null|offset|on|or|order|outer|primary|references|right|select|set|table|then|union|update|values|view|when|where"), "keyword"]
      ]
    },
    shell: {
      rules: [
        [/#[^\n]*/, "comment"],
        [/"(?:[^"\x5c]|\x5c[\s\S])*"|'[^'\n]*'/, "string"],
        [/\$\{[^}\n]*\}|\$[\w@*#?]+|%[\w]+%/, "key"],
        [/\B-{1,2}[A-Za-z][\w-]*/, "meta"],
        [Xo("case|cd|do|done|echo|elif|else|esac|exit|export|fi|for|function|if|in|local|return|set|then|while"), "keyword"]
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
  }, Em = {
    json: "json",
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
  function Ha(e) {
    let t = String(e ?? "").trim().toLowerCase().replace(/^\./, "");
    return Em[t] ?? null;
  }
  var Iu = /* @__PURE__ */ new Map;
  function Nm(e) {
    let t = Iu.get(e);
    if (t)
      return t;
    let n = Cm[e];
    if (!n)
      return null;
    let r = n.rules.map(([f]) => `(${typeof f === "string" ? f : f.source})`).join("|"), i = {
      re: new RegExp(r, `g${n.flags ?? ""}`),
      roles: n.rules.map(([, f]) => Mm[f])
    };
    return Iu.set(e, i), i;
  }
  function Cr(e, t) {
    let n = document.createElement("span");
    return n.className = e, n.textContent = t, n;
  }
  function Am(e, t, n) {
    let { re: r, roles: i } = t;
    r.lastIndex = 0;
    let f = 0;
    for (let h = r.exec(e);h; h = r.exec(e)) {
      if (h[0] === "") {
        r.lastIndex += 1;
        continue;
      }
      if (h.index > f)
        n.append(document.createTextNode(e.slice(f, h.index)));
      let d = h.slice(1).findIndex((p) => p !== void 0);
      n.append(Cr(i[d], h[0])), f = h.index + h[0].length;
    }
    if (f < e.length)
      n.append(document.createTextNode(e.slice(f)));
  }
  var Om = 131072;
  function Wa(e, t) {
    let n = String(e ?? ""), r = document.createDocumentFragment();
    if (n.length > Om)
      return r.append(document.createTextNode(n)), r;
    if (t === "markdown")
      return Pm(n, r), r;
    let i = t ? Nm(t) : null;
    if (!i)
      return r.append(document.createTextNode(n)), r;
    return Am(n, i, r), r;
  }
  var Va = /(`[^`\n]+`)|(\*\*[^*\n]+\*\*|__[^_\n]+__)|(~~[^~\n]+~~)|(!?\[[^\[\]\n]*\]\([^)\n]*\))|(\*[^*\s][^*\n]*\*|_[^_\s][^_\n]*_)/g, Tm = ["hl-code", "hl-bold", "hl-strike", "hl-link", "hl-italic"], Lu = /^ {0,3}(```+|~~~+)/, Dm = /^ {0,3}#{1,6}\s/, _m = /^ {0,3}([-*_])\s*(?:\1\s*){2,}$/, Rm = /^ {0,3}[:|-][ \t:|-]*$/, Im = /^([ \t]*)(>[ \t]?|[-+*][ \t]|\d{1,9}[.)][ \t])/;
  function Pu(e) {
    let t = [], n = 0;
    Va.lastIndex = 0;
    for (let r = Va.exec(e);r; r = Va.exec(e)) {
      if (r.index > n)
        t.push(document.createTextNode(e.slice(n, r.index)));
      let i = r.slice(1).findIndex((f) => f !== void 0);
      t.push(Cr(Tm[i], r[0])), n = r.index + r[0].length;
    }
    if (n < e.length)
      t.push(document.createTextNode(e.slice(n)));
    return t;
  }
  function Lm(e) {
    if (Dm.test(e))
      return [Cr("hl-heading", e)];
    if (_m.test(e) || e.includes("|") && e.includes("-") && Rm.test(e))
      return [Cr("hl-rule", e)];
    let t = Im.exec(e);
    if (!t)
      return Pu(e);
    return [...t[1] ? [document.createTextNode(t[1])] : [], Cr("hl-marker", t[2]), ...Pu(e.slice(t[0].length))];
  }
  function Pm(e, t) {
    let n = e.split(`
`), r = null;
    n.forEach((i, f) => {
      if (f > 0)
        t.append(document.createTextNode(`
`));
      if (r) {
        let d = Lu.exec(i);
        if (d && d[1][0] === r.mark && d[1].length >= r.width && /^\s*$/.test(i.slice(d[0].length))) {
          r = null, t.append(Cr("hl-fence", i));
          return;
        }
        t.append(Cr("hl-codeblock", i));
        return;
      }
      let h = Lu.exec(i);
      if (h) {
        r = { mark: h[1][0], width: h[1].length }, t.append(Cr("hl-fence", i));
        return;
      }
      for (let d of Lm(i))
        t.append(d);
    });
  }

  var zm = /^\p{RGI_Emoji}$/v, Bm = /\p{RGI_Emoji}/v, Fm = new Intl.Segmenter(void 0, { granularity: "grapheme" });
  function ja(e) {
    return Array.from(e.replaceAll("️", ""), (t) => t.codePointAt(0).toString(16)).join("-");
  }
  function* uo(e) {
    if (!Bm.test(e))
      return;
    for (let { segment: t, index: n } of Fm.segment(e))
      if (zm.test(t))
        yield { 0: t, index: n };
  }
  function Ka(e, t) {
    return e.dataset.emojiArt = ja(t), e;
  }
  function $m(e) {
    let t = [], n = 0;
    for (let r of uo(e)) {
      if (r.index > n)
        t.push(document.createTextNode(e.slice(n, r.index)));
      let i = document.createElement("span");
      i.className = "em-art", i.textContent = r[0], t.push(Ka(i, r[0])), n = r.index + r[0].length;
    }
    if (n < e.length)
      t.push(document.createTextNode(e.slice(n)));
    return t;
  }
  function lr(e, t) {
    let n = String(t ?? "");
    if (uo(n).next().done)
      e.textContent = n;
    else
      e.replaceChildren(...$m(n));
    return e;
  }

  dn();
  var Vm = [
    { mark: "`", tag: "code", literal: !0 },
    { mark: "**", tag: "strong" },
    { mark: "__", tag: "u", docTag: "strong" },
    { mark: "~~", tag: "s" },
    { mark: "||", tag: "span", cls: "md-spoiler", dialect: "feed" },
    { mark: "*", tag: "em" },
    { mark: "_", tag: "em" }
  ], Yo = /\[(id|club|public|event)(\d+)\|([^\]\n]+)\]/y, qa = /(?:https?:\/\/|www\.)[^\s]+/iy, Hm = /(?:https?:\/\/|www\.)(?:\x5c[\x5c*_~|`\[\]]|[^\s\x5c*_\[\]])+/iy, Ua = "\\*_~|`[]", Wm = /[\p{L}\p{M}\p{N}_@.+%/-]+/gu, jm = /^[.+%/-]*@all[.+%/-]*$/, Km = /^[.+%/-]*@(?:all|online)[.+%/-]*$/;
  function ju(e) {
    if (!e)
      return null;
    let t = Number(e[2]), n = Number.isSafeInteger(t) && t > 0 && e[3].trim() !== "";
    return { source: e[0], mention: n ? { kind: e[1], id: t, label: e[3] } : null };
  }
  function zu(e) {
    return e.startsWith("@") ? e : `@${e}`;
  }
  function qm(e) {
    let t = [], n = 0;
    for (let r of uo(e)) {
      if (r.index > n)
        t.push(document.createTextNode(e.slice(n, r.index)));
      let i = document.createElement("span");
      i.className = "md-emoji", i.textContent = r[0], t.push(Ka(i, r[0])), n = r.index + r[0].length;
    }
    if (n < e.length)
      t.push(document.createTextNode(e.slice(n)));
    return t;
  }
  function Bu(e, ...t) {
    let n = document.createElement("span");
    return n.className = "md-link", n.title = e, n.dataset.url = e, n.append(...t), n;
  }
  function Jm(e) {
    let t = 0, n = 0;
    for (let i = 0;i < e.length; i += 1)
      if (e[i] === "(")
        t += 1;
      else if (e[i] === ")")
        n += 1;
    let r = e.length;
    while (r > 0) {
      let i = e[r - 1];
      if (i === ")") {
        if (n <= t)
          break;
        n -= 1, r -= 1;
        continue;
      }
      if (!`.,:;!?…»"'`.includes(i))
        break;
      r -= 1;
    }
    return e.slice(0, r);
  }
  var Fu = !1;
  function Um() {
    if (Fu)
      return;
    Fu = !0;
    try {
      let t = document.createElement("canvas");
      t.width = 512, t.height = 512;
      let n = t.getContext("2d");
      if (!n)
        return;
      n.scale(2, 2), n.fillStyle = "white";
      let r = 2654435769, i = () => (r ^= r << 13, r ^= r >>> 17, r ^= r << 5, (r >>> 0) / 4294967296);
      for (let f = 0;f < 2400; f += 1) {
        let h = i() * 256, d = i() * 256, p = 0.4 + i() * 0.6;
        n.globalAlpha = 0.25 + i() * 0.7;
        let v = [h], y = [d];
        if (h < p)
          v.push(h + 256);
        if (h > 256 - p)
          v.push(h - 256);
        if (d < p)
          y.push(d + 256);
        if (d > 256 - p)
          y.push(d - 256);
        for (let C of v)
          for (let R of y)
            n.beginPath(), n.arc(C, R, p, 0, Math.PI * 2), n.fill();
      }
      document.documentElement.style.setProperty("--spoiler-grain-image", `url("${t.toDataURL("image/png")}")`);
    } catch {}
  }
  var fo = null;
  function Gm(e) {
    if (e.dataset.spoilerNoise = "", Um(), !globalThis.IntersectionObserver)
      return;
    if (!fo) {
      if (fo = new IntersectionObserver((t) => {
        for (let n of t)
          n.target.classList.toggle("noise-active", n.isIntersecting);
      }), globalThis.MutationObserver && document.body)
        new MutationObserver((t) => {
          for (let n of t)
            for (let r of n.removedNodes) {
              if (r.nodeType !== 1 || r.isConnected)
                continue;
              if (r.hasAttribute("data-spoiler-noise"))
                fo.unobserve(r);
              for (let i of r.querySelectorAll("[data-spoiler-noise]"))
                fo.unobserve(i);
            }
        }).observe(document.body, { childList: !0, subtree: !0 });
    }
    fo.observe(e), requestAnimationFrame(() => {
      if (!e.isConnected)
        fo.unobserve(e);
    });
  }
  function Xm(e) {
    let t = document.createElement(e.tagName === "DIV" ? "div" : "span");
    t.className = "md-spoiler-noise", t.append(...e.childNodes), e.append(t), e.title = qt("md.spoiler"), e.tabIndex = 0, e.setAttribute("role", "button"), e.setAttribute("aria-expanded", "false");
    let n = () => {
      let r = e.classList.toggle("revealed");
      e.setAttribute("aria-expanded", String(r));
    };
    return e.addEventListener("click", (r) => {
      if (r.target.closest("a,button") && r.target !== e)
        return;
      n();
    }), e.addEventListener("keydown", (r) => {
      if (r.target !== e || r.key !== "Enter" && r.key !== " ")
        return;
      r.preventDefault(), n();
    }), Gm(e), e;
  }
  function Ym(e, t) {
    let n = document.createElement("span");
    return n.className = "md-image", n.title = t, n.dataset.url = t, n.dataset.alt = e, n.append(Tt("image"), document.createTextNode(e || qt("md.imageNoAlt"))), n;
  }
  function $u(e, t, n) {
    let r = t;
    while (r < n) {
      let i = e[r];
      if (i === ")" || i === " " || i === "\t" || i === "\r" || i === "\f" || i === "\v")
        break;
      r += 1;
    }
    if (r <= t || r >= n || e[r] !== ")")
      return null;
    return { url: e.slice(t, r), end: r + 1 };
  }
  function Ja(e, t, n, r) {
    if (!r)
      return e.indexOf(t, n);
    for (let i = n;i < e.length; i++)
      if (e[i] === "\\" && i + 1 < e.length && Ua.includes(e[i + 1]))
        i += 1;
      else if (e.startsWith(t, i))
        return i;
      else if (e[i] === "[" && t[0] !== "]") {
        if (Yo.lastIndex = i, ju(Yo.exec(e))?.mention)
          i = Yo.lastIndex - 1;
      }
    return -1;
  }
  function Ga(e, t, n, r, i) {
    let f = t === "feed" || t === "notify", h = [], d = "", p = () => {
      if (!d)
        return;
      if (f || i)
        h.push(...qm(d));
      else
        h.push(document.createTextNode(d));
      d = "";
    }, v = 0, y = -1, C = -1, R = -1, L = -1, B = (Y) => {
      if (Y < y)
        return y;
      let ue = e.indexOf(`
`, Y);
      return y = ue === -1 ? e.length : ue, y;
    };
    while (v < e.length) {
      let Y = e[v];
      if (r && Y === "\\" && v + 1 < e.length && Ua.includes(e[v + 1])) {
        d += e[v + 1], v += 2;
        continue;
      }
      if (Y === "h" || Y === "H" || Y === "w" || Y === "W") {
        let ue = r ? Hm : qa;
        ue.lastIndex = v;
        let V = ue.exec(e);
        if (V) {
          let q = r ? V[0].replace(/\x5c([\x5c*_~|`\[\]])/g, "$1") : V[0], F = f && n ? Jm(q) : "";
          if (qa.lastIndex = 0, F && qa.test(F)) {
            if (p(), h.push(Bu(/^www\./i.test(F) ? `https://${F}` : F, F)), r)
              d += q.slice(F.length), v += V[0].length;
            else
              v += F.length;
            continue;
          }
          if (f)
            p(), h.push(document.createTextNode(q));
          else
            d += q;
          v += V[0].length;
          continue;
        }
      }
      if (f && n && Y === "[") {
        let ue = e[v + 1];
        if (ue === "i" || ue === "c" || ue === "p" || ue === "e") {
          Yo.lastIndex = v;
          let V = ju(Yo.exec(e));
          if (V) {
            let { mention: q } = V;
            if (q)
              if (p(), t === "notify") {
                let F = document.createElement("span");
                F.className = "md-mention", F.textContent = zu(q.label), h.push(F);
              } else {
                let F = document.createElement("button");
                F.type = "button", F.className = "md-mention", F.dataset.mentionKind = q.kind, F.dataset.mentionId = String(q.id), F.dataset.mentionLabel = q.label, F.textContent = zu(q.label), h.push(F);
              }
            else
              d += V.source;
            v += V.source.length;
            continue;
          }
        }
      }
      if (t === "doc" && Y === "!" && e[v + 1] === "[" && v >= C) {
        let ue = B(v), V = e.indexOf("]", v + 2);
        if (V === -1 || V >= ue)
          C = ue;
        else if (e[V + 1] !== "(")
          C = V + 1;
        else {
          let q = $u(e, V + 2, ue);
          if (q) {
            p(), h.push(Ym(e.slice(v + 2, V), q.url)), v = q.end;
            continue;
          }
          C = V + 1;
        }
      }
      if (Y === "[" && v >= R && v >= L) {
        let ue = B(v), V = Ja(e, "](", v + 1, r);
        if (V === -1 || V >= ue)
          R = ue;
        else {
          let q = v + 1, F = -1;
          while (q < ue) {
            let ce = e[q];
            if (r && ce === "\\" && q + 1 < ue && Ua.includes(e[q + 1])) {
              q += 2;
              continue;
            }
            if (ce === "]")
              break;
            if (ce === "[") {
              let pe = Ja(e, "]", q + 1, r);
              if (pe === -1 || pe >= ue) {
                R = ue, q = -1;
                break;
              }
              if (F === -1)
                F = pe;
              q = pe + 1;
              continue;
            }
            q += 1;
          }
          let Q = !1;
          if (q > v + 1 && q < ue && e[q] === "]" && e[q + 1] === "(") {
            let ce = $u(e, q + 2, ue);
            if (ce)
              p(), h.push(Bu(ce.url, ...Ga(e.slice(v + 1, q), t, !1, r, i))), v = ce.end, Q = !0;
          }
          if (Q)
            continue;
          if (F !== -1) {
            let ce = e.lastIndexOf("[", F - 1);
            if (ce > v)
              L = ce;
          }
        }
      }
      if (Y === "`" || Y === "*" || Y === "_" || Y === "~" || Y === "|") {
        let ue = Vm.find((V) => e.startsWith(V.mark, v) && (!V.dialect || V.dialect === t || V.dialect === "feed" && t === "notify"));
        if (ue) {
          let V = v + ue.mark.length, q = Ja(e, ue.mark, V, r);
          if (q > V) {
            p();
            let F = e.slice(V, q), Q = document.createElement(t === "doc" && ue.docTag ? ue.docTag : ue.tag);
            if (ue.cls)
              Q.className = ue.cls;
            if (ue.literal)
              Q.textContent = F;
            else
              Q.append(...Ga(F, t, n, r, i));
            h.push(ue.cls === "md-spoiler" && t === "feed" ? Xm(Q) : Q), v = q + ue.mark.length;
            continue;
          }
        }
      }
      d += Y, v += 1;
    }
    return p(), h;
  }
  function Vu(e, t = !1) {
    let n = t ? Km : jm, r = t ? /@(?:all|online)/g : /@all/g, i = (R) => R.includes("@all") || t && R.includes("@online"), f = new Set(e), h = /* @__PURE__ */ new Map, d = [], p = [], v = e.map((R) => ({ node: R, eligible: !0 })).reverse(), y = 0;
    while (v.length) {
      let { node: R, eligible: L } = v.pop();
      if (R.nodeType === 3) {
        let Y = R.textContent;
        if (L && i(Y))
          d.push({ node: R, text: Y, offset: y });
        p.push(Y), y += Y.length;
        continue;
      }
      let B = L && R.tagName !== "CODE" && !R.classList.contains("md-link") && !R.classList.contains("md-mention");
      for (let Y = R.childNodes.length - 1;Y >= 0; Y--)
        v.push({ node: R.childNodes[Y], eligible: B });
    }
    let C = /* @__PURE__ */ new Set;
    for (let R of p.join("").matchAll(Wm))
      if (n.test(R[0])) {
        let L = t ? R[0].search(/@(?:all|online)/) : R[0].indexOf("@all");
        if (L >= 0)
          C.add(R.index + L);
      }
    for (let { node: R, text: L, offset: B } of d) {
      let Y = [], ue = 0;
      for (let V of L.matchAll(r)) {
        if (!C.has(B + V.index))
          continue;
        if (V.index > ue)
          Y.push(document.createTextNode(L.slice(ue, V.index)));
        let q = document.createElement("span");
        q.className = "md-collective-mention", q.textContent = V[0], Y.push(q), ue = V.index + V[0].length;
      }
      if (!Y.length)
        continue;
      if (ue < L.length)
        Y.push(document.createTextNode(L.slice(ue)));
      if (f.has(R))
        h.set(R, Y);
      else
        R.replaceWith(...Y);
    }
    return e.flatMap((R) => h.get(R) ?? R);
  }
  function Qo(e, t = "feed", n = !0, r = !1, i = !1) {
    let f = Ga(e, t, n, r, i);
    if (t === "feed" && n && e.includes("@all"))
      return Vu(f, !1);
    if (t === "notify" && n && (e.includes("@all") || e.includes("@online")))
      return Vu(f, !0);
    return f;
  }
  var Ku = /^ {0,3}(```+|~~~+)\s*(.*)$/, qu = /^ {0,3}(#{1,6})\s+(.*?)(?:\s+#+\s*)?$/, Ju = /^ {0,3}([-*_])\s*(?:\1\s*){2,}$/, js = /^ {0,3}>\s?/, Xa = /^( {0,7})([-+*])\s+(.*)$/, Qm = /^( {0,7})(\d{1,9})[.)]\s+(.*)$/, Zm = /^\[([ xX])\]\s+(.*)$/, eg = /^ {0,3}\|?[\s:|-]+\|?$/, tg = /^:?-+:?$/, Hu = /^ {4,}\S/, Wu = 64, ng = 4000, k1 = Object.freeze({ fences: !1, indentedCode: !1 }), rg = Object.freeze({ fences: !0, indentedCode: !0 }), Ks = (e) => e.trim() === "", qs = (e) => Xa.exec(e) || Qm.exec(e);
  function Ya(e) {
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
  function Qa(e, t = 1 / 0, n = !1) {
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
    let i = [], f = "", h = !1;
    for (let d = 0;d < r.length; d += 1) {
      let p = r[d];
      if (p === "\\" && r[d + 1] === "|") {
        f += "|", d += 1;
        continue;
      }
      if (p === "`")
        h = !h;
      if (p === "|" && !h) {
        if (i.push(f.trim()), i.length >= t)
          return n ? i : null;
        f = "";
        continue;
      }
      f += p;
    }
    if (i.length >= t)
      return n ? i : null;
    return i.push(f.trim()), i;
  }
  function Js(e, t) {
    let n = e[t], r = e[t + 1];
    if (!n || !r || !Ya(n) || !r.includes("-") || !eg.test(r))
      return null;
    let i = Qa(n, Wu);
    if (!i || !i.length)
      return null;
    let f = Qa(r, Wu);
    if (!f || f.length !== i.length)
      return null;
    if (i.length === 1 && !Ya(r))
      return null;
    if (!f.every((d) => tg.test(d)))
      return null;
    let h = f.map((d) => {
      if (/^:.*:$/.test(d))
        return "center";
      if (d.startsWith(":"))
        return "left";
      if (d.endsWith(":"))
        return "right";
      return "";
    });
    return { head: i, align: h };
  }
  function og(e, t) {
    if (e.length === t)
      return e;
    if (e.length > t)
      return e.slice(0, t);
    return [...e, ...Array(t - e.length).fill("")];
  }
  function Za(e, t) {
    return t.fences && Ku.test(e) || qu.test(e) || Ju.test(e) || js.test(e) || !!qs(e);
  }
  function sg(e, t, n) {
    return Za(e[t], n) || !!Js(e, t);
  }
  function ig(e, t, n) {
    let r = qs(e[t]), i = !Xa.exec(e[t]), f = r[1].length, h = new RegExp(`^ {${f + 2},}`), d = new RegExp(`^ {0,${f + 2}}`), p = [], v = t;
    while (v < e.length) {
      let y = qs(e[v]);
      if (!y || y[1].length !== f || !Xa.exec(e[v]) !== i)
        break;
      let C = y[3], R = null;
      if (!i) {
        let B = Zm.exec(C);
        if (B)
          R = B[1] !== " ", C = B[2];
      }
      let L = [C];
      v += 1;
      while (v < e.length && !Ks(e[v]) && (h.test(e[v]) || !sg(e, v, n)))
        L.push(e[v++].replace(d, ""));
      p.push({ blocks: Us(L, n), task: R });
    }
    return {
      block: { type: "list", ordered: i, start: i ? Number(r[2]) : 1, items: p },
      next: v
    };
  }
  function Uu(e, t, n) {
    let r = t + 2;
    while (r < e.length && !Ks(e[r]) && Ya(e[r]) && !Za(e[r], n))
      r += 1;
    return r;
  }
  function ag(e, t, n, r = void 0) {
    let i = r === void 0 ? Js(e, t) : r;
    if (!i)
      return null;
    let { head: f, align: h } = i, d = f.length, p = Uu(e, t, n);
    if ((1 + (p - (t + 2))) * d > ng)
      return null;
    let y = [];
    for (let C = t + 2;C < p; C += 1)
      y.push(og(Qa(e[C], d, !0), d));
    return { block: { type: "table", head: f, align: h, rows: y }, next: p };
  }
  function Us(e, t = rg) {
    let n = [], r = 0, i = 0;
    while (r < e.length) {
      let f = e[r];
      if (Ks(f)) {
        r += 1;
        continue;
      }
      if (t.fences) {
        let p = Ku.exec(f);
        if (p) {
          let v = p[1][0], y = p[1].length, C = new RegExp(`^ {0,3}${String.fromCharCode(92)}${v}{${y},}${String.fromCharCode(92)}s*$`), R = [];
          r += 1;
          while (r < e.length && !C.test(e[r]))
            R.push(e[r++]);
          r += 1, n.push({ type: "code", language: p[2].trim(), lines: R });
          continue;
        }
      }
      let h = qu.exec(f);
      if (h) {
        n.push({ type: "heading", level: h[1].length, text: h[2] }), r += 1;
        continue;
      }
      if (Ju.test(f)) {
        n.push({ type: "rule" }), r += 1;
        continue;
      }
      if (js.test(f)) {
        let p = [];
        while (r < e.length && js.test(e[r]))
          p.push(e[r++].replace(js, ""));
        n.push({ type: "quote", blocks: Us(p, t) });
        continue;
      }
      if (qs(f)) {
        let p = ig(e, r, t);
        n.push(p.block), r = p.next;
        continue;
      }
      if (r >= i) {
        let p = Js(e, r);
        if (p) {
          let v = ag(e, r, t, p);
          if (v) {
            n.push(v.block), r = v.next;
            continue;
          }
          i = Uu(e, r, t);
        }
      }
      if (t.indentedCode && Hu.test(f)) {
        let p = [];
        while (r < e.length && Hu.test(e[r]))
          p.push(e[r++].slice(4));
        n.push({ type: "code", language: "", lines: p });
        continue;
      }
      let d = [];
      while (r < e.length && !Ks(e[r]) && !Za(e[r], t) && (r < i || !Js(e, r)))
        d.push(e[r++]);
      if (!d.length)
        d.push(e[r++]);
      n.push({ type: "paragraph", text: d.join(`
`) });
    }
    return n;
  }

  function lg(e) {
    return Us(String(e ?? "").replace(/\r\n?/g, `
`).split(`
`), {
      fences: !0,
      indentedCode: !0
    });
  }
  function Qu(e, t = !1) {
    let n = document.createDocumentFragment();
    for (let r of lg(e))
      n.append(el(r, t));
    return n;
  }
  function el(e, t) {
    switch (e.type) {
      case "heading": {
        let n = document.createElement(`h${e.level}`);
        return n.append(...Qo(e.text, "doc", !0, !1, t)), n;
      }
      case "code": {
        let n = document.createElement("pre");
        if (n.className = "doc-code", e.language)
          n.dataset.language = e.language;
        if (e.lines.length === 1 && e.lines[0] === "")
          n.dataset.blankLine = "1";
        let r = document.createElement("code");
        return r.append(Wa(e.lines.join(`
`), Ha(e.language))), n.append(r), n;
      }
      case "quote": {
        let n = document.createElement("blockquote");
        for (let r of e.blocks)
          n.append(el(r, t));
        return n;
      }
      case "rule":
        return document.createElement("hr");
      case "list":
        return cg(e, t);
      case "table":
        return ug(e, t);
      default: {
        let n = document.createElement("p");
        return n.append(...Qo(e.text, "doc", !0, !1, t)), n;
      }
    }
  }
  function cg(e, t) {
    let n = document.createElement(e.ordered ? "ol" : "ul");
    if (e.ordered && e.start !== 1)
      n.start = e.start;
    for (let r of e.items) {
      let i = document.createElement("li");
      if (r.task !== null) {
        let h = document.createElement("input");
        h.type = "checkbox", h.checked = r.task, h.disabled = !0, i.append(h, document.createTextNode(" ")), i.className = r.task ? "doc-task doc-task-done" : "doc-task";
      }
      if (r.blocks.length === 1 && r.blocks[0].type === "paragraph")
        i.append(...Qo(r.blocks[0].text, "doc", !0, !1, t));
      else
        for (let h of r.blocks)
          i.append(el(h, t));
      n.append(i);
    }
    return n;
  }
  function ug(e, t) {
    let n = document.createElement("div");
    n.className = "doc-table";
    let r = document.createElement("table"), i = document.createElement("thead"), f = document.createElement("tr");
    e.head.forEach((d, p) => f.append(Gu("th", d, e.align[p], t))), i.append(f);
    let h = document.createElement("tbody");
    for (let d of e.rows) {
      let p = document.createElement("tr");
      d.forEach((v, y) => p.append(Gu("td", v, e.align[y], t))), h.append(p);
    }
    return r.append(i, h), n.append(r), n;
  }
  function Gu(e, t, n, r) {
    let i = document.createElement(e);
    if (n)
      i.style.textAlign = n;
    return i.append(...Qo(t, "doc", !0, !1, r)), i;
  }
  function cr(e) {
    if (e.nodeType === Node.TEXT_NODE)
      return e.nodeValue;
    if (e.nodeType !== Node.ELEMENT_NODE)
      return "";
    let t = [...e.childNodes].map(cr).join("");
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
  var Xu = /* @__PURE__ */ new Set([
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
  function fg(e) {
    let t = "", n = (r) => {
      let i = r.childNodes;
      for (let f = 0;f < i.length; f += 1) {
        let h = i[f];
        if (h.nodeType === Node.TEXT_NODE) {
          t += h.nodeValue ?? "";
          continue;
        }
        if (h.nodeType !== Node.ELEMENT_NODE)
          continue;
        if (h.tagName === "BR") {
          if (f !== i.length - 1 || r !== e)
            t += `
`;
          continue;
        }
        n(h);
      }
    };
    return n(e), t;
  }
  function dg(e, t) {
    let n = t.includes("`") ? "~" : "`", r = 0, i = 0;
    for (let f = 0;f < e.length; f += 1)
      if (e[f] === n) {
        if (i += 1, i > r)
          r = i;
      } else
        i = 0;
    return n.repeat(Math.max(3, r + 1));
  }
  function Zu(e) {
    let t = [];
    for (let n of e.children) {
      let r = tl(n);
      if (r === null)
        continue;
      if (n.tagName === "PRE") {
        t.push(r);
        continue;
      }
      let i = r.replace(/^\n+|\n+$/g, "");
      if (i !== "")
        t.push(i);
    }
    return `${t.join(`

`)}
`;
  }
  function tl(e) {
    let t = e.tagName;
    if (/^H[1-6]$/.test(t))
      return `${"#".repeat(Number(t[1]))} ${cr(e)}`;
    switch (t) {
      case "P":
        return cr(e);
      case "HR":
        return "---";
      case "PRE": {
        let n = e.querySelector("code"), r = e.dataset.language || "", i = fg(n ?? e), f = dg(i, r);
        if (i === "" && e.dataset.blankLine !== "1")
          return `${f}${r}
${f}`;
        return `${f}${r}
${i}
${f}`;
      }
      case "BLOCKQUOTE": {
        let n = [...e.children].map(tl).filter((i) => i !== null && i !== "");
        return (n.length ? n.join(`

`) : cr(e)).split(`
`).map((i) => i ? `> ${i}` : ">").join(`
`);
      }
      case "UL":
      case "OL":
        return ef(e, 0);
      case "DIV": {
        let n = e.querySelector("table");
        return n ? hg(n) : cr(e);
      }
      default:
        return cr(e);
    }
  }
  function ef(e, t) {
    let n = e.tagName === "OL", r = "  ".repeat(t), i = "  ".repeat(t + 1), f = [];
    return [...e.children].forEach((h, d) => {
      let p = h.querySelector(":scope > input[type=checkbox]"), v = p ? `[${p.checked ? "x" : " "}] ` : "", y = `${r}${n ? `${(e.start || 1) + d}.` : "-"} ${v}`;
      if (![...h.children].some((ue) => Xu.has(ue.tagName))) {
        let ue = [...h.childNodes].filter((V) => V !== p).map(cr).join("").trim();
        f.push(`${y}${ue}`);
        return;
      }
      let R = [], L = "", B = () => {
        let ue = L.trim();
        if (ue)
          R.push({ kind: "inline", text: ue });
        L = "";
      };
      for (let ue of h.childNodes) {
        if (ue === p)
          continue;
        if (ue.nodeType === Node.ELEMENT_NODE && Xu.has(ue.tagName))
          if (B(), ue.tagName === "UL" || ue.tagName === "OL")
            R.push({ kind: "list", text: ef(ue, t + 1) });
          else {
            let V = tl(ue);
            if (V !== null && V !== "")
              R.push({ kind: "block", tag: ue.tagName, text: V });
          }
        else
          L += cr(ue);
      }
      if (B(), !R.length) {
        f.push(y.trimEnd());
        return;
      }
      let Y = R[0];
      if (Y.kind === "list")
        f.push(y.trimEnd()), f.push(Y.text);
      else {
        let ue = Y.text.split(`
`);
        f.push(`${y}${ue[0]}`);
        for (let V = 1;V < ue.length; V += 1)
          f.push(ue[V] ? `${i}${ue[V]}` : "");
      }
      for (let ue = 1;ue < R.length; ue += 1) {
        let V = R[ue];
        if (V.kind === "list")
          f.push(V.text);
        else
          for (let q of V.text.split(`
`))
            f.push(q ? `${i}${q}` : "");
      }
    }), f.join(`
`);
  }
  function tf(e) {
    if (e.nodeType === Node.TEXT_NODE)
      return e.nodeValue ?? "";
    if (e.nodeType !== Node.ELEMENT_NODE)
      return "";
    if (e.tagName === "DIV" || e.tagName === "P")
      return `${[...e.childNodes].map(tf).join("")}
`;
    if (e.tagName === "BR")
      return `
`;
    return cr(e);
  }
  function Yu(e) {
    let t = [...e.childNodes].map(tf).join("").replace(/\r\n?|\n/g, " ").trim(), n = "", r = !1;
    for (let i = 0;i < t.length; i += 1) {
      let f = t[i];
      if (f === "`") {
        r = !r, n += f;
        continue;
      }
      if (f === "|" && !r) {
        n += "\\|";
        continue;
      }
      n += f;
    }
    return n;
  }
  function hg(e) {
    let t = (i) => `| ${i.join(" | ")} |`, n = [...e.querySelectorAll("thead th")], r = [t(n.map(Yu))];
    r.push(t(n.map((i) => {
      let f = i.style.textAlign;
      if (f === "center")
        return ":---:";
      if (f === "right")
        return "---:";
      if (f === "left")
        return ":---";
      return "---";
    })));
    for (let i of e.querySelectorAll("tbody tr"))
      r.push(t([...i.querySelectorAll("td")].map(Yu)));
    return r.join(`
`);
  }

  var pg = [",", ";", "\t"], nl = 256, Xs = 1e5, mg = /* @__PURE__ */ new Set(["DIV", "P", "LI", "BLOCKQUOTE", "PRE", "TR", "H1", "H2", "H3", "H4", "H5", "H6"]);
  function rf(e, t, {
    maxRows: n = 1 / 0,
    maxCols: r = 1 / 0,
    maxCells: i = 1 / 0,
    layout: f = null
  } = {}) {
    let h = [], d = e.length, p = e.startsWith("\uFEFF") ? 1 : 0, v = 0;
    while (p < d && h.length < n) {
      let y = [], C = f ? { start: p, ends: [], end: p } : null;
      while (!0) {
        let R = "";
        if (p < d && e[p] === '"') {
          p += 1;
          while (p < d) {
            let L = e[p];
            if (L === '"')
              if (p + 1 < d && e[p + 1] === '"')
                R += '"', p += 2;
              else {
                p += 1;
                break;
              }
            else
              R += L, p += 1;
          }
          while (p < d && e[p] !== t && e[p] !== `
` && e[p] !== "\r")
            R += e[p], p += 1;
        } else {
          let L = p;
          while (p < d && e[p] !== t && e[p] !== `
` && e[p] !== "\r")
            p += 1;
          R = e.slice(L, p);
        }
        if (y.push(R), C?.ends.push(p), y.length > v)
          v = y.length;
        if (y.length > r || (h.length + 1) * v > i)
          return h.push(y), { rows: h, columns: v, tooLarge: !0 };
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
      if (h.push(y), C)
        C.end = p, f.push(C);
    }
    return { rows: h, columns: v, tooLarge: !1 };
  }
  function gg(e) {
    let t = String(e ?? "");
    if (!t.length)
      return ",";
    let n = ",", r = -1, i = -1, f = 1;
    for (let h of pg) {
      let { rows: d } = rf(t, h, {
        maxRows: 20,
        maxCols: nl + 1,
        maxCells: Xs
      });
      if (!d.length)
        continue;
      let p = d.map((B) => B.length), v = /* @__PURE__ */ new Map;
      for (let B of p)
        if (B > 1)
          v.set(B, (v.get(B) ?? 0) + 1);
      if (!v.size)
        continue;
      let y = 0, C = 0;
      for (let [B, Y] of v)
        if (Y > C || Y === C && B > y)
          y = B, C = Y;
      let R = d.length >= 2 && p.every((B) => B === p[0] && B > 1) ? 1 : 0, L = C / p.length;
      if (R > r || R === r && L > i || R === r && L === i && y > f)
        n = h, r = R, i = L, f = y;
    }
    return n;
  }
  function vg(e, t, n = !1) {
    if (n || e.includes(t) || e.includes('"') || e.includes(`
`) || e.includes("\r"))
      return `"${e.replaceAll('"', '""')}"`;
    return e;
  }
  function nf(e) {
    if (e === ";")
      return qt("docs.csvSepSemicolon");
    if (e === "\t")
      return qt("docs.csvSepTab");
    return qt("docs.csvSepComma");
  }
  function Gs(e, t, n, r, i) {
    let f = document.createElement(e);
    if (e === "th")
      f.setAttribute("scope", "col");
    if (f.textContent = t, f.dataset.row = String(n), f.dataset.col = String(r), i)
      f.contentEditable = "true";
    return f;
  }
  function yg(e) {
    let t = [], n = "", r = !1, i = () => {
      t.push(n), n = "", r = !1;
    }, f = (h) => {
      let d = h.childNodes;
      for (let p = 0;p < d.length; p += 1) {
        let v = d[p];
        if (v.nodeType === 3) {
          let C = v.nodeValue ?? v.textContent ?? "";
          if (C.length)
            n += C, r = !0;
          continue;
        }
        if (v.nodeType !== 1)
          continue;
        let y = v.tagName;
        if (y === "BR") {
          if (p !== d.length - 1)
            n += `
`, r = !0;
          continue;
        }
        if (mg.has(y)) {
          if (r)
            i();
          let C = t.length;
          if (f(v), r || t.length === C)
            i();
          continue;
        }
        f(v);
      }
    };
    if (f(e), r)
      t.push(n);
    return t.join(`
`);
  }
  function of(e, { editable: t = !1, onEdit: n = null, onOpenSource: r = null } = {}) {
    let i = String(e ?? ""), f = gg(i), h = t ? [] : null, d = rf(i, f, { maxCols: nl, maxCells: Xs, layout: h }), p = document.createElement("div");
    if (p.className = "docs-csv", d.tooLarge) {
      let Ne = document.createElement("div");
      Ne.className = "docs-csv-bar";
      let et = document.createElement("span");
      et.className = "docs-csv-summary";
      let $e = Math.max(0, d.rows.length - 1);
      if (et.textContent = qt("docs.csvSummary", $e, d.columns, nf(f)), Ne.append(et), typeof r === "function") {
        let Ve = document.createElement("span");
        Ve.className = "docs-csv-actions";
        let Oe = document.createElement("button");
        Oe.type = "button", Oe.className = "docs-csv-action", Oe.textContent = qt("docs.modeSource"), Oe.addEventListener("click", () => r()), Ve.append(Oe), Ne.append(Ve);
      }
      p.append(Ne);
      let ze = document.createElement("p");
      return ze.className = "docs-notice info", ze.textContent = qt("docs.csvTooLarge"), p.append(ze), p;
    }
    let { rows: v, columns: y } = d;
    if (t && !v.length)
      v.push(["", ""], ["", ""]), y = 2;
    let C = document.createElement("div");
    C.className = "docs-csv-bar";
    let R = document.createElement("span");
    R.className = "docs-csv-summary";
    let L = () => {
      let Ne = Math.max(0, v.length - 1);
      R.textContent = qt("docs.csvSummary", Ne, y, nf(f));
    };
    L(), C.append(R);
    let B = null, Y = null;
    if (t) {
      let Ne = document.createElement("span");
      Ne.className = "docs-csv-actions", B = document.createElement("button"), B.type = "button", B.className = "docs-csv-action", B.textContent = qt("docs.csvAddRow"), Y = document.createElement("button"), Y.type = "button", Y.className = "docs-csv-action", Y.textContent = qt("docs.csvAddCol"), Ne.append(B, Y), C.append(Ne);
    }
    if (p.append(C), !v.length) {
      let Ne = document.createElement("p");
      return Ne.className = "docs-notice info", Ne.textContent = qt("docs.csvEmpty"), p.append(Ne), p;
    }
    let ue = document.createElement("div");
    ue.className = "docs-csv-wrap";
    let V = document.createElement("table");
    V.className = "docs-csv-table", V.setAttribute("aria-label", qt("docs.csvTableAria"));
    let q = document.createElement("thead"), F = document.createElement("tr"), Q = document.createElement("th");
    Q.className = "docs-csv-num", Q.setAttribute("scope", "col"), Q.textContent = "#", F.append(Q);
    for (let Ne = 0;Ne < y; Ne += 1)
      F.append(Gs("th", v[0][Ne] ?? "", 0, Ne, t));
    q.append(F);
    let ce = document.createElement("tbody"), pe = (Ne) => {
      let et = document.createElement("tr"), $e = document.createElement("th");
      $e.className = "docs-csv-num", $e.setAttribute("scope", "row"), $e.textContent = String(Ne), et.append($e);
      for (let ze = 0;ze < y; ze += 1)
        et.append(Gs("td", v[Ne][ze] ?? "", Ne, ze, t));
      return ce.append(et), et;
    };
    for (let Ne = 1;Ne < v.length; Ne += 1)
      pe(Ne);
    if (V.append(q, ce), ue.append(V), p.append(ue), t) {
      let Ne = /* @__PURE__ */ new Map, et = v.length, $e = y, ze = i.startsWith("\uFEFF") ? "\uFEFF" : "", Ve = h.find((me) => me.end > me.ends.at(-1)), Oe = Ve ? i.slice(Ve.ends.at(-1), Ve.end) : `
`, K = () => {
        L();
        let me = y !== $e;
        if (!me && v.length === et && !Ne.size) {
          n?.(i);
          return;
        }
        let be = v.map((Be, Ce) => {
          let rt = h[Ce], Ue = Ne.get(Ce), G = rt?.ends.at(-1), Se = (rt ? i.slice(G, rt.end) : Oe) || (Ce < v.length - 1 ? Oe : "");
          if (rt && !Ue && !me)
            return i.slice(rt.start, G) + Se;
          let Me = Ue ? Math.max(...Ue.keys()) : -1, Re = rt && !me ? Math.max(Be.length, Me + 1) : y, He = [];
          for (let Ke = 0;Ke < Re; Ke += 1) {
            let ot = rt?.ends[Ke], ye = Ke === 0 ? rt?.start : rt?.ends[Ke - 1] + 1;
            if (ot !== void 0 && !Ue?.has(Ke))
              He.push(i.slice(ye, ot));
            else {
              let Fe = Ue?.get(Ke) ?? Be[Ke] ?? "", ge = ot !== void 0 && i[ye] === '"' || Re === 1 && !Se && !Fe;
              He.push(vg(Fe, f, ge));
            }
          }
          return He.join(f) + Se;
        });
        n?.(ze + be.join(""));
      }, ke = (me = 0) => {
        if ((v.length + 1) * y > Xs)
          return;
        let be = v.length;
        v.push(Array(y).fill(""));
        let Be = pe(be);
        K(), (Be.children[me + 1] ?? Be.children[1])?.focus?.();
      }, de = () => {
        if (y + 1 > nl || v.length * (y + 1) > Xs)
          return;
        let me = y;
        y += 1;
        let be = Gs("th", "", 0, me, !0);
        F.append(be);
        let Be = 1;
        for (let Ce of ce.children)
          Ce.append(Gs("td", "", Be, me, !0)), Be += 1;
        K(), be.focus?.();
      };
      B?.addEventListener("click", () => ke(0)), Y?.addEventListener("click", de), V.addEventListener("input", (me) => {
        let be = me.target?.closest?.("td, th");
        if (!be || be.classList.contains("docs-csv-num"))
          return;
        let Be = Number(be.dataset.row), Ce = Number(be.dataset.col);
        if (!Number.isInteger(Be) || !Number.isInteger(Ce) || !v[Be] || Ce < 0 || Ce >= y || be.contentEditable !== "true")
          return;
        let rt = v[Be][Ce] ?? "", Ue = yg(be), G = Ne.get(Be);
        if (Ue === (G?.get(Ce) ?? rt))
          return;
        if (Ue === rt) {
          if (G.delete(Ce), !G.size)
            Ne.delete(Be);
        } else if (G)
          G.set(Ce, Ue);
        else
          Ne.set(Be, /* @__PURE__ */ new Map([[Ce, Ue]]));
        K();
      }), V.addEventListener("keydown", (me) => {
        if (me.key !== "Enter" || me.shiftKey || me.isComposing || me.keyCode === 229)
          return;
        let be = me.target?.closest?.("td, th");
        if (!be || be.contentEditable !== "true" || be.classList.contains("docs-csv-num"))
          return;
        me.preventDefault();
        let Be = Number(be.dataset.row), Ce = Number(be.dataset.col);
        if (!Number.isInteger(Be) || !Number.isInteger(Ce))
          return;
        let rt = Be + 1;
        if (rt < v.length) {
          let Ue = ce.children[rt - 1];
          (Ue?.children[Ce + 1] ?? Ue?.children[1])?.focus?.();
        } else
          ke(Ce);
      });
    }
    return p;
  }

  nn();
  function sf({ $: e, all: t, showList: n }) {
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
    ], i = r[0], f = e("#docs-body"), h = e("#docs-recent-list"), d = t('[name="docs-mode-group"]'), p = e("#docs-save"), v = e("#docs-save-as"), y = 0, C = "view";
    function R(V) {
      i.text = V, i.edited = !0, L();
    }
    function L() {
      e("#docs-title").textContent = i ? i.title + (i.edited ? " •" : "") : "Документы", p.disabled = !i || !i.edited, v.disabled = !i;
      for (let V of d)
        V.disabled = !i, V.checked = V.id === "docs-mode-" + C;
    }
    function B() {
      if (L(), f.replaceChildren(), !i) {
        f.append(mt("p", "docs-notice", "Файл не открыт. Выберите недавний или создайте новый."));
        return;
      }
      if (C === "source") {
        let V = mt("textarea", "docs-source-input"), q = mt("div", "docs-source");
        V.id = "docs-source", V.setAttribute("aria-label", "Текст документа"), V.spellcheck = !1, V.value = i.text, V.oninput = () => R(V.value), q.append(V), f.append(q), V.focus({ preventScroll: !0 });
      } else if (i.title.endsWith(".csv"))
        f.append(of(i.text, {
          editable: C === "wysiwyg",
          onEdit: R,
          onOpenSource() {
            C = "source", B();
          }
        }));
      else {
        let V = mt("article", "docs-md");
        if (V.append(Qu(i.text)), C === "wysiwyg")
          V.setAttribute("aria-label", "Правка документа"), Ru(V, Zu, R);
        V.onclick = (q) => {
          let F = q.target.closest(".md-link");
          if (F && (C === "view" || q.ctrlKey))
            co(F.dataset.url || F.textContent);
        }, f.append(V);
      }
    }
    function Y() {
      let V = e("#docs-open-list");
      V.replaceChildren(), h.replaceChildren();
      for (let q of r) {
        let F = mt("div", "docs-tab"), Q = an(q.closed ? "docs-recent-item" : "docs-tab-open", "", () => ue(q));
        if (Q.append(mt("span", "docs-tab-name", q.title), mt("span", "docs-tab-folder", "Киноклуб")), F.classList.toggle("active", q === i), F.append(Q), !q.closed) {
          let ce = an("docs-tab-close", "", () => {
            if (q.closed = !0, i === q)
              i = r.find((pe) => !pe.closed), C = "view", B();
            Y();
          }, "close");
          Mn(ce, "Закрыть " + q.title), F.append(ce);
        }
        (q.closed ? h : V).append(F);
      }
      if (e("#docs-recent").hidden = !h.childElementCount, !V.childElementCount)
        V.append(mt("p", "docs-empty-hint", "Открытых файлов нет."));
    }
    function ue(V, q = "view") {
      i = V, i.closed = !1, C = q, n(!1), Y(), B();
    }
    for (let V of d)
      V.onchange = () => {
        C = V.id.slice(10), B();
      };
    p.onclick = () => {
      i.edited = !1, L(), Jn("Изменения сохранены в примере до перезагрузки. «Сохранить как…» скачает копию.");
    }, v.onclick = () => Vs(i.title, i.text), e("#docs-open").onclick = () => {
      let V = { title: "Документ " + ++y + ".md", text: "" };
      r.push(V), ue(V, "source");
    }, ue(i);
  }

  dn();

  var rl = { locale: null, compare: null }, kg = (e) => {
    let t = e || "ru-RU";
    if (rl.locale !== t)
      rl = { locale: t, compare: new Intl.Collator(t).compare };
    return rl.compare;
  }, ol = (e) => e.slice(e.lastIndexOf("/") + 1), af = (e, t, n, r) => {
    let i = /* @__PURE__ */ new Map;
    for (let p of Array.isArray(e) ? e : []) {
      let v = p.path.lastIndexOf("/"), y = v < 0 ? "" : p.path.slice(0, v);
      if (!i.has(y))
        i.set(y, []);
      i.get(y).push(p);
    }
    let f = kg(t), h = [], d = (p, v) => {
      if (v >= 16)
        return;
      let y = i.get(p);
      if (!y)
        return;
      y.sort((C, R) => f(ol(C.path), ol(R.path)));
      for (let C of y) {
        let R = v + 1 < 16 && i.has(C.path), L = R && r.has(C.path);
        if (h.push({
          path: n && n.tag === C.path ? `/notes/tags/${n.raw}` : `/notes/tags/${C.path}`,
          key: C.path,
          title: ol(C.path),
          heading: `#${C.path}`,
          depth: v,
          count: C.count,
          expanded: R ? L : null,
          icon: "notes-hash"
        }), L)
          d(C.path, v + 1);
      }
    };
    return d("", 0), h;
  };

  dn();

  nn();
  dn();
  var Un = 100, wg = 3, Sg = 100, lf = 8640000000000000, Qe = (e, t, n) => {
    let r = document.createElement(e);
    if (t)
      r.className = t;
    if (n !== void 0 && n !== null)
      r.textContent = n;
    return r;
  }, Ys = (e, t, n, r, i, f) => {
    let h = n.map(r), d = new Set(h);
    for (let [v, y] of t) {
      if (d.has(v))
        continue;
      y.node.remove(), t.delete(v);
    }
    let p = e.firstElementChild;
    n.forEach((v, y) => {
      let C = t.get(h[y]);
      if (!C)
        C = i(h[y], v), t.set(h[y], C);
      if (f(C, v), C.node !== p)
        e.insertBefore(C.node, p);
      else
        p = p.nextElementSibling;
    });
  }, Qs = (e, t) => {
    let n = 0, r = (d) => {
      try {
        return typeof e.matches === "function" && e.matches(d);
      } catch {
        return !1;
      }
    }, i = () => e.isConnected && (r(":hover") || e === document.activeElement), f = () => {
      clearTimeout(n), n = 0;
    }, h = () => {
      f(), n = setTimeout(() => {
        if (n = 0, e.isConnected)
          t(i);
      }, Sg);
    };
    e.addEventListener("pointerenter", h), e.addEventListener("pointerleave", f), e.addEventListener("pointerdown", f), e.addEventListener("focus", () => {
      if (r(":focus-visible"))
        h();
    }), e.addEventListener("blur", f), e.addEventListener("keydown", f);
  }, Zo = { locale: null }, cf = (e, t) => {
    if (typeof e !== "number" || !Number.isFinite(e) || Math.abs(e) > lf)
      return "";
    let n = new Date(e);
    if (Number.isNaN(n.getTime()))
      return "";
    let r = t || "ru-RU";
    if (Zo.locale !== r)
      Zo = {
        locale: r,
        time: new Intl.DateTimeFormat(r, { hour: "2-digit", minute: "2-digit" }),
        day: new Intl.DateTimeFormat(r, { day: "numeric", month: "short" }),
        full: new Intl.DateTimeFormat(r, { dateStyle: "short" })
      };
    let i = /* @__PURE__ */ new Date;
    if (n.toDateString() === i.toDateString())
      return Zo.time.format(n);
    return (n.getFullYear() === i.getFullYear() ? Zo.day : Zo.full).format(n);
  }, sl = { locale: null, fmt: null }, xg = (e, t) => {
    if (!Number.isFinite(e))
      return "";
    let n = Math.abs(e) < 100000000000 ? e * 1000 : e;
    if (Math.abs(n) > lf)
      return "";
    let r = new Date(n);
    if (Number.isNaN(r.getTime()))
      return "";
    let i = t || "ru-RU";
    if (sl.locale !== i)
      sl = { locale: i, fmt: new Intl.DateTimeFormat(i, { day: "numeric", month: "short" }) };
    return sl.fmt.format(r);
  }, Mg = (e) => {
    if (!Number.isFinite(e) || e < 0)
      return "";
    let t = Math.floor(e / 1000), n = Math.floor(t / 3600), r = Math.floor(t % 3600 / 60), i = t % 60, f = (h) => String(h).padStart(2, "0");
    return n > 0 ? `${n}:${f(r)}:${f(i)}` : `${r}:${f(i)}`;
  }, Zs = (e, t, n) => {
    if (!Array.isArray(t) || !t.length) {
      e.textContent = "", e.hidden = !0;
      return;
    }
    let r = document.createDocumentFragment();
    for (let i of t) {
      if (!i || typeof i !== "object")
        continue;
      let f = Qe("button", "notes-source-chip");
      f.type = "button";
      let h = "dm", d = "", p = "";
      if (i.kind === "vk_message")
        h = "dm", d = [i.chatTitle, i.authorName].filter(Boolean).join(" · ") || n("notes_source_message"), p = xg(i.messageTime, n.locale);
      else if (i.kind === "transcript_session")
        h = "transcripts", d = i.title || n("notes_source_transcript");
      else if (i.kind === "transcript_segment")
        h = "transcripts", d = i.title || n("notes_source_transcript"), p = Mg(i.startMs);
      else
        continue;
      if (f.appendChild(Tt(h)), f.appendChild(Qe("span", "notes-source-label", d)), p)
        f.appendChild(Qe("span", "notes-source-meta", p));
      let v = p ? `${d} · ${p}` : d;
      f.setAttribute("data-tooltip", v), f.setAttribute("aria-label", v), f.addEventListener("click", () => {
        f.dispatchEvent(new CustomEvent("demo-source", { bubbles: !0, detail: i }));
      }), r.appendChild(f);
    }
    e.replaceChildren(r), e.hidden = !e.childElementCount;
  }, ei = (e, t = "note") => `${e.kind || t}:${e.id}`, il = (e) => {
    let t = /* @__PURE__ */ new Set;
    return e.filter((n) => {
      let r = ei(n);
      if (t.has(r))
        return !1;
      return t.add(r), !0;
    });
  }, Cg = /* @__PURE__ */ new Set(["storage", "unavailable", "timeout"]), Eg = (e, t) => t && Cg.has(t.code) ? e("notes_reason_db_unavailable") : "", ti = (e, t) => {
    let n = { view: null, q: "", items: [], next: null, truncated: !1, loaded: !1, loading: !1, stale: !1, failed: null }, r = 0, i = 0, f = -1, h = !1, d = !1, p = Un, v = !0, y = [], C = () => {
      if (v && (h || n.stale))
        return;
      for (let q of y.splice(0))
        q();
    }, R = (q) => {
      let { view: F, q: Q } = n;
      return e("list", () => $s(Q ? { view: F.view, tag: F.tag, q: Q } : { view: F.view, tag: F.tag, offset: q, limit: Un }));
    }, L = async () => {
      if (!v || !n.view)
        return;
      if (h) {
        d = !0;
        return;
      }
      h = !0;
      try {
        do {
          if (d = !1, !v)
            break;
          let q = r, F = Math.max(Un, p, n.stale ? 0 : n.items.length), Q = [], ce = 0, pe = null, Ne = null, et = !1, $e = null, ze = !1;
          for (let Ve = 0;Ve < wg; Ve++) {
            Q = [], ce = 0, pe = null, Ne = null, et = !1, $e = null, ze = !1;
            do {
              let Oe = await R(ce);
              if (!v)
                return;
              if (Oe.error)
                $e = Oe.error;
              if ($e || q !== r)
                break;
              if (pe === null)
                pe = Oe.rev, Ne = { items: Oe.items, next: n.q ? null : Oe.next, truncated: !!Oe.truncated, rev: Oe.rev };
              else if (Oe.rev !== pe) {
                ze = !0;
                break;
              }
              Q.push(...Oe.items), ce = n.q ? null : Oe.next, et = !!Oe.truncated;
            } while (ce !== null && Q.length < F);
            if (!v)
              return;
            if ($e || q !== r || !ze)
              break;
          }
          if (!v)
            return;
          if (q !== r) {
            d = !0;
            continue;
          }
          if ($e) {
            if (n.stale)
              Object.assign(n, { items: [], next: null, truncated: !1, loaded: !1, stale: !1 });
            p = Un, n.failed = $e, t();
            continue;
          }
          if (ze) {
            if (p = Un, n.stale && Ne && Ne.rev >= f)
              f = Ne.rev, Object.assign(n, {
                items: il(Ne.items),
                next: Ne.next,
                truncated: Ne.truncated,
                loaded: !0,
                stale: !1,
                failed: null
              }), t();
            continue;
          }
          if (pe < f) {
            p = Un;
            continue;
          }
          f = pe, Object.assign(n, { items: il(Q), next: ce, truncated: et, loaded: !0, stale: !1, failed: null }), p = Un, t();
        } while (d && v);
      } finally {
        h = !1, C();
      }
    };
    return { set: (q, F, Q = Un) => {
      if (!v)
        return;
      r++, i++, f = -1, p = Q, Object.assign(n, { view: q, q: F, loading: !1, stale: !0 }), L();
    }, reload: L, more: async () => {
      if (!v || h || n.loading || n.next === null)
        return;
      let q = ++i;
      n.loading = !0, t();
      let F = r, Q = f, ce = !1;
      try {
        let pe = await R(n.next);
        if (!v || F !== r || h)
          return;
        if (pe.error) {
          if (f === Q)
            n.failed = pe.error;
          return;
        }
        if (pe.rev < Q || pe.rev < f)
          return;
        if (pe.rev > Q)
          p = Math.max(Un, n.items.length + Un), ce = !0;
        else
          f = pe.rev, Object.assign(n, { items: il([...n.items, ...pe.items]), next: pe.next, failed: null });
      } finally {
        if (q === i) {
          if (n.loading = !1, v && !ce)
            t();
        }
      }
      if (ce && v && q === i) {
        if (await L(), v && q === i)
          t();
      }
    }, idle: () => new Promise((q) => {
      y.push(q), C();
    }), dispose: () => {
      v = !1, r++, i++, n.loading = !1, C();
    }, state: n };
  }, ho = (e, t, n, r, i, f) => Ys(e, t, n, (h) => ei(h, f), r, i), Er = (e, t) => {
    let n = document.createElement("div");
    n.className = "notes-failed", n.hidden = !0, n.setAttribute("role", "alert");
    let r = document.createElement("span");
    r.className = "notes-failed-icon", r.appendChild(Tt("warn"));
    let i = document.createElement("p");
    i.className = "notes-failed-text";
    let f = document.createElement("button");
    return f.type = "button", f.className = "notes-btn notes-failed-retry", f.textContent = e("notes_retry"), f.addEventListener("click", async () => {
      f.disabled = !0;
      try {
        await t();
      } finally {
        f.disabled = !1;
      }
    }), n.append(r, i, f), {
      node: n,
      show(h, d) {
        if (n.hidden = !h, !h)
          return;
        n.classList.toggle("inline", !!d);
        let p = [e("notes_load_failed"), Eg(e, h)].filter(Boolean).join(" ");
        if (i.textContent !== p)
          i.textContent = p;
      }
    };
  };

  var po = null, ur = (e) => {
    if (po && (!e || po.after === e))
      po.done(!1);
  }, ri = (e, t, n) => (ur(), new Promise((r) => {
    let i = Qe("div", "notes-confirm");
    i.setAttribute("role", "alertdialog");
    let f = Qe("button", "notes-btn danger", n("common:delete"));
    f.type = "button";
    let h = Qe("button", "notes-btn", n("common:cancel"));
    h.type = "button";
    let d = Qe("div", "notes-confirm-actions");
    d.append(f, h), i.append(Qe("span", "notes-confirm-text", t), d);
    let p = (y) => {
      if (y.key === "Escape")
        y.stopPropagation(), v.done(!1);
    }, v = {
      after: e,
      node: i,
      done(y) {
        if (po !== v)
          return;
        po = null, i.removeEventListener("keydown", p), i.remove(), r(y);
      }
    };
    f.addEventListener("click", () => v.done(!0)), h.addEventListener("click", () => v.done(!1)), i.addEventListener("keydown", p), e.after(i), po = v, h.focus();
  }));

  Mr();

  dn();
  var Ng = 250, oi = (e, t) => {
    let n = Qe("button", "notes-icon-btn notes-search-btn");
    n.type = "button", n.appendChild(Tt("search"));
    let r = `${e("common:search")} (Ctrl+F)`;
    n.setAttribute("data-tooltip", r), n.setAttribute("aria-label", r), n.setAttribute("aria-expanded", "false");
    let i = Qe("label", "notes-search"), f = Qe("span", "notes-search-icon");
    f.appendChild(Tt("search"));
    let h = Qe("input", "notes-search-input");
    h.type = "text", h.placeholder = e("common:search");
    let d = Qe("button", "notes-search-close");
    d.type = "button", d.appendChild(Tt("close"));
    let p = e("common:close");
    d.setAttribute("data-tooltip", p), d.setAttribute("aria-label", p), i.append(f, h, d), i.hidden = !0;
    let v = 0, y = "", C = (Y) => {
      if (Y === y)
        return;
      y = Y, t(Y);
    }, R = (Y) => {
      i.hidden = !Y, n.classList.toggle("active", Y), n.setAttribute("aria-expanded", `${Y}`);
    }, L = () => {
      R(!0), h.focus(), h.select();
    }, B = () => {
      clearTimeout(v), v = 0, h.value = "", R(!1), C("");
    };
    return n.addEventListener("click", () => i.hidden ? L() : B()), d.addEventListener("click", B), h.addEventListener("input", () => {
      clearTimeout(v), v = setTimeout(() => {
        v = 0, C(h.value.trim());
      }, Ng);
    }), h.addEventListener("keydown", (Y) => {
      if (Y.key !== "Escape")
        return;
      Y.stopPropagation(), B();
    }), h.addEventListener("blur", (Y) => {
      if (h.value.trim() || Y.relatedTarget === n || i.contains(Y.relatedTarget))
        return;
      B();
    }), {
      button: n,
      bar: i,
      open: L,
      reset() {
        clearTimeout(v), v = 0, h.value = "", y = "", R(!1);
      },
      set(Y) {
        clearTimeout(v), v = 0, h.value = Y, y = Y, R(!!Y);
      },
      dispose: () => clearTimeout(v)
    };
  };

  nn();
  var Ag = 200, ff = 3;
  function Og(e) {
    let t = e.excerpt || "";
    if (!e.tags?.length)
      return t;
    let n = new Set(e.tags.slice(0, ff).map((r) => "#" + r.toLowerCase()));
    return t.split(/\s+/).filter((r) => !n.has(r.toLowerCase())).join(" ");
  }
  var Tg = { all: "docs", untagged: "file", tags: "notes-tags", tag: "notes-hash", trash: "delete" }, fr = (e, t) => {
    if (e.textContent !== t)
      lr(e, t);
  }, Dg = (e, t) => {
    let n = 0;
    while (n < e.length && e[n] < t)
      n++;
    return n;
  }, _g = (e) => {
    let t = `${e ?? ""}`.split(/\r\n?|\n/).find((n) => n.trim().length > 0) || "";
    return Array.from(t.trim()).slice(0, Ag).join("");
  }, Rg = (e) => {
    let t = document.createElement("img");
    return t.className = "notes-row-thumb", t.alt = "", t.decoding = "async", t.draggable = !1, t.addEventListener("error", e, { once: !0 }), t;
  }, df = (e, t, n) => {
    let { lang: r } = t, i = (ye) => {
      switch (ye.view) {
        case "tag":
          return `#${ye.tag}`;
        case "untagged":
          return r("notes_untagged");
        case "tags":
          return r("notes_tags");
        case "trash":
          return r("notes_trash");
        default:
          return r("notes_all");
      }
    }, f = (ye) => {
      switch (ye.view) {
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
    }, h = (ye, Fe) => {
      let ge = Qe("button", "notes-icon-btn");
      return ge.type = "button", ge.appendChild(Tt(ye)), ge.setAttribute("data-tooltip", Fe), ge.setAttribute("aria-label", Fe), ge;
    }, d = Qe("div", "notes-head"), p = Qe("div", "notes-heading"), v = Qe("h2", "notes-title"), y = Qe("span", "notes-count");
    p.append(v, y);
    let C = h("compose", `${r("notes_new")} (Ctrl+N)`);
    C.classList.add("notes-new");
    let R = h("delete", r("notes_clear_trash"));
    R.classList.add("danger", "notes-clear");
    let L = oi(r, (ye) => {
      He.set(He.state.view, ye), Y.scrollTop = 0;
    });
    d.append(p, C, R, L.button);
    let B = Qe("div", "notes-items-wrap"), Y = Qe("div", "notes-items"), ue = Qe("div", "notes-rows"), V = Qe("p", "notes-note", r("notes_truncated")), q = Qe("button", "notes-btn ghost notes-more", r("show_more"));
    q.type = "button";
    let F = Qe("div", "notes-blank"), Q = Qe("span", "notes-blank-icon"), ce = Qe("p", "notes-blank-text");
    F.append(Q, ce);
    let pe = Er(r, () => He.reload());
    Y.append(pe.node, ue, V, q, F), B.appendChild(Y), e.append(d, L.bar, B);
    let Ne = typeof t.attachScrollbar === "function" ? t.attachScrollbar(Y) : () => {}, et = Go(Y), $e = null, ze = !1, Ve = null, Oe = null, K = /* @__PURE__ */ new Map, ke = /* @__PURE__ */ new Set, de = !0, me = !1, be = (ye) => {
      let Fe = {
        node: Qe("div", "notes-row"),
        mark: Qe("span", "notes-row-mark"),
        markKind: null,
        title: Qe("span", "notes-row-title"),
        excerpt: Qe("div", "notes-row-excerpt"),
        date: Qe("span", "notes-row-date"),
        tags: Qe("span", "notes-row-tags"),
        meta: Qe("div", "notes-row-meta"),
        tasks: null,
        image: null,
        thumb: null,
        thumbToken: 0,
        view: null,
        item: null
      };
      Fe.node.tabIndex = 0, Fe.node.setAttribute("role", "button"), Fe.node.dataset.key = ye, Fe.mark.hidden = !0, Fe.meta.append(Fe.mark, Fe.date, Fe.tags), Fe.node.append(Fe.title, Fe.excerpt, Fe.meta);
      let ge = () => {
        if (!de || !Fe.item || He.state.stale || Fe.view !== He.state.view)
          return;
        n.open(Fe.item);
      };
      return Fe.node.addEventListener("click", ge), Qs(Fe.node, (X) => {
        if (!de || !Fe.item || He.state.stale || Fe.view !== He.state.view)
          return;
        n.ahead(Fe.item, X);
      }), Fe.node.addEventListener("keydown", (X) => {
        if (X.key !== "Enter" && X.key !== " ")
          return;
        X.preventDefault(), ge();
      }), Fe;
    }, Be = (ye, Fe) => {
      let ge = Qe("span", ye);
      ge.appendChild(Tt(Fe));
      let X = Qe("span");
      return ge.appendChild(X), { node: ge, text: X };
    }, Ce = (ye, Fe) => {
      let ge = Fe.done ?? 0, X = (Fe.todo ?? 0) + ge;
      if (!X) {
        if (ye.tasks)
          ye.tasks.count.remove(), ye.tasks.over.remove(), ye.tasks.bar.remove(), ye.tasks = null;
        return;
      }
      if (!ye.tasks) {
        let Z = Be("notes-row-count", "notes-square-check"), j = Be("notes-row-over", "notes-due-overdue"), oe = Qe("div", "notes-row-bar"), Pe = Qe("i");
        oe.appendChild(Pe), ye.meta.insertBefore(Z.node, ye.tags), ye.node.appendChild(oe), ye.tasks = { count: Z.node, text: Z.text, over: j.node, overText: j.text, bar: oe, fill: Pe };
      }
      let re = ye.tasks, se = ge === X;
      fr(re.text, `${ge}/${X}`), re.count.classList.toggle("alldone", se), re.bar.classList.toggle("alldone", se), re.fill.style.width = `${Math.round(100 * ge / X)}%`;
      let ne = He.state.view.view === "trash" || !Array.isArray(Fe.due) ? 0 : Dg(Fe.due, n.today() || _n());
      if (ne) {
        if (fr(re.overText, String(ne)), !re.over.isConnected)
          ye.meta.insertBefore(re.over, ye.tags);
      } else
        re.over.remove();
    }, rt = () => {
      if (me)
        return;
      me = !0, queueMicrotask(() => {
        if (me = !1, de)
          et.now();
      });
    }, Ue = (ye, Fe) => {
      if (ye.image === Fe)
        return;
      ye.image = Fe;
      let ge = ++ye.thumbToken;
      if (ye.thumb)
        et.remove(ye.thumb), ye.thumb.remove(), ye.thumb = null;
      if (ye.node.classList.toggle("has-thumb", !!Fe), !Fe)
        return;
      let X = ye.node.dataset.key, re = () => {
        if (ye.thumb !== se)
          return;
        et.remove(se), se.remove(), ye.thumb = null, ye.node.classList.remove("has-thumb");
      }, se = ye.thumb = Rg(re);
      ye.node.appendChild(se);
      let ne = (oe, Pe) => {
        if (!de || K.get(X) !== ye || ye.thumb !== se || ye.thumbToken !== ge || Pe && ye.node.parentNode !== ue)
          return;
        if (oe) {
          et.add(se, se, oe), rt();
          return;
        }
        re();
      }, Z = Tu(Fe, n);
      if (!Z || typeof Z === "string") {
        ne(Z, !1);
        return;
      }
      let j = Z.then((oe) => ne(oe, !0));
      ke.add(j), j.finally(() => ke.delete(j));
    }, G = async () => {
      while (ke.size)
        await Promise.all(ke);
      if (de)
        et.now();
    }, Se = (ye, Fe) => {
      if (ye.item = Fe, !He.state.stale)
        ye.view = He.state.view;
      let ge = Fe.kind === "chaos", X = ge ? "notes-chaos" : Fe.pinned ? "pin" : null;
      if (ye.markKind !== X)
        ye.markKind = X, ye.mark.replaceChildren(...X ? [Tt(X)] : []), ye.mark.hidden = !X;
      fr(ye.title, ge ? _g(Fe.text) : Fe.title || r("notes_untitled")), fr(ye.excerpt, ge ? [Fe.nick, Fe.channel].filter(Boolean).join(" · ") : Og(Fe)), fr(ye.date, cf(He.state.view.view === "trash" ? Fe.trashedAt : Fe.updatedAt, r.locale)), fr(ye.tags, ge || !Array.isArray(Fe.tags) ? "" : Fe.tags.slice(0, ff).map((re) => `#${re}`).join(" ")), Ce(ye, ge ? {} : Fe), Ue(ye, ge ? null : Fe.image || null), ye.node.classList.toggle("active", ei(Fe) === $e);
    }, Me = () => {
      let ye = He.state, Fe = ye.q ? ye.loaded && !ye.stale ? ye.items.length : null : Oe;
      fr(y, Number.isInteger(Fe) ? `${Fe}${ye.q && ye.truncated ? "+" : ""}` : "");
    }, Re = () => {
      let ye = He.state;
      if (Me(), ho(ue, K, ye.items, be, Se), et.prune(), V.hidden = !ye.truncated, q.hidden = ye.next === null, q.disabled = ye.loading, pe.show(ye.failed, ye.items.length > 0), F.hidden = !ye.loaded || ye.items.length > 0 || !!ye.failed, ye.view) {
        fr(ce, ye.q ? r("common:no_results_found") : f(ye.view));
        let Fe = ye.q ? "search" : Tg[ye.view.view] || "docs";
        if (Ve !== Fe)
          Ve = Fe, Q.replaceChildren(Tt(Fe));
      }
      R.disabled = ze || ye.loaded && ye.items.length === 0 && !ye.q;
    }, He = ti(n.read, Re);
    Re(), q.addEventListener("click", () => He.more()), C.addEventListener("click", () => n.newNote()), R.addEventListener("click", async () => {
      if (!de || ze)
        return;
      if (!await ri(d, r("notes_confirm_empty"), r))
        return;
      if (!de || ze)
        return;
      ze = !0, Re();
      try {
        let ye = await n.act("empty-trash", { held: Ws() });
        if (!de)
          return;
        if (ye)
          n.emptied();
      } finally {
        if (ze = !1, de)
          Re();
      }
    });
    let Ke = (ye) => {
      $e = ye;
      for (let [Fe, ge] of K)
        ge.node.classList.toggle("active", Fe === ye);
    }, ot = (ye, Fe, ge) => {
      let X = ye.view === "trash";
      if (fr(v, i(ye)), Oe = null, C.hidden = X, R.hidden = !X, L.reset(), Fe)
        L.set(Fe);
      $e = X || n.current() === null ? null : `note:${n.current()}`, He.set(ye, Fe, ge), Y.scrollTop = 0;
    };
    return {
      async show(ye) {
        let Fe = He.state.view;
        if (Fe && Fe.view === ye.view && Fe.tag === ye.tag)
          He.reload();
        else
          ot(ye, "");
        if (await He.idle(), !de)
          return;
        await G();
      },
      async restore(ye, Fe) {
        if (ot(ye, Fe.q, Fe.count), await He.idle(), !de)
          return;
        Y.scrollTop = Fe.scroll, await G();
      },
      snapshot: () => ({ q: He.state.q, count: He.state.items.length, scroll: Y.scrollTop }),
      refresh: () => He.reload(),
      setActive: Ke,
      setCount: (ye) => {
        Oe = Number.isInteger(ye) ? ye : null, Me();
      },
      focusSearch: () => L.open(),
      relabel: () => {
        for (let ye of K.values())
          if (ye.item)
            Se(ye, ye.item);
      },
      dispose() {
        de = !1, He.dispose(), et.destroy(), L.dispose(), Ne();
      }
    };
  };

  nn();
  nn();
  dn();
  Mr();

  nn();
  dn();
  Mr();
  nn();
  var Lg = [
    ["level", "data-level"],
    ["ordered", "data-ordered"],
    ["marker", "data-marker"],
    ["number", "data-number"],
    ["task", "data-task"],
    ["due", "data-due"]
  ], ll = (e, t, n, r, i) => {
    let f = gu(t, r, n);
    e.classList.add("pm-due");
    for (let d of vu)
      e.classList.toggle(d, d === f);
    e.replaceChildren(Tt(f === "overdue" ? "notes-due-overdue" : "calendar"));
    let h = document.createElement("span");
    h.textContent = mu(t, r, i), e.appendChild(h);
  }, pf = (e, t, n) => ll(e, t.getAttribute("data-due"), t.getAttribute("data-task") === "done", n.today(), n.lang), Pg = [
    ["open", "view-file", "notes_image_open"],
    ["copy", "copy", "common:copy"],
    ["remove", "delete", "common:delete"]
  ], hf = (e, t, n, r) => {
    let i = document.createElement("div");
    i.className = "pm-image-bar";
    let f = new AbortController, h = { signal: f.signal };
    for (let [d, p, v] of Pg) {
      let y = document.createElement("button");
      y.type = "button", y.className = d === "remove" ? "pm-image-act danger" : "pm-image-act", y.appendChild(Tt(p));
      let C = document.createElement("span");
      C.textContent = r(v), y.appendChild(C), y.addEventListener("mousedown", (R) => R.preventDefault(), h), y.addEventListener("click", (R) => {
        R.preventDefault(), t[d](n);
      }, h), i.appendChild(y);
    }
    if (e.appendChild(i), i.offsetWidth + 16 > e.clientWidth)
      i.classList.add("start");
    return { el: i, off: f };
  }, cl = (e, t, n, r = null) => ({
    table(i) {
      let f = document.createElement("div");
      f.className = "notes-table";
      let h = document.createElement("table"), d = document.createElement("tbody");
      return h.appendChild(d), f.appendChild(h), {
        dom: f,
        contentDOM: d,
        update: (p) => p.type === i.type
      };
    },
    table_row(i) {
      let f = document.createElement("tr");
      return {
        dom: f,
        contentDOM: f,
        update: (h) => h.type === i.type
      };
    },
    image(i, f, h) {
      let d = i.attrs.href;
      if (r)
        Du(d);
      let p = document.createElement("div");
      p.className = "pm-image";
      let v = null, y = null, C = null, R = null, L = () => {
        if (!R)
          return;
        R.off.abort(), R.el.remove(), R = null;
      }, B = () => {
        if (L(), y)
          y.abort();
        if (y = null, v)
          n.remove(v);
        v = null, p.textContent = "";
      }, Y = () => {
        B();
        let F = document.createElement("div");
        F.className = "pm-image-missing", F.appendChild(Tt("notes-image-off"));
        let Q = document.createElement("span");
        Q.textContent = t.lang("notes_image_missing"), F.appendChild(Q), p.appendChild(F);
      }, ue = (F) => {
        B();
        let Q = v = document.createElement("div");
        Q.className = "pm-image-box", y = new AbortController;
        let { signal: ce } = y, pe = document.createElement("img");
        pe.alt = "", pe.decoding = "async", pe.draggable = !1, pe.addEventListener("error", () => {
          if (v === Q)
            Y();
        }, { signal: ce });
        let Ne = F.w !== null && F.h !== null, et = ($e, ze) => {
          Q.style.setProperty("--w", String($e)), Q.style.setProperty("--h", String(ze));
        };
        if (Ne)
          et(F.w, F.h);
        else
          Q.classList.add("natural"), pe.addEventListener("load", () => {
            et(pe.naturalWidth, pe.naturalHeight), Q.classList.remove("natural");
          }, { once: !0, signal: ce });
        if (Q.appendChild(pe), p.appendChild(Q), n.add(Q, pe, Uo(Ne && F.view && F.animated === !1 ? Nu(d) : d)), r && p.classList.contains("selected"))
          R = hf(Q, r, h, t.lang);
      }, V = (F) => F === null ? Y() : ue(F), q = jr(d) ? Hs(d) : null;
      if (q !== void 0)
        V(q);
      else
        p.appendChild(v = document.createElement("div")), v.className = "pm-image-box natural", C = Au(d, V);
      return {
        dom: p,
        update: (F) => F.type === i.type && F.attrs.href === d,
        selectNode() {
          if (!f.editable)
            return;
          if (p.classList.add("selected"), r && !R && v && v.querySelector("img"))
            R = hf(v, r, h, t.lang);
        },
        deselectNode() {
          p.classList.remove("selected"), L();
        },
        stopEvent: (F) => !!R && R.el.contains(F.target),
        destroy() {
          if (C)
            C();
          B();
        }
      };
    },
    item(i, f, h) {
      let d = document.createElement("div");
      d.className = "pm-item";
      let p = document.createElement("div");
      p.className = "pm-item-text", d.appendChild(p);
      let v = null, y = null, C = null, R = null, L = (q) => {
        if (q.preventDefault(), !f.editable)
          return;
        e();
        let F = h();
        if (F === void 0)
          return;
        let Q = f.state.doc.nodeAt(F);
        f.dispatch(f.state.tr.setNodeMarkup(F, null, { ...Q.attrs, task: Q.attrs.task === "done" ? "open" : "done" }));
      }, B = (q) => q.preventDefault(), Y = (q) => {
        if (q.preventDefault(), f.editable && t.open)
          t.open(h, q.currentTarget);
      }, ue = (q) => {
        let F = document.createElement("span");
        if (F.className = q, F.contentEditable = "false", t.open)
          F.tabIndex = 0, F.setAttribute("role", "button"), F.setAttribute("aria-haspopup", "dialog"), F.addEventListener("mousedown", B), F.addEventListener("click", Y), F.addEventListener("keydown", (Q) => {
            if (Q.key === "Enter" || Q.key === " ")
              Q.stopPropagation(), Y(Q);
          });
        return F;
      }, V = (q) => {
        for (let [Q, ce] of Lg) {
          let pe = q.attrs[Q];
          if (pe === null)
            d.removeAttribute(ce);
          else
            d.setAttribute(ce, String(pe));
        }
        if (q.attrs.task && !v)
          v = document.createElement("span"), v.className = "pm-box", v.contentEditable = "false", v.appendChild(Tt("notes-check")), v.addEventListener("mousedown", L), d.insertBefore(v, p);
        else if (!q.attrs.task && v)
          v.remove(), v = null;
        let F = q.attrs.task ? q.attrs.due : null;
        if (F) {
          if (!y)
            d.appendChild(y = ue("pm-due"));
          let Q = `${F} ${q.attrs.task} ${t.today()}`;
          if (Q !== R)
            pf(y, d, t);
          R = Q;
        } else if (y)
          y.remove(), y = null, R = null;
        if (q.attrs.task === "open" && !F && t.open) {
          if (!C) {
            C = ue("pm-due-add"), C.appendChild(Tt("notes-calendar-plus"));
            let Q = document.createElement("span");
            Q.textContent = t.lang("notes_due"), C.appendChild(Q), d.appendChild(C);
          }
        } else if (C)
          C.remove(), C = null;
      };
      return V(i), {
        dom: d,
        contentDOM: p,
        update(q) {
          if (q.type !== i.type)
            return !1;
          return V(q), !0;
        },
        ignoreMutation: (q) => q.type !== "selection" && !p.contains(q.target),
        stopEvent: (q) => [v, y, C].some((F) => !!F && F.contains(q.target))
      };
    }
  }), ul = (e, t) => {
    for (let n of e.querySelectorAll(".pm-item > .pm-due"))
      pf(n, n.parentElement, t);
  }, si = (e, { interactive: t = !1 } = {}) => ({
    link(n) {
      let r = document.createElement("a");
      if (r.setAttribute("data-href", n.attrs.href), n.attrs.auto)
        r.setAttribute("data-auto", "");
      if (r.setAttribute("data-tooltip", e(n)), t)
        r.tabIndex = 0, r.setAttribute("role", "link");
      return { dom: r };
    }
  });

  var zg = { all: "notes_todo", today: "notes_due_today", overdue: "notes_overdue" }, Bg = {
    all: ["notes-todo", "notes_empty_todo"],
    today: ["notes-due-today", "notes_empty_today"],
    overdue: ["notes-due-overdue", "notes_empty_overdue"]
  }, dr = (e, t) => {
    if (e.textContent !== t)
      lr(e, t);
  }, mo = (e) => `task:${e.id}:${e.b}`, mf = (e, t, n) => {
    let { lang: r } = t, i = Qe("div", "notes-head"), f = Qe("div", "notes-heading"), h = Qe("h2", "notes-title"), d = Qe("span", "notes-count");
    f.append(h, d);
    let p = Qe("button", "notes-icon-btn notes-new");
    p.type = "button", p.appendChild(Tt("compose"));
    let v = `${r("notes_new")} (Ctrl+N)`;
    p.setAttribute("data-tooltip", v), p.setAttribute("aria-label", v), p.addEventListener("click", () => n.newNote()), i.append(f, p);
    let y = Qe("div", "notes-items-wrap"), C = Qe("div", "notes-items"), R = Qe("div", "notes-tasks"), L = Qe("div", "notes-blank"), B = Qe("span", "notes-blank-icon"), Y = Qe("p", "notes-blank-text");
    L.append(B, Y);
    let ue = Er(r, () => gt());
    C.append(ue.node, R, L), y.appendChild(C), e.append(i, y);
    let V = typeof t.attachScrollbar === "function" ? t.attachScrollbar(C) : () => {}, q = null, F = null, Q = { items: [], today: null }, ce = !1, pe = !0, Ne = null, et = 0, $e = -1, ze = !1, Ve = !1, Oe = !0, K = [], ke = null, de = null, me = null, be = /* @__PURE__ */ new Set, Be = /* @__PURE__ */ new Map, Ce = /* @__PURE__ */ new Map, rt = /* @__PURE__ */ new Map, Ue = 0, G = /* @__PURE__ */ new Map, Se = (De) => {
      if (!me || !De || De.id !== me.id)
        return !1;
      let Ee = n.followed(me.id);
      return De.b === (Ee === void 0 ? me.b : Ee);
    }, Me = () => {
      for (let De of G.values())
        for (let Ee of De.rowMaps)
          for (let Xe of Ee.values())
            Xe.node.classList.toggle("active", Se(Xe.item));
    }, Re = (De) => {
      if (!Oe || pe || !De.item)
        return;
      me = { id: De.item.id, b: De.item.b }, Me(), Promise.resolve(n.open(De.item)).then(() => {
        if (Oe)
          Me();
      }).catch((Ee) => console.error("notes: a task not opened", Ee));
    }, He = async (De) => {
      let Ee = rt.get(De);
      if (!Ee)
        return;
      try {
        while (Ee.length && Oe) {
          let Xe = Ee[0];
          if (Xe.deleted) {
            if (Xe.hold.pending = !1, Ee.shift(), Xe.flat && Ce.get(Xe.holdKey) === Xe.hold)
              Ce.delete(Xe.holdKey);
            gt();
            continue;
          }
          if (Xe.desired === Xe.startDone) {
            if (Xe.hold.pending = !1, Xe.flat && !Xe.wasHeld && Ce.get(Xe.holdKey) === Xe.hold)
              Ce.delete(Xe.holdKey);
            Ee.shift();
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
                for (let jt = 1;jt < Ee.length; jt++) {
                  let Ht = Ee[jt];
                  if (!Ht.deleted)
                    Ht.preCarried = n.carryTask({ ...Ht.item, b: Ht.b });
                }
                for (let [jt, Ht] of Ce)
                  if (!Ht.pending && Ht.item?.id === bt.id)
                    Bt.push([jt, Ht, n.carryTask(Ht.item)]);
              }
              Xe.beforePending = !0;
              let Ct = await n.beforeTask({ ...bt, b: Xe.b });
              if (Xe.beforePending = !1, !Oe)
                return;
              if (Ct) {
                let jt = [], Ht = [], Qt = (Dt, Rt) => {
                  if (Rt === Dt.b)
                    return;
                  Dt.b = Rt, Dt.item = { ...Dt.item, b: Rt }, Dt.hold.item = Dt.item;
                  let Ut = mo({ id: Dt.item.id, b: Rt });
                  if (Dt.flat && Ce.get(Dt.holdKey) === Dt.hold && Ut !== Dt.holdKey)
                    Ce.delete(Dt.holdKey), jt.push({ e: Dt, nextKey: Ut });
                  else
                    Dt.holdKey = Ut;
                };
                if (Number.isInteger(Ct.b))
                  Qt(Xe, Ct.b);
                for (let Dt = 1;Dt < Ee.length; Dt++) {
                  let Rt = Ee[Dt];
                  if (Rt.preCarried !== void 0) {
                    if (Number.isInteger(Rt.preCarried))
                      Qt(Rt, Rt.preCarried);
                    else if (Rt.preCarried === null)
                      Rt.deleted = !0;
                    Rt.preCarried = void 0;
                  }
                }
                for (let [Dt, Rt, Ut] of Bt) {
                  if (Ce.get(Dt) !== Rt || Rt.pending)
                    continue;
                  if (Ut === null)
                    Ce.delete(Dt);
                  else if (Number.isInteger(Ut)) {
                    let pn = mo({ id: Rt.item.id, b: Ut });
                    if (pn !== Dt)
                      Ce.delete(Dt), Ht.push({ holdRef: Rt, nextB: Ut, nextKey: pn });
                  }
                }
                for (let { e: Dt, nextKey: Rt } of jt)
                  Dt.holdKey = Rt, Ce.set(Rt, Dt.hold);
                for (let { holdRef: Dt, nextB: Rt, nextKey: Ut } of Ht) {
                  if (Ce.has(Ut))
                    continue;
                  Dt.item = { ...Dt.item, b: Rt }, Ce.set(Ut, Dt);
                }
              } else
                for (let jt = 1;jt < Ee.length; jt++)
                  Ee[jt].preCarried = void 0;
              if (!(!!Ct && Number.isInteger(Ct.b) && !!await n.act("task", { id: bt.id, b: Ct.b, key: bt.key, done: kt, expectedDue: bt.due ?? null }))) {
                Nt = !1;
                break;
              }
            } while (Xe.pending && Xe.desired !== kt && Oe);
          } catch (kt) {
            Xe.beforePending = !1;
            for (let bt = 1;bt < Ee.length; bt++)
              Ee[bt].preCarried = void 0;
            console.error("notes: a task not ticked", kt), Nt = !1;
          } finally {
            Xe.hold.pending = !1, Ee.shift();
          }
          if (!Oe)
            return;
          if (!Nt) {
            if (Xe.flat && Ce.get(Xe.holdKey) === Xe.hold)
              Ce.delete(Xe.holdKey);
            gt();
          }
        }
      } finally {
        for (let Xe of Ee)
          Xe.hold.pending = !1;
        rt.delete(De);
      }
    }, Ke = (De) => {
      let Ee = De.item;
      if (!Oe || pe || !Ee)
        return;
      let Xe = !Ee.done, Nt = { ...Ee, done: Xe }, kt = F !== null, bt = rt.get(Ee.id), Bt = Ee.due ?? null, Ct = bt && bt.find((Rt) => Rt.item.key === Ee.key && (Rt.item.due ?? null) === Bt && (Rt.renderSeq === Ue ? Rt.rowKey === De.key : Rt.b === Ee.b));
      if (Ct) {
        let Rt = { ...Ee, b: Ct.b, done: Xe };
        if (Ct.item = Rt, Ct.desired = Xe, Ct.pending = !0, Ct.rowKey = De.key, Ct.renderSeq = Ue, kt) {
          let Ut = Ct.holdKey;
          if (Ct.flat = !0, Ce.get(Ut) === Ct.hold)
            Ct.hold.sec = De.sec, Ct.hold.at = De.at, Ct.hold.item = Rt, Ct.hold.pending = !0;
          else
            Ct.wasHeld = Ce.has(Ut), Ct.hold = { sec: De.sec, at: De.at, item: Rt, pending: !0 }, Ce.set(Ut, Ct.hold);
        } else
          Ct.flat = !1, Ct.wasHeld = !1, Ct.hold.item = Rt;
        ye(De, Rt, De.opts);
        return;
      }
      let Jt = mo(Ee), jt = kt && Ce.has(Jt), Ht = { sec: De.sec, at: De.at, item: Nt, pending: !0 };
      if (kt)
        Ce.set(Jt, Ht);
      ye(De, Nt, De.opts);
      let Qt = bt && bt.length && bt[0].beforePending && typeof n.carryTask === "function" ? n.carryTask(Ee) : void 0, Dt = {
        rowKey: De.key,
        holdKey: Jt,
        renderSeq: Ue,
        item: Nt,
        b: Ee.b,
        preCarried: Qt,
        startDone: !!Ee.done,
        desired: Xe,
        pending: !1,
        beforePending: !1,
        deleted: !1,
        hold: Ht,
        flat: kt,
        wasHeld: jt
      };
      if (!bt)
        bt = [], rt.set(Ee.id, bt);
      if (bt.push(Dt), bt.length === 1)
        He(Ee.id);
    }, ot = (De) => {
      let Ee = {
        key: De,
        node: Qe("div", "notes-task"),
        box: Qe("button", "notes-task-box"),
        body: Qe("span", "notes-task-body"),
        text: Qe("span", "notes-task-text"),
        note: null,
        chip: null,
        item: null,
        opts: null,
        sec: null,
        at: 0
      };
      return Ee.node.tabIndex = 0, Ee.node.setAttribute("role", "button"), Ee.node.dataset.key = De, Ee.box.type = "button", Ee.box.tabIndex = -1, Ee.box.setAttribute("role", "checkbox"), Ee.box.appendChild(Tt("notes-check")), Ee.body.appendChild(Ee.text), Ee.node.append(Ee.box, Ee.body), Ee.node.addEventListener("mousedown", (Xe) => Xe.preventDefault()), Ee.node.addEventListener("click", (Xe) => {
        if (!Ee.box.contains(Xe.target))
          Re(Ee);
      }), Ee.box.addEventListener("click", () => Ke(Ee)), Qs(Ee.node, (Xe) => {
        if (!Oe || pe || !Ee.item)
          return;
        n.ahead(Ee.item, Xe);
      }), Ee.node.addEventListener("keydown", (Xe) => {
        if (Xe.target !== Ee.node || Xe.key !== "Enter" && Xe.key !== " ")
          return;
        if (Xe.preventDefault(), Xe.repeat)
          return;
        if (Xe.key === "Enter")
          Re(Ee);
        else
          Ke(Ee);
      }), Ee;
    }, ye = (De, Ee, Xe) => {
      De.item = Ee, De.opts = Xe;
      let Nt = !!Ee.done;
      if (De.node.classList.toggle("done", Nt), De.node.classList.toggle("active", Se(Ee)), De.box.setAttribute("aria-checked", String(Nt)), dr(De.text, Ee.text || ""), Xe.note) {
        if (!De.note)
          De.body.appendChild(De.note = Qe("span", "notes-task-note"));
        dr(De.note, Ee.title || r("notes_untitled"));
      } else if (De.note)
        De.note.remove(), De.note = null;
      if (Xe.chip && Ee.due) {
        if (!De.chip)
          De.node.appendChild(De.chip = Qe("span", "pm-due"));
        ll(De.chip, Ee.due, Nt, Q.today, r);
      } else if (De.chip)
        De.chip.remove(), De.chip = null;
    }, Fe = (De, Ee, Xe, Nt, kt) => {
      Ys(De, Ee, Xe, mo, ot, (bt, Bt) => {
        ye(bt, Bt, kt), bt.sec = Nt;
      }), Xe.forEach((bt, Bt) => {
        Ee.get(mo(bt)).at = Bt;
      });
    }, ge = (De) => {
      let Ee = Qe("button", "notes-task-more");
      Ee.type = "button", Ee.appendChild(Tt("next"));
      let Xe = Qe("span");
      return Ee.appendChild(Xe), Ee.addEventListener("click", () => {
        if (be.has(De))
          be.delete(De);
        else
          be.add(De);
        st();
      }), { btn: Ee, label: Xe };
    }, X = (De, Ee, Xe, Nt) => {
      De.btn.hidden = Ee === 0, De.btn.setAttribute("aria-expanded", String(Nt)), dr(De.label, qn(r(Xe), { n: Ee }));
    }, re = (De) => {
      let Ee = {
        node: Qe("div", "notes-task-group"),
        kind: "group",
        title: Qe("span", "notes-task-group-title"),
        count: Qe("span", "notes-task-group-count"),
        open: Qe("div", "notes-task-rows"),
        done: Qe("div", "notes-task-rows"),
        openRows: /* @__PURE__ */ new Map,
        doneRows: /* @__PURE__ */ new Map,
        more: ge(De)
      };
      Ee.rowMaps = [Ee.openRows, Ee.doneRows];
      let Xe = Qe("div", "notes-task-group-head");
      return Xe.append(Ee.title, Ee.count), Ee.node.append(Xe, Ee.open, Ee.more.btn, Ee.done), Ee;
    }, se = (De, Ee) => {
      dr(De.title, Ee.title || r("notes_untitled")), dr(De.count, `${Ee.done}/${Ee.todo + Ee.done}`);
      let Xe = Ee.tasks.map((bt) => ({ ...bt, id: Ee.id, title: Ee.title })), Nt = be.has(`note:${Ee.id}`), kt = Xe.filter((bt) => bt.done);
      Fe(De.open, De.openRows, Xe.filter((bt) => !bt.done), null, { chip: !0, note: !1 }), X(De.more, kt.length, "notes_tasks_done", Nt), De.done.hidden = !Nt || kt.length === 0, Fe(De.done, De.doneRows, Nt ? kt : [], null, { chip: !0, note: !1 });
    }, j = { group: re, sec: (De) => {
      let Ee = { node: Qe("div", "notes-task-sec-block"), kind: "sec", head: Qe("div", "notes-task-sec"), label: Qe("span"), box: Qe("div", "notes-task-rows"), rows: /* @__PURE__ */ new Map };
      return Ee.rowMaps = [Ee.rows], Ee.head.appendChild(Tt(De === "sec:overdue" ? "notes-due-overdue" : "notes-due-today")), Ee.head.appendChild(Ee.label), Ee.head.classList.toggle("overdue", De === "sec:overdue"), Ee.node.append(Ee.head, Ee.box), Ee;
    }, more: () => {
      let De = { node: Qe("div", "notes-task-done-block"), kind: "more", more: ge("today"), box: Qe("div", "notes-task-rows"), rows: /* @__PURE__ */ new Map };
      return De.rowMaps = [De.rows], De.node.append(De.more.btn, De.box), De;
    } }, oe = () => {
      let De = Q.items.filter((Xe) => Xe.todo > 0 || Be.has(Xe.id)), Ee = De.filter((Xe) => Be.has(Xe.id)).sort((Xe, Nt) => Be.get(Xe.id) - Be.get(Nt.id));
      return De.forEach((Xe, Nt) => {
        if (!Be.has(Xe.id))
          Ee.splice(Math.min(Nt, Ee.length), 0, Xe);
      }), Be = new Map(Ee.map((Xe, Nt) => [Xe.id, Nt])), Ee.map((Xe) => ({ key: `note:${Xe.id}`, kind: "group", n: Xe }));
    }, Pe = () => {
      let De = Q.today, Ee = { overdue: [], today: [], done: [] }, Xe = /* @__PURE__ */ new Map;
      for (let kt of Q.items) {
        let bt = mo(kt);
        if (Xe.set(bt, kt), !Ce.has(bt))
          Ee[kt.done ? "done" : kt.due < De ? "overdue" : "today"].push(kt);
      }
      for (let [kt, bt] of [...Ce].sort((Bt, Ct) => Bt[1].at - Ct[1].at)) {
        let Bt = Xe.get(kt), Ct = Ee[bt.sec];
        if (Ct)
          Ct.splice(Math.min(bt.at, Ct.length), 0, bt.pending || !Bt ? bt.item : Bt);
      }
      let Nt = [];
      if (Ee.overdue.length)
        Nt.push({ key: "sec:overdue", kind: "sec", sec: "overdue", list: Ee.overdue });
      if (F === "today") {
        if (Ee.today.length || Ee.done.length)
          Nt.push({ key: "sec:today", kind: "sec", sec: "today", list: Ee.today });
        if (Ee.done.length)
          Nt.push({ key: "more:today", kind: "more", sec: "done", list: Ee.done });
      }
      return Nt;
    }, Le = (De, Ee) => {
      if (Ee.kind === "group")
        return se(De, Ee.n);
      if (Ee.kind === "more") {
        let Xe = be.has("today");
        return X(De.more, Ee.list.length, "notes_tasks_done_today", Xe), De.box.hidden = !Xe, Fe(De.box, De.rows, Xe ? Ee.list : [], Ee.sec, { chip: !1, note: !0 });
      }
      De.head.hidden = F === "overdue", dr(De.label, Ee.sec === "overdue" ? r("notes_overdue") : `${r("notes_due_today")}, ${yu(Q.today, r)}`), Fe(De.box, De.rows, Ee.list, Ee.sec, { chip: Ee.sec === "overdue", note: !0 });
    }, Te = () => {
      let De = document.activeElement, Ee = De && R.contains(De) ? De.closest(".notes-task") : null;
      return Ee ? { box: Ee.parentElement, index: Array.prototype.indexOf.call(Ee.parentElement.children, Ee) } : null;
    }, Ge = () => dr(d, Number.isInteger(ke) ? String(ke) : ""), st = () => {
      let De = Te(), Ee = !ce ? [] : F === null ? oe() : Pe();
      Ys(R, G, Ee, (kt) => kt.key, (kt, bt) => j[bt.kind](kt), Le), ue.show(Ne, Ee.length > 0), L.hidden = !ce || Ee.length > 0 || !!Ne;
      let [Xe, Nt] = Bg[F || "all"];
      if (de !== Xe)
        de = Xe, B.replaceChildren(Tt(Xe));
      if (dr(Y, r(Nt)), De && !R.contains(document.activeElement) && De.box.isConnected) {
        let kt = De.box.children[De.index] || De.box.lastElementChild;
        if (kt)
          kt.focus();
      }
    }, it = () => {
      if (Oe && (ze || pe))
        return;
      for (let De of K.splice(0))
        De();
    }, Mt = () => new Promise((De) => {
      K.push(De), it();
    }), gt = async () => {
      if (!Oe)
        return;
      if (ze) {
        Ve = !0;
        return;
      }
      ze = !0;
      try {
        do {
          if (Ve = !1, !Oe)
            break;
          let De = et, Ee = q, Xe = await n.read("tasks", () => Cu(Ee || "all"));
          if (!Oe)
            return;
          if (De !== et) {
            Ve = !0;
            continue;
          }
          if (Xe.error) {
            if (pe)
              Q = { items: [], today: null }, ce = !1, F = Ee, pe = !1;
            Ne = Xe.error, st();
            continue;
          }
          if (Xe.rev < $e)
            continue;
          $e = Xe.rev, Q = { items: Array.isArray(Xe.items) ? Xe.items : [], today: Xe.today || _n() }, F = Ee, ce = !0, pe = !1, Ne = null, Ue++, st();
        } while (Ve && Oe);
      } finally {
        ze = !1, it();
      }
    }, Et = (De) => {
      q = De, dr(h, r(zg[De || "all"])), ke = null, Ge(), Be = /* @__PURE__ */ new Map, Ce.clear(), Ue++, et++, $e = -1, pe = !0, gt();
    };
    return {
      show(De) {
        return Et(De), C.scrollTop = 0, Mt();
      },
      async restore(De, Ee) {
        if (Et(De), await Mt(), !Oe)
          return;
        C.scrollTop = Ee.scroll;
      },
      snapshot: () => ({ due: q, expanded: [...be], scroll: C.scrollTop }),
      expand(De) {
        be = new Set(Array.isArray(De) ? De : []);
      },
      refresh: () => gt(),
      setCount(De) {
        ke = Number.isInteger(De) ? De : null, Ge();
      },
      setNote(De) {
        if (!me || me.id === De)
          return;
        me = null, Me();
      },
      dispose() {
        Oe = !1, et++, it(), V();
      }
    };
  };

  dn();

  nn();
  nn();
  dn();
  var $g = 250, Vg = 20, go = null, gf = (e, t) => {
    if (e.textContent !== t)
      e.textContent = t;
  }, ii = () => {
    if (go)
      go.close();
  };
  var dl = (e, t, n) => {
    ii();
    let { lang: r } = t, i = Qe("div", "notes-picker"), f = Qe("div", "notes-picker-top"), h = Qe("input", "notes-search-input");
    h.type = "text", h.placeholder = r("notes_pick_search");
    let d = Qe("button", "notes-btn", r("common:cancel"));
    d.type = "button", f.append(h, d);
    let p = Qe("div", "notes-picker-list"), v = Qe("p", "notes-note");
    v.hidden = !0;
    let y = Er(r, () => F());
    if (i.append(f, y.node, p, v), n.task) {
      i.classList.add("task");
      let Q = Qe("div", "notes-picker-title");
      Q.appendChild(Tt("notes-square-check")), Q.appendChild(Qe("span", null, r("notes_task_pick")));
      let ce = Qe("button", "notes-pick notes-pick-new");
      ce.type = "button", ce.appendChild(Tt("notes-square-check")), ce.appendChild(Qe("span", "notes-pick-title", qn(r("notes_task_new"), { title: r("common:notes_tasks_from_chat") }))), ce.addEventListener("click", () => Y(null));
      let pe = Qe("div", "notes-picker-preview");
      if (pe.append(Qe("span", "notes-task-box"), Qe("span", null, n.task.text)), n.task.sign)
        pe.appendChild(Qe("span", "notes-picker-sign", ` — ${n.task.sign}`));
      i.prepend(Q), f.after(ce), i.appendChild(pe);
    }
    let C = 0, R = 0, L = !1, B = {
      load: () => F(),
      close() {
        if (go !== B)
          return;
        if (go = null, clearTimeout(C), i.remove(), n.closed)
          n.closed();
      }
    }, Y = async (Q) => {
      if (L)
        return;
      L = !0, i.classList.add("busy");
      let ce = await n.choose(Q);
      if (L = !1, i.classList.remove("busy"), ce)
        B.close();
    }, ue = /* @__PURE__ */ new Map, V = () => {
      let Q = { node: Qe("button", "notes-pick"), title: Qe("span", "notes-pick-title"), excerpt: Qe("span", "notes-pick-excerpt"), item: null };
      return Q.node.type = "button", Q.node.append(Q.title, Q.excerpt), Q.node.addEventListener("click", () => Y(Q.item.id)), Q;
    }, q = (Q, ce) => {
      Q.item = ce, gf(Q.title, ce.title || r("notes_untitled")), gf(Q.excerpt, ce.excerpt || "");
    }, F = async () => {
      let Q = ++R, ce = h.value.trim(), pe = await n.read("list", () => $s(ce ? { view: "all", q: ce } : { view: "all", limit: Vg }));
      if (Q !== R || go !== B)
        return;
      if (y.show(pe.error || null, !1), ho(p, ue, pe.error ? [] : pe.items, V, q), pe.error) {
        v.hidden = !0;
        return;
      }
      v.hidden = pe.items.length > 0, v.textContent = ce ? r("common:no_results_found") : r("notes_pick_none");
    };
    h.addEventListener("input", () => {
      clearTimeout(C), C = setTimeout(F, $g);
    }), d.addEventListener("click", () => B.close()), i.addEventListener("keydown", (Q) => {
      if (Q.key !== "Escape")
        return;
      Q.stopPropagation(), B.close();
    }), e.after(i), go = B, h.focus(), F();
  };

  var hl = { view: "chaos" }, Hg = 8640000000000000, vo = (e, t) => {
    if (e.textContent !== t)
      lr(e, t);
  }, pl = { locale: null, fmt: null }, Wg = (e, t) => {
    if (!Number.isFinite(e) || Math.abs(e) > Hg)
      return "";
    let n = t || "ru-RU";
    if (pl.locale !== n)
      pl = { locale: n, fmt: new Intl.DateTimeFormat(n, { dateStyle: "short", timeStyle: "short" }) };
    return pl.fmt.format(e);
  }, jg = (e) => {
    if (e === "vk")
      return Tt("dm");
    if (e === "transcripts")
      return Tt("transcripts");
    return null;
  }, yf = (e, t, n) => {
    let { lang: r } = t, i = Qe("div", "notes-head"), f = Qe("div", "notes-heading"), h = Qe("span", "notes-count");
    f.append(Qe("h2", "notes-title", r("notes_chaos")), h);
    let d = oi(r, (K) => {
      Oe.set(hl, K), y.scrollTop = 0;
    });
    i.append(f, d.button);
    let p = Qe("p", "notes-hint", r("notes_chaos_hint")), v = Qe("div", "notes-items-wrap"), y = Qe("div", "notes-feed"), C = Qe("div", "notes-cards"), R = Qe("p", "notes-note", r("notes_truncated")), L = Qe("button", "notes-btn ghost notes-more", r("show_more"));
    L.type = "button";
    let B = Qe("div", "notes-blank"), Y = Qe("span", "notes-blank-icon");
    Y.appendChild(Tt("notes-chaos"));
    let ue = Qe("p", "notes-blank-text");
    B.append(Y, ue);
    let V = Er(r, () => Oe.reload());
    y.append(V.node, C, R, L, B), v.appendChild(y), e.append(i, d.bar, p, v);
    let q = typeof t.attachScrollbar === "function" ? t.attachScrollbar(y) : () => {}, F = (K, ke) => {
      let de = Qe("button", "notes-btn ghost");
      return de.type = "button", de.appendChild(Tt(K)), de.appendChild(Qe("span", null, ke)), de;
    }, Q = /* @__PURE__ */ new Map, ce = !0, pe = async (K, ke, de) => {
      if (!ce || !K.item || Oe.state.stale)
        return null;
      for (let me of K.buttons)
        me.disabled = !0;
      try {
        return await n.act(ke, de);
      } finally {
        if (ce)
          for (let me of K.buttons)
            me.disabled = !1;
      }
    }, Ne = (K) => {
      let ke = {
        node: Qe("article", "notes-card"),
        icon: Qe("span", "notes-card-icon"),
        platform: void 0,
        nick: Qe("span", "notes-card-nick"),
        channel: Qe("span", "notes-card-channel"),
        time: Qe("span", "notes-card-time"),
        text: Qe("div", "notes-card-text"),
        sources: Qe("div", "notes-sources"),
        item: null
      };
      ke.node.dataset.key = K, ke.sources.hidden = !0;
      let de = Qe("div", "notes-card-meta");
      de.append(ke.icon, ke.nick, ke.channel, ke.time);
      let me = F("compose", r("notes_to_note")), be = F("docs", r("notes_append")), Be = F("notes-square-check", r("notes_to_task")), Ce = F("delete", r("common:delete"));
      Ce.classList.add("danger"), ke.buttons = [me, be, Be, Ce];
      let rt = Qe("div", "notes-card-actions");
      rt.append(...ke.buttons), ke.node.append(de, ke.text, ke.sources, rt), me.addEventListener("click", () => {
        if (!ce || !ke.item || Oe.state.stale)
          return;
        pe(ke, "to-note", { id: ke.item.id });
      }), Ce.addEventListener("click", () => {
        if (!ce || !ke.item || Oe.state.stale)
          return;
        pe(ke, "trash", { kind: "chaos", id: ke.item.id });
      });
      let Ue = (G) => (G.classList.add("pressed"), () => G.classList.remove("pressed"));
      return be.addEventListener("click", () => {
        if (!ce || !ke.item || Oe.state.stale)
          return;
        dl(rt, t, {
          read: n.read,
          closed: Ue(be),
          choose: async (G) => {
            if (!ce || !ke.item || Oe.state.stale)
              return !1;
            if (!await n.beforeAppend(G))
              return !1;
            if (!ce || !ke.item || Oe.state.stale)
              return !1;
            return !!await pe(ke, "append", { id: ke.item.id, target: G });
          }
        });
      }), Be.addEventListener("click", () => {
        if (!ce || !ke.item || Oe.state.stale)
          return;
        dl(rt, t, {
          read: n.read,
          closed: Ue(Be),
          task: ke.item.task,
          choose: async (G) => {
            if (!ce || !ke.item || Oe.state.stale)
              return !1;
            if (G !== null && !await n.beforeAppend(G))
              return !1;
            if (!ce || !ke.item || Oe.state.stale)
              return !1;
            return !!await pe(ke, "to-task", { id: ke.item.id, target: G });
          }
        });
      }), ke;
    }, et = (K, ke) => {
      if (K.item = ke, K.platform !== ke.platform) {
        K.platform = ke.platform;
        let de = jg(ke.platform);
        K.icon.replaceChildren(...de ? [de] : []);
      }
      vo(K.nick, ke.nick || ""), vo(K.channel, ke.channel || ""), vo(K.time, Wg(ke.time ?? ke.addedAt, r.locale)), vo(K.text, ke.text || ""), Zs(K.sources, ke.sources, r);
    }, $e = null, ze = () => {
      let K = Oe.state, ke = K.q ? K.loaded && !K.stale ? K.items.length : null : $e;
      vo(h, Number.isInteger(ke) ? `${ke}${K.q && K.truncated ? "+" : ""}` : "");
    }, Ve = () => {
      let K = Oe.state;
      ze(), ho(C, Q, K.items, Ne, et, "chaos"), R.hidden = !K.truncated, L.hidden = K.next === null, L.disabled = K.loading, V.show(K.failed, K.items.length > 0), B.hidden = !K.loaded || K.items.length > 0 || !!K.failed, vo(ue, K.q ? r("common:no_results_found") : r("notes_empty_chaos"));
    }, Oe = ti(n.read, Ve);
    return Ve(), L.addEventListener("click", () => Oe.more()), {
      show() {
        if (Oe.state.view)
          Oe.reload();
        else
          Oe.set(hl, "");
        return Oe.idle();
      },
      async restore(K) {
        if (d.set(K.q), Oe.set(hl, K.q, K.count), await Oe.idle(), !ce)
          return;
        y.scrollTop = K.scroll;
      },
      snapshot: () => ({ q: Oe.state.q, count: Oe.state.items.length, scroll: y.scrollTop }),
      refresh: () => Oe.reload(),
      setCount: (K) => {
        $e = Number.isInteger(K) ? K : null, ze();
      },
      focusSearch: () => d.open(),
      dispose() {
        ce = !1, Oe.dispose(), d.dispose(), q();
      }
    };
  };

  nn();
  nn();
  nn();
  dn();

  var Sn = Object.create(null);
  Sn.orderedmap = function(e, t, n) {
    function r(i) {
      this.content = i;
    }
    r.prototype = {
      constructor: r,
      find: function(i) {
        for (var f = 0;f < this.content.length; f += 2)
          if (this.content[f] === i)
            return f;
        return -1;
      },
      get: function(i) {
        var f = this.find(i);
        return f == -1 ? void 0 : this.content[f + 1];
      },
      update: function(i, f, h) {
        var d = h && h != i ? this.remove(h) : this, p = d.find(i), v = d.content.slice();
        if (p == -1)
          v.push(h || i, f);
        else if (v[p + 1] = f, h)
          v[p] = h;
        return new r(v);
      },
      remove: function(i) {
        var f = this.find(i);
        if (f == -1)
          return this;
        var h = this.content.slice();
        return h.splice(f, 2), new r(h);
      },
      addToStart: function(i, f) {
        return new r([i, f].concat(this.remove(i).content));
      },
      addToEnd: function(i, f) {
        var h = this.remove(i).content.slice();
        return h.push(i, f), new r(h);
      },
      addBefore: function(i, f, h) {
        var d = this.remove(f), p = d.content.slice(), v = d.find(i);
        return p.splice(v == -1 ? p.length : v, 0, f, h), new r(p);
      },
      forEach: function(i) {
        for (var f = 0;f < this.content.length; f += 2)
          i(this.content[f], this.content[f + 1]);
      },
      prepend: function(i) {
        if (i = r.from(i), !i.size)
          return this;
        return new r(i.content.concat(this.subtract(i).content));
      },
      append: function(i) {
        if (i = r.from(i), !i.size)
          return this;
        return new r(this.subtract(i).content.concat(i.content));
      },
      subtract: function(i) {
        var f = this;
        i = r.from(i);
        for (var h = 0;h < i.content.length; h += 2)
          f = f.remove(i.content[h]);
        return f;
      },
      toObject: function() {
        var i = {};
        return this.forEach(function(f, h) {
          i[f] = h;
        }), i;
      },
      get size() {
        return this.content.length >> 1;
      }
    }, r.from = function(i) {
      if (i instanceof r)
        return i;
      var f = [];
      if (i)
        for (var h in i)
          f.push(h, i[h]);
      return new r(f);
    }, e.exports = r;
  };
  Sn["prosemirror-model"] = function(e, t, n) {
    function r(_, x) {
      var u = typeof Symbol < "u" && _[Symbol.iterator] || _["@@iterator"];
      if (!u) {
        if (Array.isArray(_) || (u = i(_)) || x && _ && typeof _.length === "number") {
          if (u)
            _ = u;
          var g = 0, E = function() {};
          return { s: E, n: function() {
            if (g >= _.length)
              return { done: !0 };
            return { done: !1, value: _[g++] };
          }, e: function(je) {
            throw je;
          }, f: E };
        }
        throw TypeError(`Invalid attempt to iterate non-iterable instance.
In order to be iterable, non-array objects must have a [Symbol.iterator]() method.`);
      }
      var z = !0, ee = !1, ae;
      return { s: function() {
        u = u.call(_);
      }, n: function() {
        var je = u.next();
        return z = je.done, je;
      }, e: function(je) {
        ee = !0, ae = je;
      }, f: function() {
        try {
          if (!z && u.return != null)
            u.return();
        } finally {
          if (ee)
            throw ae;
        }
      } };
    }
    function i(_, x) {
      if (!_)
        return;
      if (typeof _ === "string")
        return f(_, x);
      var u = Object.prototype.toString.call(_).slice(8, -1);
      if (u === "Object" && _.constructor)
        u = _.constructor.name;
      if (u === "Map" || u === "Set")
        return Array.from(_);
      if (u === "Arguments" || /^(?:Ui|I)nt(?:8|16|32)(?:Clamped)?Array$/.test(u))
        return f(_, x);
    }
    function f(_, x) {
      if (x == null || x > _.length)
        x = _.length;
      for (var u = 0, g = Array(x);u < x; u++)
        g[u] = _[u];
      return g;
    }
    function h() {
      if (typeof Reflect < "u" && Reflect.get)
        h = Reflect.get.bind();
      else
        h = function(x, u, g) {
          var E = d(x, u);
          if (!E)
            return;
          var z = Object.getOwnPropertyDescriptor(E, u);
          if (z.get)
            return z.get.call(arguments.length < 3 ? x : g);
          return z.value;
        };
      return h.apply(this, arguments);
    }
    function d(_, x) {
      while (!Object.prototype.hasOwnProperty.call(_, x))
        if (_ = V(_), _ === null)
          break;
      return _;
    }
    function p(_, x) {
      if (typeof x !== "function" && x !== null)
        throw TypeError("Super expression must either be null or a function");
      if (_.prototype = Object.create(x && x.prototype, { constructor: { value: _, writable: !0, configurable: !0 } }), Object.defineProperty(_, "prototype", { writable: !1 }), x)
        ue(_, x);
    }
    function v(_) {
      var x = B();
      return function() {
        var g = V(_), E;
        if (x) {
          var z = V(this).constructor;
          E = Reflect.construct(g, arguments, z);
        } else
          E = g.apply(this, arguments);
        return y(this, E);
      };
    }
    function y(_, x) {
      if (x && (q(x) === "object" || typeof x === "function"))
        return x;
      else if (x !== void 0)
        throw TypeError("Derived constructors may only return object or undefined");
      return C(_);
    }
    function C(_) {
      if (_ === void 0)
        throw ReferenceError("this hasn't been initialised - super() hasn't been called");
      return _;
    }
    function R(_) {
      var x = typeof Map === "function" ? /* @__PURE__ */ new Map : void 0;
      return R = function(g) {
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
          return L(g, arguments, V(this).constructor);
        }
        return E.prototype = Object.create(g.prototype, { constructor: { value: E, enumerable: !1, writable: !0, configurable: !0 } }), ue(E, g);
      }, R(_);
    }
    function L(_, x, u) {
      if (B())
        L = Reflect.construct.bind();
      else
        L = function(E, z, ee) {
          var ae = [null];
          ae.push.apply(ae, z);
          var Ae = Function.bind.apply(E, ae), je = new Ae;
          if (ee)
            ue(je, ee.prototype);
          return je;
        };
      return L.apply(null, arguments);
    }
    function B() {
      if (typeof Reflect > "u" || !Reflect.construct)
        return !1;
      if (Reflect.construct.sham)
        return !1;
      if (typeof Proxy === "function")
        return !0;
      try {
        return Boolean.prototype.valueOf.call(Reflect.construct(Boolean, [], function() {})), !0;
      } catch (_) {
        return !1;
      }
    }
    function Y(_) {
      try {
        return Function.toString.call(_).indexOf("[native code]") !== -1;
      } catch (x) {
        return typeof _ === "function";
      }
    }
    function ue(_, x) {
      return ue = Object.setPrototypeOf ? Object.setPrototypeOf.bind() : function(g, E) {
        return g.__proto__ = E, g;
      }, ue(_, x);
    }
    function V(_) {
      return V = Object.setPrototypeOf ? Object.getPrototypeOf.bind() : function(u) {
        return u.__proto__ || Object.getPrototypeOf(u);
      }, V(_);
    }
    function q(_) {
      return q = typeof Symbol == "function" && typeof Symbol.iterator == "symbol" ? function(x) {
        return typeof x;
      } : function(x) {
        return x && typeof Symbol == "function" && x.constructor === Symbol && x !== Symbol.prototype ? "symbol" : typeof x;
      }, q(_);
    }
    function F(_, x) {
      if (!(_ instanceof x))
        throw TypeError("Cannot call a class as a function");
    }
    function Q(_, x) {
      for (var u = 0;u < x.length; u++) {
        var g = x[u];
        if (g.enumerable = g.enumerable || !1, g.configurable = !0, "value" in g)
          g.writable = !0;
        Object.defineProperty(_, pe(g.key), g);
      }
    }
    function ce(_, x, u) {
      if (x)
        Q(_.prototype, x);
      if (u)
        Q(_, u);
      return Object.defineProperty(_, "prototype", { writable: !1 }), _;
    }
    function pe(_) {
      var x = Ne(_, "string");
      return q(x) === "symbol" ? x : String(x);
    }
    function Ne(_, x) {
      if (q(_) !== "object" || _ === null)
        return _;
      var u = _[Symbol.toPrimitive];
      if (u !== void 0) {
        var g = u.call(_, x || "default");
        if (q(g) !== "object")
          return g;
        throw TypeError("@@toPrimitive must return a primitive value.");
      }
      return (x === "string" ? String : Number)(_);
    }
    var et = n("orderedmap");
    function $e(_, x, u) {
      for (var g = 0;; g++) {
        if (g == _.childCount || g == x.childCount)
          return _.childCount == x.childCount ? null : u;
        var E = _.child(g), z = x.child(g);
        if (E == z) {
          u += E.nodeSize;
          continue;
        }
        if (!E.sameMarkup(z))
          return u;
        if (E.isText && E.text != z.text) {
          var ee = E.text, ae = z.text, Ae = 0;
          for (;ee[Ae] == ae[Ae]; Ae++)
            u++;
          if (Ae && Ae < ee.length && Ae < ae.length && Oe(ee.charCodeAt(Ae - 1)) && Ve(ee.charCodeAt(Ae)))
            u--;
          return u;
        }
        if (E.content.size || z.content.size) {
          var je = $e(E.content, z.content, u + 1);
          if (je != null)
            return je;
        }
        u += E.nodeSize;
      }
    }
    function ze(_, x, u, g) {
      for (var E = _.childCount, z = x.childCount;; ) {
        if (E == 0 || z == 0)
          return E == z ? null : {
            a: u,
            b: g
          };
        var ee = _.child(--E), ae = x.child(--z), Ae = ee.nodeSize;
        if (ee == ae) {
          u -= Ae, g -= Ae;
          continue;
        }
        if (!ee.sameMarkup(ae))
          return {
            a: u,
            b: g
          };
        if (ee.isText && ee.text != ae.text) {
          var je = ee.text, tt = ae.text, nt = je.length, pt = tt.length;
          while (nt > 0 && pt > 0 && je[nt - 1] == tt[pt - 1])
            nt--, pt--, u--, g--;
          if (nt && pt && nt < je.length && Oe(je.charCodeAt(nt - 1)) && Ve(je.charCodeAt(nt)))
            u++, g++;
          return {
            a: u,
            b: g
          };
        }
        if (ee.content.size || ae.content.size) {
          var Ot = ze(ee.content, ae.content, u - 1, g - 1);
          if (Ot)
            return Ot;
        }
        u -= Ae, g -= Ae;
      }
    }
    function Ve(_) {
      return _ >= 56320 && _ < 57344;
    }
    function Oe(_) {
      return _ >= 55296 && _ < 56320;
    }
    var K = function() {
      function _(x, u) {
        if (F(this, _), this.content = x, this.size = u || 0, u == null)
          for (var g = 0;g < x.length; g++)
            this.size += x[g].nodeSize;
      }
      return ce(_, [{
        key: "nodesBetween",
        value: function(u, g, E) {
          var z = arguments.length > 3 && arguments[3] !== void 0 ? arguments[3] : 0, ee = arguments.length > 4 ? arguments[4] : void 0;
          for (var ae = 0, Ae = 0;Ae < g; ae++) {
            var je = this.content[ae], tt = Ae + je.nodeSize;
            if (tt > u && E(je, z + Ae, ee || null, ae) !== !1 && je.content.size) {
              var nt = Ae + 1;
              je.nodesBetween(Math.max(0, u - nt), Math.min(je.content.size, g - nt), E, z + nt);
            }
            Ae = tt;
          }
        }
      }, {
        key: "descendants",
        value: function(u) {
          this.nodesBetween(0, this.size, u);
        }
      }, {
        key: "textBetween",
        value: function(u, g, E, z) {
          var ee = "", ae = !0;
          return this.nodesBetween(u, g, function(Ae, je) {
            var tt = Ae.isText ? Ae.text.slice(Math.max(u, je) - je, g - je) : !Ae.isLeaf ? "" : z ? typeof z === "function" ? z(Ae) : z : Ae.type.spec.leafText ? Ae.type.spec.leafText(Ae) : "";
            if (Ae.isBlock && (Ae.isLeaf && tt || Ae.isTextblock) && E)
              if (ae)
                ae = !1;
              else
                ee += E;
            ee += tt;
          }, 0), ee;
        }
      }, {
        key: "append",
        value: function(u) {
          if (!u.size)
            return this;
          if (!this.size)
            return u;
          var g = this.lastChild, E = u.firstChild, z = this.content.slice(), ee = 0;
          if (g.isText && g.sameMarkup(E))
            z[z.length - 1] = g.withText(g.text + E.text), ee = 1;
          for (;ee < u.content.length; ee++)
            z.push(u.content[ee]);
          return new _(z, this.size + u.size);
        }
      }, {
        key: "cut",
        value: function(u) {
          var g = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : this.size;
          if (u == 0 && g == this.size)
            return this;
          var E = [], z = 0;
          if (g > u)
            for (var ee = 0, ae = 0;ae < g; ee++) {
              var Ae = this.content[ee], je = ae + Ae.nodeSize;
              if (je > u) {
                if (ae < u || je > g)
                  if (Ae.isText)
                    Ae = Ae.cut(Math.max(0, u - ae), Math.min(Ae.text.length, g - ae));
                  else
                    Ae = Ae.cut(Math.max(0, u - ae - 1), Math.min(Ae.content.size, g - ae - 1));
                E.push(Ae), z += Ae.nodeSize;
              }
              ae = je;
            }
          return new _(E, z);
        }
      }, {
        key: "cutByIndex",
        value: function(u, g) {
          if (u == g)
            return _.empty;
          if (u == 0 && g == this.content.length)
            return this;
          return new _(this.content.slice(u, g));
        }
      }, {
        key: "replaceChild",
        value: function(u, g) {
          var E = this.content[u];
          if (E == g)
            return this;
          var z = this.content.slice(), ee = this.size + g.nodeSize - E.nodeSize;
          return z[u] = g, new _(z, ee);
        }
      }, {
        key: "addToStart",
        value: function(u) {
          return new _([u].concat(this.content), this.size + u.nodeSize);
        }
      }, {
        key: "addToEnd",
        value: function(u) {
          return new _(this.content.concat(u), this.size + u.nodeSize);
        }
      }, {
        key: "eq",
        value: function(u) {
          if (this.content.length != u.content.length)
            return !1;
          for (var g = 0;g < this.content.length; g++)
            if (!this.content[g].eq(u.content[g]))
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
        value: function(u) {
          var g = this.content[u];
          if (!g)
            throw RangeError("Index " + u + " out of range for " + this);
          return g;
        }
      }, {
        key: "maybeChild",
        value: function(u) {
          return this.content[u] || null;
        }
      }, {
        key: "forEach",
        value: function(u) {
          for (var g = 0, E = 0;g < this.content.length; g++) {
            var z = this.content[g];
            u(z, E, g), E += z.nodeSize;
          }
        }
      }, {
        key: "findDiffStart",
        value: function(u) {
          var g = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : 0;
          return $e(this, u, g);
        }
      }, {
        key: "findDiffEnd",
        value: function(u) {
          var g = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : this.size, E = arguments.length > 2 && arguments[2] !== void 0 ? arguments[2] : u.size;
          return ze(this, u, g, E);
        }
      }, {
        key: "findIndex",
        value: function(u) {
          if (u == 0)
            return de(0, u);
          if (u == this.size)
            return de(this.content.length, u);
          if (u > this.size || u < 0)
            throw RangeError("Position ".concat(u, " outside of fragment (").concat(this, ")"));
          for (var g = 0, E = 0;; g++) {
            var z = this.child(g), ee = E + z.nodeSize;
            if (ee >= u) {
              if (ee == u)
                return de(g + 1, ee);
              return de(g, E);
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
          return this.content.length ? this.content.map(function(u) {
            return u.toJSON();
          }) : null;
        }
      }], [{
        key: "fromJSON",
        value: function(u, g) {
          if (!g)
            return _.empty;
          if (!Array.isArray(g))
            throw RangeError("Invalid input for Fragment.fromJSON");
          return _.fromArray(g.map(u.nodeFromJSON));
        }
      }, {
        key: "fromArray",
        value: function(u) {
          if (!u.length)
            return _.empty;
          var g, E = 0;
          for (var z = 0;z < u.length; z++) {
            var ee = u[z];
            if (E += ee.nodeSize, z && ee.isText && u[z - 1].sameMarkup(ee)) {
              if (!g)
                g = u.slice(0, z);
              g[g.length - 1] = ee.withText(g[g.length - 1].text + ee.text);
            } else if (g)
              g.push(ee);
          }
          return new _(g || u, E);
        }
      }, {
        key: "from",
        value: function(u) {
          if (!u)
            return _.empty;
          if (u instanceof _)
            return u;
          if (Array.isArray(u))
            return this.fromArray(u);
          if (u.attrs)
            return new _([u], u.nodeSize);
          throw RangeError("Can not convert " + u + " to a Fragment" + (u.nodesBetween ? " (looks like multiple versions of prosemirror-model were loaded)" : ""));
        }
      }]), _;
    }();
    K.empty = new K([], 0);
    var ke = {
      index: 0,
      offset: 0
    };
    function de(_, x) {
      return ke.index = _, ke.offset = x, ke;
    }
    function me(_, x) {
      if (_ === x)
        return !0;
      if (!(_ && q(_) == "object") || !(x && q(x) == "object"))
        return !1;
      var u = Array.isArray(_);
      if (Array.isArray(x) != u)
        return !1;
      if (u) {
        if (_.length != x.length)
          return !1;
        for (var g = 0;g < _.length; g++)
          if (!me(_[g], x[g]))
            return !1;
      } else {
        for (var E in _)
          if (!(E in x) || !me(_[E], x[E]))
            return !1;
        for (var z in x)
          if (!(z in _))
            return !1;
      }
      return !0;
    }
    var be = function() {
      function _(x, u) {
        F(this, _), this.type = x, this.attrs = u;
      }
      return ce(_, [{
        key: "addToSet",
        value: function(u) {
          var g, E = !1;
          for (var z = 0;z < u.length; z++) {
            var ee = u[z];
            if (this.eq(ee))
              return u;
            if (this.type.excludes(ee.type)) {
              if (!g)
                g = u.slice(0, z);
            } else if (ee.type.excludes(this.type))
              return u;
            else {
              if (!E && ee.type.rank > this.type.rank) {
                if (!g)
                  g = u.slice(0, z);
                g.push(this), E = !0;
              }
              if (g)
                g.push(ee);
            }
          }
          if (!g)
            g = u.slice();
          if (!E)
            g.push(this);
          return g;
        }
      }, {
        key: "removeFromSet",
        value: function(u) {
          for (var g = 0;g < u.length; g++)
            if (this.eq(u[g]))
              return u.slice(0, g).concat(u.slice(g + 1));
          return u;
        }
      }, {
        key: "isInSet",
        value: function(u) {
          for (var g = 0;g < u.length; g++)
            if (this.eq(u[g]))
              return !0;
          return !1;
        }
      }, {
        key: "eq",
        value: function(u) {
          return this == u || this.type == u.type && me(this.attrs, u.attrs);
        }
      }, {
        key: "toJSON",
        value: function() {
          var u = {
            type: this.type.name
          };
          for (var g in this.attrs) {
            u.attrs = this.attrs;
            break;
          }
          return u;
        }
      }], [{
        key: "fromJSON",
        value: function(u, g) {
          if (!g)
            throw RangeError("Invalid input for Mark.fromJSON");
          var E = u.marks[g.type];
          if (!E)
            throw RangeError("There is no mark type ".concat(g.type, " in this schema"));
          var z = E.create(g.attrs);
          return z;
        }
      }, {
        key: "sameSet",
        value: function(u, g) {
          if (u == g)
            return !0;
          if (u.length != g.length)
            return !1;
          for (var E = 0;E < u.length; E++)
            if (!u[E].eq(g[E]))
              return !1;
          return !0;
        }
      }, {
        key: "setFrom",
        value: function(u) {
          if (!u || Array.isArray(u) && u.length == 0)
            return _.none;
          if (u instanceof _)
            return [u];
          var g = u.slice();
          return g.sort(function(E, z) {
            return E.type.rank - z.type.rank;
          }), g;
        }
      }]), _;
    }();
    be.none = [];
    var Be = function(_) {
      p(u, _);
      var x = v(u);
      function u() {
        return F(this, u), x.apply(this, arguments);
      }
      return ce(u);
    }(R(Error)), Ce = function() {
      function _(x, u, g) {
        F(this, _), this.content = x, this.openStart = u, this.openEnd = g;
      }
      return ce(_, [{
        key: "size",
        get: function() {
          return this.content.size - this.openStart - this.openEnd;
        }
      }, {
        key: "insertAt",
        value: function(u, g) {
          var E = Ue(this.content, u + this.openStart, g, this.openStart + 1, this.openEnd + 1);
          return E && new _(E, this.openStart, this.openEnd);
        }
      }, {
        key: "removeBetween",
        value: function(u, g) {
          return new _(rt(this.content, u + this.openStart, g + this.openStart), this.openStart, this.openEnd);
        }
      }, {
        key: "eq",
        value: function(u) {
          return this.content.eq(u.content) && this.openStart == u.openStart && this.openEnd == u.openEnd;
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
          var u = {
            content: this.content.toJSON()
          };
          if (this.openStart > 0)
            u.openStart = this.openStart;
          if (this.openEnd > 0)
            u.openEnd = this.openEnd;
          return u;
        }
      }], [{
        key: "fromJSON",
        value: function(u, g) {
          if (!g)
            return _.empty;
          var E = g.openStart || 0, z = g.openEnd || 0;
          if (typeof E != "number" || typeof z != "number")
            throw RangeError("Invalid input for Slice.fromJSON");
          return new _(K.fromJSON(u, g.content), E, z);
        }
      }, {
        key: "maxOpen",
        value: function(u) {
          var g = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : !0, E = 0, z = 0;
          for (var ee = u.firstChild;ee && !ee.isLeaf && (g || !ee.type.spec.isolating); ee = ee.firstChild)
            E++;
          for (var ae = u.lastChild;ae && !ae.isLeaf && (g || !ae.type.spec.isolating); ae = ae.lastChild)
            z++;
          return new _(u, E, z);
        }
      }]), _;
    }();
    Ce.empty = new Ce(K.empty, 0, 0);
    function rt(_, x, u) {
      var g = _.findIndex(x), { index: E, offset: z } = g, ee = _.maybeChild(E), ae = _.findIndex(u), { index: Ae, offset: je } = ae;
      if (z == x || ee.isText) {
        if (je != u && !_.child(Ae).isText)
          throw RangeError("Removing non-flat range");
        return _.cut(0, x).append(_.cut(u));
      }
      if (E != Ae)
        throw RangeError("Removing non-flat range");
      return _.replaceChild(E, ee.copy(rt(ee.content, x - z - 1, u - z - 1)));
    }
    function Ue(_, x, u, g, E, z) {
      var ee = _.findIndex(x), { index: ae, offset: Ae } = ee, je = _.maybeChild(ae);
      if (Ae == x || je.isText) {
        if (z && g <= 0 && E <= 0 && !z.canReplace(ae, ae, u))
          return null;
        return _.cut(0, x).append(u).append(_.cut(x));
      }
      var tt = Ue(je.content, x - Ae - 1, u, ae == 0 ? g - 1 : 0, ae == _.childCount - 1 ? E - 1 : 0, je);
      return tt && _.replaceChild(ae, je.copy(tt));
    }
    function G(_, x, u) {
      if (u.openStart > _.depth)
        throw new Be("Inserted content deeper than insertion position");
      if (_.depth - u.openStart != x.depth - u.openEnd)
        throw new Be("Inconsistent open depths");
      return Se(_, x, u, 0);
    }
    function Se(_, x, u, g) {
      var E = _.index(g), z = _.node(g);
      if (E == x.index(g) && g < _.depth - u.openStart) {
        var ee = Se(_, x, u, g + 1);
        return z.copy(z.content.replaceChild(E, ee));
      } else if (!u.content.size)
        return ot(z, Fe(_, x, g));
      else if (!u.openStart && !u.openEnd && _.depth == g && x.depth == g) {
        var ae = _.parent, Ae = ae.content;
        return ot(ae, Ae.cut(0, _.parentOffset).append(u.content).append(Ae.cut(x.parentOffset)));
      } else {
        var je = ge(u, _), { start: tt, end: nt } = je;
        return ot(z, ye(_, tt, nt, x, g));
      }
    }
    function Me(_, x) {
      if (!x.type.compatibleContent(_.type))
        throw new Be("Cannot join " + x.type.name + " onto " + _.type.name);
    }
    function Re(_, x, u) {
      var g = _.node(u);
      return Me(g, x.node(u)), g;
    }
    function He(_, x) {
      var u = x.length - 1;
      if (u >= 0 && _.isText && _.sameMarkup(x[u]))
        x[u] = _.withText(x[u].text + _.text);
      else
        x.push(_);
    }
    function Ke(_, x, u, g) {
      var E = (x || _).node(u), z = 0, ee = x ? x.index(u) : E.childCount;
      if (_) {
        if (z = _.index(u), _.depth > u)
          z++;
        else if (_.textOffset)
          He(_.nodeAfter, g), z++;
      }
      for (var ae = z;ae < ee; ae++)
        He(E.child(ae), g);
      if (x && x.depth == u && x.textOffset)
        He(x.nodeBefore, g);
    }
    function ot(_, x) {
      if (!_.type.validContent(x))
        throw new Be("Invalid content for node " + _.type.name);
      return _.copy(x);
    }
    function ye(_, x, u, g, E) {
      var z = _.depth > E && Re(_, x, E + 1), ee = g.depth > E && Re(u, g, E + 1), ae = [];
      if (Ke(null, _, E, ae), z && ee && x.index(E) == u.index(E))
        Me(z, ee), He(ot(z, ye(_, x, u, g, E + 1)), ae);
      else {
        if (z)
          He(ot(z, Fe(_, x, E + 1)), ae);
        if (Ke(x, u, E, ae), ee)
          He(ot(ee, Fe(u, g, E + 1)), ae);
      }
      return Ke(g, null, E, ae), new K(ae);
    }
    function Fe(_, x, u) {
      var g = [];
      if (Ke(null, _, u, g), _.depth > u) {
        var E = Re(_, x, u + 1);
        He(ot(E, Fe(_, x, u + 1)), g);
      }
      return Ke(x, null, u, g), new K(g);
    }
    function ge(_, x) {
      var u = x.depth - _.openStart, g = x.node(u), E = g.copy(_.content);
      for (var z = u - 1;z >= 0; z--)
        E = x.node(z).copy(K.from(E));
      return {
        start: E.resolveNoCache(_.openStart + u),
        end: E.resolveNoCache(E.content.size - _.openEnd - u)
      };
    }
    var X = function() {
      function _(x, u, g) {
        F(this, _), this.pos = x, this.path = u, this.parentOffset = g, this.depth = u.length / 3 - 1;
      }
      return ce(_, [{
        key: "resolveDepth",
        value: function(u) {
          if (u == null)
            return this.depth;
          if (u < 0)
            return this.depth + u;
          return u;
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
        value: function(u) {
          return this.path[this.resolveDepth(u) * 3];
        }
      }, {
        key: "index",
        value: function(u) {
          return this.path[this.resolveDepth(u) * 3 + 1];
        }
      }, {
        key: "indexAfter",
        value: function(u) {
          return u = this.resolveDepth(u), this.index(u) + (u == this.depth && !this.textOffset ? 0 : 1);
        }
      }, {
        key: "start",
        value: function(u) {
          return u = this.resolveDepth(u), u == 0 ? 0 : this.path[u * 3 - 1] + 1;
        }
      }, {
        key: "end",
        value: function(u) {
          return u = this.resolveDepth(u), this.start(u) + this.node(u).content.size;
        }
      }, {
        key: "before",
        value: function(u) {
          if (u = this.resolveDepth(u), !u)
            throw RangeError("There is no position before the top-level node");
          return u == this.depth + 1 ? this.pos : this.path[u * 3 - 1];
        }
      }, {
        key: "after",
        value: function(u) {
          if (u = this.resolveDepth(u), !u)
            throw RangeError("There is no position after the top-level node");
          return u == this.depth + 1 ? this.pos : this.path[u * 3 - 1] + this.path[u * 3].nodeSize;
        }
      }, {
        key: "textOffset",
        get: function() {
          return this.pos - this.path[this.path.length - 1];
        }
      }, {
        key: "nodeAfter",
        get: function() {
          var u = this.parent, g = this.index(this.depth);
          if (g == u.childCount)
            return null;
          var E = this.pos - this.path[this.path.length - 1], z = u.child(g);
          return E ? u.child(g).cut(E) : z;
        }
      }, {
        key: "nodeBefore",
        get: function() {
          var u = this.index(this.depth), g = this.pos - this.path[this.path.length - 1];
          if (g)
            return this.parent.child(u).cut(0, g);
          return u == 0 ? null : this.parent.child(u - 1);
        }
      }, {
        key: "posAtIndex",
        value: function(u, g) {
          g = this.resolveDepth(g);
          var E = this.path[g * 3], z = g == 0 ? 0 : this.path[g * 3 - 1] + 1;
          for (var ee = 0;ee < u; ee++)
            z += E.child(ee).nodeSize;
          return z;
        }
      }, {
        key: "marks",
        value: function() {
          var u = this.parent, g = this.index();
          if (u.content.size == 0)
            return be.none;
          if (this.textOffset)
            return u.child(g).marks;
          var E = u.maybeChild(g - 1), z = u.maybeChild(g);
          if (!E) {
            var ee = E;
            E = z, z = ee;
          }
          var ae = E.marks;
          for (var Ae = 0;Ae < ae.length; Ae++)
            if (ae[Ae].type.spec.inclusive === !1 && (!z || !ae[Ae].isInSet(z.marks)))
              ae = ae[Ae--].removeFromSet(ae);
          return ae;
        }
      }, {
        key: "marksAcross",
        value: function(u) {
          var g = this.parent.maybeChild(this.index());
          if (!g || !g.isInline)
            return null;
          var E = g.marks, z = u.parent.maybeChild(u.index());
          for (var ee = 0;ee < E.length; ee++)
            if (E[ee].type.spec.inclusive === !1 && (!z || !E[ee].isInSet(z.marks)))
              E = E[ee--].removeFromSet(E);
          return E;
        }
      }, {
        key: "sharedDepth",
        value: function(u) {
          for (var g = this.depth;g > 0; g--)
            if (this.start(g) <= u && this.end(g) >= u)
              return g;
          return 0;
        }
      }, {
        key: "blockRange",
        value: function() {
          var u = arguments.length > 0 && arguments[0] !== void 0 ? arguments[0] : this, g = arguments.length > 1 ? arguments[1] : void 0;
          if (u.pos < this.pos)
            return u.blockRange(this);
          for (var E = this.depth - (this.parent.inlineContent || this.pos == u.pos ? 1 : 0);E >= 0; E--)
            if (u.pos <= this.end(E) && (!g || g(this.node(E))))
              return new Z(this, u, E);
          return null;
        }
      }, {
        key: "sameParent",
        value: function(u) {
          return this.pos - this.parentOffset == u.pos - u.parentOffset;
        }
      }, {
        key: "max",
        value: function(u) {
          return u.pos > this.pos ? u : this;
        }
      }, {
        key: "min",
        value: function(u) {
          return u.pos < this.pos ? u : this;
        }
      }, {
        key: "toString",
        value: function() {
          var u = "";
          for (var g = 1;g <= this.depth; g++)
            u += (u ? "/" : "") + this.node(g).type.name + "_" + this.index(g - 1);
          return u + ":" + this.parentOffset;
        }
      }], [{
        key: "resolve",
        value: function(u, g) {
          if (!(g >= 0 && g <= u.content.size))
            throw RangeError("Position " + g + " out of range");
          var E = [], z = 0, ee = g;
          for (var ae = u;; ) {
            var Ae = ae.content.findIndex(ee), { index: je, offset: tt } = Ae, nt = ee - tt;
            if (E.push(ae, je, z + tt), !nt)
              break;
            if (ae = ae.child(je), ae.isText)
              break;
            ee = nt - 1, z += tt + 1;
          }
          return new _(g, E, ee);
        }
      }, {
        key: "resolveCached",
        value: function(u, g) {
          var E = ne.get(u);
          if (E)
            for (var z = 0;z < E.elts.length; z++) {
              var ee = E.elts[z];
              if (ee.pos == g)
                return ee;
            }
          else
            ne.set(u, E = new re);
          var ae = E.elts[E.i] = _.resolve(u, g);
          return E.i = (E.i + 1) % se, ae;
        }
      }]), _;
    }(), re = ce(function _() {
      F(this, _), this.elts = [], this.i = 0;
    }), se = 12, ne = /* @__PURE__ */ new WeakMap, Z = function() {
      function _(x, u, g) {
        F(this, _), this.$from = x, this.$to = u, this.depth = g;
      }
      return ce(_, [{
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
      }]), _;
    }(), j = Object.create(null), oe = function() {
      function _(x, u, g) {
        var E = arguments.length > 3 && arguments[3] !== void 0 ? arguments[3] : be.none;
        F(this, _), this.type = x, this.attrs = u, this.marks = E, this.content = g || K.empty;
      }
      return ce(_, [{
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
        value: function(u) {
          return this.content.child(u);
        }
      }, {
        key: "maybeChild",
        value: function(u) {
          return this.content.maybeChild(u);
        }
      }, {
        key: "forEach",
        value: function(u) {
          this.content.forEach(u);
        }
      }, {
        key: "nodesBetween",
        value: function(u, g, E) {
          var z = arguments.length > 3 && arguments[3] !== void 0 ? arguments[3] : 0;
          this.content.nodesBetween(u, g, E, z, this);
        }
      }, {
        key: "descendants",
        value: function(u) {
          this.nodesBetween(0, this.content.size, u);
        }
      }, {
        key: "textContent",
        get: function() {
          return this.isLeaf && this.type.spec.leafText ? this.type.spec.leafText(this) : this.textBetween(0, this.content.size, "");
        }
      }, {
        key: "textBetween",
        value: function(u, g, E, z) {
          return this.content.textBetween(u, g, E, z);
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
        value: function(u) {
          return this == u || this.sameMarkup(u) && this.content.eq(u.content);
        }
      }, {
        key: "sameMarkup",
        value: function(u) {
          return this.hasMarkup(u.type, u.attrs, u.marks);
        }
      }, {
        key: "hasMarkup",
        value: function(u, g, E) {
          return this.type == u && me(this.attrs, g || u.defaultAttrs || j) && be.sameSet(this.marks, E || be.none);
        }
      }, {
        key: "copy",
        value: function() {
          var u = arguments.length > 0 && arguments[0] !== void 0 ? arguments[0] : null;
          if (u == this.content)
            return this;
          return new _(this.type, this.attrs, u, this.marks);
        }
      }, {
        key: "mark",
        value: function(u) {
          return u == this.marks ? this : new _(this.type, this.attrs, this.content, u);
        }
      }, {
        key: "cut",
        value: function(u) {
          var g = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : this.content.size;
          if (u == 0 && g == this.content.size)
            return this;
          return this.copy(this.content.cut(u, g));
        }
      }, {
        key: "slice",
        value: function(u) {
          var g = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : this.content.size, E = arguments.length > 2 && arguments[2] !== void 0 ? arguments[2] : !1;
          if (u == g)
            return Ce.empty;
          var z = this.resolve(u), ee = this.resolve(g), ae = E ? 0 : z.sharedDepth(g), Ae = z.start(ae), je = z.node(ae), tt = je.content.cut(z.pos - Ae, ee.pos - Ae);
          return new Ce(tt, z.depth - ae, ee.depth - ae);
        }
      }, {
        key: "replace",
        value: function(u, g, E) {
          return G(this.resolve(u), this.resolve(g), E);
        }
      }, {
        key: "nodeAt",
        value: function(u) {
          for (var g = this;; ) {
            var E = g.content.findIndex(u), { index: z, offset: ee } = E;
            if (g = g.maybeChild(z), !g)
              return null;
            if (ee == u || g.isText)
              return g;
            u -= ee + 1;
          }
        }
      }, {
        key: "childAfter",
        value: function(u) {
          var g = this.content.findIndex(u), { index: E, offset: z } = g;
          return {
            node: this.content.maybeChild(E),
            index: E,
            offset: z
          };
        }
      }, {
        key: "childBefore",
        value: function(u) {
          if (u == 0)
            return {
              node: null,
              index: 0,
              offset: 0
            };
          var g = this.content.findIndex(u), { index: E, offset: z } = g;
          if (z < u)
            return {
              node: this.content.child(E),
              index: E,
              offset: z
            };
          var ee = this.content.child(E - 1);
          return {
            node: ee,
            index: E - 1,
            offset: z - ee.nodeSize
          };
        }
      }, {
        key: "resolve",
        value: function(u) {
          return X.resolveCached(this, u);
        }
      }, {
        key: "resolveNoCache",
        value: function(u) {
          return X.resolve(this, u);
        }
      }, {
        key: "rangeHasMark",
        value: function(u, g, E) {
          var z = !1;
          if (g > u)
            this.nodesBetween(u, g, function(ee) {
              if (E.isInSet(ee.marks))
                z = !0;
              return !z;
            });
          return z;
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
          var u = this.type.name;
          if (this.content.size)
            u += "(" + this.content.toStringInner() + ")";
          return Le(this.marks, u);
        }
      }, {
        key: "contentMatchAt",
        value: function(u) {
          var g = this.type.contentMatch.matchFragment(this.content, 0, u);
          if (!g)
            throw Error("Called contentMatchAt on a node with invalid content");
          return g;
        }
      }, {
        key: "canReplace",
        value: function(u, g) {
          var E = arguments.length > 2 && arguments[2] !== void 0 ? arguments[2] : K.empty, z = arguments.length > 3 && arguments[3] !== void 0 ? arguments[3] : 0, ee = arguments.length > 4 && arguments[4] !== void 0 ? arguments[4] : E.childCount, ae = this.contentMatchAt(u).matchFragment(E, z, ee), Ae = ae && ae.matchFragment(this.content, g);
          if (!Ae || !Ae.validEnd)
            return !1;
          for (var je = z;je < ee; je++)
            if (!this.type.allowsMarks(E.child(je).marks))
              return !1;
          return !0;
        }
      }, {
        key: "canReplaceWith",
        value: function(u, g, E, z) {
          if (z && !this.type.allowsMarks(z))
            return !1;
          var ee = this.contentMatchAt(u).matchType(E), ae = ee && ee.matchFragment(this.content, g);
          return ae ? ae.validEnd : !1;
        }
      }, {
        key: "canAppend",
        value: function(u) {
          if (u.content.size)
            return this.canReplace(this.childCount, this.childCount, u.content);
          else
            return this.type.compatibleContent(u.type);
        }
      }, {
        key: "check",
        value: function() {
          this.type.checkContent(this.content), Te(this.type.attrs, this.attrs, "node", this.type.name);
          var u = be.none;
          for (var g = 0;g < this.marks.length; g++) {
            var E = this.marks[g];
            Te(E.type.attrs, E.attrs, "mark", E.type.name), u = E.addToSet(u);
          }
          if (!be.sameSet(u, this.marks))
            throw RangeError("Invalid collection of marks for node ".concat(this.type.name, ": ").concat(this.marks.map(function(z) {
              return z.type.name;
            })));
          this.content.forEach(function(z) {
            return z.check();
          });
        }
      }, {
        key: "toJSON",
        value: function() {
          var u = {
            type: this.type.name
          };
          for (var g in this.attrs) {
            u.attrs = this.attrs;
            break;
          }
          if (this.content.size)
            u.content = this.content.toJSON();
          if (this.marks.length)
            u.marks = this.marks.map(function(E) {
              return E.toJSON();
            });
          return u;
        }
      }], [{
        key: "fromJSON",
        value: function(u, g) {
          if (!g)
            throw RangeError("Invalid input for Node.fromJSON");
          var E = void 0;
          if (g.marks) {
            if (!Array.isArray(g.marks))
              throw RangeError("Invalid mark data for Node.fromJSON");
            E = g.marks.map(u.markFromJSON);
          }
          if (g.type == "text") {
            if (typeof g.text != "string")
              throw RangeError("Invalid text node in JSON");
            return u.text(g.text, E);
          }
          var z = K.fromJSON(u, g.content), ee = u.nodeType(g.type).create(g.attrs, z, E);
          return ee;
        }
      }]), _;
    }();
    oe.prototype.text = void 0;
    var Pe = function(_) {
      p(u, _);
      var x = v(u);
      function u(g, E, z, ee) {
        var ae;
        if (F(this, u), ae = x.call(this, g, E, null, ee), !z)
          throw RangeError("Empty text nodes are not allowed");
        return ae.text = z, ae;
      }
      return ce(u, [{
        key: "toString",
        value: function() {
          if (this.type.spec.toDebugString)
            return this.type.spec.toDebugString(this);
          return Le(this.marks, JSON.stringify(this.text));
        }
      }, {
        key: "textContent",
        get: function() {
          return this.text;
        }
      }, {
        key: "textBetween",
        value: function(E, z) {
          return this.text.slice(E, z);
        }
      }, {
        key: "nodeSize",
        get: function() {
          return this.text.length;
        }
      }, {
        key: "mark",
        value: function(E) {
          return E == this.marks ? this : new u(this.type, this.attrs, this.text, E);
        }
      }, {
        key: "withText",
        value: function(E) {
          if (E == this.text)
            return this;
          return new u(this.type, this.attrs, E, this.marks);
        }
      }, {
        key: "cut",
        value: function() {
          var E = arguments.length > 0 && arguments[0] !== void 0 ? arguments[0] : 0, z = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : this.text.length;
          if (E == 0 && z == this.text.length)
            return this;
          return this.withText(this.text.slice(E, z));
        }
      }, {
        key: "eq",
        value: function(E) {
          return this.sameMarkup(E) && this.text == E.text;
        }
      }, {
        key: "toJSON",
        value: function() {
          var E = h(V(u.prototype), "toJSON", this).call(this);
          return E.text = this.text, E;
        }
      }]), u;
    }(oe);
    function Le(_, x) {
      for (var u = _.length - 1;u >= 0; u--)
        x = _[u].type.name + "(" + x + ")";
      return x;
    }
    function Te(_, x, u, g) {
      for (var E in x)
        if (!(E in _))
          throw RangeError("Unsupported attribute ".concat(E, " for ").concat(u, " of type ").concat(g));
      for (var z in _)
        if (_[z].validate)
          _[z].validate(x[z]);
    }
    var Ge = function() {
      function _(x) {
        F(this, _), this.validEnd = x, this.next = [], this.wrapCache = [];
      }
      return ce(_, [{
        key: "matchType",
        value: function(u) {
          for (var g = 0;g < this.next.length; g++)
            if (this.next[g].type == u)
              return this.next[g].next;
          return null;
        }
      }, {
        key: "matchFragment",
        value: function(u) {
          var g = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : 0, E = arguments.length > 2 && arguments[2] !== void 0 ? arguments[2] : u.childCount, z = this;
          for (var ee = g;z && ee < E; ee++)
            z = z.matchType(u.child(ee).type);
          return z;
        }
      }, {
        key: "inlineContent",
        get: function() {
          return this.next.length != 0 && this.next[0].type.isInline;
        }
      }, {
        key: "defaultType",
        get: function() {
          for (var u = 0;u < this.next.length; u++) {
            var g = this.next[u].type;
            if (!(g.isText || g.hasRequiredAttrs()))
              return g;
          }
          return null;
        }
      }, {
        key: "compatible",
        value: function(u) {
          for (var g = 0;g < this.next.length; g++)
            for (var E = 0;E < u.next.length; E++)
              if (this.next[g].type == u.next[E].type)
                return !0;
          return !1;
        }
      }, {
        key: "fillBefore",
        value: function(u) {
          var g = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : !1, E = arguments.length > 2 && arguments[2] !== void 0 ? arguments[2] : 0, z = [this];
          function ee(ae, Ae) {
            var je = ae.matchFragment(u, E);
            if (je && (!g || je.validEnd))
              return K.from(Ae.map(function(cn) {
                return cn.createAndFill();
              }));
            for (var tt = 0;tt < ae.next.length; tt++) {
              var nt = ae.next[tt], { type: pt, next: Ot } = nt;
              if (!(pt.isText || pt.hasRequiredAttrs()) && z.indexOf(Ot) == -1) {
                z.push(Ot);
                var Gt = ee(Ot, Ae.concat(pt));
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
        value: function(u) {
          for (var g = 0;g < this.wrapCache.length; g += 2)
            if (this.wrapCache[g] == u)
              return this.wrapCache[g + 1];
          var E = this.computeWrapping(u);
          return this.wrapCache.push(u, E), E;
        }
      }, {
        key: "computeWrapping",
        value: function(u) {
          var g = Object.create(null), E = [{
            match: this,
            type: null,
            via: null
          }];
          while (E.length) {
            var z = E.shift(), ee = z.match;
            if (ee.matchType(u)) {
              var ae = [];
              for (var Ae = z;Ae.type; Ae = Ae.via)
                ae.push(Ae.type);
              return ae.reverse();
            }
            for (var je = 0;je < ee.next.length; je++) {
              var tt = ee.next[je], { type: nt, next: pt } = tt;
              if (!nt.isLeaf && !nt.hasRequiredAttrs() && !(nt.name in g) && (!z.type || pt.validEnd))
                E.push({
                  match: nt.contentMatch,
                  type: nt,
                  via: z
                }), g[nt.name] = !0;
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
        value: function(u) {
          if (u >= this.next.length)
            throw RangeError("There's no ".concat(u, "th edge in this content match"));
          return this.next[u];
        }
      }, {
        key: "toString",
        value: function() {
          var u = [];
          function g(E) {
            u.push(E);
            for (var z = 0;z < E.next.length; z++)
              if (u.indexOf(E.next[z].next) == -1)
                g(E.next[z].next);
          }
          return g(this), u.map(function(E, z) {
            var ee = z + (E.validEnd ? "*" : " ") + " ";
            for (var ae = 0;ae < E.next.length; ae++)
              ee += (ae ? ", " : "") + E.next[ae].type.name + "->" + u.indexOf(E.next[ae].next);
            return ee;
          }).join(`
`);
        }
      }], [{
        key: "parse",
        value: function(u, g) {
          var E = new st(u, g);
          if (E.next == null)
            return _.empty;
          var z = it(E);
          if (E.next)
            E.err("Unexpected trailing text");
          var ee = Bt(Nt(z));
          return Ct(ee, E), ee;
        }
      }]), _;
    }();
    Ge.empty = new Ge(!0);
    var st = function() {
      function _(x, u) {
        if (F(this, _), this.string = x, this.nodeTypes = u, this.inline = null, this.pos = 0, this.tokens = x.split(/\s*(?=\b|\W|$)/), this.tokens[this.tokens.length - 1] == "")
          this.tokens.pop();
        if (this.tokens[0] == "")
          this.tokens.shift();
      }
      return ce(_, [{
        key: "next",
        get: function() {
          return this.tokens[this.pos];
        }
      }, {
        key: "eat",
        value: function(u) {
          return this.next == u && (this.pos++ || !0);
        }
      }, {
        key: "err",
        value: function(u) {
          throw SyntaxError(u + " (in content expression '" + this.string + "')");
        }
      }]), _;
    }();
    function it(_) {
      var x = [];
      do
        x.push(Mt(_));
      while (_.eat("|"));
      return x.length == 1 ? x[0] : {
        type: "choice",
        exprs: x
      };
    }
    function Mt(_) {
      var x = [];
      do
        x.push(gt(_));
      while (_.next && _.next != ")" && _.next != "|");
      return x.length == 1 ? x[0] : {
        type: "seq",
        exprs: x
      };
    }
    function gt(_) {
      var x = Xe(_);
      for (;; )
        if (_.eat("+"))
          x = {
            type: "plus",
            expr: x
          };
        else if (_.eat("*"))
          x = {
            type: "star",
            expr: x
          };
        else if (_.eat("?"))
          x = {
            type: "opt",
            expr: x
          };
        else if (_.eat("{"))
          x = De(_, x);
        else
          break;
      return x;
    }
    function Et(_) {
      if (/\D/.test(_.next))
        _.err("Expected number, got '" + _.next + "'");
      var x = Number(_.next);
      return _.pos++, x;
    }
    function De(_, x) {
      var u = Et(_), g = u;
      if (_.eat(","))
        if (_.next != "}")
          g = Et(_);
        else
          g = -1;
      if (!_.eat("}"))
        _.err("Unclosed braced range");
      return {
        type: "range",
        min: u,
        max: g,
        expr: x
      };
    }
    function Ee(_, x) {
      var u = _.nodeTypes, g = u[x];
      if (g)
        return [g];
      var E = [];
      for (var z in u) {
        var ee = u[z];
        if (ee.isInGroup(x))
          E.push(ee);
      }
      if (E.length == 0)
        _.err("No node type or group '" + x + "' found");
      return E;
    }
    function Xe(_) {
      if (_.eat("(")) {
        var x = it(_);
        if (!_.eat(")"))
          _.err("Missing closing paren");
        return x;
      } else if (!/\W/.test(_.next)) {
        var u = Ee(_, _.next).map(function(g) {
          if (_.inline == null)
            _.inline = g.isInline;
          else if (_.inline != g.isInline)
            _.err("Mixing inline and block content");
          return {
            type: "name",
            value: g
          };
        });
        return _.pos++, u.length == 1 ? u[0] : {
          type: "choice",
          exprs: u
        };
      } else
        _.err("Unexpected token '" + _.next + "'");
    }
    function Nt(_) {
      var x = [[]];
      return E(z(_, 0), u()), x;
      function u() {
        return x.push([]) - 1;
      }
      function g(ee, ae, Ae) {
        var je = {
          term: Ae,
          to: ae
        };
        return x[ee].push(je), je;
      }
      function E(ee, ae) {
        ee.forEach(function(Ae) {
          return Ae.to = ae;
        });
      }
      function z(ee, ae) {
        if (ee.type == "choice")
          return ee.exprs.reduce(function(Qn, Jr) {
            return Qn.concat(z(Jr, ae));
          }, []);
        else if (ee.type == "seq")
          for (var Ae = 0;; Ae++) {
            var je = z(ee.exprs[Ae], ae);
            if (Ae == ee.exprs.length - 1)
              return je;
            E(je, ae = u());
          }
        else if (ee.type == "star") {
          var tt = u();
          return g(ae, tt), E(z(ee.expr, tt), tt), [g(tt)];
        } else if (ee.type == "plus") {
          var nt = u();
          return E(z(ee.expr, ae), nt), E(z(ee.expr, nt), nt), [g(nt)];
        } else if (ee.type == "opt")
          return [g(ae)].concat(z(ee.expr, ae));
        else if (ee.type == "range") {
          var pt = ae;
          for (var Ot = 0;Ot < ee.min; Ot++) {
            var Gt = u();
            E(z(ee.expr, pt), Gt), pt = Gt;
          }
          if (ee.max == -1)
            E(z(ee.expr, pt), pt);
          else
            for (var cn = ee.min;cn < ee.max; cn++) {
              var Pn = u();
              g(pt, Pn), E(z(ee.expr, pt), Pn), pt = Pn;
            }
          return [g(pt)];
        } else if (ee.type == "name")
          return [g(ae, void 0, ee.value)];
        else
          throw Error("Unknown expr type");
      }
    }
    function kt(_, x) {
      return x - _;
    }
    function bt(_, x) {
      var u = [];
      return g(x), u.sort(kt);
      function g(E) {
        var z = _[E];
        if (z.length == 1 && !z[0].term)
          return g(z[0].to);
        u.push(E);
        for (var ee = 0;ee < z.length; ee++) {
          var ae = z[ee], { term: Ae, to: je } = ae;
          if (!Ae && u.indexOf(je) == -1)
            g(je);
        }
      }
    }
    function Bt(_) {
      var x = Object.create(null);
      return u(bt(_, 0));
      function u(g) {
        var E = [];
        g.forEach(function(Ae) {
          _[Ae].forEach(function(je) {
            var { term: tt, to: nt } = je;
            if (!tt)
              return;
            var pt;
            for (var Ot = 0;Ot < E.length; Ot++)
              if (E[Ot][0] == tt)
                pt = E[Ot][1];
            bt(_, nt).forEach(function(Gt) {
              if (!pt)
                E.push([tt, pt = []]);
              if (pt.indexOf(Gt) == -1)
                pt.push(Gt);
            });
          });
        });
        var z = x[g.join(",")] = new Ge(g.indexOf(_.length - 1) > -1);
        for (var ee = 0;ee < E.length; ee++) {
          var ae = E[ee][1].sort(kt);
          z.next.push({
            type: E[ee][0],
            next: x[ae.join(",")] || u(ae)
          });
        }
        return z;
      }
    }
    function Ct(_, x) {
      for (var u = 0, g = [_];u < g.length; u++) {
        var E = g[u], z = !E.validEnd, ee = [];
        for (var ae = 0;ae < E.next.length; ae++) {
          var Ae = E.next[ae], { type: je, next: tt } = Ae;
          if (ee.push(je.name), z && !(je.isText || je.hasRequiredAttrs()))
            z = !1;
          if (g.indexOf(tt) == -1)
            g.push(tt);
        }
        if (z)
          x.err("Only non-generatable nodes (" + ee.join(", ") + ") in a required position");
      }
    }
    function Jt(_) {
      var x = Object.create(null);
      for (var u in _) {
        var g = _[u];
        if (!g.hasDefault)
          return null;
        x[u] = g.default;
      }
      return x;
    }
    function jt(_, x) {
      var u = Object.create(null);
      for (var g in _) {
        var E = _[g], z = x && x[g];
        if (z === void 0)
          if (E.hasDefault)
            z = E.default;
          else
            throw RangeError("No value supplied for attribute " + g);
        else if (E.validate)
          E.validate(z);
        u[g] = z;
      }
      return u;
    }
    function Ht(_, x) {
      var u = Object.create(null);
      if (x)
        for (var g in x)
          u[g] = new Rt(_, g, x[g]);
      return u;
    }
    var Qt = function() {
      function _(x, u, g) {
        F(this, _), this.name = x, this.schema = u, this.spec = g, this.markSet = null, this.groups = g.group ? g.group.split(" ") : [], this.attrs = Ht(x, g.attrs), this.defaultAttrs = Jt(this.attrs), this.contentMatch = null, this.inlineContent = null, this.isBlock = !(g.inline || x == "text"), this.isText = x == "text";
      }
      return ce(_, [{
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
        value: function(u) {
          return this.groups.indexOf(u) > -1;
        }
      }, {
        key: "whitespace",
        get: function() {
          return this.spec.whitespace || (this.spec.code ? "pre" : "normal");
        }
      }, {
        key: "hasRequiredAttrs",
        value: function() {
          for (var u in this.attrs)
            if (this.attrs[u].isRequired)
              return !0;
          return !1;
        }
      }, {
        key: "compatibleContent",
        value: function(u) {
          return this == u || this.contentMatch.compatible(u.contentMatch);
        }
      }, {
        key: "computeAttrs",
        value: function(u) {
          if (!u && this.defaultAttrs)
            return this.defaultAttrs;
          else
            return jt(this.attrs, u);
        }
      }, {
        key: "create",
        value: function() {
          var u = arguments.length > 0 && arguments[0] !== void 0 ? arguments[0] : null, g = arguments.length > 1 ? arguments[1] : void 0, E = arguments.length > 2 ? arguments[2] : void 0;
          if (this.isText)
            throw Error("NodeType.create can't construct text nodes");
          return new oe(this, this.computeAttrs(u), K.from(g), be.setFrom(E));
        }
      }, {
        key: "createChecked",
        value: function() {
          var u = arguments.length > 0 && arguments[0] !== void 0 ? arguments[0] : null, g = arguments.length > 1 ? arguments[1] : void 0, E = arguments.length > 2 ? arguments[2] : void 0;
          return g = K.from(g), this.checkContent(g), new oe(this, this.computeAttrs(u), g, be.setFrom(E));
        }
      }, {
        key: "createAndFill",
        value: function() {
          var u = arguments.length > 0 && arguments[0] !== void 0 ? arguments[0] : null, g = arguments.length > 1 ? arguments[1] : void 0, E = arguments.length > 2 ? arguments[2] : void 0;
          if (u = this.computeAttrs(u), g = K.from(g), g.size) {
            var z = this.contentMatch.fillBefore(g);
            if (!z)
              return null;
            g = z.append(g);
          }
          var ee = this.contentMatch.matchFragment(g), ae = ee && ee.fillBefore(K.empty, !0);
          if (!ae)
            return null;
          return new oe(this, u, g.append(ae), be.setFrom(E));
        }
      }, {
        key: "validContent",
        value: function(u) {
          var g = this.contentMatch.matchFragment(u);
          if (!g || !g.validEnd)
            return !1;
          for (var E = 0;E < u.childCount; E++)
            if (!this.allowsMarks(u.child(E).marks))
              return !1;
          return !0;
        }
      }, {
        key: "checkContent",
        value: function(u) {
          if (!this.validContent(u))
            throw RangeError("Invalid content for node ".concat(this.name, ": ").concat(u.toString().slice(0, 50)));
        }
      }, {
        key: "checkAttrs",
        value: function(u) {}
      }, {
        key: "allowsMarkType",
        value: function(u) {
          return this.markSet == null || this.markSet.indexOf(u) > -1;
        }
      }, {
        key: "allowsMarks",
        value: function(u) {
          if (this.markSet == null)
            return !0;
          for (var g = 0;g < u.length; g++)
            if (!this.allowsMarkType(u[g].type))
              return !1;
          return !0;
        }
      }, {
        key: "allowedMarks",
        value: function(u) {
          if (this.markSet == null)
            return u;
          var g;
          for (var E = 0;E < u.length; E++)
            if (!this.allowsMarkType(u[E].type)) {
              if (!g)
                g = u.slice(0, E);
            } else if (g)
              g.push(u[E]);
          return !g ? u : g.length ? g : be.none;
        }
      }], [{
        key: "compile",
        value: function(u, g) {
          var E = Object.create(null);
          u.forEach(function(ae, Ae) {
            return E[ae] = new _(ae, g, Ae);
          });
          var z = g.spec.topNode || "doc";
          if (!E[z])
            throw RangeError("Schema is missing its top node type ('" + z + "')");
          if (!E.text)
            throw RangeError("Every schema needs a 'text' type");
          for (var ee in E.text.attrs)
            throw RangeError("The text node type should not have attributes");
          return E;
        }
      }]), _;
    }();
    function Dt(_, x, u) {
      var g = u.split("|");
      return function(E) {
        var z = E === null ? "null" : q(E);
        if (g.indexOf(z) < 0)
          throw RangeError("Expected value of type ".concat(g, " for attribute ").concat(x, " on type ").concat(_, ", got ").concat(z));
      };
    }
    var Rt = function() {
      function _(x, u, g) {
        F(this, _), this.hasDefault = Object.prototype.hasOwnProperty.call(g, "default"), this.default = g.default, this.validate = typeof g.validate == "string" ? Dt(x, u, g.validate) : g.validate;
      }
      return ce(_, [{
        key: "isRequired",
        get: function() {
          return !this.hasDefault;
        }
      }]), _;
    }(), Ut = function() {
      function _(x, u, g, E) {
        F(this, _), this.name = x, this.rank = u, this.schema = g, this.spec = E, this.attrs = Ht(x, E.attrs), this.excluded = null;
        var z = Jt(this.attrs);
        this.instance = z ? new be(this, z) : null;
      }
      return ce(_, [{
        key: "create",
        value: function() {
          var u = arguments.length > 0 && arguments[0] !== void 0 ? arguments[0] : null;
          if (!u && this.instance)
            return this.instance;
          return new be(this, jt(this.attrs, u));
        }
      }, {
        key: "removeFromSet",
        value: function(u) {
          for (var g = 0;g < u.length; g++)
            if (u[g].type == this)
              u = u.slice(0, g).concat(u.slice(g + 1)), g--;
          return u;
        }
      }, {
        key: "isInSet",
        value: function(u) {
          for (var g = 0;g < u.length; g++)
            if (u[g].type == this)
              return u[g];
        }
      }, {
        key: "excludes",
        value: function(u) {
          return this.excluded.indexOf(u) > -1;
        }
      }], [{
        key: "compile",
        value: function(u, g) {
          var E = Object.create(null), z = 0;
          return u.forEach(function(ee, ae) {
            return E[ee] = new _(ee, z++, g, ae);
          }), E;
        }
      }]), _;
    }(), pn = function() {
      function _(x) {
        var u = this;
        F(this, _), this.linebreakReplacement = null, this.cached = Object.create(null);
        var g = this.spec = {};
        for (var E in x)
          g[E] = x[E];
        g.nodes = et.from(x.nodes), g.marks = et.from(x.marks || {}), this.nodes = Qt.compile(this.spec.nodes, this), this.marks = Ut.compile(this.spec.marks, this);
        var z = Object.create(null);
        for (var ee in this.nodes) {
          if (ee in this.marks)
            throw RangeError(ee + " can not be both a node and a mark");
          var ae = this.nodes[ee], Ae = ae.spec.content || "", je = ae.spec.marks;
          if (ae.contentMatch = z[Ae] || (z[Ae] = Ge.parse(Ae, this.nodes)), ae.inlineContent = ae.contentMatch.inlineContent, ae.spec.linebreakReplacement) {
            if (this.linebreakReplacement)
              throw RangeError("Multiple linebreak nodes defined");
            if (!ae.isInline || !ae.isLeaf)
              throw RangeError("Linebreak replacement nodes must be inline leaf nodes");
            this.linebreakReplacement = ae;
          }
          ae.markSet = je == "_" ? null : je ? Nn(this, je.split(" ")) : je == "" || !ae.inlineContent ? [] : null;
        }
        for (var tt in this.marks) {
          var nt = this.marks[tt], pt = nt.spec.excludes;
          nt.excluded = pt == null ? [nt] : pt == "" ? [] : Nn(this, pt.split(" "));
        }
        this.nodeFromJSON = function(Ot) {
          return oe.fromJSON(u, Ot);
        }, this.markFromJSON = function(Ot) {
          return be.fromJSON(u, Ot);
        }, this.topNodeType = this.nodes[this.spec.topNode || "doc"], this.cached.wrappings = Object.create(null);
      }
      return ce(_, [{
        key: "node",
        value: function(u) {
          var g = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : null, E = arguments.length > 2 ? arguments[2] : void 0, z = arguments.length > 3 ? arguments[3] : void 0;
          if (typeof u == "string")
            u = this.nodeType(u);
          else if (!(u instanceof Qt))
            throw RangeError("Invalid node type: " + u);
          else if (u.schema != this)
            throw RangeError("Node type from different schema used (" + u.name + ")");
          return u.createChecked(g, E, z);
        }
      }, {
        key: "text",
        value: function(u, g) {
          var E = this.nodes.text;
          return new Pe(E, E.defaultAttrs, u, be.setFrom(g));
        }
      }, {
        key: "mark",
        value: function(u, g) {
          if (typeof u == "string")
            u = this.marks[u];
          return u.create(g);
        }
      }, {
        key: "nodeType",
        value: function(u) {
          var g = this.nodes[u];
          if (!g)
            throw RangeError("Unknown node type: " + u);
          return g;
        }
      }]), _;
    }();
    function Nn(_, x) {
      var u = [];
      for (var g = 0;g < x.length; g++) {
        var E = x[g], z = _.marks[E], ee = z;
        if (z)
          u.push(z);
        else
          for (var ae in _.marks) {
            var Ae = _.marks[ae];
            if (E == "_" || Ae.spec.group && Ae.spec.group.split(" ").indexOf(E) > -1)
              u.push(ee = Ae);
          }
        if (!ee)
          throw SyntaxError("Unknown mark type: '" + x[g] + "'");
      }
      return u;
    }
    function yr(_) {
      return _.tag != null;
    }
    function Vn(_) {
      return _.style != null;
    }
    var Yn = function() {
      function _(x, u) {
        var g = this;
        F(this, _), this.schema = x, this.rules = u, this.tags = [], this.styles = [];
        var E = this.matchedStyles = [];
        u.forEach(function(z) {
          if (yr(z))
            g.tags.push(z);
          else if (Vn(z)) {
            var ee = /[^=]*/.exec(z.style)[0];
            if (E.indexOf(ee) < 0)
              E.push(ee);
            g.styles.push(z);
          }
        }), this.normalizeLists = !this.tags.some(function(z) {
          if (!/^(ul|ol)\b/.test(z.tag) || !z.node)
            return !1;
          var ee = x.nodes[z.node];
          return ee.contentMatch.matchType(ee);
        });
      }
      return ce(_, [{
        key: "parse",
        value: function(u) {
          var g = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : {}, E = new P(this, g, !1);
          return E.addAll(u, be.none, g.from, g.to), E.finish();
        }
      }, {
        key: "parseSlice",
        value: function(u) {
          var g = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : {}, E = new P(this, g, !0);
          return E.addAll(u, be.none, g.from, g.to), Ce.maxOpen(E.finish());
        }
      }, {
        key: "matchTag",
        value: function(u, g, E) {
          for (var z = E ? this.tags.indexOf(E) + 1 : 0;z < this.tags.length; z++) {
            var ee = this.tags[z];
            if (We(u, ee.tag) && (ee.namespace === void 0 || u.namespaceURI == ee.namespace) && (!ee.context || g.matchesContext(ee.context))) {
              if (ee.getAttrs) {
                var ae = ee.getAttrs(u);
                if (ae === !1)
                  continue;
                ee.attrs = ae || void 0;
              }
              return ee;
            }
          }
        }
      }, {
        key: "matchStyle",
        value: function(u, g, E, z) {
          for (var ee = z ? this.styles.indexOf(z) + 1 : 0;ee < this.styles.length; ee++) {
            var ae = this.styles[ee], Ae = ae.style;
            if (Ae.indexOf(u) != 0 || ae.context && !E.matchesContext(ae.context) || Ae.length > u.length && (Ae.charCodeAt(u.length) != 61 || Ae.slice(u.length + 1) != g))
              continue;
            if (ae.getAttrs) {
              var je = ae.getAttrs(g);
              if (je === !1)
                continue;
              ae.attrs = je || void 0;
            }
            return ae;
          }
        }
      }], [{
        key: "schemaRules",
        value: function(u) {
          var g = [];
          function E(je) {
            var tt = je.priority == null ? 50 : je.priority, nt = 0;
            for (;nt < g.length; nt++) {
              var pt = g[nt], Ot = pt.priority == null ? 50 : pt.priority;
              if (Ot < tt)
                break;
            }
            g.splice(nt, 0, je);
          }
          var z = function(tt) {
            var nt = u.marks[tt].spec.parseDOM;
            if (nt)
              nt.forEach(function(pt) {
                if (E(pt = Ye(pt)), !(pt.mark || pt.ignore || pt.clearMark))
                  pt.mark = tt;
              });
          };
          for (var ee in u.marks)
            z(ee);
          var ae = function(tt) {
            var nt = u.nodes[tt].spec.parseDOM;
            if (nt)
              nt.forEach(function(pt) {
                if (E(pt = Ye(pt)), !(pt.node || pt.ignore || pt.mark))
                  pt.node = tt;
              });
          };
          for (var Ae in u.nodes)
            ae(Ae);
          return g;
        }
      }, {
        key: "fromSchema",
        value: function(u) {
          return u.cached.domParser || (u.cached.domParser = new _(u, _.schemaRules(u)));
        }
      }]), _;
    }(), Hn = {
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
    }, Ln = {
      head: !0,
      noscript: !0,
      object: !0,
      script: !0,
      style: !0,
      title: !0
    }, mn = {
      ol: !0,
      ul: !0
    }, U = 1, J = 2, A = 4;
    function M(_, x, u) {
      if (x != null)
        return (x ? U : 0) | (x === "full" ? J : 0);
      return _ && _.whitespace == "pre" ? U | J : u & ~A;
    }
    var T = function() {
      function _(x, u, g, E, z, ee) {
        F(this, _), this.type = x, this.attrs = u, this.marks = g, this.solid = E, this.options = ee, this.content = [], this.activeMarks = be.none, this.match = z || (ee & A ? null : x.contentMatch);
      }
      return ce(_, [{
        key: "findWrapping",
        value: function(u) {
          if (!this.match) {
            if (!this.type)
              return [];
            var g = this.type.contentMatch.fillBefore(K.from(u));
            if (g)
              this.match = this.type.contentMatch.matchFragment(g);
            else {
              var E = this.type.contentMatch, z;
              if (z = E.findWrapping(u.type))
                return this.match = E, z;
              else
                return null;
            }
          }
          return this.match.findWrapping(u.type);
        }
      }, {
        key: "finish",
        value: function(u) {
          if (!(this.options & U)) {
            var g = this.content[this.content.length - 1], E;
            if (g && g.isText && (E = /[ \t\r\n\u000c]+$/.exec(g.text))) {
              var z = g;
              if (g.text.length == E[0].length)
                this.content.pop();
              else
                this.content[this.content.length - 1] = z.withText(z.text.slice(0, z.text.length - E[0].length));
            }
          }
          var ee = K.from(this.content);
          if (!u && this.match)
            ee = ee.append(this.match.fillBefore(K.empty, !0));
          return this.type ? this.type.create(this.attrs, ee, this.marks) : ee;
        }
      }, {
        key: "inlineContext",
        value: function(u) {
          if (this.type)
            return this.type.inlineContent;
          if (this.content.length)
            return this.content[0].isInline;
          return u.parentNode && !Hn.hasOwnProperty(u.parentNode.nodeName.toLowerCase());
        }
      }]), _;
    }(), P = function() {
      function _(x, u, g) {
        F(this, _), this.parser = x, this.options = u, this.isOpen = g, this.open = 0, this.localPreserveWS = !1;
        var E = u.topNode, z, ee = M(null, u.preserveWhitespace, 0) | (g ? A : 0);
        if (E)
          z = new T(E.type, E.attrs, be.none, !0, u.topMatch || E.type.contentMatch, ee);
        else if (g)
          z = new T(null, null, be.none, !0, null, ee);
        else
          z = new T(x.schema.topNodeType, null, be.none, !0, null, ee);
        this.nodes = [z], this.find = u.findPositions, this.needsBlock = !1;
      }
      return ce(_, [{
        key: "top",
        get: function() {
          return this.nodes[this.open];
        }
      }, {
        key: "addDOM",
        value: function(u, g) {
          if (u.nodeType == 3)
            this.addTextNode(u, g);
          else if (u.nodeType == 1)
            this.addElement(u, g);
        }
      }, {
        key: "addTextNode",
        value: function(u, g) {
          var E = u.nodeValue, z = this.top, ee = z.options & J ? "full" : this.localPreserveWS || (z.options & U) > 0, ae = this.parser.schema;
          if (ee === "full" || z.inlineContext(u) || /[^ \t\r\n\u000c]/.test(E)) {
            if (!ee) {
              if (E = E.replace(/[ \t\r\n\u000c]+/g, " "), /^[ \t\r\n\u000c]/.test(E) && this.open == this.nodes.length - 1) {
                var Ae = z.content[z.content.length - 1], je = u.previousSibling;
                if (!Ae || je && je.nodeName == "BR" || Ae.isText && /[ \t\r\n\u000c]$/.test(Ae.text))
                  E = E.slice(1);
              }
            } else if (ee === "full")
              E = E.replace(/\r\n?/g, `
`);
            else if (ae.linebreakReplacement && /[\r\n]/.test(E) && this.top.findWrapping(ae.linebreakReplacement.create())) {
              var tt = E.split(/\r?\n|\r/);
              for (var nt = 0;nt < tt.length; nt++) {
                if (nt)
                  this.insertNode(ae.linebreakReplacement.create(), g, !0);
                if (tt[nt])
                  this.insertNode(ae.text(tt[nt]), g, !/\S/.test(tt[nt]));
              }
              E = "";
            } else
              E = E.replace(/\r?\n|\r/g, " ");
            if (E)
              this.insertNode(ae.text(E), g, !/\S/.test(E));
            this.findInText(u);
          } else
            this.findInside(u);
        }
      }, {
        key: "addElement",
        value: function(u, g, E) {
          var z = this.localPreserveWS, ee = this.top;
          if (u.tagName == "PRE" || /pre/.test(u.style && u.style.whiteSpace))
            this.localPreserveWS = !0;
          var ae = u.nodeName.toLowerCase(), Ae;
          if (mn.hasOwnProperty(ae) && this.parser.normalizeLists)
            fe(u);
          var je = this.options.ruleFromNode && this.options.ruleFromNode(u) || (Ae = this.parser.matchTag(u, this, E));
          e:
            if (je ? je.ignore : Ln.hasOwnProperty(ae))
              this.findInside(u), this.ignoreFallback(u, g);
            else if (!je || je.skip || je.closeParent) {
              if (je && je.closeParent)
                this.open = Math.max(0, this.open - 1);
              else if (je && je.skip.nodeType)
                u = je.skip;
              var tt, nt = this.needsBlock;
              if (Hn.hasOwnProperty(ae)) {
                if (ee.content.length && ee.content[0].isInline && this.open)
                  this.open--, ee = this.top;
                if (tt = !0, !ee.type)
                  this.needsBlock = !0;
              } else if (!u.firstChild) {
                this.leafFallback(u, g);
                break e;
              }
              var pt = je && je.skip ? g : this.readStyles(u, g);
              if (pt)
                this.addAll(u, pt);
              if (tt)
                this.sync(ee);
              this.needsBlock = nt;
            } else {
              var Ot = this.readStyles(u, g);
              if (Ot)
                this.addElementByRule(u, je, Ot, je.consuming === !1 ? Ae : void 0);
            }
          this.localPreserveWS = z;
        }
      }, {
        key: "leafFallback",
        value: function(u, g) {
          if (u.nodeName == "BR" && this.top.type && this.top.type.inlineContent)
            this.addTextNode(u.ownerDocument.createTextNode(`
`), g);
        }
      }, {
        key: "ignoreFallback",
        value: function(u, g) {
          if (u.nodeName == "BR" && (!this.top.type || !this.top.type.inlineContent))
            this.findPlace(this.parser.schema.text("-"), g, !0);
        }
      }, {
        key: "readStyles",
        value: function(u, g) {
          var E = this, z = u.style;
          if (z && z.length)
            for (var ee = 0;ee < this.parser.matchedStyles.length; ee++) {
              var ae = this.parser.matchedStyles[ee], Ae = z.getPropertyValue(ae);
              if (Ae) {
                var je = function(Ot) {
                  var Gt = E.parser.matchStyle(ae, Ae, E, Ot);
                  if (!Gt)
                    return nt = Ot, 0;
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
                    return nt = Ot, 0;
                  nt = Ot;
                }, tt;
                for (var nt = void 0;; ) {
                  if (tt = je(nt), tt === 0)
                    break;
                  if (tt)
                    return tt.v;
                }
              }
            }
          return g;
        }
      }, {
        key: "addElementByRule",
        value: function(u, g, E, z) {
          var ee = this, ae, Ae;
          if (g.node) {
            if (Ae = this.parser.schema.nodes[g.node], !Ae.isLeaf) {
              var je = this.enter(Ae, g.attrs || null, E, g.preserveWhitespace);
              if (je)
                ae = !0, E = je;
            } else if (!this.insertNode(Ae.create(g.attrs), E, u.nodeName == "BR"))
              this.leafFallback(u, E);
          } else {
            var tt = this.parser.schema.marks[g.mark];
            E = E.concat(tt.create(g.attrs));
          }
          var nt = this.top;
          if (Ae && Ae.isLeaf)
            this.findInside(u);
          else if (z)
            this.addElement(u, E, z);
          else if (g.getContent)
            this.findInside(u), g.getContent(u, this.parser.schema).forEach(function(Ot) {
              return ee.insertNode(Ot, E, !1);
            });
          else {
            var pt = u;
            if (typeof g.contentElement == "string")
              pt = u.querySelector(g.contentElement);
            else if (typeof g.contentElement == "function")
              pt = g.contentElement(u);
            else if (g.contentElement)
              pt = g.contentElement;
            this.findAround(u, pt, !0), this.addAll(pt, E), this.findAround(u, pt, !1);
          }
          if (ae && this.sync(nt))
            this.open--;
        }
      }, {
        key: "addAll",
        value: function(u, g, E, z) {
          var ee = E || 0;
          for (var ae = E ? u.childNodes[E] : u.firstChild, Ae = z == null ? null : u.childNodes[z];ae != Ae; ae = ae.nextSibling, ++ee)
            this.findAtPoint(u, ee), this.addDOM(ae, g);
          this.findAtPoint(u, ee);
        }
      }, {
        key: "findPlace",
        value: function(u, g, E) {
          var z, ee;
          for (var ae = this.open, Ae = 0;ae >= 0; ae--) {
            var je = this.nodes[ae], tt = je.findWrapping(u);
            if (tt && (!z || z.length > tt.length + Ae)) {
              if (z = tt, ee = je, !tt.length)
                break;
            }
            if (je.solid) {
              if (E)
                break;
              Ae += 2;
            }
          }
          if (!z)
            return null;
          this.sync(ee);
          for (var nt = 0;nt < z.length; nt++)
            g = this.enterInner(z[nt], null, g, !1);
          return g;
        }
      }, {
        key: "insertNode",
        value: function(u, g, E) {
          if (u.isInline && this.needsBlock && !this.top.type) {
            var z = this.textblockFromContext();
            if (z)
              g = this.enterInner(z, null, g);
          }
          var ee = this.findPlace(u, g, E);
          if (ee) {
            this.closeExtra();
            var ae = this.top;
            if (ae.match)
              ae.match = ae.match.matchType(u.type);
            var Ae = be.none, je = r(ee.concat(u.marks)), tt;
            try {
              for (je.s();!(tt = je.n()).done; ) {
                var nt = tt.value;
                if (ae.type ? ae.type.allowsMarkType(nt.type) : Ze(nt.type, u.type))
                  Ae = nt.addToSet(Ae);
              }
            } catch (pt) {
              je.e(pt);
            } finally {
              je.f();
            }
            return ae.content.push(u.mark(Ae)), !0;
          }
          return !1;
        }
      }, {
        key: "enter",
        value: function(u, g, E, z) {
          var ee = this.findPlace(u.create(g), E, !1);
          if (ee)
            ee = this.enterInner(u, g, E, !0, z);
          return ee;
        }
      }, {
        key: "enterInner",
        value: function(u, g, E) {
          var z = arguments.length > 3 && arguments[3] !== void 0 ? arguments[3] : !1, ee = arguments.length > 4 ? arguments[4] : void 0;
          this.closeExtra();
          var ae = this.top;
          ae.match = ae.match && ae.match.matchType(u);
          var Ae = M(u, ee, ae.options);
          if (ae.options & A && ae.content.length == 0)
            Ae |= A;
          var je = be.none;
          return E = E.filter(function(tt) {
            if (ae.type ? ae.type.allowsMarkType(tt.type) : Ze(tt.type, u))
              return je = tt.addToSet(je), !1;
            return !0;
          }), this.nodes.push(new T(u, g, je, z, null, Ae)), this.open++, E;
        }
      }, {
        key: "closeExtra",
        value: function() {
          var u = arguments.length > 0 && arguments[0] !== void 0 ? arguments[0] : !1, g = this.nodes.length - 1;
          if (g > this.open) {
            for (;g > this.open; g--)
              this.nodes[g - 1].content.push(this.nodes[g].finish(u));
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
        value: function(u) {
          for (var g = this.open;g >= 0; g--)
            if (this.nodes[g] == u)
              return this.open = g, !0;
            else if (this.localPreserveWS)
              this.nodes[g].options |= U;
          return !1;
        }
      }, {
        key: "currentPos",
        get: function() {
          this.closeExtra();
          var u = 0;
          for (var g = this.open;g >= 0; g--) {
            var E = this.nodes[g].content;
            for (var z = E.length - 1;z >= 0; z--)
              u += E[z].nodeSize;
            if (g)
              u++;
          }
          return u;
        }
      }, {
        key: "findAtPoint",
        value: function(u, g) {
          if (this.find) {
            for (var E = 0;E < this.find.length; E++)
              if (this.find[E].node == u && this.find[E].offset == g)
                this.find[E].pos = this.currentPos;
          }
        }
      }, {
        key: "findInside",
        value: function(u) {
          if (this.find) {
            for (var g = 0;g < this.find.length; g++)
              if (this.find[g].pos == null && u.nodeType == 1 && u.contains(this.find[g].node))
                this.find[g].pos = this.currentPos;
          }
        }
      }, {
        key: "findAround",
        value: function(u, g, E) {
          if (u != g && this.find) {
            for (var z = 0;z < this.find.length; z++)
              if (this.find[z].pos == null && u.nodeType == 1 && u.contains(this.find[z].node)) {
                var ee = g.compareDocumentPosition(this.find[z].node);
                if (ee & (E ? 2 : 4))
                  this.find[z].pos = this.currentPos;
              }
          }
        }
      }, {
        key: "findInText",
        value: function(u) {
          if (this.find) {
            for (var g = 0;g < this.find.length; g++)
              if (this.find[g].node == u)
                this.find[g].pos = this.currentPos - (u.nodeValue.length - this.find[g].offset);
          }
        }
      }, {
        key: "matchesContext",
        value: function(u) {
          var g = this;
          if (u.indexOf("|") > -1)
            return u.split(/\s*\|\s*/).some(this.matchesContext, this);
          var E = u.split("/"), z = this.options.context, ee = !this.isOpen && (!z || z.parent.type == this.nodes[0].type), ae = -(z ? z.depth + 1 : 0) + (ee ? 0 : 1), Ae = function je(tt, nt) {
            for (;tt >= 0; tt--) {
              var pt = E[tt];
              if (pt == "") {
                if (tt == E.length - 1 || tt == 0)
                  continue;
                for (;nt >= ae; nt--)
                  if (je(tt - 1, nt))
                    return !0;
                return !1;
              } else {
                var Ot = nt > 0 || nt == 0 && ee ? g.nodes[nt].type : z && nt >= ae ? z.node(nt - ae).type : null;
                if (!Ot || Ot.name != pt && !Ot.isInGroup(pt))
                  return !1;
                nt--;
              }
            }
            return !0;
          };
          return Ae(E.length - 1, this.open);
        }
      }, {
        key: "textblockFromContext",
        value: function() {
          var u = this.options.context;
          if (u)
            for (var g = u.depth;g >= 0; g--) {
              var E = u.node(g).contentMatchAt(u.indexAfter(g)).defaultType;
              if (E && E.isTextblock && E.defaultAttrs)
                return E;
            }
          for (var z in this.parser.schema.nodes) {
            var ee = this.parser.schema.nodes[z];
            if (ee.isTextblock && ee.defaultAttrs)
              return ee;
          }
        }
      }]), _;
    }();
    function fe(_) {
      for (var x = _.firstChild, u = null;x; x = x.nextSibling) {
        var g = x.nodeType == 1 ? x.nodeName.toLowerCase() : null;
        if (g && mn.hasOwnProperty(g) && u)
          u.appendChild(x), x = u;
        else if (g == "li")
          u = x;
        else if (g)
          u = null;
      }
    }
    function We(_, x) {
      return (_.matches || _.msMatchesSelector || _.webkitMatchesSelector || _.mozMatchesSelector).call(_, x);
    }
    function Ye(_) {
      var x = {};
      for (var u in _)
        x[u] = _[u];
      return x;
    }
    function Ze(_, x) {
      var u = x.schema.nodes, g = function() {
        var ae = u[z];
        if (!ae.allowsMarkType(_))
          return 0;
        var Ae = [], je = function tt(nt) {
          Ae.push(nt);
          for (var pt = 0;pt < nt.edgeCount; pt++) {
            var Ot = nt.edge(pt), { type: Gt, next: cn } = Ot;
            if (Gt == x)
              return !0;
            if (Ae.indexOf(cn) < 0 && tt(cn))
              return !0;
          }
        };
        if (je(ae.contentMatch))
          return {
            v: !0
          };
      }, E;
      for (var z in u) {
        if (E = g(), E === 0)
          continue;
        if (E)
          return E.v;
      }
    }
    var dt = function() {
      function _(x, u) {
        F(this, _), this.nodes = x, this.marks = u;
      }
      return ce(_, [{
        key: "serializeFragment",
        value: function(u) {
          var g = this, E = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : {}, z = arguments.length > 2 ? arguments[2] : void 0;
          if (!z)
            z = ht(E).createDocumentFragment();
          var ee = z, ae = [];
          return u.forEach(function(Ae) {
            if (ae.length || Ae.marks.length) {
              var je = 0, tt = 0;
              while (je < ae.length && tt < Ae.marks.length) {
                var nt = Ae.marks[tt];
                if (!g.marks[nt.type.name]) {
                  tt++;
                  continue;
                }
                if (!nt.eq(ae[je][0]) || nt.type.spec.spanning === !1)
                  break;
                je++, tt++;
              }
              while (je < ae.length)
                ee = ae.pop()[1];
              while (tt < Ae.marks.length) {
                var pt = Ae.marks[tt++], Ot = g.serializeMark(pt, Ae.isInline, E);
                if (Ot)
                  ae.push([pt, ee]), ee.appendChild(Ot.dom), ee = Ot.contentDOM || Ot.dom;
              }
            }
            ee.appendChild(g.serializeNodeInner(Ae, E));
          }), z;
        }
      }, {
        key: "serializeNodeInner",
        value: function(u, g) {
          if (u.isText)
            return ht(g).createTextNode(u.text);
          var E = $t(ht(g), this.nodes[u.type.name](u), null, u.attrs), { dom: z, contentDOM: ee } = E;
          if (ee) {
            if (u.isLeaf)
              throw RangeError("Content hole not allowed in a leaf node spec");
            this.serializeFragment(u.content, g, ee);
          }
          return z;
        }
      }, {
        key: "serializeNode",
        value: function(u) {
          var g = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : {}, E = this.serializeNodeInner(u, g);
          for (var z = u.marks.length - 1;z >= 0; z--) {
            var ee = this.serializeMark(u.marks[z], u.isInline, g);
            if (ee)
              (ee.contentDOM || ee.dom).appendChild(E), E = ee.dom;
          }
          return E;
        }
      }, {
        key: "serializeMark",
        value: function(u, g) {
          var E = arguments.length > 2 && arguments[2] !== void 0 ? arguments[2] : {}, z = this.marks[u.type.name];
          return z && $t(ht(E), z(u, g), null, u.attrs);
        }
      }], [{
        key: "renderSpec",
        value: function(u, g) {
          var E = arguments.length > 2 && arguments[2] !== void 0 ? arguments[2] : null, z = arguments.length > 3 ? arguments[3] : void 0;
          if (typeof g == "string")
            return {
              dom: u.createTextNode(g)
            };
          return $t(u, g, E, z);
        }
      }, {
        key: "fromSchema",
        value: function(u) {
          return u.cached.domSerializer || (u.cached.domSerializer = new _(this.nodesFromSchema(u), this.marksFromSchema(u)));
        }
      }, {
        key: "nodesFromSchema",
        value: function(u) {
          var g = xt(u.nodes);
          if (!g.text)
            g.text = function(E) {
              return E.text;
            };
          return g;
        }
      }, {
        key: "marksFromSchema",
        value: function(u) {
          return xt(u.marks);
        }
      }]), _;
    }();
    function xt(_) {
      var x = {};
      for (var u in _) {
        var g = _[u].spec.toDOM;
        if (g)
          x[u] = g;
      }
      return x;
    }
    function ht(_) {
      return _.document || window.document;
    }
    var At = /* @__PURE__ */ new WeakMap;
    function It(_) {
      var x = At.get(_);
      if (x === void 0)
        At.set(_, x = wt(_));
      return x;
    }
    function wt(_) {
      var x = null;
      function u(g) {
        if (g && q(g) == "object")
          if (Array.isArray(g))
            if (typeof g[0] == "string") {
              if (!x)
                x = [];
              x.push(g);
            } else
              for (var E = 0;E < g.length; E++)
                u(g[E]);
          else
            for (var z in g)
              u(g[z]);
      }
      return u(_), x;
    }
    function $t(_, x, u, g) {
      if (x.nodeType == 1)
        return {
          dom: x
        };
      if (x.dom && x.dom.nodeType == 1)
        return x;
      var E = x[0], z;
      if (typeof E != "string")
        throw RangeError("Invalid array passed to renderSpec");
      if (g && (z = It(g)) && z.indexOf(x) > -1)
        throw RangeError("Using an array from an attribute object as a DOM spec. This may be an attempted cross site scripting attack.");
      var ee = E.indexOf(" ");
      if (ee > 0)
        u = E.slice(0, ee), E = E.slice(ee + 1);
      var ae, Ae = u ? _.createElementNS(u, E) : _.createElement(E), je = x[1], tt = 1;
      if (je && q(je) == "object" && je.nodeType == null && !Array.isArray(je)) {
        tt = 2;
        for (var nt in je)
          if (je[nt] != null) {
            var pt = nt.indexOf(" ");
            if (pt > 0)
              Ae.setAttributeNS(nt.slice(0, pt), nt.slice(pt + 1), je[nt]);
            else if (nt == "style" && Ae.style)
              Ae.style.cssText = je[nt];
            else
              Ae.setAttribute(nt, je[nt]);
          }
      }
      for (var Ot = tt;Ot < x.length; Ot++) {
        var Gt = x[Ot];
        if (Gt === 0) {
          if (Ot < x.length - 1 || Ot > tt)
            throw RangeError("Content hole must be the only child of its parent node");
          return {
            dom: Ae,
            contentDOM: Ae
          };
        } else if (typeof Gt == "string")
          Ae.appendChild(_.createTextNode(Gt));
        else {
          var cn = $t(_, Gt, u, g), { dom: Pn, contentDOM: Qn } = cn;
          if (Ae.appendChild(Pn), Qn) {
            if (ae)
              throw RangeError("Multiple content holes");
            ae = Qn;
          }
        }
      }
      return {
        dom: Ae,
        contentDOM: ae
      };
    }
    t.ContentMatch = Ge, t.DOMParser = Yn, t.DOMSerializer = dt, t.Fragment = K, t.Mark = be, t.MarkType = Ut, t.Node = oe, t.NodeRange = Z, t.NodeType = Qt, t.ReplaceError = Be, t.ResolvedPos = X, t.Schema = pn, t.Slice = Ce;
  };
  Sn["prosemirror-transform"] = function(e, t, n) {
    function r(U) {
      var J = typeof Map === "function" ? /* @__PURE__ */ new Map : void 0;
      return r = function(M) {
        if (M === null || !f(M))
          return M;
        if (typeof M !== "function")
          throw TypeError("Super expression must either be null or a function");
        if (typeof J < "u") {
          if (J.has(M))
            return J.get(M);
          J.set(M, T);
        }
        function T() {
          return i(M, arguments, R(this).constructor);
        }
        return T.prototype = Object.create(M.prototype, { constructor: { value: T, enumerable: !1, writable: !0, configurable: !0 } }), d(T, M);
      }, r(U);
    }
    function i(U, J, A) {
      if (C())
        i = Reflect.construct.bind();
      else
        i = function(T, P, fe) {
          var We = [null];
          We.push.apply(We, P);
          var Ye = Function.bind.apply(T, We), Ze = new Ye;
          if (fe)
            d(Ze, fe.prototype);
          return Ze;
        };
      return i.apply(null, arguments);
    }
    function f(U) {
      try {
        return Function.toString.call(U).indexOf("[native code]") !== -1;
      } catch (J) {
        return typeof U === "function";
      }
    }
    function h(U, J) {
      if (typeof J !== "function" && J !== null)
        throw TypeError("Super expression must either be null or a function");
      if (U.prototype = Object.create(J && J.prototype, { constructor: { value: U, writable: !0, configurable: !0 } }), Object.defineProperty(U, "prototype", { writable: !1 }), J)
        d(U, J);
    }
    function d(U, J) {
      return d = Object.setPrototypeOf ? Object.setPrototypeOf.bind() : function(M, T) {
        return M.__proto__ = T, M;
      }, d(U, J);
    }
    function p(U) {
      var J = C();
      return function() {
        var M = R(U), T;
        if (J) {
          var P = R(this).constructor;
          T = Reflect.construct(M, arguments, P);
        } else
          T = M.apply(this, arguments);
        return v(this, T);
      };
    }
    function v(U, J) {
      if (J && (L(J) === "object" || typeof J === "function"))
        return J;
      else if (J !== void 0)
        throw TypeError("Derived constructors may only return object or undefined");
      return y(U);
    }
    function y(U) {
      if (U === void 0)
        throw ReferenceError("this hasn't been initialised - super() hasn't been called");
      return U;
    }
    function C() {
      if (typeof Reflect > "u" || !Reflect.construct)
        return !1;
      if (Reflect.construct.sham)
        return !1;
      if (typeof Proxy === "function")
        return !0;
      try {
        return Boolean.prototype.valueOf.call(Reflect.construct(Boolean, [], function() {})), !0;
      } catch (U) {
        return !1;
      }
    }
    function R(U) {
      return R = Object.setPrototypeOf ? Object.getPrototypeOf.bind() : function(A) {
        return A.__proto__ || Object.getPrototypeOf(A);
      }, R(U);
    }
    function L(U) {
      return L = typeof Symbol == "function" && typeof Symbol.iterator == "symbol" ? function(J) {
        return typeof J;
      } : function(J) {
        return J && typeof Symbol == "function" && J.constructor === Symbol && J !== Symbol.prototype ? "symbol" : typeof J;
      }, L(U);
    }
    function B(U, J) {
      if (!(U instanceof J))
        throw TypeError("Cannot call a class as a function");
    }
    function Y(U, J) {
      for (var A = 0;A < J.length; A++) {
        var M = J[A];
        if (M.enumerable = M.enumerable || !1, M.configurable = !0, "value" in M)
          M.writable = !0;
        Object.defineProperty(U, V(M.key), M);
      }
    }
    function ue(U, J, A) {
      if (J)
        Y(U.prototype, J);
      if (A)
        Y(U, A);
      return Object.defineProperty(U, "prototype", { writable: !1 }), U;
    }
    function V(U) {
      var J = q(U, "string");
      return L(J) === "symbol" ? J : String(J);
    }
    function q(U, J) {
      if (L(U) !== "object" || U === null)
        return U;
      var A = U[Symbol.toPrimitive];
      if (A !== void 0) {
        var M = A.call(U, J || "default");
        if (L(M) !== "object")
          return M;
        throw TypeError("@@toPrimitive must return a primitive value.");
      }
      return (J === "string" ? String : Number)(U);
    }
    var F = n("prosemirror-model"), Q = 65535, ce = Math.pow(2, 16);
    function pe(U, J) {
      return U + J * ce;
    }
    function Ne(U) {
      return U & Q;
    }
    function et(U) {
      return (U - (U & Q)) / ce;
    }
    var $e = 1, ze = 2, Ve = 4, Oe = 8, K = function() {
      function U(J, A, M) {
        B(this, U), this.pos = J, this.delInfo = A, this.recover = M;
      }
      return ue(U, [{
        key: "deleted",
        get: function() {
          return (this.delInfo & Oe) > 0;
        }
      }, {
        key: "deletedBefore",
        get: function() {
          return (this.delInfo & ($e | Ve)) > 0;
        }
      }, {
        key: "deletedAfter",
        get: function() {
          return (this.delInfo & (ze | Ve)) > 0;
        }
      }, {
        key: "deletedAcross",
        get: function() {
          return (this.delInfo & Ve) > 0;
        }
      }]), U;
    }(), ke = function() {
      function U(J) {
        var A = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : !1;
        if (B(this, U), this.ranges = J, this.inverted = A, !J.length && U.empty)
          return U.empty;
      }
      return ue(U, [{
        key: "recover",
        value: function(A) {
          var M = 0, T = Ne(A);
          if (!this.inverted)
            for (var P = 0;P < T; P++)
              M += this.ranges[P * 3 + 2] - this.ranges[P * 3 + 1];
          return this.ranges[T * 3] + M + et(A);
        }
      }, {
        key: "mapResult",
        value: function(A) {
          var M = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : 1;
          return this._map(A, M, !1);
        }
      }, {
        key: "map",
        value: function(A) {
          var M = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : 1;
          return this._map(A, M, !0);
        }
      }, {
        key: "_map",
        value: function(A, M, T) {
          var P = 0, fe = this.inverted ? 2 : 1, We = this.inverted ? 1 : 2;
          for (var Ye = 0;Ye < this.ranges.length; Ye += 3) {
            var Ze = this.ranges[Ye] - (this.inverted ? P : 0);
            if (Ze > A)
              break;
            var dt = this.ranges[Ye + fe], xt = this.ranges[Ye + We], ht = Ze + dt;
            if (A <= ht) {
              var At = !dt ? M : A == Ze ? -1 : A == ht ? 1 : M, It = Ze + P + (At < 0 ? 0 : xt);
              if (T)
                return It;
              var wt = A == (M < 0 ? Ze : ht) ? null : pe(Ye / 3, A - Ze), $t = 0;
              if (dt) {
                if ($t |= A == Ze ? ze : A == ht ? $e : Ve, M < 0 ? A != Ze : A != ht)
                  $t |= Oe;
              }
              return new K(It, $t, wt);
            }
            P += xt - dt;
          }
          return T ? A + P : new K(A + P, 0, null);
        }
      }, {
        key: "touches",
        value: function(A, M) {
          var T = 0, P = Ne(M), fe = this.inverted ? 2 : 1, We = this.inverted ? 1 : 2;
          for (var Ye = 0;Ye < this.ranges.length; Ye += 3) {
            var Ze = this.ranges[Ye] - (this.inverted ? T : 0);
            if (Ze > A)
              break;
            var dt = this.ranges[Ye + fe], xt = Ze + dt;
            if (A <= xt && Ye == P * 3)
              return !0;
            T += this.ranges[Ye + We] - dt;
          }
          return !1;
        }
      }, {
        key: "forEach",
        value: function(A) {
          var M = this.inverted ? 2 : 1, T = this.inverted ? 1 : 2;
          for (var P = 0, fe = 0;P < this.ranges.length; P += 3) {
            var We = this.ranges[P], Ye = We - (this.inverted ? fe : 0), Ze = We + (this.inverted ? 0 : fe), dt = this.ranges[P + M], xt = this.ranges[P + T];
            A(Ye, Ye + dt, Ze, Ze + xt), fe += xt - dt;
          }
        }
      }, {
        key: "invert",
        value: function() {
          return new U(this.ranges, !this.inverted);
        }
      }, {
        key: "toString",
        value: function() {
          return (this.inverted ? "-" : "") + JSON.stringify(this.ranges);
        }
      }], [{
        key: "offset",
        value: function(A) {
          return A == 0 ? U.empty : new U(A < 0 ? [0, -A, 0] : [0, 0, A]);
        }
      }]), U;
    }();
    ke.empty = new ke([]);
    var de = function() {
      function U(J, A) {
        var M = arguments.length > 2 && arguments[2] !== void 0 ? arguments[2] : 0, T = arguments.length > 3 && arguments[3] !== void 0 ? arguments[3] : J ? J.length : 0;
        B(this, U), this.mirror = A, this.from = M, this.to = T, this._maps = J || [], this.ownData = !(J || A);
      }
      return ue(U, [{
        key: "maps",
        get: function() {
          return this._maps;
        }
      }, {
        key: "slice",
        value: function() {
          var A = arguments.length > 0 && arguments[0] !== void 0 ? arguments[0] : 0, M = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : this.maps.length;
          return new U(this._maps, this.mirror, A, M);
        }
      }, {
        key: "appendMap",
        value: function(A, M) {
          if (!this.ownData)
            this._maps = this._maps.slice(), this.mirror = this.mirror && this.mirror.slice(), this.ownData = !0;
          if (this.to = this._maps.push(A), M != null)
            this.setMirror(this._maps.length - 1, M);
        }
      }, {
        key: "appendMapping",
        value: function(A) {
          for (var M = 0, T = this._maps.length;M < A._maps.length; M++) {
            var P = A.getMirror(M);
            this.appendMap(A._maps[M], P != null && P < M ? T + P : void 0);
          }
        }
      }, {
        key: "getMirror",
        value: function(A) {
          if (this.mirror) {
            for (var M = 0;M < this.mirror.length; M++)
              if (this.mirror[M] == A)
                return this.mirror[M + (M % 2 ? -1 : 1)];
          }
        }
      }, {
        key: "setMirror",
        value: function(A, M) {
          if (!this.mirror)
            this.mirror = [];
          this.mirror.push(A, M);
        }
      }, {
        key: "appendMappingInverted",
        value: function(A) {
          for (var M = A.maps.length - 1, T = this._maps.length + A._maps.length;M >= 0; M--) {
            var P = A.getMirror(M);
            this.appendMap(A._maps[M].invert(), P != null && P > M ? T - P - 1 : void 0);
          }
        }
      }, {
        key: "invert",
        value: function() {
          var A = new U;
          return A.appendMappingInverted(this), A;
        }
      }, {
        key: "map",
        value: function(A) {
          var M = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : 1;
          if (this.mirror)
            return this._map(A, M, !0);
          for (var T = this.from;T < this.to; T++)
            A = this._maps[T].map(A, M);
          return A;
        }
      }, {
        key: "mapResult",
        value: function(A) {
          var M = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : 1;
          return this._map(A, M, !1);
        }
      }, {
        key: "_map",
        value: function(A, M, T) {
          var P = 0;
          for (var fe = this.from;fe < this.to; fe++) {
            var We = this._maps[fe], Ye = We.mapResult(A, M);
            if (Ye.recover != null) {
              var Ze = this.getMirror(fe);
              if (Ze != null && Ze > fe && Ze < this.to) {
                fe = Ze, A = this._maps[Ze].recover(Ye.recover);
                continue;
              }
            }
            P |= Ye.delInfo, A = Ye.pos;
          }
          return T ? A : new K(A, P, null);
        }
      }]), U;
    }(), me = Object.create(null), be = function() {
      function U() {
        B(this, U);
      }
      return ue(U, [{
        key: "getMap",
        value: function() {
          return ke.empty;
        }
      }, {
        key: "merge",
        value: function(A) {
          return null;
        }
      }], [{
        key: "fromJSON",
        value: function(A, M) {
          if (!M || !M.stepType)
            throw RangeError("Invalid input for Step.fromJSON");
          var T = me[M.stepType];
          if (!T)
            throw RangeError("No step type ".concat(M.stepType, " defined"));
          return T.fromJSON(A, M);
        }
      }, {
        key: "jsonID",
        value: function(A, M) {
          if (A in me)
            throw RangeError("Duplicate use of step JSON ID " + A);
          return me[A] = M, M.prototype.jsonID = A, M;
        }
      }]), U;
    }(), Be = function() {
      function U(J, A) {
        B(this, U), this.doc = J, this.failed = A;
      }
      return ue(U, null, [{
        key: "ok",
        value: function(A) {
          return new U(A, null);
        }
      }, {
        key: "fail",
        value: function(A) {
          return new U(null, A);
        }
      }, {
        key: "fromReplace",
        value: function(A, M, T, P) {
          try {
            return U.ok(A.replace(M, T, P));
          } catch (fe) {
            if (fe instanceof F.ReplaceError)
              return U.fail(fe.message);
            throw fe;
          }
        }
      }]), U;
    }();
    function Ce(U, J, A) {
      var M = [];
      for (var T = 0;T < U.childCount; T++) {
        var P = U.child(T);
        if (P.content.size)
          P = P.copy(Ce(P.content, J, P));
        if (P.isInline)
          P = J(P, A, T);
        M.push(P);
      }
      return F.Fragment.fromArray(M);
    }
    var rt = function(U) {
      h(A, U);
      var J = p(A);
      function A(M, T, P) {
        var fe;
        return B(this, A), fe = J.call(this), fe.from = M, fe.to = T, fe.mark = P, fe;
      }
      return ue(A, [{
        key: "apply",
        value: function(T) {
          var P = this, fe = T.slice(this.from, this.to), We = T.resolve(this.from), Ye = We.node(We.sharedDepth(this.to)), Ze = new F.Slice(Ce(fe.content, function(dt, xt) {
            if (!dt.isAtom || !xt.type.allowsMarkType(P.mark.type))
              return dt;
            return dt.mark(P.mark.addToSet(dt.marks));
          }, Ye), fe.openStart, fe.openEnd);
          return Be.fromReplace(T, this.from, this.to, Ze);
        }
      }, {
        key: "invert",
        value: function() {
          return new Ue(this.from, this.to, this.mark);
        }
      }, {
        key: "map",
        value: function(T) {
          var P = T.mapResult(this.from, 1), fe = T.mapResult(this.to, -1);
          if (P.deleted && fe.deleted || P.pos >= fe.pos)
            return null;
          return new A(P.pos, fe.pos, this.mark);
        }
      }, {
        key: "merge",
        value: function(T) {
          if (T instanceof A && T.mark.eq(this.mark) && this.from <= T.to && this.to >= T.from)
            return new A(Math.min(this.from, T.from), Math.max(this.to, T.to), this.mark);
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
        value: function(T, P) {
          if (typeof P.from != "number" || typeof P.to != "number")
            throw RangeError("Invalid input for AddMarkStep.fromJSON");
          return new A(P.from, P.to, T.markFromJSON(P.mark));
        }
      }]), A;
    }(be);
    be.jsonID("addMark", rt);
    var Ue = function(U) {
      h(A, U);
      var J = p(A);
      function A(M, T, P) {
        var fe;
        return B(this, A), fe = J.call(this), fe.from = M, fe.to = T, fe.mark = P, fe;
      }
      return ue(A, [{
        key: "apply",
        value: function(T) {
          var P = this, fe = T.slice(this.from, this.to), We = new F.Slice(Ce(fe.content, function(Ye) {
            return Ye.mark(P.mark.removeFromSet(Ye.marks));
          }, T), fe.openStart, fe.openEnd);
          return Be.fromReplace(T, this.from, this.to, We);
        }
      }, {
        key: "invert",
        value: function() {
          return new rt(this.from, this.to, this.mark);
        }
      }, {
        key: "map",
        value: function(T) {
          var P = T.mapResult(this.from, 1), fe = T.mapResult(this.to, -1);
          if (P.deleted && fe.deleted || P.pos >= fe.pos)
            return null;
          return new A(P.pos, fe.pos, this.mark);
        }
      }, {
        key: "merge",
        value: function(T) {
          if (T instanceof A && T.mark.eq(this.mark) && this.from <= T.to && this.to >= T.from)
            return new A(Math.min(this.from, T.from), Math.max(this.to, T.to), this.mark);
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
        value: function(T, P) {
          if (typeof P.from != "number" || typeof P.to != "number")
            throw RangeError("Invalid input for RemoveMarkStep.fromJSON");
          return new A(P.from, P.to, T.markFromJSON(P.mark));
        }
      }]), A;
    }(be);
    be.jsonID("removeMark", Ue);
    var G = function(U) {
      h(A, U);
      var J = p(A);
      function A(M, T) {
        var P;
        return B(this, A), P = J.call(this), P.pos = M, P.mark = T, P;
      }
      return ue(A, [{
        key: "apply",
        value: function(T) {
          var P = T.nodeAt(this.pos);
          if (!P)
            return Be.fail("No node at mark step's position");
          var fe = P.type.create(P.attrs, null, this.mark.addToSet(P.marks));
          return Be.fromReplace(T, this.pos, this.pos + 1, new F.Slice(F.Fragment.from(fe), 0, P.isLeaf ? 0 : 1));
        }
      }, {
        key: "invert",
        value: function(T) {
          var P = T.nodeAt(this.pos);
          if (P) {
            var fe = this.mark.addToSet(P.marks);
            if (fe.length == P.marks.length) {
              for (var We = 0;We < P.marks.length; We++)
                if (!P.marks[We].isInSet(fe))
                  return new A(this.pos, P.marks[We]);
              return new A(this.pos, this.mark);
            }
          }
          return new Se(this.pos, this.mark);
        }
      }, {
        key: "map",
        value: function(T) {
          var P = T.mapResult(this.pos, 1);
          return P.deletedAfter ? null : new A(P.pos, this.mark);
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
        value: function(T, P) {
          if (typeof P.pos != "number")
            throw RangeError("Invalid input for AddNodeMarkStep.fromJSON");
          return new A(P.pos, T.markFromJSON(P.mark));
        }
      }]), A;
    }(be);
    be.jsonID("addNodeMark", G);
    var Se = function(U) {
      h(A, U);
      var J = p(A);
      function A(M, T) {
        var P;
        return B(this, A), P = J.call(this), P.pos = M, P.mark = T, P;
      }
      return ue(A, [{
        key: "apply",
        value: function(T) {
          var P = T.nodeAt(this.pos);
          if (!P)
            return Be.fail("No node at mark step's position");
          var fe = P.type.create(P.attrs, null, this.mark.removeFromSet(P.marks));
          return Be.fromReplace(T, this.pos, this.pos + 1, new F.Slice(F.Fragment.from(fe), 0, P.isLeaf ? 0 : 1));
        }
      }, {
        key: "invert",
        value: function(T) {
          var P = T.nodeAt(this.pos);
          if (!P || !this.mark.isInSet(P.marks))
            return this;
          return new G(this.pos, this.mark);
        }
      }, {
        key: "map",
        value: function(T) {
          var P = T.mapResult(this.pos, 1);
          return P.deletedAfter ? null : new A(P.pos, this.mark);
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
        value: function(T, P) {
          if (typeof P.pos != "number")
            throw RangeError("Invalid input for RemoveNodeMarkStep.fromJSON");
          return new A(P.pos, T.markFromJSON(P.mark));
        }
      }]), A;
    }(be);
    be.jsonID("removeNodeMark", Se);
    var Me = function(U) {
      h(A, U);
      var J = p(A);
      function A(M, T, P) {
        var fe, We = arguments.length > 3 && arguments[3] !== void 0 ? arguments[3] : !1;
        return B(this, A), fe = J.call(this), fe.from = M, fe.to = T, fe.slice = P, fe.structure = We, fe;
      }
      return ue(A, [{
        key: "apply",
        value: function(T) {
          if (this.structure && He(T, this.from, this.to))
            return Be.fail("Structure replace would overwrite content");
          return Be.fromReplace(T, this.from, this.to, this.slice);
        }
      }, {
        key: "getMap",
        value: function() {
          return new ke([this.from, this.to - this.from, this.slice.size]);
        }
      }, {
        key: "invert",
        value: function(T) {
          return new A(this.from, this.from + this.slice.size, T.slice(this.from, this.to));
        }
      }, {
        key: "map",
        value: function(T) {
          var P = T.mapResult(this.to, -1), fe = this.from == this.to && A.MAP_BIAS < 0 ? P : T.mapResult(this.from, 1);
          if (fe.deletedAcross && P.deletedAcross)
            return null;
          return new A(fe.pos, Math.max(fe.pos, P.pos), this.slice, this.structure);
        }
      }, {
        key: "merge",
        value: function(T) {
          if (!(T instanceof A) || T.structure || this.structure)
            return null;
          if (this.from + this.slice.size == T.from && !this.slice.openEnd && !T.slice.openStart) {
            var P = this.slice.size + T.slice.size == 0 ? F.Slice.empty : new F.Slice(this.slice.content.append(T.slice.content), this.slice.openStart, T.slice.openEnd);
            return new A(this.from, this.to + (T.to - T.from), P, this.structure);
          } else if (T.to == this.from && !this.slice.openStart && !T.slice.openEnd) {
            var fe = this.slice.size + T.slice.size == 0 ? F.Slice.empty : new F.Slice(T.slice.content.append(this.slice.content), T.slice.openStart, this.slice.openEnd);
            return new A(T.from, this.to, fe, this.structure);
          } else
            return null;
        }
      }, {
        key: "toJSON",
        value: function() {
          var T = {
            stepType: "replace",
            from: this.from,
            to: this.to
          };
          if (this.slice.size)
            T.slice = this.slice.toJSON();
          if (this.structure)
            T.structure = !0;
          return T;
        }
      }], [{
        key: "fromJSON",
        value: function(T, P) {
          if (typeof P.from != "number" || typeof P.to != "number")
            throw RangeError("Invalid input for ReplaceStep.fromJSON");
          return new A(P.from, P.to, F.Slice.fromJSON(T, P.slice), !!P.structure);
        }
      }]), A;
    }(be);
    Me.MAP_BIAS = 1, be.jsonID("replace", Me);
    var Re = function(U) {
      h(A, U);
      var J = p(A);
      function A(M, T, P, fe, We, Ye) {
        var Ze, dt = arguments.length > 6 && arguments[6] !== void 0 ? arguments[6] : !1;
        return B(this, A), Ze = J.call(this), Ze.from = M, Ze.to = T, Ze.gapFrom = P, Ze.gapTo = fe, Ze.slice = We, Ze.insert = Ye, Ze.structure = dt, Ze;
      }
      return ue(A, [{
        key: "apply",
        value: function(T) {
          if (this.structure && (He(T, this.from, this.gapFrom) || He(T, this.gapTo, this.to)))
            return Be.fail("Structure gap-replace would overwrite content");
          var P = T.slice(this.gapFrom, this.gapTo);
          if (P.openStart || P.openEnd)
            return Be.fail("Gap is not a flat range");
          var fe = this.slice.insertAt(this.insert, P.content);
          if (!fe)
            return Be.fail("Content does not fit in gap");
          return Be.fromReplace(T, this.from, this.to, fe);
        }
      }, {
        key: "getMap",
        value: function() {
          return new ke([this.from, this.gapFrom - this.from, this.insert, this.gapTo, this.to - this.gapTo, this.slice.size - this.insert]);
        }
      }, {
        key: "invert",
        value: function(T) {
          var P = this.gapTo - this.gapFrom;
          return new A(this.from, this.from + this.slice.size + P, this.from + this.insert, this.from + this.insert + P, T.slice(this.from, this.to).removeBetween(this.gapFrom - this.from, this.gapTo - this.from), this.gapFrom - this.from, this.structure);
        }
      }, {
        key: "map",
        value: function(T) {
          var P = T.mapResult(this.from, 1), fe = T.mapResult(this.to, -1), We = this.from == this.gapFrom ? P.pos : T.map(this.gapFrom, -1), Ye = this.to == this.gapTo ? fe.pos : T.map(this.gapTo, 1);
          if (P.deletedAcross && fe.deletedAcross || We < P.pos || Ye > fe.pos)
            return null;
          return new A(P.pos, fe.pos, We, Ye, this.slice, this.insert, this.structure);
        }
      }, {
        key: "toJSON",
        value: function() {
          var T = {
            stepType: "replaceAround",
            from: this.from,
            to: this.to,
            gapFrom: this.gapFrom,
            gapTo: this.gapTo,
            insert: this.insert
          };
          if (this.slice.size)
            T.slice = this.slice.toJSON();
          if (this.structure)
            T.structure = !0;
          return T;
        }
      }], [{
        key: "fromJSON",
        value: function(T, P) {
          if (typeof P.from != "number" || typeof P.to != "number" || typeof P.gapFrom != "number" || typeof P.gapTo != "number" || typeof P.insert != "number")
            throw RangeError("Invalid input for ReplaceAroundStep.fromJSON");
          return new A(P.from, P.to, P.gapFrom, P.gapTo, F.Slice.fromJSON(T, P.slice), P.insert, !!P.structure);
        }
      }]), A;
    }(be);
    be.jsonID("replaceAround", Re);
    function He(U, J, A) {
      var M = U.resolve(J), T = A - J, P = M.depth;
      while (T > 0 && P > 0 && M.indexAfter(P) == M.node(P).childCount)
        P--, T--;
      if (T > 0) {
        var fe = M.node(P).maybeChild(M.indexAfter(P));
        while (T > 0) {
          if (!fe || fe.isLeaf)
            return !0;
          fe = fe.firstChild, T--;
        }
      }
      return !1;
    }
    function Ke(U, J, A, M) {
      var T = [], P = [], fe, We;
      U.doc.nodesBetween(J, A, function(Ye, Ze, dt) {
        if (!Ye.isInline)
          return;
        var xt = Ye.marks;
        if (!M.isInSet(xt) && dt.type.allowsMarkType(M.type)) {
          var ht = Math.max(Ze, J), At = Math.min(Ze + Ye.nodeSize, A), It = M.addToSet(xt);
          for (var wt = 0;wt < xt.length; wt++)
            if (!xt[wt].isInSet(It))
              if (fe && fe.to == ht && fe.mark.eq(xt[wt]))
                fe.to = At;
              else
                T.push(fe = new Ue(ht, At, xt[wt]));
          if (We && We.to == ht)
            We.to = At;
          else
            P.push(We = new rt(ht, At, M));
        }
      }), T.forEach(function(Ye) {
        return U.step(Ye);
      }), P.forEach(function(Ye) {
        return U.step(Ye);
      });
    }
    function ot(U, J, A, M) {
      var T = [], P = 0;
      U.doc.nodesBetween(J, A, function(fe, We) {
        if (!fe.isInline)
          return;
        P++;
        var Ye = null;
        if (M instanceof F.MarkType) {
          var Ze = fe.marks, dt;
          while (dt = M.isInSet(Ze))
            (Ye || (Ye = [])).push(dt), Ze = dt.removeFromSet(Ze);
        } else if (M) {
          if (M.isInSet(fe.marks))
            Ye = [M];
        } else
          Ye = fe.marks;
        if (Ye && Ye.length) {
          var xt = Math.min(We + fe.nodeSize, A);
          for (var ht = 0;ht < Ye.length; ht++) {
            var At = Ye[ht], It = void 0;
            for (var wt = 0;wt < T.length; wt++) {
              var $t = T[wt];
              if ($t.step == P - 1 && At.eq(T[wt].style))
                It = $t;
            }
            if (It)
              It.to = xt, It.step = P;
            else
              T.push({
                style: At,
                from: Math.max(We, J),
                to: xt,
                step: P
              });
          }
        }
      }), T.forEach(function(fe) {
        return U.step(new Ue(fe.from, fe.to, fe.style));
      });
    }
    function ye(U, J, A) {
      var M = arguments.length > 3 && arguments[3] !== void 0 ? arguments[3] : A.contentMatch, T = arguments.length > 4 && arguments[4] !== void 0 ? arguments[4] : !0, P = U.doc.nodeAt(J), fe = [], We = J + 1;
      for (var Ye = 0;Ye < P.childCount; Ye++) {
        var Ze = P.child(Ye), dt = We + Ze.nodeSize, xt = M.matchType(Ze.type);
        if (!xt)
          fe.push(new Me(We, dt, F.Slice.empty));
        else {
          M = xt;
          for (var ht = 0;ht < Ze.marks.length; ht++)
            if (!A.allowsMarkType(Ze.marks[ht].type))
              U.step(new Ue(We, dt, Ze.marks[ht]));
          if (T && Ze.isText && A.whitespace != "pre") {
            var At = void 0, It = /\r?\n|\r/g, wt = void 0;
            while (At = It.exec(Ze.text)) {
              if (!wt)
                wt = new F.Slice(F.Fragment.from(A.schema.text(" ", A.allowedMarks(Ze.marks))), 0, 0);
              fe.push(new Me(We + At.index, We + At.index + At[0].length, wt));
            }
          }
        }
        We = dt;
      }
      if (!M.validEnd) {
        var $t = M.fillBefore(F.Fragment.empty, !0);
        U.replace(We, We, new F.Slice($t, 0, 0));
      }
      for (var _ = fe.length - 1;_ >= 0; _--)
        U.step(fe[_]);
    }
    function Fe(U, J, A) {
      return (J == 0 || U.canReplace(J, U.childCount)) && (A == U.childCount || U.canReplace(0, A));
    }
    function ge(U) {
      var J = U.parent, A = J.content.cutByIndex(U.startIndex, U.endIndex);
      for (var M = U.depth, T = 0, P = 0;; --M) {
        var fe = U.$from.node(M), We = U.$from.index(M) + T, Ye = U.$to.indexAfter(M) - P;
        if (M < U.depth && fe.canReplace(We, Ye, A))
          return M;
        if (M == 0 || fe.type.spec.isolating || !Fe(fe, We, Ye))
          break;
        if (We)
          T = 1;
        if (Ye < fe.childCount)
          P = 1;
      }
      return null;
    }
    function X(U, J, A) {
      var { $from: M, $to: T, depth: P } = J, fe = M.before(P + 1), We = T.after(P + 1), Ye = fe, Ze = We, dt = F.Fragment.empty, xt = 0;
      for (var ht = P, At = !1;ht > A; ht--)
        if (At || M.index(ht) > 0)
          At = !0, dt = F.Fragment.from(M.node(ht).copy(dt)), xt++;
        else
          Ye--;
      var It = F.Fragment.empty, wt = 0;
      for (var $t = P, _ = !1;$t > A; $t--)
        if (_ || T.after($t + 1) < T.end($t))
          _ = !0, It = F.Fragment.from(T.node($t).copy(It)), wt++;
        else
          Ze++;
      U.step(new Re(Ye, Ze, fe, We, new F.Slice(dt.append(It), xt, wt), dt.size - xt, !0));
    }
    function re(U, J) {
      var A = arguments.length > 2 && arguments[2] !== void 0 ? arguments[2] : null, M = arguments.length > 3 && arguments[3] !== void 0 ? arguments[3] : U, T = ne(U, J), P = T && Z(M, J);
      if (!P)
        return null;
      return T.map(se).concat({
        type: J,
        attrs: A
      }).concat(P.map(se));
    }
    function se(U) {
      return {
        type: U,
        attrs: null
      };
    }
    function ne(U, J) {
      var { parent: A, startIndex: M, endIndex: T } = U, P = A.contentMatchAt(M).findWrapping(J);
      if (!P)
        return null;
      var fe = P.length ? P[0] : J;
      return A.canReplaceWith(M, T, fe) ? P : null;
    }
    function Z(U, J) {
      var { parent: A, startIndex: M, endIndex: T } = U, P = A.child(M), fe = J.contentMatch.findWrapping(P.type);
      if (!fe)
        return null;
      var We = fe.length ? fe[fe.length - 1] : J, Ye = We.contentMatch;
      for (var Ze = M;Ye && Ze < T; Ze++)
        Ye = Ye.matchType(A.child(Ze).type);
      if (!Ye || !Ye.validEnd)
        return null;
      return fe;
    }
    function j(U, J, A) {
      var M = F.Fragment.empty;
      for (var T = A.length - 1;T >= 0; T--) {
        if (M.size) {
          var P = A[T].type.contentMatch.matchFragment(M);
          if (!P || !P.validEnd)
            throw RangeError("Wrapper type given to Transform.wrap does not form valid content of its parent wrapper");
        }
        M = F.Fragment.from(A[T].type.create(A[T].attrs, M));
      }
      var { start: fe, end: We } = J;
      U.step(new Re(fe, We, fe, We, new F.Slice(M, 0, 0), A.length, !0));
    }
    function oe(U, J, A, M, T) {
      if (!M.isTextblock)
        throw RangeError("Type given to setBlockType should be a textblock");
      var P = U.steps.length;
      U.doc.nodesBetween(J, A, function(fe, We) {
        var Ye = typeof T == "function" ? T(fe) : T;
        if (fe.isTextblock && !fe.hasMarkup(M, Ye) && Te(U.doc, U.mapping.slice(P).map(We), M)) {
          var Ze = null;
          if (M.schema.linebreakReplacement) {
            var dt = M.whitespace == "pre", xt = !!M.contentMatch.matchType(M.schema.linebreakReplacement);
            if (dt && !xt)
              Ze = !1;
            else if (!dt && xt)
              Ze = !0;
          }
          if (Ze === !1)
            Le(U, fe, We, P);
          ye(U, U.mapping.slice(P).map(We, 1), M, void 0, Ze === null);
          var ht = U.mapping.slice(P), At = ht.map(We, 1), It = ht.map(We + fe.nodeSize, 1);
          if (U.step(new Re(At, It, At + 1, It - 1, new F.Slice(F.Fragment.from(M.create(Ye, null, fe.marks)), 0, 0), 1, !0)), Ze === !0)
            Pe(U, fe, We, P);
          return !1;
        }
      });
    }
    function Pe(U, J, A, M) {
      J.forEach(function(T, P) {
        if (T.isText) {
          var fe, We = /\r?\n|\r/g;
          while (fe = We.exec(T.text)) {
            var Ye = U.mapping.slice(M).map(A + 1 + P + fe.index);
            U.replaceWith(Ye, Ye + 1, J.type.schema.linebreakReplacement.create());
          }
        }
      });
    }
    function Le(U, J, A, M) {
      J.forEach(function(T, P) {
        if (T.type == T.type.schema.linebreakReplacement) {
          var fe = U.mapping.slice(M).map(A + 1 + P);
          U.replaceWith(fe, fe + 1, J.type.schema.text(`
`));
        }
      });
    }
    function Te(U, J, A) {
      var M = U.resolve(J), T = M.index();
      return M.parent.canReplaceWith(T, T + 1, A);
    }
    function Ge(U, J, A, M, T) {
      var P = U.doc.nodeAt(J);
      if (!P)
        throw RangeError("No node at given position");
      if (!A)
        A = P.type;
      var fe = A.create(M, null, T || P.marks);
      if (P.isLeaf)
        return U.replaceWith(J, J + P.nodeSize, fe);
      if (!A.validContent(P.content))
        throw RangeError("Invalid content for node type " + A.name);
      U.step(new Re(J, J + P.nodeSize, J + 1, J + P.nodeSize - 1, new F.Slice(F.Fragment.from(fe), 0, 0), 1, !0));
    }
    function st(U, J) {
      var A = arguments.length > 2 && arguments[2] !== void 0 ? arguments[2] : 1, M = arguments.length > 3 ? arguments[3] : void 0, T = U.resolve(J), P = T.depth - A, fe = M && M[M.length - 1] || T.parent;
      if (P < 0 || T.parent.type.spec.isolating || !T.parent.canReplace(T.index(), T.parent.childCount) || !fe.type.validContent(T.parent.content.cutByIndex(T.index(), T.parent.childCount)))
        return !1;
      for (var We = T.depth - 1, Ye = A - 2;We > P; We--, Ye--) {
        var Ze = T.node(We), dt = T.index(We);
        if (Ze.type.spec.isolating)
          return !1;
        var xt = Ze.content.cutByIndex(dt, Ze.childCount), ht = M && M[Ye + 1];
        if (ht)
          xt = xt.replaceChild(0, ht.type.create(ht.attrs));
        var At = M && M[Ye] || Ze;
        if (!Ze.canReplace(dt + 1, Ze.childCount) || !At.type.validContent(xt))
          return !1;
      }
      var It = T.indexAfter(P), wt = M && M[0];
      return T.node(P).canReplaceWith(It, It, wt ? wt.type : T.node(P + 1).type);
    }
    function it(U, J) {
      var A = arguments.length > 2 && arguments[2] !== void 0 ? arguments[2] : 1, M = arguments.length > 3 ? arguments[3] : void 0, T = U.doc.resolve(J), P = F.Fragment.empty, fe = F.Fragment.empty;
      for (var We = T.depth, Ye = T.depth - A, Ze = A - 1;We > Ye; We--, Ze--) {
        P = F.Fragment.from(T.node(We).copy(P));
        var dt = M && M[Ze];
        fe = F.Fragment.from(dt ? dt.type.create(dt.attrs, fe) : T.node(We).copy(fe));
      }
      U.step(new Me(J, J, new F.Slice(P.append(fe), A, A), !0));
    }
    function Mt(U, J) {
      var A = U.resolve(J), M = A.index();
      return Et(A.nodeBefore, A.nodeAfter) && A.parent.canReplace(M, M + 1);
    }
    function gt(U, J) {
      if (!J.content.size)
        U.type.compatibleContent(J.type);
      var A = U.contentMatchAt(U.childCount), M = U.type.schema.linebreakReplacement;
      for (var T = 0;T < J.childCount; T++) {
        var P = J.child(T), fe = P.type == M ? U.type.schema.nodes.text : P.type;
        if (A = A.matchType(fe), !A)
          return !1;
        if (!U.type.allowsMarks(P.marks))
          return !1;
      }
      return A.validEnd;
    }
    function Et(U, J) {
      return !!(U && J && !U.isLeaf && gt(U, J));
    }
    function De(U, J) {
      var A = arguments.length > 2 && arguments[2] !== void 0 ? arguments[2] : -1, M = U.resolve(J);
      for (var T = M.depth;; T--) {
        var P = void 0, fe = void 0, We = M.index(T);
        if (T == M.depth)
          P = M.nodeBefore, fe = M.nodeAfter;
        else if (A > 0)
          P = M.node(T + 1), We++, fe = M.node(T).maybeChild(We);
        else
          P = M.node(T).maybeChild(We - 1), fe = M.node(T + 1);
        if (P && !P.isTextblock && Et(P, fe) && M.node(T).canReplace(We, We + 1))
          return J;
        if (T == 0)
          break;
        J = A < 0 ? M.before(T) : M.after(T);
      }
    }
    function Ee(U, J, A) {
      var M = null, T = U.doc.type.schema.linebreakReplacement, P = U.doc.resolve(J - A), fe = P.node().type;
      if (T && fe.inlineContent) {
        var We = fe.whitespace == "pre", Ye = !!fe.contentMatch.matchType(T);
        if (We && !Ye)
          M = !1;
        else if (!We && Ye)
          M = !0;
      }
      var Ze = U.steps.length;
      if (M === !1) {
        var dt = U.doc.resolve(J + A);
        Le(U, dt.node(), dt.before(), Ze);
      }
      if (fe.inlineContent)
        ye(U, J + A - 1, fe, P.node().contentMatchAt(P.index()), M == null);
      var xt = U.mapping.slice(Ze), ht = xt.map(J - A);
      if (U.step(new Me(ht, xt.map(J + A, -1), F.Slice.empty, !0)), M === !0) {
        var At = U.doc.resolve(ht);
        Pe(U, At.node(), At.before(), U.steps.length);
      }
      return U;
    }
    function Xe(U, J, A) {
      var M = U.resolve(J);
      if (M.parent.canReplaceWith(M.index(), M.index(), A))
        return J;
      if (M.parentOffset == 0)
        for (var T = M.depth - 1;T >= 0; T--) {
          var P = M.index(T);
          if (M.node(T).canReplaceWith(P, P, A))
            return M.before(T + 1);
          if (P > 0)
            return null;
        }
      if (M.parentOffset == M.parent.content.size)
        for (var fe = M.depth - 1;fe >= 0; fe--) {
          var We = M.indexAfter(fe);
          if (M.node(fe).canReplaceWith(We, We, A))
            return M.after(fe + 1);
          if (We < M.node(fe).childCount)
            return null;
        }
      return null;
    }
    function Nt(U, J, A) {
      var M = U.resolve(J);
      if (!A.content.size)
        return J;
      var T = A.content;
      for (var P = 0;P < A.openStart; P++)
        T = T.firstChild.content;
      for (var fe = 1;fe <= (A.openStart == 0 && A.size ? 2 : 1); fe++)
        for (var We = M.depth;We >= 0; We--) {
          var Ye = We == M.depth ? 0 : M.pos <= (M.start(We + 1) + M.end(We + 1)) / 2 ? -1 : 1, Ze = M.index(We) + (Ye > 0 ? 1 : 0), dt = M.node(We), xt = !1;
          if (fe == 1)
            xt = dt.canReplace(Ze, Ze, T);
          else {
            var ht = dt.contentMatchAt(Ze).findWrapping(T.firstChild.type);
            xt = ht && dt.canReplaceWith(Ze, Ze, ht[0]);
          }
          if (xt)
            return Ye == 0 ? M.pos : Ye < 0 ? M.before(We + 1) : M.after(We + 1);
        }
      return null;
    }
    function kt(U, J) {
      var A = arguments.length > 2 && arguments[2] !== void 0 ? arguments[2] : J, M = arguments.length > 3 && arguments[3] !== void 0 ? arguments[3] : F.Slice.empty;
      if (J == A && !M.size)
        return null;
      var T = U.resolve(J), P = U.resolve(A);
      if (bt(T, P, M))
        return new Me(J, A, M);
      return new Bt(T, P, M).fit();
    }
    function bt(U, J, A) {
      return !A.openStart && !A.openEnd && U.start() == J.start() && U.parent.canReplace(U.index(), J.index(), A.content);
    }
    var Bt = function() {
      function U(J, A, M) {
        B(this, U), this.$from = J, this.$to = A, this.unplaced = M, this.frontier = [], this.placed = F.Fragment.empty;
        for (var T = 0;T <= J.depth; T++) {
          var P = J.node(T);
          this.frontier.push({
            type: P.type,
            match: P.contentMatchAt(J.indexAfter(T))
          });
        }
        for (var fe = J.depth;fe > 0; fe--)
          this.placed = F.Fragment.from(J.node(fe).copy(this.placed));
      }
      return ue(U, [{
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
          var M = this.mustMoveInline(), T = this.placed.size - this.depth - this.$from.depth, P = this.$from, fe = this.close(M < 0 ? this.$to : P.doc.resolve(M));
          if (!fe)
            return null;
          var We = this.placed, Ye = P.depth, Ze = fe.depth;
          while (Ye && Ze && We.childCount == 1)
            We = We.firstChild.content, Ye--, Ze--;
          var dt = new F.Slice(We, Ye, Ze);
          if (M > -1)
            return new Re(P.pos, M, this.$to.pos, this.$to.end(), dt, T);
          if (dt.size || P.pos != this.$to.pos)
            return new Me(P.pos, fe.pos, dt);
          return null;
        }
      }, {
        key: "findFittable",
        value: function() {
          var A = this.unplaced.openStart;
          for (var M = this.unplaced.content, T = 0, P = this.unplaced.openEnd;T < A; T++) {
            var fe = M.firstChild;
            if (M.childCount > 1)
              P = 0;
            if (fe.type.spec.isolating && P <= T) {
              A = T;
              break;
            }
            M = fe.content;
          }
          for (var We = 1;We <= 2; We++)
            for (var Ye = We == 1 ? A : this.unplaced.openStart;Ye >= 0; Ye--) {
              var Ze = void 0, dt = null;
              if (Ye)
                dt = jt(this.unplaced.content, Ye - 1).firstChild, Ze = dt.content;
              else
                Ze = this.unplaced.content;
              var xt = Ze.firstChild;
              for (var ht = this.depth;ht >= 0; ht--) {
                var At = this.frontier[ht], { type: It, match: wt } = At, $t = void 0, _ = null;
                if (We == 1 && (xt ? wt.matchType(xt.type) || (_ = wt.fillBefore(F.Fragment.from(xt), !1)) : dt && It.compatibleContent(dt.type)))
                  return {
                    sliceDepth: Ye,
                    frontierDepth: ht,
                    parent: dt,
                    inject: _
                  };
                else if (We == 2 && xt && ($t = wt.findWrapping(xt.type)))
                  return {
                    sliceDepth: Ye,
                    frontierDepth: ht,
                    parent: dt,
                    wrap: $t
                  };
                if (dt && wt.matchType(dt.type))
                  break;
              }
            }
        }
      }, {
        key: "openMore",
        value: function() {
          var A = this.unplaced, { content: M, openStart: T, openEnd: P } = A;
          if (Ut(M, -1) <= T)
            return !1;
          if (this.unplaced.size > 1 && Ut(M, 1) > P)
            P++;
          return this.unplaced = new F.Slice(M, T + 1, P), !0;
        }
      }, {
        key: "dropNode",
        value: function() {
          var A = this.unplaced, { content: M, openStart: T, openEnd: P } = A, fe = jt(M, T);
          if (fe.childCount <= 1 && T > 0) {
            var We = M.size - T <= T + fe.size;
            this.unplaced = new F.Slice(Ct(M, T - 1, 1), T - 1, We ? T - 1 : P);
          } else
            this.unplaced = new F.Slice(Ct(M, T, 1), T, P);
        }
      }, {
        key: "placeNodes",
        value: function(A) {
          var { sliceDepth: M, frontierDepth: T, parent: P, inject: fe, wrap: We } = A;
          while (this.depth > T)
            this.closeFrontierNode();
          if (We)
            for (var Ye = 0;Ye < We.length; Ye++)
              this.openFrontierNode(We[Ye]);
          var Ze = this.unplaced, dt = P ? P.content : Ze.content, xt = Ze.openStart - M, ht = 0, At = [], It = this.frontier[T], { match: wt, type: $t } = It;
          if (fe) {
            for (var _ = 0;_ < fe.childCount; _++)
              At.push(fe.child(_));
            wt = wt.matchFragment(fe);
          }
          var x = dt.size + M - (Ze.content.size - Ze.openEnd);
          while (ht < dt.childCount) {
            var u = dt.child(ht), g = wt.matchType(u.type);
            if (!g)
              break;
            if (ht++, ht > 1 || xt == 0 || u.content.size)
              wt = g, At.push(Ht(u.mark($t.allowedMarks(u.marks)), ht == 1 ? xt : 0, ht == dt.childCount ? x : -1));
          }
          var E = ht == dt.childCount;
          if (!E)
            x = -1;
          if (this.placed = Jt(this.placed, T, F.Fragment.from(At)), this.frontier[T].match = wt, E && x < 0 && P && P.type == this.frontier[this.depth].type && this.frontier.length > 1)
            this.closeFrontierNode();
          for (var z = 0, ee = dt;z < x; z++) {
            var ae = ee.lastChild;
            this.frontier.push({
              type: ae.type,
              match: ae.contentMatchAt(ae.childCount)
            }), ee = ae.content;
          }
          this.unplaced = !E ? new F.Slice(Ct(Ze.content, M, ht), Ze.openStart, Ze.openEnd) : M == 0 ? F.Slice.empty : new F.Slice(Ct(Ze.content, M - 1, 1), M - 1, x < 0 ? Ze.openEnd : M - 1);
        }
      }, {
        key: "mustMoveInline",
        value: function() {
          if (!this.$to.parent.isTextblock)
            return -1;
          var A = this.frontier[this.depth], M;
          if (!A.type.isTextblock || !Qt(this.$to, this.$to.depth, A.type, A.match, !1) || this.$to.depth == this.depth && (M = this.findCloseLevel(this.$to)) && M.depth == this.depth)
            return -1;
          var T = this.$to.depth, P = this.$to.after(T);
          while (T > 1 && P == this.$to.end(--T))
            ++P;
          return P;
        }
      }, {
        key: "findCloseLevel",
        value: function(A) {
          e:
            for (var M = Math.min(this.depth, A.depth);M >= 0; M--) {
              var T = this.frontier[M], { match: P, type: fe } = T, We = M < A.depth && A.end(M + 1) == A.pos + (A.depth - (M + 1)), Ye = Qt(A, M, fe, P, We);
              if (!Ye)
                continue;
              for (var Ze = M - 1;Ze >= 0; Ze--) {
                var dt = this.frontier[Ze], { match: xt, type: ht } = dt, At = Qt(A, Ze, ht, xt, !0);
                if (!At || At.childCount)
                  continue e;
              }
              return {
                depth: M,
                fit: Ye,
                move: We ? A.doc.resolve(A.after(M + 1)) : A
              };
            }
        }
      }, {
        key: "close",
        value: function(A) {
          var M = this.findCloseLevel(A);
          if (!M)
            return null;
          while (this.depth > M.depth)
            this.closeFrontierNode();
          if (M.fit.childCount)
            this.placed = Jt(this.placed, M.depth, M.fit);
          A = M.move;
          for (var T = M.depth + 1;T <= A.depth; T++) {
            var P = A.node(T), fe = P.type.contentMatch.fillBefore(P.content, !0, A.index(T));
            this.openFrontierNode(P.type, P.attrs, fe);
          }
          return A;
        }
      }, {
        key: "openFrontierNode",
        value: function(A) {
          var M = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : null, T = arguments.length > 2 ? arguments[2] : void 0, P = this.frontier[this.depth];
          P.match = P.match.matchType(A), this.placed = Jt(this.placed, this.depth, F.Fragment.from(A.create(M, T))), this.frontier.push({
            type: A,
            match: A.contentMatch
          });
        }
      }, {
        key: "closeFrontierNode",
        value: function() {
          var A = this.frontier.pop(), M = A.match.fillBefore(F.Fragment.empty, !0);
          if (M.childCount)
            this.placed = Jt(this.placed, this.frontier.length, M);
        }
      }]), U;
    }();
    function Ct(U, J, A) {
      if (J == 0)
        return U.cutByIndex(A, U.childCount);
      return U.replaceChild(0, U.firstChild.copy(Ct(U.firstChild.content, J - 1, A)));
    }
    function Jt(U, J, A) {
      if (J == 0)
        return U.append(A);
      return U.replaceChild(U.childCount - 1, U.lastChild.copy(Jt(U.lastChild.content, J - 1, A)));
    }
    function jt(U, J) {
      for (var A = 0;A < J; A++)
        U = U.firstChild.content;
      return U;
    }
    function Ht(U, J, A) {
      if (J <= 0)
        return U;
      var M = U.content;
      if (J > 1)
        M = M.replaceChild(0, Ht(M.firstChild, J - 1, M.childCount == 1 ? A - 1 : 0));
      if (J > 0) {
        if (M = U.type.contentMatch.fillBefore(M).append(M), A <= 0)
          M = M.append(U.type.contentMatch.matchFragment(M).fillBefore(F.Fragment.empty, !0));
      }
      return U.copy(M);
    }
    function Qt(U, J, A, M, T) {
      var P = U.node(J), fe = T ? U.indexAfter(J) : U.index(J);
      if (fe == P.childCount && !A.compatibleContent(P.type))
        return null;
      var We = M.fillBefore(P.content, !0, fe);
      return We && !Dt(A, P.content, fe) ? We : null;
    }
    function Dt(U, J, A) {
      for (var M = A;M < J.childCount; M++)
        if (!U.allowsMarks(J.child(M).marks))
          return !0;
      return !1;
    }
    function Rt(U) {
      return U.spec.defining || U.spec.definingForContent;
    }
    function Ut(U, J) {
      for (var A = 0;; A++) {
        var M = J < 0 ? U.firstChild : U.lastChild;
        if (!M || M.isAtom)
          return A;
        U = M.content;
      }
    }
    function pn(U, J, A, M) {
      if (!M.size)
        return U.deleteRange(J, A);
      var T = U.doc.resolve(J), P = U.doc.resolve(A);
      if (bt(T, P, M))
        return U.step(new Me(J, A, M));
      var fe = Yn(T, P);
      if (fe[fe.length - 1] == 0)
        fe.pop();
      var We = -(T.depth + 1);
      fe.unshift(We);
      for (var Ye = T.depth, Ze = T.pos - 1;Ye > 0; Ye--, Ze--) {
        var dt = T.node(Ye).type.spec;
        if (dt.defining || dt.definingAsContext || dt.isolating)
          break;
        if (fe.indexOf(Ye) > -1)
          We = Ye;
        else if (T.before(Ye) == Ze)
          fe.splice(1, 0, -Ye);
      }
      var xt = fe.indexOf(We), ht = [], At = M.openStart;
      for (var It = M.content, wt = 0;; wt++) {
        var $t = It.firstChild;
        if (ht.push($t), wt == M.openStart)
          break;
        It = $t.content;
      }
      for (var _ = At - 1;_ >= 0; _--) {
        var x = ht[_], u = Rt(x.type);
        if (u && !x.sameMarkup(T.node(Math.abs(We) - 1)))
          At = _;
        else if (u || !x.type.isTextblock)
          break;
      }
      for (var g = M.openStart;g >= 0; g--) {
        var E = (g + At + 1) % (M.openStart + 1), z = ht[E];
        if (!z)
          continue;
        for (var ee = 0;ee < fe.length; ee++) {
          var ae = fe[(ee + xt) % fe.length], Ae = !0;
          if (ae < 0)
            Ae = !1, ae = -ae;
          var je = T.node(ae - 1), tt = T.index(ae - 1);
          if (je.canReplaceWith(tt, tt, z.type, z.marks))
            return U.replace(T.before(ae), Ae ? P.after(ae) : A, new F.Slice(Nn(M.content, 0, M.openStart, E), E, M.openEnd));
        }
      }
      var nt = U.steps.length;
      for (var pt = fe.length - 1;pt >= 0; pt--) {
        if (U.replace(J, A, M), U.steps.length > nt)
          break;
        var Ot = fe[pt];
        if (Ot < 0)
          continue;
        J = T.before(Ot), A = P.after(Ot);
      }
    }
    function Nn(U, J, A, M, T) {
      if (J < A) {
        var P = U.firstChild;
        U = U.replaceChild(0, P.copy(Nn(P.content, J + 1, A, M, P)));
      }
      if (J > M) {
        var fe = T.contentMatchAt(0), We = fe.fillBefore(U).append(U);
        U = We.append(fe.matchFragment(We).fillBefore(F.Fragment.empty, !0));
      }
      return U;
    }
    function yr(U, J, A, M) {
      if (!M.isInline && J == A && U.doc.resolve(J).parent.content.size) {
        var T = Xe(U.doc, J, M.type);
        if (T != null)
          J = A = T;
      }
      U.replaceRange(J, A, new F.Slice(F.Fragment.from(M), 0, 0));
    }
    function Vn(U, J, A) {
      var M = U.doc.resolve(J), T = U.doc.resolve(A);
      if (M.parent.isTextblock && T.parent.isTextblock && M.start() != T.start() && M.parentOffset == 0 && T.parentOffset == 0) {
        var P = M.sharedDepth(A), fe = !1;
        for (var We = M.depth;We > P; We--)
          if (M.node(We).type.spec.isolating)
            fe = !0;
        for (var Ye = T.depth;Ye > P; Ye--)
          if (T.node(Ye).type.spec.isolating)
            fe = !0;
        if (!fe) {
          for (var Ze = M.depth;Ze > 0 && J == M.start(Ze); Ze--)
            J = M.before(Ze);
          for (var dt = T.depth;dt > 0 && A == T.start(dt); dt--)
            A = T.before(dt);
          M = U.doc.resolve(J), T = U.doc.resolve(A);
        }
      }
      var xt = Yn(M, T);
      for (var ht = 0;ht < xt.length; ht++) {
        var At = xt[ht], It = ht == xt.length - 1;
        if (It && At == 0 || M.node(At).type.contentMatch.validEnd)
          return U.delete(M.start(At), T.end(At));
        if (At > 0 && (It || M.node(At - 1).canReplace(M.index(At - 1), T.indexAfter(At - 1))))
          return U.delete(M.before(At), T.after(At));
      }
      for (var wt = 1;wt <= M.depth && wt <= T.depth; wt++)
        if (J - M.start(wt) == M.depth - wt && A > M.end(wt) && T.end(wt) - A != T.depth - wt && M.start(wt - 1) == T.start(wt - 1) && M.node(wt - 1).canReplace(M.index(wt - 1), T.index(wt - 1)))
          return U.delete(M.before(wt), A);
      U.delete(J, A);
    }
    function Yn(U, J) {
      var A = [], M = Math.min(U.depth, J.depth);
      for (var T = M;T >= 0; T--) {
        var P = U.start(T);
        if (P < U.pos - (U.depth - T) || J.end(T) > J.pos + (J.depth - T) || U.node(T).type.spec.isolating || J.node(T).type.spec.isolating)
          break;
        if (P == J.start(T) || T == U.depth && T == J.depth && U.parent.inlineContent && J.parent.inlineContent && T && J.start(T - 1) == P - 1)
          A.push(T);
      }
      return A;
    }
    var Hn = function(U) {
      h(A, U);
      var J = p(A);
      function A(M, T, P) {
        var fe;
        return B(this, A), fe = J.call(this), fe.pos = M, fe.attr = T, fe.value = P, fe;
      }
      return ue(A, [{
        key: "apply",
        value: function(T) {
          var P = T.nodeAt(this.pos);
          if (!P)
            return Be.fail("No node at attribute step's position");
          var fe = Object.create(null);
          for (var We in P.attrs)
            fe[We] = P.attrs[We];
          fe[this.attr] = this.value;
          var Ye = P.type.create(fe, null, P.marks);
          return Be.fromReplace(T, this.pos, this.pos + 1, new F.Slice(F.Fragment.from(Ye), 0, P.isLeaf ? 0 : 1));
        }
      }, {
        key: "getMap",
        value: function() {
          return ke.empty;
        }
      }, {
        key: "invert",
        value: function(T) {
          return new A(this.pos, this.attr, T.nodeAt(this.pos).attrs[this.attr]);
        }
      }, {
        key: "map",
        value: function(T) {
          var P = T.mapResult(this.pos, 1);
          return P.deletedAfter ? null : new A(P.pos, this.attr, this.value);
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
        value: function(T, P) {
          if (typeof P.pos != "number" || typeof P.attr != "string")
            throw RangeError("Invalid input for AttrStep.fromJSON");
          return new A(P.pos, P.attr, P.value);
        }
      }]), A;
    }(be);
    be.jsonID("attr", Hn);
    var Ln = function(U) {
      h(A, U);
      var J = p(A);
      function A(M, T) {
        var P;
        return B(this, A), P = J.call(this), P.attr = M, P.value = T, P;
      }
      return ue(A, [{
        key: "apply",
        value: function(T) {
          var P = Object.create(null);
          for (var fe in T.attrs)
            P[fe] = T.attrs[fe];
          P[this.attr] = this.value;
          var We = T.type.create(P, T.content, T.marks);
          return Be.ok(We);
        }
      }, {
        key: "getMap",
        value: function() {
          return ke.empty;
        }
      }, {
        key: "invert",
        value: function(T) {
          return new A(this.attr, T.attrs[this.attr]);
        }
      }, {
        key: "map",
        value: function(T) {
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
        value: function(T, P) {
          if (typeof P.attr != "string")
            throw RangeError("Invalid input for DocAttrStep.fromJSON");
          return new A(P.attr, P.value);
        }
      }]), A;
    }(be);
    be.jsonID("docAttr", Ln), t.TransformError = function(U) {
      h(A, U);
      var J = p(A);
      function A() {
        return B(this, A), J.apply(this, arguments);
      }
      return ue(A);
    }(r(Error)), t.TransformError = function U(J) {
      var A = Error.call(this, J);
      return A.__proto__ = U.prototype, A;
    }, t.TransformError.prototype = Object.create(Error.prototype), t.TransformError.prototype.constructor = t.TransformError, t.TransformError.prototype.name = "TransformError";
    var mn = function() {
      function U(J) {
        B(this, U), this.doc = J, this.steps = [], this.docs = [], this.mapping = new de;
      }
      return ue(U, [{
        key: "before",
        get: function() {
          return this.docs.length ? this.docs[0] : this.doc;
        }
      }, {
        key: "step",
        value: function(A) {
          var M = this.maybeStep(A);
          if (M.failed)
            throw new t.TransformError(M.failed);
          return this;
        }
      }, {
        key: "maybeStep",
        value: function(A) {
          var M = A.apply(this.doc);
          if (!M.failed)
            this.addStep(A, M.doc);
          return M;
        }
      }, {
        key: "docChanged",
        get: function() {
          return this.steps.length > 0;
        }
      }, {
        key: "changedRange",
        value: function() {
          var A = 1e9, M = -1e9;
          for (var T = 0;T < this.mapping.maps.length; T++) {
            var P = this.mapping.maps[T];
            if (T)
              A = P.map(A, 1), M = P.map(M, -1);
            P.forEach(function(fe, We, Ye, Ze) {
              A = Math.min(A, Ye), M = Math.max(M, Ze);
            });
          }
          return A == 1e9 ? null : {
            from: A,
            to: M
          };
        }
      }, {
        key: "addStep",
        value: function(A, M) {
          this.docs.push(this.doc), this.steps.push(A), this.mapping.appendMap(A.getMap()), this.doc = M;
        }
      }, {
        key: "replace",
        value: function(A) {
          var M = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : A, T = arguments.length > 2 && arguments[2] !== void 0 ? arguments[2] : F.Slice.empty, P = kt(this.doc, A, M, T);
          if (P)
            this.step(P);
          return this;
        }
      }, {
        key: "replaceWith",
        value: function(A, M, T) {
          return this.replace(A, M, new F.Slice(F.Fragment.from(T), 0, 0));
        }
      }, {
        key: "delete",
        value: function(A, M) {
          return this.replace(A, M, F.Slice.empty);
        }
      }, {
        key: "insert",
        value: function(A, M) {
          return this.replaceWith(A, A, M);
        }
      }, {
        key: "replaceRange",
        value: function(A, M, T) {
          return pn(this, A, M, T), this;
        }
      }, {
        key: "replaceRangeWith",
        value: function(A, M, T) {
          return yr(this, A, M, T), this;
        }
      }, {
        key: "deleteRange",
        value: function(A, M) {
          return Vn(this, A, M), this;
        }
      }, {
        key: "lift",
        value: function(A, M) {
          return X(this, A, M), this;
        }
      }, {
        key: "join",
        value: function(A) {
          var M = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : 1;
          return Ee(this, A, M), this;
        }
      }, {
        key: "wrap",
        value: function(A, M) {
          return j(this, A, M), this;
        }
      }, {
        key: "setBlockType",
        value: function(A) {
          var M = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : A, T = arguments.length > 2 ? arguments[2] : void 0, P = arguments.length > 3 && arguments[3] !== void 0 ? arguments[3] : null;
          return oe(this, A, M, T, P), this;
        }
      }, {
        key: "setNodeMarkup",
        value: function(A, M) {
          var T = arguments.length > 2 && arguments[2] !== void 0 ? arguments[2] : null, P = arguments.length > 3 ? arguments[3] : void 0;
          return Ge(this, A, M, T, P), this;
        }
      }, {
        key: "setNodeAttribute",
        value: function(A, M, T) {
          return this.step(new Hn(A, M, T)), this;
        }
      }, {
        key: "setDocAttribute",
        value: function(A, M) {
          return this.step(new Ln(A, M)), this;
        }
      }, {
        key: "addNodeMark",
        value: function(A, M) {
          return this.step(new G(A, M)), this;
        }
      }, {
        key: "removeNodeMark",
        value: function(A, M) {
          var T = this.doc.nodeAt(A);
          if (!T)
            throw RangeError("No node at position " + A);
          if (M instanceof F.Mark) {
            if (M.isInSet(T.marks))
              this.step(new Se(A, M));
          } else {
            var P = T.marks, fe, We = [];
            while (fe = M.isInSet(P))
              We.push(new Se(A, fe)), P = fe.removeFromSet(P);
            for (var Ye = We.length - 1;Ye >= 0; Ye--)
              this.step(We[Ye]);
          }
          return this;
        }
      }, {
        key: "split",
        value: function(A) {
          var M = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : 1, T = arguments.length > 2 ? arguments[2] : void 0;
          return it(this, A, M, T), this;
        }
      }, {
        key: "addMark",
        value: function(A, M, T) {
          return Ke(this, A, M, T), this;
        }
      }, {
        key: "removeMark",
        value: function(A, M, T) {
          return ot(this, A, M, T), this;
        }
      }, {
        key: "clearIncompatible",
        value: function(A, M, T) {
          return ye(this, A, M, T), this;
        }
      }]), U;
    }();
    t.AddMarkStep = rt, t.AddNodeMarkStep = G, t.AttrStep = Hn, t.DocAttrStep = Ln, t.MapResult = K, t.Mapping = de, t.RemoveMarkStep = Ue, t.RemoveNodeMarkStep = Se, t.ReplaceAroundStep = Re, t.ReplaceStep = Me, t.Step = be, t.StepMap = ke, t.StepResult = Be, t.Transform = mn, t.canJoin = Mt, t.canSplit = st, t.dropPoint = Nt, t.findWrapping = re, t.insertPoint = Xe, t.joinPoint = De, t.liftTarget = ge, t.replaceStep = kt;
  };
  Sn["prosemirror-state"] = function(e, t, n) {
    function r() {
      if (typeof Reflect < "u" && Reflect.get)
        r = Reflect.get.bind();
      else
        r = function(X, re, se) {
          var ne = i(X, re);
          if (!ne)
            return;
          var Z = Object.getOwnPropertyDescriptor(ne, re);
          if (Z.get)
            return Z.get.call(arguments.length < 3 ? X : se);
          return Z.value;
        };
      return r.apply(this, arguments);
    }
    function i(ge, X) {
      while (!Object.prototype.hasOwnProperty.call(ge, X))
        if (ge = C(ge), ge === null)
          break;
      return ge;
    }
    function f(ge, X) {
      if (typeof X !== "function" && X !== null)
        throw TypeError("Super expression must either be null or a function");
      if (ge.prototype = Object.create(X && X.prototype, { constructor: { value: ge, writable: !0, configurable: !0 } }), Object.defineProperty(ge, "prototype", { writable: !1 }), X)
        h(ge, X);
    }
    function h(ge, X) {
      return h = Object.setPrototypeOf ? Object.setPrototypeOf.bind() : function(se, ne) {
        return se.__proto__ = ne, se;
      }, h(ge, X);
    }
    function d(ge) {
      var X = y();
      return function() {
        var se = C(ge), ne;
        if (X) {
          var Z = C(this).constructor;
          ne = Reflect.construct(se, arguments, Z);
        } else
          ne = se.apply(this, arguments);
        return p(this, ne);
      };
    }
    function p(ge, X) {
      if (X && (R(X) === "object" || typeof X === "function"))
        return X;
      else if (X !== void 0)
        throw TypeError("Derived constructors may only return object or undefined");
      return v(ge);
    }
    function v(ge) {
      if (ge === void 0)
        throw ReferenceError("this hasn't been initialised - super() hasn't been called");
      return ge;
    }
    function y() {
      if (typeof Reflect > "u" || !Reflect.construct)
        return !1;
      if (Reflect.construct.sham)
        return !1;
      if (typeof Proxy === "function")
        return !0;
      try {
        return Boolean.prototype.valueOf.call(Reflect.construct(Boolean, [], function() {})), !0;
      } catch (ge) {
        return !1;
      }
    }
    function C(ge) {
      return C = Object.setPrototypeOf ? Object.getPrototypeOf.bind() : function(re) {
        return re.__proto__ || Object.getPrototypeOf(re);
      }, C(ge);
    }
    function R(ge) {
      return R = typeof Symbol == "function" && typeof Symbol.iterator == "symbol" ? function(X) {
        return typeof X;
      } : function(X) {
        return X && typeof Symbol == "function" && X.constructor === Symbol && X !== Symbol.prototype ? "symbol" : typeof X;
      }, R(ge);
    }
    function L(ge, X) {
      if (!(ge instanceof X))
        throw TypeError("Cannot call a class as a function");
    }
    function B(ge, X) {
      for (var re = 0;re < X.length; re++) {
        var se = X[re];
        if (se.enumerable = se.enumerable || !1, se.configurable = !0, "value" in se)
          se.writable = !0;
        Object.defineProperty(ge, ue(se.key), se);
      }
    }
    function Y(ge, X, re) {
      if (X)
        B(ge.prototype, X);
      if (re)
        B(ge, re);
      return Object.defineProperty(ge, "prototype", { writable: !1 }), ge;
    }
    function ue(ge) {
      var X = V(ge, "string");
      return R(X) === "symbol" ? X : String(X);
    }
    function V(ge, X) {
      if (R(ge) !== "object" || ge === null)
        return ge;
      var re = ge[Symbol.toPrimitive];
      if (re !== void 0) {
        var se = re.call(ge, X || "default");
        if (R(se) !== "object")
          return se;
        throw TypeError("@@toPrimitive must return a primitive value.");
      }
      return (X === "string" ? String : Number)(ge);
    }
    var q = n("prosemirror-model"), F = n("prosemirror-transform"), Q = Object.create(null), ce = function() {
      function ge(X, re, se) {
        L(this, ge), this.$anchor = X, this.$head = re, this.ranges = se || [new pe(X.min(re), X.max(re))];
      }
      return Y(ge, [{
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
          var re = this.ranges;
          for (var se = 0;se < re.length; se++)
            if (re[se].$from.pos != re[se].$to.pos)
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
        value: function(re) {
          var se = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : q.Slice.empty, ne = se.content.lastChild, Z = null;
          for (var j = 0;j < se.openEnd; j++)
            Z = ne, ne = ne.lastChild;
          var oe = re.steps.length, Pe = this.ranges;
          for (var Le = 0;Le < Pe.length; Le++) {
            var Te = Pe[Le], { $from: Ge, $to: st } = Te, it = re.mapping.slice(oe);
            if (re.replaceRange(it.map(Ge.pos), it.map(st.pos), Le ? q.Slice.empty : se), Le == 0)
              me(re, oe, (ne ? ne.isInline : Z && Z.isTextblock) ? -1 : 1);
          }
        }
      }, {
        key: "replaceWith",
        value: function(re, se) {
          var ne = re.steps.length, Z = this.ranges;
          for (var j = 0;j < Z.length; j++) {
            var oe = Z[j], { $from: Pe, $to: Le } = oe, Te = re.mapping.slice(ne), Ge = Te.map(Pe.pos), st = Te.map(Le.pos);
            if (j)
              re.deleteRange(Ge, st);
            else
              re.replaceRangeWith(Ge, st, se), me(re, ne, se.isInline ? -1 : 1);
          }
        }
      }, {
        key: "getBookmark",
        value: function() {
          return $e.between(this.$anchor, this.$head).getBookmark();
        }
      }], [{
        key: "findFrom",
        value: function(re, se) {
          var ne = arguments.length > 2 && arguments[2] !== void 0 ? arguments[2] : !1, Z = re.parent.inlineContent ? new $e(re) : de(re.node(0), re.parent, re.pos, re.index(), se, ne);
          if (Z)
            return Z;
          for (var j = re.depth - 1;j >= 0; j--) {
            var oe = se < 0 ? de(re.node(0), re.node(j), re.before(j + 1), re.index(j), se, ne) : de(re.node(0), re.node(j), re.after(j + 1), re.index(j) + 1, se, ne);
            if (oe)
              return oe;
          }
          return null;
        }
      }, {
        key: "near",
        value: function(re) {
          var se = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : 1;
          return this.findFrom(re, se) || this.findFrom(re, -se) || new K(re.node(0));
        }
      }, {
        key: "atStart",
        value: function(re) {
          return de(re, re, 0, 0, 1) || new K(re);
        }
      }, {
        key: "atEnd",
        value: function(re) {
          return de(re, re, re.content.size, re.childCount, -1) || new K(re);
        }
      }, {
        key: "fromJSON",
        value: function(re, se) {
          if (!se || !se.type)
            throw RangeError("Invalid input for Selection.fromJSON");
          var ne = Q[se.type];
          if (!ne)
            throw RangeError("No selection type ".concat(se.type, " defined"));
          return ne.fromJSON(re, se);
        }
      }, {
        key: "jsonID",
        value: function(re, se) {
          if (re in Q)
            throw RangeError("Duplicate use of selection JSON ID " + re);
          return Q[re] = se, se.prototype.jsonID = re, se;
        }
      }]), ge;
    }();
    ce.prototype.visible = !0;
    var pe = Y(function ge(X, re) {
      L(this, ge), this.$from = X, this.$to = re;
    }), Ne = !1;
    function et(ge) {
      if (!Ne && !ge.parent.inlineContent)
        Ne = !0, console.warn("TextSelection endpoint not pointing into a node with inline content (" + ge.parent.type.name + ")");
    }
    var $e = function(ge) {
      f(re, ge);
      var X = d(re);
      function re(se) {
        var ne = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : se;
        return L(this, re), et(se), et(ne), X.call(this, se, ne);
      }
      return Y(re, [{
        key: "$cursor",
        get: function() {
          return this.$anchor.pos == this.$head.pos ? this.$head : null;
        }
      }, {
        key: "map",
        value: function(ne, Z) {
          var j = ne.resolve(Z.map(this.head));
          if (!j.parent.inlineContent)
            return ce.near(j);
          var oe = ne.resolve(Z.map(this.anchor));
          return new re(oe.parent.inlineContent ? oe : j, j);
        }
      }, {
        key: "replace",
        value: function(ne) {
          var Z = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : q.Slice.empty;
          if (r(C(re.prototype), "replace", this).call(this, ne, Z), Z == q.Slice.empty) {
            var j = this.$from.marksAcross(this.$to);
            if (j)
              ne.ensureMarks(j);
          }
        }
      }, {
        key: "eq",
        value: function(ne) {
          return ne instanceof re && ne.anchor == this.anchor && ne.head == this.head;
        }
      }, {
        key: "getBookmark",
        value: function() {
          return new ze(this.anchor, this.head);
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
        value: function(ne, Z) {
          if (typeof Z.anchor != "number" || typeof Z.head != "number")
            throw RangeError("Invalid input for TextSelection.fromJSON");
          return new re(ne.resolve(Z.anchor), ne.resolve(Z.head));
        }
      }, {
        key: "create",
        value: function(ne, Z) {
          var j = arguments.length > 2 && arguments[2] !== void 0 ? arguments[2] : Z, oe = ne.resolve(Z);
          return new this(oe, j == Z ? oe : ne.resolve(j));
        }
      }, {
        key: "between",
        value: function(ne, Z, j) {
          var oe = ne.pos - Z.pos;
          if (!j || oe)
            j = oe >= 0 ? 1 : -1;
          if (!Z.parent.inlineContent) {
            var Pe = ce.findFrom(Z, j, !0) || ce.findFrom(Z, -j, !0);
            if (Pe)
              Z = Pe.$head;
            else
              return ce.near(Z, j);
          }
          if (!ne.parent.inlineContent) {
            if (oe == 0)
              ne = Z;
            else if (ne = (ce.findFrom(ne, -j, !0) || ce.findFrom(ne, j, !0)).$anchor, ne.pos < Z.pos != oe < 0)
              ne = Z;
          }
          return new re(ne, Z);
        }
      }]), re;
    }(ce);
    ce.jsonID("text", $e);
    var ze = function() {
      function ge(X, re) {
        L(this, ge), this.anchor = X, this.head = re;
      }
      return Y(ge, [{
        key: "map",
        value: function(re) {
          return new ge(re.map(this.anchor), re.map(this.head));
        }
      }, {
        key: "resolve",
        value: function(re) {
          return $e.between(re.resolve(this.anchor), re.resolve(this.head));
        }
      }]), ge;
    }(), Ve = function(ge) {
      f(re, ge);
      var X = d(re);
      function re(se) {
        var ne;
        L(this, re);
        var Z = se.nodeAfter, j = se.node(0).resolve(se.pos + Z.nodeSize);
        return ne = X.call(this, se, j), ne.node = Z, ne;
      }
      return Y(re, [{
        key: "map",
        value: function(ne, Z) {
          var j = Z.mapResult(this.anchor), { deleted: oe, pos: Pe } = j, Le = ne.resolve(Pe);
          if (oe)
            return ce.near(Le);
          return new re(Le);
        }
      }, {
        key: "content",
        value: function() {
          return new q.Slice(q.Fragment.from(this.node), 0, 0);
        }
      }, {
        key: "eq",
        value: function(ne) {
          return ne instanceof re && ne.anchor == this.anchor;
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
        value: function(ne, Z) {
          if (typeof Z.anchor != "number")
            throw RangeError("Invalid input for NodeSelection.fromJSON");
          return new re(ne.resolve(Z.anchor));
        }
      }, {
        key: "create",
        value: function(ne, Z) {
          return new re(ne.resolve(Z));
        }
      }, {
        key: "isSelectable",
        value: function(ne) {
          return !ne.isText && ne.type.spec.selectable !== !1;
        }
      }]), re;
    }(ce);
    Ve.prototype.visible = !1, ce.jsonID("node", Ve);
    var Oe = function() {
      function ge(X) {
        L(this, ge), this.anchor = X;
      }
      return Y(ge, [{
        key: "map",
        value: function(re) {
          var se = re.mapResult(this.anchor), { deleted: ne, pos: Z } = se;
          return ne ? new ze(Z, Z) : new ge(Z);
        }
      }, {
        key: "resolve",
        value: function(re) {
          var se = re.resolve(this.anchor), ne = se.nodeAfter;
          if (ne && Ve.isSelectable(ne))
            return new Ve(se);
          return ce.near(se);
        }
      }]), ge;
    }(), K = function(ge) {
      f(re, ge);
      var X = d(re);
      function re(se) {
        return L(this, re), X.call(this, se.resolve(0), se.resolve(se.content.size));
      }
      return Y(re, [{
        key: "replace",
        value: function(ne) {
          var Z = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : q.Slice.empty;
          if (Z == q.Slice.empty) {
            ne.delete(0, ne.doc.content.size);
            var j = ce.atStart(ne.doc);
            if (!j.eq(ne.selection))
              ne.setSelection(j);
          } else
            r(C(re.prototype), "replace", this).call(this, ne, Z);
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
        value: function(ne) {
          return new re(ne);
        }
      }, {
        key: "eq",
        value: function(ne) {
          return ne instanceof re;
        }
      }, {
        key: "getBookmark",
        value: function() {
          return ke;
        }
      }], [{
        key: "fromJSON",
        value: function(ne) {
          return new re(ne);
        }
      }]), re;
    }(ce);
    ce.jsonID("all", K);
    var ke = {
      map: function() {
        return this;
      },
      resolve: function(X) {
        return new K(X);
      }
    };
    function de(ge, X, re, se, ne) {
      var Z = arguments.length > 5 && arguments[5] !== void 0 ? arguments[5] : !1;
      if (X.inlineContent)
        return $e.create(ge, re);
      for (var j = se - (ne > 0 ? 0 : 1);ne > 0 ? j < X.childCount : j >= 0; j += ne) {
        var oe = X.child(j);
        if (!oe.isAtom) {
          var Pe = de(ge, oe, re + ne, ne < 0 ? oe.childCount : 0, ne, Z);
          if (Pe)
            return Pe;
        } else if (!Z && Ve.isSelectable(oe))
          return Ve.create(ge, re - (ne < 0 ? oe.nodeSize : 0));
        re += oe.nodeSize * ne;
      }
      return null;
    }
    function me(ge, X, re) {
      var se = ge.steps.length - 1;
      if (se < X)
        return;
      var ne = ge.steps[se];
      if (!(ne instanceof F.ReplaceStep || ne instanceof F.ReplaceAroundStep))
        return;
      var Z = ge.mapping.maps[se], j;
      Z.forEach(function(oe, Pe, Le, Te) {
        if (j == null)
          j = Te;
      }), ge.setSelection(ce.near(ge.doc.resolve(j), re));
    }
    var be = 1, Be = 2, Ce = 4, rt = function(ge) {
      f(re, ge);
      var X = d(re);
      function re(se) {
        var ne;
        return L(this, re), ne = X.call(this, se.doc), ne.curSelectionFor = 0, ne.updated = 0, ne.meta = Object.create(null), ne.time = Date.now(), ne.curSelection = se.selection, ne.storedMarks = se.storedMarks, ne;
      }
      return Y(re, [{
        key: "selection",
        get: function() {
          if (this.curSelectionFor < this.steps.length)
            this.curSelection = this.curSelection.map(this.doc, this.mapping.slice(this.curSelectionFor)), this.curSelectionFor = this.steps.length;
          return this.curSelection;
        }
      }, {
        key: "setSelection",
        value: function(ne) {
          if (ne.$from.doc != this.doc)
            throw RangeError("Selection passed to setSelection must point at the current document");
          return this.curSelection = ne, this.curSelectionFor = this.steps.length, this.updated = (this.updated | be) & ~Be, this.storedMarks = null, this;
        }
      }, {
        key: "selectionSet",
        get: function() {
          return (this.updated & be) > 0;
        }
      }, {
        key: "setStoredMarks",
        value: function(ne) {
          return this.storedMarks = ne, this.updated |= Be, this;
        }
      }, {
        key: "ensureMarks",
        value: function(ne) {
          if (!q.Mark.sameSet(this.storedMarks || this.selection.$from.marks(), ne))
            this.setStoredMarks(ne);
          return this;
        }
      }, {
        key: "addStoredMark",
        value: function(ne) {
          return this.ensureMarks(ne.addToSet(this.storedMarks || this.selection.$head.marks()));
        }
      }, {
        key: "removeStoredMark",
        value: function(ne) {
          return this.ensureMarks(ne.removeFromSet(this.storedMarks || this.selection.$head.marks()));
        }
      }, {
        key: "storedMarksSet",
        get: function() {
          return (this.updated & Be) > 0;
        }
      }, {
        key: "addStep",
        value: function(ne, Z) {
          r(C(re.prototype), "addStep", this).call(this, ne, Z), this.updated = this.updated & ~Be, this.storedMarks = null;
        }
      }, {
        key: "setTime",
        value: function(ne) {
          return this.time = ne, this;
        }
      }, {
        key: "replaceSelection",
        value: function(ne) {
          return this.selection.replace(this, ne), this;
        }
      }, {
        key: "replaceSelectionWith",
        value: function(ne) {
          var Z = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : !0, j = this.selection;
          if (Z)
            ne = ne.mark(this.storedMarks || (j.empty ? j.$from.marks() : j.$from.marksAcross(j.$to) || q.Mark.none));
          return j.replaceWith(this, ne), this;
        }
      }, {
        key: "deleteSelection",
        value: function() {
          return this.selection.replace(this), this;
        }
      }, {
        key: "insertText",
        value: function(ne, Z, j) {
          var oe = this.doc.type.schema;
          if (Z == null) {
            if (!ne)
              return this.deleteSelection();
            return this.replaceSelectionWith(oe.text(ne), !0);
          } else {
            if (j == null)
              j = Z;
            if (!ne)
              return this.deleteRange(Z, j);
            var Pe = this.storedMarks;
            if (!Pe) {
              var Le = this.doc.resolve(Z);
              Pe = j == Z ? Le.marks() : Le.marksAcross(this.doc.resolve(j));
            }
            if (this.replaceRangeWith(Z, j, oe.text(ne, Pe)), !this.selection.empty && this.selection.to == Z + ne.length)
              this.setSelection(ce.near(this.selection.$to));
            return this;
          }
        }
      }, {
        key: "setMeta",
        value: function(ne, Z) {
          return this.meta[typeof ne == "string" ? ne : ne.key] = Z, this;
        }
      }, {
        key: "getMeta",
        value: function(ne) {
          return this.meta[typeof ne == "string" ? ne : ne.key];
        }
      }, {
        key: "isGeneric",
        get: function() {
          for (var ne in this.meta)
            return !1;
          return !0;
        }
      }, {
        key: "scrollIntoView",
        value: function() {
          return this.updated |= Ce, this;
        }
      }, {
        key: "scrolledIntoView",
        get: function() {
          return (this.updated & Ce) > 0;
        }
      }]), re;
    }(F.Transform);
    function Ue(ge, X) {
      return !X || !ge ? ge : ge.bind(X);
    }
    var G = Y(function ge(X, re, se) {
      L(this, ge), this.name = X, this.init = Ue(re.init, se), this.apply = Ue(re.apply, se);
    }), Se = [new G("doc", {
      init: function(X) {
        return X.doc || X.schema.topNodeType.createAndFill();
      },
      apply: function(X) {
        return X.doc;
      }
    }), new G("selection", {
      init: function(X, re) {
        return X.selection || ce.atStart(re.doc);
      },
      apply: function(X) {
        return X.selection;
      }
    }), new G("storedMarks", {
      init: function(X) {
        return X.storedMarks || null;
      },
      apply: function(X, re, se, ne) {
        return ne.selection.$cursor ? X.storedMarks : null;
      }
    }), new G("scrollToSelection", {
      init: function() {
        return 0;
      },
      apply: function(X, re) {
        return X.scrolledIntoView ? re + 1 : re;
      }
    })], Me = Y(function ge(X, re) {
      var se = this;
      if (L(this, ge), this.schema = X, this.plugins = [], this.pluginsByKey = Object.create(null), this.fields = Se.slice(), re)
        re.forEach(function(ne) {
          if (se.pluginsByKey[ne.key])
            throw RangeError("Adding different instances of a keyed plugin (" + ne.key + ")");
          if (se.plugins.push(ne), se.pluginsByKey[ne.key] = ne, ne.spec.state)
            se.fields.push(new G(ne.key, ne.spec.state, ne));
        });
    }), Re = function() {
      function ge(X) {
        L(this, ge), this.config = X;
      }
      return Y(ge, [{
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
        value: function(re) {
          return this.applyTransaction(re).state;
        }
      }, {
        key: "filterTransaction",
        value: function(re) {
          var se = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : -1;
          for (var ne = 0;ne < this.config.plugins.length; ne++)
            if (ne != se) {
              var Z = this.config.plugins[ne];
              if (Z.spec.filterTransaction && !Z.spec.filterTransaction.call(Z, re, this))
                return !1;
            }
          return !0;
        }
      }, {
        key: "applyTransaction",
        value: function(re) {
          if (!this.filterTransaction(re))
            return {
              state: this,
              transactions: []
            };
          var se = [re], ne = this.applyInner(re), Z = null;
          for (;; ) {
            var j = !1;
            for (var oe = 0;oe < this.config.plugins.length; oe++) {
              var Pe = this.config.plugins[oe];
              if (Pe.spec.appendTransaction) {
                var Le = Z ? Z[oe].n : 0, Te = Z ? Z[oe].state : this, Ge = Le < se.length && Pe.spec.appendTransaction.call(Pe, Le ? se.slice(Le) : se, Te, ne);
                if (Ge && ne.filterTransaction(Ge, oe)) {
                  if (Ge.setMeta("appendedTransaction", re), !Z) {
                    Z = [];
                    for (var st = 0;st < this.config.plugins.length; st++)
                      Z.push(st < oe ? {
                        state: ne,
                        n: se.length
                      } : {
                        state: this,
                        n: 0
                      });
                  }
                  se.push(Ge), ne = ne.applyInner(Ge), j = !0;
                }
                if (Z)
                  Z[oe] = {
                    state: ne,
                    n: se.length
                  };
              }
            }
            if (!j)
              return {
                state: ne,
                transactions: se
              };
          }
        }
      }, {
        key: "applyInner",
        value: function(re) {
          if (!re.before.eq(this.doc))
            throw RangeError("Applying a mismatched transaction");
          var se = new ge(this.config), ne = this.config.fields;
          for (var Z = 0;Z < ne.length; Z++) {
            var j = ne[Z];
            se[j.name] = j.apply(re, this[j.name], this, se);
          }
          return se;
        }
      }, {
        key: "tr",
        get: function() {
          return new rt(this);
        }
      }, {
        key: "reconfigure",
        value: function(re) {
          var se = new Me(this.schema, re.plugins), ne = se.fields, Z = new ge(se);
          for (var j = 0;j < ne.length; j++) {
            var oe = ne[j].name;
            Z[oe] = this.hasOwnProperty(oe) ? this[oe] : ne[j].init(re, Z);
          }
          return Z;
        }
      }, {
        key: "toJSON",
        value: function(re) {
          var se = {
            doc: this.doc.toJSON(),
            selection: this.selection.toJSON()
          };
          if (this.storedMarks)
            se.storedMarks = this.storedMarks.map(function(oe) {
              return oe.toJSON();
            });
          if (re && R(re) == "object")
            for (var ne in re) {
              if (ne == "doc" || ne == "selection")
                throw RangeError("The JSON fields `doc` and `selection` are reserved");
              var Z = re[ne], j = Z.spec.state;
              if (j && j.toJSON)
                se[ne] = j.toJSON.call(Z, this[Z.key]);
            }
          return se;
        }
      }], [{
        key: "create",
        value: function(re) {
          var se = new Me(re.doc ? re.doc.type.schema : re.schema, re.plugins), ne = new ge(se);
          for (var Z = 0;Z < se.fields.length; Z++)
            ne[se.fields[Z].name] = se.fields[Z].init(re, ne);
          return ne;
        }
      }, {
        key: "fromJSON",
        value: function(re, se, ne) {
          if (!se)
            throw RangeError("Invalid input for EditorState.fromJSON");
          if (!re.schema)
            throw RangeError("Required config field 'schema' missing");
          var Z = new Me(re.schema, re.plugins), j = new ge(Z);
          return Z.fields.forEach(function(oe) {
            if (oe.name == "doc")
              j.doc = q.Node.fromJSON(re.schema, se.doc);
            else if (oe.name == "selection")
              j.selection = ce.fromJSON(j.doc, se.selection);
            else if (oe.name == "storedMarks") {
              if (se.storedMarks)
                j.storedMarks = se.storedMarks.map(re.schema.markFromJSON);
            } else {
              if (ne)
                for (var Pe in ne) {
                  var Le = ne[Pe], Te = Le.spec.state;
                  if (Le.key == oe.name && Te && Te.fromJSON && Object.prototype.hasOwnProperty.call(se, Pe)) {
                    j[oe.name] = Te.fromJSON.call(Le, re, se[Pe], j);
                    return;
                  }
                }
              j[oe.name] = oe.init(re, j);
            }
          }), j;
        }
      }]), ge;
    }();
    function He(ge, X, re) {
      for (var se in ge) {
        var ne = ge[se];
        if (ne instanceof Function)
          ne = ne.bind(X);
        else if (se == "handleDOMEvents")
          ne = He(ne, X, {});
        re[se] = ne;
      }
      return re;
    }
    var Ke = function() {
      function ge(X) {
        if (L(this, ge), this.spec = X, this.props = {}, X.props)
          He(X.props, this, this.props);
        this.key = X.key ? X.key.key : ye("plugin");
      }
      return Y(ge, [{
        key: "getState",
        value: function(re) {
          return re[this.key];
        }
      }]), ge;
    }(), ot = Object.create(null);
    function ye(ge) {
      if (ge in ot)
        return ge + "$" + ++ot[ge];
      return ot[ge] = 0, ge + "$";
    }
    var Fe = function() {
      function ge() {
        var X = arguments.length > 0 && arguments[0] !== void 0 ? arguments[0] : "key";
        L(this, ge), this.key = ye(X);
      }
      return Y(ge, [{
        key: "get",
        value: function(re) {
          return re.config.pluginsByKey[this.key];
        }
      }, {
        key: "getState",
        value: function(re) {
          return re[this.key];
        }
      }]), ge;
    }();
    t.AllSelection = K, t.EditorState = Re, t.NodeSelection = Ve, t.Plugin = Ke, t.PluginKey = Fe, t.Selection = ce, t.SelectionRange = pe, t.TextSelection = $e, t.Transaction = rt;
  };
  Sn["prosemirror-view"] = function(e, t, n) {
    function r(o, l) {
      return h(o) || f(o, l) || p(o, l) || i();
    }
    function i() {
      throw TypeError(`Invalid attempt to destructure non-iterable instance.
In order to be iterable, non-array objects must have a [Symbol.iterator]() method.`);
    }
    function f(o, l) {
      var s = o == null ? null : typeof Symbol < "u" && o[Symbol.iterator] || o["@@iterator"];
      if (s != null) {
        var a, c, m, w, S = [], I = !0, W = !1;
        try {
          if (m = (s = s.call(o)).next, l === 0) {
            if (Object(s) !== s)
              return;
            I = !1;
          } else
            for (;!(I = (a = m.call(s)).done) && (S.push(a.value), S.length !== l); I = !0)
              ;
        } catch (le) {
          W = !0, c = le;
        } finally {
          try {
            if (!I && s.return != null && (w = s.return(), Object(w) !== w))
              return;
          } finally {
            if (W)
              throw c;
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
      var s = typeof Symbol < "u" && o[Symbol.iterator] || o["@@iterator"];
      if (!s) {
        if (Array.isArray(o) || (s = p(o)) || l && o && typeof o.length === "number") {
          if (s)
            o = s;
          var a = 0, c = function() {};
          return { s: c, n: function() {
            if (a >= o.length)
              return { done: !0 };
            return { done: !1, value: o[a++] };
          }, e: function(W) {
            throw W;
          }, f: c };
        }
        throw TypeError(`Invalid attempt to iterate non-iterable instance.
In order to be iterable, non-array objects must have a [Symbol.iterator]() method.`);
      }
      var m = !0, w = !1, S;
      return { s: function() {
        s = s.call(o);
      }, n: function() {
        var W = s.next();
        return m = W.done, W;
      }, e: function(W) {
        w = !0, S = W;
      }, f: function() {
        try {
          if (!m && s.return != null)
            s.return();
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
        return v(o, l);
      var s = Object.prototype.toString.call(o).slice(8, -1);
      if (s === "Object" && o.constructor)
        s = o.constructor.name;
      if (s === "Map" || s === "Set")
        return Array.from(o);
      if (s === "Arguments" || /^(?:Ui|I)nt(?:8|16|32)(?:Clamped)?Array$/.test(s))
        return v(o, l);
    }
    function v(o, l) {
      if (l == null || l > o.length)
        l = o.length;
      for (var s = 0, a = Array(l);s < l; s++)
        a[s] = o[s];
      return a;
    }
    function y() {
      if (typeof Reflect < "u" && Reflect.get)
        y = Reflect.get.bind();
      else
        y = function(l, s, a) {
          var c = C(l, s);
          if (!c)
            return;
          var m = Object.getOwnPropertyDescriptor(c, s);
          if (m.get)
            return m.get.call(arguments.length < 3 ? l : a);
          return m.value;
        };
      return y.apply(this, arguments);
    }
    function C(o, l) {
      while (!Object.prototype.hasOwnProperty.call(o, l))
        if (o = q(o), o === null)
          break;
      return o;
    }
    function R(o, l) {
      if (typeof l !== "function" && l !== null)
        throw TypeError("Super expression must either be null or a function");
      if (o.prototype = Object.create(l && l.prototype, { constructor: { value: o, writable: !0, configurable: !0 } }), Object.defineProperty(o, "prototype", { writable: !1 }), l)
        L(o, l);
    }
    function L(o, l) {
      return L = Object.setPrototypeOf ? Object.setPrototypeOf.bind() : function(a, c) {
        return a.__proto__ = c, a;
      }, L(o, l);
    }
    function B(o) {
      var l = V();
      return function() {
        var a = q(o), c;
        if (l) {
          var m = q(this).constructor;
          c = Reflect.construct(a, arguments, m);
        } else
          c = a.apply(this, arguments);
        return Y(this, c);
      };
    }
    function Y(o, l) {
      if (l && (F(l) === "object" || typeof l === "function"))
        return l;
      else if (l !== void 0)
        throw TypeError("Derived constructors may only return object or undefined");
      return ue(o);
    }
    function ue(o) {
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
      return q = Object.setPrototypeOf ? Object.getPrototypeOf.bind() : function(s) {
        return s.__proto__ || Object.getPrototypeOf(s);
      }, q(o);
    }
    function F(o) {
      return F = typeof Symbol == "function" && typeof Symbol.iterator == "symbol" ? function(l) {
        return typeof l;
      } : function(l) {
        return l && typeof Symbol == "function" && l.constructor === Symbol && l !== Symbol.prototype ? "symbol" : typeof l;
      }, F(o);
    }
    function Q(o, l) {
      if (!(o instanceof l))
        throw TypeError("Cannot call a class as a function");
    }
    function ce(o, l) {
      for (var s = 0;s < l.length; s++) {
        var a = l[s];
        if (a.enumerable = a.enumerable || !1, a.configurable = !0, "value" in a)
          a.writable = !0;
        Object.defineProperty(o, Ne(a.key), a);
      }
    }
    function pe(o, l, s) {
      if (l)
        ce(o.prototype, l);
      if (s)
        ce(o, s);
      return Object.defineProperty(o, "prototype", { writable: !1 }), o;
    }
    function Ne(o) {
      var l = et(o, "string");
      return F(l) === "symbol" ? l : String(l);
    }
    function et(o, l) {
      if (F(o) !== "object" || o === null)
        return o;
      var s = o[Symbol.toPrimitive];
      if (s !== void 0) {
        var a = s.call(o, l || "default");
        if (F(a) !== "object")
          return a;
        throw TypeError("@@toPrimitive must return a primitive value.");
      }
      return (l === "string" ? String : Number)(o);
    }
    var $e = n("prosemirror-state"), ze = n("prosemirror-model"), Ve = n("prosemirror-transform"), Oe = function(l) {
      for (var s = 0;; s++)
        if (l = l.previousSibling, !l)
          return s;
    }, K = function(l) {
      var s = l.assignedSlot || l.parentNode;
      return s && s.nodeType == 11 ? s.host : s;
    }, ke = null, de = function(l, s, a) {
      var c = ke || (ke = document.createRange());
      return c.setEnd(l, a == null ? l.nodeValue.length : a), c.setStart(l, s || 0), c;
    }, me = function() {
      ke = null;
    }, be = function(l, s, a, c) {
      return a && (Ce(l, s, a, c, -1) || Ce(l, s, a, c, 1));
    }, Be = /^(img|br|input|textarea|hr)$/i;
    function Ce(o, l, s, a, c) {
      var m;
      for (;; ) {
        if (o == s && l == a)
          return !0;
        if (l == (c < 0 ? 0 : rt(o))) {
          var w = o.parentNode;
          if (!w || !Ue(w) || Ke(o) || Be.test(o.nodeName) || o.contentEditable == "false")
            return !1;
          l = Oe(o) + (c < 0 ? 0 : 1), o = w;
        } else if (Ue(o)) {
          var S = o.childNodes[l + (c < 0 ? -1 : 0)];
          if (Ue(S) && S.contentEditable == "false")
            if ((m = S.pmViewDesc) === null || m === void 0 ? void 0 : m.ignoreForSelection)
              l += c;
            else
              return !1;
          else
            o = S, l = c < 0 ? rt(o) : 0;
        } else
          return !1;
      }
    }
    function rt(o) {
      return o.nodeType == 3 ? o.nodeValue.length : o.childNodes.length;
    }
    function Ue(o) {
      return o.nodeType == 1;
    }
    function G(o) {
      return o.nodeType == 3;
    }
    function Se(o, l) {
      return l ? o.contains(Ue(l) ? l : l.parentNode) : !1;
    }
    function Me(o, l) {
      for (;; ) {
        if (G(o) && l)
          return o;
        if (Ue(o) && l > 0) {
          if (o.contentEditable == "false")
            return null;
          o = o.childNodes[l - 1], l = rt(o);
        } else if (o.parentNode && !Ke(o))
          l = Oe(o), o = o.parentNode;
        else
          return null;
      }
    }
    function Re(o, l) {
      for (;; ) {
        if (G(o) && l < o.nodeValue.length)
          return o;
        if (Ue(o) && l < o.childNodes.length) {
          if (o.contentEditable == "false")
            return null;
          o = o.childNodes[l], l = 0;
        } else if (o.parentNode && !Ke(o))
          l = Oe(o) + 1, o = o.parentNode;
        else
          return null;
      }
    }
    function He(o, l, s) {
      for (var a = l == 0, c = l == rt(o);a || c; ) {
        if (o == s)
          return !0;
        var m = Oe(o);
        if (o = o.parentNode, !o)
          return !1;
        a = a && m == 0, c = c && m == rt(o);
      }
    }
    function Ke(o) {
      var l;
      for (var s = o;s; s = s.parentNode)
        if (l = s.pmViewDesc)
          break;
      return l && l.node && l.node.isBlock && (l.dom == o || l.contentDOM == o);
    }
    var ot = function(l) {
      return l.focusNode && be(l.focusNode, l.focusOffset, l.anchorNode, l.anchorOffset);
    };
    function ye(o, l) {
      var s = document.createEvent("Event");
      return s.initEvent("keydown", !0, !0), s.keyCode = o, s.key = s.code = l, s;
    }
    function Fe(o) {
      var l = o.activeElement;
      while (l && l.shadowRoot)
        l = l.shadowRoot.activeElement;
      return l;
    }
    function ge(o, l, s) {
      if (o.caretPositionFromPoint)
        try {
          var a = o.caretPositionFromPoint(l, s);
          if (a)
            return {
              node: a.offsetNode,
              offset: Math.min(rt(a.offsetNode), a.offset)
            };
        } catch (m) {}
      if (o.caretRangeFromPoint) {
        var c = o.caretRangeFromPoint(l, s);
        if (c)
          return {
            node: c.startContainer,
            offset: Math.min(rt(c.startContainer), c.startOffset)
          };
      }
    }
    var X = typeof navigator < "u" ? navigator : null, re = typeof document < "u" ? document : null, se = X && X.userAgent || "", ne = /Edge\/(\d+)/.exec(se), Z = /MSIE \d/.exec(se), j = /Trident\/(?:[7-9]|\d{2,})\..*rv:(\d+)/.exec(se), oe = !!(Z || j || ne), Pe = Z ? document.documentMode : j ? +j[1] : ne ? +ne[1] : 0, Le = !oe && /gecko\/(\d+)/i.test(se);
    Le && +(/Firefox\/(\d+)/.exec(se) || [0, 0])[1];
    var Te = !oe && /Chrome\/(\d+)/.exec(se), Ge = !!Te, st = Te ? +Te[1] : 0, it = !oe && !!X && /Apple Computer/.test(X.vendor), Mt = it && (/Mobile\/\w+/.test(se) || !!X && X.maxTouchPoints > 2), gt = Mt || (X ? /Mac/.test(X.platform) : !1), Et = X ? /Win/.test(X.platform) : !1, De = /Android \d/.test(se), Ee = !!re && "webkitFontSmoothing" in re.documentElement.style, Xe = Ee ? +(/\bAppleWebKit\/(\d+)/.exec(navigator.userAgent) || [0, 0])[1] : 0;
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
      var l = o.getBoundingClientRect(), s = l.width / o.offsetWidth || 1, a = l.height / o.offsetHeight || 1;
      return {
        left: l.left,
        right: l.left + o.clientWidth * s,
        top: l.top,
        bottom: l.top + o.clientHeight * a
      };
    }
    function Bt(o, l, s) {
      if (!Ln(l) && l.left == 0)
        return;
      var a = o.someProp("scrollThreshold") || 0, c = o.someProp("scrollMargin") || 5, m = o.dom.ownerDocument;
      for (var w = s || o.dom;; ) {
        if (!w)
          break;
        if (!Ue(w)) {
          w = K(w);
          continue;
        }
        var S = w == m.body, I = S ? Nt(m) : bt(w), W = 0, le = 0;
        if (l.top < I.top + kt(a, "top"))
          le = -(I.top - l.top + kt(c, "top"));
        else if (l.bottom > I.bottom - kt(a, "bottom"))
          le = l.bottom - l.top > I.bottom - I.top ? l.top + kt(c, "top") - I.top : l.bottom - I.bottom + kt(c, "bottom");
        if (l.left < I.left + kt(a, "left"))
          W = -(I.left - l.left + kt(c, "left"));
        else if (l.right > I.right - kt(a, "right"))
          W = l.right - I.right + kt(c, "right");
        if (W || le)
          if (S)
            m.defaultView.scrollBy(W, le);
          else {
            var _e = w.scrollLeft, we = w.scrollTop;
            if (le)
              w.scrollTop += le;
            if (W)
              w.scrollLeft += W;
            var qe = w.scrollLeft - _e, at = w.scrollTop - we;
            l = {
              left: l.left - qe,
              top: l.top - at,
              right: l.right - qe,
              bottom: l.bottom - at
            };
          }
        var ut = S ? "fixed" : getComputedStyle(w).position;
        if (/^(fixed|sticky)$/.test(ut))
          break;
        w = ut == "absolute" ? w.offsetParent : K(w);
      }
    }
    function Ct(o) {
      var l = o.dom.getBoundingClientRect(), s = Math.max(0, l.top), a, c;
      for (var m = (l.left + l.right) / 2, w = s + 1;w < Math.min(innerHeight, l.bottom); w += 5) {
        var S = o.root.elementFromPoint(m, w);
        if (!S || S == o.dom || !o.dom.contains(S))
          continue;
        var I = S.getBoundingClientRect();
        if (I.top >= s - 20) {
          a = S, c = I.top;
          break;
        }
      }
      return {
        refDOM: a,
        refTop: c,
        stack: Jt(o.dom)
      };
    }
    function Jt(o) {
      var l = [], s = o.ownerDocument;
      for (var a = o;a; a = K(a))
        if (l.push({
          dom: a,
          top: a.scrollTop,
          left: a.scrollLeft
        }), o == s)
          break;
      return l;
    }
    function jt(o) {
      var { refDOM: l, refTop: s, stack: a } = o, c = l ? l.getBoundingClientRect().top : 0;
      Ht(a, c == 0 ? 0 : c - s);
    }
    function Ht(o, l) {
      for (var s = 0;s < o.length; s++) {
        var a = o[s], { dom: c, top: m, left: w } = a;
        if (c.scrollTop != m + l)
          c.scrollTop = m + l;
        if (c.scrollLeft != w)
          c.scrollLeft = w;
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
        Qt = !1, Ht(l, 0);
    }
    function Rt(o, l) {
      var s, a = 200000000, c, m = 0, { top: w, top: S } = l, I, W;
      for (var le = o.firstChild, _e = 0;le; le = le.nextSibling, _e++) {
        var we = void 0;
        if (Ue(le))
          we = le.getClientRects();
        else if (G(le))
          we = de(le).getClientRects();
        else
          continue;
        for (var qe = 0;qe < we.length; qe++) {
          var at = we[qe];
          if (at.top <= w && at.bottom >= S) {
            w = Math.max(at.bottom, w), S = Math.min(at.top, S);
            var ut = at.left > l.left ? at.left - l.left : at.right < l.left ? l.left - at.right : 0;
            if (ut < a) {
              if (s = le, a = ut, c = ut && G(s) ? {
                left: at.right < l.left ? at.right : at.left,
                top: l.top
              } : l, Ue(le) && ut)
                m = _e + (l.left >= (at.left + at.right) / 2 ? 1 : 0);
              continue;
            }
          } else if (at.top > l.top && !I && at.left <= l.left && at.right >= l.left)
            I = le, W = {
              left: Math.max(at.left, Math.min(at.right, l.left)),
              top: at.top
            };
          if (!s && (l.left >= at.right && l.top >= at.top || l.left >= at.left && l.top >= at.bottom))
            m = _e + 1;
        }
      }
      if (!s && I)
        s = I, c = W, a = 0;
      if (s && G(s))
        return Ut(s, c);
      if (!s || a)
        return {
          node: o,
          offset: m
        };
      return Rt(s, c);
    }
    function Ut(o, l) {
      var s = o.nodeValue.length, a = document.createRange(), c;
      for (var m = 0;m < s; m++) {
        a.setEnd(o, m + 1), a.setStart(o, m);
        var w = mn(a, 1);
        if (w.top == w.bottom)
          continue;
        if (pn(l, w)) {
          c = {
            node: o,
            offset: m + (l.left >= (w.left + w.right) / 2 ? 1 : 0)
          };
          break;
        }
      }
      return a.detach(), c || {
        node: o,
        offset: 0
      };
    }
    function pn(o, l) {
      return o.left >= l.left - 1 && o.left <= l.right + 1 && o.top >= l.top - 1 && o.top <= l.bottom + 1;
    }
    function Nn(o, l) {
      var s = o.parentNode;
      if (s && /^li$/i.test(s.nodeName) && l.left < o.getBoundingClientRect().left)
        return s;
      return o;
    }
    function yr(o, l, s) {
      var a = Rt(l, s), { node: c, offset: m } = a, w = -1;
      if (Ue(c) && !c.firstChild) {
        var S = c.getBoundingClientRect();
        w = S.left != S.right && s.left > (S.left + S.right) / 2 ? 1 : -1;
      }
      return o.docView.posFromDOM(c, m, w);
    }
    function Vn(o, l, s, a) {
      var c = -1;
      for (var m = l, w = !1;; ) {
        if (m == o.dom)
          break;
        var S = o.docView.nearestDesc(m, !0), I = void 0;
        if (!S)
          return null;
        if (Ue(S.dom) && (S.node.isBlock && S.parent || !S.contentDOM) && ((I = S.dom.getBoundingClientRect()).width || I.height)) {
          if (S.node.isBlock && S.parent && !/^T(R|BODY|HEAD|FOOT)$/.test(S.dom.nodeName)) {
            if (!w && I.left > a.left || I.top > a.top)
              c = S.posBefore;
            else if (!w && I.right < a.left || I.bottom < a.top)
              c = S.posAfter;
            w = !0;
          }
          if (!S.contentDOM && c < 0 && !S.node.isText) {
            var W = S.node.isBlock ? a.top < (I.top + I.bottom) / 2 : a.left < (I.left + I.right) / 2;
            return W ? S.posBefore : S.posAfter;
          }
        }
        m = S.dom.parentNode;
      }
      return c > -1 ? c : o.docView.posFromDOM(l, s, -1);
    }
    function Yn(o, l, s) {
      var a = o.childNodes.length;
      if (a && s.top < s.bottom)
        for (var c = Math.max(0, Math.min(a - 1, Math.floor(a * (l.top - s.top) / (s.bottom - s.top)) - 2)), m = c;; ) {
          var w = o.childNodes[m];
          if (Ue(w)) {
            var S = w.getClientRects();
            for (var I = 0;I < S.length; I++) {
              var W = S[I];
              if (pn(l, W))
                return Yn(w, l, W);
            }
          }
          if ((m = (m + 1) % a) == c)
            break;
        }
      return o;
    }
    function Hn(o, l) {
      var s = o.dom.ownerDocument, a, c = 0, m = ge(s, l.left, l.top);
      if (m)
        a = m.node, c = m.offset;
      var w = (o.root.elementFromPoint ? o.root : s).elementFromPoint(l.left, l.top), S;
      if (!w || !o.dom.contains(w)) {
        var I = o.dom.getBoundingClientRect();
        if (!pn(l, I))
          return null;
        if (w = Yn(o.dom, l, I), !w)
          return null;
      }
      if (it) {
        for (var W = w;a && W; W = K(W))
          if (W.draggable)
            a = void 0;
      }
      if (w = Nn(w, l), a) {
        if (Le && Ue(a)) {
          if (c = Math.min(c, a.childNodes.length), c < a.childNodes.length) {
            var le = a.childNodes[c], _e;
            if (le.nodeName == "IMG" && (_e = le.getBoundingClientRect()).right <= l.left && _e.bottom > l.top)
              c++;
          }
        }
        var we;
        if (Ee && c && Ue(a) && Ue(we = a.childNodes[c - 1]) && we.contentEditable == "false" && we.getBoundingClientRect().top >= l.top)
          c--;
        if (a == o.dom && c == a.childNodes.length - 1 && Ue(a.lastChild) && l.top > a.lastChild.getBoundingClientRect().bottom)
          S = o.state.doc.content.size;
        else if (c == 0 || !Ue(a) || a.childNodes[c - 1].nodeName != "BR")
          S = Vn(o, a, c, l);
      }
      if (S == null)
        S = yr(o, w, l);
      var qe = o.docView.nearestDesc(w, !0);
      return {
        pos: S,
        inside: qe ? qe.posAtStart - qe.border : -1
      };
    }
    function Ln(o) {
      return o.top < o.bottom || o.left < o.right;
    }
    function mn(o, l) {
      var s = o.getClientRects();
      if (s.length) {
        var a = s[l < 0 ? 0 : s.length - 1];
        if (Ln(a))
          return a;
      }
      return Array.prototype.find.call(s, Ln) || o.getBoundingClientRect();
    }
    var U = /[\u0590-\u05f4\u0600-\u06ff\u0700-\u08ac]/;
    function J(o, l, s) {
      var a = o.docView.domFromPos(l, s < 0 ? -1 : 1), { node: c, offset: m, atom: w } = a, S = Ee || Le;
      if (G(c))
        if (S && (U.test(c.nodeValue) || (s < 0 ? !m : m == c.nodeValue.length))) {
          var I = mn(de(c, m, m), s);
          if (Le && m && /\s/.test(c.nodeValue[m - 1]) && m < c.nodeValue.length) {
            var W = mn(de(c, m - 1, m - 1), -1);
            if (W.top == I.top) {
              var le = mn(de(c, m, m + 1), -1);
              if (le.top != I.top)
                return A(le, le.left < W.left);
            }
          }
          return I;
        } else {
          var _e = m, we = m, qe = s < 0 ? 1 : -1;
          if (s < 0 && !m)
            we++, qe = -1;
          else if (s >= 0 && m == c.nodeValue.length)
            _e--, qe = 1;
          else if (s < 0)
            _e--;
          else
            we++;
          return A(mn(de(c, _e, we), qe), qe < 0);
        }
      var at = o.state.doc.resolve(l - (w || 0));
      if (!at.parent.inlineContent) {
        if (w == null && m && (s < 0 || m == rt(c))) {
          var ut = c.childNodes[m - 1];
          if (Ue(ut))
            return M(ut.getBoundingClientRect(), !1);
        }
        if (w == null && m < rt(c)) {
          var St = c.childNodes[m];
          if (Ue(St))
            return M(St.getBoundingClientRect(), !0);
        }
        return M(c.getBoundingClientRect(), s >= 0);
      }
      if (w == null && m && (s < 0 || m == rt(c))) {
        var ft = c.childNodes[m - 1], Pt = G(ft) ? de(ft, rt(ft) - (S ? 0 : 1)) : Ue(ft) && (ft.nodeName != "BR" || !ft.nextSibling) ? ft : null;
        if (Pt)
          return A(mn(Pt, 1), !1);
      }
      if (w == null && m < rt(c)) {
        var zt = c.childNodes[m];
        while (zt.pmViewDesc && zt.pmViewDesc.ignoreForCoords)
          zt = zt.nextSibling;
        var Lt = !zt ? null : G(zt) ? de(zt, 0, S ? 0 : 1) : Ue(zt) ? zt : null;
        if (Lt)
          return A(mn(Lt, -1), !0);
      }
      return A(mn(G(c) ? de(c) : c, -s), s >= 0);
    }
    function A(o, l) {
      if (o.width == 0)
        return o;
      var s = l ? o.left : o.right;
      return {
        top: o.top,
        bottom: o.bottom,
        left: s,
        right: s
      };
    }
    function M(o, l) {
      if (o.height == 0)
        return o;
      var s = l ? o.top : o.bottom;
      return {
        top: s,
        bottom: s,
        left: o.left,
        right: o.right
      };
    }
    function T(o, l, s) {
      var a = o.state, c = o.root.activeElement;
      if (a != l)
        o.updateState(l);
      if (c != o.dom)
        o.focus();
      try {
        return s();
      } finally {
        if (a != l)
          o.updateState(a);
        if (c != o.dom && c)
          c.focus();
      }
    }
    function P(o, l, s) {
      var a = l.selection, c = s == "up" ? a.$from : a.$to;
      return T(o, l, function() {
        var m = o.docView.domFromPos(c.pos, s == "up" ? -1 : 1), w = m.node;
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
        var I = J(o, c.pos, 1);
        for (var W = w.firstChild;W; W = W.nextSibling) {
          var le = void 0;
          if (Ue(W))
            le = W.getClientRects();
          else if (G(W))
            le = de(W, 0, W.nodeValue.length).getClientRects();
          else
            continue;
          for (var _e = 0;_e < le.length; _e++) {
            var we = le[_e];
            if (we.bottom > we.top + 1 && (s == "up" ? I.top - we.top > (we.bottom - I.top) * 2 : we.bottom - I.bottom > (I.bottom - we.top) * 2))
              return !1;
          }
        }
        return !0;
      });
    }
    var fe = /[\u0590-\u08ac]/;
    function We(o, l, s) {
      var a = l.selection.$head;
      if (!a.parent.isTextblock)
        return !1;
      var c = a.parentOffset, m = !c, w = c == a.parent.content.size, S = o.domSelection();
      if (!S)
        return a.pos == a.start() || a.pos == a.end();
      if (!fe.test(a.parent.textContent) || !S.modify)
        return s == "left" || s == "backward" ? m : w;
      return T(o, l, function() {
        var I = o.domSelectionRange(), { focusNode: W, focusOffset: le, anchorNode: _e, anchorOffset: we } = I, qe = S.caretBidiLevel;
        S.modify("move", s, "character");
        var at = a.depth ? o.docView.domAfterPos(a.before()) : o.dom, ut = o.domSelectionRange(), { focusNode: St, focusOffset: ft } = ut, Pt = St && !Se(at, St) || W == St && le == ft;
        try {
          if (S.collapse(_e, we), W && (W != _e || le != we) && S.extend)
            S.extend(W, le);
        } catch (zt) {}
        if (qe != null)
          S.caretBidiLevel = qe;
        return Pt;
      });
    }
    var Ye = null, Ze = null, dt = !1;
    function xt(o, l, s) {
      if (Ye == l && Ze == s)
        return dt;
      return Ye = l, Ze = s, dt = s == "up" || s == "down" ? P(o, l, s) : We(o, l, s);
    }
    var ht = 0, At = 1, It = 2, wt = 3, $t = function() {
      function o(l, s, a, c) {
        Q(this, o), this.parent = l, this.children = s, this.dom = a, this.contentDOM = c, this.dirty = ht, a.pmViewDesc = this;
      }
      return pe(o, [{
        key: "matchesWidget",
        value: function(s) {
          return !1;
        }
      }, {
        key: "matchesMark",
        value: function(s) {
          return !1;
        }
      }, {
        key: "matchesNode",
        value: function(s, a, c) {
          return !1;
        }
      }, {
        key: "matchesHack",
        value: function(s) {
          return !1;
        }
      }, {
        key: "parseRule",
        value: function(s) {
          return null;
        }
      }, {
        key: "stopEvent",
        value: function(s) {
          return !1;
        }
      }, {
        key: "size",
        get: function() {
          var s = 0;
          for (var a = 0;a < this.children.length; a++)
            s += this.children[a].size;
          return s;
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
          for (var s = 0;s < this.children.length; s++)
            this.children[s].destroy();
        }
      }, {
        key: "posBeforeChild",
        value: function(s) {
          for (var a = 0, c = this.posAtStart;; a++) {
            var m = this.children[a];
            if (m == s)
              return c;
            c += m.size;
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
        value: function(s, a, c) {
          if (this.contentDOM && Se(this.contentDOM, s))
            if (c < 0) {
              var m, w;
              if (s == this.contentDOM)
                m = s.childNodes[a - 1];
              else {
                while (s.parentNode != this.contentDOM)
                  s = s.parentNode;
                m = s.previousSibling;
              }
              while (m && !((w = m.pmViewDesc) && w.parent == this))
                m = m.previousSibling;
              return m ? this.posBeforeChild(w) + w.size : this.posAtStart;
            } else {
              var S, I;
              if (s == this.contentDOM)
                S = s.childNodes[a];
              else {
                while (s.parentNode != this.contentDOM)
                  s = s.parentNode;
                S = s.nextSibling;
              }
              while (S && !((I = S.pmViewDesc) && I.parent == this))
                S = S.nextSibling;
              return S ? this.posBeforeChild(I) : this.posAtEnd;
            }
          var W;
          if (s == this.dom && this.contentDOM)
            W = a > Oe(this.contentDOM);
          else if (this.contentDOM && this.contentDOM != this.dom && this.dom.contains(this.contentDOM))
            W = !!(s.compareDocumentPosition(this.contentDOM) & 4);
          else if (this.dom.firstChild) {
            if (a == 0)
              for (var le = s;; le = le.parentNode) {
                if (le == this.dom) {
                  W = !1;
                  break;
                }
                if (le.previousSibling)
                  break;
              }
            if (W == null && a == s.childNodes.length)
              for (var _e = s;; _e = _e.parentNode) {
                if (_e == this.dom) {
                  W = !0;
                  break;
                }
                if (_e.nextSibling)
                  break;
              }
          }
          return (W == null ? c > 0 : W) ? this.posAtEnd : this.posAtStart;
        }
      }, {
        key: "nearestDesc",
        value: function(s) {
          var a = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : !1;
          for (var c = !0, m = s;m; m = m.parentNode) {
            var w = this.getDesc(m), S = void 0;
            if (w && (!a || w.node))
              if (c && (S = w.nodeDOM) && !(Ue(S) ? Se(S, s) : S == s))
                c = !1;
              else
                return w;
          }
        }
      }, {
        key: "getDesc",
        value: function(s) {
          var a = s.pmViewDesc;
          for (var c = a;c; c = c.parent)
            if (c == this)
              return a;
        }
      }, {
        key: "posFromDOM",
        value: function(s, a, c) {
          for (var m = s;m; m = m.parentNode) {
            var w = this.getDesc(m);
            if (w)
              return w.localPosFromDOM(s, a, c);
          }
          return -1;
        }
      }, {
        key: "descAt",
        value: function(s) {
          for (var a = 0, c = 0;a < this.children.length; a++) {
            var m = this.children[a], w = c + m.size;
            if (c == s && w != c) {
              while (!m.border && m.children.length)
                for (var S = 0;S < m.children.length; S++) {
                  var I = m.children[S];
                  if (I.size) {
                    m = I;
                    break;
                  }
                }
              return m;
            }
            if (s < w)
              return m.descAt(s - c - m.border);
            c = w;
          }
        }
      }, {
        key: "domFromPos",
        value: function(s, a) {
          if (!this.contentDOM)
            return {
              node: this.dom,
              offset: 0,
              atom: s + 1
            };
          var c = 0, m = 0;
          for (var w = 0;c < this.children.length; c++) {
            var S = this.children[c], I = w + S.size;
            if (I > s) {
              m = s - w;
              break;
            }
            w = I;
          }
          if (m)
            return this.children[c].domFromPos(m - this.children[c].border, a);
          for (;c > 0; c--) {
            var W = this.children[c - 1];
            if (W.size || !(W instanceof ee || W instanceof _ && W.side >= 0))
              break;
          }
          if (a <= 0) {
            var le, _e = !0;
            for (;; c--, _e = !1)
              if (le = c ? this.children[c - 1] : null, !le || le.dom.parentNode == this.contentDOM)
                break;
            if (le && a && _e && !le.border && !le.domAtom)
              return le.domFromPos(le.size, a);
            return {
              node: this.contentDOM,
              offset: le ? Oe(le.dom) + 1 : 0
            };
          } else {
            var we, qe = !0;
            for (;; c++, qe = !1)
              if (we = c < this.children.length ? this.children[c] : null, !we || we.dom.parentNode == this.contentDOM)
                break;
            if (we && qe && !we.border && !we.domAtom)
              return we.domFromPos(0, a);
            return {
              node: this.contentDOM,
              offset: we ? Oe(we.dom) : this.contentDOM.childNodes.length
            };
          }
        }
      }, {
        key: "parseRange",
        value: function(s, a) {
          var c = arguments.length > 2 && arguments[2] !== void 0 ? arguments[2] : 0;
          if (this.children.length == 0)
            return {
              node: this.contentDOM,
              from: s,
              to: a,
              fromOffset: 0,
              toOffset: this.contentDOM.childNodes.length
            };
          var m = -1, w = -1;
          for (var S = c, I = 0;; I++) {
            var W = this.children[I], le = S + W.size;
            if (m == -1 && s <= le) {
              var _e = S + W.border;
              if (s >= _e && a <= le - W.border && W.node && W.contentDOM && this.contentDOM.contains(W.contentDOM))
                return W.parseRange(s, a, _e);
              s = S;
              for (var we = I;we > 0; we--) {
                var qe = this.children[we - 1];
                if (qe.size && qe.dom.parentNode == this.contentDOM && !qe.emptyChildAt(1)) {
                  m = Oe(qe.dom) + 1;
                  break;
                }
                s -= qe.size;
              }
              if (m == -1)
                m = 0;
            }
            if (m > -1 && (le > a || I == this.children.length - 1)) {
              a = le;
              for (var at = I + 1;at < this.children.length; at++) {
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
            S = le;
          }
          return {
            node: this.contentDOM,
            from: s,
            to: a,
            fromOffset: m,
            toOffset: w
          };
        }
      }, {
        key: "emptyChildAt",
        value: function(s) {
          if (this.border || !this.contentDOM || !this.children.length)
            return !1;
          var a = this.children[s < 0 ? 0 : this.children.length - 1];
          return a.size == 0 || a.emptyChildAt(s);
        }
      }, {
        key: "domAfterPos",
        value: function(s) {
          var a = this.domFromPos(s, 0), { node: c, offset: m } = a;
          if (!Ue(c) || m == c.childNodes.length)
            throw RangeError("No node after pos " + s);
          return c.childNodes[m];
        }
      }, {
        key: "setSelection",
        value: function(s, a, c) {
          var m = arguments.length > 3 && arguments[3] !== void 0 ? arguments[3] : !1, w = Math.min(s, a), S = Math.max(s, a);
          for (var I = 0, W = 0;I < this.children.length; I++) {
            var le = this.children[I], _e = W + le.size;
            if (w > W && S < _e)
              return le.setSelection(s - W - le.border, a - W - le.border, c, m);
            W = _e;
          }
          var we = this.domFromPos(s, s ? -1 : 1), qe = a == s ? we : this.domFromPos(a, a ? -1 : 1), at = c.root.getSelection(), ut = c.domSelectionRange(), St = !1;
          if ((Le || it) && s == a) {
            var ft = we, { node: Pt, offset: zt } = ft;
            if (G(Pt)) {
              if (St = !!(zt && Pt.nodeValue[zt - 1] == `
`), St && zt == Pt.nodeValue.length)
                for (var Lt = Pt, Vt;Lt; Lt = Lt.parentNode) {
                  if (Vt = Lt.nextSibling) {
                    if (Vt.nodeName == "BR")
                      we = qe = {
                        node: Vt.parentNode,
                        offset: Oe(Vt) + 1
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
          if (Le && ut.focusNode && ut.focusNode != qe.node && Ue(ut.focusNode)) {
            var rn = ut.focusNode.childNodes[ut.focusOffset];
            if (rn && rn.contentEditable == "false")
              m = !0;
          }
          if (!(m || St && it) && be(we.node, we.offset, ut.anchorNode, ut.anchorOffset) && be(qe.node, qe.offset, ut.focusNode, ut.focusOffset))
            return;
          var ln = !1;
          if ((at.extend || s == a) && !(St && Le)) {
            at.collapse(we.node, we.offset);
            try {
              if (s != a)
                at.extend(qe.node, qe.offset);
              ln = !0;
            } catch (Cs) {}
          }
          if (!ln) {
            if (s > a) {
              var tn = we;
              we = qe, qe = tn;
            }
            var Wn = document.createRange();
            Wn.setEnd(qe.node, qe.offset), Wn.setStart(we.node, we.offset), at.removeAllRanges(), at.addRange(Wn);
          }
        }
      }, {
        key: "ignoreMutation",
        value: function(s) {
          return !this.contentDOM && s.type != "selection";
        }
      }, {
        key: "contentLost",
        get: function() {
          return this.contentDOM && this.contentDOM != this.dom && !this.dom.contains(this.contentDOM);
        }
      }, {
        key: "markDirty",
        value: function(s, a) {
          for (var c = 0, m = 0;m < this.children.length; m++) {
            var w = this.children[m], S = c + w.size;
            if (c == S ? s <= S && a >= c : s < S && a > c) {
              var I = c + w.border, W = S - w.border;
              if (s >= I && a <= W) {
                if (this.dirty = s == c || a == S ? It : At, s == I && a == W && (w.contentLost || w.dom.parentNode != this.contentDOM))
                  w.dirty = wt;
                else
                  w.markDirty(s - I, a - I);
                return;
              } else
                w.dirty = w.dom == w.contentDOM && w.dom.parentNode == this.contentDOM && !w.children.length ? It : wt;
            }
            c = S;
          }
          this.dirty = It;
        }
      }, {
        key: "markParentsDirty",
        value: function() {
          var s = 1;
          for (var a = this.parent;a; a = a.parent, s++) {
            var c = s == 1 ? It : At;
            if (a.dirty < c)
              a.dirty = c;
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
        value: function(s) {
          return !1;
        }
      }]), o;
    }(), _ = function(o) {
      R(s, o);
      var l = B(s);
      function s(a, c, m, w) {
        var S;
        Q(this, s);
        var I, W = c.type.toDOM;
        if (typeof W == "function")
          W = W(m, function() {
            if (!I)
              return w;
            if (I.parent)
              return I.parent.posBeforeChild(I);
          });
        if (!c.type.spec.raw) {
          var le = Ue(W) ? W : document.createElement("span");
          if (le != W)
            le.appendChild(W);
          if (!le.hasAttribute("contenteditable"))
            le.contentEditable = "false";
          le.classList.add("ProseMirror-widget");
        }
        return S = l.call(this, a, [], W, null), S.widget = c, S.widget = c, I = ue(S), S;
      }
      return pe(s, [{
        key: "matchesWidget",
        value: function(c) {
          return this.dirty == ht && c.type.eq(this.widget.type);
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
        value: function(c) {
          var m = this.widget.spec.stopEvent;
          return m ? m(c) : !1;
        }
      }, {
        key: "ignoreMutation",
        value: function(c) {
          return c.type != "selection" || this.widget.spec.ignoreSelection;
        }
      }, {
        key: "destroy",
        value: function() {
          this.widget.type.destroy(this.dom), y(q(s.prototype), "destroy", this).call(this);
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
      }]), s;
    }($t), x = function(o) {
      R(s, o);
      var l = B(s);
      function s(a, c, m, w) {
        var S;
        return Q(this, s), S = l.call(this, a, [], c, null), S.textDOM = m, S.text = w, S;
      }
      return pe(s, [{
        key: "size",
        get: function() {
          return this.text.length;
        }
      }, {
        key: "localPosFromDOM",
        value: function(c, m) {
          if (c != this.textDOM)
            return this.posAtStart + (m ? this.size : 0);
          return this.posAtStart + m;
        }
      }, {
        key: "domFromPos",
        value: function(c) {
          return {
            node: this.textDOM,
            offset: c
          };
        }
      }, {
        key: "ignoreMutation",
        value: function(c) {
          return c.type === "characterData" && c.target.nodeValue == c.oldValue;
        }
      }]), s;
    }($t), u = function(o) {
      R(s, o);
      var l = B(s);
      function s(a, c, m, w, S) {
        var I;
        return Q(this, s), I = l.call(this, a, [], m, w), I.mark = c, I.spec = S, I;
      }
      return pe(s, [{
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
        value: function(c) {
          return this.dirty != wt && this.mark.eq(c);
        }
      }, {
        key: "markDirty",
        value: function(c, m) {
          if (y(q(s.prototype), "markDirty", this).call(this, c, m), this.dirty != ht) {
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
        value: function(c, m, w) {
          var S = s.create(this.parent, this.mark, !0, w), I = this.children, W = this.size;
          if (m < W)
            I = No(I, m, W, w);
          if (c > 0)
            I = No(I, 0, c, w);
          for (var le = 0;le < I.length; le++)
            I[le].parent = S;
          return S.children = I, S;
        }
      }, {
        key: "ignoreMutation",
        value: function(c) {
          return this.spec.ignoreMutation ? this.spec.ignoreMutation(c) : y(q(s.prototype), "ignoreMutation", this).call(this, c);
        }
      }, {
        key: "destroy",
        value: function() {
          if (this.spec.destroy)
            this.spec.destroy();
          y(q(s.prototype), "destroy", this).call(this);
        }
      }], [{
        key: "create",
        value: function(c, m, w, S) {
          var I = S.nodeViews[m.type.name], W = I && I(m, S, w);
          if (!W || !W.dom)
            W = ze.DOMSerializer.renderSpec(document, m.type.spec.toDOM(m, w), null, m.attrs);
          return new s(c, m, W.dom, W.contentDOM || W.dom, W);
        }
      }]), s;
    }($t), g = function(o) {
      R(s, o);
      var l = B(s);
      function s(a, c, m, w, S, I, W) {
        var le;
        return Q(this, s), le = l.call(this, a, [], S, I), le.node = c, le.outerDeco = m, le.innerDeco = w, le.nodeDOM = W, le;
      }
      return pe(s, [{
        key: "parseRule",
        value: function(c) {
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
              var I = this.children[S];
              if (this.dom.contains(I.dom.parentNode)) {
                w.contentElement = I.dom.parentNode;
                break;
              }
            }
            if (!w.contentElement) {
              var W = c && c.find(function(le) {
                return Ue(le) && c.indexOf(le.parentNode) < 0 && m.dom.contains(le);
              });
              if (W)
                w.contentElement = W;
              else
                w.getContent = function() {
                  return ze.Fragment.empty;
                };
            }
          }
          return w;
        }
      }, {
        key: "matchesNode",
        value: function(c, m, w) {
          return this.dirty == ht && c.eq(this.node) && cn(m, this.outerDeco) && w.eq(this.innerDeco);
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
        value: function(c, m) {
          var w = this, S = this.node.inlineContent, I = m, W = c.composing ? this.localCompositionInfo(c, m) : null, le = W && W.pos > -1 ? W : null, _e = W && W.pos < 0, we = new Qn(this, le && le.node, c), qe = this.node.inlineContent, at = qe && this.node.isBlock;
          if (xs(this.node, this.innerDeco, function(ut, St, ft) {
            if (ut.spec.marks)
              we.syncToMarks(ut.spec.marks, S, c, St);
            else if (ut.type.side >= 0 && !ft)
              we.syncToMarks(St == w.node.childCount ? ze.Mark.none : w.node.child(St).marks, S, c, St);
            we.placeWidget(ut, c, I);
          }, function(ut, St, ft, Pt) {
            if (we.syncToMarks(ut.marks, S, c, Pt), at && ut.isAtom && !ut.isText)
              we.addHackNode("IMG", we.top);
            var zt;
            if (we.findNodeMatch(ut, St, ft, Pt))
              ;
            else if (_e && c.state.selection.from > I && c.state.selection.to < I + ut.nodeSize && (zt = we.findIndexWithChild(W.node)) > -1 && we.updateNodeAt(ut, St, ft, zt, c))
              ;
            else if (we.updateNextNode(ut, St, ft, c, Pt, I))
              ;
            else
              we.addNode(ut, St, ft, c, I);
            if (I += ut.nodeSize, qe)
              at = ut.isAtom && !ut.isText;
          }), we.syncToMarks([], S, c, 0), this.node.isTextblock)
            we.addTextblockHacks();
          if (we.destroyRest(), we.changed || this.dirty == It) {
            if (le)
              this.protectLocalComposition(c, le);
            if (Ae(this.contentDOM, this.children, c), Mt)
              qi(this.dom);
          }
        }
      }, {
        key: "localCompositionInfo",
        value: function(c, m) {
          var w = c.state.selection, { from: S, to: I } = w;
          if (!(c.state.selection instanceof $e.TextSelection) || S < m || I > m + this.node.content.size)
            return null;
          var W = c.input.compositionNode;
          if (!W || !this.dom.contains(W.parentNode))
            return null;
          if (this.node.inlineContent) {
            var le = W.nodeValue, _e = Ji(this.node.content, le, S - m, I - m);
            return _e < 0 ? null : {
              node: W,
              pos: _e,
              text: le
            };
          } else
            return {
              node: W,
              pos: -1,
              text: ""
            };
        }
      }, {
        key: "protectLocalComposition",
        value: function(c, m) {
          var { node: w, pos: S, text: I } = m;
          if (this.getDesc(w))
            return;
          var W = w;
          for (;; W = W.parentNode) {
            if (W.parentNode == this.contentDOM)
              break;
            while (W.previousSibling)
              W.parentNode.removeChild(W.previousSibling);
            while (W.nextSibling)
              W.parentNode.removeChild(W.nextSibling);
            if (W.pmViewDesc)
              W.pmViewDesc = void 0;
          }
          var le = new x(this, W, w, I);
          c.input.compositionNodes.push(le), this.children = No(this.children, S, S + I.length, c, le);
        }
      }, {
        key: "update",
        value: function(c, m, w, S) {
          if (this.dirty == wt || !c.sameMarkup(this.node))
            return !1;
          return this.updateInner(c, m, w, S), !0;
        }
      }, {
        key: "updateInner",
        value: function(c, m, w, S) {
          if (this.updateOuterDeco(m), this.node = c, this.innerDeco = w, this.contentDOM)
            this.updateChildren(S, this.posAtStart);
          this.dirty = ht;
        }
      }, {
        key: "updateOuterDeco",
        value: function(c) {
          if (cn(c, this.outerDeco))
            return;
          var m = !Ue(this.nodeDOM), w = this.dom;
          if (this.dom = pt(this.dom, this.nodeDOM, nt(this.outerDeco, this.node, m), nt(c, this.node, m)), this.dom != w)
            w.pmViewDesc = void 0, this.dom.pmViewDesc = this;
          this.outerDeco = c;
        }
      }, {
        key: "selectNode",
        value: function() {
          if (Ue(this.nodeDOM)) {
            if (this.nodeDOM.classList.add("ProseMirror-selectednode"), this.contentDOM || !this.node.type.spec.draggable)
              this.nodeDOM.draggable = !0;
          }
        }
      }, {
        key: "deselectNode",
        value: function() {
          if (Ue(this.nodeDOM)) {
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
        value: function(c, m, w, S, I, W) {
          var le = I.nodeViews[m.type.name], _e, we = le && le(m, I, function() {
            if (!_e)
              return W;
            if (_e.parent)
              return _e.parent.posBeforeChild(_e);
          }, w, S), qe = we && we.dom, at = we && we.contentDOM;
          if (m.isText) {
            if (!qe)
              qe = document.createTextNode(m.text);
            else if (!G(qe))
              throw RangeError("Text must be rendered as a DOM text node");
          } else if (!qe) {
            var ut = ze.DOMSerializer.renderSpec(document, m.type.spec.toDOM(m), null, m.attrs);
            qe = ut.dom, at = ut.contentDOM;
          }
          if (!at && !m.isText && qe.nodeName != "BR") {
            if (!qe.hasAttribute("contenteditable"))
              qe.contentEditable = "false";
            if (m.type.spec.draggable)
              qe.draggable = !0;
          }
          var St = qe;
          if (qe = Gt(qe, w, m), we)
            return _e = new ae(c, m, w, S, qe, at || null, St, we);
          else if (m.isText)
            return new z(c, m, w, S, qe, St);
          else
            return new s(c, m, w, S, qe, at || null, St);
        }
      }]), s;
    }($t);
    function E(o, l, s, a, c) {
      Gt(a, l, o);
      var m = new g(void 0, o, l, s, a, a, a);
      if (m.contentDOM)
        m.updateChildren(c, 0);
      return m;
    }
    var z = function(o) {
      R(s, o);
      var l = B(s);
      function s(a, c, m, w, S, I) {
        return Q(this, s), l.call(this, a, c, m, w, S, null, I);
      }
      return pe(s, [{
        key: "parseRule",
        value: function() {
          var c = this.nodeDOM.parentNode;
          while (c && c != this.dom && !c.pmIsDeco)
            c = c.parentNode;
          return {
            skip: c || !0
          };
        }
      }, {
        key: "update",
        value: function(c, m, w, S) {
          if (this.dirty == wt || this.dirty != ht && !this.inParent() || !c.sameMarkup(this.node))
            return !1;
          if (this.updateOuterDeco(m), (this.dirty != ht || c.text != this.node.text) && c.text != this.nodeDOM.nodeValue) {
            if (this.nodeDOM.nodeValue = c.text, S.trackWrites == this.nodeDOM)
              S.trackWrites = null;
          }
          return this.node = c, this.dirty = ht, !0;
        }
      }, {
        key: "inParent",
        value: function() {
          var c = this.parent.contentDOM;
          for (var m = this.nodeDOM;m; m = m.parentNode)
            if (m == c)
              return !0;
          return !1;
        }
      }, {
        key: "domFromPos",
        value: function(c) {
          return {
            node: this.nodeDOM,
            offset: c
          };
        }
      }, {
        key: "localPosFromDOM",
        value: function(c, m, w) {
          if (c == this.nodeDOM)
            return this.posAtStart + Math.min(m, this.node.text.length);
          return y(q(s.prototype), "localPosFromDOM", this).call(this, c, m, w);
        }
      }, {
        key: "ignoreMutation",
        value: function(c) {
          return c.type != "characterData" && c.type != "selection";
        }
      }, {
        key: "slice",
        value: function(c, m, w) {
          var S = this.node.cut(c, m), I = document.createTextNode(S.text);
          return new s(this.parent, S, this.outerDeco, this.innerDeco, I, I);
        }
      }, {
        key: "markDirty",
        value: function(c, m) {
          if (y(q(s.prototype), "markDirty", this).call(this, c, m), this.dom != this.nodeDOM && (c == 0 || m == this.nodeDOM.nodeValue.length))
            this.dirty = wt;
        }
      }, {
        key: "domAtom",
        get: function() {
          return !1;
        }
      }, {
        key: "isText",
        value: function(c) {
          return this.node.text == c;
        }
      }]), s;
    }(g), ee = function(o) {
      R(s, o);
      var l = B(s);
      function s() {
        return Q(this, s), l.apply(this, arguments);
      }
      return pe(s, [{
        key: "parseRule",
        value: function() {
          return {
            ignore: !0
          };
        }
      }, {
        key: "matchesHack",
        value: function(c) {
          return this.dirty == ht && this.dom.nodeName == c;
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
      }]), s;
    }($t), ae = function(o) {
      R(s, o);
      var l = B(s);
      function s(a, c, m, w, S, I, W, le) {
        var _e;
        return Q(this, s), _e = l.call(this, a, c, m, w, S, I, W), _e.spec = le, _e;
      }
      return pe(s, [{
        key: "update",
        value: function(c, m, w, S) {
          if (this.dirty == wt)
            return !1;
          if (this.spec.update && (this.node.type == c.type || this.spec.multiType)) {
            var I = this.spec.update(c, m, w);
            if (I)
              this.updateInner(c, m, w, S);
            return I;
          } else if (!this.contentDOM && !c.isLeaf)
            return !1;
          else
            return y(q(s.prototype), "update", this).call(this, c, m, w, S);
        }
      }, {
        key: "selectNode",
        value: function() {
          this.spec.selectNode ? this.spec.selectNode() : y(q(s.prototype), "selectNode", this).call(this);
        }
      }, {
        key: "deselectNode",
        value: function() {
          this.spec.deselectNode ? this.spec.deselectNode() : y(q(s.prototype), "deselectNode", this).call(this);
        }
      }, {
        key: "setSelection",
        value: function(c, m, w, S) {
          this.spec.setSelection ? this.spec.setSelection(c, m, w.root) : y(q(s.prototype), "setSelection", this).call(this, c, m, w, S);
        }
      }, {
        key: "destroy",
        value: function() {
          if (this.spec.destroy)
            this.spec.destroy();
          y(q(s.prototype), "destroy", this).call(this);
        }
      }, {
        key: "stopEvent",
        value: function(c) {
          return this.spec.stopEvent ? this.spec.stopEvent(c) : !1;
        }
      }, {
        key: "ignoreMutation",
        value: function(c) {
          return this.spec.ignoreMutation ? this.spec.ignoreMutation(c) : y(q(s.prototype), "ignoreMutation", this).call(this, c);
        }
      }]), s;
    }(g);
    function Ae(o, l, s) {
      var a = o.firstChild, c = !1;
      for (var m = 0;m < l.length; m++) {
        var w = l[m], S = w.dom;
        if (S.parentNode == o) {
          while (S != a)
            a = Pn(a), c = !0;
          a = a.nextSibling;
        } else
          c = !0, o.insertBefore(S, a);
        if (w instanceof u) {
          var I = a ? a.previousSibling : o.lastChild;
          Ae(w.contentDOM, w.children, s), a = I ? I.nextSibling : o.firstChild;
        }
      }
      while (a)
        a = Pn(a), c = !0;
      if (c && s.trackWrites == o)
        s.trackWrites = null;
    }
    var je = function(l) {
      if (l)
        this.nodeName = l;
    };
    je.prototype = Object.create(null);
    var tt = [new je];
    function nt(o, l, s) {
      if (o.length == 0)
        return tt;
      var a = s ? tt[0] : new je, c = [a];
      for (var m = 0;m < o.length; m++) {
        var w = o[m].type.attrs;
        if (!w)
          continue;
        if (w.nodeName)
          c.push(a = new je(w.nodeName));
        for (var S in w) {
          var I = w[S];
          if (I == null)
            continue;
          if (s && c.length == 1)
            c.push(a = new je(l.isInline ? "span" : "div"));
          if (S == "class")
            a.class = (a.class ? a.class + " " : "") + I;
          else if (S == "style")
            a.style = (a.style ? a.style + ";" : "") + I;
          else if (S != "nodeName")
            a[S] = I;
        }
      }
      return c;
    }
    function pt(o, l, s, a) {
      if (s == tt && a == tt)
        return l;
      var c = l;
      for (var m = 0;m < a.length; m++) {
        var w = a[m], S = s[m];
        if (m) {
          var I = void 0;
          if (S && S.nodeName == w.nodeName && c != o && (I = c.parentNode) && I.nodeName.toLowerCase() == w.nodeName)
            c = I;
          else
            I = document.createElement(w.nodeName), I.pmIsDeco = !0, I.appendChild(c), S = tt[0], c = I;
        }
        Ot(c, S || tt[0], w);
      }
      return c;
    }
    function Ot(o, l, s) {
      for (var a in l)
        if (a != "class" && a != "style" && a != "nodeName" && !(a in s))
          o.removeAttribute(a);
      for (var c in s)
        if (c != "class" && c != "style" && c != "nodeName" && s[c] != l[c])
          o.setAttribute(c, s[c]);
      if (l.class != s.class) {
        var m = l.class ? l.class.split(" ").filter(Boolean) : [], w = s.class ? s.class.split(" ").filter(Boolean) : [];
        for (var S = 0;S < m.length; S++)
          if (w.indexOf(m[S]) == -1)
            o.classList.remove(m[S]);
        for (var I = 0;I < w.length; I++)
          if (m.indexOf(w[I]) == -1)
            o.classList.add(w[I]);
        if (o.classList.length == 0)
          o.removeAttribute("class");
      }
      if (l.style != s.style) {
        if (l.style) {
          var W = /\s*([\w\-\xa1-\uffff]+)\s*:(?:"(?:\x5c.|[^"])*"|'(?:\x5c.|[^'])*'|\(.*?\)|[^;])*/g, le;
          while (le = W.exec(l.style))
            o.style.removeProperty(le[1]);
        }
        if (s.style)
          o.style.cssText += s.style;
      }
    }
    function Gt(o, l, s) {
      return pt(o, o, tt, nt(l, s, !Ue(o)));
    }
    function cn(o, l) {
      if (o.length != l.length)
        return !1;
      for (var s = 0;s < o.length; s++)
        if (!o[s].type.eq(l[s].type))
          return !1;
      return !0;
    }
    function Pn(o) {
      var l = o.nextSibling;
      return o.parentNode.removeChild(o), l;
    }
    var Qn = function() {
      function o(l, s, a) {
        Q(this, o), this.lock = s, this.view = a, this.index = 0, this.stack = [], this.changed = !1, this.top = l, this.preMatch = Jr(l.node.content, l);
      }
      return pe(o, [{
        key: "destroyBetween",
        value: function(s, a) {
          if (s == a)
            return;
          for (var c = s;c < a; c++)
            this.top.children[c].destroy();
          this.top.children.splice(s, a - s), this.changed = !0;
        }
      }, {
        key: "destroyRest",
        value: function() {
          this.destroyBetween(this.index, this.top.children.length);
        }
      }, {
        key: "syncToMarks",
        value: function(s, a, c, m) {
          var w = 0, S = this.stack.length >> 1, I = Math.min(S, s.length);
          while (w < I && (w == S - 1 ? this.top : this.stack[w + 1 << 1]).matchesMark(s[w]) && s[w].type.spec.spanning !== !1)
            w++;
          while (w < S)
            this.destroyRest(), this.top.dirty = ht, this.index = this.stack.pop(), this.top = this.stack.pop(), S--;
          while (S < s.length) {
            this.stack.push(this.top, this.index + 1);
            var W = -1, le = this.top.children.length;
            if (m < this.preMatch.index)
              le = Math.min(this.index + 3, le);
            for (var _e = this.index;_e < le; _e++) {
              var we = this.top.children[_e];
              if (we.matchesMark(s[S]) && !this.isLocked(we.dom)) {
                W = _e;
                break;
              }
            }
            if (W < 0 && this.index < this.top.children.length) {
              var qe = this.top.children[this.index];
              if (qe instanceof u && qe.dirty != wt && qe.mark.type == s[S].type && qe.spec.update && !this.isLocked(qe.dom) && qe.spec.update(s[S]))
                qe.mark = s[S], W = this.index, this.changed = !0;
            }
            if (W > -1) {
              if (W > this.index)
                this.changed = !0, this.destroyBetween(this.index, W);
              this.top = this.top.children[this.index];
            } else {
              var at = u.create(this.top, s[S], a, c);
              this.top.children.splice(this.index, 0, at), this.top = at, this.changed = !0;
            }
            this.index = 0, S++;
          }
        }
      }, {
        key: "findNodeMatch",
        value: function(s, a, c, m) {
          var w = -1, S;
          if (m >= this.preMatch.index && (S = this.preMatch.matches[m - this.preMatch.index]).parent == this.top && S.matchesNode(s, a, c))
            w = this.top.children.indexOf(S, this.index);
          else
            for (var I = this.index, W = Math.min(this.top.children.length, I + 5);I < W; I++) {
              var le = this.top.children[I];
              if (le.matchesNode(s, a, c) && !this.preMatch.matched.has(le)) {
                w = I;
                break;
              }
            }
          if (w < 0)
            return !1;
          return this.destroyBetween(this.index, w), this.index++, !0;
        }
      }, {
        key: "updateNodeAt",
        value: function(s, a, c, m, w) {
          var S = this.top.children[m];
          if (S.dirty == wt && S.dom == S.contentDOM)
            S.dirty = It;
          if (!S.update(s, a, c, w))
            return !1;
          return this.destroyBetween(this.index, m), this.index++, !0;
        }
      }, {
        key: "findIndexWithChild",
        value: function(s) {
          for (;; ) {
            var a = s.parentNode;
            if (!a)
              return -1;
            if (a == this.top.contentDOM) {
              var c = s.pmViewDesc;
              if (c) {
                for (var m = this.index;m < this.top.children.length; m++)
                  if (this.top.children[m] == c)
                    return m;
              }
              return -1;
            }
            s = a;
          }
        }
      }, {
        key: "updateNextNode",
        value: function(s, a, c, m, w, S) {
          for (var I = this.index;I < this.top.children.length; I++) {
            var W = this.top.children[I];
            if (W instanceof g) {
              var le = this.preMatch.matched.get(W);
              if (le != null && le != w)
                return !1;
              var _e = W.dom, we = void 0, qe = this.isLocked(_e) && !(s.isText && W.node && W.node.isText && W.nodeDOM.nodeValue == s.text && W.dirty != wt && cn(a, W.outerDeco));
              if (!qe && W.update(s, a, c, m)) {
                if (this.destroyBetween(this.index, I), W.dom != _e)
                  this.changed = !0;
                return this.index++, !0;
              } else if (!qe && (we = this.recreateWrapper(W, s, a, c, m, S))) {
                if (this.destroyBetween(this.index, I), this.top.children[this.index] = we, we.contentDOM)
                  we.dirty = It, we.updateChildren(m, S + 1), we.dirty = ht;
                return this.changed = !0, this.index++, !0;
              }
              break;
            }
          }
          return !1;
        }
      }, {
        key: "recreateWrapper",
        value: function(s, a, c, m, w, S) {
          if (s.dirty || a.isAtom || !s.children.length || !s.node.content.eq(a.content) || !cn(c, s.outerDeco) || !m.eq(s.innerDeco))
            return null;
          var I = g.create(this.top, a, c, m, w, S);
          if (I.contentDOM) {
            I.children = s.children, s.children = [];
            var W = d(I.children), le;
            try {
              for (W.s();!(le = W.n()).done; ) {
                var _e = le.value;
                _e.parent = I;
              }
            } catch (we) {
              W.e(we);
            } finally {
              W.f();
            }
          }
          return s.destroy(), I;
        }
      }, {
        key: "addNode",
        value: function(s, a, c, m, w) {
          var S = g.create(this.top, s, a, c, m, w);
          if (S.contentDOM)
            S.updateChildren(m, w + 1);
          this.top.children.splice(this.index++, 0, S), this.changed = !0;
        }
      }, {
        key: "placeWidget",
        value: function(s, a, c) {
          var m = this.index < this.top.children.length ? this.top.children[this.index] : null;
          if (m && m.matchesWidget(s) && (s == m.widget || !m.widget.type.toDOM.parentNode))
            this.index++;
          else {
            var w = new _(this.top, s, a, c);
            this.top.children.splice(this.index++, 0, w), this.changed = !0;
          }
        }
      }, {
        key: "addTextblockHacks",
        value: function() {
          var s = this.top.children[this.index - 1], a = this.top;
          while (s instanceof u)
            a = s, s = a.children[a.children.length - 1];
          if (!s || !(s instanceof z) || /\n$/.test(s.node.text) || this.view.requiresGeckoHackNode && /\s$/.test(s.node.text)) {
            if ((it || Ge) && s && s.dom.contentEditable == "false")
              this.addHackNode("IMG", a);
            this.addHackNode("BR", this.top);
          }
        }
      }, {
        key: "addHackNode",
        value: function(s, a) {
          if (a == this.top && this.index < a.children.length && a.children[this.index].matchesHack(s))
            this.index++;
          else {
            var c = document.createElement(s);
            if (s == "IMG")
              c.className = "ProseMirror-separator", c.alt = "";
            if (s == "BR")
              c.className = "ProseMirror-trailingBreak";
            var m = new ee(this.top, [], c, null);
            if (a != this.top)
              a.children.push(m);
            else
              a.children.splice(this.index++, 0, m);
            this.changed = !0;
          }
        }
      }, {
        key: "isLocked",
        value: function(s) {
          return this.lock && (s == this.lock || Ue(s) && s.contains(this.lock.parentNode));
        }
      }]), o;
    }();
    function Jr(o, l) {
      var s = l, a = s.children.length, c = o.childCount, m = /* @__PURE__ */ new Map, w = [];
      e:
        while (c > 0) {
          var S = void 0;
          for (;; )
            if (a) {
              var I = s.children[a - 1];
              if (I instanceof u)
                s = I, a = I.children.length;
              else {
                S = I, a--;
                break;
              }
            } else if (s == l)
              break e;
            else
              a = s.parent.children.indexOf(s), s = s.parent;
          var W = S.node;
          if (!W)
            continue;
          if (W != o.child(c - 1))
            break;
          --c, m.set(S, c), w.push(S);
        }
      return {
        index: c,
        matched: m,
        matches: w.reverse()
      };
    }
    function Ki(o, l) {
      return o.type.side - l.type.side;
    }
    function xs(o, l, s, a) {
      var c = l.locals(o), m = 0;
      if (c.length == 0) {
        for (var w = 0;w < o.childCount; w++) {
          var S = o.child(w);
          a(S, c, l.forChild(m, S), w), m += S.nodeSize;
        }
        return;
      }
      var I = 0, W = [], le = null;
      for (var _e = 0;; ) {
        var we = void 0, qe = void 0;
        while (I < c.length && c[I].to == m) {
          var at = c[I++];
          if (at.widget)
            if (!we)
              we = at;
            else
              (qe || (qe = [we])).push(at);
        }
        if (we)
          if (qe) {
            qe.sort(Ki);
            for (var ut = 0;ut < qe.length; ut++)
              s(qe[ut], _e, !!le);
          } else
            s(we, _e, !!le);
        var St = void 0, ft = void 0;
        if (le)
          ft = -1, St = le, le = null;
        else if (_e < o.childCount)
          ft = _e, St = o.child(_e++);
        else
          break;
        for (var Pt = 0;Pt < W.length; Pt++)
          if (W[Pt].to <= m)
            W.splice(Pt--, 1);
        while (I < c.length && c[I].from <= m && c[I].to > m)
          W.push(c[I++]);
        var zt = m + St.nodeSize;
        if (St.isText) {
          var Lt = zt;
          if (I < c.length && c[I].from < Lt)
            Lt = c[I].from;
          for (var Vt = 0;Vt < W.length; Vt++)
            if (W[Vt].to < Lt)
              Lt = W[Vt].to;
          if (Lt < zt)
            le = St.cut(Lt - m), St = St.cut(0, Lt - m), zt = Lt, ft = -1;
        } else
          while (I < c.length && c[I].to < zt)
            I++;
        var Kt = St.isInline && !St.isLeaf ? W.filter(function(Zt) {
          return !Zt.inline;
        }) : W.slice();
        a(St, Kt, l.forChild(m, St), ft), m = zt;
      }
    }
    function qi(o) {
      if (o.nodeName == "UL" || o.nodeName == "OL") {
        var l = o.style.cssText;
        o.style.cssText = l + "; list-style: square !important", window.getComputedStyle(o).listStyle, o.style.cssText = l;
      }
    }
    function Ji(o, l, s, a) {
      for (var c = 0, m = 0;c < o.childCount && m <= a; ) {
        var w = o.child(c++), S = m;
        if (m += w.nodeSize, !w.isText)
          continue;
        var I = w.text;
        while (c < o.childCount) {
          var W = o.child(c++);
          if (m += W.nodeSize, !W.isText)
            break;
          I += W.text;
        }
        if (m >= s) {
          if (m >= a && I.slice(a - l.length - S, a - S) == l)
            return a - l.length;
          var le = S < a ? I.lastIndexOf(l, a - S - 1) : -1;
          if (le >= 0 && le + l.length + S >= s)
            return S + le;
          if (s == a && I.length >= a + l.length - S && I.slice(a - S, a - S + l.length) == l)
            return a;
        }
      }
      return -1;
    }
    function No(o, l, s, a, c) {
      var m = [];
      for (var w = 0, S = 0;w < o.length; w++) {
        var I = o[w], W = S, le = S += I.size;
        if (W >= s || le <= l)
          m.push(I);
        else {
          if (W < l)
            m.push(I.slice(0, l - W, a));
          if (c)
            m.push(c), c = void 0;
          if (le > s)
            m.push(I.slice(s - W, I.size, a));
        }
      }
      return m;
    }
    function k(o) {
      var l = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : null, s = o.domSelectionRange(), a = o.state.doc;
      if (!s.focusNode)
        return null;
      var c = o.docView.nearestDesc(s.focusNode), m = c && c.size == 0, w = o.docView.posFromDOM(s.focusNode, s.focusOffset, 1);
      if (w < 0)
        return null;
      var S = a.resolve(w), I, W;
      if (ot(s)) {
        I = w;
        while (c && !c.node)
          c = c.parent;
        if (c && c.node.isAtom && $e.NodeSelection.isSelectable(c.node) && c.parent && !(c.node.isInline && He(s.focusNode, s.focusOffset, c.dom))) {
          var le = c.posBefore;
          W = new $e.NodeSelection(w == le ? S : a.resolve(le));
        } else if (Le && l == "key" && w > o.state.selection.to && Ue(s.focusNode) && s.focusOffset == s.focusNode.childNodes.length && c && c.posAtStart > o.state.selection.to)
          for (var _e = s.focusNode;; _e = _e.parentNode) {
            if (getComputedStyle(_e).overflow != "visible") {
              W = $e.Selection.findFrom(a.resolve(c.posAtStart), 1);
              break;
            }
            if (_e == c.dom || _e.nextSibling || !_e.parentNode || !Ue(_e.parentNode))
              break;
          }
      } else {
        if (s instanceof o.dom.ownerDocument.defaultView.Selection && s.rangeCount > 1) {
          var we = w, qe = w;
          for (var at = 0;at < s.rangeCount; at++) {
            var ut = s.getRangeAt(at);
            we = Math.min(we, o.docView.posFromDOM(ut.startContainer, ut.startOffset, 1)), qe = Math.max(qe, o.docView.posFromDOM(ut.endContainer, ut.endOffset, -1));
          }
          if (we < 0)
            return null;
          var St = qe == o.state.selection.anchor ? [qe, we] : [we, qe], ft = r(St, 2);
          I = ft[0], w = ft[1], S = a.resolve(w);
        } else
          I = o.docView.posFromDOM(s.anchorNode, s.anchorOffset, 1);
        if (I < 0)
          return null;
      }
      var Pt = a.resolve(I);
      if (!W) {
        var zt = l == "pointer" || o.state.selection.head < S.pos && !m ? 1 : -1;
        W = Ie(o, Pt, S, zt);
      }
      return W;
    }
    function b(o) {
      return o.editable ? o.hasFocus() : lt(o) && document.activeElement && document.activeElement.contains(o.dom);
    }
    function N(o) {
      var l = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : !1, s = o.state.selection;
      if (ve(o, s), !b(o))
        return;
      var a = o.input.mouseDown;
      if (!l && Ge && a) {
        var c = o.domSelectionRange(), m = o.domObserver.currentSelection;
        if (c.anchorNode && m.anchorNode && be(c.anchorNode, c.anchorOffset, m.anchorNode, m.anchorOffset) && a.delaySelUpdate()) {
          o.domObserver.setCurSelection();
          return;
        }
      }
      if (o.domObserver.disconnectSelection(), o.cursorWrapper)
        ie(o);
      else {
        var { anchor: w, head: S } = s, I, W;
        if (O && !(s instanceof $e.TextSelection)) {
          if (!s.$from.parent.inlineContent)
            I = D(o, s.from);
          if (!s.empty && !s.$from.parent.inlineContent)
            W = D(o, s.to);
        }
        if (o.docView.setSelection(w, S, o, l), O) {
          if (I)
            te(I);
          if (W)
            te(W);
        }
        if (s.visible)
          o.dom.classList.remove("ProseMirror-hideselection");
        else if (o.dom.classList.add("ProseMirror-hideselection"), "onselectionchange" in document)
          he(o);
      }
      o.domObserver.setCurSelection(), o.domObserver.connectSelection();
    }
    var O = it || Ge && st < 63;
    function D(o, l) {
      var s = o.docView.domFromPos(l, 0), { node: a, offset: c } = s, m = c < a.childNodes.length ? a.childNodes[c] : null, w = c ? a.childNodes[c - 1] : null;
      if (it && m && m.contentEditable == "false")
        return H(m);
      if ((!m || m.contentEditable == "false") && (!w || w.contentEditable == "false")) {
        if (m)
          return H(m);
        else if (w)
          return H(w);
      }
    }
    function H(o) {
      if (o.contentEditable = "true", it && o.draggable)
        o.draggable = !1, o.wasDraggable = !0;
      return o;
    }
    function te(o) {
      if (o.contentEditable = "false", o.wasDraggable)
        o.draggable = !0, o.wasDraggable = null;
    }
    function he(o) {
      var l = o.dom.ownerDocument;
      l.removeEventListener("selectionchange", o.input.hideSelectionGuard);
      var s = o.domSelectionRange(), { anchorNode: a, anchorOffset: c } = s;
      l.addEventListener("selectionchange", o.input.hideSelectionGuard = function() {
        if (s.anchorNode != a || s.anchorOffset != c)
          l.removeEventListener("selectionchange", o.input.hideSelectionGuard), setTimeout(function() {
            if (!b(o) || o.state.selection.visible)
              o.dom.classList.remove("ProseMirror-hideselection");
          }, 20);
      });
    }
    function ie(o) {
      var l = o.domSelection();
      if (!l)
        return;
      var s = o.cursorWrapper.dom, a = s.nodeName == "IMG";
      if (a)
        l.collapse(s.parentNode, Oe(s) + 1);
      else
        l.collapse(s, 0);
      if (!a && !o.state.selection.visible && oe && Pe <= 11)
        s.disabled = !0, s.disabled = !1;
    }
    function ve(o, l) {
      if (l instanceof $e.NodeSelection) {
        var s = o.docView.descAt(l.from);
        if (s != o.lastSelectedViewDesc) {
          if (xe(o), s)
            s.selectNode();
          o.lastSelectedViewDesc = s;
        }
      } else
        xe(o);
    }
    function xe(o) {
      if (o.lastSelectedViewDesc) {
        if (o.lastSelectedViewDesc.parent)
          o.lastSelectedViewDesc.deselectNode();
        o.lastSelectedViewDesc = void 0;
      }
    }
    function Ie(o, l, s, a) {
      return o.someProp("createSelectionBetween", function(c) {
        return c(o, l, s);
      }) || $e.TextSelection.between(l, s, a);
    }
    function Je(o) {
      if (o.editable && !o.hasFocus())
        return !1;
      return lt(o);
    }
    function lt(o) {
      var l = o.domSelectionRange();
      if (!l.anchorNode)
        return !1;
      try {
        return Se(o.dom, l.anchorNode) && (o.editable || Se(o.dom, l.focusNode));
      } catch (s) {
        return !1;
      }
    }
    function yt(o) {
      var l = o.docView.domFromPos(o.state.selection.anchor, 0), s = o.domSelectionRange();
      return be(l.node, l.offset, s.anchorNode, s.anchorOffset);
    }
    function Wt(o, l) {
      var s = o.selection, { $anchor: a, $head: c } = s, m = l > 0 ? a.max(c) : a.min(c), w = !m.parent.inlineContent ? m : m.depth ? o.doc.resolve(l > 0 ? m.after() : m.before()) : null;
      return w && $e.Selection.findFrom(w, l);
    }
    function Ft(o, l) {
      return o.dispatch(o.state.tr.setSelection(l).scrollIntoView()), !0;
    }
    function Xt(o, l, s) {
      var a = o.state.selection;
      if (a instanceof $e.TextSelection) {
        if (s.indexOf("s") > -1) {
          var c = a.$head, m = c.textOffset ? null : l < 0 ? c.nodeBefore : c.nodeAfter;
          if (!m || m.isText || !m.isLeaf)
            return !1;
          var w = o.state.doc.resolve(c.pos + m.nodeSize * (l < 0 ? -1 : 1));
          return Ft(o, new $e.TextSelection(a.$anchor, w));
        } else if (!a.empty)
          return !1;
        else if (o.endOfTextblock(l > 0 ? "forward" : "backward")) {
          var S = Wt(o.state, l);
          if (S && S instanceof $e.NodeSelection)
            return Ft(o, S);
          return !1;
        } else if (!(gt && s.indexOf("m") > -1)) {
          var I = a.$head, W = I.textOffset ? null : l < 0 ? I.nodeBefore : I.nodeAfter, le;
          if (!W || W.isText)
            return !1;
          var _e = l < 0 ? I.pos - W.nodeSize : I.pos;
          if (!(W.isAtom || (le = o.docView.descAt(_e)) && !le.contentDOM))
            return !1;
          if ($e.NodeSelection.isSelectable(W))
            return Ft(o, new $e.NodeSelection(l < 0 ? o.state.doc.resolve(I.pos - W.nodeSize) : I));
          else
            return Ft(o, new $e.TextSelection(o.state.doc.resolve(l < 0 ? _e : _e + W.nodeSize)));
        }
      } else if (a instanceof $e.NodeSelection && a.node.isInline)
        return Ft(o, new $e.TextSelection(l > 0 ? a.$to : a.$from));
      else {
        var we = Wt(o.state, l);
        if (we)
          return Ft(o, we);
        return !1;
      }
    }
    function gn(o, l) {
      var s = o.pmViewDesc;
      return s ? s.size == 0 && (l < 0 || o.nextSibling || o.nodeName != "BR") : Ue(o) && o.contentEditable == "false";
    }
    function An(o, l) {
      return l < 0 ? Ao(o) : Zn(o);
    }
    function Ao(o) {
      var l = o.domSelectionRange(), { focusNode: s, focusOffset: a } = l;
      if (!s)
        return;
      var c, m, w = !1;
      if (Le && Ue(s) && a < rt(s) && gn(s.childNodes[a], -1))
        w = !0;
      for (;; )
        if (a > 0) {
          if (!Ue(s))
            break;
          var S = s.childNodes[a - 1];
          if (gn(S, -1))
            c = s, m = --a;
          else if (G(S))
            s = S, a = s.nodeValue.length;
          else
            break;
        } else if (Tr(s))
          break;
        else {
          var I = s.previousSibling;
          while (I && gn(I, -1))
            c = s.parentNode, m = Oe(I), I = I.previousSibling;
          if (!I) {
            if (s = s.parentNode, s == o.dom)
              break;
            a = 0;
          } else
            s = I, a = rt(s);
        }
      if (w)
        Ui(o, s, a);
      else if (c)
        Ui(o, c, m);
    }
    function Zn(o) {
      var l = o.domSelectionRange(), { focusNode: s, focusOffset: a } = l;
      if (!s)
        return;
      var c = rt(s), m, w;
      for (;; )
        if (a < c) {
          if (!Ue(s))
            break;
          var S = s.childNodes[a];
          if (gn(S, 1))
            m = s, w = ++a;
          else
            break;
        } else if (Tr(s))
          break;
        else {
          var I = s.nextSibling;
          while (I && gn(I, 1))
            m = I.parentNode, w = Oe(I) + 1, I = I.nextSibling;
          if (!I) {
            if (s = s.parentNode, s == o.dom)
              break;
            a = c = 0;
          } else
            s = I, a = 0, c = rt(s);
        }
      if (m)
        Ui(o, m, w);
    }
    function Tr(o) {
      var l = o.pmViewDesc;
      return l && l.node && l.node.isBlock;
    }
    function Dr(o, l) {
      while (o && l == o.childNodes.length && !Ke(o))
        l = Oe(o) + 1, o = o.parentNode;
      while (o && l < o.childNodes.length) {
        var s = o.childNodes[l];
        if (G(s))
          return s;
        if (Ue(s) && s.contentEditable == "false")
          break;
        o = s, l = 0;
      }
    }
    function Oo(o, l) {
      while (o && !l && !Ke(o))
        l = Oe(o), o = o.parentNode;
      while (o && l) {
        var s = o.childNodes[l - 1];
        if (G(s))
          return s;
        if (Ue(s) && s.contentEditable == "false")
          break;
        o = s, l = o.childNodes.length;
      }
    }
    function Ui(o, l, s) {
      if (!G(l)) {
        var a, c;
        if (c = Dr(l, s))
          l = c, s = 0;
        else if (a = Oo(l, s))
          l = a, s = a.nodeValue.length;
      }
      var m = o.domSelection();
      if (!m)
        return;
      if (ot(m)) {
        var w = document.createRange();
        w.setEnd(l, s), w.setStart(l, s), m.removeAllRanges(), m.addRange(w);
      } else if (m.extend)
        m.extend(l, s);
      o.domObserver.setCurSelection();
      var S = o.state;
      setTimeout(function() {
        if (o.state == S)
          N(o);
      }, 50);
    }
    function Ql(o, l) {
      var s = o.state.doc.resolve(l);
      if (!(Ge || Et) && s.parent.inlineContent) {
        var a = o.coordsAtPos(l);
        if (l > s.start()) {
          var c = o.coordsAtPos(l - 1), m = (c.top + c.bottom) / 2;
          if (m > a.top && m < a.bottom && Math.abs(c.left - a.left) > 1)
            return c.left < a.left ? "ltr" : "rtl";
        }
        if (l < s.end()) {
          var w = o.coordsAtPos(l + 1), S = (w.top + w.bottom) / 2;
          if (S > a.top && S < a.bottom && Math.abs(w.left - a.left) > 1)
            return w.left > a.left ? "ltr" : "rtl";
        }
      }
      var I = getComputedStyle(o.dom).direction;
      return I == "rtl" ? "rtl" : "ltr";
    }
    function Zl(o, l, s) {
      var a = o.state.selection;
      if (a instanceof $e.TextSelection && !a.empty || s.indexOf("s") > -1)
        return !1;
      if (gt && s.indexOf("m") > -1)
        return !1;
      var { $from: c, $to: m } = a;
      if (!c.parent.inlineContent || o.endOfTextblock(l < 0 ? "up" : "down")) {
        var w = Wt(o.state, l);
        if (w && w instanceof $e.NodeSelection)
          return Ft(o, w);
      }
      if (!c.parent.inlineContent) {
        var S = l < 0 ? c : m, I = a instanceof $e.AllSelection ? $e.Selection.near(S, l) : $e.Selection.findFrom(S, l);
        return I ? Ft(o, I) : !1;
      }
      return !1;
    }
    function ec(o, l) {
      if (!(o.state.selection instanceof $e.TextSelection))
        return !0;
      var s = o.state.selection, { $head: a, $anchor: c, empty: m } = s;
      if (!a.sameParent(c))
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
    function tc(o, l, s) {
      o.domObserver.stop(), l.contentEditable = s, o.domObserver.start();
    }
    function ah(o) {
      if (!it || o.state.selection.$head.parentOffset > 0)
        return !1;
      var l = o.domSelectionRange(), { focusNode: s, focusOffset: a } = l;
      if (s && Ue(s) && a == 0 && s.firstChild && Ue(s.firstChild) && s.firstChild.contentEditable == "false") {
        var c = s.firstChild;
        tc(o, c, "true"), setTimeout(function() {
          return tc(o, c, "false");
        }, 20);
      }
      return !1;
    }
    function lh(o) {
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
    function ch(o, l) {
      var s = l.keyCode, a = lh(l);
      if (s == 8 || gt && s == 72 && a == "c")
        return ec(o, -1) || An(o, -1);
      else if (s == 46 && !l.shiftKey || gt && s == 68 && a == "c")
        return ec(o, 1) || An(o, 1);
      else if (s == 13 || s == 27)
        return !0;
      else if (s == 37 || gt && s == 66 && a == "c") {
        var c = s == 37 ? Ql(o, o.state.selection.from) == "ltr" ? -1 : 1 : -1;
        return Xt(o, c, a) || An(o, c);
      } else if (s == 39 || gt && s == 70 && a == "c") {
        var m = s == 39 ? Ql(o, o.state.selection.from) == "ltr" ? 1 : -1 : 1;
        return Xt(o, m, a) || An(o, m);
      } else if (s == 38 || gt && s == 80 && a == "c")
        return Zl(o, -1, a) || An(o, -1);
      else if (s == 40 || gt && s == 78 && a == "c")
        return ah(o) || Zl(o, 1, a) || An(o, 1);
      else if (a == (gt ? "m" : "c") && (s == 66 || s == 73 || s == 89 || s == 90))
        return !0;
      return !1;
    }
    function Gi(o, l) {
      o.someProp("transformCopied", function(ft) {
        l = ft(l, o);
      });
      var s = [], a = l, { content: c, openStart: m, openEnd: w } = a;
      while (m > 1 && w > 1 && c.childCount == 1 && c.firstChild.childCount == 1) {
        m--, w--;
        var S = c.firstChild;
        s.push(S.type.name, S.attrs != S.type.defaultAttrs ? S.attrs : null), c = S.content;
      }
      var I = o.someProp("clipboardSerializer") || ze.DOMSerializer.fromSchema(o.state.schema), W = ac(), le = W.createElement("div");
      le.appendChild(I.serializeFragment(c, {
        document: W
      }));
      var _e = le.firstChild, we, qe = 0;
      while (_e && Ue(_e) && (we = ic[_e.nodeName.toLowerCase()])) {
        for (var at = we.length - 1;at >= 0; at--) {
          var ut = W.createElement(we[at]);
          while (le.firstChild)
            ut.appendChild(le.firstChild);
          le.appendChild(ut), qe++;
        }
        _e = le.firstChild;
      }
      if (_e && Ue(_e))
        _e.setAttribute("data-pm-slice", "".concat(m, " ").concat(w).concat(qe ? " -".concat(qe) : "", " ").concat(JSON.stringify(s)));
      var St = o.someProp("clipboardTextSerializer", function(ft) {
        return ft(l, o);
      }) || l.content.textBetween(0, l.content.size, `

`);
      return {
        dom: le,
        text: St,
        slice: l
      };
    }
    function Xi(o, l, s, a, c) {
      var m = c.parent.type.spec.code, w, S;
      if (!s && !l)
        return null;
      var I = !!l && (a || m || !s);
      if (I) {
        if (o.someProp("transformPastedText", function(Kt) {
          l = Kt(l, m || a, o);
        }), m)
          return S = new ze.Slice(ze.Fragment.from(o.state.schema.text(l.replace(/\r\n?/g, `
`))), 0, 0), o.someProp("transformPasted", function(Kt) {
            S = Kt(S, o, !0);
          }), S;
        var W = o.someProp("clipboardTextParser", function(Kt) {
          return Kt(l, c, a, o);
        });
        if (W)
          S = W;
        else {
          var le = c.marks(), _e = o.state.schema, we = ze.DOMSerializer.fromSchema(_e);
          w = document.createElement("div"), l.split(/(?:\r\n?|\n)+/).forEach(function(Kt) {
            var Zt = w.appendChild(document.createElement("p"));
            if (Kt)
              Zt.appendChild(we.serializeNode(_e.text(Kt, le)));
          });
        }
      } else if (o.someProp("transformPastedHTML", function(Kt) {
        s = Kt(s, o);
      }), w = hh(s), Ee)
        ph(w);
      var qe = w && w.querySelector("[data-pm-slice]"), at = qe && /^(\d+) (\d+)(?: -(\d+))? (.*)/.exec(qe.getAttribute("data-pm-slice") || "");
      if (at && at[3])
        for (var ut = +at[3];ut > 0; ut--) {
          var St = w.firstChild;
          while (St && !Ue(St))
            St = St.nextSibling;
          if (!St)
            break;
          w = St;
        }
      if (!S) {
        var ft = o.someProp("clipboardParser") || o.someProp("domParser") || ze.DOMParser.fromSchema(o.state.schema);
        S = ft.parseSlice(w, {
          preserveWhitespace: !!(I || at),
          context: c,
          ruleFromNode: function(Zt) {
            if (Zt.nodeName == "BR" && !Zt.nextSibling && Zt.parentNode && !uh.test(Zt.parentNode.nodeName))
              return {
                ignore: !0
              };
            return null;
          }
        });
      }
      if (at)
        S = mh(sc(S, +at[1], +at[2]), at[4]);
      else if (S = ze.Slice.maxOpen(fh(S.content, c), !0), S.openStart || S.openEnd) {
        var Pt = 0, zt = 0;
        for (var Lt = S.content.firstChild;Pt < S.openStart && !Lt.type.spec.isolating; Pt++, Lt = Lt.firstChild)
          ;
        for (var Vt = S.content.lastChild;zt < S.openEnd && !Vt.type.spec.isolating; zt++, Vt = Vt.lastChild)
          ;
        S = sc(S, Pt, zt);
      }
      return o.someProp("transformPasted", function(Kt) {
        S = Kt(S, o, I);
      }), S;
    }
    var uh = /^(a|abbr|acronym|b|cite|code|del|em|i|ins|kbd|label|output|q|ruby|s|samp|span|strong|sub|sup|time|u|tt|var)$/i;
    function fh(o, l) {
      if (o.childCount < 2)
        return o;
      var s = function() {
        var w = l.node(c), S = w.contentMatchAt(l.index(c)), I, W = [];
        if (o.forEach(function(le) {
          if (!W)
            return;
          var _e = S.findWrapping(le.type), we;
          if (!_e)
            return W = null;
          if (we = W.length && I.length && rc(_e, I, le, W[W.length - 1], 0))
            W[W.length - 1] = we;
          else {
            if (W.length)
              W[W.length - 1] = oc(W[W.length - 1], I.length);
            var qe = nc(le, _e);
            W.push(qe), S = S.matchType(qe.type), I = _e;
          }
        }), W)
          return {
            v: ze.Fragment.from(W)
          };
      }, a;
      for (var c = l.depth;c >= 0; c--)
        if (a = s(), a)
          return a.v;
      return o;
    }
    function nc(o, l) {
      var s = arguments.length > 2 && arguments[2] !== void 0 ? arguments[2] : 0;
      for (var a = l.length - 1;a >= s; a--)
        o = l[a].create(null, ze.Fragment.from(o));
      return o;
    }
    function rc(o, l, s, a, c) {
      if (c < o.length && c < l.length && o[c] == l[c]) {
        var m = rc(o, l, s, a.lastChild, c + 1);
        if (m)
          return a.copy(a.content.replaceChild(a.childCount - 1, m));
        var w = a.contentMatchAt(a.childCount);
        if (w.matchType(c == o.length - 1 ? s.type : o[c + 1]))
          return a.copy(a.content.append(ze.Fragment.from(nc(s, o, c + 1))));
      }
    }
    function oc(o, l) {
      if (l == 0)
        return o;
      var s = o.content.replaceChild(o.childCount - 1, oc(o.lastChild, l - 1)), a = o.contentMatchAt(o.childCount).fillBefore(ze.Fragment.empty, !0);
      return o.copy(s.append(a));
    }
    function Yi(o, l, s, a, c, m) {
      var w = l < 0 ? o.firstChild : o.lastChild, S = w.content;
      if (o.childCount > 1)
        m = 0;
      if (c < a - 1)
        S = Yi(S, l, s, a, c + 1, m);
      if (c >= s)
        S = l < 0 ? w.contentMatchAt(0).fillBefore(S, m <= c).append(S) : S.append(w.contentMatchAt(w.childCount).fillBefore(ze.Fragment.empty, !0));
      return o.replaceChild(l < 0 ? 0 : o.childCount - 1, w.copy(S));
    }
    function sc(o, l, s) {
      if (l < o.openStart)
        o = new ze.Slice(Yi(o.content, -1, l, o.openStart, 0, o.openEnd), l, o.openEnd);
      if (s < o.openEnd)
        o = new ze.Slice(Yi(o.content, 1, s, o.openEnd, 0, 0), o.openStart, s);
      return o;
    }
    var ic = {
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
    function ac() {
      return document.implementation.createHTMLDocument("title");
    }
    var To = null;
    function dh(o) {
      var l = window.trustedTypes;
      if (!l)
        return o;
      if (!To) {
        if (To = l.defaultPolicy)
          try {
            return To.createHTML(o);
          } catch (s) {}
        To = l.createPolicy("ProseMirrorClipboard", {
          createHTML: function(a) {
            return a;
          }
        });
      }
      return To.createHTML(o);
    }
    function hh(o) {
      var l = /^(\s*<meta [^>]*>)*/.exec(o);
      if (l)
        o = o.slice(l[0].length);
      var s = ac(), a = s.body, c = /<([a-z][^>\s]+)/i.exec(o), m;
      if (m = c && ic[c[1].toLowerCase()])
        o = m.map(function(qe) {
          return "<" + qe + ">";
        }).join("") + o + m.map(function(qe) {
          return "</" + qe + ">";
        }).reverse().join("");
      if (a.innerHTML = dh(o), m)
        for (var w = 0;w < m.length; w++)
          a = a.querySelector(m[w]) || a;
      for (var S = 0;S < s.styleSheets.length; S++) {
        var I = s.styleSheets[S];
        for (var W = 0;W < I.rules.length; W++) {
          var le = I.rules[W];
          if (le instanceof CSSStyleRule) {
            var _e = a.querySelectorAll(le.selectorText);
            for (var we = 0;we < _e.length; we++)
              _e[we].style.cssText += le.style.cssText;
          }
        }
      }
      return a;
    }
    function ph(o) {
      var l = o.querySelectorAll(Ge ? "span:not([class]):not([style])" : "span.Apple-converted-space");
      for (var s = 0;s < l.length; s++) {
        var a = l[s];
        if (a.childNodes.length == 1 && a.textContent == " " && a.parentNode)
          a.parentNode.replaceChild(o.ownerDocument.createTextNode(" "), a);
      }
    }
    function mh(o, l) {
      if (!o.size)
        return o;
      var s = o.content.firstChild.type.schema, a;
      try {
        a = JSON.parse(l);
      } catch (W) {
        return o;
      }
      var { content: c, openStart: m, openEnd: w } = o;
      for (var S = a.length - 2;S >= 0; S -= 2) {
        var I = s.nodes[a[S]];
        if (!I || I.hasRequiredAttrs())
          break;
        try {
          c = ze.Fragment.from(I.create(a[S + 1], c));
        } catch (W) {
          break;
        }
        m++, w++;
      }
      return new ze.Slice(c, m, w);
    }
    var vn = {}, yn = {}, gh = {
      touchstart: !0,
      touchmove: !0
    }, vh = pe(function o() {
      Q(this, o), this.shiftKey = !1, this.mouseDown = null, this.lastKeyCode = null, this.lastKeyCodeTime = 0, this.lastClick = {
        time: 0,
        x: 0,
        y: 0,
        type: "",
        button: 0
      }, this.lastSelectionOrigin = null, this.lastSelectionTime = 0, this.lastIOSEnter = 0, this.lastIOSEnterFallbackTimeout = -1, this.lastFocus = 0, this.lastTouch = 0, this.lastChromeDelete = 0, this.composing = !1, this.compositionNode = null, this.composingTimeout = -1, this.compositionNodes = [], this.compositionEndedAt = -200000000, this.compositionID = 1, this.badSafariComposition = !1, this.compositionPendingChanges = 0, this.domChangeCount = 0, this.eventHandlers = Object.create(null), this.hideSelectionGuard = null;
    });
    function yh(o) {
      var l = function() {
        var c = vn[s];
        o.dom.addEventListener(s, o.input.eventHandlers[s] = function(m) {
          if (bh(o, m) && !Zi(o, m) && (o.editable || !(m.type in yn)))
            c(o, m);
        }, gh[s] ? {
          passive: !0
        } : void 0);
      };
      for (var s in vn)
        l();
      if (it)
        o.dom.addEventListener("input", function() {
          return null;
        });
      Qi(o);
    }
    function er(o, l) {
      o.input.lastSelectionOrigin = l, o.input.lastSelectionTime = Date.now();
    }
    function kh(o) {
      if (o.input.mouseDown)
        o.input.mouseDown.done();
      o.domObserver.stop();
      for (var l in o.input.eventHandlers)
        o.dom.removeEventListener(l, o.input.eventHandlers[l]);
      clearTimeout(o.input.composingTimeout), clearTimeout(o.input.lastIOSEnterFallbackTimeout);
    }
    function Qi(o) {
      o.someProp("handleDOMEvents", function(l) {
        for (var s in l)
          if (!o.input.eventHandlers[s])
            o.dom.addEventListener(s, o.input.eventHandlers[s] = function(a) {
              return Zi(o, a);
            });
      });
    }
    function Zi(o, l) {
      return o.someProp("handleDOMEvents", function(s) {
        var a = s[l.type];
        return a ? a(o, l) || l.defaultPrevented : !1;
      });
    }
    function bh(o, l) {
      if (!l.bubbles)
        return !0;
      if (l.defaultPrevented)
        return !1;
      for (var s = l.target;s != o.dom; s = s.parentNode)
        if (!s || s.nodeType == 11 || s.pmViewDesc && s.pmViewDesc.stopEvent(l))
          return !1;
      return !0;
    }
    function wh(o, l) {
      if (!Zi(o, l) && vn[l.type] && (o.editable || !(l.type in yn)))
        vn[l.type](o, l);
    }
    yn.keydown = function(o, l) {
      var s = l;
      if (o.input.shiftKey = s.keyCode == 16 || s.shiftKey, fc(o))
        return;
      if (o.input.lastKeyCode = s.keyCode, o.input.lastKeyCodeTime = Date.now(), De && Ge && s.keyCode == 13)
        return;
      if (s.keyCode != 229)
        o.domObserver.forceFlush();
      if (Mt && s.keyCode == 13 && !s.ctrlKey && !s.altKey && !s.metaKey) {
        var a = Date.now();
        o.input.lastIOSEnter = a, o.input.lastIOSEnterFallbackTimeout = setTimeout(function() {
          if (o.input.lastIOSEnter == a)
            o.someProp("handleKeyDown", function(c) {
              return c(o, ye(13, "Enter"));
            }), o.input.lastIOSEnter = 0;
        }, 200);
      } else if (o.someProp("handleKeyDown", function(c) {
        return c(o, s);
      }) || ch(o, s))
        s.preventDefault();
      else
        er(o, "key");
    }, yn.keyup = function(o, l) {
      if (l.keyCode == 16)
        o.input.shiftKey = !1;
    }, yn.keypress = function(o, l) {
      var s = l;
      if (fc(o) || !s.charCode || s.ctrlKey && !s.altKey || gt && s.metaKey)
        return;
      if (o.someProp("handleKeyPress", function(w) {
        return w(o, s);
      })) {
        s.preventDefault();
        return;
      }
      var a = o.state.selection;
      if (!(a instanceof $e.TextSelection) || !a.$from.sameParent(a.$to)) {
        var c = String.fromCharCode(s.charCode), m = function() {
          return o.state.tr.insertText(c).scrollIntoView();
        };
        if (!/[\r\n]/.test(c) && !o.someProp("handleTextInput", function(w) {
          return w(o, a.$from.pos, a.$to.pos, c, m);
        }))
          o.dispatch(m());
        s.preventDefault();
      }
    };
    function Do(o) {
      return {
        left: o.clientX,
        top: o.clientY
      };
    }
    function Sh(o, l) {
      var s = l.x - o.clientX, a = l.y - o.clientY;
      return s * s + a * a < 100;
    }
    function ea(o, l, s, a, c) {
      if (a == -1)
        return !1;
      var m = o.state.doc.resolve(a), w = function(le) {
        if (o.someProp(l, function(_e) {
          return le > m.depth ? _e(o, s, m.nodeAfter, m.before(le), c, !0) : _e(o, s, m.node(le), m.before(le), c, !1);
        }))
          return {
            v: !0
          };
      }, S;
      for (var I = m.depth + 1;I > 0; I--)
        if (S = w(I), S)
          return S.v;
      return !1;
    }
    function _o(o, l, s) {
      if (!o.focused)
        o.focus();
      if (o.state.selection.eq(l))
        return;
      var a = o.state.tr.setSelection(l);
      a.setMeta("pointer", !0), o.dispatch(a);
    }
    function xh(o, l) {
      if (l == -1)
        return !1;
      var s = o.state.doc.resolve(l), a = s.nodeAfter;
      if (a && a.isAtom && $e.NodeSelection.isSelectable(a))
        return _o(o, new $e.NodeSelection(s)), !0;
      return !1;
    }
    function Mh(o, l) {
      if (l == -1)
        return !1;
      var s = o.state.selection, a, c;
      if (s instanceof $e.NodeSelection)
        a = s.node;
      var m = o.state.doc.resolve(l);
      for (var w = m.depth + 1;w > 0; w--) {
        var S = w > m.depth ? m.nodeAfter : m.node(w);
        if ($e.NodeSelection.isSelectable(S)) {
          if (a && s.$from.depth > 0 && w >= s.$from.depth && m.before(s.$from.depth + 1) == s.$from.pos)
            c = m.before(s.$from.depth);
          else
            c = m.before(w);
          break;
        }
      }
      if (c != null)
        return _o(o, $e.NodeSelection.create(o.state.doc, c)), !0;
      else
        return !1;
    }
    function Ch(o, l, s, a, c) {
      return ea(o, "handleClickOn", l, s, a) || o.someProp("handleClick", function(m) {
        return m(o, l, a);
      }) || (c ? Mh(o, s) : xh(o, s));
    }
    function Eh(o, l, s, a) {
      return ea(o, "handleDoubleClickOn", l, s, a) || o.someProp("handleDoubleClick", function(c) {
        return c(o, l, a);
      });
    }
    function Nh(o, l, s, a) {
      return ea(o, "handleTripleClickOn", l, s, a) || o.someProp("handleTripleClick", function(c) {
        return c(o, l, a);
      }) || Ah(o, s, a);
    }
    function Ah(o, l, s) {
      if (s.button != 0)
        return !1;
      var a = lc(o, l, !0), c = o.state.doc;
      if (!a)
        return !1;
      if (_o(o, a), a instanceof $e.TextSelection && c.eq(o.state.doc))
        o.input.mouseDown = new Th(o, a);
      return !0;
    }
    function lc(o, l, s) {
      var a = o.state.doc;
      if (l == -1)
        return a.inlineContent ? $e.TextSelection.create(a, 0, a.content.size) : null;
      var c = a.resolve(l);
      for (var m = c.depth + 1;m > 0; m--) {
        var w = m > c.depth ? c.nodeAfter : c.node(m), S = c.before(m);
        if (w.inlineContent)
          return $e.TextSelection.create(a, S + 1, S + 1 + w.content.size);
        else if (s && $e.NodeSelection.isSelectable(w))
          return $e.NodeSelection.create(a, S);
      }
      return null;
    }
    function ta(o) {
      return Ro(o);
    }
    var cc = gt ? "metaKey" : "ctrlKey";
    vn.mousedown = function(o, l) {
      var s = l;
      o.input.shiftKey = s.shiftKey;
      var a = ta(o), c = Date.now(), m = "singleClick";
      if (c - o.input.lastClick.time < 500 && Sh(s, o.input.lastClick) && !s[cc] && o.input.lastClick.button == s.button) {
        if (o.input.lastClick.type == "singleClick")
          m = "doubleClick";
        else if (o.input.lastClick.type == "doubleClick")
          m = "tripleClick";
      }
      if (o.input.lastClick = {
        time: c,
        x: s.clientX,
        y: s.clientY,
        type: m,
        button: s.button
      }, o.input.mouseDown)
        o.input.mouseDown.done();
      var w = o.posAtCoords(Do(s));
      if (!w)
        return;
      if (m == "singleClick")
        o.input.mouseDown = new Oh(o, w, s, !!a);
      else if ((m == "doubleClick" ? Eh : Nh)(o, w.pos, w.inside, s))
        s.preventDefault();
      else
        er(o, "pointer");
    };
    var uc = function() {
      function o(l) {
        Q(this, o), this.view = l, this.mightDrag = null, l.root.addEventListener("mouseup", this.up = this.up.bind(this)), l.root.addEventListener("mousemove", this.move = this.move.bind(this));
      }
      return pe(o, [{
        key: "up",
        value: function(s) {
          this.done();
        }
      }, {
        key: "move",
        value: function(s) {
          if (s.buttons == 0)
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
    }(), Oh = function(o) {
      R(s, o);
      var l = B(s);
      function s(a, c, m, w) {
        var S;
        Q(this, s), S = l.call(this, a), S.pos = c, S.event = m, S.flushed = w, S.delayedSelectionSync = !1, S.startDoc = a.state.doc, S.selectNode = !!m[cc], S.allowDefault = m.shiftKey;
        var I, W;
        if (c.inside > -1)
          I = a.state.doc.nodeAt(c.inside), W = c.inside;
        else {
          var le = a.state.doc.resolve(c.pos);
          I = le.parent, W = le.depth ? le.before() : 0;
        }
        var _e = w ? null : m.target, we = _e ? a.docView.nearestDesc(_e, !0) : null;
        S.target = we && Ue(we.nodeDOM) ? we.nodeDOM : null;
        var qe = a.state.selection;
        if (m.button == 0 && (I.type.spec.draggable && I.type.spec.selectable !== !1 || qe instanceof $e.NodeSelection && qe.from <= W && qe.to > W))
          S.mightDrag = {
            node: I,
            pos: W,
            addAttr: !!(S.target && !S.target.draggable),
            setUneditable: !!(S.target && Le && !S.target.hasAttribute("contentEditable"))
          };
        if (S.target && S.mightDrag && (S.mightDrag.addAttr || S.mightDrag.setUneditable)) {
          if (S.view.domObserver.stop(), S.mightDrag.addAttr)
            S.target.draggable = !0;
          if (S.mightDrag.setUneditable)
            setTimeout(function() {
              if (S.view.input.mouseDown == ue(S))
                S.target.setAttribute("contentEditable", "false");
            }, 20);
          S.view.domObserver.start();
        }
        return er(a, "pointer"), S;
      }
      return pe(s, [{
        key: "done",
        value: function() {
          var c = this;
          if (y(q(s.prototype), "done", this).call(this), this.mightDrag && this.target) {
            if (this.view.domObserver.stop(), this.mightDrag.addAttr)
              this.target.removeAttribute("draggable");
            if (this.mightDrag.setUneditable)
              this.target.removeAttribute("contentEditable");
            this.view.domObserver.start();
          }
          if (this.delayedSelectionSync)
            setTimeout(function() {
              if (!c.view.isDestroyed)
                N(c.view);
            });
        }
      }, {
        key: "up",
        value: function(c) {
          if (this.done(), !this.view.dom.contains(c.target))
            return;
          var m = this.pos;
          if (this.view.state.doc != this.startDoc)
            m = this.view.posAtCoords(Do(c));
          if (this.updateAllowDefault(c), this.allowDefault || !m)
            er(this.view, "pointer");
          else if (Ch(this.view, m.pos, m.inside, c, this.selectNode))
            c.preventDefault();
          else if (c.button == 0 && (this.flushed || it && this.mightDrag && !this.mightDrag.node.isAtom || Ge && !this.view.state.selection.visible && Math.min(Math.abs(m.pos - this.view.state.selection.from), Math.abs(m.pos - this.view.state.selection.to)) <= 2))
            _o(this.view, $e.Selection.near(this.view.state.doc.resolve(m.pos))), c.preventDefault();
          else
            er(this.view, "pointer");
        }
      }, {
        key: "move",
        value: function(c) {
          this.updateAllowDefault(c), er(this.view, "pointer"), y(q(s.prototype), "move", this).call(this, c);
        }
      }, {
        key: "updateAllowDefault",
        value: function(c) {
          if (!this.allowDefault && (Math.abs(this.event.x - c.clientX) > 4 || Math.abs(this.event.y - c.clientY) > 4))
            this.allowDefault = !0;
        }
      }, {
        key: "delaySelUpdate",
        value: function() {
          if (!this.allowDefault)
            return !1;
          return this.delayedSelectionSync = !0, !0;
        }
      }]), s;
    }(uc), Th = function(o) {
      R(s, o);
      var l = B(s);
      function s(a, c) {
        var m;
        return Q(this, s), m = l.call(this, a), m.startSelection = c, m.startDoc = a.state.doc, m;
      }
      return pe(s, [{
        key: "move",
        value: function(c) {
          if (c.buttons == 0 || this.view.isDestroyed || !this.view.state.doc.eq(this.startDoc)) {
            this.done();
            return;
          }
          c.preventDefault(), er(this.view, "pointer");
          var m = this.view.posAtCoords(Do(c)), w = m && lc(this.view, m.inside, !1);
          if (!w)
            return;
          var S = this.view.state.doc, I = this.startSelection, W = w.from < I.from ? [I.to, w.from] : [I.from, w.to], le = r(W, 2), _e = le[0], we = le[1];
          _o(this.view, $e.TextSelection.create(S, _e, we));
        }
      }]), s;
    }(uc);
    vn.touchstart = function(o) {
      o.input.lastTouch = Date.now(), ta(o), er(o, "pointer");
    }, vn.touchmove = function(o) {
      o.input.lastTouch = Date.now(), er(o, "pointer");
    }, vn.contextmenu = function(o) {
      return ta(o);
    };
    function fc(o, l) {
      if (o.composing)
        return !0;
      if (it && Math.abs(Date.now() - o.input.compositionEndedAt) < 500)
        return o.input.compositionEndedAt = -200000000, !0;
      return !1;
    }
    var Dh = De ? 5000 : -1;
    yn.compositionstart = yn.compositionupdate = function(o) {
      if (!o.composing) {
        o.domObserver.flush();
        var l = o.state, s = l.selection.$to;
        if (l.selection instanceof $e.TextSelection && l.selection.empty && (l.storedMarks || !s.textOffset && s.parentOffset && s.nodeBefore.marks.some(function(I) {
          return I.type.spec.inclusive === !1;
        }) || Ge && Et && _h(o)))
          o.markCursor = o.state.storedMarks || s.marks(), Ro(o, !0), o.markCursor = null;
        else if (Ro(o, !l.selection.empty), Le && l.selection.empty && s.parentOffset && !s.textOffset && s.nodeBefore.marks.length) {
          var a = o.domSelectionRange();
          for (var { focusNode: c, focusOffset: m } = a;c && Ue(c) && m != 0; ) {
            var w = m < 0 ? c.lastChild : c.childNodes[m - 1];
            if (!w)
              break;
            if (G(w)) {
              var S = o.domSelection();
              if (S)
                S.collapse(w, w.nodeValue.length);
              break;
            } else
              c = w, m = -1;
          }
        }
        o.input.composing = !0;
      }
      dc(o, Dh);
    };
    function _h(o) {
      var l = o.domSelectionRange(), { focusNode: s, focusOffset: a } = l;
      if (!s || !Ue(s) || a >= s.childNodes.length)
        return !1;
      var c = s.childNodes[a];
      return Ue(c) && c.contentEditable == "false";
    }
    yn.compositionend = function(o, l) {
      if (o.composing) {
        if (o.input.composing = !1, o.input.compositionEndedAt = Date.now(), o.input.compositionPendingChanges = o.domObserver.pendingRecords().length ? o.input.compositionID : 0, o.input.compositionNode = null, o.input.badSafariComposition)
          o.domObserver.forceFlush();
        else if (o.input.compositionPendingChanges)
          Promise.resolve().then(function() {
            return o.domObserver.flush();
          });
        o.input.compositionID++, dc(o, 20);
      }
    };
    function dc(o, l) {
      if (clearTimeout(o.input.composingTimeout), l > -1)
        o.input.composingTimeout = setTimeout(function() {
          return Ro(o);
        }, l);
    }
    function hc(o) {
      if (o.composing)
        o.input.composing = !1, o.input.compositionEndedAt = Date.now();
      while (o.input.compositionNodes.length > 0)
        o.input.compositionNodes.pop().markParentsDirty();
    }
    function Rh(o) {
      var l = o.domSelectionRange();
      if (!l.focusNode)
        return null;
      var s = Me(l.focusNode, l.focusOffset), a = Re(l.focusNode, l.focusOffset);
      if (s && a && s != a) {
        var c = a.pmViewDesc, m = o.domObserver.lastChangedTextNode;
        if (s == m || a == m)
          return m;
        if (!c || !c.isText(a.nodeValue))
          return a;
        else if (o.input.compositionNode == a) {
          var w = s.pmViewDesc;
          if (!(!w || !w.isText(s.nodeValue)))
            return a;
        }
      }
      return s || a;
    }
    function Ro(o) {
      var l = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : !1;
      if (De && o.domObserver.flushingSoon >= 0)
        return;
      if (o.domObserver.forceFlush(), hc(o), l || o.docView && o.docView.dirty) {
        var s = k(o), a = o.state.selection;
        if (s && !s.eq(a))
          o.dispatch(o.state.tr.setSelection(s));
        else if ((o.markCursor || l) && !a.$from.node(a.$from.sharedDepth(a.to)).inlineContent)
          o.dispatch(o.state.tr.deleteSelection());
        else
          o.updateState(o.state);
        return !0;
      }
      return !1;
    }
    function Ih(o, l) {
      if (!o.dom.parentNode)
        return;
      var s = o.dom.parentNode.appendChild(document.createElement("div"));
      s.appendChild(l), s.style.cssText = "position: fixed; left: -10000px; top: 10px";
      var a = getSelection(), c = document.createRange();
      c.selectNodeContents(l), o.dom.blur(), a.removeAllRanges(), a.addRange(c), setTimeout(function() {
        if (s.parentNode)
          s.parentNode.removeChild(s);
        o.focus();
      }, 50);
    }
    var Io = oe && Pe < 15 || Mt && Xe < 604;
    vn.copy = yn.cut = function(o, l) {
      var s = l, a = o.state.selection, c = s.type == "cut";
      if (a.empty)
        return;
      var m = Io ? null : s.clipboardData, w = a.content(), S = Gi(o, w), { dom: I, text: W } = S;
      if (m)
        s.preventDefault(), m.clearData(), m.setData("text/html", I.innerHTML), m.setData("text/plain", W);
      else
        Ih(o, I);
      if (c)
        o.dispatch(o.state.tr.deleteSelection().scrollIntoView().setMeta("uiEvent", "cut"));
    };
    function Lh(o) {
      return o.openStart == 0 && o.openEnd == 0 && o.content.childCount == 1 ? o.content.firstChild : null;
    }
    function Ph(o, l) {
      if (!o.dom.parentNode)
        return;
      var s = o.input.shiftKey || o.state.selection.$from.parent.type.spec.code, a = o.dom.parentNode.appendChild(document.createElement(s ? "textarea" : "div"));
      if (!s)
        a.contentEditable = "true";
      a.style.cssText = "position: fixed; left: -10000px; top: 10px", a.focus();
      var c = o.input.shiftKey && o.input.lastKeyCode != 45;
      setTimeout(function() {
        if (o.focus(), a.parentNode)
          a.parentNode.removeChild(a);
        if (s)
          Lo(o, a.value, null, c, l);
        else
          Lo(o, a.textContent, a.innerHTML, c, l);
      }, 50);
    }
    function Lo(o, l, s, a, c) {
      var m = Xi(o, l, s, a, o.state.selection.$from);
      if (o.someProp("handlePaste", function(I) {
        return I(o, c, m || ze.Slice.empty);
      }))
        return !0;
      if (!m)
        return !1;
      var w = Lh(m), S = w ? o.state.tr.replaceSelectionWith(w, a) : o.state.tr.replaceSelection(m);
      return o.dispatch(S.scrollIntoView().setMeta("paste", !0).setMeta("uiEvent", "paste")), !0;
    }
    function pc(o) {
      var l = o.getData("text/plain") || o.getData("Text");
      if (l)
        return l;
      var s = o.getData("text/uri-list");
      return s ? s.replace(/\r?\n/g, " ") : "";
    }
    yn.paste = function(o, l) {
      var s = l;
      if (o.composing && !De)
        return;
      var a = Io ? null : s.clipboardData, c = o.input.shiftKey && o.input.lastKeyCode != 45;
      if (a && Lo(o, pc(a), a.getData("text/html"), c, s))
        s.preventDefault();
      else
        Ph(o, s);
    };
    var mc = pe(function o(l, s, a) {
      Q(this, o), this.slice = l, this.move = s, this.node = a;
    }), zh = gt ? "altKey" : "ctrlKey";
    function gc(o, l) {
      var s;
      return o.someProp("dragCopies", function(a) {
        s = s || a(l);
      }), s != null ? !s : !l[zh];
    }
    vn.dragstart = function(o, l) {
      var s = l, a = o.input.mouseDown;
      if (a)
        a.done();
      if (!s.dataTransfer)
        return;
      var c = o.state.selection, m = c.empty ? null : o.posAtCoords(Do(s)), w;
      if (m && m.pos >= c.from && m.pos <= (c instanceof $e.NodeSelection ? c.to - 1 : c.to))
        ;
      else if (a && a.mightDrag)
        w = $e.NodeSelection.create(o.state.doc, a.mightDrag.pos);
      else if (s.target && Ue(s.target)) {
        var S = o.docView.nearestDesc(s.target, !0);
        if (S && S.node.type.spec.draggable && S != o.docView)
          w = $e.NodeSelection.create(o.state.doc, S.posBefore);
      }
      var I = (w || o.state.selection).content(), W = Gi(o, I), { dom: le, text: _e, slice: we } = W;
      if (!s.dataTransfer.files.length || !Ge || st > 120)
        s.dataTransfer.clearData();
      if (s.dataTransfer.setData(Io ? "Text" : "text/html", le.innerHTML), s.dataTransfer.effectAllowed = "copyMove", !Io)
        s.dataTransfer.setData("text/plain", _e);
      o.dragging = new mc(we, gc(o, s), w);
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
        Bh(o, l, o.dragging);
      } finally {
        o.dragging = null;
      }
    };
    function Bh(o, l, s) {
      if (!l.dataTransfer)
        return;
      var a = o.posAtCoords(Do(l));
      if (!a)
        return;
      var c = o.state.doc.resolve(a.pos), m = s && s.slice;
      if (m)
        o.someProp("transformPasted", function(ut) {
          m = ut(m, o, !1);
        });
      else
        m = Xi(o, pc(l.dataTransfer), Io ? null : l.dataTransfer.getData("text/html"), !1, c);
      var w = !!(s && gc(o, l));
      if (o.someProp("handleDrop", function(ut) {
        return ut(o, l, m || ze.Slice.empty, w);
      })) {
        l.preventDefault();
        return;
      }
      if (!m)
        return;
      l.preventDefault();
      var S = m ? Ve.dropPoint(o.state.doc, c.pos, m) : c.pos;
      if (S == null)
        S = c.pos;
      var I = o.state.tr;
      if (w) {
        var W = s.node;
        if (W)
          W.replace(I);
        else
          I.deleteSelection();
      }
      var le = I.mapping.map(S), _e = m.openStart == 0 && m.openEnd == 0 && m.content.childCount == 1, we = I.doc;
      if (_e)
        I.replaceRangeWith(le, le, m.content.firstChild);
      else
        I.replaceRange(le, le, m);
      if (I.doc.eq(we))
        return;
      var qe = I.doc.resolve(le);
      if (_e && $e.NodeSelection.isSelectable(m.content.firstChild) && qe.nodeAfter && qe.nodeAfter.sameMarkup(m.content.firstChild))
        I.setSelection(new $e.NodeSelection(qe));
      else {
        var at = I.mapping.map(S);
        I.mapping.maps[I.mapping.maps.length - 1].forEach(function(ut, St, ft, Pt) {
          return at = Pt;
        }), I.setSelection(Ie(o, qe, I.doc.resolve(at)));
      }
      o.focus(), o.dispatch(I.setMeta("uiEvent", "drop"));
    }
    vn.focus = function(o) {
      if (o.input.lastFocus = Date.now(), !o.focused)
        o.domObserver.stop(), o.dom.classList.add("ProseMirror-focused"), o.domObserver.start(), o.focused = !0, setTimeout(function() {
          if (o.docView && o.hasFocus() && !o.domObserver.currentSelection.eq(o.domSelectionRange()))
            N(o);
        }, 20);
    }, vn.blur = function(o, l) {
      var s = l;
      if (o.focused) {
        if (o.domObserver.stop(), o.dom.classList.remove("ProseMirror-focused"), o.domObserver.start(), s.relatedTarget && o.dom.contains(s.relatedTarget))
          o.domObserver.currentSelection.clear();
        o.focused = !1;
      }
    }, vn.beforeinput = function(o, l) {
      var s = l;
      if (De && s.inputType == "deleteContentBackward") {
        o.domObserver.flushSoon();
        var a = o.input.domChangeCount;
        setTimeout(function() {
          if (o.input.domChangeCount != a)
            return;
          if (o.dom.blur(), o.focus(), o.someProp("handleKeyDown", function(m) {
            return m(o, ye(8, "Backspace"));
          }))
            return;
          var c = o.state.selection.$cursor;
          if (c && c.pos > 0)
            o.dispatch(o.state.tr.delete(c.pos - 1, c.pos).scrollIntoView());
        }, 50);
      }
    };
    for (var vc in yn)
      vn[vc] = yn[vc];
    function Po(o, l) {
      if (o == l)
        return !0;
      for (var s in o)
        if (o[s] !== l[s])
          return !1;
      for (var a in l)
        if (!(a in o))
          return !1;
      return !0;
    }
    var yc = function() {
      function o(l, s) {
        Q(this, o), this.toDOM = l, this.spec = s || Rr, this.side = this.spec.side || 0;
      }
      return pe(o, [{
        key: "map",
        value: function(s, a, c, m) {
          var w = s.mapResult(a.from + m, this.side < 0 ? -1 : 1), { pos: S, deleted: I } = w;
          return I ? null : new _r(S - c, S - c, this);
        }
      }, {
        key: "valid",
        value: function() {
          return !0;
        }
      }, {
        key: "eq",
        value: function(s) {
          return this == s || s instanceof o && (this.spec.key && this.spec.key == s.spec.key || this.toDOM == s.toDOM && Po(this.spec, s.spec));
        }
      }, {
        key: "destroy",
        value: function(s) {
          if (this.spec.destroy)
            this.spec.destroy(s);
        }
      }]), o;
    }(), zo = function() {
      function o(l, s) {
        Q(this, o), this.attrs = l, this.spec = s || Rr;
      }
      return pe(o, [{
        key: "map",
        value: function(s, a, c, m) {
          var w = s.map(a.from + m, this.spec.inclusiveStart ? -1 : 1) - c, S = s.map(a.to + m, this.spec.inclusiveEnd ? 1 : -1) - c;
          return w >= S ? null : new _r(w, S, this);
        }
      }, {
        key: "valid",
        value: function(s, a) {
          return a.from < a.to;
        }
      }, {
        key: "eq",
        value: function(s) {
          return this == s || s instanceof o && Po(this.attrs, s.attrs) && Po(this.spec, s.spec);
        }
      }, {
        key: "destroy",
        value: function() {}
      }], [{
        key: "is",
        value: function(s) {
          return s.type instanceof o;
        }
      }]), o;
    }(), Fh = function() {
      function o(l, s) {
        Q(this, o), this.attrs = l, this.spec = s || Rr;
      }
      return pe(o, [{
        key: "map",
        value: function(s, a, c, m) {
          var w = s.mapResult(a.from + m, 1);
          if (w.deleted)
            return null;
          var S = s.mapResult(a.to + m, -1);
          if (S.deleted || S.pos <= w.pos)
            return null;
          return new _r(w.pos - c, S.pos - c, this);
        }
      }, {
        key: "valid",
        value: function(s, a) {
          var c = s.content.findIndex(a.from), { index: m, offset: w } = c, S;
          return w == a.from && !(S = s.child(m)).isText && w + S.nodeSize == a.to;
        }
      }, {
        key: "eq",
        value: function(s) {
          return this == s || s instanceof o && Po(this.attrs, s.attrs) && Po(this.spec, s.spec);
        }
      }, {
        key: "destroy",
        value: function() {}
      }]), o;
    }(), _r = function() {
      function o(l, s, a) {
        Q(this, o), this.from = l, this.to = s, this.type = a;
      }
      return pe(o, [{
        key: "copy",
        value: function(s, a) {
          return new o(s, a, this.type);
        }
      }, {
        key: "eq",
        value: function(s) {
          var a = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : 0;
          return this.type.eq(s.type) && this.from + a == s.from && this.to + a == s.to;
        }
      }, {
        key: "map",
        value: function(s, a, c) {
          return this.type.map(s, this, a, c);
        }
      }, {
        key: "spec",
        get: function() {
          return this.type.spec;
        }
      }, {
        key: "inline",
        get: function() {
          return this.type instanceof zo;
        }
      }, {
        key: "widget",
        get: function() {
          return this.type instanceof yc;
        }
      }], [{
        key: "widget",
        value: function(s, a, c) {
          return new o(s, s, new yc(a, c));
        }
      }, {
        key: "inline",
        value: function(s, a, c, m) {
          return new o(s, a, new zo(c, m));
        }
      }, {
        key: "node",
        value: function(s, a, c, m) {
          return new o(s, a, new Fh(c, m));
        }
      }]), o;
    }(), Ur = [], Rr = {}, zn = function() {
      function o(l, s) {
        Q(this, o), this.local = l.length ? l : Ur, this.children = s.length ? s : Ur;
      }
      return pe(o, [{
        key: "find",
        value: function(s, a, c) {
          var m = [];
          return this.findInner(s == null ? 0 : s, a == null ? 1e9 : a, m, 0, c), m;
        }
      }, {
        key: "findInner",
        value: function(s, a, c, m, w) {
          for (var S = 0;S < this.local.length; S++) {
            var I = this.local[S];
            if (I.from <= a && I.to >= s && (!w || w(I.spec)))
              c.push(I.copy(I.from + m, I.to + m));
          }
          for (var W = 0;W < this.children.length; W += 3)
            if (this.children[W] < a && this.children[W + 1] > s) {
              var le = this.children[W] + 1;
              this.children[W + 2].findInner(s - le, a - le, c, m + le, w);
            }
        }
      }, {
        key: "map",
        value: function(s, a, c) {
          if (this == hn || s.maps.length == 0)
            return this;
          return this.mapInner(s, a, 0, 0, c || Rr);
        }
      }, {
        key: "mapInner",
        value: function(s, a, c, m, w) {
          var S;
          for (var I = 0;I < this.local.length; I++) {
            var W = this.local[I].map(s, c, m);
            if (W && W.type.valid(a, W))
              (S || (S = [])).push(W);
            else if (w.onRemove)
              w.onRemove(this.local[I].spec);
          }
          if (this.children.length)
            return $h(this.children, S || [], s, a, c, m, w);
          else
            return S ? new o(S.sort(Ir), Ur) : hn;
        }
      }, {
        key: "add",
        value: function(s, a) {
          if (!a.length)
            return this;
          if (this == hn)
            return o.create(s, a);
          return this.addInner(s, a, 0);
        }
      }, {
        key: "addInner",
        value: function(s, a, c) {
          var m = this, w, S = 0;
          s.forEach(function(le, _e) {
            var we = _e + c, qe;
            if (!(qe = wc(a, le, we)))
              return;
            if (!w)
              w = m.children.slice();
            while (S < w.length && w[S] < _e)
              S += 3;
            if (w[S] == _e)
              w[S + 2] = w[S + 2].addInner(le, qe, we + 1);
            else
              w.splice(S, 0, _e, _e + le.nodeSize, Ms(qe, le, we + 1, Rr));
            S += 3;
          });
          var I = bc(S ? Sc(a) : a, -c);
          for (var W = 0;W < I.length; W++)
            if (!I[W].type.valid(s, I[W]))
              I.splice(W--, 1);
          return new o(I.length ? this.local.concat(I).sort(Ir) : this.local, w || this.children);
        }
      }, {
        key: "remove",
        value: function(s) {
          if (s.length == 0 || this == hn)
            return this;
          return this.removeInner(s, 0);
        }
      }, {
        key: "removeInner",
        value: function(s, a) {
          var c = this.children, m = this.local;
          for (var w = 0;w < c.length; w += 3) {
            var S = void 0, I = c[w] + a, W = c[w + 1] + a;
            for (var le = 0, _e;le < s.length; le++)
              if (_e = s[le]) {
                if (_e.from > I && _e.to < W)
                  s[le] = null, (S || (S = [])).push(_e);
              }
            if (!S)
              continue;
            if (c == this.children)
              c = this.children.slice();
            var we = c[w + 2].removeInner(S, I + 1);
            if (we != hn)
              c[w + 2] = we;
            else
              c.splice(w, 3), w -= 3;
          }
          if (m.length) {
            for (var qe = 0, at;qe < s.length; qe++)
              if (at = s[qe]) {
                for (var ut = 0;ut < m.length; ut++)
                  if (m[ut].eq(at, a)) {
                    if (m == this.local)
                      m = this.local.slice();
                    m.splice(ut--, 1);
                  }
              }
          }
          if (c == this.children && m == this.local)
            return this;
          return m.length || c.length ? new o(m, c) : hn;
        }
      }, {
        key: "forChild",
        value: function(s, a) {
          if (this == hn)
            return this;
          if (a.isLeaf)
            return o.empty;
          var c, m;
          for (var w = 0;w < this.children.length; w += 3)
            if (this.children[w] >= s) {
              if (this.children[w] == s)
                c = this.children[w + 2];
              break;
            }
          var S = s + 1, I = S + a.content.size;
          for (var W = 0;W < this.local.length; W++) {
            var le = this.local[W];
            if (le.from < I && le.to > S && le.type instanceof zo) {
              var _e = Math.max(S, le.from) - S, we = Math.min(I, le.to) - S;
              if (_e < we)
                (m || (m = [])).push(le.copy(_e, we));
            }
          }
          if (m) {
            var qe = new o(m.sort(Ir), Ur);
            return c ? new kc([qe, c]) : qe;
          }
          return c || hn;
        }
      }, {
        key: "eq",
        value: function(s) {
          if (this == s)
            return !0;
          if (!(s instanceof o) || this.local.length != s.local.length || this.children.length != s.children.length)
            return !1;
          for (var a = 0;a < this.local.length; a++)
            if (!this.local[a].eq(s.local[a]))
              return !1;
          for (var c = 0;c < this.children.length; c += 3)
            if (this.children[c] != s.children[c] || this.children[c + 1] != s.children[c + 1] || !this.children[c + 2].eq(s.children[c + 2]))
              return !1;
          return !0;
        }
      }, {
        key: "locals",
        value: function(s) {
          return na(this.localsInner(s));
        }
      }, {
        key: "localsInner",
        value: function(s) {
          if (this == hn)
            return Ur;
          if (s.inlineContent || !this.local.some(zo.is))
            return this.local;
          var a = [];
          for (var c = 0;c < this.local.length; c++)
            if (!(this.local[c].type instanceof zo))
              a.push(this.local[c]);
          return a;
        }
      }, {
        key: "forEachSet",
        value: function(s) {
          s(this);
        }
      }], [{
        key: "create",
        value: function(s, a) {
          return a.length ? Ms(a, s, 0, Rr) : hn;
        }
      }]), o;
    }();
    zn.empty = new zn([], []), zn.removeOverlap = na;
    var hn = zn.empty, kc = function() {
      function o(l) {
        Q(this, o), this.members = l;
      }
      return pe(o, [{
        key: "map",
        value: function(s, a) {
          var c = this.members.map(function(m) {
            return m.map(s, a, Rr);
          });
          return o.from(c);
        }
      }, {
        key: "forChild",
        value: function(s, a) {
          if (a.isLeaf)
            return zn.empty;
          var c = [];
          for (var m = 0;m < this.members.length; m++) {
            var w = this.members[m].forChild(s, a);
            if (w == hn)
              continue;
            if (w instanceof o)
              c = c.concat(w.members);
            else
              c.push(w);
          }
          return o.from(c);
        }
      }, {
        key: "eq",
        value: function(s) {
          if (!(s instanceof o) || s.members.length != this.members.length)
            return !1;
          for (var a = 0;a < this.members.length; a++)
            if (!this.members[a].eq(s.members[a]))
              return !1;
          return !0;
        }
      }, {
        key: "locals",
        value: function(s) {
          var a, c = !0;
          for (var m = 0;m < this.members.length; m++) {
            var w = this.members[m].localsInner(s);
            if (!w.length)
              continue;
            if (!a)
              a = w;
            else {
              if (c)
                a = a.slice(), c = !1;
              for (var S = 0;S < w.length; S++)
                a.push(w[S]);
            }
          }
          return a ? na(c ? a : a.sort(Ir)) : Ur;
        }
      }, {
        key: "forEachSet",
        value: function(s) {
          for (var a = 0;a < this.members.length; a++)
            this.members[a].forEachSet(s);
        }
      }], [{
        key: "from",
        value: function(s) {
          switch (s.length) {
            case 0:
              return hn;
            case 1:
              return s[0];
            default:
              return new o(s.every(function(a) {
                return a instanceof zn;
              }) ? s : s.reduce(function(a, c) {
                return a.concat(c instanceof zn ? c : c.members);
              }, []));
          }
        }
      }]), o;
    }();
    function $h(o, l, s, a, c, m, w) {
      var S = o.slice(), I = function(tr) {
        var Lr = 0;
        s.maps[W].forEach(function(Pr, Bo, on, sa) {
          var jn = sa - on - (Bo - Pr);
          for (var kn = 0;kn < S.length; kn += 3) {
            var Ic = S[kn + 1];
            if (Ic < 0 || Pr > Ic + tr - Lr)
              continue;
            var Lc = S[kn] + tr - Lr;
            if (Bo >= Lc)
              S[kn + 1] = Pr <= Lc ? -2 : -1;
            else if (Pr >= tr && jn)
              S[kn] += jn, S[kn + 1] += jn;
          }
          Lr += jn;
        }), tr = s.maps[W].map(tr, -1), le = tr;
      };
      for (var W = 0, le = m;W < s.maps.length; W++)
        I(le);
      var _e = !1;
      for (var we = 0;we < S.length; we += 3)
        if (S[we + 1] < 0) {
          if (S[we + 1] == -2) {
            _e = !0, S[we + 1] = -1;
            continue;
          }
          var qe = s.map(o[we] + m), at = qe - c;
          if (at < 0 || at >= a.content.size) {
            _e = !0;
            continue;
          }
          var ut = s.map(o[we + 1] + m, -1), St = ut - c, ft = a.content.findIndex(at), { index: Pt, offset: zt } = ft, Lt = a.maybeChild(Pt);
          if (Lt && zt == at && zt + Lt.nodeSize == St) {
            var Vt = S[we + 2].mapInner(s, Lt, qe + 1, o[we] + m + 1, w);
            if (Vt != hn)
              S[we] = at, S[we + 1] = St, S[we + 2] = Vt;
            else
              S[we + 1] = -2, _e = !0;
          } else
            _e = !0;
        }
      if (_e) {
        var Kt = Vh(S, o, l, s, c, m, w), Zt = Ms(Kt, a, 0, w);
        l = Zt.local;
        for (var rn = 0;rn < S.length; rn += 3)
          if (S[rn + 1] < 0)
            S.splice(rn, 3), rn -= 3;
        for (var ln = 0, tn = 0;ln < Zt.children.length; ln += 3) {
          var Wn = Zt.children[ln];
          while (tn < S.length && S[tn] < Wn)
            tn += 3;
          S.splice(tn, 0, Zt.children[ln], Zt.children[ln + 1], Zt.children[ln + 2]);
        }
      }
      return new zn(l.sort(Ir), S);
    }
    function bc(o, l) {
      if (!l || !o.length)
        return o;
      var s = [];
      for (var a = 0;a < o.length; a++) {
        var c = o[a];
        s.push(new _r(c.from + l, c.to + l, c.type));
      }
      return s;
    }
    function Vh(o, l, s, a, c, m, w) {
      function S(W, le) {
        for (var _e = 0;_e < W.local.length; _e++) {
          var we = W.local[_e].map(a, c, le);
          if (we)
            s.push(we);
          else if (w.onRemove)
            w.onRemove(W.local[_e].spec);
        }
        for (var qe = 0;qe < W.children.length; qe += 3)
          S(W.children[qe + 2], W.children[qe] + le + 1);
      }
      for (var I = 0;I < o.length; I += 3)
        if (o[I + 1] == -1)
          S(o[I + 2], l[I] + m + 1);
      return s;
    }
    function wc(o, l, s) {
      if (l.isLeaf)
        return null;
      var a = s + l.nodeSize, c = null;
      for (var m = 0, w;m < o.length; m++)
        if ((w = o[m]) && w.from > s && w.to < a)
          (c || (c = [])).push(w), o[m] = null;
      return c;
    }
    function Sc(o) {
      var l = [];
      for (var s = 0;s < o.length; s++)
        if (o[s] != null)
          l.push(o[s]);
      return l;
    }
    function Ms(o, l, s, a) {
      var c = [], m = !1;
      l.forEach(function(I, W) {
        var le = wc(o, I, W + s);
        if (le) {
          m = !0;
          var _e = Ms(le, I, s + W + 1, a);
          if (_e != hn)
            c.push(W, W + I.nodeSize, _e);
        }
      });
      var w = bc(m ? Sc(o) : o, -s).sort(Ir);
      for (var S = 0;S < w.length; S++)
        if (!w[S].type.valid(l, w[S])) {
          if (a.onRemove)
            a.onRemove(w[S].spec);
          w.splice(S--, 1);
        }
      return w.length || c.length ? new zn(w, c) : hn;
    }
    function Ir(o, l) {
      return o.from - l.from || o.to - l.to;
    }
    function na(o) {
      var l = o;
      for (var s = 0;s < l.length - 1; s++) {
        var a = l[s];
        if (a.from != a.to)
          for (var c = s + 1;c < l.length; c++) {
            var m = l[c];
            if (m.from == a.from) {
              if (m.to != a.to) {
                if (l == o)
                  l = o.slice();
                l[c] = m.copy(m.from, a.to), xc(l, c + 1, m.copy(a.to, m.to));
              }
              continue;
            } else {
              if (m.from < a.to) {
                if (l == o)
                  l = o.slice();
                l[s] = a.copy(a.from, m.from), xc(l, c, a.copy(m.from, a.to));
              }
              break;
            }
          }
      }
      return l;
    }
    function xc(o, l, s) {
      while (l < o.length && Ir(s, o[l]) > 0)
        l++;
      o.splice(l, 0, s);
    }
    function ra(o) {
      var l = [];
      if (o.someProp("decorations", function(s) {
        var a = s(o.state);
        if (a && a != hn)
          l.push(a);
      }), o.cursorWrapper)
        l.push(zn.create(o.state.doc, [o.cursorWrapper.deco]));
      return kc.from(l);
    }
    var Hh = {
      childList: !0,
      characterData: !0,
      characterDataOldValue: !0,
      attributes: !0,
      attributeOldValue: !0,
      subtree: !0
    }, Wh = oe && Pe <= 11, jh = function() {
      function o() {
        Q(this, o), this.anchorNode = null, this.anchorOffset = 0, this.focusNode = null, this.focusOffset = 0;
      }
      return pe(o, [{
        key: "set",
        value: function(s) {
          this.anchorNode = s.anchorNode, this.anchorOffset = s.anchorOffset, this.focusNode = s.focusNode, this.focusOffset = s.focusOffset;
        }
      }, {
        key: "clear",
        value: function() {
          this.anchorNode = this.focusNode = null;
        }
      }, {
        key: "eq",
        value: function(s) {
          return s.anchorNode == this.anchorNode && s.anchorOffset == this.anchorOffset && s.focusNode == this.focusNode && s.focusOffset == this.focusOffset;
        }
      }]), o;
    }(), Kh = function() {
      function o(l, s) {
        var a = this;
        if (Q(this, o), this.view = l, this.handleDOMChange = s, this.queue = [], this.flushingSoon = -1, this.observer = null, this.currentSelection = new jh, this.onCharData = null, this.suppressingSelectionUpdates = !1, this.lastChangedTextNode = null, this.observer = window.MutationObserver && new window.MutationObserver(function(c) {
          for (var m = 0;m < c.length; m++)
            a.queue.push(c[m]);
          if (oe && Pe <= 11 && c.some(function(w) {
            return w.type == "childList" && w.removedNodes.length || w.type == "characterData" && w.oldValue.length > w.target.nodeValue.length;
          }))
            a.flushSoon();
          else if (it && l.composing && c.some(function(w) {
            return w.type == "childList" && w.target.nodeName == "TR";
          }))
            l.input.badSafariComposition = !0, a.flushSoon();
          else
            a.flush();
        }), Wh)
          this.onCharData = function(c) {
            a.queue.push({
              target: c.target,
              type: "characterData",
              oldValue: c.prevValue
            }), a.flushSoon();
          };
        this.onSelectionChange = this.onSelectionChange.bind(this);
      }
      return pe(o, [{
        key: "flushSoon",
        value: function() {
          var s = this;
          if (this.flushingSoon < 0)
            this.flushingSoon = window.setTimeout(function() {
              s.flushingSoon = -1, s.flush();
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
            this.observer.takeRecords(), this.observer.observe(this.view.dom, Hh);
          if (this.onCharData)
            this.view.dom.addEventListener("DOMCharacterDataModified", this.onCharData);
          this.connectSelection();
        }
      }, {
        key: "stop",
        value: function() {
          var s = this;
          if (this.observer) {
            var a = this.observer.takeRecords();
            if (a.length) {
              for (var c = 0;c < a.length; c++)
                this.queue.push(a[c]);
              window.setTimeout(function() {
                return s.flush();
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
          var s = this;
          this.suppressingSelectionUpdates = !0, setTimeout(function() {
            return s.suppressingSelectionUpdates = !1;
          }, 50);
        }
      }, {
        key: "onSelectionChange",
        value: function() {
          if (!Je(this.view))
            return;
          if (this.suppressingSelectionUpdates)
            return N(this.view);
          if (oe && Pe <= 11 && !this.view.state.selection.empty) {
            var s = this.view.domSelectionRange();
            if (s.focusNode && be(s.focusNode, s.focusOffset, s.anchorNode, s.anchorOffset))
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
        value: function(s) {
          if (!s.focusNode)
            return !0;
          var a = /* @__PURE__ */ new Set, c;
          for (var m = s.focusNode;m; m = K(m))
            a.add(m);
          for (var w = s.anchorNode;w; w = K(w))
            if (a.has(w)) {
              c = w;
              break;
            }
          var S = c && this.view.docView.nearestDesc(c);
          if (S && S.ignoreMutation({
            type: "selection",
            target: G(c) ? c.parentNode : c
          }))
            return this.setCurSelection(), !0;
        }
      }, {
        key: "pendingRecords",
        value: function() {
          if (this.observer) {
            var s = d(this.observer.takeRecords()), a;
            try {
              for (s.s();!(a = s.n()).done; ) {
                var c = a.value;
                this.queue.push(c);
              }
            } catch (m) {
              s.e(m);
            } finally {
              s.f();
            }
          }
          return this.queue;
        }
      }, {
        key: "flush",
        value: function() {
          var s = this.view;
          if (!s.docView || this.flushingSoon > -1)
            return;
          var a = this.pendingRecords();
          if (a.length)
            this.queue = [];
          var c = s.domSelectionRange(), m = !this.suppressingSelectionUpdates && !this.currentSelection.eq(c) && Je(s) && !this.ignoreSelectionChange(c), w = -1, S = -1, I = !1, W = [];
          if (s.editable)
            for (var le = 0;le < a.length; le++) {
              var _e = this.registerMutation(a[le], W);
              if (_e) {
                if (w = w < 0 ? _e.from : Math.min(_e.from, w), S = S < 0 ? _e.to : Math.max(_e.to, S), _e.typeOver)
                  I = !0;
              }
            }
          if (W.some(function(tn) {
            return tn.nodeName == "BR";
          }) && (s.input.lastKeyCode == 8 || s.input.lastKeyCode == 46 || Ge && (s.composing || s.input.compositionEndedAt > Date.now() - 50) && a.some(function(tn) {
            return tn.type == "childList" && tn.removedNodes.length;
          }))) {
            var we = d(W), qe;
            try {
              for (we.s();!(qe = we.n()).done; ) {
                var at = qe.value;
                if (at.nodeName == "BR" && at.parentNode) {
                  var ut = at.nextSibling;
                  while (ut && Ue(ut)) {
                    if (ut.contentEditable == "false") {
                      at.parentNode.removeChild(at);
                      break;
                    }
                    ut = ut.firstChild;
                  }
                }
              }
            } catch (tn) {
              we.e(tn);
            } finally {
              we.f();
            }
          } else if (Le && W.length) {
            var St = W.filter(function(tn) {
              return tn.nodeName == "BR";
            });
            if (St.length == 2) {
              var ft = r(St, 2), Pt = ft[0], zt = ft[1];
              if (Pt.parentNode && Pt.parentNode.parentNode == zt.parentNode)
                zt.remove();
              else
                Pt.remove();
            } else {
              var Lt = this.currentSelection.focusNode, Vt = d(St), Kt;
              try {
                for (Vt.s();!(Kt = Vt.n()).done; ) {
                  var Zt = Kt.value, rn = Zt.parentNode;
                  if (rn && rn.nodeName == "LI" && (!Lt || Uh(s, Lt) != rn))
                    Zt.remove();
                }
              } catch (tn) {
                Vt.e(tn);
              } finally {
                Vt.f();
              }
            }
          }
          var ln = null;
          if (w < 0 && m && s.input.lastFocus > Date.now() - 200 && Math.max(s.input.lastTouch, s.input.lastClick.time) < Date.now() - 300 && ot(c) && (ln = k(s)) && ln.eq($e.Selection.near(s.state.doc.resolve(0), 1)))
            s.input.lastFocus = 0, N(s), this.currentSelection.set(c), s.scrollToSelection();
          else if (w > -1 || m) {
            if (w > -1)
              s.docView.markDirty(w, S), qh(s);
            if (s.input.badSafariComposition)
              s.input.badSafariComposition = !1, Gh(s, W);
            if (this.handleDOMChange(w, S, I, W), s.docView && s.docView.dirty)
              s.updateState(s.state);
            else if (!this.currentSelection.eq(c))
              N(s);
            this.currentSelection.set(c);
          }
        }
      }, {
        key: "registerMutation",
        value: function(s, a) {
          if (a.indexOf(s.target) > -1)
            return null;
          var c = this.view.docView.nearestDesc(s.target);
          if (s.type == "attributes" && (c == this.view.docView || s.attributeName == "contenteditable" || s.attributeName == "style" && !s.oldValue && !s.target.getAttribute("style")))
            return null;
          if (!c || c.ignoreMutation(s))
            return null;
          if (s.type == "childList") {
            for (var m = 0;m < s.addedNodes.length; m++) {
              var w = s.addedNodes[m];
              if (a.push(w), G(w))
                this.lastChangedTextNode = w;
            }
            if (c.contentDOM && c.contentDOM != c.dom && !c.contentDOM.contains(s.target))
              return {
                from: c.posBefore,
                to: c.posAfter
              };
            var { previousSibling: S, nextSibling: I } = s;
            if (oe && Pe <= 11 && s.addedNodes.length)
              for (var W = 0;W < s.addedNodes.length; W++) {
                var le = s.addedNodes[W], { previousSibling: _e, nextSibling: we } = le;
                if (!_e || Array.prototype.indexOf.call(s.addedNodes, _e) < 0)
                  S = _e;
                if (!we || Array.prototype.indexOf.call(s.addedNodes, we) < 0)
                  I = we;
              }
            var qe = S && S.parentNode == s.target ? Oe(S) + 1 : 0, at = c.localPosFromDOM(s.target, qe, -1), ut = I && I.parentNode == s.target ? Oe(I) : s.target.childNodes.length, St = c.localPosFromDOM(s.target, ut, 1);
            return {
              from: at,
              to: St
            };
          } else if (s.type == "attributes")
            return {
              from: c.posAtStart - c.border,
              to: c.posAtEnd + c.border
            };
          else
            return this.lastChangedTextNode = s.target, {
              from: c.posAtStart,
              to: c.posAtEnd,
              typeOver: s.target.nodeValue == s.oldValue
            };
        }
      }]), o;
    }(), Mc = /* @__PURE__ */ new WeakMap, Cc = !1;
    function qh(o) {
      if (Mc.has(o))
        return;
      if (Mc.set(o, null), ["normal", "nowrap", "pre-line"].indexOf(getComputedStyle(o.dom).whiteSpace) !== -1) {
        if (o.requiresGeckoHackNode = Le, Cc)
          return;
        console.warn("ProseMirror expects the CSS white-space property to be set, preferably to 'pre-wrap'. It is recommended to load style/prosemirror.css from the prosemirror-view package."), Cc = !0;
      }
    }
    function Ec(o, l) {
      var { startContainer: s, startOffset: a, endContainer: c, endOffset: m } = l, w = o.domAtPos(o.state.selection.anchor);
      if (be(w.node, w.offset, c, m)) {
        var S = [c, m, s, a];
        s = S[0], a = S[1], c = S[2], m = S[3];
      }
      return {
        anchorNode: s,
        anchorOffset: a,
        focusNode: c,
        focusOffset: m
      };
    }
    function Jh(o, l) {
      if (l.getComposedRanges) {
        var s = l.getComposedRanges(o.root)[0];
        if (s)
          return Ec(o, s);
      }
      var a;
      function c(m) {
        m.preventDefault(), m.stopImmediatePropagation(), a = m.getTargetRanges()[0];
      }
      return o.dom.addEventListener("beforeinput", c, !0), document.execCommand("indent"), o.dom.removeEventListener("beforeinput", c, !0), a ? Ec(o, a) : null;
    }
    function Uh(o, l) {
      for (var s = l.parentNode;s && s != o.dom; s = s.parentNode) {
        var a = o.docView.nearestDesc(s, !0);
        if (a && a.node.isBlock)
          return s;
      }
      return null;
    }
    function Gh(o, l) {
      var s, a = o.domSelectionRange(), { focusNode: c, focusOffset: m } = a, w = d(l), S;
      try {
        for (w.s();!(S = w.n()).done; ) {
          var I = S.value;
          if (((s = I.parentNode) === null || s === void 0 ? void 0 : s.nodeName) == "TR") {
            var W = I.nextSibling;
            while (W && W.nodeName != "TD" && W.nodeName != "TH")
              W = W.nextSibling;
            if (W) {
              var le = W;
              for (;; ) {
                var _e = le.firstChild;
                if (!_e || !Ue(_e) || _e.contentEditable == "false" || /^(BR|IMG)$/.test(_e.nodeName))
                  break;
                le = _e;
              }
              if (le.insertBefore(I, le.firstChild), c == I)
                o.domSelection().collapse(I, m);
            } else
              I.parentNode.removeChild(I);
          }
        }
      } catch (we) {
        w.e(we);
      } finally {
        w.f();
      }
    }
    function Xh(o, l, s, a) {
      var c = o.docView.parseRange(l, s), { node: m, fromOffset: w, toOffset: S, from: I, to: W } = c, le = o.domSelectionRange(), _e, we = le.anchorNode;
      if (we && Se(o.dom, we)) {
        if (_e = [{
          node: we,
          offset: le.anchorOffset
        }], !ot(le))
          _e.push({
            node: le.focusNode,
            offset: le.focusOffset
          });
      }
      if (Ge && o.input.lastKeyCode === 8)
        for (var qe = S;qe > w; qe--) {
          var at = m.childNodes[qe - 1], ut = at.pmViewDesc;
          if (at.nodeName == "BR" && !ut) {
            S = qe;
            break;
          }
          if (!ut || ut.size)
            break;
        }
      var St = o.state.doc, ft = o.someProp("domParser") || ze.DOMParser.fromSchema(o.state.schema), Pt = St.resolve(I), zt = null, Lt = ft.parse(m, {
        topNode: Pt.parent,
        topMatch: Pt.parent.contentMatchAt(Pt.index()),
        topOpen: !0,
        from: w,
        to: S,
        preserveWhitespace: Pt.parent.type.whitespace == "pre" ? "full" : !0,
        findPositions: _e,
        ruleFromNode: Yh(a),
        context: Pt
      });
      if (_e && _e[0].pos != null) {
        var Vt = _e[0].pos, Kt = _e[1] && _e[1].pos;
        if (Kt == null)
          Kt = Vt;
        zt = {
          anchor: Vt + I,
          head: Kt + I
        };
      }
      return {
        doc: Lt,
        sel: zt,
        from: I,
        to: W
      };
    }
    var Yh = function(l) {
      return function(s) {
        var a = s.pmViewDesc;
        if (a)
          return a.parseRule(l);
        else if (s.nodeName == "BR" && s.parentNode) {
          if (it && /^(ul|ol)$/i.test(s.parentNode.nodeName)) {
            var c = document.createElement("div");
            return c.appendChild(document.createElement("li")), {
              skip: c
            };
          } else if (s.parentNode.lastChild == s || it && /^(tr|table)$/i.test(s.parentNode.nodeName))
            return {
              ignore: !0
            };
        } else if (s.nodeName == "IMG" && s.getAttribute("mark-placeholder"))
          return {
            ignore: !0
          };
        return null;
      };
    }, Qh = /^(a|abbr|acronym|b|bd[io]|big|br|button|cite|code|data(list)?|del|dfn|em|i|img|ins|kbd|label|map|mark|meter|output|q|ruby|s|samp|small|span|strong|su[bp]|time|u|tt|var)$/i;
    function Zh(o, l, s, a, c) {
      var m = o.input.compositionPendingChanges || (o.composing ? o.input.compositionID : 0);
      if (o.input.compositionPendingChanges = 0, l < 0) {
        var w = o.input.lastSelectionTime > Date.now() - 50 ? o.input.lastSelectionOrigin : null, S = k(o, w);
        if (S && !o.state.selection.eq(S)) {
          if (Ge && De && o.input.lastKeyCode === 13 && Date.now() - 100 < o.input.lastKeyCodeTime && o.someProp("handleKeyDown", function(on) {
            return on(o, ye(13, "Enter"));
          }))
            return;
          var I = o.state.tr.setSelection(S);
          if (w == "pointer")
            I.setMeta("pointer", !0);
          else if (w == "key")
            I.scrollIntoView();
          if (m)
            I.setMeta("composition", m);
          o.dispatch(I);
        }
        return;
      }
      var W = o.state.doc.resolve(l), le = W.sharedDepth(s);
      l = W.before(le + 1), s = o.state.doc.resolve(s).after(le + 1);
      var _e = o.state.selection, we = Xh(o, l, s, c), qe = o.state.doc, at = qe.slice(we.from, we.to), ut, St;
      if (o.input.lastKeyCode === 8 && Date.now() - 100 < o.input.lastKeyCodeTime)
        ut = o.state.selection.to, St = "end";
      else
        ut = o.state.selection.from, St = "start";
      o.input.lastKeyCode = null;
      var ft = rp(at.content, we.doc.content, we.from, ut, St);
      if (ft)
        o.input.domChangeCount++;
      if ((Mt && o.input.lastIOSEnter > Date.now() - 225 || De) && c.some(function(on) {
        return Ue(on) && !Qh.test(on.nodeName);
      }) && (!ft || ft.endA >= ft.endB) && o.someProp("handleKeyDown", function(on) {
        return on(o, ye(13, "Enter"));
      })) {
        o.input.lastIOSEnter = 0;
        return;
      }
      if (!ft)
        if (a && _e instanceof $e.TextSelection && !_e.empty && _e.$head.sameParent(_e.$anchor) && !o.composing && !(we.sel && we.sel.anchor != we.sel.head))
          ft = {
            start: _e.from,
            endA: _e.to,
            endB: _e.to
          };
        else {
          if (we.sel) {
            var Pt = Nc(o, o.state.doc, we.sel);
            if (Pt && !Pt.eq(o.state.selection)) {
              var zt = o.state.tr.setSelection(Pt);
              if (m)
                zt.setMeta("composition", m);
              o.dispatch(zt);
            }
          }
          return;
        }
      if (o.state.selection.from < o.state.selection.to && ft.start == ft.endB && o.state.selection instanceof $e.TextSelection) {
        if (ft.start > o.state.selection.from && ft.start <= o.state.selection.from + 2 && o.state.selection.from >= we.from)
          ft.start = o.state.selection.from;
        else if (ft.endA < o.state.selection.to && ft.endA >= o.state.selection.to - 2 && o.state.selection.to <= we.to)
          ft.endB += o.state.selection.to - ft.endA, ft.endA = o.state.selection.to;
      }
      if (oe && Pe <= 11 && ft.endB == ft.start + 1 && ft.endA == ft.start && ft.start > we.from && we.doc.textBetween(ft.start - we.from - 1, ft.start - we.from + 1) == "  ")
        ft.start--, ft.endA--, ft.endB--;
      var Lt = we.doc.resolveNoCache(ft.start - we.from), Vt = we.doc.resolveNoCache(ft.endB - we.from), Kt = qe.resolve(ft.start), Zt = Lt.sameParent(Vt) && Lt.parent.inlineContent && Kt.end() >= ft.endA;
      if ((Mt && o.input.lastIOSEnter > Date.now() - 225 && (!Zt || c.some(function(on) {
        return on.nodeName == "DIV" || on.nodeName == "P";
      })) || !Zt && np(we.doc, Lt.pos, Vt.pos)) && o.someProp("handleKeyDown", function(on) {
        return on(o, ye(13, "Enter"));
      })) {
        o.input.lastIOSEnter = 0;
        return;
      }
      if (o.state.selection.anchor > ft.start && tp(qe, ft.start, ft.endA, Lt, Vt) && o.someProp("handleKeyDown", function(on) {
        return on(o, ye(8, "Backspace"));
      })) {
        if (De && Ge)
          o.domObserver.suppressSelectionUpdates();
        return;
      }
      if (Ge && ft.endB == ft.start)
        o.input.lastChromeDelete = Date.now();
      if (De && !Zt && Lt.start() != Vt.start() && Vt.parentOffset == 0 && Lt.depth == Vt.depth && we.sel && we.sel.anchor == we.sel.head && we.sel.head == ft.endA)
        ft.endB -= 2, Vt = we.doc.resolveNoCache(ft.endB - we.from), setTimeout(function() {
          o.someProp("handleKeyDown", function(on) {
            return on(o, ye(13, "Enter"));
          });
        }, 20);
      var rn = ft.start, ln = ft.endA, tn = function(sa) {
        var jn = sa || o.state.tr.replace(rn, ln, we.doc.slice(ft.start - we.from, ft.endB - we.from));
        if (we.sel) {
          var kn = Nc(o, jn.doc, we.sel);
          if (kn && !(Ge && o.composing && kn.empty && (ft.start != ft.endB || o.input.lastChromeDelete < Date.now() - 100) && (kn.head == rn || kn.head == jn.mapping.map(ln) - 1) || oe && kn.empty && kn.head == rn))
            jn.setSelection(kn);
        }
        if (m)
          jn.setMeta("composition", m);
        return jn.scrollIntoView();
      }, Wn;
      if (Zt)
        if (Lt.pos == Vt.pos) {
          if (oe && Pe <= 11 && Lt.parentOffset == 0)
            o.domObserver.suppressSelectionUpdates(), setTimeout(function() {
              return N(o);
            }, 20);
          var Cs = tn(o.state.tr.delete(rn, ln)), tr = qe.resolve(ft.start).marksAcross(qe.resolve(ft.endA));
          if (tr)
            Cs.ensureMarks(tr);
          o.dispatch(Cs);
        } else if (ft.endA == ft.endB && (Wn = ep(Lt.parent.content.cut(Lt.parentOffset, Vt.parentOffset), Kt.parent.content.cut(Kt.parentOffset, ft.endA - Kt.start())))) {
          var Lr = tn(o.state.tr);
          if (Wn.type == "add")
            Lr.addMark(rn, ln, Wn.mark);
          else
            Lr.removeMark(rn, ln, Wn.mark);
          o.dispatch(Lr);
        } else if (Lt.parent.child(Lt.index()).isText && Lt.index() == Vt.index() - (Vt.textOffset ? 0 : 1)) {
          var Pr = Lt.parent.textBetween(Lt.parentOffset, Vt.parentOffset), Bo = function() {
            return tn(o.state.tr.insertText(Pr, rn, ln));
          };
          if (!o.someProp("handleTextInput", function(on) {
            return on(o, rn, ln, Pr, Bo);
          }))
            o.dispatch(Bo());
        } else
          o.dispatch(tn());
      else
        o.dispatch(tn());
    }
    function Nc(o, l, s) {
      if (Math.max(s.anchor, s.head) > l.content.size)
        return null;
      return Ie(o, l.resolve(s.anchor), l.resolve(s.head));
    }
    function ep(o, l) {
      var s = o.firstChild.marks, a = l.firstChild.marks, c = s, m = a, w, S, I;
      for (var W = 0;W < a.length; W++)
        c = a[W].removeFromSet(c);
      for (var le = 0;le < s.length; le++)
        m = s[le].removeFromSet(m);
      if (c.length == 1 && m.length == 0)
        S = c[0], w = "add", I = function(at) {
          return at.mark(S.addToSet(at.marks));
        };
      else if (c.length == 0 && m.length == 1)
        S = m[0], w = "remove", I = function(at) {
          return at.mark(S.removeFromSet(at.marks));
        };
      else
        return null;
      var _e = [];
      for (var we = 0;we < l.childCount; we++)
        _e.push(I(l.child(we)));
      if (ze.Fragment.from(_e).eq(o))
        return {
          mark: S,
          type: w
        };
    }
    function tp(o, l, s, a, c) {
      if (s - l <= c.pos - a.pos || oa(a, !0, !1) < c.pos)
        return !1;
      var m = o.resolve(l);
      if (!a.parent.isTextblock) {
        var w = m.nodeAfter;
        return w != null && s == l + w.nodeSize;
      }
      if (m.parentOffset < m.parent.content.size || !m.parent.isTextblock)
        return !1;
      var S = o.resolve(oa(m, !0, !0));
      if (!S.parent.isTextblock || S.pos > s || oa(S, !0, !1) < s)
        return !1;
      return a.parent.content.cut(a.parentOffset).eq(S.parent.content);
    }
    function np(o, l, s) {
      var a = 0, c = 0;
      return o.nodesBetween(l, s, function(m, w) {
        if (m.isTextblock && w >= l && w < s)
          a++;
        else if (m.isText ? /\S/.test(m.text.slice(Math.max(0, l - w), Math.min(m.nodeSize, s - w))) : m.isLeaf)
          c++;
      }), c == 0 && a == 1;
    }
    function oa(o, l, s) {
      var a = o.depth, c = l ? o.end() : o.pos;
      while (a > 0 && (l || o.indexAfter(a) == o.node(a).childCount))
        a--, c++, l = !1;
      if (s) {
        var m = o.node(a).maybeChild(o.indexAfter(a));
        while (m && !m.isLeaf)
          m = m.firstChild, c++;
      }
      return c;
    }
    function rp(o, l, s, a, c) {
      var m = o.findDiffStart(l, s), w = s + o.size, S = s + l.size;
      if (m == null)
        return null;
      var I = o.findDiffEnd(l, w, S), { a: W, b: le } = I;
      if (c == "end") {
        var _e = Math.max(0, m - Math.min(W, le));
        a -= W + _e - m;
      }
      if (W < m && w < S) {
        var we = a <= m && a >= W ? m - a : 0;
        m -= we, le = m + (le - W), W = m;
      } else if (le < m) {
        var qe = a <= m && a >= le ? m - a : 0;
        m -= qe, W = m + (W - le), le = m;
      }
      return {
        start: m,
        endA: W,
        endB: le
      };
    }
    var op = Xi, sp = Ro, Ac = function() {
      function o(l, s) {
        var a = this;
        if (Q(this, o), this._root = null, this.focused = !1, this.trackWrites = null, this.mounted = !1, this.markCursor = null, this.cursorWrapper = null, this.lastSelectedViewDesc = void 0, this.input = new vh, this.prevDirectPlugins = [], this.pluginViews = [], this.requiresGeckoHackNode = !1, this.dragging = null, this._props = s, this.state = s.state, this.directPlugins = s.plugins || [], this.directPlugins.forEach(Rc), this.dispatch = this.dispatch.bind(this), this.dom = l && l.mount || document.createElement("div"), l) {
          if (l.appendChild)
            l.appendChild(this.dom);
          else if (typeof l == "function")
            l(this.dom);
          else if (l.mount)
            this.mounted = !0;
        }
        this.editable = Dc(this), Tc(this), this.nodeViews = _c(this), this.docView = E(this.state.doc, Oc(this), ra(this), this.dom, this), this.domObserver = new Kh(this, function(c, m, w, S) {
          return Zh(a, c, m, w, S);
        }), this.domObserver.start(), yh(this), this.updatePluginViews();
      }
      return pe(o, [{
        key: "composing",
        get: function() {
          return this.input.composing;
        }
      }, {
        key: "props",
        get: function() {
          if (this._props.state != this.state) {
            var s = this._props;
            this._props = {};
            for (var a in s)
              this._props[a] = s[a];
            this._props.state = this.state;
          }
          return this._props;
        }
      }, {
        key: "update",
        value: function(s) {
          if (s.handleDOMEvents != this._props.handleDOMEvents)
            Qi(this);
          var a = this._props;
          if (this._props = s, s.plugins)
            s.plugins.forEach(Rc), this.directPlugins = s.plugins;
          this.updateStateInner(s.state, a);
        }
      }, {
        key: "setProps",
        value: function(s) {
          var a = {};
          for (var c in this._props)
            a[c] = this._props[c];
          a.state = this.state;
          for (var m in s)
            a[m] = s[m];
          this.update(a);
        }
      }, {
        key: "updateState",
        value: function(s) {
          this.updateStateInner(s, this._props);
        }
      }, {
        key: "updateStateInner",
        value: function(s, a) {
          var c, m = this.state, w = !1, S = !1;
          if (s.storedMarks && this.composing)
            hc(this), S = !0;
          this.state = s;
          var I = m.plugins != s.plugins || this._props.plugins != a.plugins;
          if (I || this._props.plugins != a.plugins || this._props.nodeViews != a.nodeViews) {
            var W = _c(this);
            if (ap(W, this.nodeViews))
              this.nodeViews = W, w = !0;
          }
          if (I || a.handleDOMEvents != this._props.handleDOMEvents)
            Qi(this);
          this.editable = Dc(this), Tc(this);
          var le = ra(this), _e = Oc(this), we = m.plugins != s.plugins && !m.doc.eq(s.doc) ? "reset" : s.scrollToSelection > m.scrollToSelection ? "to selection" : "preserve", qe = w || !this.docView.matchesNode(s.doc, _e, le);
          if (qe || !s.selection.eq(m.selection))
            S = !0;
          var at = we == "preserve" && S && this.dom.style.overflowAnchor == null && Ct(this);
          if (S) {
            this.domObserver.stop();
            var ut = qe && (oe || Ge) && !this.composing && !m.selection.empty && !s.selection.empty && ip(m.selection, s.selection);
            if (qe) {
              var St = Ge ? this.trackWrites = this.domSelectionRange().focusNode : null;
              if (this.composing)
                this.input.compositionNode = Rh(this);
              if (w || !this.docView.update(s.doc, _e, le, this))
                this.docView.updateOuterDeco(_e), this.docView.destroy(), this.docView = E(s.doc, _e, le, this.dom, this);
              if (St && (!this.trackWrites || !this.dom.contains(this.trackWrites)))
                ut = !0;
            }
            var ft = this.input.mouseDown;
            if (ut || !(ft && this.domObserver.currentSelection.eq(this.domSelectionRange()) && yt(this) && ft.delaySelUpdate()))
              N(this, ut);
            else
              ve(this, s.selection), this.domObserver.setCurSelection();
            this.domObserver.start();
          }
          if (this.updatePluginViews(m), ((c = this.dragging) === null || c === void 0 ? void 0 : c.node) && !m.doc.eq(s.doc))
            this.updateDraggedNode(this.dragging, m);
          if (we == "reset")
            this.dom.scrollTop = 0;
          else if (we == "to selection")
            this.scrollToSelection();
          else if (at)
            jt(at);
        }
      }, {
        key: "scrollToSelection",
        value: function() {
          var s = this, a = this.domSelectionRange().focusNode;
          if (!a || !Se(this.dom, a))
            ;
          else if (this.someProp("handleScrollToSelection", function(m) {
            return m(s);
          }))
            ;
          else if (this.state.selection instanceof $e.NodeSelection) {
            var c = this.docView.domAfterPos(this.state.selection.from);
            if (Ue(c))
              Bt(this, c.getBoundingClientRect(), a);
          } else
            Bt(this, this.coordsAtPos(this.state.selection.head, 1), a);
        }
      }, {
        key: "destroyPluginViews",
        value: function() {
          var s;
          while (s = this.pluginViews.pop())
            if (s.destroy)
              s.destroy();
        }
      }, {
        key: "updatePluginViews",
        value: function(s) {
          if (!s || s.plugins != this.state.plugins || this.directPlugins != this.prevDirectPlugins) {
            this.prevDirectPlugins = this.directPlugins, this.destroyPluginViews();
            for (var a = 0;a < this.directPlugins.length; a++) {
              var c = this.directPlugins[a];
              if (c.spec.view)
                this.pluginViews.push(c.spec.view(this));
            }
            for (var m = 0;m < this.state.plugins.length; m++) {
              var w = this.state.plugins[m];
              if (w.spec.view)
                this.pluginViews.push(w.spec.view(this));
            }
          } else
            for (var S = 0;S < this.pluginViews.length; S++) {
              var I = this.pluginViews[S];
              if (I.update)
                I.update(this, s);
            }
        }
      }, {
        key: "updateDraggedNode",
        value: function(s, a) {
          var c = s.node, m = -1;
          if (c.from < this.state.doc.content.size && this.state.doc.nodeAt(c.from) == c.node)
            m = c.from;
          else {
            var w = c.from + (this.state.doc.content.size - a.doc.content.size), S = w > 0 && w < this.state.doc.content.size && this.state.doc.nodeAt(w);
            if (S == c.node)
              m = w;
          }
          this.dragging = new mc(s.slice, s.move, m < 0 ? void 0 : $e.NodeSelection.create(this.state.doc, m));
        }
      }, {
        key: "someProp",
        value: function(s, a) {
          var c = this._props && this._props[s], m;
          if (c != null && (m = a ? a(c) : c))
            return m;
          for (var w = 0;w < this.directPlugins.length; w++) {
            var S = this.directPlugins[w].props[s];
            if (S != null && (m = a ? a(S) : S))
              return m;
          }
          var I = this.state.plugins;
          if (I)
            for (var W = 0;W < I.length; W++) {
              var le = I[W].props[s];
              if (le != null && (m = a ? a(le) : le))
                return m;
            }
        }
      }, {
        key: "hasFocus",
        value: function() {
          if (oe) {
            var s = this.root.activeElement;
            if (s == this.dom)
              return !0;
            if (!s || !this.dom.contains(s))
              return !1;
            while (s && this.dom != s && this.dom.contains(s)) {
              if (s.contentEditable == "false")
                return !1;
              s = s.parentElement;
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
          var s = this, a = this._root;
          if (a == null) {
            var c = function(I) {
              if (I.nodeType == 9 || I.nodeType == 11 && I.host) {
                if (!I.getSelection)
                  Object.getPrototypeOf(I).getSelection = function() {
                    return I.ownerDocument.getSelection();
                  };
                return {
                  v: s._root = I
                };
              }
            }, m;
            for (var w = this.dom.parentNode;w; w = w.parentNode)
              if (m = c(w), m)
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
        value: function(s) {
          return Hn(this, s);
        }
      }, {
        key: "coordsAtPos",
        value: function(s) {
          var a = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : 1;
          return J(this, s, a);
        }
      }, {
        key: "domAtPos",
        value: function(s) {
          var a = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : 0;
          return this.docView.domFromPos(s, a);
        }
      }, {
        key: "nodeDOM",
        value: function(s) {
          var a = this.docView.descAt(s);
          return a ? a.nodeDOM : null;
        }
      }, {
        key: "posAtDOM",
        value: function(s, a) {
          var c = arguments.length > 2 && arguments[2] !== void 0 ? arguments[2] : -1, m = this.docView.posFromDOM(s, a, c);
          if (m == null)
            throw RangeError("DOM position not inside the editor");
          return m;
        }
      }, {
        key: "endOfTextblock",
        value: function(s, a) {
          return xt(this, a || this.state, s);
        }
      }, {
        key: "pasteHTML",
        value: function(s, a) {
          return Lo(this, "", s, !1, a || new ClipboardEvent("paste"));
        }
      }, {
        key: "pasteText",
        value: function(s, a) {
          return Lo(this, s, null, !0, a || new ClipboardEvent("paste"));
        }
      }, {
        key: "serializeForClipboard",
        value: function(s) {
          return Gi(this, s);
        }
      }, {
        key: "destroy",
        value: function() {
          if (!this.docView)
            return;
          if (kh(this), this.destroyPluginViews(), this.mounted)
            this.docView.update(this.state.doc, [], ra(this), this), this.dom.textContent = "";
          else if (this.dom.parentNode)
            this.dom.parentNode.removeChild(this.dom);
          this.docView.destroy(), this.docView = null, me();
        }
      }, {
        key: "isDestroyed",
        get: function() {
          return this.docView == null;
        }
      }, {
        key: "dispatchEvent",
        value: function(s) {
          return wh(this, s);
        }
      }, {
        key: "domSelectionRange",
        value: function() {
          var s = this.dom.isConnected !== !1 && this.domSelection();
          if (!s)
            return {
              focusNode: null,
              focusOffset: 0,
              anchorNode: null,
              anchorOffset: 0
            };
          return it && this.root.nodeType === 11 && Fe(this.dom.ownerDocument) == this.dom && Jh(this, s) || s;
        }
      }, {
        key: "domSelection",
        value: function() {
          return this.root.getSelection();
        }
      }]), o;
    }();
    Ac.prototype.dispatch = function(o) {
      var l = this._props.dispatchTransaction;
      if (l)
        l.call(this, o);
      else
        this.updateState(this.state.apply(o));
    };
    function Oc(o) {
      var l = Object.create(null);
      if (l.class = "ProseMirror", l.contenteditable = String(o.editable), o.someProp("attributes", function(s) {
        if (typeof s == "function")
          s = s(o.state);
        if (s) {
          for (var a in s)
            if (a == "class")
              l.class += " " + s[a];
            else if (a == "style")
              l.style = (l.style ? l.style + ";" : "") + s[a];
            else if (!l[a] && a != "contenteditable" && a != "nodeName")
              l[a] = String(s[a]);
        }
      }), !l.translate)
        l.translate = "no";
      return [_r.node(0, o.state.doc.content.size, l)];
    }
    function Tc(o) {
      if (o.markCursor) {
        var l = document.createElement("img");
        l.className = "ProseMirror-separator", l.setAttribute("mark-placeholder", "true"), l.setAttribute("alt", ""), o.cursorWrapper = {
          dom: l,
          deco: _r.widget(o.state.selection.from, l, {
            raw: !0,
            marks: o.markCursor
          })
        };
      } else
        o.cursorWrapper = null;
    }
    function Dc(o) {
      return !o.someProp("editable", function(l) {
        return l(o.state) === !1;
      });
    }
    function ip(o, l) {
      var s = Math.min(o.$anchor.sharedDepth(o.head), l.$anchor.sharedDepth(l.head));
      return o.$anchor.start(s) != l.$anchor.start(s);
    }
    function _c(o) {
      var l = Object.create(null);
      function s(a) {
        for (var c in a)
          if (!Object.prototype.hasOwnProperty.call(l, c))
            l[c] = a[c];
      }
      return o.someProp("nodeViews", s), o.someProp("markViews", s), l;
    }
    function ap(o, l) {
      var s = 0, a = 0;
      for (var c in o) {
        if (o[c] != l[c])
          return !0;
        s++;
      }
      for (var m in l)
        a++;
      return s != a;
    }
    function Rc(o) {
      if (o.spec.state || o.spec.filterTransaction || o.spec.appendTransaction)
        throw RangeError("Plugins passed directly to the view must not have a state component");
    }
    t.Decoration = _r, t.DecorationSet = zn, t.EditorView = Ac, t.__endComposition = sp, t.__parseFromClipboard = op;
  };
  Sn["rope-sequence"] = function(e, t, n) {
    var r = 200, i = function() {};
    i.prototype.append = function(p) {
      if (!p.length)
        return this;
      return p = i.from(p), !this.length && p || p.length < r && this.leafAppend(p) || this.length < r && p.leafPrepend(this) || this.appendInner(p);
    }, i.prototype.prepend = function(p) {
      if (!p.length)
        return this;
      return i.from(p).append(this);
    }, i.prototype.appendInner = function(p) {
      return new h(this, p);
    }, i.prototype.slice = function(p, v) {
      if (p === void 0)
        p = 0;
      if (v === void 0)
        v = this.length;
      if (p >= v)
        return i.empty;
      return this.sliceInner(Math.max(0, p), Math.min(this.length, v));
    }, i.prototype.get = function(p) {
      if (p < 0 || p >= this.length)
        return;
      return this.getInner(p);
    }, i.prototype.forEach = function(p, v, y) {
      if (v === void 0)
        v = 0;
      if (y === void 0)
        y = this.length;
      if (v <= y)
        this.forEachInner(p, v, y, 0);
      else
        this.forEachInvertedInner(p, v, y, 0);
    }, i.prototype.map = function(p, v, y) {
      if (v === void 0)
        v = 0;
      if (y === void 0)
        y = this.length;
      var C = [];
      return this.forEach(function(R, L) {
        return C.push(p(R, L));
      }, v, y), C;
    }, i.from = function(p) {
      if (p instanceof i)
        return p;
      return p && p.length ? new f(p) : i.empty;
    };
    var f = /* @__PURE__ */ function(d) {
      function p(y) {
        d.call(this), this.values = y;
      }
      if (d)
        p.__proto__ = d;
      p.prototype = Object.create(d && d.prototype), p.prototype.constructor = p;
      var v = { length: { configurable: !0 }, depth: { configurable: !0 } };
      return p.prototype.flatten = function() {
        return this.values;
      }, p.prototype.sliceInner = function(C, R) {
        if (C == 0 && R == this.length)
          return this;
        return new p(this.values.slice(C, R));
      }, p.prototype.getInner = function(C) {
        return this.values[C];
      }, p.prototype.forEachInner = function(C, R, L, B) {
        for (var Y = R;Y < L; Y++)
          if (C(this.values[Y], B + Y) === !1)
            return !1;
      }, p.prototype.forEachInvertedInner = function(C, R, L, B) {
        for (var Y = R - 1;Y >= L; Y--)
          if (C(this.values[Y], B + Y) === !1)
            return !1;
      }, p.prototype.leafAppend = function(C) {
        if (this.length + C.length <= r)
          return new p(this.values.concat(C.flatten()));
      }, p.prototype.leafPrepend = function(C) {
        if (this.length + C.length <= r)
          return new p(C.flatten().concat(this.values));
      }, v.length.get = function() {
        return this.values.length;
      }, v.depth.get = function() {
        return 0;
      }, Object.defineProperties(p.prototype, v), p;
    }(i);
    i.empty = new f([]);
    var h = /* @__PURE__ */ function(d) {
      function p(v, y) {
        d.call(this), this.left = v, this.right = y, this.length = v.length + y.length, this.depth = Math.max(v.depth, y.depth) + 1;
      }
      if (d)
        p.__proto__ = d;
      return p.prototype = Object.create(d && d.prototype), p.prototype.constructor = p, p.prototype.flatten = function() {
        return this.left.flatten().concat(this.right.flatten());
      }, p.prototype.getInner = function(y) {
        return y < this.left.length ? this.left.get(y) : this.right.get(y - this.left.length);
      }, p.prototype.forEachInner = function(y, C, R, L) {
        var B = this.left.length;
        if (C < B && this.left.forEachInner(y, C, Math.min(R, B), L) === !1)
          return !1;
        if (R > B && this.right.forEachInner(y, Math.max(C - B, 0), Math.min(this.length, R) - B, L + B) === !1)
          return !1;
      }, p.prototype.forEachInvertedInner = function(y, C, R, L) {
        var B = this.left.length;
        if (C > B && this.right.forEachInvertedInner(y, C - B, Math.max(R, B) - B, L + B) === !1)
          return !1;
        if (R < B && this.left.forEachInvertedInner(y, Math.min(C, B), R, L) === !1)
          return !1;
      }, p.prototype.sliceInner = function(y, C) {
        if (y == 0 && C == this.length)
          return this;
        var R = this.left.length;
        if (C <= R)
          return this.left.slice(y, C);
        if (y >= R)
          return this.right.slice(y - R, C - R);
        return this.left.slice(y, R).append(this.right.slice(0, C - R));
      }, p.prototype.leafAppend = function(y) {
        var C = this.right.leafAppend(y);
        if (C)
          return new p(this.left, C);
      }, p.prototype.leafPrepend = function(y) {
        var C = this.left.leafPrepend(y);
        if (C)
          return new p(C, this.right);
      }, p.prototype.appendInner = function(y) {
        if (this.left.depth >= Math.max(this.right.depth, y.depth) + 1)
          return new p(this.left, new p(this.right, y));
        return new p(this, y);
      }, p;
    }(i);
    e.exports = i;
  };
  Sn["prosemirror-history"] = function(e, t, n) {
    function r(G) {
      return r = typeof Symbol == "function" && typeof Symbol.iterator == "symbol" ? function(Se) {
        return typeof Se;
      } : function(Se) {
        return Se && typeof Symbol == "function" && Se.constructor === Symbol && Se !== Symbol.prototype ? "symbol" : typeof Se;
      }, r(G);
    }
    function i(G, Se) {
      if (!(G instanceof Se))
        throw TypeError("Cannot call a class as a function");
    }
    function f(G, Se) {
      for (var Me = 0;Me < Se.length; Me++) {
        var Re = Se[Me];
        if (Re.enumerable = Re.enumerable || !1, Re.configurable = !0, "value" in Re)
          Re.writable = !0;
        Object.defineProperty(G, d(Re.key), Re);
      }
    }
    function h(G, Se, Me) {
      if (Se)
        f(G.prototype, Se);
      if (Me)
        f(G, Me);
      return Object.defineProperty(G, "prototype", { writable: !1 }), G;
    }
    function d(G) {
      var Se = p(G, "string");
      return r(Se) === "symbol" ? Se : String(Se);
    }
    function p(G, Se) {
      if (r(G) !== "object" || G === null)
        return G;
      var Me = G[Symbol.toPrimitive];
      if (Me !== void 0) {
        var Re = Me.call(G, Se || "default");
        if (r(Re) !== "object")
          return Re;
        throw TypeError("@@toPrimitive must return a primitive value.");
      }
      return (Se === "string" ? String : Number)(G);
    }
    var v = n("rope-sequence"), y = n("prosemirror-transform"), C = n("prosemirror-state"), R = 500, L = function() {
      function G(Se, Me) {
        i(this, G), this.items = Se, this.eventCount = Me;
      }
      return h(G, [{
        key: "popEvent",
        value: function(Me, Re) {
          var He = this;
          if (this.eventCount == 0)
            return null;
          var Ke = this.items.length;
          for (;; Ke--) {
            var ot = this.items.get(Ke - 1);
            if (ot.selection) {
              --Ke;
              break;
            }
          }
          var ye, Fe;
          if (Re)
            ye = this.remapping(Ke, this.items.length), Fe = ye.maps.length;
          var ge = Me.tr, X, re, se = [], ne = [];
          return this.items.forEach(function(Z, j) {
            if (!Z.step) {
              if (!ye)
                ye = He.remapping(Ke, j + 1), Fe = ye.maps.length;
              Fe--, ne.push(Z);
              return;
            }
            if (ye) {
              ne.push(new Y(Z.map));
              var oe = Z.step.map(ye.slice(Fe)), Pe;
              if (oe && ge.maybeStep(oe).doc)
                Pe = ge.mapping.maps[ge.mapping.maps.length - 1], se.push(new Y(Pe, void 0, void 0, se.length + ne.length));
              if (Fe--, Pe)
                ye.appendMap(Pe, Fe);
            } else
              ge.maybeStep(Z.step);
            if (Z.selection)
              return X = ye ? Z.selection.map(ye.slice(Fe)) : Z.selection, re = new G(He.items.slice(0, Ke).append(ne.reverse().concat(se)), He.eventCount - 1), !1;
          }, this.items.length, 0), {
            remaining: re,
            transform: ge,
            selection: X
          };
        }
      }, {
        key: "addTransform",
        value: function(Me, Re, He, Ke) {
          var ot = [], ye = this.eventCount, Fe = this.items, ge = !Ke && Fe.length ? Fe.get(Fe.length - 1) : null;
          for (var X = 0;X < Me.steps.length; X++) {
            var re = Me.steps[X].invert(Me.docs[X]), se = new Y(Me.mapping.maps[X], re, Re), ne = void 0;
            if (ne = ge && ge.merge(se))
              if (se = ne, X)
                ot.pop();
              else
                Fe = Fe.slice(0, Fe.length - 1);
            if (ot.push(se), Re)
              ye++, Re = void 0;
            if (!Ke)
              ge = se;
          }
          var Z = ye - He.depth;
          if (Z > V)
            Fe = B(Fe, Z), ye -= Z;
          return new G(Fe.append(ot), ye);
        }
      }, {
        key: "remapping",
        value: function(Me, Re) {
          var He = new y.Mapping;
          return this.items.forEach(function(Ke, ot) {
            var ye = Ke.mirrorOffset != null && ot - Ke.mirrorOffset >= Me ? He.maps.length - Ke.mirrorOffset : void 0;
            He.appendMap(Ke.map, ye);
          }, Me, Re), He;
        }
      }, {
        key: "addMaps",
        value: function(Me) {
          if (this.eventCount == 0)
            return this;
          return new G(this.items.append(Me.map(function(Re) {
            return new Y(Re);
          })), this.eventCount);
        }
      }, {
        key: "rebased",
        value: function(Me, Re) {
          if (!this.eventCount)
            return this;
          Re = Math.min(this.items.length, Re);
          var He = [], Ke = this.items.length - Re, ot = Me.mapping, ye = Me.steps.length, Fe = this.eventCount;
          this.items.forEach(function(Z) {
            if (Z.selection)
              Fe--;
          }, Ke);
          var ge = Re;
          this.items.forEach(function(Z) {
            var j = ot.getMirror(--ge);
            if (j == null)
              return;
            ye = Math.min(ye, j);
            var oe = ot.maps[j];
            if (Z.step) {
              var Pe = Me.steps[j].invert(Me.docs[j]), Le = Z.selection && Z.selection.map(ot.slice(ge + 1, j));
              if (Le)
                Fe++;
              He.push(new Y(oe, Pe, Le));
            } else
              He.push(new Y(oe));
          }, Ke);
          var X = [];
          for (var re = Re;re < ye; re++)
            X.push(new Y(ot.maps[re]));
          var se = this.items.slice(0, Ke).append(X).append(He), ne = new G(se, Fe);
          if (ne.emptyItemCount() > R)
            ne = ne.compress(this.items.length - He.length);
          return ne;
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
          var Me = arguments.length > 0 && arguments[0] !== void 0 ? arguments[0] : this.items.length, Re = this.remapping(0, Me), He = Re.maps.length, Ke = [], ot = 0;
          return this.items.forEach(function(ye, Fe) {
            if (Fe >= Me) {
              if (Ke.push(ye), ye.selection)
                ot++;
            } else if (ye.step) {
              var ge = ye.step.map(Re.slice(He)), X = ge && ge.getMap();
              if (He--, X)
                Re.appendMap(X, He);
              if (ge) {
                var re = ye.selection && ye.selection.map(Re.slice(He));
                if (re)
                  ot++;
                var se = new Y(X.invert(), ge, re), ne, Z = Ke.length - 1;
                if (ne = Ke.length && Ke[Z].merge(se))
                  Ke[Z] = ne;
                else
                  Ke.push(se);
              }
            } else if (ye.map)
              He--;
          }, this.items.length, 0), new G(v.from(Ke.reverse()), ot);
        }
      }]), G;
    }();
    L.empty = new L(v.empty, 0);
    function B(G, Se) {
      var Me;
      return G.forEach(function(Re, He) {
        if (Re.selection && Se-- == 0)
          return Me = He, !1;
      }), G.slice(Me);
    }
    var Y = function() {
      function G(Se, Me, Re, He) {
        i(this, G), this.map = Se, this.step = Me, this.selection = Re, this.mirrorOffset = He;
      }
      return h(G, [{
        key: "merge",
        value: function(Me) {
          if (this.step && Me.step && !Me.selection) {
            var Re = Me.step.merge(this.step);
            if (Re)
              return new G(Re.getMap().invert(), Re, this.selection);
          }
        }
      }]), G;
    }(), ue = h(function G(Se, Me, Re, He, Ke) {
      i(this, G), this.done = Se, this.undone = Me, this.prevRanges = Re, this.prevTime = He, this.prevComposition = Ke;
    }), V = 20;
    function q(G, Se, Me, Re) {
      var He = Me.getMeta(Ve), Ke;
      if (He)
        return He.historyState;
      if (Me.getMeta(Oe))
        G = new ue(G.done, G.undone, null, 0, -1);
      var ot = Me.getMeta("appendedTransaction");
      if (Me.steps.length == 0)
        return G;
      else if (ot && ot.getMeta(Ve))
        if (ot.getMeta(Ve).redo)
          return new ue(G.done.addTransform(Me, void 0, Re, $e(Se)), G.undone, Q(Me.mapping.maps), G.prevTime, G.prevComposition);
        else
          return new ue(G.done, G.undone.addTransform(Me, void 0, Re, $e(Se)), null, G.prevTime, G.prevComposition);
      else if (Me.getMeta("addToHistory") !== !1 && !(ot && ot.getMeta("addToHistory") === !1)) {
        var ye = Me.getMeta("composition"), Fe = G.prevTime == 0 || !ot && G.prevComposition != ye && (G.prevTime < (Me.time || 0) - Re.newGroupDelay || !F(Me, G.prevRanges)), ge = ot ? ce(G.prevRanges, Me.mapping) : Q(Me.mapping.maps);
        return new ue(G.done.addTransform(Me, Fe ? Se.selection.getBookmark() : void 0, Re, $e(Se)), L.empty, ge, Me.time, ye == null ? G.prevComposition : ye);
      } else if (Ke = Me.getMeta("rebased"))
        return new ue(G.done.rebased(Me, Ke), G.undone.rebased(Me, Ke), ce(G.prevRanges, Me.mapping), G.prevTime, G.prevComposition);
      else
        return new ue(G.done.addMaps(Me.mapping.maps), G.undone.addMaps(Me.mapping.maps), ce(G.prevRanges, Me.mapping), G.prevTime, G.prevComposition);
    }
    function F(G, Se) {
      if (!Se)
        return !1;
      if (!G.docChanged)
        return !0;
      var Me = !1;
      return G.mapping.maps[0].forEach(function(Re, He) {
        for (var Ke = 0;Ke < Se.length; Ke += 2)
          if (Re <= Se[Ke + 1] && He >= Se[Ke])
            Me = !0;
      }), Me;
    }
    function Q(G) {
      var Se = [];
      for (var Me = G.length - 1;Me >= 0 && Se.length == 0; Me--)
        G[Me].forEach(function(Re, He, Ke, ot) {
          return Se.push(Ke, ot);
        });
      return Se;
    }
    function ce(G, Se) {
      if (!G)
        return null;
      var Me = [];
      for (var Re = 0;Re < G.length; Re += 2) {
        var He = Se.map(G[Re], 1), Ke = Se.map(G[Re + 1], -1);
        if (He <= Ke)
          Me.push(He, Ke);
      }
      return Me;
    }
    function pe(G, Se, Me) {
      var Re = $e(Se), He = Ve.get(Se).spec.config, Ke = (Me ? G.undone : G.done).popEvent(Se, Re);
      if (!Ke)
        return null;
      var ot = Ke.selection.resolve(Ke.transform.doc), ye = (Me ? G.done : G.undone).addTransform(Ke.transform, Se.selection.getBookmark(), He, Re), Fe = new ue(Me ? ye : Ke.remaining, Me ? Ke.remaining : ye, null, 0, -1);
      return Ke.transform.setSelection(ot).setMeta(Ve, {
        redo: Me,
        historyState: Fe
      });
    }
    var Ne = !1, et = null;
    function $e(G) {
      var Se = G.plugins;
      if (et != Se) {
        Ne = !1, et = Se;
        for (var Me = 0;Me < Se.length; Me++)
          if (Se[Me].spec.historyPreserveItems) {
            Ne = !0;
            break;
          }
      }
      return Ne;
    }
    function ze(G) {
      return G.setMeta(Oe, !0);
    }
    var Ve = new C.PluginKey("history"), Oe = new C.PluginKey("closeHistory");
    function K() {
      var G = arguments.length > 0 && arguments[0] !== void 0 ? arguments[0] : {};
      return G = {
        depth: G.depth || 100,
        newGroupDelay: G.newGroupDelay || 500
      }, new C.Plugin({
        key: Ve,
        state: {
          init: function() {
            return new ue(L.empty, L.empty, null, 0, -1);
          },
          apply: function(Me, Re, He) {
            return q(Re, He, Me, G);
          }
        },
        config: G,
        props: {
          handleDOMEvents: {
            beforeinput: function(Me, Re) {
              var He = Re.inputType, Ke = He == "historyUndo" ? de : He == "historyRedo" ? me : null;
              if (!Ke || !Me.editable)
                return !1;
              return Re.preventDefault(), Ke(Me.state, Me.dispatch);
            }
          }
        }
      });
    }
    function ke(G, Se) {
      return function(Me, Re) {
        var He = Ve.getState(Me);
        if (!He || (G ? He.undone : He.done).eventCount == 0)
          return !1;
        if (Re) {
          var Ke = pe(He, Me, G);
          if (Ke)
            Re(Se ? Ke.scrollIntoView() : Ke);
        }
        return !0;
      };
    }
    var de = ke(!1, !0), me = ke(!0, !0), be = ke(!1, !1), Be = ke(!0, !1);
    function Ce(G) {
      var Se = Ve.getState(G);
      return Se ? Se.done.eventCount : 0;
    }
    function rt(G) {
      var Se = Ve.getState(G);
      return Se ? Se.undone.eventCount : 0;
    }
    function Ue(G) {
      return G.getMeta(Ve) != null;
    }
    t.closeHistory = ze, t.history = K, t.isHistoryTransaction = Ue, t.redo = me, t.redoDepth = rt, t.redoNoScroll = Be, t.undo = de, t.undoDepth = Ce, t.undoNoScroll = be;
  };
  Sn["w3c-keyname"] = function(e, t, n) {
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
    }, i = {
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
    }, f = typeof navigator < "u" && /Mac/.test(navigator.platform), h = typeof navigator < "u" && /MSIE \d|Trident\/(?:[7-9]|\d{2,})\..*rv:(\d+)/.exec(navigator.userAgent);
    for (var d = 0;d < 10; d++)
      r[48 + d] = r[96 + d] = String(d);
    for (var d = 1;d <= 24; d++)
      r[d + 111] = "F" + d;
    for (var d = 65;d <= 90; d++)
      r[d] = String.fromCharCode(d + 32), i[d] = String.fromCharCode(d);
    for (var p in r)
      if (!i.hasOwnProperty(p))
        i[p] = r[p];
    function v(y) {
      var C = f && y.metaKey && y.shiftKey && !y.ctrlKey && !y.altKey || h && y.shiftKey && y.key && y.key.length == 1 || y.key == "Unidentified", R = !C && y.key || (y.shiftKey ? i : r)[y.keyCode] || y.key || "Unidentified";
      if (R == "Esc")
        R = "Escape";
      if (R == "Del")
        R = "Delete";
      if (R == "Left")
        R = "ArrowLeft";
      if (R == "Up")
        R = "ArrowUp";
      if (R == "Right")
        R = "ArrowRight";
      if (R == "Down")
        R = "ArrowDown";
      return R;
    }
    t.base = r, t.keyName = v, t.shift = i;
  };
  Sn["prosemirror-keymap"] = function(e, t, n) {
    var r = n("w3c-keyname"), i = n("prosemirror-state"), f = typeof navigator < "u" && /Mac|iP(hone|[oa]d)/.test(navigator.platform), h = typeof navigator < "u" && /Win/.test(navigator.platform);
    function d(R) {
      var L = R.split(/-(?!$)/), B = L[L.length - 1];
      if (B == "Space")
        B = " ";
      var Y, ue, V, q;
      for (var F = 0;F < L.length - 1; F++) {
        var Q = L[F];
        if (/^(cmd|meta|m)$/i.test(Q))
          q = !0;
        else if (/^a(lt)?$/i.test(Q))
          Y = !0;
        else if (/^(c|ctrl|control)$/i.test(Q))
          ue = !0;
        else if (/^s(hift)?$/i.test(Q))
          V = !0;
        else if (/^mod$/i.test(Q))
          if (f)
            q = !0;
          else
            ue = !0;
        else
          throw Error("Unrecognized modifier name: " + Q);
      }
      if (Y)
        B = "Alt-" + B;
      if (ue)
        B = "Ctrl-" + B;
      if (q)
        B = "Meta-" + B;
      if (V)
        B = "Shift-" + B;
      return B;
    }
    function p(R) {
      var L = Object.create(null);
      for (var B in R)
        L[d(B)] = R[B];
      return L;
    }
    function v(R, L) {
      var B = arguments.length > 2 && arguments[2] !== void 0 ? arguments[2] : !0;
      if (L.altKey)
        R = "Alt-" + R;
      if (L.ctrlKey)
        R = "Ctrl-" + R;
      if (L.metaKey)
        R = "Meta-" + R;
      if (B && L.shiftKey)
        R = "Shift-" + R;
      return R;
    }
    function y(R) {
      return new i.Plugin({
        props: {
          handleKeyDown: C(R)
        }
      });
    }
    function C(R) {
      var L = p(R);
      return function(B, Y) {
        var ue = r.keyName(Y), V, q = L[v(ue, Y)];
        if (q && q(B.state, B.dispatch, B))
          return !0;
        if (ue.length == 1 && ue != " ") {
          if (Y.shiftKey) {
            var F = L[v(ue, Y, !1)];
            if (F && F(B.state, B.dispatch, B))
              return !0;
          }
          if ((Y.altKey || Y.metaKey || Y.ctrlKey) && !(h && Y.ctrlKey && Y.altKey) && (V = r.base[Y.keyCode]) && V != ue) {
            var Q = L[v(V, Y)];
            if (Q && Q(B.state, B.dispatch, B))
              return !0;
          }
        }
        return !1;
      };
    }
    t.keydownHandler = C, t.keymap = y;
  };
  Sn["prosemirror-commands"] = function(e, t, n) {
    var r = n("prosemirror-transform"), i = n("prosemirror-model"), f = n("prosemirror-state"), h = function(j, oe) {
      if (j.selection.empty)
        return !1;
      if (oe)
        oe(j.tr.deleteSelection().scrollIntoView());
      return !0;
    };
    function d(Z, j) {
      var oe = Z.selection.$cursor;
      if (!oe || (j ? !j.endOfTextblock("backward", Z) : oe.parentOffset > 0))
        return null;
      return oe;
    }
    var p = function(j, oe, Pe) {
      var Le = d(j, Pe);
      if (!Le)
        return !1;
      var Te = B(Le);
      if (!Te) {
        var Ge = Le.blockRange(), st = Ge && r.liftTarget(Ge);
        if (st == null)
          return !1;
        if (oe)
          oe(j.tr.lift(Ge, st).scrollIntoView());
        return !0;
      }
      var it = Te.nodeBefore;
      if (be(j, Te, oe, -1))
        return !0;
      if (Le.parent.content.size == 0 && (R(it, "end") || f.NodeSelection.isSelectable(it)))
        for (var Mt = Le.depth;; Mt--) {
          var gt = r.replaceStep(j.doc, Le.before(Mt), Le.after(Mt), i.Slice.empty);
          if (gt && gt.slice.size < gt.to - gt.from) {
            if (oe) {
              var Et = j.tr.step(gt);
              Et.setSelection(R(it, "end") ? f.Selection.findFrom(Et.doc.resolve(Et.mapping.map(Te.pos, -1)), -1) : f.NodeSelection.create(Et.doc, Te.pos - it.nodeSize)), oe(Et.scrollIntoView());
            }
            return !0;
          }
          if (Mt == 1 || Le.node(Mt - 1).childCount > 1)
            break;
        }
      if (it.isAtom && Te.depth == Le.depth - 1) {
        if (oe)
          oe(j.tr.delete(Te.pos - it.nodeSize, Te.pos).scrollIntoView());
        return !0;
      }
      return !1;
    }, v = function(j, oe, Pe) {
      var Le = d(j, Pe);
      if (!Le)
        return !1;
      var Te = B(Le);
      return Te ? C(j, Te, oe) : !1;
    }, y = function(j, oe, Pe) {
      var Le = Y(j, Pe);
      if (!Le)
        return !1;
      var Te = q(Le);
      return Te ? C(j, Te, oe) : !1;
    };
    function C(Z, j, oe) {
      var Pe = j.nodeBefore, Le = Pe, Te = j.pos - 1;
      for (;!Le.isTextblock; Te--) {
        if (Le.type.spec.isolating)
          return !1;
        var Ge = Le.lastChild;
        if (!Ge)
          return !1;
        Le = Ge;
      }
      var st = j.nodeAfter, it = st, Mt = j.pos + 1;
      for (;!it.isTextblock; Mt++) {
        if (it.type.spec.isolating)
          return !1;
        var gt = it.firstChild;
        if (!gt)
          return !1;
        it = gt;
      }
      var Et = r.replaceStep(Z.doc, Te, Mt, i.Slice.empty);
      if (!Et || Et.from != Te || Et instanceof r.ReplaceStep && Et.slice.size >= Mt - Te)
        return !1;
      if (oe) {
        var De = Z.tr.step(Et);
        De.setSelection(f.TextSelection.create(De.doc, Te)), oe(De.scrollIntoView());
      }
      return !0;
    }
    function R(Z, j) {
      var oe = arguments.length > 2 && arguments[2] !== void 0 ? arguments[2] : !1;
      for (var Pe = Z;Pe; Pe = j == "start" ? Pe.firstChild : Pe.lastChild) {
        if (Pe.isTextblock)
          return !0;
        if (oe && Pe.childCount != 1)
          return !1;
      }
      return !1;
    }
    var L = function(j, oe, Pe) {
      var Le = j.selection, { $head: Te, empty: Ge } = Le, st = Te;
      if (!Ge)
        return !1;
      if (Te.parent.isTextblock) {
        if (Pe ? !Pe.endOfTextblock("backward", j) : Te.parentOffset > 0)
          return !1;
        st = B(Te);
      }
      var it = st && st.nodeBefore;
      if (!it || !f.NodeSelection.isSelectable(it))
        return !1;
      if (oe)
        oe(j.tr.setSelection(f.NodeSelection.create(j.doc, st.pos - it.nodeSize)).scrollIntoView());
      return !0;
    };
    function B(Z) {
      if (!Z.parent.type.spec.isolating)
        for (var j = Z.depth - 1;j >= 0; j--) {
          if (Z.index(j) > 0)
            return Z.doc.resolve(Z.before(j + 1));
          if (Z.node(j).type.spec.isolating)
            break;
        }
      return null;
    }
    function Y(Z, j) {
      var oe = Z.selection.$cursor;
      if (!oe || (j ? !j.endOfTextblock("forward", Z) : oe.parentOffset < oe.parent.content.size))
        return null;
      return oe;
    }
    var ue = function(j, oe, Pe) {
      var Le = Y(j, Pe);
      if (!Le)
        return !1;
      var Te = q(Le);
      if (!Te)
        return !1;
      var Ge = Te.nodeAfter;
      if (be(j, Te, oe, 1))
        return !0;
      if (Le.parent.content.size == 0 && (R(Ge, "start") || f.NodeSelection.isSelectable(Ge))) {
        var st = r.replaceStep(j.doc, Le.before(), Le.after(), i.Slice.empty);
        if (st && st.slice.size < st.to - st.from) {
          if (oe) {
            var it = j.tr.step(st);
            it.setSelection(R(Ge, "start") ? f.Selection.findFrom(it.doc.resolve(it.mapping.map(Te.pos)), 1) : f.NodeSelection.create(it.doc, it.mapping.map(Te.pos))), oe(it.scrollIntoView());
          }
          return !0;
        }
      }
      if (Ge.isAtom && Te.depth == Le.depth - 1) {
        if (oe)
          oe(j.tr.delete(Te.pos, Te.pos + Ge.nodeSize).scrollIntoView());
        return !0;
      }
      return !1;
    }, V = function(j, oe, Pe) {
      var Le = j.selection, { $head: Te, empty: Ge } = Le, st = Te;
      if (!Ge)
        return !1;
      if (Te.parent.isTextblock) {
        if (Pe ? !Pe.endOfTextblock("forward", j) : Te.parentOffset < Te.parent.content.size)
          return !1;
        st = q(Te);
      }
      var it = st && st.nodeAfter;
      if (!it || !f.NodeSelection.isSelectable(it))
        return !1;
      if (oe)
        oe(j.tr.setSelection(f.NodeSelection.create(j.doc, st.pos)).scrollIntoView());
      return !0;
    };
    function q(Z) {
      if (!Z.parent.type.spec.isolating)
        for (var j = Z.depth - 1;j >= 0; j--) {
          var oe = Z.node(j);
          if (Z.index(j) + 1 < oe.childCount)
            return Z.doc.resolve(Z.after(j + 1));
          if (oe.type.spec.isolating)
            break;
        }
      return null;
    }
    var F = function(j, oe) {
      var Pe = j.selection, Le = Pe instanceof f.NodeSelection, Te;
      if (Le) {
        if (Pe.node.isTextblock || !r.canJoin(j.doc, Pe.from))
          return !1;
        Te = Pe.from;
      } else if (Te = r.joinPoint(j.doc, Pe.from, -1), Te == null)
        return !1;
      if (oe) {
        var Ge = j.tr.join(Te);
        if (Le)
          Ge.setSelection(f.NodeSelection.create(Ge.doc, Te - j.doc.resolve(Te).nodeBefore.nodeSize));
        oe(Ge.scrollIntoView());
      }
      return !0;
    }, Q = function(j, oe) {
      var Pe = j.selection, Le;
      if (Pe instanceof f.NodeSelection) {
        if (Pe.node.isTextblock || !r.canJoin(j.doc, Pe.to))
          return !1;
        Le = Pe.to;
      } else if (Le = r.joinPoint(j.doc, Pe.to, 1), Le == null)
        return !1;
      if (oe)
        oe(j.tr.join(Le).scrollIntoView());
      return !0;
    }, ce = function(j, oe) {
      var Pe = j.selection, { $from: Le, $to: Te } = Pe, Ge = Le.blockRange(Te), st = Ge && r.liftTarget(Ge);
      if (st == null)
        return !1;
      if (oe)
        oe(j.tr.lift(Ge, st).scrollIntoView());
      return !0;
    }, pe = function(j, oe) {
      var Pe = j.selection, { $head: Le, $anchor: Te } = Pe;
      if (!Le.parent.type.spec.code || !Le.sameParent(Te))
        return !1;
      if (oe)
        oe(j.tr.insertText(`
`).scrollIntoView());
      return !0;
    };
    function Ne(Z) {
      for (var j = 0;j < Z.edgeCount; j++) {
        var oe = Z.edge(j), Pe = oe.type;
        if (Pe.isTextblock && !Pe.hasRequiredAttrs())
          return Pe;
      }
      return null;
    }
    var et = function(j, oe) {
      var Pe = j.selection, { $head: Le, $anchor: Te } = Pe;
      if (!Le.parent.type.spec.code || !Le.sameParent(Te))
        return !1;
      var Ge = Le.node(-1), st = Le.indexAfter(-1), it = Ne(Ge.contentMatchAt(st));
      if (!it || !Ge.canReplaceWith(st, st, it))
        return !1;
      if (oe) {
        var Mt = Le.after(), gt = j.tr.replaceWith(Mt, Mt, it.createAndFill());
        gt.setSelection(f.Selection.near(gt.doc.resolve(Mt), 1)), oe(gt.scrollIntoView());
      }
      return !0;
    }, $e = function(j, oe) {
      var Pe = j.selection, { $from: Le, $to: Te } = Pe;
      if (Pe instanceof f.AllSelection || Le.parent.inlineContent || Te.parent.inlineContent)
        return !1;
      var Ge = Ne(Te.parent.contentMatchAt(Te.indexAfter()));
      if (!Ge || !Ge.isTextblock)
        return !1;
      if (oe) {
        var st = (!Le.parentOffset && Te.index() < Te.parent.childCount ? Le : Te).pos, it = j.tr.insert(st, Ge.createAndFill());
        it.setSelection(f.TextSelection.create(it.doc, st + 1)), oe(it.scrollIntoView());
      }
      return !0;
    }, ze = function(j, oe) {
      var Pe = j.selection.$cursor;
      if (!Pe || Pe.parent.content.size)
        return !1;
      if (Pe.depth > 1 && Pe.after() != Pe.end(-1)) {
        var Le = Pe.before();
        if (r.canSplit(j.doc, Le)) {
          if (oe)
            oe(j.tr.split(Le).scrollIntoView());
          return !0;
        }
      }
      var Te = Pe.blockRange(), Ge = Te && r.liftTarget(Te);
      if (Ge == null)
        return !1;
      if (oe)
        oe(j.tr.lift(Te, Ge).scrollIntoView());
      return !0;
    };
    function Ve(Z) {
      return function(j, oe) {
        if (j.selection instanceof f.NodeSelection && j.selection.node.isBlock) {
          var Pe = j.selection.$from;
          if (!Pe.parentOffset || !r.canSplit(j.doc, Pe.pos))
            return !1;
          if (oe)
            oe(j.tr.split(Pe.pos).scrollIntoView());
          return !0;
        }
        if (!j.selection.$from.depth)
          return !1;
        var Le = j.tr;
        if (!j.selection.empty && (j.selection instanceof f.TextSelection || j.selection instanceof f.AllSelection))
          Le.deleteSelection();
        var Te = Le.selection.$from, Ge = Le.steps.length, st = [], it, Mt, gt = !1, Et = !1;
        for (var De = Te.depth;; De--) {
          var Ee = Te.node(De);
          if (Ee.isBlock) {
            gt = Te.end(De) == Te.pos + (Te.depth - De), Et = Te.start(De) == Te.pos - (Te.depth - De), Mt = Ne(Te.node(De - 1).contentMatchAt(Te.indexAfter(De - 1)));
            var Xe = Z && Z(Te.parent, gt, Te);
            st.unshift(Xe || (gt && Mt ? {
              type: Mt
            } : null)), it = De;
            break;
          } else {
            if (De == 1)
              return !1;
            st.unshift(null);
          }
        }
        var Nt = Te.pos, kt = r.canSplit(Le.doc, Nt, st.length, st);
        if (!kt)
          st[0] = Mt ? {
            type: Mt
          } : null, kt = r.canSplit(Le.doc, Nt, st.length, st);
        if (!kt)
          return !1;
        if (Le.split(Nt, st.length, st), !gt && Et && Te.node(it).type != Mt) {
          var bt = Le.mapping.slice(Ge), Bt = bt.map(Te.before(it)), Ct = Le.doc.resolve(Bt);
          if (Mt && Te.node(it - 1).canReplaceWith(Ct.index(), Ct.index() + 1, Mt))
            Le.setNodeMarkup(bt.map(Te.before(it)), Mt);
        }
        if (oe)
          oe(Le.scrollIntoView());
        return !0;
      };
    }
    var Oe = Ve(), K = function(j, oe) {
      return Oe(j, oe && function(Pe) {
        var Le = j.storedMarks || j.selection.$to.parentOffset && j.selection.$from.marks();
        if (Le)
          Pe.ensureMarks(Le);
        oe(Pe);
      });
    }, ke = function(j, oe) {
      var Pe = j.selection, { $from: Le, to: Te } = Pe, Ge, st = Le.sharedDepth(Te);
      if (st == 0)
        return !1;
      if (Ge = Le.before(st), oe)
        oe(j.tr.setSelection(f.NodeSelection.create(j.doc, Ge)));
      return !0;
    }, de = function(j, oe) {
      if (oe)
        oe(j.tr.setSelection(new f.AllSelection(j.doc)));
      return !0;
    };
    function me(Z, j, oe) {
      var { nodeBefore: Pe, nodeAfter: Le } = j, Te = j.index();
      if (!Pe || !Le || !Pe.type.compatibleContent(Le.type))
        return !1;
      if (!Pe.content.size && j.parent.canReplace(Te - 1, Te)) {
        if (oe)
          oe(Z.tr.delete(j.pos - Pe.nodeSize, j.pos).scrollIntoView());
        return !0;
      }
      if (!j.parent.canReplace(Te, Te + 1) || !(Le.isTextblock || r.canJoin(Z.doc, j.pos)))
        return !1;
      if (oe)
        oe(Z.tr.join(j.pos).scrollIntoView());
      return !0;
    }
    function be(Z, j, oe, Pe) {
      var { nodeBefore: Le, nodeAfter: Te } = j, Ge, st, it = Le.type.spec.isolating || Te.type.spec.isolating;
      if (!it && me(Z, j, oe))
        return !0;
      var Mt = !it && j.parent.canReplace(j.index(), j.index() + 1);
      if (Mt && (Ge = (st = Le.contentMatchAt(Le.childCount)).findWrapping(Te.type)) && st.matchType(Ge[0] || Te.type).validEnd) {
        if (oe) {
          var gt = j.pos + Te.nodeSize, Et = i.Fragment.empty;
          for (var De = Ge.length - 1;De >= 0; De--)
            Et = i.Fragment.from(Ge[De].create(null, Et));
          Et = i.Fragment.from(Le.copy(Et));
          var Ee = Z.tr.step(new r.ReplaceAroundStep(j.pos - 1, gt, j.pos, gt, new i.Slice(Et, 1, 0), Ge.length, !0)), Xe = Ee.doc.resolve(gt + 2 * Ge.length);
          if (Xe.nodeAfter && Xe.nodeAfter.type == Le.type && r.canJoin(Ee.doc, Xe.pos))
            Ee.join(Xe.pos);
          oe(Ee.scrollIntoView());
        }
        return !0;
      }
      var Nt = Te.type.spec.isolating || Pe > 0 && it ? null : f.Selection.findFrom(j, 1), kt = Nt && Nt.$from.blockRange(Nt.$to), bt = kt && r.liftTarget(kt);
      if (bt != null && bt >= j.depth) {
        if (oe)
          oe(Z.tr.lift(kt, bt).scrollIntoView());
        return !0;
      }
      if (Mt && R(Te, "start", !0) && R(Le, "end")) {
        var Bt = Le, Ct = [];
        for (;; ) {
          if (Ct.push(Bt), Bt.isTextblock)
            break;
          Bt = Bt.lastChild;
        }
        var Jt = Te, jt = 1;
        for (;!Jt.isTextblock; Jt = Jt.firstChild)
          jt++;
        if (Bt.canReplace(Bt.childCount, Bt.childCount, Jt.content)) {
          if (oe) {
            var Ht = i.Fragment.empty;
            for (var Qt = Ct.length - 1;Qt >= 0; Qt--)
              Ht = i.Fragment.from(Ct[Qt].copy(Ht));
            var Dt = Z.tr.step(new r.ReplaceAroundStep(j.pos - Ct.length, j.pos + Te.nodeSize, j.pos + jt, j.pos + Te.nodeSize - jt, new i.Slice(Ht, Ct.length, 0), 0, !0));
            oe(Dt.scrollIntoView());
          }
          return !0;
        }
      }
      return !1;
    }
    function Be(Z) {
      return function(j, oe) {
        var Pe = j.selection, Le = Z < 0 ? Pe.$from : Pe.$to, Te = Le.depth;
        while (Le.node(Te).isInline) {
          if (!Te)
            return !1;
          Te--;
        }
        if (!Le.node(Te).isTextblock)
          return !1;
        if (oe)
          oe(j.tr.setSelection(f.TextSelection.create(j.doc, Z < 0 ? Le.start(Te) : Le.end(Te))));
        return !0;
      };
    }
    var Ce = Be(-1), rt = Be(1);
    function Ue(Z) {
      var j = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : null;
      return function(oe, Pe) {
        var Le = oe.selection, { $from: Te, $to: Ge } = Le, st = Te.blockRange(Ge), it = st && r.findWrapping(st, Z, j);
        if (!it)
          return !1;
        if (Pe)
          Pe(oe.tr.wrap(st, it).scrollIntoView());
        return !0;
      };
    }
    function G(Z) {
      var j = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : null;
      return function(oe, Pe) {
        var Le = !1;
        for (var Te = 0;Te < oe.selection.ranges.length && !Le; Te++) {
          var Ge = oe.selection.ranges[Te], st = Ge.$from.pos, it = Ge.$to.pos;
          oe.doc.nodesBetween(st, it, function(Xe, Nt) {
            if (Le)
              return !1;
            if (!Xe.isTextblock || Xe.hasMarkup(Z, j))
              return;
            if (Xe.type == Z)
              Le = !0;
            else {
              var kt = oe.doc.resolve(Nt), bt = kt.index();
              Le = kt.parent.canReplaceWith(bt, bt + 1, Z);
            }
          });
        }
        if (!Le)
          return !1;
        if (Pe) {
          var Mt = oe.tr;
          for (var gt = 0;gt < oe.selection.ranges.length; gt++) {
            var Et = oe.selection.ranges[gt], De = Et.$from.pos, Ee = Et.$to.pos;
            Mt.setBlockType(De, Ee, Z, j);
          }
          Pe(Mt.scrollIntoView());
        }
        return !0;
      };
    }
    function Se(Z, j, oe, Pe) {
      var Le = function() {
        var it = j[Ge], { $from: Mt, $to: gt } = it, Et = Mt.depth == 0 ? Z.inlineContent && Z.type.allowsMarkType(oe) : !1;
        if (Z.nodesBetween(Mt.pos, gt.pos, function(De, Ee) {
          if (Et || !Pe && De.isAtom && De.isInline && Ee >= Mt.pos && Ee + De.nodeSize <= gt.pos)
            return !1;
          Et = De.inlineContent && De.type.allowsMarkType(oe);
        }), Et)
          return {
            v: !0
          };
      }, Te;
      for (var Ge = 0;Ge < j.length; Ge++)
        if (Te = Le(), Te)
          return Te.v;
      return !1;
    }
    function Me(Z) {
      var j = [], oe = function() {
        var Te = Z[Pe], { $from: Ge, $to: st } = Te;
        if (Ge.doc.nodesBetween(Ge.pos, st.pos, function(it, Mt) {
          if (it.isAtom && it.content.size && it.isInline && Mt >= Ge.pos && Mt + it.nodeSize <= st.pos) {
            if (Mt + 1 > Ge.pos)
              j.push(new f.SelectionRange(Ge, Ge.doc.resolve(Mt + 1)));
            return Ge = Ge.doc.resolve(Mt + 1 + it.content.size), !1;
          }
        }), Ge.pos < st.pos)
          j.push(new f.SelectionRange(Ge, st));
      };
      for (var Pe = 0;Pe < Z.length; Pe++)
        oe();
      return j;
    }
    function Re(Z) {
      var j = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : null, oe = arguments.length > 2 ? arguments[2] : void 0, Pe = (oe && oe.removeWhenPresent) !== !1, Le = (oe && oe.enterInlineAtoms) !== !1, Te = !(oe && oe.includeWhitespace);
      return function(Ge, st) {
        var it = Ge.selection, { empty: Mt, $cursor: gt, ranges: Et } = it;
        if (Mt && !gt || !Se(Ge.doc, Et, Z, Le))
          return !1;
        if (st)
          if (gt)
            if (Z.isInSet(Ge.storedMarks || gt.marks()))
              st(Ge.tr.removeStoredMark(Z));
            else
              st(Ge.tr.addStoredMark(Z.create(j)));
          else {
            var De, Ee = Ge.tr;
            if (!Le)
              Et = Me(Et);
            if (Pe)
              De = !Et.some(function(Dt) {
                return Ge.doc.rangeHasMark(Dt.$from.pos, Dt.$to.pos, Z);
              });
            else
              De = !Et.every(function(Dt) {
                var Rt = !1;
                return Ee.doc.nodesBetween(Dt.$from.pos, Dt.$to.pos, function(Ut, pn, Nn) {
                  if (Rt)
                    return !1;
                  Rt = !Z.isInSet(Ut.marks) && !!Nn && Nn.type.allowsMarkType(Z) && !(Ut.isText && /^\s*$/.test(Ut.textBetween(Math.max(0, Dt.$from.pos - pn), Math.min(Ut.nodeSize, Dt.$to.pos - pn))));
                }), !Rt;
              });
            for (var Xe = 0;Xe < Et.length; Xe++) {
              var Nt = Et[Xe], { $from: kt, $to: bt } = Nt;
              if (!De)
                Ee.removeMark(kt.pos, bt.pos, Z);
              else {
                var Bt = kt.pos, Ct = bt.pos, Jt = kt.nodeAfter, jt = bt.nodeBefore, Ht = Te && Jt && Jt.isText ? /^\s*/.exec(Jt.text)[0].length : 0, Qt = Te && jt && jt.isText ? /\s*$/.exec(jt.text)[0].length : 0;
                if (Bt + Ht < Ct)
                  Bt += Ht, Ct -= Qt;
                Ee.addMark(Bt, Ct, Z.create(j));
              }
            }
            st(Ee.scrollIntoView());
          }
        return !0;
      };
    }
    function He(Z, j) {
      return function(oe) {
        if (!oe.isGeneric)
          return Z(oe);
        var Pe = [];
        for (var Le = 0;Le < oe.mapping.maps.length; Le++) {
          var Te = oe.mapping.maps[Le];
          for (var Ge = 0;Ge < Pe.length; Ge++)
            Pe[Ge] = Te.map(Pe[Ge]);
          Te.forEach(function(Ct, Jt, jt, Ht) {
            return Pe.push(jt, Ht);
          });
        }
        var st = [];
        for (var it = 0;it < Pe.length; it += 2) {
          var Mt = Pe[it], gt = Pe[it + 1], Et = oe.doc.resolve(Mt), De = Et.sharedDepth(gt), Ee = Et.node(De);
          for (var Xe = Et.indexAfter(De), Nt = Et.after(De + 1);Nt <= gt; ++Xe) {
            var kt = Ee.maybeChild(Xe);
            if (!kt)
              break;
            if (Xe && st.indexOf(Nt) == -1) {
              var bt = Ee.child(Xe - 1);
              if (bt.type == kt.type && j(bt, kt))
                st.push(Nt);
            }
            Nt += kt.nodeSize;
          }
        }
        st.sort(function(Ct, Jt) {
          return Ct - Jt;
        });
        for (var Bt = st.length - 1;Bt >= 0; Bt--)
          if (r.canJoin(oe.doc, st[Bt]))
            oe.join(st[Bt]);
        Z(oe);
      };
    }
    function Ke(Z, j) {
      var oe = Array.isArray(j) ? function(Pe) {
        return j.indexOf(Pe.type.name) > -1;
      } : j;
      return function(Pe, Le, Te) {
        return Z(Pe, Le && He(Le, oe), Te);
      };
    }
    function ot() {
      for (var Z = arguments.length, j = Array(Z), oe = 0;oe < Z; oe++)
        j[oe] = arguments[oe];
      return function(Pe, Le, Te) {
        for (var Ge = 0;Ge < j.length; Ge++)
          if (j[Ge](Pe, Le, Te))
            return !0;
        return !1;
      };
    }
    var ye = ot(h, p, L), Fe = ot(h, ue, V), ge = {
      Enter: ot(pe, $e, ze, Oe),
      "Mod-Enter": et,
      Backspace: ye,
      "Mod-Backspace": ye,
      "Shift-Backspace": ye,
      Delete: Fe,
      "Mod-Delete": Fe,
      "Mod-a": de
    }, X = {
      "Ctrl-h": ge.Backspace,
      "Alt-Backspace": ge["Mod-Backspace"],
      "Ctrl-d": ge.Delete,
      "Ctrl-Alt-Backspace": ge["Mod-Delete"],
      "Alt-Delete": ge["Mod-Delete"],
      "Alt-d": ge["Mod-Delete"],
      "Ctrl-a": Ce,
      "Ctrl-e": rt
    };
    for (var re in ge)
      X[re] = ge[re];
    var se = typeof navigator < "u" ? /Mac|iP(hone|[oa]d)/.test(navigator.platform) : typeof os < "u" && os.platform ? os.platform() == "darwin" : !1, ne = se ? X : ge;
    t.autoJoin = Ke, t.baseKeymap = ne, t.chainCommands = ot, t.createParagraphNear = $e, t.deleteSelection = h, t.exitCode = et, t.joinBackward = p, t.joinDown = Q, t.joinForward = ue, t.joinTextblockBackward = v, t.joinTextblockForward = y, t.joinUp = F, t.lift = ce, t.liftEmptyBlock = ze, t.macBaseKeymap = X, t.newlineInCode = pe, t.pcBaseKeymap = ge, t.selectAll = de, t.selectNodeBackward = L, t.selectNodeForward = V, t.selectParentNode = ke, t.selectTextblockEnd = rt, t.selectTextblockStart = Ce, t.setBlockType = G, t.splitBlock = Oe, t.splitBlockAs = Ve, t.splitBlockKeepMarks = K, t.toggleMark = Re, t.wrapIn = Ue;
  };
  Sn["prosemirror-inputrules"] = function(e, t, n) {
    function r(ze) {
      return r = typeof Symbol == "function" && typeof Symbol.iterator == "symbol" ? function(Ve) {
        return typeof Ve;
      } : function(Ve) {
        return Ve && typeof Symbol == "function" && Ve.constructor === Symbol && Ve !== Symbol.prototype ? "symbol" : typeof Ve;
      }, r(ze);
    }
    function i(ze, Ve) {
      for (var Oe = 0;Oe < Ve.length; Oe++) {
        var K = Ve[Oe];
        if (K.enumerable = K.enumerable || !1, K.configurable = !0, "value" in K)
          K.writable = !0;
        Object.defineProperty(ze, h(K.key), K);
      }
    }
    function f(ze, Ve, Oe) {
      if (Ve)
        i(ze.prototype, Ve);
      if (Oe)
        i(ze, Oe);
      return Object.defineProperty(ze, "prototype", { writable: !1 }), ze;
    }
    function h(ze) {
      var Ve = d(ze, "string");
      return r(Ve) === "symbol" ? Ve : String(Ve);
    }
    function d(ze, Ve) {
      if (r(ze) !== "object" || ze === null)
        return ze;
      var Oe = ze[Symbol.toPrimitive];
      if (Oe !== void 0) {
        var K = Oe.call(ze, Ve || "default");
        if (r(K) !== "object")
          return K;
        throw TypeError("@@toPrimitive must return a primitive value.");
      }
      return (Ve === "string" ? String : Number)(ze);
    }
    function p(ze, Ve) {
      if (!(ze instanceof Ve))
        throw TypeError("Cannot call a class as a function");
    }
    var v = n("prosemirror-state"), y = n("prosemirror-transform"), C = f(function ze(Ve, Oe) {
      var K = arguments.length > 2 && arguments[2] !== void 0 ? arguments[2] : {};
      p(this, ze), this.match = Ve, this.match = Ve, this.handler = typeof Oe == "string" ? R(Oe) : Oe, this.undoable = K.undoable !== !1, this.inCode = K.inCode || !1, this.inCodeMark = K.inCodeMark !== !1;
    });
    function R(ze) {
      return function(Ve, Oe, K, ke) {
        var de = ze;
        if (Oe[1]) {
          var me = Oe[0].lastIndexOf(Oe[1]);
          de += Oe[0].slice(me + Oe[1].length), K += me;
          var be = K - ke;
          if (be > 0)
            de = Oe[0].slice(me - be, me) + de, K = ke;
        }
        return Ve.tr.insertText(de, K, ke);
      };
    }
    var L = 500;
    function B(ze) {
      var Ve = ze.rules, Oe = new v.Plugin({
        state: {
          init: function() {
            return null;
          },
          apply: function(ke, de) {
            var me = ke.getMeta(this);
            if (me)
              return me;
            return ke.selectionSet || ke.docChanged ? null : de;
          }
        },
        props: {
          handleTextInput: function(ke, de, me, be) {
            return Y(ke, de, me, be, Ve, Oe);
          },
          handleDOMEvents: {
            compositionend: function(ke) {
              setTimeout(function() {
                var de = ke.state.selection.$cursor;
                if (de)
                  Y(ke, de.pos, de.pos, "", Ve, Oe);
              });
            }
          }
        },
        isInputRules: !0
      });
      return Oe;
    }
    function Y(ze, Ve, Oe, K, ke, de) {
      if (ze.composing)
        return !1;
      var me = ze.state, be = me.doc.resolve(Ve), Be = be.parent.textBetween(Math.max(0, be.parentOffset - L), be.parentOffset, null, "￼") + K, Ce = function() {
        var Se = ke[Ue];
        if (!Se.inCodeMark && be.marks().some(function(ot) {
          return ot.type.spec.code;
        }))
          return 0;
        if (be.parent.type.spec.code) {
          if (!Se.inCode)
            return 0;
        } else if (Se.inCode === "only")
          return 0;
        var Me = Se.match.exec(Be);
        if (!Me || Me[0].length < K.length)
          return 0;
        var Re = Ve - (Me[0].length - K.length);
        if (!Se.inCodeMark) {
          var He = !1;
          if (me.doc.nodesBetween(Re, be.pos, function(ot) {
            if (ot.isInline && ot.marks.some(function(ye) {
              return ye.type.spec.code;
            }))
              He = !0;
          }), He)
            return 0;
        }
        var Ke = Se.handler(me, Me, Re, Oe);
        if (!Ke)
          return 0;
        if (Se.undoable)
          Ke.setMeta(de, {
            transform: Ke,
            from: Ve,
            to: Oe,
            text: K
          });
        return ze.dispatch(Ke), {
          v: !0
        };
      }, rt;
      for (var Ue = 0;Ue < ke.length; Ue++) {
        if (rt = Ce(), rt === 0)
          continue;
        if (rt)
          return rt.v;
      }
      return !1;
    }
    var ue = function(Ve, Oe) {
      var K = Ve.plugins;
      for (var ke = 0;ke < K.length; ke++) {
        var de = K[ke], me = void 0;
        if (de.spec.isInputRules && (me = de.getState(Ve))) {
          if (Oe) {
            var be = Ve.tr, Be = me.transform;
            for (var Ce = Be.steps.length - 1;Ce >= 0; Ce--)
              be.step(Be.steps[Ce].invert(Be.docs[Ce]));
            if (me.text) {
              var rt = be.doc.resolve(me.from).marks();
              be.replaceWith(me.from, me.to, Ve.schema.text(me.text, rt));
            } else
              be.delete(me.from, me.to);
            Oe(be);
          }
          return !0;
        }
      }
      return !1;
    }, V = new C(/--$/, "—", {
      inCodeMark: !1
    }), q = new C(/\.\.\.$/, "…", {
      inCodeMark: !1
    }), F = new C(/(?:^|[\s\{\[\(\<'"\u2018\u201C])(")$/, "“", {
      inCodeMark: !1
    }), Q = new C(/"$/, "”", {
      inCodeMark: !1
    }), ce = new C(/(?:^|[\s\{\[\(\<'"\u2018\u201C])(')$/, "‘", {
      inCodeMark: !1
    }), pe = new C(/'$/, "’", {
      inCodeMark: !1
    }), Ne = [F, Q, ce, pe];
    function et(ze, Ve) {
      var Oe = arguments.length > 2 && arguments[2] !== void 0 ? arguments[2] : null, K = arguments.length > 3 ? arguments[3] : void 0;
      return new C(ze, function(ke, de, me, be) {
        var Be = Oe instanceof Function ? Oe(de) : Oe, Ce = ke.tr.delete(me, be), rt = Ce.doc.resolve(me), Ue = rt.blockRange(), G = Ue && y.findWrapping(Ue, Ve, Be);
        if (!G)
          return null;
        Ce.wrap(Ue, G);
        var Se = Ce.doc.resolve(me - 1).nodeBefore;
        if (Se && Se.type == Ve && y.canJoin(Ce.doc, me - 1) && (!K || K(de, Se)))
          Ce.join(me - 1);
        return Ce;
      });
    }
    function $e(ze, Ve) {
      var Oe = arguments.length > 2 && arguments[2] !== void 0 ? arguments[2] : null;
      return new C(ze, function(K, ke, de, me) {
        var be = K.doc.resolve(de), Be = Oe instanceof Function ? Oe(ke) : Oe;
        if (!be.node(-1).canReplaceWith(be.index(-1), be.indexAfter(-1), Ve))
          return null;
        return K.tr.delete(de, me).setBlockType(de, de, Ve, Be);
      });
    }
    t.InputRule = C, t.closeDoubleQuote = Q, t.closeSingleQuote = pe, t.ellipsis = q, t.emDash = V, t.inputRules = B, t.openDoubleQuote = F, t.openSingleQuote = ce, t.smartQuotes = Ne, t.textblockTypeInputRule = $e, t.undoInputRule = ue, t.wrappingInputRule = et;
  };
  Sn["prosemirror-gapcursor"] = function(e, t, n) {
    function r(de) {
      return r = typeof Symbol == "function" && typeof Symbol.iterator == "symbol" ? function(me) {
        return typeof me;
      } : function(me) {
        return me && typeof Symbol == "function" && me.constructor === Symbol && me !== Symbol.prototype ? "symbol" : typeof me;
      }, r(de);
    }
    function i(de, me) {
      if (!(de instanceof me))
        throw TypeError("Cannot call a class as a function");
    }
    function f(de, me) {
      for (var be = 0;be < me.length; be++) {
        var Be = me[be];
        if (Be.enumerable = Be.enumerable || !1, Be.configurable = !0, "value" in Be)
          Be.writable = !0;
        Object.defineProperty(de, d(Be.key), Be);
      }
    }
    function h(de, me, be) {
      if (me)
        f(de.prototype, me);
      if (be)
        f(de, be);
      return Object.defineProperty(de, "prototype", { writable: !1 }), de;
    }
    function d(de) {
      var me = p(de, "string");
      return r(me) === "symbol" ? me : String(me);
    }
    function p(de, me) {
      if (r(de) !== "object" || de === null)
        return de;
      var be = de[Symbol.toPrimitive];
      if (be !== void 0) {
        var Be = be.call(de, me || "default");
        if (r(Be) !== "object")
          return Be;
        throw TypeError("@@toPrimitive must return a primitive value.");
      }
      return (me === "string" ? String : Number)(de);
    }
    function v(de, me) {
      if (typeof me !== "function" && me !== null)
        throw TypeError("Super expression must either be null or a function");
      if (de.prototype = Object.create(me && me.prototype, { constructor: { value: de, writable: !0, configurable: !0 } }), Object.defineProperty(de, "prototype", { writable: !1 }), me)
        y(de, me);
    }
    function y(de, me) {
      return y = Object.setPrototypeOf ? Object.setPrototypeOf.bind() : function(Be, Ce) {
        return Be.__proto__ = Ce, Be;
      }, y(de, me);
    }
    function C(de) {
      var me = B();
      return function() {
        var Be = Y(de), Ce;
        if (me) {
          var rt = Y(this).constructor;
          Ce = Reflect.construct(Be, arguments, rt);
        } else
          Ce = Be.apply(this, arguments);
        return R(this, Ce);
      };
    }
    function R(de, me) {
      if (me && (r(me) === "object" || typeof me === "function"))
        return me;
      else if (me !== void 0)
        throw TypeError("Derived constructors may only return object or undefined");
      return L(de);
    }
    function L(de) {
      if (de === void 0)
        throw ReferenceError("this hasn't been initialised - super() hasn't been called");
      return de;
    }
    function B() {
      if (typeof Reflect > "u" || !Reflect.construct)
        return !1;
      if (Reflect.construct.sham)
        return !1;
      if (typeof Proxy === "function")
        return !0;
      try {
        return Boolean.prototype.valueOf.call(Reflect.construct(Boolean, [], function() {})), !0;
      } catch (de) {
        return !1;
      }
    }
    function Y(de) {
      return Y = Object.setPrototypeOf ? Object.getPrototypeOf.bind() : function(be) {
        return be.__proto__ || Object.getPrototypeOf(be);
      }, Y(de);
    }
    var ue = n("prosemirror-keymap"), V = n("prosemirror-state"), q = n("prosemirror-model"), F = n("prosemirror-view"), Q = function(de) {
      v(be, de);
      var me = C(be);
      function be(Be) {
        return i(this, be), me.call(this, Be, Be);
      }
      return h(be, [{
        key: "map",
        value: function(Ce, rt) {
          var Ue = Ce.resolve(rt.map(this.head));
          return be.valid(Ue) ? new be(Ue) : V.Selection.near(Ue);
        }
      }, {
        key: "content",
        value: function() {
          return q.Slice.empty;
        }
      }, {
        key: "eq",
        value: function(Ce) {
          return Ce instanceof be && Ce.head == this.head;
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
          return new ce(this.anchor);
        }
      }], [{
        key: "fromJSON",
        value: function(Ce, rt) {
          if (typeof rt.pos != "number")
            throw RangeError("Invalid input for GapCursor.fromJSON");
          return new be(Ce.resolve(rt.pos));
        }
      }, {
        key: "valid",
        value: function(Ce) {
          var rt = Ce.parent;
          if (rt.inlineContent || !Ne(Ce) || !et(Ce))
            return !1;
          var Ue = rt.type.spec.allowGapCursor;
          if (Ue != null)
            return Ue;
          var G = rt.contentMatchAt(Ce.index()).defaultType;
          return G && G.isTextblock;
        }
      }, {
        key: "findGapCursorFrom",
        value: function(Ce, rt) {
          var Ue = arguments.length > 2 && arguments[2] !== void 0 ? arguments[2] : !1;
          e:
            for (;; ) {
              if (!Ue && be.valid(Ce))
                return Ce;
              var G = Ce.pos, Se = null;
              for (var Me = Ce.depth;; Me--) {
                var Re = Ce.node(Me);
                if (rt > 0 ? Ce.indexAfter(Me) < Re.childCount : Ce.index(Me) > 0) {
                  Se = Re.child(rt > 0 ? Ce.indexAfter(Me) : Ce.index(Me) - 1);
                  break;
                } else if (Me == 0)
                  return null;
                G += rt;
                var He = Ce.doc.resolve(G);
                if (be.valid(He))
                  return He;
              }
              for (;; ) {
                var Ke = rt > 0 ? Se.firstChild : Se.lastChild;
                if (!Ke) {
                  if (Se.isAtom && !Se.isText && !V.NodeSelection.isSelectable(Se)) {
                    Ce = Ce.doc.resolve(G + Se.nodeSize * rt), Ue = !1;
                    continue e;
                  }
                  break;
                }
                Se = Ke, G += rt;
                var ot = Ce.doc.resolve(G);
                if (be.valid(ot))
                  return ot;
              }
              return null;
            }
        }
      }]), be;
    }(V.Selection);
    Q.prototype.visible = !1, Q.findFrom = Q.findGapCursorFrom, V.Selection.jsonID("gapcursor", Q);
    var ce = function() {
      function de(me) {
        i(this, de), this.pos = me;
      }
      return h(de, [{
        key: "map",
        value: function(be) {
          return new de(be.map(this.pos));
        }
      }, {
        key: "resolve",
        value: function(be) {
          var Be = be.resolve(this.pos);
          return Q.valid(Be) ? new Q(Be) : V.Selection.near(Be);
        }
      }]), de;
    }();
    function pe(de) {
      return de.isAtom || de.spec.isolating || de.spec.createGapCursor;
    }
    function Ne(de) {
      for (var me = de.depth;me >= 0; me--) {
        var be = de.index(me), Be = de.node(me);
        if (be == 0) {
          if (Be.type.spec.isolating)
            return !0;
          continue;
        }
        for (var Ce = Be.child(be - 1);; Ce = Ce.lastChild) {
          if (Ce.childCount == 0 && !Ce.inlineContent || pe(Ce.type))
            return !0;
          if (Ce.inlineContent)
            return !1;
        }
      }
      return !0;
    }
    function et(de) {
      for (var me = de.depth;me >= 0; me--) {
        var be = de.indexAfter(me), Be = de.node(me);
        if (be == Be.childCount) {
          if (Be.type.spec.isolating)
            return !0;
          continue;
        }
        for (var Ce = Be.child(be);; Ce = Ce.firstChild) {
          if (Ce.childCount == 0 && !Ce.inlineContent || pe(Ce.type))
            return !0;
          if (Ce.inlineContent)
            return !1;
        }
      }
      return !0;
    }
    function $e() {
      return new V.Plugin({
        props: {
          decorations: ke,
          createSelectionBetween: function(me, be, Be) {
            return be.pos == Be.pos && Q.valid(Be) ? new Q(Be) : null;
          },
          handleClick: Oe,
          handleKeyDown: ze,
          handleDOMEvents: {
            beforeinput: K
          }
        }
      });
    }
    var ze = ue.keydownHandler({
      ArrowLeft: Ve("horiz", -1),
      ArrowRight: Ve("horiz", 1),
      ArrowUp: Ve("vert", -1),
      ArrowDown: Ve("vert", 1)
    });
    function Ve(de, me) {
      var be = de == "vert" ? me > 0 ? "down" : "up" : me > 0 ? "right" : "left";
      return function(Be, Ce, rt) {
        var Ue = Be.selection, G = me > 0 ? Ue.$to : Ue.$from, Se = Ue.empty;
        if (Ue instanceof V.TextSelection) {
          if (!rt.endOfTextblock(be) || G.depth == 0)
            return !1;
          Se = !1, G = Be.doc.resolve(me > 0 ? G.after() : G.before());
        }
        var Me = Q.findGapCursorFrom(G, me, Se);
        if (!Me)
          return !1;
        if (Ce)
          Ce(Be.tr.setSelection(new Q(Me)));
        return !0;
      };
    }
    function Oe(de, me, be) {
      if (!de || !de.editable)
        return !1;
      var Be = de.state.doc.resolve(me);
      if (!Q.valid(Be))
        return !1;
      var Ce = de.posAtCoords({
        left: be.clientX,
        top: be.clientY
      });
      if (Ce && Ce.inside > -1 && V.NodeSelection.isSelectable(de.state.doc.nodeAt(Ce.inside)))
        return !1;
      return de.dispatch(de.state.tr.setSelection(new Q(Be))), !0;
    }
    function K(de, me) {
      if (me.inputType != "insertCompositionText" || !(de.state.selection instanceof Q))
        return !1;
      var be = de.state.selection.$from, Be = be.parent.contentMatchAt(be.index()).findWrapping(de.state.schema.nodes.text);
      if (!Be)
        return !1;
      var Ce = q.Fragment.empty;
      for (var rt = Be.length - 1;rt >= 0; rt--)
        Ce = q.Fragment.from(Be[rt].createAndFill(null, Ce));
      var Ue = de.state.tr.replace(be.pos, be.pos, new q.Slice(Ce, 0, 0));
      return Ue.setSelection(V.TextSelection.near(Ue.doc.resolve(be.pos + 1))), de.dispatch(Ue), !1;
    }
    function ke(de) {
      if (!(de.selection instanceof Q))
        return null;
      var me = document.createElement("div");
      return me.className = "ProseMirror-gapcursor", F.DecorationSet.create(de.doc, [F.Decoration.widget(de.selection.head, me, {
        key: "gapcursor"
      })]);
    }
    t.GapCursor = Q, t.gapCursor = $e;
  };
  Sn["prosemirror-tables"] = function(e, t, n) {
    let r = n("prosemirror-state"), i = n("prosemirror-model"), f = n("prosemirror-view"), h = n("prosemirror-keymap"), d = n("prosemirror-transform"), p, v;
    if (typeof WeakMap < "u") {
      let k = /* @__PURE__ */ new WeakMap;
      p = (b) => k.get(b), v = (b, N) => (k.set(b, N), N);
    } else {
      let k = [], b = 10, N = 0;
      p = (O) => {
        for (let D = 0;D < k.length; D += 2)
          if (k[D] == O)
            return k[D + 1];
      }, v = (O, D) => {
        if (N == 10)
          N = 0;
        return k[N++] = O, k[N++] = D;
      };
    }
    var y = class {
      constructor(k, b, N, O) {
        this.width = k, this.height = b, this.map = N, this.problems = O;
      }
      findCell(k) {
        for (let b = 0;b < this.map.length; b++) {
          let N = this.map[b];
          if (N != k)
            continue;
          let O = b % this.width, D = b / this.width | 0, H = O + 1, te = D + 1;
          for (let he = 1;H < this.width && this.map[b + he] == N; he++)
            H++;
          for (let he = 1;te < this.height && this.map[b + this.width * he] == N; he++)
            te++;
          return {
            left: O,
            top: D,
            right: H,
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
        let { left: O, right: D, top: H, bottom: te } = this.findCell(k);
        if (b == "horiz") {
          if (N < 0 ? O == 0 : D == this.width)
            return null;
          return this.map[H * this.width + (N < 0 ? O - 1 : D)];
        } else {
          if (N < 0 ? H == 0 : te == this.height)
            return null;
          return this.map[O + this.width * (N < 0 ? H - 1 : te)];
        }
      }
      rectBetween(k, b) {
        let { left: N, right: O, top: D, bottom: H } = this.findCell(k), { left: te, right: he, top: ie, bottom: ve } = this.findCell(b);
        return {
          left: Math.min(N, te),
          top: Math.min(D, ie),
          right: Math.max(O, he),
          bottom: Math.max(H, ve)
        };
      }
      cellsInRect(k) {
        let b = [], N = {};
        for (let O = k.top;O < k.bottom; O++)
          for (let D = k.left;D < k.right; D++) {
            let H = O * this.width + D, te = this.map[H];
            if (N[te])
              continue;
            if (N[te] = !0, D == k.left && D && this.map[H - 1] == te || O == k.top && O && this.map[H - this.width] == te)
              continue;
            b.push(te);
          }
        return b;
      }
      positionAt(k, b, N) {
        for (let O = 0, D = 0;; O++) {
          let H = D + N.child(O).nodeSize;
          if (O == k) {
            let te = b + k * this.width, he = (k + 1) * this.width;
            while (te < he && this.map[te] < D)
              te++;
            return te == he ? H - 1 : this.map[te];
          }
          D = H;
        }
      }
      static get(k) {
        return p(k) || v(k, C(k));
      }
    };
    function C(k) {
      if (k.type.spec.tableRole != "table")
        throw RangeError("Not a table node: " + k.type.name);
      let b = R(k), N = k.childCount, O = [], D = 0, H = null, te = [];
      for (let ve = 0, xe = b * N;ve < xe; ve++)
        O[ve] = 0;
      for (let ve = 0, xe = 0;ve < N; ve++) {
        let Ie = k.child(ve);
        xe++;
        for (let yt = 0;; yt++) {
          while (D < O.length && O[D] != 0)
            D++;
          if (yt == Ie.childCount)
            break;
          let Wt = Ie.child(yt), { colspan: Ft, rowspan: Xt, colwidth: gn } = Wt.attrs;
          for (let An = 0;An < Xt; An++) {
            if (An + ve >= N) {
              (H || (H = [])).push({
                type: "overlong_rowspan",
                pos: xe,
                n: Xt - An
              });
              break;
            }
            let Ao = D + An * b;
            for (let Zn = 0;Zn < Ft; Zn++) {
              if (O[Ao + Zn] == 0)
                O[Ao + Zn] = xe;
              else
                (H || (H = [])).push({
                  type: "collision",
                  row: ve,
                  pos: xe,
                  n: Ft - Zn
                });
              let Tr = gn && gn[Zn];
              if (Tr) {
                let Dr = (Ao + Zn) % b * 2, Oo = te[Dr];
                if (Oo == null || Oo != Tr && te[Dr + 1] == 1)
                  te[Dr] = Tr, te[Dr + 1] = 1;
                else if (Oo == Tr)
                  te[Dr + 1]++;
              }
            }
          }
          D += Ft, xe += Wt.nodeSize;
        }
        let Je = (ve + 1) * b, lt = 0;
        while (D < Je)
          if (O[D++] == 0)
            lt++;
        if (lt)
          (H || (H = [])).push({
            type: "missing",
            row: ve,
            n: lt
          });
        xe++;
      }
      if (b === 0 || N === 0)
        (H || (H = [])).push({ type: "zero_sized" });
      let he = new y(b, N, O, H), ie = !1;
      for (let ve = 0;!ie && ve < te.length; ve += 2)
        if (te[ve] != null && te[ve + 1] < N)
          ie = !0;
      if (ie)
        L(he, te, k);
      return he;
    }
    function R(k) {
      let b = -1, N = !1;
      for (let O = 0;O < k.childCount; O++) {
        let D = k.child(O), H = 0;
        if (N)
          for (let te = 0;te < O; te++) {
            let he = k.child(te);
            for (let ie = 0;ie < he.childCount; ie++) {
              let ve = he.child(ie);
              if (te + ve.attrs.rowspan > O)
                H += ve.attrs.colspan;
            }
          }
        for (let te = 0;te < D.childCount; te++) {
          let he = D.child(te);
          if (H += he.attrs.colspan, he.attrs.rowspan > 1)
            N = !0;
        }
        if (b == -1)
          b = H;
        else if (b != H)
          b = Math.max(b, H);
      }
      return b;
    }
    function L(k, b, N) {
      if (!k.problems)
        k.problems = [];
      let O = {};
      for (let D = 0;D < k.map.length; D++) {
        let H = k.map[D];
        if (O[H])
          continue;
        O[H] = !0;
        let te = N.nodeAt(H);
        if (!te)
          throw RangeError(`No cell with offset ${H} found`);
        let he = null, ie = te.attrs;
        for (let ve = 0;ve < ie.colspan; ve++) {
          let xe = b[(D + ve) % k.width * 2];
          if (xe != null && (!ie.colwidth || ie.colwidth[ve] != xe))
            (he || (he = B(ie)))[ve] = xe;
        }
        if (he)
          k.problems.unshift({
            type: "colwidth mismatch",
            pos: H,
            colwidth: he
          });
      }
    }
    function B(k) {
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
      let N = k.getAttribute("data-colwidth"), O = N && /^\d+(,\d+)*$/.test(N) ? N.split(",").map((te) => Number(te)) : null, D = Number(k.getAttribute("colspan") || 1), H = {
        colspan: D,
        rowspan: Number(k.getAttribute("rowspan") || 1),
        colwidth: O && O.length == D ? O : null
      };
      for (let te in b) {
        let he = b[te].getFromDOM, ie = he && he(k);
        if (ie != null)
          H[te] = ie;
      }
      return H;
    }
    function ue(k, b) {
      let N = {};
      if (k.attrs.colspan != 1)
        N.colspan = k.attrs.colspan;
      if (k.attrs.rowspan != 1)
        N.rowspan = k.attrs.rowspan;
      if (k.attrs.colwidth)
        N["data-colwidth"] = k.attrs.colwidth.join(",");
      for (let O in b) {
        let D = b[O].setDOMAttr;
        if (D)
          D(k.attrs[O], N);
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
              ue(O, b),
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
              ue(O, b),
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
          let O = k.nodes[N], D = O.spec.tableRole;
          if (D)
            b[D] = O;
        }
      }
      return b;
    }
    let Q = new r.PluginKey("selectingCells");
    function ce(k) {
      for (let b = k.depth - 1;b > 0; b--)
        if (k.node(b).type.spec.tableRole == "row")
          return k.node(0).resolve(k.before(b + 1));
      return null;
    }
    function pe(k) {
      for (let b = k.depth;b > 0; b--) {
        let N = k.node(b).type.spec.tableRole;
        if (N === "cell" || N === "header_cell")
          return k.node(b);
      }
      return null;
    }
    function Ne(k) {
      let b = k.selection.$head;
      for (let N = b.depth;N > 0; N--)
        if (b.node(N).type.spec.tableRole == "row")
          return !0;
      return !1;
    }
    function et(k) {
      let b = k.selection;
      if ("$anchorCell" in b && b.$anchorCell)
        return b.$anchorCell.pos > b.$headCell.pos ? b.$anchorCell : b.$headCell;
      else if ("node" in b && b.node && b.node.type.spec.tableRole == "cell")
        return b.$anchor;
      let N = ce(b.$head) || $e(b.$head);
      if (N)
        return N;
      throw RangeError(`No cell found around position ${b.head}`);
    }
    function $e(k) {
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
    function ze(k) {
      return k.parent.type.spec.tableRole == "row" && !!k.nodeAfter;
    }
    function Ve(k) {
      return k.node(0).resolve(k.pos + k.nodeAfter.nodeSize);
    }
    function Oe(k, b) {
      return k.depth == b.depth && k.pos >= b.start(-1) && k.pos <= b.end(-1);
    }
    function K(k) {
      return y.get(k.node(-1)).findCell(k.pos - k.start(-1));
    }
    function ke(k) {
      return y.get(k.node(-1)).colCount(k.pos - k.start(-1));
    }
    function de(k, b, N) {
      let O = k.node(-1), D = y.get(O), H = k.start(-1), te = D.nextCell(k.pos - H, b, N);
      return te == null ? null : k.node(0).resolve(H + te);
    }
    function me(k, b, N = 1) {
      let O = {
        ...k,
        colspan: k.colspan - N
      };
      if (O.colwidth) {
        if (O.colwidth = O.colwidth.slice(), O.colwidth.splice(b, N), !O.colwidth.some((D) => D > 0))
          O.colwidth = null;
      }
      return O;
    }
    function be(k, b, N = 1) {
      let O = {
        ...k,
        colspan: k.colspan + N
      };
      if (O.colwidth) {
        O.colwidth = O.colwidth.slice();
        for (let D = 0;D < N; D++)
          O.colwidth.splice(b, 0, 0);
      }
      return O;
    }
    function Be(k, b, N) {
      let O = F(b.type.schema).header_cell;
      for (let D = 0;D < k.height; D++)
        if (b.nodeAt(k.map[N + D * k.width]).type != O)
          return !1;
      return !0;
    }
    var Ce = class k extends r.Selection {
      constructor(b, N = b) {
        let O = b.node(-1), D = y.get(O), H = b.start(-1), te = D.rectBetween(b.pos - H, N.pos - H), he = b.node(0), ie = D.cellsInRect(te).filter((xe) => xe != N.pos - H);
        ie.unshift(N.pos - H);
        let ve = ie.map((xe) => {
          let Ie = O.nodeAt(xe);
          if (!Ie)
            throw RangeError(`No cell with offset ${xe} found`);
          let Je = H + xe + 1;
          return new r.SelectionRange(he.resolve(Je), he.resolve(Je + Ie.content.size));
        });
        super(ve[0].$from, ve[0].$to, ve);
        this.$anchorCell = b, this.$headCell = N;
      }
      map(b, N) {
        let O = b.resolve(N.map(this.$anchorCell.pos)), D = b.resolve(N.map(this.$headCell.pos));
        if (ze(O) && ze(D) && Oe(O, D)) {
          let H = this.$anchorCell.node(-1) != O.node(-1);
          if (H && this.isRowSelection())
            return k.rowSelection(O, D);
          else if (H && this.isColSelection())
            return k.colSelection(O, D);
          else
            return new k(O, D);
        }
        return r.TextSelection.between(O, D);
      }
      content() {
        let b = this.$anchorCell.node(-1), N = y.get(b), O = this.$anchorCell.start(-1), D = N.rectBetween(this.$anchorCell.pos - O, this.$headCell.pos - O), H = {}, te = [];
        for (let ie = D.top;ie < D.bottom; ie++) {
          let ve = [];
          for (let xe = ie * N.width + D.left, Ie = D.left;Ie < D.right; Ie++, xe++) {
            let Je = N.map[xe];
            if (H[Je])
              continue;
            H[Je] = !0;
            let lt = N.findCell(Je), yt = b.nodeAt(Je);
            if (!yt)
              throw RangeError(`No cell with offset ${Je} found`);
            let Wt = D.left - lt.left, Ft = lt.right - D.right;
            if (Wt > 0 || Ft > 0) {
              let Xt = yt.attrs;
              if (Wt > 0)
                Xt = me(Xt, 0, Wt);
              if (Ft > 0)
                Xt = me(Xt, Xt.colspan - Ft, Ft);
              if (lt.left < D.left) {
                if (yt = yt.type.createAndFill(Xt), !yt)
                  throw RangeError(`Could not create cell with attrs ${JSON.stringify(Xt)}`);
              } else
                yt = yt.type.create(Xt, yt.content);
            }
            if (lt.top < D.top || lt.bottom > D.bottom) {
              let Xt = {
                ...yt.attrs,
                rowspan: Math.min(lt.bottom, D.bottom) - Math.max(lt.top, D.top)
              };
              if (lt.top < D.top)
                yt = yt.type.createAndFill(Xt);
              else
                yt = yt.type.create(Xt, yt.content);
            }
            ve.push(yt);
          }
          te.push(b.child(ie).copy(i.Fragment.from(ve)));
        }
        let he = this.isColSelection() && this.isRowSelection() ? b : te;
        return new i.Slice(i.Fragment.from(he), 1, 1);
      }
      replace(b, N = i.Slice.empty) {
        let O = b.steps.length, D = this.ranges;
        for (let te = 0;te < D.length; te++) {
          let { $from: he, $to: ie } = D[te], ve = b.mapping.slice(O);
          b.replace(ve.map(he.pos), ve.map(ie.pos), te ? i.Slice.empty : N);
        }
        let H = r.Selection.findFrom(b.doc.resolve(b.mapping.slice(O).map(this.to)), -1);
        if (H)
          b.setSelection(H);
      }
      replaceWith(b, N) {
        this.replace(b, new i.Slice(i.Fragment.from(N), 0, 0));
      }
      forEachCell(b) {
        let N = this.$anchorCell.node(-1), O = y.get(N), D = this.$anchorCell.start(-1), H = O.cellsInRect(O.rectBetween(this.$anchorCell.pos - D, this.$headCell.pos - D));
        for (let te = 0;te < H.length; te++)
          b(N.nodeAt(H[te]), D + H[te]);
      }
      isColSelection() {
        let b = this.$anchorCell.index(-1), N = this.$headCell.index(-1);
        if (Math.min(b, N) > 0)
          return !1;
        let O = b + this.$anchorCell.nodeAfter.attrs.rowspan, D = N + this.$headCell.nodeAfter.attrs.rowspan;
        return Math.max(O, D) == this.$headCell.node(-1).childCount;
      }
      static colSelection(b, N = b) {
        let O = b.node(-1), D = y.get(O), H = b.start(-1), te = D.findCell(b.pos - H), he = D.findCell(N.pos - H), ie = b.node(0);
        if (te.top <= he.top) {
          if (te.top > 0)
            b = ie.resolve(H + D.map[te.left]);
          if (he.bottom < D.height)
            N = ie.resolve(H + D.map[D.width * (D.height - 1) + he.right - 1]);
        } else {
          if (he.top > 0)
            N = ie.resolve(H + D.map[he.left]);
          if (te.bottom < D.height)
            b = ie.resolve(H + D.map[D.width * (D.height - 1) + te.right - 1]);
        }
        return new k(b, N);
      }
      isRowSelection() {
        let b = this.$anchorCell.node(-1), N = y.get(b), O = this.$anchorCell.start(-1), D = N.colCount(this.$anchorCell.pos - O), H = N.colCount(this.$headCell.pos - O);
        if (Math.min(D, H) > 0)
          return !1;
        let te = D + this.$anchorCell.nodeAfter.attrs.colspan, he = H + this.$headCell.nodeAfter.attrs.colspan;
        return Math.max(te, he) == N.width;
      }
      eq(b) {
        return b instanceof k && b.$anchorCell.pos == this.$anchorCell.pos && b.$headCell.pos == this.$headCell.pos;
      }
      static rowSelection(b, N = b) {
        let O = b.node(-1), D = y.get(O), H = b.start(-1), te = D.findCell(b.pos - H), he = D.findCell(N.pos - H), ie = b.node(0);
        if (te.left <= he.left) {
          if (te.left > 0)
            b = ie.resolve(H + D.map[te.top * D.width]);
          if (he.right < D.width)
            N = ie.resolve(H + D.map[D.width * (he.top + 1) - 1]);
        } else {
          if (he.left > 0)
            N = ie.resolve(H + D.map[he.top * D.width]);
          if (te.right < D.width)
            b = ie.resolve(H + D.map[D.width * (te.top + 1) - 1]);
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
        return new rt(this.$anchorCell.pos, this.$headCell.pos);
      }
    };
    Ce.prototype.visible = !1, r.Selection.jsonID("cell", Ce);
    var rt = class k {
      constructor(b, N) {
        this.anchor = b, this.head = N;
      }
      map(b) {
        return new k(b.map(this.anchor), b.map(this.head));
      }
      resolve(b) {
        let N = b.resolve(this.anchor), O = b.resolve(this.head);
        if (N.parent.type.spec.tableRole == "row" && O.parent.type.spec.tableRole == "row" && N.index() < N.parent.childCount && O.index() < O.parent.childCount && Oe(N, O))
          return new Ce(N, O);
        else
          return r.Selection.near(O, 1);
      }
    };
    function Ue(k) {
      if (!(k.selection instanceof Ce))
        return null;
      let b = [];
      return k.selection.forEachCell((N, O) => {
        b.push(f.Decoration.node(O, O + N.nodeSize, { class: "selectedCell" }));
      }), f.DecorationSet.create(k.doc, b);
    }
    function G({ $from: k, $to: b }) {
      if (k.pos == b.pos || k.pos < b.pos - 6)
        return !1;
      let N = k.pos, O = b.pos, D = k.depth;
      for (;D >= 0; D--, N++)
        if (k.after(D + 1) < k.end(D))
          break;
      for (let H = b.depth;H >= 0; H--, O--)
        if (b.before(H + 1) > b.start(H))
          break;
      return N == O && /row|table/.test(k.node(D).type.spec.tableRole);
    }
    function Se({ $from: k, $to: b }) {
      let N, O;
      for (let D = k.depth;D > 0; D--) {
        let H = k.node(D);
        if (H.type.spec.tableRole === "cell" || H.type.spec.tableRole === "header_cell") {
          N = H;
          break;
        }
      }
      for (let D = b.depth;D > 0; D--) {
        let H = b.node(D);
        if (H.type.spec.tableRole === "cell" || H.type.spec.tableRole === "header_cell") {
          O = H;
          break;
        }
      }
      return N !== O && b.parentOffset === 0;
    }
    function Me(k, b, N) {
      let O = (b || k).selection, D = (b || k).doc, H, te;
      if (O instanceof r.NodeSelection && (te = O.node.type.spec.tableRole)) {
        if (te == "cell" || te == "header_cell")
          H = Ce.create(D, O.from);
        else if (te == "row") {
          let he = D.resolve(O.from + 1);
          H = Ce.rowSelection(he, he);
        } else if (!N) {
          let he = y.get(O.node), ie = O.from + 1, ve = ie + he.map[he.width * he.height - 1];
          H = Ce.create(D, ie + 1, ve);
        }
      } else if (O instanceof r.TextSelection && G(O))
        H = r.TextSelection.create(D, O.from);
      else if (O instanceof r.TextSelection && Se(O))
        H = r.TextSelection.create(D, O.$from.start(), O.$from.end());
      if (H)
        (b || (b = k.tr)).setSelection(H);
      return b;
    }
    let Re = new r.PluginKey("fix-tables");
    function He(k, b, N, O) {
      let D = k.childCount, H = b.childCount;
      e:
        for (let te = 0, he = 0;te < H; te++) {
          let ie = b.child(te);
          for (let ve = he, xe = Math.min(D, te + 3);ve < xe; ve++)
            if (k.child(ve) == ie) {
              he = ve + 1, N += ie.nodeSize;
              continue e;
            }
          if (O(ie, N), he < D && k.child(he).sameMarkup(ie))
            He(k.child(he), ie, N + 1, O);
          else
            ie.nodesBetween(0, ie.content.size, O, N + 1);
          N += ie.nodeSize;
        }
    }
    function Ke(k, b) {
      let N, O = (D, H) => {
        if (D.type.spec.tableRole == "table")
          N = ot(k, D, H, N);
      };
      if (!b)
        k.doc.descendants(O);
      else if (b.doc != k.doc)
        He(b.doc, k.doc, 0, O);
      return N;
    }
    function ot(k, b, N, O) {
      let D = y.get(b);
      if (!D.problems)
        return O;
      if (!O)
        O = k.tr;
      let H = [];
      for (let ie = 0;ie < D.height; ie++)
        H.push(0);
      for (let ie = 0;ie < D.problems.length; ie++) {
        let ve = D.problems[ie];
        if (ve.type == "collision") {
          let xe = b.nodeAt(ve.pos);
          if (!xe)
            continue;
          let Ie = xe.attrs;
          for (let Je = 0;Je < Ie.rowspan; Je++)
            H[ve.row + Je] += ve.n;
          O.setNodeMarkup(O.mapping.map(N + 1 + ve.pos), null, me(Ie, Ie.colspan - ve.n, ve.n));
        } else if (ve.type == "missing")
          H[ve.row] += ve.n;
        else if (ve.type == "overlong_rowspan") {
          let xe = b.nodeAt(ve.pos);
          if (!xe)
            continue;
          O.setNodeMarkup(O.mapping.map(N + 1 + ve.pos), null, {
            ...xe.attrs,
            rowspan: xe.attrs.rowspan - ve.n
          });
        } else if (ve.type == "colwidth mismatch") {
          let xe = b.nodeAt(ve.pos);
          if (!xe)
            continue;
          O.setNodeMarkup(O.mapping.map(N + 1 + ve.pos), null, {
            ...xe.attrs,
            colwidth: ve.colwidth
          });
        } else if (ve.type == "zero_sized") {
          let xe = O.mapping.map(N);
          O.delete(xe, xe + b.nodeSize);
        }
      }
      let te, he;
      for (let ie = 0;ie < H.length; ie++)
        if (H[ie]) {
          if (te == null)
            te = ie;
          he = ie;
        }
      for (let ie = 0, ve = N + 1;ie < D.height; ie++) {
        let xe = b.child(ie), Ie = ve + xe.nodeSize, Je = H[ie];
        if (Je > 0) {
          let lt = "cell";
          if (xe.firstChild)
            lt = xe.firstChild.type.spec.tableRole;
          let yt = [];
          for (let Ft = 0;Ft < Je; Ft++) {
            let Xt = F(k.schema)[lt].createAndFill();
            if (Xt)
              yt.push(Xt);
          }
          let Wt = (ie == 0 || te == ie - 1) && he == ie ? ve + 1 : Ie - 1;
          O.insert(O.mapping.map(Wt), yt);
        }
        ve = Ie;
      }
      return O.setMeta(Re, { fixTables: !0 });
    }
    function ye(k) {
      let b = y.get(k), N = [], { height: O, width: D } = b;
      for (let H = 0;H < O; H++) {
        let te = [];
        for (let he = 0;he < D; he++) {
          let ie = H * D + he, ve = b.map[ie];
          if (H > 0) {
            let xe = ie - D;
            if (ve === b.map[xe]) {
              te.push(null);
              continue;
            }
          }
          if (he > 0) {
            let xe = ie - 1;
            if (ve === b.map[xe]) {
              te.push(null);
              continue;
            }
          }
          te.push(k.nodeAt(ve));
        }
        N.push(te);
      }
      return N;
    }
    function Fe(k, b) {
      let N = [], O = y.get(k), { height: D, width: H } = O;
      for (let te = 0;te < D; te++) {
        let he = k.child(te), ie = [];
        for (let xe = 0;xe < H; xe++) {
          let Ie = b[te][xe];
          if (!Ie)
            continue;
          let Je = O.map[te * O.width + xe], lt = k.nodeAt(Je);
          if (!lt)
            continue;
          let yt = lt.type.createChecked(Ie.attrs, Ie.content, Ie.marks);
          ie.push(yt);
        }
        let ve = he.type.createChecked(he.attrs, ie, he.marks);
        N.push(ve);
      }
      return k.type.createChecked(k.attrs, N, k.marks);
    }
    function ge(k, b, N, O) {
      let D = b[0] > N[0] ? -1 : 1, H = k.splice(b[0], b.length), te = H.length % 2 === 0 ? 1 : 0, he;
      if (O === -1 && D === 1)
        he = N[0] - 1;
      else if (O === 1 && D === -1)
        he = N[N.length - 1] - te + 1;
      else
        he = D === -1 ? N[0] : N[N.length - 1] - te;
      return k.splice(he, 0, ...H), k;
    }
    function X(k) {
      return k instanceof Ce;
    }
    function re(k) {
      return Z((b) => b.type.spec.tableRole === "table", k);
    }
    function se(k, b, N) {
      var O, D;
      if (b == null && N == null && X(k))
        return [k.$anchorCell, k.$headCell];
      let H = (O = b !== null && b !== void 0 ? b : N) !== null && O !== void 0 ? O : k.anchor, te = (D = N !== null && N !== void 0 ? N : b) !== null && D !== void 0 ? D : k.head, he = k.$head.doc, ie = ne(he, H), ve = ne(he, te);
      if (ie && ve && Oe(ie, ve))
        return [ie, ve];
      return null;
    }
    function ne(k, b) {
      let N = k.resolve(b);
      return ce(N) || $e(N);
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
    function j(k, b) {
      let N = re(b.$from);
      if (!N)
        return;
      let O = y.get(N.node);
      if (k < 0 || k > O.width - 1)
        return;
      return O.cellsInRect({
        left: k,
        right: k + 1,
        top: 0,
        bottom: O.height
      }).map((D) => {
        let H = N.node.nodeAt(D), te = D + N.start;
        return {
          pos: te,
          start: te + 1,
          node: H,
          depth: N.depth + 2
        };
      });
    }
    function oe(k, b) {
      let N = re(b.$from);
      if (!N)
        return;
      let O = y.get(N.node);
      if (k < 0 || k > O.height - 1)
        return;
      return O.cellsInRect({
        left: 0,
        right: O.width,
        top: k,
        bottom: k + 1
      }).map((D) => {
        let H = N.node.nodeAt(D), te = D + N.start;
        return {
          pos: te,
          start: te + 1,
          node: H,
          depth: N.depth + 2
        };
      });
    }
    function Pe(k, b, N = b) {
      let O = b, D = N;
      for (let xe = b;xe >= 0; xe--) {
        let Ie = j(xe, k.selection);
        if (Ie)
          Ie.forEach((Je) => {
            let lt = Je.node.attrs.colspan + xe - 1;
            if (lt >= O)
              O = xe;
            if (lt > D)
              D = lt;
          });
      }
      for (let xe = b;xe <= D; xe++) {
        let Ie = j(xe, k.selection);
        if (Ie)
          Ie.forEach((Je) => {
            let lt = Je.node.attrs.colspan + xe - 1;
            if (Je.node.attrs.colspan > 1 && lt > D)
              D = lt;
          });
      }
      let H = [];
      for (let xe = O;xe <= D; xe++) {
        let Ie = j(xe, k.selection);
        if (Ie && Ie.length > 0)
          H.push(xe);
      }
      O = H[0], D = H[H.length - 1];
      let te = j(O, k.selection), he = oe(0, k.selection);
      if (!te || !he)
        return;
      let ie = k.doc.resolve(te[te.length - 1].pos), ve;
      for (let xe = D;xe >= O; xe--) {
        let Ie = j(xe, k.selection);
        if (Ie && Ie.length > 0) {
          for (let Je = he.length - 1;Je >= 0; Je--)
            if (he[Je].pos === Ie[0].pos) {
              ve = Ie[0];
              break;
            }
          if (ve)
            break;
        }
      }
      if (!ve)
        return;
      return {
        $anchor: ie,
        $head: k.doc.resolve(ve.pos),
        indexes: H
      };
    }
    function Le(k, b, N = b) {
      let O = b, D = N;
      for (let xe = b;xe >= 0; xe--) {
        let Ie = oe(xe, k.selection);
        if (Ie)
          Ie.forEach((Je) => {
            let lt = Je.node.attrs.rowspan + xe - 1;
            if (lt >= O)
              O = xe;
            if (lt > D)
              D = lt;
          });
      }
      for (let xe = b;xe <= D; xe++) {
        let Ie = oe(xe, k.selection);
        if (Ie)
          Ie.forEach((Je) => {
            let lt = Je.node.attrs.rowspan + xe - 1;
            if (Je.node.attrs.rowspan > 1 && lt > D)
              D = lt;
          });
      }
      let H = [];
      for (let xe = O;xe <= D; xe++) {
        let Ie = oe(xe, k.selection);
        if (Ie && Ie.length > 0)
          H.push(xe);
      }
      O = H[0], D = H[H.length - 1];
      let te = oe(O, k.selection), he = j(0, k.selection);
      if (!te || !he)
        return;
      let ie = k.doc.resolve(te[te.length - 1].pos), ve;
      for (let xe = D;xe >= O; xe--) {
        let Ie = oe(xe, k.selection);
        if (Ie && Ie.length > 0) {
          for (let Je = he.length - 1;Je >= 0; Je--)
            if (he[Je].pos === Ie[0].pos) {
              ve = Ie[0];
              break;
            }
          if (ve)
            break;
        }
      }
      if (!ve)
        return;
      return {
        $anchor: ie,
        $head: k.doc.resolve(ve.pos),
        indexes: H
      };
    }
    function Te(k) {
      return k[0].map((b, N) => k.map((O) => O[N]));
    }
    function Ge(k) {
      var b, N;
      let { tr: O, originIndex: D, targetIndex: H, select: te, pos: he } = k, ie = re(O.doc.resolve(he));
      if (!ie)
        return !1;
      let ve = (b = Pe(O, D)) === null || b === void 0 ? void 0 : b.indexes, xe = (N = Pe(O, H)) === null || N === void 0 ? void 0 : N.indexes;
      if (!ve || !xe)
        return !1;
      if (ve.includes(H))
        return !1;
      let Ie = st(ie.node, ve, xe, 0);
      if (O.replaceWith(ie.pos, ie.pos + ie.node.nodeSize, Ie), !te)
        return !0;
      let Je = y.get(Ie), lt = ie.start, yt = H, Wt = Je.positionAt(Je.height - 1, yt, Ie), Ft = O.doc.resolve(lt + Wt), Xt = Je.positionAt(0, yt, Ie), gn = O.doc.resolve(lt + Xt);
      return O.setSelection(Ce.colSelection(Ft, gn)), !0;
    }
    function st(k, b, N, O) {
      let D = Te(ye(k));
      return D = ge(D, b, N, O), D = Te(D), Fe(k, D);
    }
    function it(k) {
      var b, N;
      let { tr: O, originIndex: D, targetIndex: H, select: te, pos: he } = k, ie = re(O.doc.resolve(he));
      if (!ie)
        return !1;
      let ve = (b = Le(O, D)) === null || b === void 0 ? void 0 : b.indexes, xe = (N = Le(O, H)) === null || N === void 0 ? void 0 : N.indexes;
      if (!ve || !xe)
        return !1;
      if (ve.includes(H))
        return !1;
      let Ie = Mt(ie.node, ve, xe, 0);
      if (O.replaceWith(ie.pos, ie.pos + ie.node.nodeSize, Ie), !te)
        return !0;
      let Je = y.get(Ie), lt = ie.start, yt = H, Wt = Je.positionAt(yt, Je.width - 1, Ie), Ft = O.doc.resolve(lt + Wt), Xt = Je.positionAt(yt, 0, Ie), gn = O.doc.resolve(lt + Xt);
      return O.setSelection(Ce.rowSelection(Ft, gn)), !0;
    }
    function Mt(k, b, N, O) {
      let D = ye(k);
      return D = ge(D, b, N, O), Fe(k, D);
    }
    function gt(k) {
      let b = k.selection, N = et(k), O = N.node(-1), D = N.start(-1), H = y.get(O);
      return {
        ...b instanceof Ce ? H.rectBetween(b.$anchorCell.pos - D, b.$headCell.pos - D) : H.findCell(N.pos - D),
        tableStart: D,
        map: H,
        table: O
      };
    }
    function Et(k, { map: b, tableStart: N, table: O }, D) {
      let H = D > 0 ? -1 : 0;
      if (Be(b, O, D + H))
        H = D == 0 || D == b.width ? null : 0;
      for (let te = 0;te < b.height; te++) {
        let he = te * b.width + D;
        if (D > 0 && D < b.width && b.map[he - 1] == b.map[he]) {
          let ie = b.map[he], ve = O.nodeAt(ie);
          k.setNodeMarkup(k.mapping.map(N + ie), null, be(ve.attrs, D - b.colCount(ie))), te += ve.attrs.rowspan - 1;
        } else {
          let ie = H == null ? F(O.type.schema).cell : O.nodeAt(b.map[he + H]).type, ve = b.positionAt(te, D, O);
          k.insert(k.mapping.map(N + ve), ie.createAndFill());
        }
      }
      return k;
    }
    function De(k, b) {
      if (!Ne(k))
        return !1;
      if (b) {
        let N = gt(k);
        b(Et(k.tr, N, N.left));
      }
      return !0;
    }
    function Ee(k, b) {
      if (!Ne(k))
        return !1;
      if (b) {
        let N = gt(k);
        b(Et(k.tr, N, N.right));
      }
      return !0;
    }
    function Xe(k, { map: b, table: N, tableStart: O }, D) {
      let H = k.mapping.maps.length;
      for (let te = 0;te < b.height; ) {
        let he = te * b.width + D, ie = b.map[he], ve = N.nodeAt(ie), xe = ve.attrs;
        if (D > 0 && b.map[he - 1] == ie || D < b.width - 1 && b.map[he + 1] == ie)
          k.setNodeMarkup(k.mapping.slice(H).map(O + ie), null, me(xe, D - b.colCount(ie)));
        else {
          let Ie = k.mapping.slice(H).map(O + ie);
          k.delete(Ie, Ie + ve.nodeSize);
        }
        te += xe.rowspan;
      }
    }
    function Nt(k, b) {
      if (!Ne(k))
        return !1;
      if (b) {
        let N = gt(k), O = k.tr;
        if (N.left == 0 && N.right == N.map.width)
          return !1;
        for (let D = N.right - 1;; D--) {
          if (Xe(O, N, D), D == N.left)
            break;
          let H = N.tableStart ? O.doc.nodeAt(N.tableStart - 1) : O.doc;
          if (!H)
            throw RangeError("No table found");
          N.table = H, N.map = y.get(H);
        }
        b(O);
      }
      return !0;
    }
    function kt(k, b, N) {
      var O;
      let D = F(b.type.schema).header_cell;
      for (let H = 0;H < k.width; H++)
        if (((O = b.nodeAt(k.map[H + N * k.width])) === null || O === void 0 ? void 0 : O.type) != D)
          return !1;
      return !0;
    }
    function bt(k, { map: b, tableStart: N, table: O }, D) {
      let H = N;
      for (let ve = 0;ve < D; ve++)
        H += O.child(ve).nodeSize;
      let te = [], he = D > 0 ? -1 : 0;
      if (kt(b, O, D + he))
        he = D == 0 || D == b.height ? null : 0;
      for (let ve = 0, xe = b.width * D;ve < b.width; ve++, xe++)
        if (D > 0 && D < b.height && b.map[xe] == b.map[xe - b.width]) {
          let Ie = b.map[xe], Je = O.nodeAt(Ie).attrs;
          k.setNodeMarkup(N + Ie, null, {
            ...Je,
            rowspan: Je.rowspan + 1
          }), ve += Je.colspan - 1;
        } else {
          var ie;
          let Ie = he == null ? F(O.type.schema).cell : (ie = O.nodeAt(b.map[xe + he * b.width])) === null || ie === void 0 ? void 0 : ie.type, Je = Ie === null || Ie === void 0 ? void 0 : Ie.createAndFill();
          if (Je)
            te.push(Je);
        }
      return k.insert(H, F(O.type.schema).row.create(null, te)), k;
    }
    function Bt(k, b) {
      if (!Ne(k))
        return !1;
      if (b) {
        let N = gt(k);
        b(bt(k.tr, N, N.top));
      }
      return !0;
    }
    function Ct(k, b) {
      if (!Ne(k))
        return !1;
      if (b) {
        let N = gt(k);
        b(bt(k.tr, N, N.bottom));
      }
      return !0;
    }
    function Jt(k, { map: b, table: N, tableStart: O }, D) {
      let H = 0;
      for (let ve = 0;ve < D; ve++)
        H += N.child(ve).nodeSize;
      let te = H + N.child(D).nodeSize, he = k.mapping.maps.length;
      k.delete(H + O, te + O);
      let ie = /* @__PURE__ */ new Set;
      for (let ve = 0, xe = D * b.width;ve < b.width; ve++, xe++) {
        let Ie = b.map[xe];
        if (ie.has(Ie))
          continue;
        if (ie.add(Ie), D > 0 && Ie == b.map[xe - b.width]) {
          let Je = N.nodeAt(Ie).attrs;
          k.setNodeMarkup(k.mapping.slice(he).map(Ie + O), null, {
            ...Je,
            rowspan: Je.rowspan - 1
          }), ve += Je.colspan - 1;
        } else if (D < b.height && Ie == b.map[xe + b.width]) {
          let Je = N.nodeAt(Ie), lt = Je.attrs, yt = Je.type.create({
            ...lt,
            rowspan: Je.attrs.rowspan - 1
          }, Je.content), Wt = b.positionAt(D + 1, ve, N);
          k.insert(k.mapping.slice(he).map(O + Wt), yt), ve += lt.colspan - 1;
        }
      }
    }
    function jt(k, b) {
      if (!Ne(k))
        return !1;
      if (b) {
        let N = gt(k), O = k.tr;
        if (N.top == 0 && N.bottom == N.map.height)
          return !1;
        for (let D = N.bottom - 1;; D--) {
          if (Jt(O, N, D), D == N.top)
            break;
          let H = N.tableStart ? O.doc.nodeAt(N.tableStart - 1) : O.doc;
          if (!H)
            throw RangeError("No table found");
          N.table = H, N.map = y.get(N.table);
        }
        b(O);
      }
      return !0;
    }
    function Ht(k) {
      let b = k.content;
      return b.childCount == 1 && b.child(0).isTextblock && b.child(0).childCount == 0;
    }
    function Qt({ width: k, height: b, map: N }, O) {
      let D = O.top * k + O.left, H = D, te = (O.bottom - 1) * k + O.left, he = D + (O.right - O.left - 1);
      for (let ie = O.top;ie < O.bottom; ie++) {
        if (O.left > 0 && N[H] == N[H - 1] || O.right < k && N[he] == N[he + 1])
          return !0;
        H += k, he += k;
      }
      for (let ie = O.left;ie < O.right; ie++) {
        if (O.top > 0 && N[D] == N[D - k] || O.bottom < b && N[te] == N[te + k])
          return !0;
        D++, te++;
      }
      return !1;
    }
    function Dt(k, b) {
      let N = k.selection;
      if (!(N instanceof Ce) || N.$anchorCell.pos == N.$headCell.pos)
        return !1;
      let O = gt(k), { map: D } = O;
      if (Qt(D, O))
        return !1;
      if (b) {
        let H = k.tr, te = {}, he = i.Fragment.empty, ie, ve;
        for (let xe = O.top;xe < O.bottom; xe++)
          for (let Ie = O.left;Ie < O.right; Ie++) {
            let Je = D.map[xe * D.width + Ie], lt = O.table.nodeAt(Je);
            if (te[Je] || !lt)
              continue;
            if (te[Je] = !0, ie == null)
              ie = Je, ve = lt;
            else {
              if (!Ht(lt))
                he = he.append(lt.content);
              let yt = H.mapping.map(Je + O.tableStart);
              H.delete(yt, yt + lt.nodeSize);
            }
          }
        if (ie == null || ve == null)
          return !0;
        if (H.setNodeMarkup(ie + O.tableStart, null, {
          ...be(ve.attrs, ve.attrs.colspan, O.right - O.left - ve.attrs.colspan),
          rowspan: O.bottom - O.top
        }), he.size > 0) {
          let xe = ie + 1 + ve.content.size, Ie = Ht(ve) ? ie + 1 : xe;
          H.replaceWith(Ie + O.tableStart, xe + O.tableStart, he);
        }
        H.setSelection(new Ce(H.doc.resolve(ie + O.tableStart))), b(H);
      }
      return !0;
    }
    function Rt(k, b) {
      let N = F(k.schema);
      return Ut(({ node: O }) => N[O.type.spec.tableRole])(k, b);
    }
    function Ut(k) {
      return (b, N) => {
        let O = b.selection, D, H;
        if (!(O instanceof Ce)) {
          var te;
          if (D = pe(O.$from), !D)
            return !1;
          H = (te = ce(O.$from)) === null || te === void 0 ? void 0 : te.pos;
        } else {
          if (O.$anchorCell.pos != O.$headCell.pos)
            return !1;
          D = O.$anchorCell.nodeAfter, H = O.$anchorCell.pos;
        }
        if (D == null || H == null)
          return !1;
        if (D.attrs.colspan == 1 && D.attrs.rowspan == 1)
          return !1;
        if (N) {
          let he = D.attrs, ie = [], ve = he.colwidth;
          if (he.rowspan > 1)
            he = {
              ...he,
              rowspan: 1
            };
          if (he.colspan > 1)
            he = {
              ...he,
              colspan: 1
            };
          let xe = gt(b), Ie = b.tr;
          for (let lt = 0;lt < xe.right - xe.left; lt++)
            ie.push(ve ? {
              ...he,
              colwidth: ve && ve[lt] ? [ve[lt]] : null
            } : he);
          let Je;
          for (let lt = xe.top;lt < xe.bottom; lt++) {
            let yt = xe.map.positionAt(lt, xe.left, xe.table);
            if (lt == xe.top)
              yt += D.nodeSize;
            for (let Wt = xe.left, Ft = 0;Wt < xe.right; Wt++, Ft++) {
              if (Wt == xe.left && lt == xe.top)
                continue;
              Ie.insert(Je = Ie.mapping.map(yt + xe.tableStart, 1), k({
                node: D,
                row: lt,
                col: Wt
              }).createAndFill(ie[Ft]));
            }
          }
          if (Ie.setNodeMarkup(H, k({
            node: D,
            row: xe.top,
            col: xe.left
          }), ie[0]), O instanceof Ce)
            Ie.setSelection(new Ce(Ie.doc.resolve(O.$anchorCell.pos), Je ? Ie.doc.resolve(Je) : void 0));
          N(Ie);
        }
        return !0;
      };
    }
    function pn(k, b) {
      return function(N, O) {
        if (!Ne(N))
          return !1;
        let D = et(N);
        if (D.nodeAfter.attrs[k] === b)
          return !1;
        if (O) {
          let H = N.tr;
          if (N.selection instanceof Ce)
            N.selection.forEachCell((te, he) => {
              if (te.attrs[k] !== b)
                H.setNodeMarkup(he, null, {
                  ...te.attrs,
                  [k]: b
                });
            });
          else
            H.setNodeMarkup(D.pos, null, {
              ...D.nodeAfter.attrs,
              [k]: b
            });
          O(H);
        }
        return !0;
      };
    }
    function Nn(k) {
      return function(b, N) {
        if (!Ne(b))
          return !1;
        if (N) {
          let O = F(b.schema), D = gt(b), H = b.tr, te = D.map.cellsInRect(k == "column" ? {
            left: D.left,
            top: 0,
            right: D.right,
            bottom: D.map.height
          } : k == "row" ? {
            left: 0,
            top: D.top,
            right: D.map.width,
            bottom: D.bottom
          } : D), he = te.map((ie) => D.table.nodeAt(ie));
          for (let ie = 0;ie < te.length; ie++)
            if (he[ie].type == O.header_cell)
              H.setNodeMarkup(D.tableStart + te[ie], O.cell, he[ie].attrs);
          if (H.steps.length === 0)
            for (let ie = 0;ie < te.length; ie++)
              H.setNodeMarkup(D.tableStart + te[ie], O.header_cell, he[ie].attrs);
          N(H);
        }
        return !0;
      };
    }
    function yr(k, b, N) {
      let O = b.map.cellsInRect({
        left: 0,
        top: 0,
        right: k == "row" ? b.map.width : 1,
        bottom: k == "column" ? b.map.height : 1
      });
      for (let D = 0;D < O.length; D++) {
        let H = b.table.nodeAt(O[D]);
        if (H && H.type !== N.header_cell)
          return !1;
      }
      return !0;
    }
    function Vn(k, b) {
      if (b = b || { useDeprecatedLogic: !1 }, b.useDeprecatedLogic)
        return Nn(k);
      return function(N, O) {
        if (!Ne(N))
          return !1;
        if (O) {
          let D = F(N.schema), H = gt(N), te = N.tr, he = yr("row", H, D), ie = yr("column", H, D), ve = (k === "column" ? he : k === "row" ? ie : !1) ? 1 : 0, xe = k == "column" ? {
            left: 0,
            top: ve,
            right: 1,
            bottom: H.map.height
          } : k == "row" ? {
            left: ve,
            top: 0,
            right: H.map.width,
            bottom: 1
          } : H, Ie = k == "column" ? ie ? D.cell : D.header_cell : k == "row" ? he ? D.cell : D.header_cell : D.cell;
          H.map.cellsInRect(xe).forEach((Je) => {
            let lt = Je + H.tableStart, yt = te.doc.nodeAt(lt);
            if (yt)
              te.setNodeMarkup(lt, Ie, yt.attrs);
          }), O(te);
        }
        return !0;
      };
    }
    let Yn = Vn("row", { useDeprecatedLogic: !0 }), Hn = Vn("column", { useDeprecatedLogic: !0 }), Ln = Vn("cell", { useDeprecatedLogic: !0 });
    function mn(k, b) {
      if (b < 0) {
        let N = k.nodeBefore;
        if (N)
          return k.pos - N.nodeSize;
        for (let O = k.index(-1) - 1, D = k.before();O >= 0; O--) {
          let H = k.node(-1).child(O), te = H.lastChild;
          if (te)
            return D - 1 - te.nodeSize;
          D -= H.nodeSize;
        }
      } else {
        if (k.index() < k.parent.childCount - 1)
          return k.pos + k.nodeAfter.nodeSize;
        let N = k.node(-1);
        for (let O = k.indexAfter(-1), D = k.after();O < N.childCount; O++) {
          let H = N.child(O);
          if (H.childCount)
            return D + 1;
          D += H.nodeSize;
        }
      }
      return null;
    }
    function U(k) {
      return function(b, N) {
        if (!Ne(b))
          return !1;
        let O = mn(et(b), k);
        if (O == null)
          return !1;
        if (N) {
          let D = b.doc.resolve(O);
          N(b.tr.setSelection(r.TextSelection.between(D, Ve(D))).scrollIntoView());
        }
        return !0;
      };
    }
    function J(k, b) {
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
      if (!(N instanceof Ce))
        return !1;
      if (b) {
        let O = k.tr, D = F(k.schema).cell.createAndFill().content;
        if (N.forEachCell((H, te) => {
          if (!H.content.eq(D))
            O.replace(O.mapping.map(te + 1), O.mapping.map(te + H.nodeSize - 1), new i.Slice(D, 0, 0));
        }), O.docChanged)
          b(O);
      }
      return !0;
    }
    function M(k) {
      return (b, N) => {
        let { from: O, to: D, select: H = !0, pos: te = b.selection.from } = k, he = b.tr;
        if (it({
          tr: he,
          originIndex: O,
          targetIndex: D,
          select: H,
          pos: te
        }))
          return N === null || N === void 0 || N(he), !0;
        return !1;
      };
    }
    function T(k) {
      return (b, N) => {
        let { from: O, to: D, select: H = !0, pos: te = b.selection.from } = k, he = b.tr;
        if (Ge({
          tr: he,
          originIndex: O,
          targetIndex: D,
          select: H,
          pos: te
        }))
          return N === null || N === void 0 || N(he), !0;
        return !1;
      };
    }
    function P(k) {
      if (k.size === 0)
        return null;
      let { content: b, openStart: N, openEnd: O } = k;
      while (b.childCount == 1 && (N > 0 && O > 0 || b.child(0).type.spec.tableRole == "table"))
        N--, O--, b = b.child(0).content;
      let D = b.child(0), H = D.type.spec.tableRole, te = D.type.schema, he = [];
      if (H == "row")
        for (let ie = 0;ie < b.childCount; ie++) {
          let ve = b.child(ie).content, xe = ie ? 0 : Math.max(0, N - 1), Ie = ie < b.childCount - 1 ? 0 : Math.max(0, O - 1);
          if (xe || Ie)
            ve = We(F(te).row, new i.Slice(ve, xe, Ie)).content;
          he.push(ve);
        }
      else if (H == "cell" || H == "header_cell")
        he.push(N || O ? We(F(te).row, new i.Slice(b, N, O)).content : b);
      else
        return null;
      return fe(te, he);
    }
    function fe(k, b) {
      let N = [];
      for (let D = 0;D < b.length; D++) {
        let H = b[D];
        for (let te = H.childCount - 1;te >= 0; te--) {
          let { rowspan: he, colspan: ie } = H.child(te).attrs;
          for (let ve = D;ve < D + he; ve++)
            N[ve] = (N[ve] || 0) + ie;
        }
      }
      let O = 0;
      for (let D = 0;D < N.length; D++)
        O = Math.max(O, N[D]);
      for (let D = 0;D < N.length; D++) {
        if (D >= b.length)
          b.push(i.Fragment.empty);
        if (N[D] < O) {
          let H = F(k).cell.createAndFill(), te = [];
          for (let he = N[D];he < O; he++)
            te.push(H);
          b[D] = b[D].append(i.Fragment.from(te));
        }
      }
      return {
        height: b.length,
        width: O,
        rows: b
      };
    }
    function We(k, b) {
      let N = k.createAndFill();
      return new d.Transform(N).replace(0, N.content.size, b).doc;
    }
    function Ye({ width: k, height: b, rows: N }, O, D) {
      if (k != O) {
        let H = [], te = [];
        for (let he = 0;he < N.length; he++) {
          let ie = N[he], ve = [];
          for (let xe = H[he] || 0, Ie = 0;xe < O; Ie++) {
            let Je = ie.child(Ie % ie.childCount);
            if (xe + Je.attrs.colspan > O)
              Je = Je.type.createChecked(me(Je.attrs, Je.attrs.colspan, xe + Je.attrs.colspan - O), Je.content);
            ve.push(Je), xe += Je.attrs.colspan;
            for (let lt = 1;lt < Je.attrs.rowspan; lt++)
              H[he + lt] = (H[he + lt] || 0) + Je.attrs.colspan;
          }
          te.push(i.Fragment.from(ve));
        }
        N = te, k = O;
      }
      if (b != D) {
        let H = [];
        for (let te = 0, he = 0;te < D; te++, he++) {
          let ie = [], ve = N[he % b];
          for (let xe = 0;xe < ve.childCount; xe++) {
            let Ie = ve.child(xe);
            if (te + Ie.attrs.rowspan > D)
              Ie = Ie.type.create({
                ...Ie.attrs,
                rowspan: Math.max(1, D - Ie.attrs.rowspan)
              }, Ie.content);
            ie.push(Ie);
          }
          H.push(i.Fragment.from(ie));
        }
        N = H, b = D;
      }
      return {
        width: k,
        height: b,
        rows: N
      };
    }
    function Ze(k, b, N, O, D, H, te) {
      let he = k.doc.type.schema, ie = F(he), ve, xe;
      if (D > b.width)
        for (let Ie = 0, Je = 0;Ie < b.height; Ie++) {
          let lt = N.child(Ie);
          Je += lt.nodeSize;
          let yt = [], Wt;
          if (lt.lastChild == null || lt.lastChild.type == ie.cell)
            Wt = ve || (ve = ie.cell.createAndFill());
          else
            Wt = xe || (xe = ie.header_cell.createAndFill());
          for (let Ft = b.width;Ft < D; Ft++)
            yt.push(Wt);
          k.insert(k.mapping.slice(te).map(Je - 1 + O), yt);
        }
      if (H > b.height) {
        let Ie = [];
        for (let yt = 0, Wt = (b.height - 1) * b.width;yt < Math.max(b.width, D); yt++) {
          let Ft = yt >= b.width ? !1 : N.nodeAt(b.map[Wt + yt]).type == ie.header_cell;
          Ie.push(Ft ? xe || (xe = ie.header_cell.createAndFill()) : ve || (ve = ie.cell.createAndFill()));
        }
        let Je = ie.row.create(null, i.Fragment.from(Ie)), lt = [];
        for (let yt = b.height;yt < H; yt++)
          lt.push(Je);
        k.insert(k.mapping.slice(te).map(O + N.nodeSize - 2), lt);
      }
      return !!(ve || xe);
    }
    function dt(k, b, N, O, D, H, te, he) {
      if (te == 0 || te == b.height)
        return !1;
      let ie = !1;
      for (let ve = D;ve < H; ve++) {
        let xe = te * b.width + ve, Ie = b.map[xe];
        if (b.map[xe - b.width] == Ie) {
          ie = !0;
          let Je = N.nodeAt(Ie), { top: lt, left: yt } = b.findCell(Ie);
          k.setNodeMarkup(k.mapping.slice(he).map(Ie + O), null, {
            ...Je.attrs,
            rowspan: te - lt
          }), k.insert(k.mapping.slice(he).map(b.positionAt(te, yt, N)), Je.type.createAndFill({
            ...Je.attrs,
            rowspan: lt + Je.attrs.rowspan - te
          })), ve += Je.attrs.colspan - 1;
        }
      }
      return ie;
    }
    function xt(k, b, N, O, D, H, te, he) {
      if (te == 0 || te == b.width)
        return !1;
      let ie = !1;
      for (let ve = D;ve < H; ve++) {
        let xe = ve * b.width + te, Ie = b.map[xe];
        if (b.map[xe - 1] == Ie) {
          ie = !0;
          let Je = N.nodeAt(Ie), lt = b.colCount(Ie), yt = k.mapping.slice(he).map(Ie + O);
          k.setNodeMarkup(yt, null, me(Je.attrs, te - lt, Je.attrs.colspan - (te - lt))), k.insert(yt + Je.nodeSize, Je.type.createAndFill(me(Je.attrs, 0, te - lt))), ve += Je.attrs.rowspan - 1;
        }
      }
      return ie;
    }
    function ht(k, b, N, O, D) {
      let H = N ? k.doc.nodeAt(N - 1) : k.doc;
      if (!H)
        throw Error("No table found");
      let te = y.get(H), { top: he, left: ie } = O, ve = ie + D.width, xe = he + D.height, Ie = k.tr, Je = 0;
      function lt() {
        if (H = N ? Ie.doc.nodeAt(N - 1) : Ie.doc, !H)
          throw Error("No table found");
        te = y.get(H), Je = Ie.mapping.maps.length;
      }
      if (Ze(Ie, te, H, N, ve, xe, Je))
        lt();
      if (dt(Ie, te, H, N, ie, ve, he, Je))
        lt();
      if (dt(Ie, te, H, N, ie, ve, xe, Je))
        lt();
      if (xt(Ie, te, H, N, he, xe, ie, Je))
        lt();
      if (xt(Ie, te, H, N, he, xe, ve, Je))
        lt();
      for (let yt = he;yt < xe; yt++) {
        let Wt = te.positionAt(yt, ie, H), Ft = te.positionAt(yt, ve, H);
        Ie.replace(Ie.mapping.slice(Je).map(Wt + N), Ie.mapping.slice(Je).map(Ft + N), new i.Slice(D.rows[yt - he], 0, 0));
      }
      lt(), Ie.setSelection(new Ce(Ie.doc.resolve(N + te.positionAt(he, ie, H)), Ie.doc.resolve(N + te.positionAt(xe - 1, ve - 1, H)))), b(Ie);
    }
    let At = (0, h.keydownHandler)({
      ArrowLeft: wt("horiz", -1),
      ArrowRight: wt("horiz", 1),
      ArrowUp: wt("vert", -1),
      ArrowDown: wt("vert", 1),
      "Shift-ArrowLeft": $t("horiz", -1),
      "Shift-ArrowRight": $t("horiz", 1),
      "Shift-ArrowUp": $t("vert", -1),
      "Shift-ArrowDown": $t("vert", 1),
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
      return (N, O, D) => {
        if (!D)
          return !1;
        let H = N.selection;
        if (H instanceof Ce)
          return It(N, O, r.Selection.near(H.$headCell, b));
        if (k != "horiz" && !H.empty)
          return !1;
        let te = g(D, k, b);
        if (te == null)
          return !1;
        if (k == "horiz")
          return It(N, O, r.Selection.near(N.doc.resolve(H.head + b), b));
        else {
          let he = N.doc.resolve(te), ie = de(he, k, b), ve;
          if (ie)
            ve = r.Selection.near(ie, 1);
          else if (b < 0)
            ve = r.Selection.near(N.doc.resolve(he.before(-1)), -1);
          else
            ve = r.Selection.near(N.doc.resolve(he.after(-1)), 1);
          return It(N, O, ve);
        }
      };
    }
    function $t(k, b) {
      return (N, O, D) => {
        if (!D)
          return !1;
        let H = N.selection, te;
        if (H instanceof Ce)
          te = H;
        else {
          let ie = g(D, k, b);
          if (ie == null)
            return !1;
          te = new Ce(N.doc.resolve(ie));
        }
        let he = de(te.$headCell, k, b);
        if (!he)
          return !1;
        return It(N, O, new Ce(te.$anchorCell, he));
      };
    }
    function _(k, b) {
      let N = k.state.doc, O = ce(N.resolve(b));
      if (!O)
        return !1;
      return k.dispatch(k.state.tr.setSelection(new Ce(O))), !0;
    }
    function x(k, b, N) {
      if (!Ne(k.state))
        return !1;
      let O = P(N), D = k.state.selection;
      if (D instanceof Ce) {
        if (!O)
          O = {
            width: 1,
            height: 1,
            rows: [i.Fragment.from(We(F(k.state.schema).cell, N))]
          };
        let H = D.$anchorCell.node(-1), te = D.$anchorCell.start(-1), he = y.get(H).rectBetween(D.$anchorCell.pos - te, D.$headCell.pos - te);
        return O = Ye(O, he.right - he.left, he.bottom - he.top), ht(k.state, k.dispatch, te, he, O), !0;
      } else if (O) {
        let H = et(k.state), te = H.start(-1);
        return ht(k.state, k.dispatch, te, y.get(H.node(-1)).findCell(H.pos - te), O), !0;
      } else
        return !1;
    }
    function u(k, b) {
      var N;
      if (b.button != 0)
        return;
      if (b.ctrlKey || b.metaKey)
        return;
      let O = E(k, b.target), D;
      if (b.shiftKey && k.state.selection instanceof Ce)
        H(k.state.selection.$anchorCell, b), b.preventDefault();
      else if (b.shiftKey && O && (D = ce(k.state.selection.$anchor)) != null && ((N = z(k, b)) === null || N === void 0 ? void 0 : N.pos) != D.pos)
        H(D, b), b.preventDefault();
      else if (!O)
        return;
      function H(ie, ve) {
        let xe = z(k, ve), Ie = Q.getState(k.state) == null;
        if (!xe || !Oe(ie, xe))
          if (Ie)
            xe = ie;
          else
            return;
        let Je = new Ce(ie, xe);
        if (Ie || !k.state.selection.eq(Je)) {
          let lt = k.state.tr.setSelection(Je);
          if (Ie)
            lt.setMeta(Q, ie.pos);
          k.dispatch(lt);
        }
      }
      function te() {
        if (k.root.removeEventListener("mouseup", te), k.root.removeEventListener("dragstart", te), k.root.removeEventListener("mousemove", he), Q.getState(k.state) != null)
          k.dispatch(k.state.tr.setMeta(Q, -1));
      }
      function he(ie) {
        let ve = ie, xe = Q.getState(k.state), Ie;
        if (xe != null)
          Ie = k.state.doc.resolve(xe);
        else if (E(k, ve.target) != O) {
          if (Ie = z(k, b), !Ie)
            return te();
        }
        if (Ie)
          H(Ie, ve);
      }
      k.root.addEventListener("mouseup", te), k.root.addEventListener("dragstart", te), k.root.addEventListener("mousemove", he);
    }
    function g(k, b, N) {
      if (!(k.state.selection instanceof r.TextSelection))
        return null;
      let { $head: O } = k.state.selection;
      for (let D = O.depth - 1;D >= 0; D--) {
        let H = O.node(D);
        if ((N < 0 ? O.index(D) : O.indexAfter(D)) != (N < 0 ? 0 : H.childCount))
          return null;
        if (H.type.spec.tableRole == "cell" || H.type.spec.tableRole == "header_cell") {
          let te = O.before(D), he = b == "vert" ? N > 0 ? "down" : "up" : N > 0 ? "right" : "left";
          return k.endOfTextblock(he) ? te : null;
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
    function z(k, b) {
      let N = k.posAtCoords({
        left: b.clientX,
        top: b.clientY
      });
      if (!N)
        return null;
      let { inside: O, pos: D } = N;
      return O >= 0 && ce(k.state.doc.resolve(O)) || ce(k.state.doc.resolve(D));
    }
    var ee = class {
      constructor(k, b) {
        this.node = k, this.defaultCellMinWidth = b, this.dom = document.createElement("div"), this.dom.className = "tableWrapper", this.table = this.dom.appendChild(document.createElement("table")), this.table.style.setProperty("--default-cell-min-width", `${b}px`), this.colgroup = this.table.appendChild(document.createElement("colgroup")), ae(k, this.colgroup, this.table, b), this.contentDOM = this.table.appendChild(document.createElement("tbody"));
      }
      update(k) {
        if (k.type != this.node.type)
          return !1;
        return this.node = k, ae(k, this.colgroup, this.table, this.defaultCellMinWidth), !0;
      }
      ignoreMutation(k) {
        return k.type == "attributes" && (k.target == this.table || this.colgroup.contains(k.target));
      }
    };
    function ae(k, b, N, O, D, H) {
      let te = 0, he = !0, ie = b.firstChild, ve = k.firstChild;
      if (!ve)
        return;
      for (let Ie = 0, Je = 0;Ie < ve.childCount; Ie++) {
        let { colspan: lt, colwidth: yt } = ve.child(Ie).attrs;
        for (let Wt = 0;Wt < lt; Wt++, Je++) {
          let Ft = D == Je ? H : yt && yt[Wt], Xt = Ft ? Ft + "px" : "";
          if (te += Ft || O, !Ft)
            he = !1;
          if (!ie) {
            let gn = document.createElement("col");
            gn.style.width = Xt, b.appendChild(gn);
          } else {
            if (ie.style.width != Xt)
              ie.style.width = Xt;
            ie = ie.nextSibling;
          }
        }
      }
      while (ie) {
        var xe;
        let Ie = ie.nextSibling;
        (xe = ie.parentNode) === null || xe === void 0 || xe.removeChild(ie), ie = Ie;
      }
      if (he)
        N.style.width = te + "px", N.style.minWidth = "";
      else
        N.style.width = "", N.style.minWidth = te + "px";
    }
    let Ae = new r.PluginKey("tableColumnResizing");
    function je({ handleWidth: k = 5, cellMinWidth: b = 25, defaultCellMinWidth: N = 100, View: O = ee, lastColumnResizable: D = !0 } = {}) {
      let H = new r.Plugin({
        key: Ae,
        state: {
          init(te, he) {
            var ie;
            let ve = (ie = H.spec) === null || ie === void 0 || (ie = ie.props) === null || ie === void 0 ? void 0 : ie.nodeViews, xe = F(he.schema).table.name;
            if (O && ve)
              ve[xe] = (Ie, Je) => new O(Ie, N, Je);
            return new tt(-1, !1);
          },
          apply(te, he) {
            return he.apply(te);
          }
        },
        props: {
          attributes: (te) => {
            let he = Ae.getState(te);
            return he && he.activeHandle > -1 ? { class: "resize-cursor" } : {};
          },
          handleDOMEvents: {
            mousemove: (te, he) => {
              nt(te, he, k, D);
            },
            mouseleave: (te) => {
              pt(te);
            },
            mousedown: (te, he) => {
              Ot(te, he, b, N);
            }
          },
          decorations: (te) => {
            let he = Ae.getState(te);
            if (he && he.activeHandle > -1)
              return Ji(te, he.activeHandle);
          },
          nodeViews: {}
        }
      });
      return H;
    }
    var tt = class k {
      constructor(b, N) {
        this.activeHandle = b, this.dragging = N;
      }
      apply(b) {
        let N = this, O = b.getMeta(Ae);
        if (O && O.setHandle != null)
          return new k(O.setHandle, !1);
        if (O && O.setDragging !== void 0)
          return new k(N.activeHandle, O.setDragging);
        if (N.activeHandle > -1 && b.docChanged) {
          let D = b.mapping.map(N.activeHandle, -1);
          if (!ze(b.doc.resolve(D)))
            D = -1;
          return new k(D, N.dragging);
        }
        return N;
      }
    };
    function nt(k, b, N, O) {
      if (!k.editable)
        return;
      let D = Ae.getState(k.state);
      if (!D)
        return;
      if (!D.dragging) {
        let H = cn(b.target), te = -1;
        if (H) {
          let { left: he, right: ie } = H.getBoundingClientRect();
          if (b.clientX - he <= N)
            te = Pn(k, b, "left", N);
          else if (ie - b.clientX <= N)
            te = Pn(k, b, "right", N);
        }
        if (te != D.activeHandle) {
          if (!O && te !== -1) {
            let he = k.state.doc.resolve(te), ie = he.node(-1), ve = y.get(ie), xe = he.start(-1);
            if (ve.colCount(he.pos - xe) + he.nodeAfter.attrs.colspan - 1 == ve.width - 1)
              return;
          }
          Jr(k, te);
        }
      }
    }
    function pt(k) {
      if (!k.editable)
        return;
      let b = Ae.getState(k.state);
      if (b && b.activeHandle > -1 && !b.dragging)
        Jr(k, -1);
    }
    function Ot(k, b, N, O) {
      var D;
      if (!k.editable)
        return !1;
      let H = (D = k.dom.ownerDocument.defaultView) !== null && D !== void 0 ? D : window, te = Ae.getState(k.state);
      if (!te || te.activeHandle == -1 || te.dragging)
        return !1;
      let he = k.state.doc.nodeAt(te.activeHandle), ie = Gt(k, te.activeHandle, he.attrs);
      k.dispatch(k.state.tr.setMeta(Ae, { setDragging: {
        startX: b.clientX,
        startWidth: ie
      } }));
      function ve(Ie) {
        H.removeEventListener("mouseup", ve), H.removeEventListener("mousemove", xe);
        let Je = Ae.getState(k.state);
        if (Je === null || Je === void 0 ? void 0 : Je.dragging)
          Ki(k, Je.activeHandle, Qn(Je.dragging, Ie, N)), k.dispatch(k.state.tr.setMeta(Ae, { setDragging: null }));
      }
      function xe(Ie) {
        if (!Ie.which)
          return ve(Ie);
        let Je = Ae.getState(k.state);
        if (!Je)
          return;
        if (Je.dragging) {
          let lt = Qn(Je.dragging, Ie, N);
          xs(k, Je.activeHandle, lt, O);
        }
      }
      return xs(k, te.activeHandle, ie, O), H.addEventListener("mouseup", ve), H.addEventListener("mousemove", xe), b.preventDefault(), !0;
    }
    function Gt(k, b, { colspan: N, colwidth: O }) {
      let D = O && O[O.length - 1];
      if (D)
        return D;
      let H = k.domAtPos(b), te = H.node.childNodes[H.offset].offsetWidth, he = N;
      if (O) {
        for (let ie = 0;ie < N; ie++)
          if (O[ie])
            te -= O[ie], he--;
      }
      return te / he;
    }
    function cn(k) {
      while (k && k.nodeName != "TD" && k.nodeName != "TH")
        k = k.classList && k.classList.contains("ProseMirror") ? null : k.parentNode;
      return k;
    }
    function Pn(k, b, N, O) {
      let D = N == "right" ? -O : O, H = k.posAtCoords({
        left: b.clientX + D,
        top: b.clientY
      });
      if (!H)
        return -1;
      let { pos: te } = H, he = ce(k.state.doc.resolve(te));
      if (!he)
        return -1;
      if (N == "right")
        return he.pos;
      let ie = y.get(he.node(-1)), ve = he.start(-1), xe = ie.map.indexOf(he.pos - ve);
      return xe % ie.width == 0 ? -1 : ve + ie.map[xe - 1];
    }
    function Qn(k, b, N) {
      let O = b.clientX - k.startX;
      return Math.max(N, k.startWidth + O);
    }
    function Jr(k, b) {
      k.dispatch(k.state.tr.setMeta(Ae, { setHandle: b }));
    }
    function Ki(k, b, N) {
      let O = k.state.doc.resolve(b), D = O.node(-1), H = y.get(D), te = O.start(-1), he = H.colCount(O.pos - te) + O.nodeAfter.attrs.colspan - 1, ie = k.state.tr;
      for (let ve = 0;ve < H.height; ve++) {
        let xe = ve * H.width + he;
        if (ve && H.map[xe] == H.map[xe - H.width])
          continue;
        let Ie = H.map[xe], Je = D.nodeAt(Ie).attrs, lt = Je.colspan == 1 ? 0 : he - H.colCount(Ie);
        if (Je.colwidth && Je.colwidth[lt] == N)
          continue;
        let yt = Je.colwidth ? Je.colwidth.slice() : qi(Je.colspan);
        yt[lt] = N, ie.setNodeMarkup(te + Ie, null, {
          ...Je,
          colwidth: yt
        });
      }
      if (ie.docChanged)
        k.dispatch(ie);
    }
    function xs(k, b, N, O) {
      let D = k.state.doc.resolve(b), H = D.node(-1), te = D.start(-1), he = y.get(H).colCount(D.pos - te) + D.nodeAfter.attrs.colspan - 1, ie = k.domAtPos(D.start(-1)).node;
      while (ie && ie.nodeName != "TABLE")
        ie = ie.parentNode;
      if (!ie)
        return;
      ae(H, ie.firstChild, ie, O, he, N);
    }
    function qi(k) {
      return Array(k).fill(0);
    }
    function Ji(k, b) {
      let N = [], O = k.doc.resolve(b), D = O.node(-1);
      if (!D)
        return f.DecorationSet.empty;
      let H = y.get(D), te = O.start(-1), he = H.colCount(O.pos - te) + O.nodeAfter.attrs.colspan - 1;
      for (let ve = 0;ve < H.height; ve++) {
        let xe = he + ve * H.width;
        if ((he == H.width - 1 || H.map[xe] != H.map[xe + 1]) && (ve == 0 || H.map[xe] != H.map[xe - H.width])) {
          var ie;
          let Ie = H.map[xe], Je = te + Ie + D.nodeAt(Ie).nodeSize - 1, lt = document.createElement("div");
          if (lt.className = "column-resize-handle", (ie = Ae.getState(k)) === null || ie === void 0 ? void 0 : ie.dragging)
            N.push(f.Decoration.node(te + Ie, te + Ie + D.nodeAt(Ie).nodeSize, { class: "column-resize-dragging" }));
          N.push(f.Decoration.widget(Je, lt));
        }
      }
      return f.DecorationSet.create(k.doc, N);
    }
    function No({ allowTableNodeSelection: k = !1 } = {}) {
      return new r.Plugin({
        key: Q,
        state: {
          init() {
            return null;
          },
          apply(b, N) {
            let O = b.getMeta(Q);
            if (O != null)
              return O == -1 ? null : O;
            if (N == null || !b.docChanged)
              return N;
            let { deleted: D, pos: H } = b.mapping.mapResult(N);
            return D ? null : H;
          }
        },
        props: {
          decorations: Ue,
          handleDOMEvents: { mousedown: u },
          createSelectionBetween(b) {
            return Q.getState(b.state) != null ? b.state.selection : null;
          },
          handleTripleClick: _,
          handleKeyDown: At,
          handlePaste: x
        },
        appendTransaction(b, N, O) {
          return Me(O, Ke(O, N), k);
        }
      });
    }
    t.CellBookmark = rt, t.CellSelection = Ce, t.ResizeState = tt, t.TableMap = y, t.TableView = ee, t.__clipCells = Ye, t.__insertCells = ht, t.__pastedCells = P, t.addColSpan = be, t.addColumn = Et, t.addColumnAfter = Ee, t.addColumnBefore = De, t.addRow = bt, t.addRowAfter = Ct, t.addRowBefore = Bt, t.cellAround = ce, t.cellNear = $e, t.colCount = ke, t.columnIsHeader = Be, t.columnResizing = je, t.columnResizingPluginKey = Ae, t.deleteCellSelection = A, t.deleteColumn = Nt, t.deleteRow = jt, t.deleteTable = J, t.findCell = K, t.findCellPos = ne, t.findCellRange = se, t.findTable = re, t.fixTables = Ke, t.fixTablesKey = Re, t.goToNextCell = U, t.handlePaste = x, t.inSameTable = Oe, t.isInTable = Ne, t.mergeCells = Dt, t.moveCellForward = Ve, t.moveTableColumn = T, t.moveTableRow = M, t.nextCell = de, t.pointsAtCell = ze, t.removeColSpan = me, t.removeColumn = Xe, t.removeRow = Jt, t.rowIsHeader = kt, t.selectedRect = gt, t.selectionCell = et, t.setCellAttr = pn, t.splitCell = Rt, t.splitCellWithType = Ut, t.tableEditing = No, t.tableEditingKey = Q, t.tableNodeTypes = F, t.tableNodes = q, t.toggleHeader = Vn, t.toggleHeaderCell = Ln, t.toggleHeaderColumn = Hn, t.toggleHeaderRow = Yn, t.updateColumnsOnResize = ae;
  };
  var kf = Object.create(null), $n = (e) => {
    let t = kf[e];
    if (t)
      return t.exports;
    let n = Sn[e];
    if (!n)
      throw Error(`prosemirror: ${e} is not in the vendored closure`);
    let r = { exports: {} };
    return kf[e] = r, n.call(r.exports, r, r.exports, $n), r.exports;
  }, ct = {
    get model() {
      return $n("prosemirror-model");
    },
    get transform() {
      return $n("prosemirror-transform");
    },
    get state() {
      return $n("prosemirror-state");
    },
    get view() {
      return $n("prosemirror-view");
    },
    get history() {
      return $n("prosemirror-history");
    },
    get keymap() {
      return $n("prosemirror-keymap");
    },
    get commands() {
      return $n("prosemirror-commands");
    },
    get inputrules() {
      return $n("prosemirror-inputrules");
    },
    get gapcursor() {
      return $n("prosemirror-gapcursor");
    },
    get tables() {
      return $n("prosemirror-tables");
    }
  };

  ir();

  ir();
  nn();
  var { model: qg } = ct, xf = ["strong", "em", "strike", "code"], Jg = /^(?:https?|mailto):/i, Ug = /(?:^|\s)language-(\S+)/, Gg = /\s/, Xg = 32, Yg = ["iframe", "embed", "img", "svg", "video", "audio", "canvas", "template", "picture", "frame", "frameset", "math"], Qg = [...Yg.map((e) => ({ tag: e, ignore: !0 })), { tag: "br", closeParent: !0, getAttrs: (e) => e.closest("pre") ? !1 : null }], ts = (e, t) => {
    let n = Number.parseInt(e, 10);
    return Number.isFinite(n) ? n : t;
  }, Mf = (e, t) => {
    let n = 0;
    for (let r = e.parentElement;r; r = r.parentElement)
      if (r.matches(t))
        n++;
    return n;
  }, Cf = (e) => {
    let [t] = Ko([{ type: "item", ...e, level: 0, runs: [] }]);
    return { ordered: t.ordered, marker: t.marker, number: t.number, task: t.task, due: t.due, level: Number.isInteger(e.level) && e.level > 0 ? e.level : 0 };
  }, Zg = (e) => {
    let t = e.dataset;
    return Cf({ ordered: t.ordered === "true", marker: t.marker, number: ts(t.number, null), task: t.task, due: t.due, level: ts(t.level, 0) });
  }, ev = (e) => {
    let t = e.parentElement, n = !!t && t.nodeName === "OL", r = null;
    if (n) {
      let f = ts(e.getAttribute("value"), null), h = [...t.children].filter((d) => d.nodeName === "LI").indexOf(e);
      r = f ?? ts(t.getAttribute("start"), 1) + Math.max(0, h);
    }
    let i = [...e.querySelectorAll("input[type=checkbox]")].find((f) => f.closest("li") === e);
    return Cf({ ordered: n, marker: n ? "." : "-", number: r, task: i ? i.checked ? "done" : "open" : null, level: Mf(e, "ul, ol") - 1 });
  }, bf = (e) => Math.min(Xg, Math.max(1, ts(e.dataset.depth, Mf(e, "blockquote") + 1))), tv = /* @__PURE__ */ new Map([
    ["left", "left"],
    ["center", "center"],
    ["right", "right"],
    ["end", "right"],
    ["-webkit-left", "left"],
    ["-webkit-center", "center"],
    ["-webkit-right", "right"]
  ]), ml = (e) => tv.get(`${e.getAttribute("data-align") ?? (e.style.textAlign || e.getAttribute("align")) ?? ""}`.trim().toLowerCase()) ?? null, nv = (e) => Ko([{ type: "code", info: e, code: "" }])[0].info, wf = (e, t, n) => {
    if (typeof e !== "string" || !(Jg.test(e) || n && !URL.canParse(e)))
      return !1;
    return { href: e, title: t.getAttribute("title"), auto: n ? t.hasAttribute("data-auto") : t.textContent === e };
  }, es = (e) => ({ group: "block", ...e, attrs: { src: { default: null }, ...e.attrs } }), ai = (e) => es({ content: "text*", ...e }), Sf = (e, t) => ({
    content: "text*",
    tableRole: t,
    isolating: !0,
    attrs: { colspan: { default: 1 }, rowspan: { default: 1 }, colwidth: { default: null }, align: { default: null } },
    parseDOM: [{ tag: e, getAttrs: (n) => ({ colspan: 1, rowspan: 1, colwidth: null, align: ml(n) }) }],
    toDOM: (n) => [e, { "data-align": n.attrs.align }, 0]
  }), _t = new qg.Schema({
    nodes: {
      doc: { content: "block+", attrs: { eol: { default: `
` } } },
      paragraph: ai({
        parseDOM: [{ tag: "p" }, ...Qg],
        toDOM: () => ["p", 0]
      }),
      heading: ai({
        attrs: { level: { default: 1 } },
        parseDOM: [1, 2, 3, 4, 5, 6].map((e) => ({ tag: `h${e}`, attrs: { level: e } })),
        toDOM: (e) => [`h${e.attrs.level}`, 0]
      }),
      item: ai({
        attrs: { ordered: { default: !1 }, marker: { default: "-" }, number: { default: null }, task: { default: null }, due: { default: null }, level: { default: 0 } },
        parseDOM: [
          { tag: "div.pm-item", getAttrs: Zg },
          { tag: "li", getAttrs: ev },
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
      quote: ai({
        attrs: { depth: { default: 1 } },
        parseDOM: [
          { tag: "blockquote", getAttrs: (e) => ({ depth: bf(e) }) },
          { tag: "blockquote > p:first-of-type", skip: !0, priority: 60 },
          { tag: "blockquote > p", priority: 55, getAttrs: (e) => ({ depth: bf(e.parentElement) }) }
        ],
        toDOM: (e) => ["blockquote", { "data-depth": String(e.attrs.depth) }, 0]
      }),
      rule: es({ parseDOM: [{ tag: "hr" }], toDOM: () => ["hr"] }),
      code_block: es({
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
              let t = Ug.exec(e.querySelector("code")?.className || "");
              return { info: nv(e.dataset.info ?? (t ? t[1] : "")) };
            }
          }
        ],
        toDOM: (e) => ["pre", { "data-info": e.attrs.info || null }, ["code", 0]]
      }),
      table: es({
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
      table_header: Sf("th", "header_cell"),
      table_cell: Sf("td", "cell"),
      image: es({
        atom: !0,
        draggable: !1,
        attrs: { alt: { default: "" }, href: { default: "" }, title: { default: null } },
        parseDOM: [{ tag: "div.pm-image[data-image]", getAttrs: (e) => jr(e.getAttribute("data-image")) ? { href: e.getAttribute("data-image"), alt: "", title: null } : !1 }],
        toDOM: (e) => ["div", { class: "pm-image", "data-image": e.attrs.href }]
      }),
      text: { group: "inline" }
    },
    marks: {
      link: {
        attrs: { href: {}, title: { default: null }, auto: { default: !1 } },
        inclusive: !1,
        parseDOM: [
          { tag: "a[data-href]", getAttrs: (e) => wf(e.dataset.href, e, !0) },
          { tag: "a[href]", getAttrs: (e) => wf(e.getAttribute("href"), e, !1) }
        ],
        toDOM: (e) => ["a", { "data-href": e.attrs.href, title: e.attrs.title, "data-auto": e.attrs.auto ? "" : null }, 0]
      },
      strong: { parseDOM: [{ tag: "strong" }, { tag: "b", getAttrs: (e) => e.style.fontWeight !== "normal" && null }], toDOM: () => ["strong", 0] },
      em: { parseDOM: [{ tag: "em" }, { tag: "i" }], toDOM: () => ["em", 0] },
      strike: { parseDOM: [{ tag: "s" }, { tag: "del" }, { tag: "strike" }], toDOM: () => ["s", 0] },
      code: { code: !0, parseDOM: [{ tag: "code" }], toDOM: () => ["code", 0] }
    }
  }), Ef = { paragraph: [], heading: ["level"], item: ["ordered", "marker", "number", "task", "due", "level"], quote: ["depth"], rule: [], code: ["info"], image: ["alt", "href", "title"] }, Nf = (e) => {
    let t = xf.filter((n) => e.marks.includes(n)).map((n) => _t.marks[n].create());
    if (e.link)
      t.push(_t.marks.link.create({ href: e.link.href, title: e.link.title ?? null, auto: !!e.link.auto }));
    return _t.text(e.text, t);
  }, li = (e) => typeof e === "string" ? e : null, rv = (e) => _t.nodes.table.create({ src: li(e.src), delimiter: li(e.delimiter) }, e.rows.map((t, n) => _t.nodes.table_row.create({ src: li(t.src) }, t.cells.map((r, i) => _t.nodes[n ? "table_cell" : "table_header"].create({ align: e.align[i] ?? null }, r.map(Nf)))))), ov = (e) => {
    if (e.type === "table")
      return rv(e);
    let t = { src: li(e.src) };
    for (let n of Ef[e.type])
      t[n] = e[n];
    if (e.type === "rule" || e.type === "image")
      return _t.nodes[e.type].create(t);
    if (e.type === "code")
      return _t.nodes.code_block.create(t, e.code ? _t.text(e.code) : null);
    return _t.nodes[e.type].create(t, e.runs.map(Nf));
  }, ns = ({ blocks: e, eol: t = `
` }) => _t.nodes.doc.create({ eol: t }, (e.length ? e : [{ type: "paragraph", runs: [] }]).map(ov)), sv = (e) => {
    let t = e.marks.find((n) => n.type.name === "link");
    return {
      text: e.text,
      marks: xf.filter((n) => e.marks.some((r) => r.type.name === n)),
      link: t ? { href: t.attrs.href, title: t.attrs.title, auto: t.attrs.auto } : null
    };
  }, rs = (e) => {
    let t = [];
    return e.forEach((n) => t.push(sv(n))), t;
  }, iv = (e) => {
    let t = { type: "table", align: [], rows: [] };
    if (e.firstChild.forEach((n) => t.align.push(n.attrs.align)), e.forEach((n) => {
      let r = { cells: [] };
      if (n.forEach((i) => r.cells.push(rs(i))), typeof n.attrs.src === "string")
        r.src = n.attrs.src;
      t.rows.push(r);
    }), typeof e.attrs.delimiter === "string")
      t.delimiter = e.attrs.delimiter;
    if (typeof e.attrs.src === "string")
      t.src = e.attrs.src;
    return t;
  }, av = (e) => {
    if (e.type === _t.nodes.table)
      return iv(e);
    let t = { type: e.type.name === "code_block" ? "code" : e.type.name };
    for (let n of Ef[t.type])
      t[n] = e.attrs[n];
    if (t.type === "code")
      t.code = e.textContent;
    else if (t.type !== "rule" && t.type !== "image")
      t.runs = rs(e);
    if (typeof e.attrs.src === "string")
      t.src = e.attrs.src;
    return t;
  }, ss = (e) => {
    if (e.type !== _t.nodes.paragraph)
      return !1;
    let t = e.firstChild;
    return !t || Gg.test(t.text[0]) && Ia(rs(e));
  }, yo = (e) => e.depth ? e.after(1) : e.pos, ko = (e) => {
    let t = [];
    return e.forEach((n) => t.push(av(n))), Ko(t);
  }, Af = (e) => ({ blocks: ko(e.content), eol: e.attrs.eol });

  ir();

  var { paragraph: ui, table: gl, table_row: lv, table_header: vl, table_cell: fi } = _t.nodes, Tf = (e) => e.type === fi || e.type === vl, hr = (e) => Tf(e.parent) ? e.before() : -1;

  class is extends ct.state.TextSelection {
    replace(e, t = ct.model.Slice.empty) {
      let { $from: n, $to: r } = this, i = hr(n) < 0, f = hr(r) < 0, h = e.steps.length, d = i ? n.after(1) : n.before(1), p = f ? r.before(1) : r.after(1);
      if (f)
        e.delete(r.start(), r.pos);
      if (i || f)
        e.delete(d, p);
      else
        e.replace(d, p, t);
      if (i)
        e.delete(n.pos, n.end());
      let v = e.mapping.slice(h), y = i ? v.map(n.pos) : f ? v.map(r.start()) : v.map(p, 1);
      if ((i || f) && t.size) {
        let C = e.steps.length;
        e.replace(y, y, t), y = e.mapping.slice(C).map(y, 1);
      }
      e.setSelection(ct.state.Selection.near(e.doc.resolve(y), t.size ? -1 : 1));
    }
    replaceWith(e, t) {
      this.replace(e, new ct.model.Slice(ct.model.Fragment.from(t), 0, 0));
    }
  }
  var cv = (e) => {
    let t = e.selection;
    if (!(t instanceof ct.state.TextSelection) || t.empty || t instanceof is)
      return null;
    let { $anchor: n, $head: r } = t, i = hr(n), f = hr(r);
    if (i === f)
      return null;
    let { doc: h } = e;
    if (i >= 0 && f >= 0 && n.before(1) === r.before(1))
      return new ct.tables.CellSelection(h.resolve(i), h.resolve(f));
    let d = (p, v) => {
      if (hr(p) < 0)
        return p;
      let y = p.before(1);
      return h.resolve(v.pos < p.pos ? y + p.node(1).nodeSize - 3 : y + 3);
    };
    return new is(d(n, r), d(r, n));
  }, as = (e) => e.selection instanceof is, uv = (e) => {
    let t = e.selection;
    if (!(t instanceof ct.state.TextSelection) || t instanceof is)
      return -1;
    let n = hr(t.$head);
    return n >= 0 && hr(t.$anchor) === n ? n : -1;
  }, Cn = (e) => ct.tables.isInTable(e) && !as(e), Df = () => {
    let { tableEditing: e, fixTables: t } = ct.tables, n = e(), r = n.spec.appendTransaction, i = null;
    return [
      new ct.state.Plugin({
        appendTransaction: (f, h, d) => {
          let p = cv(d);
          return p ? d.tr.setSelection(p) : null;
        },
        props: {
          decorations(f) {
            let h = uv(f);
            if (h < 0)
              return i = null, null;
            if (i?.at !== h || i.doc !== f.doc) {
              let { Decoration: d, DecorationSet: p } = ct.view;
              i = { at: h, doc: f.doc, set: p.create(f.doc, [d.node(h, h + f.doc.nodeAt(h).nodeSize, { class: "notes-cell-active" })]) };
            }
            return i.set;
          },
          handleKeyDown: ct.keymap.keydownHandler({
            ArrowUp: Of(-1),
            ArrowDown: Of(1),
            "Shift-ArrowLeft": ci("horiz", -1),
            "Shift-ArrowRight": ci("horiz", 1),
            "Shift-ArrowUp": ci("vert", -1),
            "Shift-ArrowDown": ci("vert", 1)
          })
        }
      }),
      new ct.state.Plugin({ ...n.spec, appendTransaction: (f, h, d) => as(d) ? t(d, h) : r(f, h, d) })
    ];
  }, _f = (e, t, n, r) => {
    let { selection: i } = e;
    if (!(i instanceof ct.state.TextSelection))
      return -1;
    let f = hr(i.$head);
    if (f < 0 || hr(i.$anchor) !== f)
      return -1;
    return t.endOfTextblock(n === "vert" ? r > 0 ? "down" : "up" : r > 0 ? "right" : "left") ? f : -1;
  }, ci = (e, t) => (n, r, i) => {
    let { CellSelection: f, nextCell: h } = ct.tables, d = n.selection, p = null;
    if (d instanceof f)
      p = d.$anchorCell;
    else {
      let y = i ? _f(n, i, e, t) : -1;
      if (y < 0)
        return !1;
      p = n.doc.resolve(y);
    }
    let v = h(d instanceof f ? d.$headCell : p, e, t);
    if (v && r)
      r(n.tr.setSelection(new f(p, v)).scrollIntoView());
    return !0;
  }, Of = (e) => (t, n, r) => {
    let i = r && t.selection.empty ? _f(t, r, "vert", e) : -1;
    if (i < 0)
      return !1;
    if (!n)
      return !0;
    let { $head: f } = t.selection, h = ct.tables.nextCell(t.doc.resolve(i), "vert", e), d;
    if (h) {
      let p = h.pos + 1, v = p + h.nodeAfter.content.size, y = r.coordsAtPos(e > 0 ? p : v), C = r.posAtCoords({ left: r.coordsAtPos(f.pos).left, top: (y.top + y.bottom) / 2 });
      d = ct.state.TextSelection.create(t.doc, C && C.pos >= p && C.pos <= v ? C.pos : e > 0 ? p : v);
    } else {
      let { GapCursor: p } = ct.gapcursor, v = t.doc.resolve(e > 0 ? f.after(1) : f.before(1));
      d = p.valid(v) ? new p(v) : ct.state.Selection.near(v, e);
    }
    return n(t.tr.setSelection(d).scrollIntoView()), !0;
  }, Rf = (e, t, n, r) => {
    let { TextSelection: i } = ct.state, f = e.doc.nodeAt(t - 1), h = t + ct.tables.TableMap.get(f).positionAt(n, r, f);
    return e.setSelection(i.create(e.doc, h + 1));
  }, fv = (e, t) => {
    let { TextSelection: n } = ct.state, r = t.mapping.map(e.selection.$head.after(1)), i = t.doc.resolve(r).nodeAfter;
    if (!(i && i.type === ui))
      t.insert(r, ui.create());
    return t.setSelection(n.create(t.doc, r + 1));
  }, yl = (e) => (t, n) => {
    let { tables: r } = ct;
    if (!Cn(t))
      return !1;
    if (r.goToNextCell(e)(t, n) || e < 0)
      return !0;
    if (n) {
      let i = r.selectedRect(t), f = r.addRow(t.tr, i, i.map.height);
      n(Rf(f, i.tableStart, i.map.height, 0).scrollIntoView());
    }
    return !0;
  }, If = (e, t) => {
    let { tables: n } = ct;
    if (!Cn(e))
      return !1;
    if (!t)
      return !0;
    let r = n.selectedRect(e), { map: i, table: f, tableStart: h, top: d, left: p } = r, v = d === i.height - 1;
    if (v && d > 0 && f.child(d).textContent === "") {
      let C = e.tr;
      return n.removeRow(C, r, d), t(fv(e, C).scrollIntoView()), !0;
    }
    let y = v ? n.addRow(e.tr, r, i.height) : e.tr;
    return t(Rf(y, h, d + 1, p).scrollIntoView()), !0;
  }, Lf = (e, t) => {
    if (!Cn(e))
      return !1;
    if (t) {
      let { TextSelection: n } = ct.state, r = e.selection.$head.after(1), i = e.tr.insert(r, ui.create());
      t(i.setSelection(n.create(i.doc, r + 1)).scrollIntoView());
    }
    return !0;
  }, ls = (e) => (t) => {
    let { $cursor: n } = t.selection;
    if (!n || !Tf(n.parent))
      return !1;
    return e < 0 ? n.parentOffset === 0 : n.parentOffset === n.parent.content.size;
  }, cs = (e) => (t, n) => {
    let { $cursor: r } = t.selection;
    if (!r || r.depth !== 1 || r.parent.content.size === 0)
      return !1;
    if (r.parentOffset !== (e < 0 ? 0 : r.parent.content.size))
      return !1;
    let i = t.doc.resolve(e < 0 ? r.before(1) : r.after(1)), f = e < 0 ? i.nodeBefore : i.nodeAfter;
    if (!f || f.type !== gl)
      return !1;
    if (n)
      n(t.tr.setSelection(ct.state.Selection.findFrom(i, e, !0)).scrollIntoView());
    return !0;
  }, Pf = (e, t) => {
    if (Cn(e))
      return !1;
    if (t) {
      let { TextSelection: n } = ct.state, r = (p) => lv.create(null, [p.create(), p.create(), p.create()]), i = gl.create(null, [r(vl), r(fi), r(fi)]), { $cursor: f } = e.selection, h = e.tr, d;
      if (f && f.depth === 1 && f.parent.type === ui && f.parent.content.size === 0)
        d = f.before(1), h.replaceWith(d, d + f.parent.nodeSize, i);
      else
        d = yo(e.selection.$to), h.insert(d, i);
      t(h.setSelection(n.create(h.doc, d + 3)).scrollIntoView());
    }
    return !0;
  }, us = (e) => Cn(e) ? ct.tables.selectedRect(e) : null, dv = (e) => !!e && e.right - e.left < e.map.width, kl = (e) => {
    let t = us(e);
    if (!t)
      return null;
    let n = t.table.nodeAt(t.map.map[t.left]).attrs.align;
    for (let r = t.left + 1;r < t.right; r++)
      if (t.table.nodeAt(t.map.map[r]).attrs.align !== n)
        return null;
    return n;
  }, di = (e) => (t, n) => {
    let r = us(t);
    if (!r)
      return !1;
    if (n) {
      let i = kl(t) === e ? null : e, f = t.tr;
      for (let h = r.left;h < r.right; h++)
        for (let d = 0;d < r.map.height; d++) {
          let p = r.map.map[d * r.map.width + h];
          f.setNodeMarkup(r.tableStart + p, null, { ...r.table.nodeAt(p).attrs, align: i });
        }
      n(f);
    }
    return !0;
  }, zf = (e) => new ct.state.Plugin({
    appendTransaction(t, n, r) {
      if (!t.some((p) => p.docChanged && !p.getMeta(e)))
        return null;
      let i = n.doc.content.findDiffStart(r.doc.content);
      if (i === null)
        return null;
      let f = n.doc.content.findDiffEnd(r.doc.content), h = Math.max(i, f ? f.b : r.doc.content.size), d = null;
      return r.doc.nodesBetween(i, h, (p, v) => {
        if (p.type !== gl)
          return !1;
        let y = p.firstChild;
        return p.forEach((C, R, L) => {
          let B = L ? fi : vl;
          C.forEach((Y, ue, V) => {
            let q = V < y.childCount ? y.child(V).attrs.align : null;
            if (Y.type !== B || Y.attrs.align !== q)
              (d ||= r.tr).setNodeMarkup(v + 2 + R + ue, B, { ...Y.attrs, align: q });
          });
        }), !1;
      }), d;
    }
  }), Bf = (e, t) => !!us(e)?.top && ct.tables.addRowBefore(e, t), Ff = (e, t) => ct.tables.addRowAfter(e, t), $f = (e, t) => ct.tables.addColumnBefore(e, t), Vf = (e, t) => ct.tables.addColumnAfter(e, t), Hf = (e, t) => !!us(e)?.top && ct.tables.deleteRow(e, t), Wf = (e, t) => dv(us(e)) && ct.tables.deleteColumn(e, t), jf = (e, t) => ct.tables.deleteTable(e, t);

  var { paragraph: fn, heading: bo, item: bn, quote: wo, rule: wl, code_block: Nr, table: Uf, image: mi } = _t.nodes, bl = "notes-enter-rule", hv = /^(?:---|\*\*\*|___)$/, pv = (e) => {
    let [t] = Bn(e).blocks;
    return t.type === "code" && t.code === "" ? t.info : null;
  }, Sl = (e) => {
    let { $from: t, $to: n, empty: r } = e.selection, i = t.index(0), f = n.depth ? n.index(0) : Math.max(i, n.index(0) - 1);
    if (!r && n.depth && n.parentOffset === 0 && f > i)
      f--;
    let h = [], d = t.depth ? t.before(1) : t.pos;
    for (let p = i;p <= f && p < e.doc.childCount; p++) {
      let v = e.doc.child(p);
      h.push({ node: v, pos: d }), d += v.nodeSize;
    }
    return h;
  }, Gf = (e, t) => {
    let n = e.attrs;
    switch (t) {
      case "paragraph":
        return e.type === fn;
      case "h1":
      case "h2":
      case "h3":
        return e.type === bo && n.level === Number(t[1]);
      case "bullet":
        return e.type === bn && !n.ordered && n.task === null;
      case "ordered":
        return e.type === bn && n.ordered && n.task === null;
      case "task":
        return e.type === bn && n.task !== null;
      case "quote":
        return e.type === wo;
      default:
        return !1;
    }
  }, mv = (e) => e.type === bn ? e.attrs.level : 0, pi = (e, t) => ({ type: bn, attrs: { ordered: !1, marker: "-", number: null, task: null, level: mv(e), ...t } }), gv = (e, t, n) => {
    if (t === "paragraph")
      return { type: fn, attrs: {} };
    if (t[0] === "h")
      return { type: bo, attrs: { level: Number(t[1]) } };
    if (t === "bullet")
      return pi(e, {});
    if (t === "ordered")
      return pi(e, { ordered: !0, marker: ".", number: n });
    if (t === "task")
      return e.type === bn && e.attrs.task ? { type: bn, attrs: { ...e.attrs } } : pi(e, { task: "open" });
    return { type: wo, attrs: { depth: e.type === wo ? e.attrs.depth : 1 } };
  }, vv = (e, t) => t === "task" ? pi(e, {}) : { type: fn, attrs: {} }, xl = (e) => Sl(e).filter((t) => t.node.type !== Nr && t.node.type !== wl && t.node.type !== Uf && t.node.type !== mi), yv = (e, t, n) => e.type === t && Object.keys(n).every((r) => e.attrs[r] === n[r]), ds = (e, t) => {
    let n = xl(e);
    return n.length > 0 && n.every((r) => Gf(r.node, t));
  }, En = (e) => (t, n) => {
    let r = xl(t);
    if (!r.length)
      return !1;
    if (n) {
      let i = r.every((h) => Gf(h.node, e)), f = t.tr;
      if (r.forEach((h, d) => {
        let { type: p, attrs: v } = i ? vv(h.node, e) : gv(h.node, e, d + 1);
        if (!yv(h.node, p, v))
          f.setNodeMarkup(h.pos, p, { ...v, src: null });
      }), f.docChanged)
        n(f.scrollIntoView());
    }
    return !0;
  }, kv = ["h1", "h2", "h3"], gi = (e) => {
    let t = xl(e)[0];
    return t && t.node.type === bo ? t.node.attrs.level : 0;
  }, Ml = (e) => kv[gi(e)] || "paragraph", Xf = (e, t) => En(Ml(e))(e, t), pr = (e) => ct.commands.toggleMark(_t.marks[e], null, { removeWhenPresent: !1 }), hs = (e, t) => {
    let n = _t.marks[t], { empty: r, $from: i, ranges: f } = e.selection;
    if (r)
      return !!n.isInSet(e.storedMarks || i.marks());
    let h = !1, d = !1;
    for (let p of f)
      e.doc.nodesBetween(p.$from.pos, p.$to.pos, (v, y, C) => {
        if (d)
          return !1;
        if (!v.isText || !C.type.allowsMarkType(n))
          return !0;
        if (/^\s*$/.test(v.textBetween(Math.max(0, p.$from.pos - y), Math.min(v.nodeSize, p.$to.pos - y))))
          return !0;
        return h = !0, d = !n.isInSet(v.marks), !0;
      });
    return h && !d;
  }, Yf = (e) => {
    let t = [[]];
    for (let n of Sl(e))
      if (n.node.type === Uf || n.node.type === mi)
        t.push([]);
      else
        t[t.length - 1].push(n);
    return t.filter((n) => n.length);
  }, Qf = (e) => {
    let t = Yf(e).flat();
    return t.length > 0 && t.every((n) => n.node.type === Nr);
  }, Zf = (e, t) => {
    let n = Yf(e);
    if (!n.length)
      return !1;
    if (t) {
      let { TextSelection: r } = ct.state, i = n.flat().every((d) => d.node.type === Nr), f = e.tr, h = null;
      for (let d = n.length - 1;d >= 0; d--) {
        let p = n[d], v = p[0].pos, y = p[p.length - 1], C = y.pos + y.node.nodeSize;
        if (i) {
          let R = p.flatMap((L) => L.node.textContent.split(`
`));
          f.replaceWith(v, C, R.map((L) => fn.create(null, L ? _t.text(L) : null))), h = v + 1;
        } else {
          let R = p.map((L) => L.node.textContent).join(`
`);
          f.replaceWith(v, C, Nr.create({ info: "" }, R ? _t.text(R) : null)), h = v + 1 + R.length;
        }
      }
      f.setSelection(r.create(f.doc, h)), t(f.scrollIntoView());
    }
    return !0;
  }, ed = (e, t) => {
    if (t) {
      let { TextSelection: n } = ct.state, r = yo(e.selection.$to), i = e.tr.insert(r, [wl.create(), fn.create()]);
      i.setSelection(n.create(i.doc, r + 2)), t(i.scrollIntoView());
    }
    return !0;
  };
  var bv = "notes-images-end", td = (e, { at: t = null, sel: n = null, numberAt: r = null } = {}) => (i, f) => {
    if (!Array.isArray(e) || !e.length)
      return !1;
    if (!f)
      return !0;
    let { TextSelection: h, NodeSelection: d } = ct.state, p = i.tr, v = t === null ? null : yo(i.doc.resolve(t)), y = v;
    if (v === null) {
      if (n)
        p.setSelection(n);
      if (!p.selection.empty && !(p.selection instanceof d) && !(p.selection instanceof ct.tables.CellSelection))
        p.deleteSelection();
      let B = p.selection, Y = B.$from, ue = Y.parent;
      if (B instanceof d && Y.depth === 0)
        v = y = B.to;
      else if (Y.depth !== 1 || ue.type === Nr)
        v = y = yo(Y);
      else if (ue.type === fn && ue.content.size === 0)
        v = Y.before(1), y = Y.after(1);
      else if (Y.parentOffset === 0)
        v = y = Y.before(1);
      else if (Y.parentOffset === ue.content.size)
        v = y = Y.after(1);
      else {
        let V = ue.attrs, q = ue.type === bn ? { ...V, task: V.task ? "open" : null, due: null, number: V.ordered && r ? r(p.doc, Y.before(1)) + 1 : V.number } : V;
        p.split(Y.pos, 1, [{ type: ue.type, attrs: { ...q, src: null } }]), v = y = Y.pos + 1;
      }
    }
    let C = e.map((B) => mi.create({ href: B, alt: "", title: null }));
    p.replaceWith(v, y, C);
    let R = v + C.reduce((B, Y) => B + Y.nodeSize, 0);
    if (R === p.doc.content.size)
      p.insert(R, fn.create());
    let L = p.doc.nodeAt(R);
    return p.setSelection(L && L.isTextblock ? h.create(p.doc, R + 1) : d.create(p.doc, R - C[C.length - 1].nodeSize)), f(p.setMeta(bv, R).scrollIntoView()), !0;
  }, nd = (e) => e.selection instanceof ct.state.NodeSelection && e.selection.node.type === mi ? e.selection : null, wv = (e, t) => {
    let n = nd(e);
    if (!n)
      return !1;
    if (t) {
      let r = e.doc.nodeAt(n.to), i = r && r.type === fn && r.content.size === 0 ? e.tr : e.tr.insert(n.to, fn.create());
      i.setSelection(ct.state.TextSelection.create(i.doc, n.to + 1)), t(i.scrollIntoView());
    }
    return !0;
  }, Sv = (e, t) => {
    let n = nd(e);
    if (!n)
      return !1;
    let { Selection: r } = ct.state, i = r.findFrom(e.doc.resolve(n.to), 1, !0) || r.findFrom(e.doc.resolve(n.from), -1, !0);
    if (t && i)
      t(e.tr.setSelection(i));
    return !0;
  }, rd = (e) => {
    let { $cursor: t } = e.selection;
    if (!t || t.depth !== 1)
      return null;
    return { node: t.parent, pos: t.before(1), $cursor: t };
  }, Cl = (e) => {
    let { $from: t, $to: n, empty: r } = e.selection;
    if (t.depth !== 1 || !t.sameParent(n))
      return null;
    return { node: t.parent, pos: t.before(1), empty: r };
  }, fs = (e, t, n, r) => {
    let i = e.tr;
    if (!e.selection.empty)
      i.deleteSelection();
    let f = i.selection.from;
    if (i.split(f, 1, [{ type: n, attrs: { ...r, src: null } }]), t)
      t(i.scrollIntoView());
    return !0;
  }, xv = (e, t) => {
    let n = rd(e);
    if (!n || n.node.type !== fn || n.$cursor.parentOffset !== n.node.content.size)
      return !1;
    let r = n.node.textContent, i = pv(r);
    if (i === null && !hv.test(r))
      return !1;
    if (t) {
      let { TextSelection: f } = ct.state, h = e.tr;
      if (i !== null)
        h.replaceWith(n.pos, n.pos + n.node.nodeSize, Nr.create({ info: i })), h.setSelection(f.create(h.doc, n.pos + 1));
      else
        h.replaceWith(n.pos, n.pos + n.node.nodeSize, [wl.create(), fn.create()]), h.setSelection(f.create(h.doc, n.pos + 2));
      ct.history.closeHistory(h), t(h.setMeta(bl, !0).scrollIntoView());
    }
    return !0;
  }, od = () => new ct.state.Plugin({
    key: new ct.state.PluginKey(bl),
    state: { init: () => !1, apply: (e, t) => e.getMeta(bl) ? !0 : e.docChanged || e.selectionSet ? !1 : t }
  }), Mv = (e, t) => {
    let n = Cl(e);
    if (!n || n.node.type !== Nr)
      return !1;
    if (!t)
      return !0;
    let r = n.node.textContent;
    if (!r)
      return t(e.tr.setNodeMarkup(n.pos, fn, { src: null }).scrollIntoView()), !0;
    if (n.empty && e.selection.$from.parentOffset === n.node.content.size && r.endsWith(`
`)) {
      let { TextSelection: f } = ct.state, h = n.pos + n.node.nodeSize, d = e.tr.delete(h - 2, h - 1).insert(h - 1, fn.create());
      return d.setSelection(f.create(d.doc, h)), t(d.scrollIntoView()), !0;
    }
    return t(e.tr.insertText(`
`).scrollIntoView()), !0;
  }, Cv = (e) => (t, n) => {
    let r = Cl(t);
    if (!r || r.node.type !== bn)
      return !1;
    let i = r.node.attrs;
    if (r.empty && r.node.content.size === 0) {
      if (n)
        n(t.tr.setNodeMarkup(r.pos, i.level > 0 ? null : fn, i.level > 0 ? { ...i, level: i.level - 1, src: null } : { src: null }));
      return !0;
    }
    if (i.task && r.empty && t.selection.$from.parentOffset === 0) {
      if (n)
        n(t.tr.insert(r.pos, bn.create({ ...i, task: "open", due: null, number: i.ordered ? e(t.doc, r.pos) : null, src: null })).scrollIntoView());
      return !0;
    }
    return fs(t, n, bn, { ...i, task: i.task ? "open" : null, due: null, number: i.ordered ? e(t.doc, r.pos) + 1 : null });
  }, Ev = (e, t) => {
    let n = Cl(e);
    if (!n || n.node.type !== wo)
      return !1;
    if (n.empty && n.node.content.size === 0) {
      if (t)
        t(e.tr.setNodeMarkup(n.pos, fn, { src: null }));
      return !0;
    }
    return fs(e, t, wo, { depth: n.node.attrs.depth });
  }, Nv = (e, t) => {
    let { $from: n } = e.selection;
    if (n.depth !== 1 && !as(e))
      return !1;
    let r = n.parent;
    if (r.type === bo && n.parentOffset < r.content.size)
      return fs(e, t, bo, { level: r.attrs.level });
    return fs(e, t, fn, {});
  }, Av = (e, t) => {
    let { $from: n } = e.selection;
    if (n.depth !== 1 && !as(e))
      return !1;
    if (n.parent.type === Nr) {
      if (t)
        t(e.tr.insertText(`
`).scrollIntoView());
      return !0;
    }
    return fs(e, t, fn, {});
  }, Ov = (e, t) => {
    let n = rd(e);
    if (!n || n.$cursor.parentOffset !== 0 || n.node.type !== bn && n.node.type !== bo && n.node.type !== wo)
      return !1;
    if (t)
      t(e.tr.setNodeMarkup(n.pos, fn, { src: null }));
    return !0;
  }, Kf = (e) => (t, n) => {
    let { Selection: r, TextSelection: i } = ct.state, f = r.findFrom(t.doc.resolve(t.doc.content.size), -1, !0);
    if (!f)
      return !1;
    if (n)
      n(t.tr.setSelection(e ? i.between(t.selection.$anchor, f.$head) : f).scrollIntoView());
    return !0;
  }, qf = (e) => (t, n) => {
    let r = Sl(t).filter((i) => i.node.type === bn);
    if (!r.length)
      return !1;
    if (n) {
      let i = t.tr;
      for (let f of r) {
        let h = Math.max(0, f.node.attrs.level + e);
        if (h !== f.node.attrs.level)
          i.setNodeMarkup(f.pos, null, { ...f.node.attrs, level: h, src: null });
      }
      if (i.docChanged)
        n(i.scrollIntoView());
    }
    return !0;
  }, sd = (e) => new ct.state.Plugin({
    appendTransaction(t, n, r) {
      if (!t.some((L) => L.docChanged && !L.getMeta(e)))
        return null;
      let i = n.doc.content.findDiffStart(r.doc.content);
      if (i === null)
        return null;
      let f = n.doc.content.findDiffEnd(r.doc.content), h = f ? f.b : r.doc.content.size, d = r.doc, p = d.resolve(Math.min(i, d.content.size)), v = p.index(0), y = -1;
      for (let L = v - 1;L >= 0; L--) {
        let B = d.child(L);
        if (B.type === bn) {
          y = B.attrs.level;
          break;
        }
        if (!ss(B))
          break;
      }
      let C = p.posAtIndex(v, 0), R = null;
      for (let L = v;L < d.childCount; L++) {
        let B = d.child(L);
        if (B.type === bn) {
          let Y = Math.min(B.attrs.level, y + 1);
          if (Y !== B.attrs.level)
            (R ||= r.tr).setNodeMarkup(C, null, { ...B.attrs, level: Y, src: null });
          else if (C > h)
            break;
          y = Y;
        } else if (!ss(B)) {
          if (y = -1, C > h)
            break;
        }
        C += B.nodeSize;
      }
      return R;
    }
  }), Jf = (e, t) => {
    let n = !1, r = (f) => (h, d, p) => n && d && p && t() ? f(p.state, d, p) : f(h, d, p), i = ct.keymap.keydownHandler(Object.fromEntries(Object.entries(e).map(([f, h]) => [f, r(h)])));
    return new ct.state.Plugin({
      props: {
        handleKeyDown(f, h) {
          n = h.isTrusted;
          try {
            return i(f, h);
          } finally {
            n = !1;
          }
        }
      }
    });
  }, id = (e, t, n, r) => {
    let { chainCommands: i, baseKeymap: f } = ct.commands, { undo: h, redo: d } = ct.history, { undoInputRule: p } = ct.inputrules, v = (y, C) => n.getState(y) === !0 && h(y, C);
    return [
      Jf({
        "Mod-z": h,
        "Mod-y": d,
        "Mod-Shift-z": d,
        "Mod-b": pr("strong"),
        "Mod-i": pr("em"),
        "Mod-Shift-s": pr("strike"),
        "Mod-e": pr("code"),
        "Mod-Shift-0": En("paragraph"),
        "Mod-Shift-1": En("h1"),
        "Mod-Shift-2": En("h2"),
        "Mod-Shift-3": En("h3"),
        "Mod-Shift-7": En("ordered"),
        "Mod-Shift-8": En("bullet"),
        "Mod-Shift-9": En("task"),
        Enter: i(wv, If, xv, Mv, Cv(t), Ev, Nv),
        Escape: Sv,
        "Shift-Enter": i(Lf, Av),
        Backspace: i(p, v, Ov, ls(-1), cs(-1)),
        "Mod-Backspace": i(ls(-1), cs(-1)),
        Delete: i(ls(1), cs(1)),
        "Mod-Delete": i(ls(1), cs(1)),
        Tab: i(yl(1), qf(1)),
        "Shift-Tab": i(yl(-1), qf(-1)),
        "Mod-End": Kf(!1),
        "Mod-Shift-End": Kf(!0),
        ...e
      }, r),
      Jf(f, r)
    ];
  };

  ir();
  var { paragraph: Tv, heading: Dv, item: Nl, quote: _v, code_block: Al } = _t.nodes, Ol = { inCodeMark: !1 }, vi = (e, t) => new ct.inputrules.InputRule(e, (n, r, i, f) => {
    let h = n.doc.resolve(i);
    if (h.depth !== 1 || h.parent.type !== Tv)
      return null;
    let { type: d, attrs: p } = t(r);
    return n.tr.delete(i, f).setBlockType(i, i, d, { ...p, src: null });
  }, Ol), Rv = (e) => ({ type: Nl, attrs: { ordered: !1, marker: e, number: null, task: null, level: 0 } }), Iv = (e) => e === " " ? "open" : "done", ps = (e, t) => new ct.inputrules.InputRule(e, (n, r, i, f) => {
    let h = r[1], d = i + r[0].indexOf(h), p = n.tr;
    return p.delete(d + h.length, f), p.delete(i, d), p.addMark(i, i + h.length, _t.marks[t].create()), p.removeStoredMark(_t.marks[t]), p;
  }, Ol), ud = () => ct.inputrules.inputRules({
    rules: [
      vi(/^(#{1,6})\s$/, (e) => ({ type: Dv, attrs: { level: e[1].length } })),
      vi(/^([-*+])\s$/, (e) => Rv(e[1])),
      vi(/^(\d{1,9})([.)])\s$/, (e) => ({ type: Nl, attrs: { ordered: !0, marker: e[2], number: Number(e[1]), task: null, level: 0 } })),
      vi(/^>\s$/, () => ({ type: _v, attrs: { depth: 1 } })),
      new ct.inputrules.InputRule(/^\[([ xX])\]\s$/, (e, t, n, r) => {
        let i = e.doc.resolve(n), f = i.parent;
        if (i.depth !== 1 || f.type !== Nl || f.attrs.task !== null)
          return null;
        return e.tr.delete(n, r).setNodeMarkup(i.before(1), null, { ...f.attrs, task: Iv(t[1]), src: null });
      }, Ol),
      ps(/(?<![*\p{L}\p{N}])\*\*([^*\s](?:[^*]*[^*\s])?)\*\*$/u, "strong"),
      ps(/(?<![*\p{L}\p{N}])\*([^*\s](?:[^*]*[^*\s])?)\*$/u, "em"),
      ps(/(?<![_\p{L}\p{N}])_([^_\s](?:[^_]*[^_\s])?)_$/u, "em"),
      ps(/(?<![~\p{L}\p{N}])~~([^~\s](?:[^~]*[^~\s])?)~~$/u, "strike"),
      ps(/(?<![`\p{L}\p{N}])`([^`]+)`$/u, "code")
    ]
  }), fd = "notes-unlink", Tl = (e, t, n) => e.setMeta(fd, [t, n]), Lv = (e) => e.type === _t.marks.link && e.attrs.auto, yi = (e) => e && e.isText && e.marks.find(Lv) || null, ld = (e, t) => {
    let { ReplaceStep: n, ReplaceAroundStep: r } = ct.transform, i = [];
    return e.forEach((f, h) => {
      if (!f.docChanged || f.getMeta(t))
        return;
      f.steps.forEach((d, p) => {
        if (!(d instanceof n || d instanceof r))
          return;
        d.getMap().forEach((v, y, C, R) => {
          let L = f.mapping.slice(p + 1), B = L.map(C, -1), Y = L.map(R, 1);
          for (let ue of e.slice(h + 1))
            B = ue.mapping.map(B, -1), Y = ue.mapping.map(Y, 1);
          i.push([B, Y]);
        });
      });
    }), i;
  }, Pv = (e, t) => {
    let { ReplaceStep: n, ReplaceAroundStep: r } = ct.transform, i = [];
    return e.forEach((f, h) => {
      if (!f.docChanged || f.getMeta(t))
        return;
      f.steps.forEach((d, p) => {
        if (!(d instanceof n || d instanceof r))
          return;
        let v = f.docs[p], y = !1;
        if (d.to > d.from)
          v.nodesBetween(d.from, d.to, (B) => {
            if (yi(B))
              y = !0;
            return !y;
          });
        if (!y) {
          let B = v.resolve(d.from), Y = yi(B.nodeBefore), ue = yi(B.nodeAfter);
          y = !!Y && !!ue && Y.eq(ue);
        }
        if (!y)
          return;
        let C = f.mapping.slice(p), R = C.map(d.from, -1), L = C.map(d.to, 1);
        for (let B of e.slice(h + 1))
          R = B.mapping.map(R, -1), L = B.mapping.map(L, 1);
        i.push([R, L]);
      });
    }), i;
  }, zv = (e, t, n) => {
    let r = e.resolve(t);
    if (!r.parent.inlineContent)
      return null;
    let i = r.start(), f = [];
    r.parent.forEach((d, p) => {
      let v = yi(d), y = f[f.length - 1], C = i + p;
      if (v && y && y.to === C && y.mark.eq(v))
        y.to = C + d.nodeSize;
      else if (v)
        f.push({ from: C, to: C + d.nodeSize, mark: v });
    });
    let h = f.filter((d) => d.from <= n && d.to >= t);
    return h.length ? { from: h[0].from, to: h[h.length - 1].to } : null;
  }, cd = (e, t, n, r) => {
    let { link: i, code: f } = _t.marks;
    return e.nodesBetween(t, n, (h, d) => {
      if (!h.isTextblock)
        return !0;
      if (h.type === Al)
        return !1;
      for (let p of Yr(h.textContent)) {
        let v = d + 1 + p.start, y = d + 1 + p.end;
        if (!e.rangeHasMark(v, y, i) && !e.rangeHasMark(v, y, f))
          r.push({ from: v, to: y });
      }
      return !1;
    }), r;
  }, dd = "notes-leave", hd = (e) => e.setMeta(dd, !0), El = (e) => e.parent.inlineContent ? e.start() : -1, pd = (e) => {
    let t = new ct.state.PluginKey("notes-autolinks"), { link: n, code: r } = _t.marks, i = (h, d, p, v) => {
      let y = h.nodeAt(d);
      if (!y || !y.isTextblock || y.type === Al)
        return [];
      let C = y.content.size, R = [];
      for (let L of Yr(y.textContent)) {
        let B = d + 1 + L.start, Y = d + 1 + L.end;
        if (L.token === C && p <= Y && v >= B)
          R.push({ s: B, e: Y, href: L.href });
      }
      return R;
    }, f = (h, d, p, v) => !h.rangeHasMark(d, p, n) && !h.rangeHasMark(d, p, r) && !v.some((y) => y.from < p && y.to > d);
    return new ct.state.Plugin({
      key: t,
      state: {
        init: (h, d) => ({ stays: cd(d.doc, 0, d.doc.content.size, []), pending: [] }),
        apply(h, d, p, v) {
          let { stays: y, pending: C } = d;
          if (h.docChanged) {
            y = [];
            for (let L of d.stays) {
              let B = h.mapping.mapResult(L.from, 1), Y = h.mapping.mapResult(L.to, -1);
              if (B.pos < Y.pos && !(B.deletedAfter && Y.deletedBefore))
                y.push({ from: B.pos, to: Y.pos });
            }
            if (h.getMeta(e))
              h.steps.forEach((L, B) => L.getMap().forEach((Y, ue, V, q) => {
                let F = h.mapping.slice(B + 1);
                cd(v.doc, F.map(V, -1), F.map(q, 1), y);
              }));
            C = [];
            for (let L of d.pending) {
              let B = h.mapping.mapResult(L.from, 1), Y = h.mapping.mapResult(L.to, 1);
              if (B.pos < Y.pos && !(B.deletedAfter && Y.deletedBefore))
                C.push({ from: B.pos, to: Y.pos });
            }
            for (let [L, B] of ld([h], e))
              v.doc.nodesBetween(Math.max(0, L), Math.min(B, v.doc.content.size), (Y, ue) => {
                if (!Y.isTextblock)
                  return !0;
                for (let V of i(v.doc, ue, L, B))
                  if (f(v.doc, V.s, V.e, y) && !C.some((q) => q.from < V.e && q.to > V.s))
                    C.push({ from: V.s, to: V.e });
                return !1;
              });
          }
          let R = h.getMeta(fd);
          if (R)
            y = [...y, { from: R[0], to: R[1] }];
          if (C.length)
            C = C.filter((L) => {
              let B = v.doc.resolve(Math.min(L.from, v.doc.content.size)), Y = El(B);
              return Y > 0 && i(v.doc, Y - 1, L.from, L.to).some((ue) => f(v.doc, ue.s, ue.e, y));
            });
          return y === d.stays && C === d.pending ? d : { stays: y, pending: C };
        }
      },
      appendTransaction(h, d, p) {
        let v = ld(h, e), y = Pv(h, e), { stays: C, pending: R } = t.getState(p), L = h.some((ce) => ce.getMeta(dd)), B = L || h.some((ce) => ce.selectionSet && !ce.getMeta(e));
        if (!v.length && !y.length && !(B && R.length))
          return null;
        let Y = p.doc, ue = null, V = Y.content.size, q = (ce) => Math.max(0, Math.min(ce, V)), F = /* @__PURE__ */ new Set;
        for (let [ce, pe] of y) {
          let Ne = zv(Y, q(ce), q(pe));
          if (!Ne || F.has(Ne.from))
            continue;
          F.add(Ne.from);
          let et = Y.textBetween(Ne.from, Ne.to), $e = Yr(et), ze = $e.length === 1 ? $e[0] : null;
          if (ze && ze.start === 0 && ze.end === et.length && Y.rangeHasMark(Ne.from, Ne.to, n.create({ href: ze.href, title: null, auto: !0 })))
            continue;
          if ((ue ||= p.tr).removeMark(Ne.from, Ne.to, n), ze)
            ue.addMark(Ne.from + ze.start, Ne.from + ze.end, n.create({ href: ze.href, title: null, auto: !0 }));
        }
        let Q = /* @__PURE__ */ new Set;
        for (let [ce, pe] of v) {
          let Ne = q(ce), et = Math.max(Ne, q(pe));
          Y.nodesBetween(Ne, et, ($e, ze) => {
            if (!$e.isTextblock)
              return !0;
            if ($e.type === Al || Q.has(ze))
              return !1;
            Q.add(ze);
            for (let Ve of Yr($e.textContent)) {
              let Oe = ze + 1 + Ve.start, K = ze + 1 + Ve.end, ke = ze + 1 + Ve.token, de = v.some(([Be, Ce]) => Be <= ke && Ce > ke), me = v.some(([Be, Ce]) => Be <= Oe && Ce >= K);
              if (!de && !me)
                continue;
              let be = ue ? ue.doc : Y;
              if (be.rangeHasMark(Oe, K, n) || be.rangeHasMark(Oe, K, r) || C.some((Be) => Be.from < K && Be.to > Oe))
                continue;
              (ue ||= p.tr).addMark(Oe, K, n.create({ href: Ve.href, title: null, auto: !0 }));
            }
            return !1;
          });
        }
        if (B) {
          let ce = L ? -1 : El(p.selection.$head);
          for (let pe of R) {
            let Ne = El(Y.resolve(q(pe.from)));
            if (Ne < 0 || Ne === ce)
              continue;
            for (let et of i(Y, Ne - 1, pe.from, pe.to)) {
              let $e = ue ? ue.doc : Y;
              if (f($e, et.s, et.e, C))
                (ue ||= p.tr).addMark(et.s, et.e, n.create({ href: et.href, title: null, auto: !0 }));
            }
          }
        }
        return ue;
      }
    });
  };

  ir();
  var { item: wi, code_block: Fv, table: $v } = _t.nodes, ms = (e) => e.type !== wi && !ss(e), vd = (e, t, n, r) => {
    let i = [], f = 0;
    for (let h = 0;h < t; h++)
      f += e.child(h).nodeSize;
    for (let h = t;h < n; h++) {
      let d = e.child(h);
      if (d.type === wi) {
        let { level: p, ordered: v, marker: y, number: C } = d.attrs;
        if (i.length = Math.min(i.length, p + 1), v) {
          let R = i[p], L = R && R.marker === y ? R.next : C ?? 1;
          i[p] = { marker: y, next: L + 1 }, r(f, L);
        } else
          i[p] = void 0;
      } else if (ms(d))
        i.length = 0;
      f += d.nodeSize;
    }
  }, yd = (e, t) => {
    for (let n = Math.min(t, e.childCount - 1);n >= 0; n--)
      if (ms(e.child(n)))
        return n;
    return -1;
  }, Vv = (e, t) => {
    for (let n = Math.max(0, t);n < e.childCount; n++)
      if (ms(e.child(n)))
        return n;
    return e.childCount;
  }, Si = (e, t) => {
    let n = e.resolve(t).index(0), r = null;
    return vd(e, yd(e, n - 1) + 1, n + 1, (i, f) => {
      if (i === t)
        r = f;
    }), r ?? e.nodeAt(t)?.attrs.number ?? 1;
  }, Dl = (e, t, n) => {
    if (e.type === $v) {
      e.descendants((r, i) => {
        if (!r.isTextblock)
          return !0;
        return Dl(r, t + 1 + i, n), !1;
      });
      return;
    }
    if (!e.isTextblock || e.type === Fv)
      return;
    for (let r of Fo(rs(e)))
      n.push(ct.view.Decoration.inline(t + 1 + r.start, t + 1 + r.end, { class: "notes-tag" }));
    e.forEach((r, i) => {
      if (!r.isText || r.marks.some((f) => f.type === _t.marks.code || f.type === _t.marks.link && f.attrs.auto))
        return;
      for (let f of uo(r.text)) {
        let h = t + 1 + i + f.index;
        n.push(ct.view.Decoration.inline(h, h + f[0].length, {
          class: "notes-emoji",
          "data-emoji-art": ja(f[0])
        }));
      }
    });
  }, kd = (e, t, n) => ct.view.Decoration.node(e, e + t, { "data-n": String(n) }, { n }), md = (e, t, n, r) => vd(e, t, n, (i, f) => r.push(kd(i, e.nodeAt(i).nodeSize, f))), bd = (e, t, n) => {
    let r = t.content.findDiffStart(n.content);
    if (r === null)
      return null;
    let i = t.content.findDiffEnd(n.content), f = r, h = i ? i.b : n.content.size;
    e.mapping.maps.forEach((p, v) => p.forEach((y, C, R, L) => {
      let B = e.mapping.slice(v + 1);
      f = Math.min(f, B.map(R, -1)), h = Math.max(h, B.map(L, 1));
    }));
    let d = n.resolve(Math.min(f, n.content.size)).index(0);
    return { first: d, last: Math.max(d, n.resolve(Math.min(h, n.content.size)).index(0)) };
  }, bi = (e, t) => {
    let n = 0;
    for (let r = 0;r < t; r++)
      n += e.child(r).nodeSize;
    return n;
  }, Hv = ["level", "ordered", "marker", "number"], Wv = (e, t, { first: n, last: r }) => {
    if (e.childCount !== t.childCount)
      return !1;
    for (let i = n;i <= r && i < t.childCount; i++) {
      let f = e.child(i), h = t.child(i);
      if (f.type !== h.type || ms(f) !== ms(h))
        return !1;
      if (h.type === wi && Hv.some((d) => f.attrs[d] !== h.attrs[d]))
        return !1;
    }
    return !0;
  }, gd = (e, t, n) => e.find(t, t + n).find((r) => r.from === t && r.to === t + n) || null, jv = (e, t, n, r, { first: i, last: f }) => {
    let h = bi(r, i), d = bi(n, i), p = [];
    for (let v = i;v <= f && v < r.childCount; v++) {
      let y = n.child(v), C = r.child(v);
      if (C.type === wi && C.attrs.ordered && !gd(t, h, C.nodeSize)) {
        let R = gd(e, d, y.nodeSize);
        if (R)
          p.push(kd(h, C.nodeSize, R.spec.n));
      }
      d += y.nodeSize, h += C.nodeSize;
    }
    return p.length ? t.add(r, p) : t;
  }, ki = (e) => `${e.from}:${e.to}:${e.spec.n}`, Kv = () => new ct.state.Plugin({
    state: {
      init: (e, t) => {
        let n = [];
        return t.doc.forEach((r, i) => Dl(r, i, n)), ct.view.DecorationSet.create(t.doc, n);
      },
      apply(e, t, n, r) {
        if (!e.docChanged)
          return t;
        let i = r.doc, f = bd(e, n.doc, i);
        if (!f)
          return t;
        let h = t.map(e.mapping, i), d = bi(i, f.first), p = d, v = [];
        for (let y = f.first;y <= f.last && y < i.childCount; y++)
          Dl(i.child(y), p, v), p += i.child(y).nodeSize;
        return h.remove(h.find(d, p)).add(i, v);
      }
    },
    props: {
      decorations(e) {
        return this.getState(e);
      }
    }
  }), qv = () => new ct.state.Plugin({
    state: {
      init: (e, t) => {
        let n = [];
        return md(t.doc, 0, t.doc.childCount, n), ct.view.DecorationSet.create(t.doc, n);
      },
      apply(e, t, n, r) {
        if (!e.docChanged)
          return t;
        let i = r.doc, f = bd(e, n.doc, i);
        if (!f)
          return t;
        let h = t.map(e.mapping, i);
        if (Wv(n.doc, i, f))
          return jv(t, h, n.doc, i, f);
        let d = yd(i, f.first - 1) + 1, p = Vv(i, f.last + 1), v = bi(i, d), y = v;
        for (let V = d;V < p; V++)
          y += i.child(V).nodeSize;
        let C = [];
        md(i, d, p, C);
        let R = h.find(v, y).filter((V) => V.from >= v && V.from < y), L = new Set(C.map(ki)), B = new Set(R.map(ki)), Y = R.filter((V) => !L.has(ki(V))), ue = C.filter((V) => !B.has(ki(V)));
        return Y.length || ue.length ? h.remove(Y).add(i, ue) : h;
      }
    },
    props: {
      decorations(e) {
        return this.getState(e);
      }
    }
  }), _l = () => [Kv(), qv()];

  ir();
  var { paragraph: wd, table: Il, table_row: Mi, table_header: Uv, table_cell: Gv, code_block: Ed, image: Sd } = _t.nodes, Nd = ["caption", "center", "details", "dialog", "dir", "dt", "legend", "listing", "main", "menu", "nav", "optgroup", "option", "plaintext", "search", "summary", "xmp"], Xv = new RegExp(`<(?:table|${Nd.join("|")})\\b`, "i"), Ad = /* @__PURE__ */ new Set(["script", "style", "template", "noscript", "title", "head"]), Od = /^(?:address|article|aside|blockquote|br|dd|details|div|dl|dt|figcaption|figure|footer|h[1-6]|header|hr|li|main|nav|ol|p|pre|section|summary|table|td|th|tr|ul)$/, Yv = "http://www.w3.org/1999/xhtml", xd = 100, Rl = 50000, Ci = (e) => {
    let t = "", n = (r) => {
      for (let i of r.childNodes)
        if (i.nodeType === 3)
          t += i.data;
        else if (i.nodeType === 1 && !Ad.has(i.localName)) {
          let f = Od.test(i.localName);
          if (f)
            t += " ";
          if (n(i), f)
            t += " ";
        }
    };
    return n(e), t.replace(/\s+/g, " ").trim();
  }, Qv = (e) => {
    let t = e.ownerDocument;
    for (let n of e.querySelectorAll("table"))
      if (n.isConnected && e.contains(n))
        n.replaceWith(t.createTextNode(` ${Ci(n)} `));
    for (let n of [...e.querySelectorAll("*")].reverse())
      if (Ad.has(n.localName))
        n.remove();
      else if (Od.test(n.localName))
        n.replaceWith(" ", ...n.childNodes, " ");
  }, Zv = /* @__PURE__ */ new Set(["inherit", "unset", "revert", "revert-layer", "match-parent"]), Md = (e, t) => {
    for (let n = e;; n = n.parentElement) {
      let r = n.style.textAlign;
      if (n.hasAttribute("data-align") || (r ? !Zv.has(r) : n.hasAttribute("align")))
        return ml(n);
      if (n === t)
        return null;
    }
  }, ey = (e, t, n, r) => {
    let i = [];
    for (let f = 0;f < n; f++) {
      let h = /* @__PURE__ */ new Set;
      e.forEach((p, v) => {
        if (v !== t && p[f] && Ci(p[f]))
          h.add(Md(p[f], r));
      });
      let d = e[t][f];
      i.push(h.size > 1 ? null : h.size ? [...h][0] : d ? Md(d, r) : null);
    }
    return i;
  }, Cd = (e, t) => {
    if (e.length > Rl)
      return null;
    let n = Array(e.length), r = e.length;
    for (let d = e.length - 1;d >= 0; d--) {
      if (d === e.length - 1 || e[d].parentElement !== e[d + 1].parentElement)
        r = d + 1;
      n[d] = r;
    }
    let i = e.map(() => []), f = 0, h = 0;
    for (let d = 0;d < e.length; d++) {
      let p = 0, v = n[d] - d;
      for (let y of e[d].cells) {
        while (i[d][p] !== void 0)
          p++;
        let C = t ? Math.min(xd, Math.max(1, y.colSpan || 1)) : 1, R = t ? Math.min(xd, v, y.rowSpan === 0 ? v : Math.max(1, y.rowSpan || 1)) : 1;
        if (f = Math.max(f, p + C), h += C * R, e.length * Math.max(1, f) > Rl || h > Rl)
          return null;
        for (let L = 0;L < R; L++)
          for (let B = 0;B < C; B++)
            i[d + L][p + B] = L || B ? null : y;
        p += C;
      }
    }
    return i;
  }, ty = (e) => {
    let t = e.ownerDocument, n = e.caption ? Ci(e.caption) : "";
    if (n) {
      let C = t.createElement("p");
      C.textContent = n, e.before(C);
    }
    let r = [...e.rows];
    if (!r.length) {
      e.remove();
      return;
    }
    let i = Cd(r, !0) ?? Cd(r, !1);
    if (!i) {
      let C = t.createDocumentFragment();
      for (let R of r) {
        let L = Ci(R);
        if (!L)
          continue;
        let B = t.createElement("p");
        B.textContent = L, C.appendChild(B);
      }
      e.replaceWith(C);
      return;
    }
    let f = 1;
    for (let C = 0;C < i.length; C++)
      if (i[C].length > f)
        f = i[C].length;
    let h = r.indexOf(e.tHead?.rows[0] ?? r.find((C) => C.cells.length && [...C.cells].every((R) => R.localName === "th")) ?? r[0]), d = [h, ...r.keys()].filter((C, R) => !R || C !== h), p = ey(i, h, f, e), v = t.createElement("table"), y = v.appendChild(t.createElement("tbody"));
    for (let C of d) {
      let R = y.appendChild(t.createElement("tr"));
      for (let L = 0;L < f; L++) {
        let B = i[C][L] || null, Y = R.appendChild(t.createElement(C === h ? "th" : "td"));
        if (p[L])
          Y.setAttribute("data-align", p[L]);
        if (!B)
          continue;
        Qv(B), Y.append(...B.childNodes);
      }
    }
    e.replaceWith(v);
  }, ny = (e) => {
    let t = new DOMParser().parseFromString(e, "text/html");
    for (let n of [...t.body.querySelectorAll("table")].filter((r) => r.namespaceURI === Yv && !r.parentElement.closest("table")))
      ty(n);
    for (let n of t.body.querySelectorAll(Nd.join(","))) {
      let r = t.createElement("div");
      r.append(...n.childNodes), n.replaceWith(r);
    }
    return t.body.innerHTML;
  }, xi = (e) => e.type === Gv || e.type === Uv, ry = (e) => {
    let t = [];
    return e.descendants((n) => {
      if (!n.isTextblock)
        return !0;
      if (n.content.size) {
        if (t.length)
          t.push(_t.text(" "));
        if (n.type === Ed)
          t.push(_t.text(n.textContent.replace(/\r\n?|\n/g, " ")));
        else
          n.forEach((r) => t.push(r));
      }
      return !1;
    }), ct.model.Fragment.fromArray(t);
  }, oy = (e) => Il.create(null, e.firstChild.type === Mi ? e : Mi.create(null, e)), Td = (e) => {
    let { Slice: t } = ct.model, n = () => e().state.doc.attrs.eol, r = /* @__PURE__ */ new WeakSet, i = null;
    return {
      handleDOMEvents: {
        drop(f, h) {
          return i = f.posAtCoords({ left: h.clientX, top: h.clientY }) || !1, queueMicrotask(() => {
            i = null;
          }), !1;
        }
      },
      transformPastedHTML: (f) => Xv.test(f) ? ny(f) : f,
      clipboardTextParser(f) {
        let h = n(), d = t.maxOpen(ns(Bn(f.replace(/\r\n?|\n/g, h))).content);
        return r.add(d), d;
      },
      transformPasted(f) {
        let h = f.content.firstChild;
        if (!h || !h.isBlock)
          return f;
        let d = e(), p = r.has(f) ? f.content : ns({ blocks: ko(f.content), eol: d.state.doc.attrs.eol }).content, v = !1;
        if (i !== null) {
          if (i && i.pos >= 0 && i.pos <= d.state.doc.content.size)
            v = xi(d.state.doc.resolve(i.pos).parent);
        } else {
          let { $from: C, $to: R } = d.state.selection;
          v = xi(C.parent) && C.sameParent(R);
        }
        if (v && (i !== null || !(p.childCount === 1 && p.firstChild.type === Il)))
          return new t(ry(p), 0, 0);
        let y = p.firstChild.type === wd ? f.openStart : 0;
        return p === f.content && y === f.openStart ? f : new t(p, y, f.openEnd);
      },
      handleDrop: (f, h, d, p) => (i = null, !p && d.content.size === 0),
      clipboardTextSerializer(f) {
        let h = n(), { content: d, openStart: p, openEnd: v } = f;
        if (d.childCount > 1) {
          let C = [];
          if (d.forEach((R) => {
            if (R.type !== Sd)
              C.push(R);
          }), C.length < d.childCount)
            d = ct.model.Fragment.fromArray(C);
        } else if (d.firstChild && d.firstChild.type === Sd)
          return "";
        while (d.childCount === 1 && p > 0 && v > 0 && (d.firstChild.type === Il || d.firstChild.type === Mi))
          d = d.firstChild.content, p--, v--;
        let y = d.childCount === 1 ? d.firstChild : null;
        if (y && y.isTextblock && (p > 0 && v > 0 || xi(y))) {
          if (y.type === Ed)
            return y.textContent;
          return Sr(ko(ct.model.Fragment.from(wd.create(null, y.content))), { eol: h });
        }
        if (d.firstChild && (d.firstChild.type === Mi || xi(d.firstChild)))
          return Sr(ko(ct.model.Fragment.from(oy(d))), { eol: h });
        return Sr(ko(d), { eol: h });
      }
    };
  };

  nn();
  var mr = "notes-own", So = (e) => ns(Bn(e)), zd = (e) => {
    let t = [];
    return e.forEach((n) => {
      if (n.type === _t.nodes.image)
        t.push(n.attrs.href);
    }), t;
  }, iy = (e) => {
    let { blocks: t, eol: n } = Af(e);
    return Sr(t, { eol: n });
  }, Bd = ["src", "delimiter"], zl = (e, t) => e.type === t.type && Object.keys(e.attrs).every((n) => Bd.includes(n) || e.attrs[n] === t.attrs[n]) && (e.inlineContent || e.isLeaf ? e.content.eq(t.content) : e.childCount === t.childCount && e.content.content.every((n, r) => zl(n, t.child(r)))), Bl = (e, t, n, r) => {
    for (let f of Bd)
      if (Object.hasOwn(e.attrs, f) && e.attrs[f] !== t.attrs[f])
        r.push({ pos: n, k: f, val: t.attrs[f] });
    if (e.inlineContent || e.isLeaf)
      return;
    let i = n + 1;
    for (let f = 0;f < e.childCount; f++) {
      let h = e.child(f);
      Bl(h, t.child(f), i, r), i += h.nodeSize;
    }
  }, Dd = (e) => !!e && (e.type.spec.tableRole === "cell" || e.type.spec.tableRole === "header_cell"), ay = (e) => e.childCount === 1 && e.firstChild.type === _t.nodes.paragraph && e.firstChild.content.size === 0, _d = (e, t, n) => e.type === _t.nodes.item && !!e.attrs.task && (n ? e.textContent === t : e.textContent.startsWith(t)), Ll = (e) => {
    let t = [], n = 0;
    return e.forEach((r) => {
      t.push(n), n += r.nodeSize;
    }), t;
  }, Rd = (e, t) => {
    let n = 0, r = e.length - 1;
    while (n < r) {
      let i = n + r + 1 >> 1;
      if (e[i] <= t)
        n = i;
      else
        r = i - 1;
    }
    return [n, t - e[n]];
  }, ly = 2166136261, cy = 16777619, Pl = (e, t) => {
    for (let n = 0;n < t.length; n++)
      e = Math.imul(e ^ t.charCodeAt(n), cy);
    return e;
  }, Fd = (e, t) => {
    if (e = Pl(e, `${t.type.name}\x00${t.nodeSize}\x00${t.childCount}\x00`), t.isText)
      return Pl(e, `${t.text}\x02`);
    for (let n = 0;n < t.childCount; n++)
      e = Fd(e, t.child(n));
    return Pl(e, "\x01");
  }, Id = (e, t) => {
    let n = ly;
    for (let r = 0;r <= t && r < e.childCount; r++)
      n = Fd(n, e.child(r));
    return n >>> 0;
  }, Ld = (e, t) => {
    for (let n = 0;n < e.childCount; n++)
      if (e.child(n).textContent === t)
        return n;
    return -1;
  }, Pd = (e, t) => e.getBoundingClientRect().top - t.getBoundingClientRect().top + t.scrollTop, $d = (e) => {
    let t = e.input.hideSelectionGuard;
    if (e.destroy(), t)
      e.dom.ownerDocument.removeEventListener("selectionchange", t);
  }, Vd = (e, t) => {
    let { EditorView: n, Decoration: r, DecorationSet: i } = ct.view, { EditorState: f, Plugin: h, Selection: d, TextSelection: p, NodeSelection: v } = ct.state, { history: y } = ct.history, { gapCursor: C } = ct.gapcursor, R = new h({
      props: {
        decorations: (G) => ay(G.doc) ? i.create(G.doc, [r.node(0, G.doc.firstChild.nodeSize, { class: "notes-empty", "data-placeholder": t.placeholder })]) : null
      }
    }), L = (G) => G.depth ? G.before(1) : -1, B = (G, Se, Me) => {
      let Re = [];
      for (let He of Se === Me ? [Se] : [Se, Me])
        if (He >= 0)
          Re.push(r.node(He, He + G.doc.nodeAt(He).nodeSize, { class: "notes-caret" }));
      return { a: Se, b: Me, set: i.create(G.doc, Re) };
    }, Y = new h({
      state: {
        init: (G, Se) => B(Se, L(Se.selection.$from), L(Se.selection.$to)),
        apply(G, Se, Me, Re) {
          if (!G.docChanged && !G.selectionSet)
            return Se;
          let He = L(Re.selection.$from), Ke = L(Re.selection.$to);
          return !G.docChanged && He === Se.a && Ke === Se.b ? Se : B(Re, He, Ke);
        }
      },
      props: {
        decorations(G) {
          return this.getState(G).set;
        }
      }
    }), ue = od(), V = [
      ud(),
      ...Df(),
      ...id(t.keys, Si, ue, () => be()),
      ue,
      pd(mr),
      sd(mr),
      zf(mr),
      ..._l(),
      y(),
      C(),
      R,
      Y,
      ...t.plugins
    ], q = (G, Se) => f.create({ doc: G, plugins: V, selection: Se ? d.atEnd(G) : d.atStart(G) }), F = Go(t.scroller), Q = [], ce = null, pe = null, Ne = (G, Se) => {
      for (let Me of Se) {
        let Re = Me.mapResult(G, -1);
        if (Re.deletedAcross)
          return null;
        G = Re.pos;
      }
      return G;
    }, et = (G, Se) => G.resolve(Se).index(0), $e = () => ({ doc: K.state.doc, at: Q.length, follow: pe }), ze = (G) => {
      Q = Q.slice(G.at), ce = { doc: G.doc, followed: G.follow === null ? null : et(G.doc, G.follow) };
    }, Ve = !0, Oe = Td(() => K), K = new n({ mount: e }, {
      state: q(So(""), !1),
      editable: () => Ve,
      attributes: { class: "notes-text", spellcheck: "true" },
      nodeViews: cl(() => be(), t.due, F, t.pictureActions),
      ...Oe,
      ...t.props,
      dispatchTransaction(G) {
        if (!Ve && G.docChanged && !G.getMeta(mr))
          return;
        let Se = K.state.doc, { state: Me, transactions: Re } = K.state.applyTransaction(G);
        if (!Ve && Me.doc !== Se && !G.getMeta(mr))
          return;
        if (K.updateState(Me), Me.doc !== Se) {
          for (let He of Re) {
            if (!He.docChanged)
              continue;
            if (Q.push(...He.mapping.maps), pe !== null)
              pe = Ne(pe, He.mapping.maps);
          }
          if (!G.getMeta(mr))
            t.edited();
        }
        t.changed();
      },
      handleDOMEvents: {
        ...Oe.handleDOMEvents,
        ...t.props && t.props.handleDOMEvents,
        focus: (G) => {
          if (!G.input.mouseDown)
            return !1;
          if (G.input.lastFocus = Date.now(), !G.focused)
            G.domObserver.stop(), G.dom.classList.add("ProseMirror-focused"), G.domObserver.start(), G.focused = !0;
          return !0;
        },
        blur: () => (Be(), t.blurred(), !1),
        input: () => !1
      }
    }), ke = () => {
      if (!K.hasFocus() || K.composing)
        return null;
      let G = K.domSelectionRange();
      if (!G.anchorNode || !G.focusNode || !K.dom.contains(G.anchorNode) || !K.dom.contains(G.focusNode))
        return null;
      try {
        let { doc: Se } = K.state;
        return p.between(Se.resolve(K.posAtDOM(G.anchorNode, G.anchorOffset)), Se.resolve(K.posAtDOM(G.focusNode, G.focusOffset)));
      } catch (Se) {
        return null;
      }
    };
    ce = { doc: K.state.doc, followed: null };
    let de = (G, Se) => {
      let Me = 0;
      for (let Re = 0;Re < Se; Re++)
        Me += G.child(Re).nodeSize;
      return Me;
    }, me = (G, Se) => {
      let Me = ce.doc;
      if (!(Number.isInteger(G) && G >= 0 && G < Me.childCount) || !_d(Me.child(G), Se, !1))
        return;
      let Re = Ne(de(Me, G) + 1, Q);
      return Re === null ? null : et(K.state.doc, Re);
    }, be = () => {
      if (!(K.state.selection instanceof p))
        return !1;
      let G = ke();
      if (!G || G.eq(K.state.selection))
        return !1;
      return K.dispatch(K.state.tr.setSelection(G)), !0;
    }, Be = () => {
      if (!K.isDestroyed)
        K.dispatch(hd(K.state.tr));
    };
    return {
      view: K,
      reveal: (G, Se, Me, { scrollOnly: Re = !1 } = {}) => {
        let { doc: He } = K.state, Ke = (ge, X) => _d(He.child(ge), Se, X), ot = -1;
        for (let ge of [!0, !1]) {
          if (ot < 0 && G < He.childCount && Ke(G, ge))
            ot = G;
          for (let X = 0;ot < 0 && X < He.childCount; X++)
            if (Ke(X, ge))
              ot = X;
        }
        if (ot < 0)
          return !1;
        let ye = Ll(He)[ot];
        if (!Re) {
          if (K.dispatch(K.state.tr.setSelection(p.create(He, ye + He.child(ot).nodeSize - 1)).setMeta(mr, !0).setMeta("addToHistory", !1)), K.focus(), pe = ye + 1, !Q.length)
            ce.followed = ot;
        }
        let Fe = K.nodeDOM(ye);
        if (Me.scrollTop = Pd(Fe, Me) - (Me.clientHeight - Fe.offsetHeight) / 2, !Re)
          Fe.classList.remove("notes-flash"), Fe.offsetWidth, Fe.classList.add("notes-flash"), Fe.addEventListener("animationend", () => Fe.classList.remove("notes-flash"), { once: !0 });
        return !0;
      },
      load(G, { atEnd: Se = !1, focus: Me = !1, doc: Re = null } = {}) {
        if (K.updateState(q(Re || So(G), Se)), Q = [], pe = null, ce = { doc: K.state.doc, followed: null }, Me)
          K.focus();
        t.changed();
      },
      text: () => iy(K.state.doc),
      refresh(G) {
        let Se = K.state.doc, Me = So(G), Re = 0;
        while (Re < Se.childCount && Re < Me.childCount && zl(Se.child(Re), Me.child(Re)))
          Re++;
        let He = Se.childCount, Ke = Me.childCount;
        while (He > Re && Ke > Re && zl(Se.child(He - 1), Me.child(Ke - 1)))
          He--, Ke--;
        let ot = [], ye = 0;
        for (let Z = 0;Z < Re; Z++) {
          let j = Se.child(Z);
          Bl(j, Me.child(Z), ye, ot), ye += j.nodeSize;
        }
        let Fe = ye;
        for (let Z = Re;Z < He; Z++)
          Fe += Se.child(Z).nodeSize;
        let ge = Fe;
        for (let Z = He, j = Ke;Z < Se.childCount; Z++, j++) {
          let oe = Se.child(Z);
          Bl(oe, Me.child(j), ge, ot), ge += oe.nodeSize;
        }
        let X = Se.attrs.eol !== Me.attrs.eol, re = Re !== He || Re !== Ke;
        if (!re && !X && !ot.length)
          return !1;
        let se = K.state.tr, ne = K.state.selection instanceof p ? ke() : null;
        if (ne)
          se.setSelection(ne);
        for (let Z of ot)
          se.setNodeAttribute(Z.pos, Z.k, Z.val);
        if (re) {
          let Z = [];
          for (let j = Re;j < Ke; j++)
            Z.push(Me.child(j));
          se.replaceWith(ye, Fe, Z);
        }
        if (X)
          se.setDocAttribute("eol", Me.attrs.eol);
        return K.dispatch(se.setMeta(mr, !0).setMeta("addToHistory", !1)), !0;
      },
      sync: be,
      leave: Be,
      mark: (G) => {
        let { doc: Se, selection: Me } = K.state, Re = Ll(Se), He = Me instanceof ct.tables.CellSelection ? "cells" : Me instanceof v ? "node" : "text", Ke = Rd(Re, He === "cells" ? Me.$anchorCell.pos : Me.anchor), ot = Rd(Re, He === "cells" ? Me.$headCell.pos : Me.head), ye = G.getBoundingClientRect(), Fe = 0, ge = Re.length - 1;
        while (Fe < ge) {
          let se = Fe + ge >> 1;
          if (K.nodeDOM(Re[se]).getBoundingClientRect().bottom > ye.top)
            ge = se;
          else
            Fe = se + 1;
        }
        let X = [];
        for (let se = Fe;se < Re.length; se++) {
          let ne = K.nodeDOM(Re[se]);
          if (ne.getBoundingClientRect().top >= ye.bottom)
            break;
          if (ne.classList.contains("notes-table") && ne.scrollLeft)
            X.push([se, ne.scrollLeft]);
        }
        let re = Math.max(Ke[0], ot[0], Fe);
        return {
          kind: He,
          anchor: Ke,
          head: ot,
          first: [Fe, ye.top - K.nodeDOM(Re[Fe]).getBoundingClientRect().top],
          last: re,
          sig: Id(Se, re),
          headText: Se.child(ot[0]).textContent,
          firstText: Se.child(Fe).textContent,
          tables: X,
          focused: K.hasFocus()
        };
      },
      place: (G, Se, { scrollOnly: Me = !1 } = {}) => {
        let { doc: Re } = K.state, He = Ll(Re);
        if (!G || typeof G !== "object" || !He.length)
          return;
        let ot = Number.isInteger(G.last) && G.last >= 0 && G.last < Re.childCount && Id(Re, G.last) === G.sig, ye = (ne) => {
          if (!Array.isArray(ne) || ne.length < 2)
            return -1;
          let [Z, j] = ne;
          if (!Number.isInteger(Z) || Z < 0 || Z >= He.length || Z > G.last)
            return -1;
          if (!Number.isInteger(j) || j < 0 || j > Re.child(Z).nodeSize)
            return -1;
          let oe = He[Z] + j;
          return oe <= Re.content.size ? oe : -1;
        }, Fe = Array.isArray(G.first) && G.first.length >= 2 && Number.isInteger(G.first[0]) && G.first[0] >= 0 && G.first[0] < He.length && Number.isFinite(G.first[1]), ge = Fe ? G.first[0] : 0, X = Fe ? G.first[1] : 0, re = null;
        if (ot) {
          let ne = ye(G.anchor), Z = ye(G.head);
          if (ne >= 0 && Z >= 0)
            try {
              if (G.kind === "cells") {
                let j = Re.resolve(ne), oe = Re.resolve(Z);
                if (j.depth >= 2 && oe.depth >= 2 && j.parent.type.spec.tableRole === "row" && oe.parent.type.spec.tableRole === "row" && Dd(j.nodeAfter) && Dd(oe.nodeAfter) && j.node(-1).type.spec.tableRole === "table" && j.start(-1) === oe.start(-1))
                  re = ct.tables.CellSelection.create(Re, ne, Z);
              } else if (G.kind === "node") {
                let j = Re.resolve(ne);
                if (j.nodeAfter && v.isSelectable(j.nodeAfter))
                  re = new v(j);
              } else
                re = p.between(Re.resolve(ne), Re.resolve(Z));
            } catch (j) {
              console.warn(`notes place selection fallback: ${j && j.name || typeof j}`);
            }
        }
        if (!re) {
          let ne = typeof G.headText === "string" ? Ld(Re, G.headText) : -1;
          if (re = ne >= 0 && d.findFrom(Re.resolve(He[ne]), 1) || d.atStart(Re), !ot || !Fe) {
            let Z = typeof G.firstText === "string" ? Ld(Re, G.firstText) : -1;
            if (Z >= 0) {
              if (ge = Z, !Fe)
                X = 0;
            } else
              ge = Math.max(ne, 0), X = 0;
          }
        }
        if (!Me)
          K.dispatch(K.state.tr.setSelection(re).setMeta(mr, !0).setMeta("addToHistory", !1));
        let se = K.nodeDOM(He[ge]);
        if (se) {
          Se.scrollTop = Pd(se, Se) + X;
          let ne = Se.getBoundingClientRect().top - X - se.getBoundingClientRect().top;
          if (Math.abs(ne) >= 0.25) {
            let Z = (parseFloat(Se.style.getPropertyValue("--place-shim")) || 0) + ne, j = Math.round(Z);
            Z -= j, Se.style.setProperty("--place-shim", `${Z}px`), Se.scrollTop -= j;
          }
        }
        if (F.now(), !ot || !Array.isArray(G.tables))
          return;
        for (let ne of G.tables) {
          if (!Array.isArray(ne) || ne.length < 2)
            continue;
          let [Z, j] = ne;
          if (!Number.isInteger(Z) || Z < 0 || Z >= He.length || !Number.isFinite(j))
            continue;
          let oe = K.nodeDOM(He[Z]);
          if (oe && oe.classList && oe.classList.contains("notes-table"))
            oe.scrollLeft = j;
        }
      },
      snap: $e,
      rebase: ze,
      carry: me,
      followed: () => ce.followed,
      now: () => F.now(),
      focus: () => K.focus(),
      setEditable(G) {
        let Se = !!G;
        if (Ve === Se)
          return;
        if (Ve = Se, !K.isDestroyed)
          K.setProps({ editable: () => Ve });
      },
      relabel: () => ul(K.dom, t.due),
      destroy: () => {
        $d(K), F.destroy();
      }
    };
  }, Hd = (e, t, n) => {
    let { EditorView: r } = ct.view, { EditorState: i } = ct.state, f = _l(), h = (v, y) => i.create({ doc: y || So(v), plugins: f }), d = Go(n), p = new r({ mount: e }, {
      state: h(""),
      editable: () => !1,
      attributes: { class: "notes-text notes-readonly" },
      nodeViews: cl(() => {}, { ...t, open: null }, d),
      markViews: si((v) => v.attrs.href, { interactive: !0 })
    });
    return {
      show: (v, y = null) => p.updateState(h(v, y)),
      now: () => d.now(),
      relabel: () => ul(p.dom, t),
      destroy: () => {
        $d(p), d.destroy();
      }
    };
  };

  Mr();
  nn();
  var uy = 8640000000000000, Ei = (e, t) => !!e && !!t && e.kind === t.kind && e.id === t.id, jd = (e, t, n) => {
    let { lang: r } = t, i = Qe("div", "notes-editor-bar"), f = Qe("span", "notes-meta"), h = Qe("button", "notes-btn", r("notes_restore"));
    h.type = "button";
    let d = Qe("button", "notes-btn danger", r("notes_purge"));
    d.type = "button", i.append(h, d);
    let p = Qe("div", "notes-editor-wrap"), v = Qe("div", "notes-editor-body"), y = Qe("div", "notes-preview"), C = Qe("div"), R = Qe("div");
    C.appendChild(R);
    let L = Qe("div", "notes-preview-text"), B = Qe("div", "notes-preview-meta");
    y.append(C, L, B), v.append(f, y), p.appendChild(v);
    let Y = Qe("div", "notes-blank"), ue = Qe("span", "notes-blank-icon");
    ue.appendChild(Tt("delete")), Y.append(ue, Qe("p", "notes-blank-text", r("notes_preview_empty"))), e.append(i, p, Y);
    let V = typeof t.attachScrollbar === "function" ? t.attachScrollbar(v) : () => {}, q = new Intl.DateTimeFormat(r.locale || "ru-RU", { dateStyle: "medium", timeStyle: "short" }), F = null, Q = 0, ce = !0, pe = null, Ne = (K) => {
      if (!ce || !K || !C.contains(K))
        return;
      let ke = K.getAttribute("data-href");
      if (!ke)
        return;
      let de = typeof t.openLink === "function" ? t.openLink : co;
      Promise.resolve(de(ke, K)).catch((me) => console.error("notes: preview link open failed", me));
    };
    C.addEventListener("click", (K) => {
      let ke = K.target.closest && K.target.closest("a[data-href]");
      if (!ke || !C.contains(ke))
        return;
      K.preventDefault(), Ne(ke);
    }), C.addEventListener("keydown", (K) => {
      if (K.key !== "Enter" || K.repeat || K.ctrlKey || K.altKey || K.metaKey || K.shiftKey)
        return;
      let ke = K.target.closest && K.target.closest("a[data-href]");
      if (!ke || !C.contains(ke))
        return;
      K.preventDefault(), Ne(ke);
    });
    let et = () => {
      i.hidden = !F, p.hidden = !F, Y.hidden = !!F;
    }, $e = () => {
      if (!ce)
        return;
      if (ur(i), Q++, F = null, L.textContent = "", pe)
        pe.show("");
      et(), n.shown(null);
    }, ze = async (K) => {
      if (!ce)
        return;
      let ke = ++Q;
      if (!Ei(F, K))
        ur(i);
      let de = K.text ?? "", me = null;
      if (K.kind === "note") {
        let Be = await n.read("get", () => Eu(K.id));
        if (!ce || ke !== Q)
          return;
        if (Be.error) {
          n.openFailed(Be.error);
          return;
        }
        if (!Be.note || Be.note.trashed !== !0) {
          $e();
          return;
        }
        de = Be.note.text ?? "", me = So(de);
        let Ce = zd(me);
        if (Ce.length)
          await Ou(Ce);
        if (!ce || ke !== Q)
          return;
      }
      F = K;
      let be = K.kind === "note";
      if (be)
        (pe ||= Hd(R, { lang: r, today: () => n.today() || _n() }, v)).show(de, me);
      else if (pe)
        pe.show("");
      if (C.hidden = !be, L.hidden = be, lr(L, be ? "" : de), lr(B, K.kind === "chaos" ? [K.nick, K.channel].filter(Boolean).join(" · ") : ""), B.hidden = !B.textContent, f.textContent = Number.isFinite(K.trashedAt) && Math.abs(K.trashedAt) <= uy ? qn(r("notes_in_trash"), { time: q.format(K.trashedAt) }) : "", et(), v.scrollTop = 0, be)
        pe.now();
      n.shown(`${K.kind}:${K.id}`);
    }, Ve = !1, Oe = async (K) => {
      if (!ce || Ve)
        return;
      let ke = F;
      if (!ke)
        return;
      Ve = !0, ur(i), h.disabled = !0, d.disabled = !0;
      try {
        if (await n.act(K, K === "purge" ? { kind: ke.kind, id: ke.id, held: Ws() } : { kind: ke.kind, id: ke.id }) && ce && Ei(F, ke))
          $e();
      } finally {
        if (Ve = !1, ce)
          h.disabled = !1, d.disabled = !1;
      }
    };
    return h.addEventListener("click", () => Oe("restore")), d.addEventListener("click", async () => {
      if (!ce || Ve)
        return;
      let K = F;
      if (!K)
        return;
      if (await ri(i, r("notes_confirm_purge"), r) && ce && !Ve && Ei(F, K))
        Oe("purge");
    }), et(), {
      show: ze,
      async restore(K) {
        if (await ze(K.item), !ce || !Ei(F, K.item))
          return;
        if (v.scrollTop = K.scroll, F.kind === "note")
          pe.now();
      },
      snapshot: () => F ? { item: F, scroll: v.scrollTop } : null,
      clear: $e,
      relabel: () => {
        if (pe)
          pe.relabel();
      },
      dispose() {
        if (ce = !1, Q++, ur(i), pe)
          pe.destroy();
        pe = null, V();
      }
    };
  };

  Mr();

  dn();
  Mr();
  nn();
  var Ni = "notes-due-target", Ai = "picked", Fl = (e) => {
    let t = e.selection.$head;
    if (t.depth < 1)
      return null;
    let n = t.node(1);
    return n.type === _t.nodes.item && n.attrs.task ? t.before(1) : null;
  }, Kd = (e, t, n) => {
    let { lang: r } = n, { Plugin: i, PluginKey: f } = ct.state, h = new f(Ni), d = null, p = !1, v = null, y = null, C = null, R = new i({
      key: h,
      state: {
        init: () => null,
        apply(K, ke) {
          let de = K.getMeta(Ni);
          if (de !== void 0)
            return de;
          if (ke === null || !K.docChanged)
            return ke;
          let me = K.mapping.mapResult(ke, 1);
          return me.deleted ? null : me.pos;
        }
      },
      view: () => ({
        update(K) {
          if (!p)
            return;
          let ke = h.getState(K.state), de = ke === null ? null : K.state.doc.nodeAt(ke);
          if (!de || de.type !== _t.nodes.item || !de.attrs.task)
            $e();
          else
            V();
        }
      })
    }), L = () => {
      let K = t(), ke = h.getState(K.state), de = ke === null ? null : K.state.doc.nodeAt(ke);
      return de && de.type === _t.nodes.item && de.attrs.task ? { pos: ke, node: de } : null;
    }, B = (K, ke, de, me) => {
      let be = mt("button", K);
      if (be.type = "button", ke)
        be.appendChild(Tt(ke));
      if (de != null)
        be.appendChild(mt("span", "notes-due-label", de));
      if (me !== void 0)
        be.appendChild(mt("span", "notes-due-hint", me));
      return be;
    }, Y = () => {
      let K = mt("div", "notes-due");
      K.hidden = !0, K.setAttribute("role", "dialog"), K.setAttribute("aria-label", r("notes_due"));
      let ke = B("notes-due-row", "notes-due-today", r("notes_due_today"), ""), de = B("notes-due-row", "notes-due-tomorrow", r("notes_due_tomorrow"), ""), me = B("notes-due-row", "calendar", r("notes_due_next_week"), ""), be = mt("div", "notes-due-head"), Be = mt("span", "notes-due-month"), Ce = B("notes-icon-btn notes-due-nav", "prev"), rt = r("notes_due_prev_month");
      Ce.setAttribute("data-tooltip", rt), Ce.setAttribute("aria-label", rt);
      let Ue = B("notes-icon-btn notes-due-nav", "next"), G = r("notes_due_next_month");
      Ue.setAttribute("data-tooltip", G), Ue.setAttribute("aria-label", G), be.append(Be, Ce, Ue);
      let Se = mt("div", "notes-due-grid");
      Se.setAttribute("role", "grid");
      let Me = [];
      for (let Ke = 0;Ke < 7; Ke++)
        Me.push(Se.appendChild(mt("span", "notes-due-wd")));
      let Re = mt("div", "notes-due-sep"), He = B("notes-due-row", "close", r("notes_due_remove"));
      return K.append(ke, de, me, mt("div", "notes-due-sep"), be, Se, Re, He), e.appendChild(K), ke.addEventListener("click", () => Ve(n.today())), de.addEventListener("click", () => Ve(ar(n.today(), 1))), me.addEventListener("click", () => Ve($a(n.today(), r.locale))), He.addEventListener("click", () => Ve(null)), Ce.addEventListener("click", () => F(-1)), Ue.addEventListener("click", () => F(1)), Se.addEventListener("click", (Ke) => {
        let ot = Ke.target.closest?.("[data-day]");
        if (ot && Se.contains(ot))
          Ve(ot.getAttribute("data-day"));
      }), K.addEventListener("keydown", pe), K.addEventListener("focusout", (Ke) => {
        if (!K.contains(Ke.relatedTarget))
          ze(!1);
      }), K.addEventListener("mousedown", (Ke) => {
        if (!Ke.target.closest("button"))
          Ke.preventDefault();
      }), { box: K, today: ke, tomorrow: de, nextWeek: me, title: Be, prev: Ce, next: Ue, grid: Se, weekdays: Me, days: [], removeSep: Re, remove: He };
    }, ue = () => {
      let { grid: K, days: ke } = d, de = Fa(r.locale), me = n.today(), be = L(), Be = be ? be.node.attrs.due : null, Ce = new Set(n.dueDays()), rt = Wr(v), Ue = (Ba(v) - de + 7) % 7, G = Math.ceil((Ue + wu(v)) / 7) * 7;
      d.weekdays.forEach((Ke, ot) => {
        Ke.textContent = Jo(ar("2024-01-07", de + ot), r, !0);
      });
      while (ke.length < G) {
        let Ke = K.appendChild(mt("button", "notes-due-day"));
        Ke.type = "button", Ke.setAttribute("role", "gridcell"), ke.push(Ke);
      }
      let Se = [];
      for (let Ke = 0;Ke < G; Ke++) {
        let ot = rt + (Ke - Ue) * du, ye = ke[Ke];
        if (ot < La || ot > Pa) {
          ye.textContent = "", ye.tabIndex = -1, ye.removeAttribute("data-day"), ye.className = "notes-due-day out", Se.push(ye);
          continue;
        }
        let Fe = za(ot);
        if (ye.disabled = !1, ye.textContent = String(xr(Fe)[2]), ye.tabIndex = Fe === y ? 0 : -1, ye.setAttribute("data-day", Fe), ye.className = "notes-due-day", Fe.slice(0, 7) !== v.slice(0, 7))
          ye.classList.add("out");
        if (Fe === me)
          ye.classList.add("today");
        if (Fe === Be)
          ye.classList.add("sel");
        if (Ce.has(Fe))
          ye.classList.add("has");
      }
      let Me = ke.splice(G);
      if (Se.includes(document.activeElement) || Me.includes(document.activeElement))
        ke.find((Ke) => Ke.getAttribute("data-day") === y)?.focus();
      for (let Ke of Se)
        Ke.disabled = !0;
      for (let Ke of Me)
        Ke.remove();
      d.title.textContent = bu(v, r);
      let Re = v <= hu, He = v >= "9999-12-01";
      if (!He)
        d.next.disabled = !1;
      if (!Re)
        d.prev.disabled = !1;
      if (Re && document.activeElement === d.prev)
        d.next.focus();
      else if (He && document.activeElement === d.next)
        d.prev.focus();
      d.prev.disabled = Re, d.next.disabled = He;
    }, V = () => {
      let K = L();
      if (!K)
        return;
      let ke = n.today();
      d.today.lastChild.textContent = Jo(ke, r), d.tomorrow.lastChild.textContent = Jo(ar(ke, 1), r);
      let de = $a(ke, r.locale);
      d.nextWeek.lastChild.textContent = `${Jo(de, r)}, ${ku(de, r)}`;
      let me = !!K.node.attrs.due;
      d.remove.hidden = !me, d.removeSep.hidden = !me;
    }, q = (K) => {
      v = `${K.slice(0, 7)}-01`, ue();
    }, F = (K) => {
      let ke = pu(v, K);
      y = ke, q(ke);
    }, Q = (K) => {
      if (y = ar(y, K), y.slice(0, 7) !== v.slice(0, 7))
        q(y);
      else
        for (let de of d.grid.querySelectorAll("[data-day]"))
          de.tabIndex = de.getAttribute("data-day") === y ? 0 : -1;
      let ke = d.grid.querySelector(`[data-day="${y}"]`);
      if (ke)
        ke.focus();
    }, ce = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }, pe = (K) => {
      if (K.key === "Escape") {
        K.preventDefault(), K.stopPropagation(), ze(!0);
        return;
      }
      if (K.key in ce && d.grid.contains(K.target)) {
        K.preventDefault(), y = K.target.getAttribute("data-day") || y, Q(ce[K.key]);
        return;
      }
      if (K.key === "Tab") {
        let ke = [...d.box.querySelectorAll("button")].filter((me) => !me.hidden && !me.disabled && me.tabIndex >= 0 && me.getClientRects().length), de = ke.indexOf(document.activeElement);
        if (de < 0)
          return;
        K.preventDefault(), ke[(de + (K.shiftKey ? ke.length - 1 : 1)) % ke.length].focus();
      }
    }, Ne = () => {
      let K = L(), ke = K ? t().nodeDOM(K.pos) : null;
      if (!ke)
        return null;
      return ke.querySelector(":scope > .pm-due, :scope > .pm-due-add") || ke;
    }, et = () => {
      if (!p)
        return;
      if (!C || !C.isConnected) {
        if (C)
          C.classList.remove(Ai);
        if (C = Ne(), C)
          C.classList.add(Ai);
      }
      if (!C)
        return;
      let K = C.getBoundingClientRect(), ke = e.getBoundingClientRect(), de = e.currentCSSZoom || 1, me = d.box.offsetWidth, be = d.box.offsetHeight, Be = (K.bottom - ke.top) / de + 6;
      if (Be + be > e.clientHeight - 8)
        Be = Math.max(8, (K.top - ke.top) / de - be - 6);
      let Ce = Math.min(Math.max(8, (K.left - ke.left) / de - 8), Math.max(8, e.clientWidth - me - 8));
      d.box.style.top = `${Math.round(Be)}px`, d.box.style.left = `${Math.round(Ce)}px`;
    }, $e = () => {
      if (!p)
        return !1;
      if (p = !1, d.box.hidden = !0, n.scroller.removeEventListener("scroll", et), window.removeEventListener("resize", et), C)
        C.classList.remove(Ai);
      return C = null, !0;
    }, ze = (K) => {
      if (!$e())
        return;
      let ke = t();
      if (!ke.isDestroyed && h.getState(ke.state) !== null)
        ke.dispatch(ke.state.tr.setMeta(Ni, null));
      if (K)
        ke.focus();
    }, Ve = (K) => {
      let ke = t(), de = L();
      if (ze(!1), de && de.node.attrs.due !== K)
        ke.dispatch(ke.state.tr.setNodeMarkup(de.pos, null, { ...de.node.attrs, due: K }));
      ke.focus();
    }, Oe = (K, ke) => {
      let de = typeof K === "function" ? K() : K, me = t(), be = de === void 0 || de === null ? null : me.state.doc.nodeAt(de);
      if (!be || be.type !== _t.nodes.item || !be.attrs.task)
        return !1;
      if (d ||= Y(), p)
        ze(!1);
      if (me.dispatch(me.state.tr.setMeta(Ni, de)), p = !0, y = be.attrs.due || n.today(), q(y), V(), d.box.hidden = !1, C = ke || Ne(), C)
        C.classList.add(Ai);
      return et(), n.scroller.addEventListener("scroll", et, { passive: !0 }), window.addEventListener("resize", et), d.today.focus(), !0;
    };
    return {
      plugin: R,
      open: Oe,
      command: (K, ke) => {
        let de = Fl(K);
        if (de === null)
          return !1;
        if (ke)
          Oe(de, null);
        return !0;
      },
      active: (K) => p && Fl(K) !== null && h.getState(K) === Fl(K),
      close: () => ze(!1),
      relabel() {
        if (!p)
          return;
        ue(), V();
      },
      dispose() {
        if (ze(!1), d)
          d.box.remove();
        d = null;
      }
    };
  };

  nn();
  dn();
  var hy = ["notes-fmt-text", "notes-fmt-h1", "notes-fmt-h2", "notes-fmt-h3", "notes-fmt-h4", "notes-fmt-h5", "notes-fmt-h6"], py = { paragraph: "Ctrl+Shift+0", h1: "Ctrl+Shift+1", h2: "Ctrl+Shift+2", h3: "Ctrl+Shift+3" }, qd = (e, t) => {
    let { lang: n } = t, r = document.createElement("div");
    r.className = "notes-tools", r.addEventListener("mousedown", (V) => V.preventDefault());
    let i = document.createElement("button");
    i.type = "button", i.className = "notes-icon-btn notes-tool notes-tool-more", i.setAttribute("aria-label", n("notes_more_formatting")), i.title = n("notes_more_formatting"), i.appendChild(Tt("more"));
    let f = document.createElement("div");
    f.className = "notes-tools-extra";
    let h = (V) => i.setAttribute("aria-expanded", String(V));
    h(!1), i.addEventListener("click", () => {
      i.focus({ preventScroll: !0 }), h(i.getAttribute("aria-expanded") !== "true");
    }), r.addEventListener("focusout", (V) => {
      if (!r.contains(V.relatedTarget))
        h(!1);
    }), r.addEventListener("keydown", (V) => {
      if (V.key !== "Escape" || i.getAttribute("aria-expanded") !== "true")
        return;
      V.preventDefault(), V.stopPropagation(), h(!1), i.focus({ preventScroll: !0 });
    });
    let d = r, p = [], v = (V, q, F) => {
      let Q = document.createElement("button");
      if (Q.type = "button", Q.className = "notes-icon-btn notes-tool", Q.appendChild(Tt(V)), q)
        Q.setAttribute("data-tooltip", q), Q.setAttribute("aria-label", q);
      return Q.addEventListener("click", () => {
        let ce = e();
        if (t.sync(), F.run(ce.state, ce.dispatch, ce), h(!1), !F.keepFocus)
          ce.focus();
      }), d.appendChild(Q), p.push({ btn: Q, ...F }), Q;
    }, y = () => {
      let V = document.createElement("span");
      V.className = "notes-tools-sep", r.appendChild(V);
    }, C = (V, q) => q ? `${n(V)} (${q})` : n(V), R = v("notes-fmt-text", null, { run: Xf, active: (V) => gi(V) > 0 });
    y(), v("notes-fmt-bold", C("notes_fmt_bold", "Ctrl+B"), { run: pr("strong"), active: (V) => hs(V, "strong") }), v("notes-fmt-italic", C("common:italic", "Ctrl+I"), { run: pr("em"), active: (V) => hs(V, "em") }), v("notes-fmt-strike", C("notes_fmt_strike", "Ctrl+Shift+S"), { run: pr("strike"), active: (V) => hs(V, "strike") }), v("notes-fmt-code", C("notes_fmt_code", "Ctrl+E"), { run: pr("code"), active: (V) => hs(V, "code") }), v("link", C("notes_fmt_link", "Ctrl+K"), { run: t.link.command, active: t.link.active, keepFocus: !0 }), y(), r.append(i, f), d = f, v("notes-fmt-bullet", C("notes_fmt_bullet", "Ctrl+Shift+8"), { run: En("bullet"), active: (V) => ds(V, "bullet") }), v("notes-fmt-ordered", C("notes_fmt_ordered", "Ctrl+Shift+7"), { run: En("ordered"), active: (V) => ds(V, "ordered") }), v("notes-fmt-task", C("notes_fmt_task", "Ctrl+Shift+9"), { run: En("task"), active: (V) => ds(V, "task") }), v("calendar", C("notes_due"), { run: t.due.command, active: t.due.active, keepFocus: !0 }), v("notes-fmt-quote", C("notes_fmt_quote"), { run: En("quote"), active: (V) => ds(V, "quote") }), v("notes-fmt-code-block", C("notes_fmt_code_block"), { run: Zf, active: Qf });
    let L = v("notes-fmt-table", null, {
      run: (V, q, F) => {
        if (!Cn(V)) {
          if (!Pf(V, q))
            return !1;
          if (q)
            F.focus();
          return !0;
        }
        if (q) {
          let Q = L.getBoundingClientRect();
          t.table.open({ x: Q.left, y: Q.bottom });
        }
        return !0;
      },
      active: Cn,
      keepFocus: !0
    });
    v("notes-image-plus", C("notes_image"), {
      run: (V, q) => {
        if (q)
          t.pick();
        return !0;
      },
      active: () => !1
    }), v("notes-fmt-rule", C("notes_fmt_rule"), { run: ed, active: () => !1 });
    let B = null, Y = -1;
    return { el: r, update: () => {
      let { state: V } = e();
      if (B && B.doc === V.doc && B.selection.eq(V.selection) && B.storedMarks === V.storedMarks)
        return;
      B = { doc: V.doc, selection: V.selection, storedMarks: V.storedMarks };
      for (let pe of p) {
        let Ne = pe.run(V), et = Ne && pe.active(V);
        pe.btn.disabled = !Ne, pe.btn.classList.toggle("active", et), pe.btn.setAttribute("aria-pressed", String(et));
      }
      let q = gi(V);
      if (q !== Y)
        R.replaceChildren(Tt(hy[q]));
      Y = q;
      let F = Ml(V), Q = `${F === "paragraph" ? n("notes_fmt_text") : qn(n("notes_fmt_heading"), { n: F[1] })} (${py[F]})`;
      R.setAttribute("data-tooltip", Q), R.setAttribute("aria-label", Q);
      let ce = n(Cn(V) ? "notes_table_menu" : "notes_fmt_table");
      L.setAttribute("data-tooltip", ce), L.setAttribute("aria-label", ce);
    } };
  };

  nn();
  dn();
  var Oi = "notes-link-target", gy = /^[^\s/:?#@]+\.[^\s/:?#.]{2,}(?:[/:?#]\S*)?$/u, vy = /^(?:localhost|\[[0-9a-f:.]+\]|[^\s/:?#@]+\.[^\s/:?#.]{2,}|(?:\d{1,3}\.){3}\d{1,3}):\d{1,5}(?:[/?#]\S*)?$/iu, gs = (e) => {
    let { $from: t, $to: n } = e.selection;
    if (!t.sameParent(n) || !t.parent.inlineContent)
      return null;
    let r = _t.marks.link, i = t.start(), f = t.parentOffset, h = n.parentOffset, d = null, p = null, v = (y) => !!y && y.from <= f && h <= y.to;
    if (t.parent.forEach((y, C) => {
      let R = r.isInSet(y.marks);
      if (d && R && d.mark.eq(R)) {
        d.to = C + y.nodeSize;
        return;
      }
      if (!p && v(d))
        p = d;
      d = R ? { from: C, to: C + y.nodeSize, mark: R } : null;
    }), !p && v(d))
      p = d;
    return p && { from: i + p.from, to: i + p.to, mark: p.mark };
  }, yy = (e) => {
    let { $from: t, $to: n, empty: r, $cursor: i } = e.selection, f = _t.marks.link;
    if (r)
      return !!i && i.parent.type.allowsMarkType(f);
    let h = !1;
    return e.doc.nodesBetween(t.pos, n.pos, (d) => {
      if (d.inlineContent && d.type.allowsMarkType(f))
        h = !0;
      return !h && !d.inlineContent;
    }), h;
  }, ky = (e) => {
    let t = e.trim();
    if (!t)
      return "";
    if ((vy.test(t) || !URL.canParse(t) && gy.test(t)) && URL.canParse(`https://${t}`))
      return `https://${t}`;
    return t;
  }, Jd = (e, t, n) => {
    let r = n && typeof n.openLink === "function" ? n.openLink : co;
    Promise.resolve(r(e, t)).catch((i) => console.error("notes: link open failed", i));
  }, Ud = (e, t, n) => {
    let { lang: r } = n, { Plugin: i, PluginKey: f } = ct.state, h = new f(Oi), d = null, p = !1, v = new i({
      key: h,
      state: {
        init: () => null,
        apply(V, q) {
          let F = V.getMeta(Oi);
          if (F !== void 0)
            return F;
          if (!q || !V.docChanged)
            return q;
          let Q = V.mapping.map(q.from, 1), ce = V.mapping.map(q.to, -1);
          return Q < ce ? { from: Q, to: ce } : null;
        }
      },
      props: {
        decorations(V) {
          let q = h.getState(V), { Decoration: F, DecorationSet: Q } = ct.view;
          return q ? Q.create(V.doc, [F.inline(q.from, q.to, { class: Oi })]) : null;
        }
      }
    }), y = (V) => {
      let q = t();
      if (h.getState(q.state) !== V)
        q.dispatch(q.state.tr.setMeta(Oi, V));
    }, C = () => {
      if (!p)
        return;
      let V = t(), { from: q, to: F } = V.state.selection, Q = V.coordsAtPos(q), ce = V.coordsAtPos(F), pe = e.getBoundingClientRect(), Ne = e.currentCSSZoom || 1, et = d.el.offsetWidth, $e = d.el.offsetHeight, ze = (ce.bottom - pe.top) / Ne + 6;
      if (ze + $e > e.clientHeight - 8)
        ze = Math.max(8, (Q.top - pe.top) / Ne - $e - 6);
      let Ve = Math.min(Math.max(8, (Q.left - pe.left) / Ne), Math.max(8, e.clientWidth - et - 8));
      d.el.style.top = `${Math.round(ze)}px`, d.el.style.left = `${Math.round(Ve)}px`;
    }, R = (V) => {
      if (!p)
        return;
      if (p = !1, d.el.hidden = !0, n.scroller.removeEventListener("scroll", C), window.removeEventListener("resize", C), y(null), V)
        t().focus();
    }, L = () => {
      let V = t(), q = ky(d.input.value);
      R(!1);
      let { state: F } = V, Q = _t.marks.link, ce = gs(F), pe = F.tr;
      if (!q) {
        if (ce)
          Tl(pe.removeMark(ce.from, ce.to, Q), ce.from, ce.to);
      } else if (ce)
        pe.removeMark(ce.from, ce.to, Q).addMark(ce.from, ce.to, Q.create({ href: q, title: ce.mark.attrs.title, auto: !1 }));
      else if (!F.selection.empty) {
        let { from: Ne, to: et } = F.selection;
        pe.removeMark(Ne, et, Q).addMark(Ne, et, Q.create({ href: q, title: null, auto: !1 }));
      } else {
        let Ne = F.selection.from;
        pe.insertText(q, Ne).addMark(Ne, Ne + q.length, Q.create({ href: q, title: null, auto: !1 }));
      }
      if (pe.docChanged)
        V.dispatch(pe.scrollIntoView());
      V.focus();
    }, B = (V, q, F) => {
      let Q = document.createElement("button");
      return Q.type = "button", Q.className = F ? "notes-icon-btn danger" : "notes-icon-btn", Q.appendChild(Tt(V)), Q.setAttribute("data-tooltip", q), Q.setAttribute("aria-label", q), Q.addEventListener("mousedown", (ce) => ce.preventDefault()), Q;
    }, Y = () => {
      let V = document.createElement("div");
      V.className = "notes-link", V.hidden = !0;
      let q = document.createElement("input");
      q.type = "text", q.className = "notes-link-input", q.spellcheck = !1, q.placeholder = r("notes_link_address");
      let F = B("notes-check", `${r("common:apply")} (Enter)`), Q = B("external", r("notes_link_open")), ce = B("notes-unlink", r("notes_link_remove"), !0);
      return V.append(q, F, Q, ce), e.appendChild(V), V.addEventListener("keydown", (pe) => {
        if (pe.key === "Enter" && pe.target === q)
          pe.preventDefault(), L();
        else if (pe.key === "Escape")
          pe.preventDefault(), pe.stopPropagation(), R(!0);
      }), F.addEventListener("click", L), Q.addEventListener("click", () => {
        let pe = gs(t().state);
        if (pe)
          Jd(pe.mark.attrs.href, t().dom, n);
        R(!0);
      }), ce.addEventListener("click", () => {
        let pe = t(), Ne = gs(pe.state);
        if (R(!1), Ne)
          pe.dispatch(Tl(pe.state.tr.removeMark(Ne.from, Ne.to, _t.marks.link), Ne.from, Ne.to).scrollIntoView());
        pe.focus();
      }), V.addEventListener("focusout", (pe) => {
        if (!V.contains(pe.relatedTarget))
          R(!1);
      }), { el: V, input: q, openBtn: Q, removeBtn: ce };
    };
    return {
      command: (V, q) => {
        if (!yy(V))
          return !1;
        if (!q)
          return !0;
        d ||= Y();
        let F = gs(V);
        d.input.value = F ? F.mark.attrs.href : "", d.openBtn.hidden = !F, d.removeBtn.hidden = !F;
        let { from: Q, to: ce, empty: pe } = V.selection;
        return y(F ? { from: F.from, to: F.to } : pe ? null : { from: Q, to: ce }), p = !0, d.el.hidden = !1, C(), n.scroller.addEventListener("scroll", C, { passive: !0 }), window.addEventListener("resize", C), d.input.focus(), d.input.select(), !0;
      },
      plugin: v,
      props: {
        markViews: si((V) => `${V.attrs.href} (${r("notes_link_hint")})`),
        handleClick(V, q, F) {
          if (!F.ctrlKey || F.altKey || F.shiftKey || F.metaKey)
            return !1;
          let Q = F.target.closest && F.target.closest("a[data-href]");
          if (!Q || !V.dom.contains(Q))
            return !1;
          return Jd(Q.getAttribute("data-href"), V.dom, n), !0;
        }
      },
      active: (V) => !!gs(V),
      close: () => R(!1),
      dispose() {
        if (R(!1), d)
          d.el.remove();
        d = null;
      }
    };
  };

  nn();
  var wy = (e) => [
    ["rowAbove", e("notes_table_row_above"), Bf, "notes-table-row-above"],
    ["rowBelow", e("notes_table_row_below"), Ff, "notes-table-row-below"],
    ["colLeft", e("notes_table_col_left"), $f, "notes-table-col-left"],
    ["colRight", e("notes_table_col_right"), Vf, "notes-table-col-right"],
    null,
    ["notes-align-left", e("notes_table_align_left"), di("left"), "notes-align-left", "left"],
    ["notes-align-center", e("notes_table_align_center"), di("center"), "notes-align-center", "center"],
    ["notes-align-right", e("notes_table_align_right"), di("right"), "notes-align-right", "right"],
    null,
    ["deleteRow", e("notes_table_row_delete"), Hf, "delete"],
    ["deleteColumn", e("notes_table_col_delete"), Wf, "delete"],
    ["deleteTable", e("notes_table_delete"), jf, "delete"]
  ], Gd = (e) => {
    let t = e && e.nodeType === 3 ? e.parentElement : e;
    return t && t.closest ? t.closest("td, th") : null;
  }, Xd = (e, t) => {
    let n = wy(t.lang), r = new Map(n.filter(Boolean).map(([v, , y]) => [v, y])), i = 0, f = async (v) => {
      let { state: y } = e();
      if (!Cn(y))
        return !1;
      let C = ++i, R = kl(y), L = n.map((V) => {
        if (!V)
          return null;
        let [q, F, Q, ce, pe] = V;
        return { id: q, label: F, enabled: Q(y), icon: pe && pe === R ? "notes-check" : ce };
      }), Y = await (t && typeof t.contextMenu === "function" ? t.contextMenu : _u)(L, v);
      if (C !== i)
        return !0;
      let ue = e();
      if (Y && r.has(Y) && Cn(ue.state))
        r.get(Y)(ue.state, ue.dispatch, ue);
      return ue.focus(), !0;
    }, h = (v) => f(v).catch((y) => (console.error("notes table menu failed", y), !1)), d = (v, y, C) => {
      let { CellSelection: R } = ct.tables;
      if (v.state.selection instanceof R) {
        if (C.classList.contains("selectedCell"))
          return;
      } else
        t.sync();
      let { doc: L, selection: B } = v.state, Y = L.resolve(v.posAtDOM(C, 0));
      if (!(B instanceof R) && B.from >= Y.start() && B.to <= Y.end())
        return;
      let ue = v.posAtCoords({ left: y.clientX, top: y.clientY }), V = ue && ue.pos >= Y.start() && ue.pos <= Y.end() ? ue.pos : Y.end();
      v.dispatch(v.state.tr.setSelection(ct.state.TextSelection.create(L, V)));
    };
    return {
      plugin: new ct.state.Plugin({
        props: {
          handleDOMEvents: {
            mousedown(v, y) {
              if (y.button !== 2 || !(v.state.selection instanceof ct.tables.CellSelection))
                return !1;
              let C = Gd(y.target);
              if (C && v.dom.contains(C) && C.classList.contains("selectedCell"))
                y.preventDefault();
              return !1;
            },
            contextmenu(v, y) {
              let C = Gd(y.target), R = y.button === 2;
              if (R) {
                if (!C || !v.dom.contains(C))
                  return !1;
                d(v, y, C);
              } else
                t.sync();
              if (!Cn(v.state))
                return !1;
              y.preventDefault();
              let L = R ? null : v.coordsAtPos(v.state.selection.head);
              return h(R ? { x: y.clientX, y: y.clientY } : { x: L.left, y: L.bottom }), !0;
            }
          }
        }
      }),
      open: h,
      close: () => {
        i++;
      }
    };
  };

  ir();
  nn();
  var $l = _n, xy = new Intl.DateTimeFormat(un.locale, { dateStyle: "medium", timeStyle: "short" }), Ti = { lang: un };
  function Yd({ $: e, showList: t, setMode: n, follow: r, badge: i }) {
    let f = mt("div", "notes"), h = mt("div", "notes-columns"), d = mt("div", "notes-list-pane"), p = mt("div", "notes-list-pane"), v = mt("div", "notes-editor-pane"), y = mt("div", "notes-editor-pane"), C = mt("div", "notes-chaos-pane");
    h.append(d, p, v, y), f.append(h, C), e("#notes-main").append(f), f.addEventListener("demo-source", (X) => r(X.detail.target));
    let R = null, L = "all", B = /* @__PURE__ */ new Set, Y = e("#notes-sidebar");
    e("#notes-new-btn").onclick = Me;
    let ue = mt("div", "notes-editor-bar"), V = mt("div", "notes-editor-wrap"), q = mt("div", "notes-editor-body"), F = mt("div", "notes-meta"), Q = mt("div", "notes-sources"), ce = mt("div");
    q.append(F, Q, ce), V.append(q);
    let pe = mt("div", "notes-blank");
    pe.append(mt("p", "notes-blank-text", un("notes_editor_empty")), an("notes-btn primary", un("notes_new"), Me, "compose")), v.append(ue, V, pe);
    let Ne = an("notes-icon-btn", "", () => {
      R.pinned = !R.pinned, ye();
    }, "pin"), et = an("notes-icon-btn danger", "", () => ge("trash", R), "delete"), $e = an("notes-icon-btn", "", () => Vs("note.md", me.text()), "save");
    Mn(et, un("notes_to_trash")), Mn($e, un("notes_export_md"));
    let ze = () => me.view, Ve = () => me.sync(), Oe = Ud(V, ze, { lang: un, scroller: q }), K = Kd(V, ze, { lang: un, scroller: q, today: $l, dueDays: () => sn.outline().due }), ke = Xd(ze, { lang: un, sync: Ve }), de = qd(ze, {
      lang: un,
      sync: Ve,
      link: Oe,
      due: K,
      table: ke,
      pick() {
        td(["logo.png"], { numberAt: Si })(ze().state, ze().dispatch), Jn("Вставили изображение из примера. Файлы с устройства не нужны.");
      }
    });
    ue.append(de.el, $e, Ne, et);
    let me = Vd(ce, {
      placeholder: un("notes_placeholder"),
      scroller: q,
      keys: { "Mod-k": Oe.command },
      plugins: [Oe.plugin, K.plugin, ke.plugin],
      props: Oe.props,
      due: { lang: un, today: $l, open: K.open },
      changed() {
        de.update();
        for (let X of de.el.querySelectorAll("[data-tooltip]"))
          X.title = X.dataset.tooltip;
      },
      edited() {
        if (!R)
          return;
        sn.update(R, me.text()), me.rebase(me.snap()), ye();
      },
      blurred() {
        me.now();
      }
    });
    ce.setAttribute("aria-label", "Текст заметки"), ce.setAttribute("role", "textbox"), ce.setAttribute("aria-multiline", "true"), Mn(de.el.querySelector('[aria-label="' + un("notes_image") + '"]'), "Вставить изображение из примера");
    let be = {
      read: (X, re) => re(),
      today: $l,
      newNote: Me,
      act: ge,
      ahead: (X) => sn.get(X.id),
      current: () => R?.id ?? null,
      openFailed: () => Jn("Заметка уже удалена")
    }, Be = jd(y, Ti, { ...be, shown: (X) => Ce.setActive(X) }), Ce = df(d, Ti, {
      ...be,
      emptied: Be.clear,
      open(X) {
        if (t(!1), L === "trash")
          Be.show(X);
        else
          G(X);
      }
    }), rt = yf(C, Ti, { ...be, beforeAppend: (X) => !!sn.get(X) }), Ue = mf(p, Ti, {
      ...be,
      beforeTask: (X) => X,
      followed: (X) => R?.id === X ? me.followed() : void 0,
      open(X) {
        t(!1), G(sn.get(X.id)), me.reveal(X.b, X.text, q);
      }
    });
    function G(X, re = !1) {
      Oe.close(), K.close(), ke.close(), R = X, ue.hidden = V.hidden = !X, pe.hidden = !!X, me.load(X?.text || "", { focus: re, atEnd: re }), q.scrollTop = 0, Zs(Q, X?.sources, un), Ce.setActive(X ? "note:" + X.id : null), Ue.setNote(X?.id), Se();
    }
    function Se() {
      if (!R)
        return;
      F.textContent = qn(un("notes_edited"), { time: xy.format(R.updatedAt) }), Mn(Ne, un(R.pinned ? "notes_unpin" : "notes_pin")), Ne.classList.toggle("on", !!R.pinned), Ne.setAttribute("aria-pressed", String(!!R.pinned));
    }
    function Me() {
      let X = L.startsWith("#") ? L + " " : "", re = sn.create(X);
      if (!X)
        L = "all";
      Ke(L, re, !0), t(!1), me.focus();
    }
    function Re() {
      return L.startsWith("#") ? { view: "tag", tag: L.slice(1) } : { view: L };
    }
    function He() {
      return ["todo", "today", "overdue"].includes(L);
    }
    function Ke(X, re, se = !1) {
      if (ii(), ur(), L = X, h.hidden = X === "chaos", C.hidden = !h.hidden, d.hidden = He(), p.hidden = !He(), v.hidden = X === "trash", y.hidden = !v.hidden, Be.clear(), X === "chaos")
        rt.show(), t(!1);
      else if (He())
        Ue.show(X === "todo" ? null : X);
      else {
        let ne = sn.list(Re()).items[0];
        if (X === "trash") {
          if (ne)
            Be.show(ne);
        } else
          G(re || ne, se);
        Ce.show(Re());
      }
      ot();
    }
    function ot() {
      let { counts: X, tags: re, tone: se } = sn.outline();
      i("notes", X.todo, se), Ce.setCount(sn.list(Re()).items.length), rt.setCount(X.chaos), Ue.setCount(X[L]);
      let ne = mt("div", "notes-nav-group"), Z = mt("div", "notes-nav-tags"), j = mt("div", "notes-nav-tag-list"), oe = Y.contains(document.activeElement) ? document.activeElement.closest("[data-folder]")?.dataset.folder : null, Pe = /* @__PURE__ */ new Map;
      function Le(Te, Ge, st, it, Mt = "notes-nav-item") {
        let gt = an(Mt, "", () => {
          if (Te === "tags")
            toggle.setAttribute("aria-expanded", "true");
          Ke(Te);
        }), Et = mt("span", "notes-nav-icon");
        Et.append(Tt(st)), gt.dataset.folder = Te, gt.classList.toggle("active", Te === L), gt.setAttribute("aria-current", Te === L ? "page" : "false");
        let De = Te === "overdue" && it > 0;
        gt.classList.toggle("alert", De);
        let Ee = mt("span", "notes-nav-badge", it);
        return Ee.hidden = it == null, Ee.classList.toggle("alert", De), Ee.classList.toggle("single", De && it < 10), Mn(gt, Ge + (it != null ? " · " + it : "")), gt.append(Et, mt("span", "notes-nav-label", Ge), Ee), Pe.set(Te, gt), gt;
      }
      for (let [Te, Ge, st, it] of [
        ["all", "Все", "docs"],
        ["chaos", "Хаос", "notes-chaos", X.chaos || null],
        ["untagged", "Без тегов", "file"],
        ["todo", "Задачи", "notes-todo", X.todo || null],
        ["today", "Сегодня", "notes-due-today", X.today],
        ["overdue", "Просрочено", "notes-due-overdue", X.overdue],
        ["trash", "Корзина", "delete"]
      ]) {
        let Mt = mt("div", "notes-nav-row" + (Te === "today" || Te === "overdue" ? " sub" : ""));
        Mt.append(Le(Te, Ge, st, it)), ne.append(Mt);
      }
      Z.append(Le("tags", "Теги", "notes-tags", null, "notes-nav-section-head"), j);
      for (let Te of af(re, un.locale, null, B)) {
        let Ge = mt("div", "notes-nav-row notes-nav-tag-row");
        Ge.style.setProperty("--depth", String(Te.depth));
        let st = an("notes-nav-chevron", "", () => {
          if (B.has(Te.key))
            B.delete(Te.key);
          else
            B.add(Te.key);
          ot();
        }, "next");
        st.dataset.folder = "branch:" + Te.key, Pe.set(st.dataset.folder, st), st.disabled = Te.expanded === null, st.classList.toggle("leaf", st.disabled), st.classList.toggle("open", !!Te.expanded), st.setAttribute("aria-expanded", String(!!Te.expanded)), Mn(st, "Вложенные теги · " + Te.title), Ge.append(st, Le("#" + Te.key, Te.title, Te.icon, Te.count, "notes-nav-item notes-nav-tag")), j.append(Ge);
      }
      if (Y.replaceChildren(ne, Z), oe)
        Pe.get(oe)?.focus({ preventScroll: !0 });
    }
    function ye() {
      if (Se(), ot(), L === "chaos")
        rt.refresh();
      else if (He())
        Ue.refresh();
      else
        Ce.refresh();
    }
    function Fe(X, { b: re, key: se, done: ne, expectedDue: Z }) {
      if (!X.tasks.find((oe) => oe.b === re && oe.key === se && oe.due === Z))
        return !1;
      if (R === X) {
        let { state: oe, dispatch: Pe } = ze(), Le = oe.doc.child(re), Te = 0;
        for (let Ge = 0;Ge < re; Ge++)
          Te += oe.doc.child(Ge).nodeSize;
        Pe(oe.tr.setNodeMarkup(Te, null, { ...Le.attrs, task: ne ? "done" : "open" }));
      } else {
        let oe = Bn(X.text).blocks;
        oe[re].src = oe[re].src.replace(/\[[ xX]\]/, ne ? "[x]" : "[ ]"), sn.update(X, oe.map((Pe) => Pe.src).join("")), ye();
      }
      return !0;
    }
    function ge(X, re) {
      if (X === "empty-trash")
        return sn.list({ view: "trash" }).items.forEach(sn.remove), ye(), !0;
      let se = sn.get(re.id);
      if (!se)
        return !1;
      if (X === "task")
        return Fe(se, re);
      if (X === "trash") {
        if (se.trashed = !0, se.trashedAt = Date.now(), R === se)
          G(sn.list().items[0]);
      } else if (X === "restore")
        return se.trashed = !1, Ke(se.kind === "chaos" ? "chaos" : "all", se), t(!1), !0;
      else if (X === "purge")
        sn.remove(se);
      else if (["to-note", "append", "to-task"].includes(X)) {
        let ne = sn.promote(se, X === "to-task", re.target);
        if (!ne)
          return !1;
        return Ke("all", ne), t(!1), !0;
      } else
        return !1;
      return ye(), !0;
    }
    return e("#notes-view").addEventListener("keydown", (X) => {
      if (!X.ctrlKey || X.altKey || X.shiftKey)
        return;
      if (X.key.toLowerCase() === "f" && !He()) {
        if (X.preventDefault(), L !== "chaos")
          t(!0);
        (L === "chaos" ? rt : Ce).focusSearch();
      }
    }), f.addEventListener("mouseover", (X) => {
      let re = X.target.closest("[data-tooltip]");
      if (re)
        re.title = re.dataset.tooltip;
    }), Ke("all"), {
      hide() {
        K.close(), Oe.close(), ke.close(), ii(), ur(), de.el.querySelector(".notes-tool-more").setAttribute("aria-expanded", "false");
      },
      wake() {
        me.relabel(), K.relabel(), Be.relabel(), ye();
      },
      capture(X, re, se, ne) {
        let Z = { mode: X, item: re, index: se }, j = X === "dm" ? { kind: "vk_message", chatTitle: re.title, target: Z } : { kind: se == null ? "transcript_session" : "transcript_segment", title: re.title, target: Z };
        sn.create(ne, {
          kind: "chaos",
          platform: X === "dm" ? "vk" : "transcripts",
          channel: re.title,
          addedAt: Date.now(),
          task: { text: ne.replace(/\s+/g, " ") },
          sources: [j]
        }), Ke("chaos"), n("notes"), C.querySelector(".notes-feed").scrollTop = 0;
      }
    };
  }

  var Bi = document.getElementById("demo"), vt = (e) => Bi.querySelector(e), Fi = (e) => Bi.querySelectorAll(e);
  function Gn(e, t) {
    return e.classList.toggle("active", t), e.setAttribute("aria-pressed", String(t)), e;
  }
  var Qd = (e) => e.trim().toLowerCase().replaceAll("ё", "е"), $i = (e, t) => Qd(e).includes(Qd(t)), Zd = () => (/* @__PURE__ */ new Date()).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
  for (let e of Fi("[data-icon]"))
    e.prepend(Tt(e.dataset.icon));
  var vr = vt("#main"), ys = vt("#demo-list"), _i = vt("#demo-settings"), qr = vt("#emoji-picker"), My = { dm: "Беседы", docs: "Файлы", transcripts: "Записи", notes: "Заметки" }, eh = { dm: vt("#messages-view"), docs: vt("#docs-view"), transcripts: vt("#transcripts-view"), notes: vt("#notes-view") }, gr = Array.from(Fi("#rail .rail-item")), Cy = new Map(gr.map((e) => [e.dataset.place, e.title]));
  for (let e of gr)
    e.onclick = () => bs(e.dataset.place), e.onkeydown = (t) => {
      let n = gr.indexOf(e), r = (n + gr.length - 1) % gr.length, i = (n + 1) % gr.length, f = {
        ArrowLeft: r,
        ArrowUp: r,
        ArrowRight: i,
        ArrowDown: i,
        Home: 0,
        End: gr.length - 1
      }[t.key];
      if (!Number.isInteger(f))
        return;
      t.preventDefault(), gr[f].focus(), bs(gr[f].dataset.place);
    };
  function Eo(e) {
    if (e && vr.dataset.view === "notes")
      ws.hide();
    if (vr.classList.toggle("show-list", e), ys.setAttribute("aria-expanded", String(e)), ys.lastElementChild.textContent = e ? "Назад" : My[vr.dataset.view], ys.offsetWidth && vr.contains(document.activeElement))
      ys.focus({ preventScroll: !0 });
  }
  ys.onclick = () => Eo(!vr.classList.contains("show-list"));
  function In(e, t, n) {
    t.hidden = !n, e.setAttribute("aria-expanded", String(n));
  }
  function bs(e) {
    if (vr.dataset.view === "notes" && e !== "notes")
      ws.hide();
    if (vr.dataset.view === "dm" && e !== "dm")
      Hi(!1);
    vr.dataset.view = e, Eo(!1), In(vt("#composer-emoji"), qr, !1), In(vt("#user-panel-settings"), _i, !1);
    for (let [t, n] of Object.entries(eh)) {
      let r = t === e;
      n.hidden = !r;
      let i = vt("#rail-" + t);
      if (i.parentElement.classList.toggle("active", r), r)
        i.setAttribute("aria-current", "page");
      else
        i.removeAttribute("aria-current");
    }
    if (e === "notes")
      ws.wake();
    if (e === "dm")
      Or();
  }
  var Vl = vt("#user-panel-settings");
  Vl.onclick = () => {
    vt("#demo-light").checked = document.documentElement.dataset.theme === "light", In(Vl, _i, _i.hidden);
  };
  vt("#demo-light").onchange = () => document.getElementById("theme-toggle").click();
  vt("#demo-large").onchange = (e) => vr.classList.toggle("large", e.target.checked);
  for (let [e, t] of [[Vl, _i], [vt("#composer-emoji"), qr]])
    document.addEventListener("pointerdown", (n) => {
      if (!t.hidden && !t.contains(n.target) && !e.contains(n.target))
        In(e, t, !1);
    }), Bi.addEventListener("keydown", (n) => {
      if (n.key === "Escape" && !t.hidden)
        In(e, t, !1), e.focus({ preventScroll: !0 });
    });
  var Kl = ["Маша", "Даша", "Антон", "Саша"], Di = [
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
  ], Ri = (e) => mt("span", "avatar", Kl[e][0]), xo = vt("#feed"), Yt = vt("#composer-input"), Kr = vt("#message-search"), en = Di[0];
  function th(e, t, n) {
    let r = vt('.rail-slot[data-key="' + e + '"]'), i = r.querySelector("button");
    r.classList.toggle("unread", !!t), i.querySelector(".rail-badge")?.remove();
    let f = Cy.get(e);
    if (Mn(i, t ? f + (e === "notes" ? " · открытых задач: " : " · непрочитанных: ") + t : f), !t)
      return;
    let h = mt("span", "rail-badge", t > 99 ? "99+" : t);
    if (h.dataset.chars = String(h.textContent.length), n)
      h.dataset.tone = n;
    i.append(h);
  }
  var Ar = "", vs = /* @__PURE__ */ new Set;
  function Ii() {
    let e = vt("#convo-list"), t = Di.reduce((f, h) => f + (h.unread || 0), 0);
    th("dm", t), e.replaceChildren();
    function n(f) {
      let h = an("convo", f.title, () => Li(f));
      if (h.prepend(Ri(f.people[1])), f.unread)
        h.append(mt("span", "convo-unread", f.unread));
      return Gn(h, f === en);
    }
    let r = Di.find((f) => f.people.length === 1);
    e.append(Gn(an("convo", r.title, () => Li(r), "favorites"), r === en));
    for (let [f, h] of [["unread", "Непрочитанное"], ["archive", "Архив"]]) {
      let d = an("convo", h, () => {
        Ar = Ar === f ? "" : f, Ii();
      }, f);
      if (f === "unread" && t)
        d.append(mt("span", "convo-unread", t));
      e.append(Gn(d, Ar === f));
    }
    let i = 0;
    for (let f of ["Беседы", "Личные"]) {
      let h = Di.filter((p) => {
        if (p.people.length < 2 || (p.people.length > 2 ? "Беседы" : "Личные") !== f)
          return !1;
        if (Ar === "unread" ? !p.unread : !!p.archived !== (Ar === "archive"))
          return !1;
        return $i(p.title, vt("#convo-search").value);
      });
      if (!h.length)
        continue;
      i += h.length;
      let d = an("list-label", f, () => {
        if (vs.has(f))
          vs.delete(f);
        else
          vs.add(f);
        Ii();
      });
      if (d.append(Tt("expand")), d.setAttribute("aria-expanded", String(!vs.has(f))), e.append(d), !vs.has(f))
        for (let p of h)
          e.append(n(p));
    }
    if (!i)
      e.append(mt("p", "empty", "Бесед не найдено"));
  }
  function nh(e, t, n, r) {
    return an("to-note", "В заметки", () => ws.capture(e, t, n, r), "notes");
  }
  function Vi() {
    if (xo.replaceChildren(), en.messages.forEach(([e, t, n, r], i) => {
      if (!$i(n, Kr.value))
        return;
      let f = mt("article", "msg-row");
      if (f.dataset.index = i, en.messages[i - 1]?.[0] === e && !Kr.value)
        f.classList.add("grouped");
      let h = mt("div", "msg-content"), d = mt("div", "msg-meta");
      if (d.append(mt("strong", "", e ? Kl[e] : "Вы"), mt("time", "", t), nh("dm", en, i, n)), h.append(d, mt("div", "msg-text", n)), r) {
        let v = function() {
          p.textContent = "❤️ " + (r + Number(!!en.liked)), Gn(p, !!en.liked), Mn(p, en.liked ? "Убрать реакцию" : "Поставить сердечко");
        }, p = an("reaction", "", () => {
          en.liked = !en.liked, v();
        });
        v(), h.append(p);
      }
      f.append(Ri(e), h), xo.append(f);
    }), !xo.childElementCount)
      xo.append(mt("p", "empty", "Нет совпадений"));
    xo.scrollTop = Kr.value ? 0 : xo.scrollHeight;
  }
  function ql(e) {
    In(vt("#members-toggle"), vt("#side-panel"), e), vt("#feed-header-identity").setAttribute("aria-expanded", String(e));
  }
  function Li(e) {
    if (en = e, en.unread = 0, Ar === "unread")
      Ar = "";
    Hi(!1), Eo(!1), ql(!1), Kr.value = "", Yt.value = en.draft || "";
    let t = mt("span", "detail-title");
    t.append(mt("strong", "", en.title), mt("small", "", en.people.length === 4 ? "4 участника" : en.people.length === 3 ? "3 участника" : en.people.length === 2 ? "в сети" : "Личные записи")), vt("#feed-header-identity").replaceChildren(Ri(en.people[1] || 0), t), vt("#side-panel-members").replaceChildren(...en.people.map((n) => {
      let r = mt("div", "member", Kl[n]);
      return r.prepend(Ri(n)), r;
    })), Ii(), Vi(), Or();
  }
  vt("#members-toggle").onclick = vt("#feed-header-identity").onclick = () => ql(vt("#side-panel").hidden);
  vt("#side-panel-close").onclick = () => {
    ql(!1), vt("#members-toggle").focus({ preventScroll: !0 });
  };
  vt("#convo-search").oninput = Ii;
  Kr.oninput = Vi;
  function Or() {
    en.draft = Yt.value, Yt.style.height = "auto", Yt.style.height = Math.min(108, Yt.scrollHeight) + "px", vt("#demo-send").hidden = !en.draft.trim();
  }
  Yt.oninput = Or;
  Yt.onkeydown = (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing)
      e.preventDefault(), Yt.form.requestSubmit();
  };
  Yt.form.onsubmit = (e) => {
    e.preventDefault();
    let t = Yt.value.trim();
    if (!t)
      return;
    en.messages.push([0, Zd(), t]), Yt.value = Kr.value = "", Or(), Vi(), Yt.focus({ preventScroll: !0 });
  };
  vt("#composer-emoji").onclick = () => In(vt("#composer-emoji"), qr, qr.hidden);
  for (let e of ["\uD83D\uDE42", "\uD83D\uDE0A", "\uD83D\uDE0D", "\uD83D\uDE02", "\uD83D\uDE05", "\uD83E\uDD73", "\uD83D\uDC4D", "\uD83D\uDE4C", "\uD83D\uDC4F", "\uD83E\uDD1D", "❤️", "✨", "\uD83C\uDFAC", "\uD83C\uDF7F", "☕", "\uD83C\uDF3F"])
    qr.append(an("", e, () => {
      if (Yt.value.length - (Yt.selectionEnd - Yt.selectionStart) + e.length <= Yt.maxLength)
        Yt.setRangeText(e, Yt.selectionStart, Yt.selectionEnd, "end"), Or();
      In(vt("#composer-emoji"), qr, !1), Yt.focus({ preventScroll: !0 });
    }));
  function Ey({ mode: e, item: t, index: n }) {
    if (bs(e), e === "dm")
      vt("#convo-search").value = "", Ar = t.archived ? "archive" : "", Li(t);
    else
      ji(t);
    if (n == null)
      return;
    let r = eh[e].querySelector('[data-index="' + n + '"]');
    if (!r)
      return;
    r.tabIndex = -1, r.focus({ preventScroll: !0 }), r.scrollIntoView({ block: "nearest" }), r.classList.add("jump-flash"), setTimeout(() => r.classList.remove("jump-flash"), 1800);
  }
  var Hl = vt("#composer-ai"), Rn = vt("#composer-ai-input"), Mo = vt("#composer-ai-turns"), Jl = vt("#composer-ai-add");
  function Ul() {
    Rn.style.height = "auto", Rn.style.height = Rn.scrollHeight + "px", Jl.disabled = !Rn.value.trim();
  }
  function Hi(e, t = !1) {
    if (Hl.inert = !e && t, In(vt("#composer-ai-toggle"), Hl, e), In(vt("#composer-emoji"), qr, !1), vt("#composer-chat-row").hidden = e, vt("#composer").classList.toggle("ai-draft", e), e)
      Ul(), Rn.focus({ preventScroll: !0 });
    else
      Rn.value = "", Mo.hidden = !0, Mo.replaceChildren();
  }
  vt("#composer-ai-toggle").onclick = () => Hi(!0);
  vt("#composer-ai-close").onclick = vt("#composer-ai-back").onclick = () => {
    Hi(!1, !0), Or(), Yt.focus({ preventScroll: !0 });
  };
  Rn.oninput = Ul;
  Hl.onkeydown = (e) => {
    if (e.isComposing || e.keyCode === 229)
      return;
    if (e.key === "Escape")
      vt("#composer-ai-close").click();
    else if (e.target === Rn && e.key === "Enter" && !e.shiftKey && !e.altKey) {
      if (e.preventDefault(), !e.repeat)
        Jl.click();
    }
  };
  Jl.onclick = () => {
    if (!Rn.value.trim())
      return;
    Mo.hidden = !1, Mo.append(zc(Rn.value.trim())), Mo.scrollTop = Mo.scrollHeight, Rn.value = "", Ul(), Rn.focus({ preventScroll: !0 });
  };
  vt("#composer-voice").onclick = () => {
    Yt.setRangeText("Давайте встретимся в семь.", Yt.selectionStart, Yt.selectionEnd, "end"), Or(), Yt.focus({ preventScroll: !0 }), Jn("Пример диктовки. Микрофон не включается.");
  };
  vt("#composer-voice-record").onclick = () => {
    en.messages.push([0, Zd(), "Пример расшифровки голосового сообщения · Я уже в пути."]), Kr.value = "", Vi(), Jn("Пример голосового сообщения. Микрофон не включается.");
  };
  vt("#attachment-btn").onclick = () => {
    Yt.setRangeText("Программа.md", Yt.selectionStart, Yt.selectionEnd, "end"), Or(), Jn("Добавили название файла из примера. Его можно открыть в разделе «Документы».");
  };
  var ws = Yd({ $: vt, showList: Eo, setMode: bs, follow: Ey, badge: th }), Gl = [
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
  ], Xn = Gl[0], Co = vt("#transcripts-seg-hl-only"), Xl = vt("#transcripts-seg-filter"), Pi = vt("#demo-report"), Wl = vt("#transcripts-ai-summarize-btn"), Yl = vt("#transcripts-search"), ks = vt("#transcripts-highlights"), zi = vt("#transcripts-filter"), jl = vt("#transcripts-title-input");
  function rh(e) {
    return Math.max(1, e.lines.length - 1) + " мин";
  }
  function Ss() {
    let e = vt("#transcripts-list"), t = mt("div", "transcripts-day-head");
    t.append(mt("strong", "transcripts-day-title", "Сегодня")), e.replaceChildren(t);
    for (let n of Gl) {
      let r = n.lines.filter((h) => h[3]).length;
      if (ks.classList.contains("active") && !r)
        continue;
      if (zi.value !== "all" && n.source !== zi.value)
        continue;
      if (!$i(n.title + " " + n.lines.map((h) => h[2]).join(" "), Yl.value))
        continue;
      let i = an("transcripts-card", "", () => ji(n)), f = mt("div", "transcripts-card-time-row");
      if (f.append(mt("span", "transcripts-card-time", n.time + " · " + rh(n) + " · " + n.type)), r) {
        let h = mt("span", "transcripts-card-mark", r);
        h.prepend(Tt("favorites")), f.append(h);
      }
      i.classList.toggle("selected", n === Xn), i.append(f, mt("div", "transcripts-card-title", n.title || n.lines[0][2])), e.append(Gn(i, n === Xn));
    }
    if (e.childElementCount === 1)
      e.append(mt("p", "transcripts-list-empty", "Нет совпадений"));
  }
  function Wi() {
    let e = vt("#transcripts-segments");
    if (e.replaceChildren(), Xn.lines.forEach((t, n) => {
      let [r, i, f, h] = t;
      if (!h && Co.classList.contains("active") || !$i(f, Xl.value))
        return;
      let d = mt("article", "transcripts-seg");
      d.dataset.index = n, d.dataset.channel = r === "Вы" ? "mic" : "system";
      let p = mt("div", "transcripts-seg-head"), v = mt("div", "transcripts-seg-meta"), y = mt("div", "transcripts-seg-actions"), C = an("transcripts-seg-btn", "", () => {
        if (t[3] = !t[3], Co.classList.contains("active"))
          Wi();
        else
          R();
        Ss();
      }, "favorites");
      function R() {
        Gn(C, !!t[3]), C.classList.toggle("starred", !!t[3]), d.classList.toggle("highlighted", !!t[3]), Mn(C, t[3] ? "Убрать из важных" : "Отметить как важное");
      }
      R();
      let L = nh("transcripts", Xn, n, f);
      L.dataset.segAction = "to-notes", L.classList.add("transcripts-seg-btn");
      let B = mt("span", "transcripts-speaker-btn", r);
      v.append(B, mt("span", "transcripts-seg-time", i)), y.append(L, C), p.append(v, y), d.append(mt("span", "transcripts-seg-dot"), p, mt("p", "transcripts-seg-text", f)), e.append(d);
    }), !e.childElementCount)
      e.append(mt("p", "empty", "Нет подходящих фраз"));
  }
  var oh = vt("#transcripts-rec-btn"), Ny = { mic: "речи", both: "звонка", system: "звука ПК" };
  function sh(e) {
    vt("#transcripts-source-" + e).checked = !0, oh.replaceChildren(Tt({ mic: "voice", both: "call", system: "sound" }[e]), "Открыть пример " + Ny[e]);
  }
  function ji(e) {
    Eo(!1), Xn = e, sh(e.source), jl.value = e.title, vt("#transcripts-info").textContent = "Сегодня, " + e.time + " · " + rh(e) + " · " + e.type, Xl.value = "", Gn(Co, !1), Pi.textContent = e.report, In(Wl, Pi, !1), Ss(), Wi(), vt("#transcripts-detail-scroll").scrollTop = 0;
  }
  oh.onclick = () => {
    Yl.value = "", zi.value = "all", Gn(ks, !1), ji(Gl.find((e) => e.source === vt('[name="transcripts-source"]:checked').value));
  };
  jl.oninput = () => {
    Xn.title = jl.value.trim() || Xn.lines[0][2], Ss();
  };
  for (let e of Fi('[name="transcripts-source"]'))
    e.onchange = () => sh(e.value);
  Xl.oninput = Wi;
  Yl.oninput = zi.onchange = Ss;
  ks.onclick = () => {
    Gn(ks, !ks.classList.contains("active")), Ss();
  };
  Co.onclick = () => {
    Gn(Co, !Co.classList.contains("active")), Wi();
  };
  Wl.onclick = () => {
    In(Wl, Pi, Pi.hidden), vt("#transcripts-detail-scroll").scrollTop = 0;
  };
  vt("#transcripts-to-notes").onclick = () => ws.capture("transcripts", Xn, null, Xn.lines.map(([e, t, n]) => t + " " + e + " — " + n).join(`
`));
  sf({ $: vt, all: Fi, showList: Eo });
  Bi.hidden = !1;
  ji(Xn);
  Li(en);
  bs("dm");
  var ih = () => {
    if (window.location.hash === "#local-search")
      document.getElementById("local-search").open = !0;
  };
  ih();
  window.addEventListener("hashchange", ih);
})();
}
/* End generated preview. */
