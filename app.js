(function () {
  'use strict';

  const THEME_KEY = 'baton-theme';
  const DOWNLOAD_URL = 'https://baton.love/download';
  const RELEASE_API = 'https://api.github.com/repos/clamodev/baton/releases/latest';
  const RELEASE_URL_PREFIX = 'https://github.com/clamodev/baton/releases/';
  const CACHE_KEY = 'baton-release-cache-v1';
  const CACHE_TTL_MS = 10 * 60 * 1000;
  const FETCH_TIMEOUT_MS = 5000;

  function readStorage(storage, key) {
    try {
      return storage.getItem(key);
    } catch (_err) {
      return null;
    }
  }

  function writeStorage(storage, key, value) {
    try {
      storage.setItem(key, value);
      return true;
    } catch (_err) {
      return false;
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
      const isLight = normalized === 'light';
      toggle.setAttribute('aria-pressed', String(isLight));
      toggle.setAttribute(
        'aria-label',
        isLight ? 'Переключить на тёмную тему' : 'Переключить на светлую тему'
      );
    }

    if (persist) {
      writeStorage(window.localStorage, THEME_KEY, normalized);
    }
  }

  function initThemeToggle() {
    const saved = readStorage(window.localStorage, THEME_KEY);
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
    const field = document.createElement('textarea');
    field.value = text;
    field.setAttribute('readonly', '');
    field.style.position = 'fixed';
    field.style.top = '-9999px';
    field.style.left = '-9999px';
    document.body.appendChild(field);
    field.select();
    let copied = false;
    try {
      copied = document.execCommand('copy');
    } catch (_err) {
      copied = false;
    }
    document.body.removeChild(field);
    return copied;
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

    button.addEventListener('click', function () {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        navigator.clipboard.writeText(DOWNLOAD_URL).then(
          function () { showFeedback(true); },
          function () { showFeedback(fallbackCopyText(DOWNLOAD_URL)); }
        );
      } else {
        showFeedback(fallbackCopyText(DOWNLOAD_URL));
      }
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

    const mockTitle = document.getElementById('mock-window-title');
    if (mockTitle) {
      mockTitle.setAttribute('data-version', info.tag);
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
      info.htmlUrl.startsWith(RELEASE_URL_PREFIX)
    ) {
      releaseLink.setAttribute('href', info.htmlUrl);
    }
  }

  function readCachedRelease() {
    const raw = readStorage(window.sessionStorage, CACHE_KEY);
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

  function extractReleaseInfo(payload) {
    if (!payload || typeof payload !== 'object') return null;
    const tag = typeof payload.tag_name === 'string' ? payload.tag_name.trim() : '';
    if (!tag) return null;

    let sizeBytes = 0;
    if (Array.isArray(payload.assets)) {
      const exact = payload.assets.find(function (asset) {
        return typeof asset?.name === 'string' && asset.name.toLowerCase() === 'baton.exe';
      });
      const fallback = payload.assets.find(function (asset) {
        return typeof asset?.name === 'string' && asset.name.toLowerCase().endsWith('.exe');
      });
      const chosen = exact ?? fallback;
      if (typeof chosen?.size === 'number' && chosen.size > 0) {
        sizeBytes = chosen.size;
      }
    }

    const htmlUrl = typeof payload.html_url === 'string' ? payload.html_url : '';
    const publishedAt = typeof payload.published_at === 'string' ? payload.published_at : '';

    return {
      fetchedAt: Date.now(),
      tag: tag,
      sizeBytes: sizeBytes,
      publishedAt: publishedAt,
      htmlUrl: htmlUrl,
    };
  }

  async function initReleaseMetadata() {
    const cached = readCachedRelease();
    if (cached) {
      applyReleaseInfo(cached);
      return;
    }

    if (typeof window.fetch !== 'function') return;

    const controller = typeof window.AbortController === 'function'
      ? new AbortController()
      : null;
    const timer = controller
      ? window.setTimeout(function () { controller.abort(); }, FETCH_TIMEOUT_MS)
      : 0;

    try {
      const response = await window.fetch(RELEASE_API, {
        headers: { Accept: 'application/vnd.github+json' },
        signal: controller ? controller.signal : undefined,
      });
      if (!response.ok) return;
      const payload = await response.json();
      const info = extractReleaseInfo(payload);
      if (!info) return;
      writeStorage(window.sessionStorage, CACHE_KEY, JSON.stringify(info));
      applyReleaseInfo(info);
    } catch (_err) {
      return;
    } finally {
      if (timer) window.clearTimeout(timer);
    }
  }

  initThemeToggle();
  initCopyButton();
  initReleaseMetadata();
})();
