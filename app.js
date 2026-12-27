/**
 * ============================================================================
 * HỆ THỐNG TRA CỨU GIẤY CHỨNG NHẬN ĐIỆN TỬ — FRONTEND LOGIC
 * Đơn vị: Đoàn Thanh niên – Hội Sinh viên Trường Đại học Tây Nguyên
 * ============================================================================
 */
(function () {
  'use strict';

  const CONFIG = window.APP_CONFIG || {};
  const API_MODE = (
    CONFIG.mode ||
    (CONFIG.gasUrl ? 'gas' : CONFIG.apiBaseUrl ? 'node' : 'unconfigured')
  ).toLowerCase();
  function sanitizeGasEndpoint(rawUrl) {
    const s = String(rawUrl || '').trim();
    if (!s) return '';
    try {
      const parsed = new URL(s);
      if (parsed.protocol !== 'https:') return '';
      const host = parsed.hostname.toLowerCase();
      if (host !== 'script.google.com' && host !== 'script.googleusercontent.com') return '';
      return parsed.href;
    } catch (_) {
      return '';
    }
  }

  function sanitizeApiBaseUrl(rawUrl) {
    const s = String(rawUrl || '').trim().replace(/\/+$/, '');
    if (!s) return '';
    try {
      const parsed = new URL(s, window.location.origin);
      const isLocal = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
      if (parsed.protocol !== 'https:' && !(isLocal && parsed.protocol === 'http:')) {
        return '';
      }
      return parsed.href.replace(/\/+$/, '');
    } catch (_) {
      return '';
    }
  }

  const GAS_URL = sanitizeGasEndpoint(CONFIG.gasUrl);
  const API_BASE_URL = sanitizeApiBaseUrl(CONFIG.apiBaseUrl);
  const REQUEST_TIMEOUT_MS = Number(CONFIG.timeoutMs) > 0 ? Number(CONFIG.timeoutMs) : 30000;
  const INITIAL_VISIBLE_PROGRAMS = 6;
  const FILTER_DEBOUNCE_MS = 120;
  const MODAL_CLOSE_DURATION_MS = 210;

  // Cấu hình tối ưu nền (cache danh mục công khai, làm ấm chỉ mục, kiểm tra sức khỏe & retry lỗi tạm thời)
  const PROGRAMS_SESSION_CACHE_KEY = 'ttn_cert_programs_cache_v1';
  const PROGRAMS_CACHE_TTL_MS = 5 * 60 * 1000;
  const WARM_TTL_MS = 5 * 60 * 1000;
  const WARM_DEBOUNCE_MS = 220;
  const WARM_TIMEOUT_MS = 18000;
  const HEALTH_POLL_INTERVAL_MS = 4 * 60 * 1000;
  const HEALTH_TIMEOUT_MS = 8000;
  const SEARCH_MAX_RETRIES = 2;
  const SEARCH_BUSY_MAX_RETRIES = 1;
  const SEARCH_RETRY_DELAY_MS = 600;
  const SEARCH_SUBMIT_DEDUP_MS = 250;
  const SEARCH_MEM_CACHE_TTL_MS = 45 * 1000;
  const SEARCH_MEM_CACHE_MAX_ITEMS = 20;
  const ALLOWED_CERTIFICATE_HOSTS = Object.freeze({
    'drive.google.com': true,
    'docs.google.com': true,
    'drive.usercontent.google.com': true,
    'lh3.googleusercontent.com': true,
    'lh4.googleusercontent.com': true,
    'lh5.googleusercontent.com': true,
    'lh6.googleusercontent.com': true,
  });
  const DEFAULT_RESULT_NOTE_TEXT =
    'Bạn vui lòng kiểm tra thông tin cá nhân trên giấy chứng nhận, sau đó chọn Tải xuống để lưu về thiết bị cá nhân. Đường dẫn lưu trữ có thể thay đổi hoặc ngừng hoạt động sau thời gian triển khai.';
  const RESULT_NOTE_TEXT =
    typeof CONFIG.storageNoticeText === 'string' && CONFIG.storageNoticeText.trim()
      ? CONFIG.storageNoticeText.trim()
      : DEFAULT_RESULT_NOTE_TEXT;

  const state = {
    programs: [],
    programsLoaded: false,
    programsError: null,
    syncedAt: '',
    cacheVersion: '',
    lastProgramsFetchAt: 0,
    searchMemCache: new Map(),
    selectedProgramId: '',
    filterQuery: '',
    showAllPrograms: false,
    isSearching: false,
    searchRequestSeq: 0,
    activeSearchKey: '',
    lastSubmitKey: '',
    lastSubmitAt: 0,
    activeProgramsController: null,
    activeSearchController: null,
    activeLoadMoreController: null,
    activeWarmController: null,
    activeHealthController: null,
    healthPollTimer: null,
    healthInitialTimer: null,
    warmDebounceTimer: null,
    warmedPrograms: Object.create(null),
    warmInFlight: Object.create(null),
    recalcLayout: null,
    layoutObserver: null,
    modalOpenFrames: new WeakMap(),
    modalCloseTimers: new WeakMap(),
    lastFocusedElement: null,
    highlightTimer: null,
    focusTimer: null,
    filterDebounceTimer: null,
    shakeTimers: new WeakMap(),
    cardSelectTimers: new WeakMap(),
    modalCloseCleanups: new WeakMap(),
    modalHeightAnimFrame: null,
    navBackdropTimer: null,
    navBackdropFrame: null,
    revealObserver: null,
    ambientObserver: null,
    navListObserver: null,
    clickFeedbackTimers: new WeakMap(),
    urlParamApplied: false,
    copyTimers: new WeakMap(),
    hotlineTooltipTimers: new WeakMap(),
    hasCompletedSearch: false,
    lastActiveSectionId: 'lookup',
    lastScrollY: 0,
    headerHidden: false,
    tickerTimer: null,
    tickerSwapTimer: null,
    tickerPrograms: [],
    tickerIndex: 0,
    tickerPaused: false,
    statCountFrame: null,
    statProgramsAnimatedTo: null,
    statOdometer: {
      count: null,
      cols: [],
      rolled: false,
      inView: false,
      busyAt: 0,
    },
    guideFlowPlayed: false,
    guideObserver: null,
    guideFlowTimers: [],
    guideFlowRaf: 0,
    guideFlowResizeTimer: null,
    settleGuideFlowInstant: null,
    odometerObserver: null,
    faqStageAnimTimers: [],
    faqStageResizeTimer: null,
    syncHeroStreamPlayback: null,
    updateFaqRail: null,
    selectFaqStageItem: null,
    syncFaqStage: null,
    warmSeq: 0,
    lastSearchOptions: null,
    searchLoadingTimers: [],
    errorCountdownTimer: null,
    programCardMap: new Map(),
    programsRenderedKey: '',
    serverVerified: false,
    healthConsecutiveFailures: 0,
    reconnectingStatus: false,
    pendingReconnectHealthCheck: false,
    activePagination: null,
    sessionId: getOrCreateSessionId(),
  };

  const els = {
    header: document.getElementById('site-header'),
    scrollProgress: document.getElementById('scroll-progress'),
    navToggle: document.getElementById('nav-toggle'),
    navMenu: document.getElementById('nav-menu'),
    navBackdrop: document.getElementById('nav-backdrop'),
    navLinks: Array.from(document.querySelectorAll('.nav-link')),

    inappBanner: document.getElementById('inapp-banner'),
    inappCopyBtn: document.getElementById('inapp-copy-btn'),
    inappDismissBtn: document.getElementById('inapp-dismiss-btn'),

    lookupCard: document.getElementById('lookup-card'),
    lookupStatusLive: document.getElementById('lookup-status-live'),
    heroTicker: document.getElementById('hero-program-ticker'),
    heroTickerBtn: document.getElementById('hero-ticker-btn'),
    heroTickerText: document.getElementById('hero-ticker-text'),
    faqRailThumb: document.getElementById('faq-rail-thumb'),
    lookupForm: document.getElementById('lookup-form'),
    programSelect: document.getElementById('program-select'),
    programRefreshBtn: document.getElementById('program-refresh-btn'),
    fullnameInput: document.getElementById('fullname-input'),
    fullnameClearBtn: document.getElementById('fullname-clear-btn'),
    fullnameError: document.getElementById('fullname-error'),
    formAlert: document.getElementById('form-alert'),
    submitBtn: document.getElementById('submit-btn'),
    submitLabel: document.querySelector('#submit-btn .btn-submit__label'),

    statPrograms: document.getElementById('stat-programs'),
    statProgramsCard: document.getElementById('stat-programs-card'),
    overviewSection: document.getElementById('overview'),
    statStatusDot: document.getElementById('stat-status-dot'),
    statStatusText: document.getElementById('stat-status-text'),

    programFilterInput: document.getElementById('program-filter-input'),
    programFilterClear: document.getElementById('program-filter-clear'),
    programsDirectoryRefresh: document.getElementById('programs-directory-refresh'),
    programsDirectoryGrid: document.getElementById('programs-directory-grid'),
    programsDirectoryFooter: document.getElementById('programs-directory-footer'),
    programsToggleMore: document.getElementById('programs-toggle-more'),

    resultModal: document.getElementById('result-modal'),
    resultModalBackdrop: document.getElementById('result-modal-backdrop'),
    modalStatusLive: document.getElementById('modal-status-live'),
    resultModalIcon: document.getElementById('result-modal-icon'),
    resultModalBadge: document.getElementById('result-modal-badge'),
    resultModalTitle: document.getElementById('result-modal-title'),
    resultModalClose: document.getElementById('result-modal-close'),
    resultModalBody: document.getElementById('result-modal-body'),
    resultModalFooter: document.getElementById('result-modal-footer'),

    navIndicator: document.getElementById('nav-indicator'),
    programsStatusLive: document.getElementById('programs-status-live'),
    overviewHealthNotice: document.getElementById('overview-health-notice'),
    overviewHealthNoticeText: document.getElementById('overview-health-notice-text'),
    directorySearch: document.querySelector('.directory-search'),
    faqSearchInput: document.getElementById('faq-search-input'),
    faqSearchClear: document.getElementById('faq-search-clear'),
    faqStatusLive: document.getElementById('faq-status-live'),
    faqEmptyState: document.getElementById('faq-empty-state'),
    faqEmptyClear: document.getElementById('faq-empty-clear'),
    faqStageFrame: document.getElementById('faq-stage-frame'),
    faqStageIndex: document.getElementById('faq-stage-index'),
    faqStageQuestion: document.getElementById('faq-stage-question'),
    faqStageAnswer: document.getElementById('faq-stage-answer'),
    faqConnectorNode: document.getElementById('faq-connector-node'),
    guideSection: document.getElementById('guide'),
    guideGrid: document.getElementById('guide-grid'),
    guideFlowSvg: document.getElementById('guide-flow-svg'),
    guideBlueprint: document.getElementById('guide-blueprint'),
    siteFooter: document.getElementById('site-footer'),
    footerBlueprint: document.getElementById('footer-blueprint'),

    toastContainer: document.getElementById('toast-container'),
    mobileDock: document.getElementById('mobile-bottom-dock'),
    mobileDockLinks: Array.from(document.querySelectorAll('#mobile-bottom-dock .mobile-dock__item')),
    backToTop: document.getElementById('back-to-top'),
  };

  /* ========================================================================
     Tiện ích chung
     ======================================================================== */
  function generateRandomToken() {
    try {
      if (window.crypto && typeof window.crypto.getRandomValues === 'function') {
        const bytes = new Uint8Array(8);
        window.crypto.getRandomValues(bytes);
        return Array.from(bytes, function (b) {
          return b.toString(16).padStart(2, '0');
        }).join('');
      }
    } catch (_) {
      // Dự phòng nếu môi trường không hỗ trợ Web Crypto API
    }
    return Math.random().toString(36).slice(2, 10) + Math.random().toString(36).slice(2, 6);
  }

  function getOrCreateSessionId() {
    const key = 'ttn_cert_session_id';
    try {
      let existing = window.sessionStorage.getItem(key);
      if (!existing || !/^[a-zA-Z0-9_-]{8,64}$/.test(existing)) {
        existing = 'sess_' + Date.now().toString(36) + '_' + generateRandomToken();
        window.sessionStorage.setItem(key, existing);
      }
      return existing;
    } catch (_) {
      return 'sess_' + Date.now().toString(36) + '_' + generateRandomToken();
    }
  }

  function sanitizeInputName(value) {
    return String(value || '')
      .normalize('NFC')
      .replace(/[\u00AD\u200B-\u200D\u2060\uFEFF]/g, '')
      .replace(/[\u2018\u2019\u02BC\u2032]/g, "'")
      .replace(/[\u2010-\u2015\u2212]/g, '-')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function normalizeText(value) {
    return sanitizeInputName(value)
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/g, 'd')
      .replace(/Đ/g, 'D')
      .toLowerCase();
  }

  function hasVietnameseDiacritics(value) {
    const cleaned = sanitizeInputName(value).normalize('NFC').toLowerCase();
    return cleaned !== normalizeText(cleaned);
  }

  function hasLetters(value) {
    const str = sanitizeInputName(value);
    try {
      return /\p{L}/u.test(str);
    } catch (_) {
      return /[a-zA-ZÀ-ỹ]/.test(str);
    }
  }

  function isSafeCertificateUrl(url) {
    if (typeof url !== 'string' || !url.trim()) return false;
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== 'https:') return false;
      if (parsed.username || parsed.password) return false;
      const host = parsed.hostname.toLowerCase();
      if (!ALLOWED_CERTIFICATE_HOSTS[host]) return false;
      if (host === 'drive.google.com') {
        const path = parsed.pathname || '';
        if (/^\/file\/d\/[a-zA-Z0-9_-]{1,150}\/(?:view|preview)$/.test(path)) {
          return true;
        }
        if (path === '/uc') {
          const idParam = parsed.searchParams.get('id') || '';
          const exportParam = parsed.searchParams.get('export') || '';
          return exportParam === 'download' && /^[a-zA-Z0-9_-]{1,150}$/.test(idParam);
        }
        return false;
      }
      return Boolean(parsed.pathname && parsed.pathname !== '/');
    } catch (_) {
      return false;
    }
  }

  function hasValidCertificateLink(match) {
    return Boolean(
      match && (isSafeCertificateUrl(match.viewUrl) || isSafeCertificateUrl(match.downloadUrl))
    );
  }

  function formatFileSizeVi(bytes) {
    const n = Number(bytes);
    if (!Number.isFinite(n) || n <= 0) return '';
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return Math.round(n / 1024) + ' KB';
    return (n / (1024 * 1024)).toFixed(1).replace('.', ',') + ' MB';
  }

  function isTouchCoarsePointer() {
    return Boolean(
      window.matchMedia && window.matchMedia('(hover: none) and (pointer: coarse)').matches
    );
  }

  function isInAppBrowser() {
    const ua = navigator.userAgent || navigator.vendor || window.opera || '';
    return /FBAN|FBAV|FB_IAB|FBIOS|Instagram|Zalo|Line\/|BytedanceWebview|TikTok|Musical_ly|Messenger|;\s*wv\)/i.test(ua);
  }

  function isReducedMotionPreferred() {
    return Boolean(
      window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    );
  }

  function triggerShake(el) {
    if (!el || isReducedMotionPreferred()) return;
    const prevTimer = state.shakeTimers.get(el);
    if (prevTimer) window.clearTimeout(prevTimer);
    el.classList.remove('is-shaking');
    void el.offsetWidth;
    el.classList.add('is-shaking');
    const nextTimer = window.setTimeout(function () {
      el.classList.remove('is-shaking');
      state.shakeTimers.delete(el);
    }, 400);
    state.shakeTimers.set(el, nextTimer);
  }

  function announceLiveStatus(message) {
    const text = message || '';
    const isModalOpen = Boolean(els.resultModal && !els.resultModal.hidden && els.modalStatusLive);
    const target = isModalOpen ? els.modalStatusLive : els.lookupStatusLive;
    if (!target) return;
    if (target.textContent === text && text) {
      target.textContent = '';
      window.requestAnimationFrame(function () {
        target.textContent = text;
      });
    } else {
      target.textContent = text;
    }
  }

  function syncStepCompletionUI() {
    if (els.programSelect) {
      const hasSelection = Boolean(els.programSelect.value);
      els.programSelect.classList.toggle('is-placeholder', !hasSelection);
      els.programSelect.classList.toggle('has-value', hasSelection);
      const group = els.programSelect.closest('.form-group');
      if (group) {
        group.classList.toggle('is-done', hasSelection);
      }
    }
    if (els.fullnameInput) {
      const val = sanitizeInputName(els.fullnameInput.value);
      const isNameValid = val.length >= 2 && val.length <= 100 && hasLetters(val);
      if (els.fullnameClearBtn) {
        els.fullnameClearBtn.hidden = !els.fullnameInput.value.length;
      }
      if (!els.fullnameInput.classList.contains('is-invalid')) {
        els.fullnameInput.classList.toggle('is-valid', isNameValid);
      }
      const group = els.fullnameInput.closest('.form-group');
      if (group) {
        group.classList.toggle('is-done', isNameValid);
      }
    }
    // Khu vực Hướng dẫn giữ vai trò tham chiếu tĩnh, không thay đổi trạng thái theo biểu mẫu
  }

  /* Lucian UX/UI Prompt #435 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#435 */
  function showToast(message, type) {
    if (!els.toastContainer || !message) return;
    const activeToasts = Array.from(els.toastContainer.children).filter(function (node) {
      return !node.classList.contains('is-leaving');
    });
    while (activeToasts.length >= 3) {
      const oldest = activeToasts.shift();
      if (oldest && typeof oldest._dismissToast === 'function') {
        oldest._dismissToast();
      } else if (oldest && oldest.parentNode) {
        oldest.parentNode.removeChild(oldest);
      }
    }

    const isError = type === 'error';
    const isWarning = type === 'warning';
    const toast = document.createElement('div');
    toast.className =
      'toast u435-t' +
      (isError ? ' toast--error' : isWarning ? ' toast--warning' : ' is-in');
    toast.setAttribute('role', isError ? 'alert' : 'status');
    toast.setAttribute('aria-atomic', 'true');

    const icon = document.createElement('span');
    icon.className = 'toast__icon u435-ic';
    icon.setAttribute('aria-hidden', 'true');
    icon.innerHTML = isError
      ? '<span class="err"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"></circle><line x1="12" y1="8" x2="12" y2="12"></line><line x1="12" y1="16" x2="12.01" y2="16"></line></svg></span>'
      : isWarning
        ? '<span class="warn"><svg viewBox="0 0 24 24"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"></path><line x1="12" y1="9" x2="12" y2="13"></line><line x1="12" y1="17" x2="12.01" y2="17"></line></svg></span>'
        : '<span class="ok"><svg viewBox="0 0 24 24"><path d="m6 12.5 4 4 8-9"/></svg></span>';

    const text = document.createElement('span');
    text.className = 'toast__text';
    text.textContent = message;

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'toast__close u435-x';
    closeBtn.setAttribute('aria-label', 'Đóng thông báo');
    closeBtn.innerHTML =
      '<svg viewBox="0 0 24 24" aria-hidden="true">' +
      '<path d="M6 6l12 12M18 6 6 18"/>' +
      '</svg>';

    const progress = document.createElement('span');
    progress.className = 'toast__progress u435-pb';
    progress.setAttribute('aria-hidden', 'true');
    const progressBar = document.createElement('i');
    progress.appendChild(progressBar);

    const durationMs = isError ? 6000 : 3400;
    toast.style.setProperty('--toast-duration', durationMs + 'ms');

    let removed = false;
    let remainingMs = durationMs;
    let startedAt = Date.now();
    let autoTimer = null;
    let isPaused = false;
    let swipeDx = 0;

    function dismissToast(swipeDir) {
      if (removed) return;
      removed = true;
      if (autoTimer) {
        window.clearTimeout(autoTimer);
        autoTimer = null;
      }
      if (isReducedMotionPreferred()) {
        if (toast.parentNode) toast.parentNode.removeChild(toast);
        return;
      }
      if (swipeDir && typeof toast.animate === 'function') {
        toast.style.pointerEvents = 'none';
        toast.classList.add('is-leaving');
        const dist = 320;
        let swipeDone = false;
        const finishSwipeRemove = function () {
          if (swipeDone) return;
          swipeDone = true;
          if (toast.parentNode) toast.parentNode.removeChild(toast);
        };
        const anim = toast.animate(
          [
            { transform: 'translate3d(' + swipeDx.toFixed(1) + 'px, 0, 0)', opacity: Number(toast.style.opacity) || 1 },
            { transform: 'translate3d(' + (swipeDir * dist) + 'px, 0, 0) rotate(' + (swipeDir * 5) + 'deg)', opacity: 0 },
          ],
          { duration: 220, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'forwards' }
        );
        anim.onfinish = finishSwipeRemove;
        anim.oncancel = finishSwipeRemove;
        window.setTimeout(finishSwipeRemove, 320);
        return;
      }
      let cleaned = false;
      const cleanup = function () {
        if (cleaned) return;
        cleaned = true;
        toast.removeEventListener('animationend', cleanup);
        if (toast.parentNode) toast.parentNode.removeChild(toast);
      };
      toast.addEventListener('animationend', cleanup);
      toast.classList.add('is-leaving');
      window.setTimeout(cleanup, 280);
    }
    toast._dismissToast = dismissToast;

    function startTimer() {
      if (removed || autoTimer) return;
      startedAt = Date.now();
      autoTimer = window.setTimeout(function () {
        dismissToast(0);
      }, Math.max(200, remainingMs));
    }

    function pauseTimer() {
      if (removed || isPaused) return;
      isPaused = true;
      toast.classList.add('is-paused');
      if (autoTimer) {
        window.clearTimeout(autoTimer);
        autoTimer = null;
      }
      remainingMs = Math.max(200, remainingMs - (Date.now() - startedAt));
    }

    function resumeTimer() {
      if (removed || !isPaused) return;
      isPaused = false;
      toast.classList.remove('is-paused');
      startTimer();
    }

    // Kéo ngang để đóng thông báo (Lucian #435 swipe-to-dismiss)
    let dragging = false;
    let startX = 0;
    let trail = [];
    toast.addEventListener('pointerdown', function (e) {
      if (e.button !== 0 || e.target.closest('button') || removed) return;
      dragging = true;
      startX = e.clientX;
      swipeDx = 0;
      trail = [[e.clientX, e.timeStamp]];
      toast.classList.add('is-drag');
      pauseTimer();
      try {
        toast.setPointerCapture(e.pointerId);
      } catch (_) {
        // Bỏ qua nếu trình duyệt không hỗ trợ pointer capture
      }
    });
    toast.addEventListener('pointermove', function (e) {
      if (!dragging) return;
      swipeDx = e.clientX - startX;
      trail.push([e.clientX, e.timeStamp]);
      if (trail.length > 5) trail.shift();
      toast.style.setProperty('--x', swipeDx.toFixed(1) + 'px');
      toast.style.opacity = String(Math.max(0.35, 1 - Math.abs(swipeDx) / 300));
    });
    function finishDrag() {
      if (!dragging) return;
      dragging = false;
      const firstPt = trail[0];
      const lastPt = trail[trail.length - 1];
      const velocity =
        lastPt && firstPt && lastPt[1] > firstPt[1]
          ? (lastPt[0] - firstPt[0]) / (lastPt[1] - firstPt[1])
          : 0;
      if (Math.abs(swipeDx) > 80 || Math.abs(velocity) > 0.6) {
        const dir = (Math.abs(velocity) > 0.6 ? velocity : swipeDx) > 0 ? 1 : -1;
        dismissToast(dir);
        return;
      }
      toast.classList.remove('is-drag');
      toast.style.setProperty('--x', '0px');
      toast.style.opacity = '';
      swipeDx = 0;
      resumeTimer();
    }
    toast.addEventListener('pointerup', finishDrag);
    toast.addEventListener('pointercancel', finishDrag);

    toast.addEventListener('mouseenter', pauseTimer);
    toast.addEventListener('mouseleave', resumeTimer);
    toast.addEventListener('focusin', pauseTimer);
    toast.addEventListener('focusout', function (e) {
      if (!toast.contains(e.relatedTarget)) {
        resumeTimer();
      }
    });
    toast.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        e.preventDefault();
        dismissToast(0);
      }
    });

    closeBtn.addEventListener('click', function () {
      dismissToast(0);
    });

    startTimer();

    toast.appendChild(icon);
    toast.appendChild(text);
    toast.appendChild(closeBtn);
    toast.appendChild(progress);
    els.toastContainer.appendChild(toast);
  }

  async function copyText(text) {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch (_) {
        // Dự phòng cho trình duyệt cũ hoặc trình duyệt tích hợp
      }
    }

    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.top = '0';
    textarea.style.left = '-9999px';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    try {
      textarea.setSelectionRange(0, textarea.value.length);
    } catch (_) {
      // Bỏ qua nếu trình duyệt không hỗ trợ setSelectionRange
    }

    let copied = false;
    try {
      copied = document.execCommand('copy');
    } catch (_) {
      copied = false;
    }
    document.body.removeChild(textarea);
    return Boolean(copied);
  }

  function setOverviewHealthNotice(message) {
    if (!els.overviewHealthNotice || !els.overviewHealthNoticeText) return;
    if (!message) {
      els.overviewHealthNotice.hidden = true;
      els.overviewHealthNoticeText.textContent = '';
      return;
    }
    els.overviewHealthNoticeText.textContent = message;
    els.overviewHealthNotice.hidden = false;
  }

  function setStatus(status, label, customNotice) {
    state.reconnectingStatus = false;
    if (els.statStatusDot) {
      els.statStatusDot.className = 'status-dot status-dot--' + status;
    }
    if (els.statStatusText) {
      els.statStatusText.textContent = label;
    }
    if (status === 'error') {
      setOverviewHealthNotice(
        customNotice ||
          'Hệ thống đang tạm gián đoạn kết nối danh mục chương trình — vui lòng thử làm mới sau ít giây.'
      );
    } else if (status === 'degraded') {
      setOverviewHealthNotice(
        customNotice ||
          'Một số chương trình đang được cập nhật chỉ mục — bạn vẫn có thể tra cứu hoặc thử lại sau ít phút.'
      );
    } else {
      setOverviewHealthNotice('');
    }
  }

  function showFormAlert(message, variant) {
    if (!els.formAlert) return;
    if (!message) {
      els.formAlert.hidden = true;
      els.formAlert.innerHTML = '';
      els.formAlert.className = 'form-alert';
      return;
    }
    const type = variant || 'error';
    els.formAlert.innerHTML = '';
    els.formAlert.className = 'form-alert form-alert--' + type;

    const icon = document.createElement('span');
    icon.className = 'form-alert__icon';
    icon.setAttribute('aria-hidden', 'true');
    icon.innerHTML =
      type === 'warning'
        ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="8" x2="12" y2="12"></line><line x1="12" y1="16" x2="12.01" y2="16"></line></svg>'
        : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1"><circle cx="12" cy="12" r="10"></circle><line x1="15" y1="9" x2="9" y2="15"></line><line x1="9" y1="9" x2="15" y2="15"></line></svg>';

    const text = document.createElement('span');
    text.textContent = message;

    els.formAlert.appendChild(icon);
    els.formAlert.appendChild(text);
    els.formAlert.hidden = false;
  }

  function setProgramFieldInvalid(isInvalid) {
    if (!els.programSelect) return;
    els.programSelect.classList.toggle('is-invalid', Boolean(isInvalid));
    if (isInvalid) {
      els.programSelect.setAttribute('aria-invalid', 'true');
      els.programSelect.setAttribute('aria-describedby', 'form-alert');
    } else {
      els.programSelect.removeAttribute('aria-invalid');
      els.programSelect.removeAttribute('aria-describedby');
    }
  }

  function setFieldError(message) {
    if (!els.fullnameError || !els.fullnameInput) return;
    const wrapper = els.fullnameInput.closest('.input-wrapper');
    if (!message) {
      els.fullnameError.hidden = true;
      els.fullnameError.textContent = '';
      els.fullnameInput.classList.remove('is-invalid');
      els.fullnameInput.removeAttribute('aria-invalid');
      if (wrapper) wrapper.classList.remove('has-error');
      return;
    }
    els.fullnameError.textContent = message;
    els.fullnameError.hidden = false;
    els.fullnameInput.classList.remove('is-valid');
    els.fullnameInput.classList.add('is-invalid');
    els.fullnameInput.setAttribute('aria-invalid', 'true');
    if (wrapper) wrapper.classList.add('has-error');
  }

  function updateSubmitAvailability() {
    if (!els.submitBtn) return;
    const isBusy = state.isSearching || els.submitBtn.classList.contains('is-loading');
    const canSubmit = state.programsLoaded && state.programs.length > 0 && !isBusy;
    els.submitBtn.disabled = isBusy;
    els.submitBtn.setAttribute('aria-disabled', canSubmit ? 'false' : 'true');
    els.submitBtn.classList.toggle('is-disabled-soft', !canSubmit && !isBusy);
  }

  /* ========================================================================
     Bộ nhớ đệm phiên cho danh mục chương trình công khai (không lưu dữ liệu cá nhân)
     ======================================================================== */
  function readProgramsSessionCache() {
    try {
      const raw = window.sessionStorage.getItem(PROGRAMS_SESSION_CACHE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (
        !parsed ||
        parsed.endpoint !== buildProgramsEndpoint(false) ||
        !Array.isArray(parsed.programs) ||
        !parsed.programs.length ||
        typeof parsed.savedAt !== 'number'
      ) {
        return null;
      }
      if (Date.now() - parsed.savedAt > PROGRAMS_CACHE_TTL_MS) {
        return null;
      }
      return parsed;
    } catch (_) {
      return null;
    }
  }

  function writeProgramsSessionCache(programs, syncedAt) {
    try {
      const payload = {
        endpoint: buildProgramsEndpoint(false),
        programs: programs,
        syncedAt: syncedAt || '',
        savedAt: Date.now(),
      };
      window.sessionStorage.setItem(PROGRAMS_SESSION_CACHE_KEY, JSON.stringify(payload));
    } catch (_) {
      // Bỏ qua nếu trình duyệt chặn sessionStorage hoặc hết dung lượng
    }
  }

  function clearProgramsSessionCache() {
    try {
      window.sessionStorage.removeItem(PROGRAMS_SESSION_CACHE_KEY);
    } catch (_) {
      // Bỏ qua
    }
  }

  function makeSearchCacheKey(programId, fullName) {
    return programId + '::' + sanitizeInputName(fullName).normalize('NFC').toLowerCase();
  }

  function readSearchMemCache(programId, fullName) {
    const key = makeSearchCacheKey(programId, fullName);
    const entry = state.searchMemCache.get(key);
    if (!entry) return null;
    if (Date.now() - entry.savedAt > SEARCH_MEM_CACHE_TTL_MS) {
      state.searchMemCache.delete(key);
      return null;
    }
    return entry.data;
  }

  function writeSearchMemCache(programId, fullName, data) {
    // Không lưu cache kết quả not_found để người dùng có thể tra ngay giấy chứng nhận vừa được tải lên Drive
    if (!data || data.status !== 'ok' || !Array.isArray(data.matches) || !data.matches.length) return;
    const key = makeSearchCacheKey(programId, fullName);
    if (state.searchMemCache.size >= SEARCH_MEM_CACHE_MAX_ITEMS) {
      const oldestKey = state.searchMemCache.keys().next().value;
      if (oldestKey !== undefined) state.searchMemCache.delete(oldestKey);
    }
    state.searchMemCache.set(key, {
      data: data,
      savedAt: Date.now(),
    });
  }

  function clearSearchMemCache() {
    state.searchMemCache.clear();
  }

  function syncServerCacheVersion(nextVersion) {
    const ver = typeof nextVersion === 'string' ? nextVersion.trim() : '';
    if (!ver) return;
    if (state.cacheVersion && state.cacheVersion !== ver) {
      clearSearchMemCache();
      state.warmedPrograms = Object.create(null);
    }
    state.cacheVersion = ver;
  }

  /* ========================================================================
     Fetch có kiểm soát timeout & phân loại lỗi rõ ràng
     ======================================================================== */
  async function fetchJsonWithTimeout(url, options, timeoutMs, externalController) {
    const controller = externalController || new AbortController();
    let didTimeout = false;

    const timerId = window.setTimeout(function () {
      didTimeout = true;
      controller.abort();
    }, timeoutMs);

    try {
      const fetchOpts = Object.assign({}, options || {}, { signal: controller.signal });
      const response = await fetch(url, fetchOpts);
      const rawText = await response.text();

      let parsed = null;
      try {
        parsed = rawText ? JSON.parse(rawText) : null;
      } catch (_) {
        parsed = null;
      }

      if (!response.ok) {
        const errMsg =
          (parsed && parsed.error && parsed.error.message) ||
          'Không thể xử lý yêu cầu tra cứu. Vui lòng thử lại sau.';
        const httpErr = new Error(errMsg);
        httpErr.code = 'E_HTTP';
        httpErr.httpStatus = response.status;
        httpErr.payload = parsed;
        throw httpErr;
      }

      if (!parsed || typeof parsed !== 'object') {
        const parseErr = new Error('Không thể xử lý yêu cầu tra cứu. Vui lòng thử lại sau.');
        parseErr.code = 'E_PARSE';
        throw parseErr;
      }

      return parsed;
    } catch (err) {
      if (didTimeout) {
        const timeoutErr = new Error('Không thể tra cứu giấy chứng nhận. Vui lòng thử lại.');
        timeoutErr.code = 'E_TIMEOUT';
        throw timeoutErr;
      }
      if (err && err.name === 'AbortError') {
        const abortErr = new Error('Yêu cầu đã được hủy do có thao tác mới hơn.');
        abortErr.code = 'E_ABORTED';
        throw abortErr;
      }
      if (err && !err.code) {
        err.code = 'E_NETWORK';
      }
      throw err;
    } finally {
      window.clearTimeout(timerId);
    }
  }

  function isRetryableSearchError(err) {
    if (!err) return false;
    if (err.code === 'E_ABORTED' || err.code === 'E_TIMEOUT' || err.code === 'E_PARSE') {
      return false;
    }
    if (err.code === 'E_HTTP') {
      const status = Number(err.httpStatus || 0);
      return status === 502 || status === 503 || status === 504;
    }
    return err.code === 'E_NETWORK';
  }

  function waitMs(ms, signal) {
    return new Promise(function (resolve) {
      if (signal && signal.aborted) {
        resolve();
        return;
      }
      let done = false;
      const finish = function () {
        if (done) return;
        done = true;
        window.clearTimeout(timer);
        if (signal && typeof signal.removeEventListener === 'function') {
          signal.removeEventListener('abort', finish);
        }
        resolve();
      };
      const timer = window.setTimeout(finish, ms);
      if (signal && typeof signal.addEventListener === 'function') {
        signal.addEventListener('abort', finish, { once: true });
      }
    });
  }

  /* ========================================================================
     Tải danh mục chương trình, kiểm tra sức khỏe nền & làm ấm chỉ mục
     ======================================================================== */
  function buildProgramsEndpoint(forceRefresh) {
    if (API_MODE === 'unconfigured') return '';
    if (API_MODE === 'gas') {
      if (!GAS_URL) return '';
      const sep = GAS_URL.indexOf('?') === -1 ? '?' : '&';
      return (
        GAS_URL +
        sep +
        'action=programs' +
        (forceRefresh ? '&refresh=1&_t=' + Date.now() : '')
      );
    }
    return API_BASE_URL + '/api/programs' + (forceRefresh ? '?refresh=1&_t=' + Date.now() : '');
  }

  function buildHealthEndpoint() {
    if (API_MODE === 'unconfigured') return '';
    if (API_MODE === 'gas') {
      if (!GAS_URL) return '';
      const sep = GAS_URL.indexOf('?') === -1 ? '?' : '&';
      return GAS_URL + sep + 'action=health';
    }
    return API_BASE_URL + '/api/health';
  }

  function buildWarmEndpoint(programId) {
    if (API_MODE !== 'gas' || !GAS_URL || !programId) return '';
    const sep = GAS_URL.indexOf('?') === -1 ? '?' : '&';
    return GAS_URL + sep + 'action=warm&programId=' + encodeURIComponent(programId);
  }

  function buildSearchEndpoint() {
    if (API_MODE === 'unconfigured') return '';
    if (API_MODE === 'gas') {
      return GAS_URL;
    }
    return API_BASE_URL + '/api/search';
  }

  async function checkSystemHealth(options) {
    const mustResolveReconnect =
      Boolean(options && options.fromReconnect) || Boolean(state.reconnectingStatus);

    if (document.visibilityState === 'hidden') {
      if (mustResolveReconnect) {
        state.pendingReconnectHealthCheck = true;
        if (state.programsLoaded && !state.programsError) {
          setStatus('ready', 'Đang hoạt động');
        }
      }
      return;
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      if (mustResolveReconnect) {
        setStatus(
          'degraded',
          'Mất kết nối mạng',
          'Thiết bị đang ngoại tuyến — vui lòng kiểm tra kết nối Internet trước khi tra cứu.'
        );
      }
      return;
    }
    const endpoint = buildHealthEndpoint();
    if (!endpoint) {
      if (mustResolveReconnect && state.programsLoaded && !state.programsError) {
        setStatus('ready', 'Đang hoạt động');
      }
      return;
    }

    if (state.activeHealthController) {
      state.activeHealthController.abort();
    }
    const controller = new AbortController();
    state.activeHealthController = controller;

    try {
      const data = await fetchJsonWithTimeout(
        endpoint,
        { method: 'GET' },
        HEALTH_TIMEOUT_MS,
        controller
      );
      if (state.activeHealthController !== controller) return;
      if (!data) {
        state.healthConsecutiveFailures += 1;
        if (state.programsLoaded && (state.healthConsecutiveFailures >= 2 || mustResolveReconnect)) {
          setStatus(
            'degraded',
            'Chưa thể kết nối máy chủ',
            'Không thể xác minh trạng thái máy chủ tra cứu lúc này. Bạn có thể thử làm mới hoặc kiểm tra kết nối mạng.'
          );
        }
        return;
      }

      if (data.status === 'error') {
        const errCode = data.error && data.error.code;
        if (errCode === 'E_RATE_LIMIT') {
          if (mustResolveReconnect && state.programsLoaded && !state.programsError) {
            setStatus('ready', 'Đang hoạt động');
          }
          return;
        }
        state.healthConsecutiveFailures += 1;
        if (state.programsLoaded && (state.healthConsecutiveFailures >= 2 || mustResolveReconnect)) {
          setStatus(
            'degraded',
            'Chưa thể kết nối máy chủ',
            (data.error && data.error.message) ||
              'Không thể xác minh trạng thái máy chủ tra cứu lúc này. Bạn có thể thử làm mới hoặc kiểm tra kết nối mạng.'
          );
        }
        return;
      }

      state.healthConsecutiveFailures = 0;
      if (data.status === 'degraded') {
        state.serverVerified = true;
        setStatus(
          'degraded',
          'Đang bảo trì một phần',
          data.message ||
            'Một số dịch vụ lưu trữ đang suy giảm tạm thời — bạn vẫn có thể tra cứu hoặc thử lại sau ít phút.'
        );
      } else if (data.status === 'ok') {
        state.serverVerified = true;
        if (state.programsLoaded && !state.programsError) {
          setStatus('ready', 'Đang hoạt động');
        }
      } else if (mustResolveReconnect && state.programsLoaded && !state.programsError) {
        setStatus(
          'degraded',
          'Chưa thể kết nối máy chủ',
          'Không thể xác minh trạng thái máy chủ tra cứu lúc này. Bạn có thể thử làm mới hoặc kiểm tra kết nối mạng.'
        );
      }
    } catch (err) {
      if (state.activeHealthController !== controller || (err && err.code === 'E_ABORTED')) {
        return;
      }
      const isRateLimitErr =
        err &&
        (err.code === 'E_RATE_LIMIT' ||
          Number(err.httpStatus) === 429 ||
          (err.payload && err.payload.error && err.payload.error.code === 'E_RATE_LIMIT'));
      if (isRateLimitErr) {
        if (mustResolveReconnect && state.programsLoaded && !state.programsError) {
          setStatus('ready', 'Đang hoạt động');
        }
        return;
      }
      state.healthConsecutiveFailures += 1;
      if (state.programsLoaded && (state.healthConsecutiveFailures >= 2 || mustResolveReconnect)) {
        setStatus(
          'degraded',
          'Chưa thể kết nối máy chủ',
          'Không thể xác minh trạng thái máy chủ tra cứu lúc này. Bạn có thể thử làm mới hoặc kiểm tra kết nối mạng.'
        );
      }
    } finally {
      if (state.activeHealthController === controller) {
        state.activeHealthController = null;
      }
    }
  }

  function initHealthPolling() {
    if (!buildHealthEndpoint()) return;
    const jitterMs = Math.floor(Math.random() * 20000);
    state.healthPollTimer = window.setInterval(function () {
      if (
        document.visibilityState === 'visible' &&
        (typeof navigator === 'undefined' || navigator.onLine !== false)
      ) {
        checkSystemHealth();
      }
    }, HEALTH_POLL_INTERVAL_MS + jitterMs);
  }

  function cancelPendingWarm(abortRunning) {
    if (state.warmDebounceTimer) {
      window.clearTimeout(state.warmDebounceTimer);
      state.warmDebounceTimer = null;
    }
    if (abortRunning && state.activeWarmController) {
      state.activeWarmController.abort();
      state.activeWarmController = null;
    }
  }

  function scheduleProgramPrewarm(programId) {
    if (API_MODE !== 'gas' || !programId || state.isSearching) return;

    const lastWarmed = state.warmedPrograms[programId] || 0;
    if (Date.now() - lastWarmed < WARM_TTL_MS || state.warmInFlight[programId]) {
      return;
    }

    cancelPendingWarm(false);
    const endpoint = buildWarmEndpoint(programId);
    if (!endpoint) return;

    const currentWarmSeq = ++state.warmSeq;
    state.warmDebounceTimer = window.setTimeout(function () {
      state.warmDebounceTimer = null;
      if (
        currentWarmSeq !== state.warmSeq ||
        state.isSearching ||
        state.selectedProgramId !== programId ||
        state.warmInFlight[programId]
      ) {
        return;
      }

      const controller = new AbortController();
      state.activeWarmController = controller;
      state.warmInFlight[programId] = true;

      fetchJsonWithTimeout(endpoint, { method: 'GET' }, WARM_TIMEOUT_MS, controller)
        .then(function (res) {
          if (res && res.warmed === true) {
            state.warmedPrograms[programId] = Date.now();
          } else {
            delete state.warmedPrograms[programId];
          }
        })
        .catch(function (err) {
          if (!err || err.code !== 'E_ABORTED') {
            delete state.warmedPrograms[programId];
          }
        })
        .finally(function () {
          delete state.warmInFlight[programId];
          if (state.activeWarmController === controller) {
            state.activeWarmController = null;
          }
        });
    }, WARM_DEBOUNCE_MS);
  }

  function renderDirectorySkeletons() {
    if (!els.programsDirectoryGrid) return;
    els.programsDirectoryGrid.innerHTML = '';
    for (let i = 0; i < INITIAL_VISIBLE_PROGRAMS; i++) {
      const skel = document.createElement('div');
      skel.className = 'program-skeleton';
      skel.setAttribute('aria-hidden', 'true');
      skel.innerHTML =
        '<div class="program-skeleton__top">' +
        '  <div class="program-skeleton__icon-group">' +
        '    <div class="skeleton-block program-skeleton__icon"></div>' +
        '    <div class="skeleton-block program-skeleton__index"></div>' +
        '  </div>' +
        '  <div class="skeleton-block program-skeleton__badge"></div>' +
        '</div>' +
        '<div class="program-skeleton__body">' +
        '  <div class="skeleton-line skeleton-line--lg"></div>' +
        '  <div class="skeleton-line skeleton-line--md"></div>' +
        '  <div class="skeleton-line skeleton-line--sm"></div>' +
        '</div>' +
        '<div class="program-skeleton__footer">' +
        '  <div class="skeleton-line program-skeleton__cta"></div>' +
        '  <div class="skeleton-block program-skeleton__arrow"></div>' +
        '</div>';
      els.programsDirectoryGrid.appendChild(skel);
    }
    if (els.programsDirectoryFooter) {
      els.programsDirectoryFooter.hidden = true;
    }
  }

  function renderProgramsSelect() {
    if (!els.programSelect) return;
    const prevValue = state.selectedProgramId || els.programSelect.value;
    els.programSelect.innerHTML = '';

    if (!state.programs.length) {
      const emptyOpt = document.createElement('option');
      emptyOpt.value = '';
      emptyOpt.textContent = 'Hiện chưa có chương trình nào để tra cứu';
      els.programSelect.appendChild(emptyOpt);
      els.programSelect.disabled = true;
      syncStepCompletionUI();
      return;
    }

    const placeholder = document.createElement('option');
    placeholder.value = '';
    placeholder.textContent = 'Chọn chương trình';
    els.programSelect.appendChild(placeholder);

    state.programs.forEach(function (prog) {
      const option = document.createElement('option');
      option.value = prog.id;
      option.textContent = prog.name;
      els.programSelect.appendChild(option);
    });

    els.programSelect.disabled = false;

    const hasPrev = state.programs.some(function (p) {
      return p.id === prevValue;
    });
    if (hasPrev) {
      els.programSelect.value = prevValue;
      state.selectedProgramId = prevValue;
    } else {
      if (prevValue) {
        showFormAlert(
          'Chương trình bạn đã chọn hiện không còn trong danh sách cập nhật. Bạn vui lòng chọn lại chương trình.',
          'warning'
        );
      }
      state.selectedProgramId = '';
      els.programSelect.value = '';
    }
    syncStepCompletionUI();
  }

  function createProgramCard(program, indexNumber) {
    const isSelected = state.selectedProgramId === program.id;
    const card = document.createElement('article');
    card.className = 'program-card' + (isSelected ? ' is-selected' : '');
    card.dataset.programId = program.id;
    card.title = program.name;

    const top = document.createElement('div');
    top.className = 'program-card__top';

    const iconGroup = document.createElement('div');
    iconGroup.className = 'program-card__icon-group';

    const icon = document.createElement('span');
    icon.className = 'program-card__icon';
    icon.setAttribute('aria-hidden', 'true');
    icon.innerHTML =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9">' +
      '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>' +
      '<polyline points="14 2 14 8 20 8"></polyline>' +
      '<line x1="16" y1="13" x2="8" y2="13"></line>' +
      '<line x1="16" y1="17" x2="8" y2="17"></line>' +
      '</svg>';

    const idxLabel = document.createElement('span');
    idxLabel.className = 'program-card__index';
    idxLabel.textContent = '#' + String(indexNumber).padStart(2, '0');

    iconGroup.appendChild(icon);
    iconGroup.appendChild(idxLabel);

    const badgesWrap = document.createElement('div');
    badgesWrap.className = 'program-card__badges';

    const updatedMs = program.updatedAt ? Date.parse(program.updatedAt) : NaN;
    const isRecentNew =
      Number.isFinite(updatedMs) &&
      Date.now() - updatedMs >= 0 &&
      Date.now() - updatedMs <= 7 * 24 * 60 * 60 * 1000;
    if (isRecentNew) {
      const newBadge = document.createElement('span');
      newBadge.className = 'program-card__new-badge';
      newBadge.textContent = 'Mới';
      badgesWrap.appendChild(newBadge);
    }

    const badge = document.createElement('span');
    badge.className = 'program-card__badge';
    badge.textContent = isSelected ? 'Đang chọn' : 'Hiện có';
    badgesWrap.appendChild(badge);

    top.appendChild(iconGroup);
    top.appendChild(badgesWrap);

    const body = document.createElement('div');
    body.className = 'program-card__body';

    const title = document.createElement('h3');
    title.className = 'program-card__title';
    const triggerBtn = document.createElement('button');
    triggerBtn.type = 'button';
    triggerBtn.className = 'program-card__trigger';
    triggerBtn.textContent = program.name;
    triggerBtn.setAttribute('aria-pressed', isSelected ? 'true' : 'false');
    triggerBtn.addEventListener('click', function () {
      selectProgramAndScroll(program);
    });
    title.appendChild(triggerBtn);
    body.appendChild(title);

    const footer = document.createElement('div');
    footer.className = 'program-card__footer';

    const ctaText = document.createElement('span');
    ctaText.className = 'program-card__cta';
    ctaText.textContent = isSelected ? 'Đã chọn — Nhập họ tên' : 'Chọn chương trình';

    const arrow = document.createElement('span');
    arrow.className = 'program-card__arrow';
    arrow.setAttribute('aria-hidden', 'true');
    arrow.innerHTML =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
      '<line x1="7" y1="17" x2="17" y2="7"></line>' +
      '<polyline points="7 7 17 7 17 17"></polyline>' +
      '</svg>';

    footer.appendChild(ctaText);
    footer.appendChild(arrow);

    card.appendChild(top);
    card.appendChild(body);
    card.appendChild(footer);

    return card;
  }

  function announceProgramsStatus(message) {
    if (els.programsStatusLive) {
      els.programsStatusLive.textContent = message || '';
    }
  }

  function updateSelectedProgramCards() {
    if (!els.programsDirectoryGrid) return;
    const cards = els.programsDirectoryGrid.querySelectorAll('.program-card');
    if (!cards.length) return;

    cards.forEach(function (card) {
      const wasSelected = card.classList.contains('is-selected');
      const isSelected = card.dataset.programId === state.selectedProgramId;
      card.classList.toggle('is-selected', isSelected);
      const triggerBtn = card.querySelector('.program-card__trigger');
      if (triggerBtn) {
        triggerBtn.setAttribute('aria-pressed', isSelected ? 'true' : 'false');
      }
      if (isSelected && !wasSelected && !isReducedMotionPreferred()) {
        const prevSelectTimer = state.cardSelectTimers.get(card);
        if (prevSelectTimer) window.clearTimeout(prevSelectTimer);
        card.classList.remove('is-just-selected');
        void card.offsetWidth;
        card.classList.add('is-just-selected');
        const nextSelectTimer = window.setTimeout(function () {
          card.classList.remove('is-just-selected');
          state.cardSelectTimers.delete(card);
        }, 600);
        state.cardSelectTimers.set(card, nextSelectTimer);
      }

      const badge = card.querySelector('.program-card__badge');
      if (badge) {
        badge.textContent = isSelected ? 'Đang chọn' : 'Hiện có';
      }
      const cta = card.querySelector('.program-card__cta');
      if (cta) {
        cta.textContent = isSelected ? 'Đã chọn — Nhập họ tên' : 'Chọn chương trình';
      }
    });
  }

  function renderProgramsDirectory() {
    if (!els.programsDirectoryGrid) return;

    if (state.programsError) {
      state.programCardMap.clear();
      state.programsRenderedKey = '';
      els.programsDirectoryGrid.innerHTML = '';
      const errBox = document.createElement('div');
      errBox.className = 'directory-state-box';

      const h3 = document.createElement('h3');
      h3.textContent = 'Chưa thể tải danh sách chương trình';

      const p = document.createElement('p');
      p.textContent = state.programsError;

      const retryBtn = document.createElement('button');
      retryBtn.type = 'button';
      retryBtn.className = 'btn-outline-md';
      retryBtn.textContent = 'Làm mới danh sách';
      retryBtn.addEventListener('click', function () {
        loadPrograms(true);
      });

      errBox.appendChild(h3);
      errBox.appendChild(p);
      errBox.appendChild(retryBtn);
      els.programsDirectoryGrid.appendChild(errBox);

      if (els.programsDirectoryFooter) els.programsDirectoryFooter.hidden = true;
      announceProgramsStatus('Chưa thể tải danh sách chương trình.');
      return;
    }

    if (!state.programsLoaded) {
      state.programCardMap.clear();
      state.programsRenderedKey = '';
      renderDirectorySkeletons();
      return;
    }

    const listKey = state.programs
      .map(function (p) {
        return p.id + '|' + p.name + '|' + (p.updatedAt || '');
      })
      .join(';;');

    if (state.programsRenderedKey !== listKey) {
      state.programCardMap.clear();
      els.programsDirectoryGrid.innerHTML = '';
      const fragment = document.createDocumentFragment();
      const animateEntrance = !isReducedMotionPreferred();
      state.programs.forEach(function (prog, idx) {
        const card = createProgramCard(prog, idx + 1);
        if (animateEntrance && idx < INITIAL_VISIBLE_PROGRAMS) {
          card.style.setProperty('--card-index', String(idx));
          card.classList.add('is-card-enter');
          const clearEnter = function () {
            card.classList.remove('is-card-enter');
            card.style.removeProperty('--card-index');
            card.removeEventListener('animationend', clearEnter);
          };
          card.addEventListener('animationend', clearEnter);
          window.setTimeout(clearEnter, 680);
        }
        state.programCardMap.set(prog.id, card);
        fragment.appendChild(card);
      });
      els.programsDirectoryGrid.appendChild(fragment);
      state.programsRenderedKey = listKey;
    }

    const existingEmpty = els.programsDirectoryGrid.querySelector('.directory-state-box');
    if (existingEmpty) existingEmpty.remove();

    const normQuery = normalizeText(state.filterQuery);
    const filtered = normQuery
      ? state.programs.filter(function (prog) {
          return normalizeText(prog.name).indexOf(normQuery) !== -1;
        })
      : state.programs;

    if (!filtered.length) {
      state.programCardMap.forEach(function (card) {
        card.hidden = true;
      });
      const emptyBox = document.createElement('div');
      emptyBox.className = 'directory-state-box';

      const h3 = document.createElement('h3');
      h3.textContent = normQuery
        ? 'Không tìm thấy chương trình khớp từ khóa “' + state.filterQuery.trim() + '”'
        : 'Hiện chưa có chương trình nào trong danh mục';

      const p = document.createElement('p');
      p.textContent = normQuery
        ? 'Bạn hãy thử nhập từ khóa ngắn gọn hơn hoặc xóa từ khóa để xem tất cả chương trình.'
        : 'Bạn vui lòng chọn Làm mới danh sách sau ít phút khi hệ thống cập nhật thêm chương trình mới.';

      const actionBtn = document.createElement('button');
      actionBtn.type = 'button';
      actionBtn.className = 'btn-outline-md';
      if (normQuery) {
        actionBtn.textContent = 'Xóa từ khóa tìm kiếm';
        actionBtn.addEventListener('click', function () {
          if (state.filterDebounceTimer) {
            window.clearTimeout(state.filterDebounceTimer);
            state.filterDebounceTimer = null;
          }
          if (els.directorySearch) {
            els.directorySearch.classList.remove('is-debouncing');
          }
          state.filterQuery = '';
          if (els.programFilterInput) els.programFilterInput.value = '';
          if (els.programFilterClear) els.programFilterClear.hidden = true;
          renderProgramsDirectory();
        });
      } else {
        actionBtn.textContent = 'Làm mới danh sách';
        actionBtn.addEventListener('click', function () {
          loadPrograms(true);
        });
      }

      emptyBox.appendChild(h3);
      emptyBox.appendChild(p);
      emptyBox.appendChild(actionBtn);
      els.programsDirectoryGrid.appendChild(emptyBox);

      if (els.programsDirectoryFooter) els.programsDirectoryFooter.hidden = true;
      announceProgramsStatus(
        normQuery
          ? 'Không tìm thấy chương trình phù hợp với từ khóa.'
          : 'Hiện chưa có chương trình nào trong danh mục.'
      );
      return;
    }

    const shouldTruncate =
      !normQuery && !state.showAllPrograms && filtered.length > INITIAL_VISIBLE_PROGRAMS;
    const visibleItems = shouldTruncate ? filtered.slice(0, INITIAL_VISIBLE_PROGRAMS) : filtered;
    const visibleIds = new Set(
      visibleItems.map(function (p) {
        return p.id;
      })
    );

    let visibleOrder = 0;
    const animateNewlyExpanded = state._animateExpandedPrograms === true && !isReducedMotionPreferred();
    state._animateExpandedPrograms = false;
    let newlyRevealedIdx = 0;

    state.programs.forEach(function (prog) {
      const card = state.programCardMap.get(prog.id);
      if (!card) return;
      const wasHidden = card.hidden;
      const isVisible = visibleIds.has(prog.id);
      card.hidden = !isVisible;
      if (isVisible) {
        visibleOrder += 1;
        const idxEl = card.querySelector('.program-card__index');
        if (idxEl) idxEl.textContent = '#' + String(visibleOrder).padStart(2, '0');
        if (animateNewlyExpanded && wasHidden) {
          const staggerIdx = Math.min(newlyRevealedIdx, 5);
          newlyRevealedIdx += 1;
          card.style.setProperty('--card-index', String(staggerIdx));
          card.classList.remove('is-card-enter');
          void card.offsetWidth;
          card.classList.add('is-card-enter');
          const clearExpandEnter = function () {
            card.classList.remove('is-card-enter');
            card.style.removeProperty('--card-index');
            card.removeEventListener('animationend', clearExpandEnter);
          };
          card.addEventListener('animationend', clearExpandEnter);
          window.setTimeout(clearExpandEnter, 680);
        }
      }
    });

    updateSelectedProgramCards();

    if (els.programsDirectoryFooter && els.programsToggleMore) {
      if (!normQuery && filtered.length > INITIAL_VISIBLE_PROGRAMS) {
        els.programsDirectoryFooter.hidden = false;
        const isExpanded = Boolean(state.showAllPrograms);
        els.programsToggleMore.setAttribute('aria-expanded', isExpanded ? 'true' : 'false');
        els.programsToggleMore.classList.toggle('is-expanded', isExpanded);
        const labelText = isExpanded
          ? 'Thu gọn danh sách'
          : 'Xem tất cả chương trình (' + filtered.length + ')';
        const toggleLabelEl = els.programsToggleMore.querySelector('.btn-programs-toggle__label');
        if (toggleLabelEl) {
          toggleLabelEl.textContent = labelText;
        } else {
          els.programsToggleMore.textContent = labelText;
        }
      } else {
        els.programsDirectoryFooter.hidden = true;
        els.programsToggleMore.setAttribute('aria-expanded', 'false');
        els.programsToggleMore.classList.remove('is-expanded');
      }
    }

    if (normQuery) {
      announceProgramsStatus('Tìm thấy ' + filtered.length + ' chương trình phù hợp.');
    }
  }

  function selectProgramAndScroll(program) {
    if (!program || !els.programSelect) return;
    state.selectedProgramId = program.id;
    els.programSelect.value = program.id;
    setProgramFieldInvalid(false);
    showFormAlert('');
    syncStepCompletionUI();
    updateSelectedProgramCards();
    scheduleProgramPrewarm(program.id);

    if (els.lookupCard) {
      els.lookupCard.scrollIntoView({
        behavior: isReducedMotionPreferred() ? 'auto' : 'smooth',
        block: 'center',
      });
      els.lookupCard.classList.add('is-highlighted');
      if (state.highlightTimer) window.clearTimeout(state.highlightTimer);
      state.highlightTimer = window.setTimeout(function () {
        els.lookupCard.classList.remove('is-highlighted');
      }, 1500);
    }

    if (!isTouchCoarsePointer()) {
      if (state.focusTimer) window.clearTimeout(state.focusTimer);
      state.focusTimer = window.setTimeout(function () {
        state.focusTimer = null;
        if (els.resultModal && !els.resultModal.hidden) return;
        if (els.fullnameInput) {
          els.fullnameInput.focus({ preventScroll: true });
        }
      }, 360);
    }
  }

  function setRefreshSpinning(isSpinning) {
    if (els.programRefreshBtn) {
      els.programRefreshBtn.classList.toggle('is-spinning', isSpinning);
      els.programRefreshBtn.disabled = isSpinning;
    }
    if (els.programsDirectoryRefresh) {
      els.programsDirectoryRefresh.classList.toggle('is-spinning', isSpinning);
      els.programsDirectoryRefresh.disabled = isSpinning;
    }
  }

  function applyProgramFromUrlParam(isFreshNetwork) {
    if (state.urlParamApplied) return;
    try {
      const params = new URLSearchParams(window.location.search);
      const rawId = (params.get('programId') || '').trim().slice(0, 128);
      const rawName = (params.get('program') || '').trim().slice(0, 200);
      if (!rawId && !rawName) {
        state.urlParamApplied = true;
        return;
      }
      if (!state.programs.length) {
        if (isFreshNetwork) {
          state.urlParamApplied = true;
          showFormAlert(
            'Chương trình trong đường dẫn không tồn tại hoặc đã kết thúc. Bạn vui lòng chọn chương trình khác trong danh sách.',
            'warning'
          );
        }
        return;
      }

      // Ưu tiên khớp chính xác theo programId trước
      if (rawId) {
        const byId = state.programs.find(function (p) {
          return p.id === rawId;
        });
        if (byId) {
          state.urlParamApplied = true;
          state.selectedProgramId = byId.id;
          if (els.programSelect) els.programSelect.value = byId.id;
          scheduleProgramPrewarm(byId.id);
          return;
        }
      }

      if (rawName) {
        // Hỗ trợ trường hợp truyền ID vào tham số program
        const exactIdMatch = state.programs.find(function (p) {
          return p.id === rawName;
        });
        if (exactIdMatch) {
          state.urlParamApplied = true;
          state.selectedProgramId = exactIdMatch.id;
          if (els.programSelect) els.programSelect.value = exactIdMatch.id;
          scheduleProgramPrewarm(exactIdMatch.id);
          return;
        }

        // Khớp theo tên chương trình: chỉ tự chọn nếu duy nhất, tránh chọn nhầm khi trùng tên
        const normTarget = normalizeText(rawName);
        const nameMatches = state.programs.filter(function (p) {
          return normalizeText(p.name) === normTarget;
        });

        if (nameMatches.length === 1) {
          state.urlParamApplied = true;
          state.selectedProgramId = nameMatches[0].id;
          if (els.programSelect) els.programSelect.value = nameMatches[0].id;
          scheduleProgramPrewarm(nameMatches[0].id);
          return;
        }
        if (nameMatches.length > 1) {
          state.urlParamApplied = true;
          state.filterQuery = rawName;
          if (els.programFilterInput) {
            els.programFilterInput.value = rawName;
          }
          if (els.programFilterClear) {
            els.programFilterClear.hidden = !rawName;
          }
          showFormAlert(
            'Có ' +
              nameMatches.length +
              ' chương trình trùng tên "' +
              rawName +
              '". Bạn vui lòng chọn chính xác chương trình trong danh sách trước khi tra cứu.',
            'warning'
          );
          return;
        }
      }

      // Chỉ báo không tồn tại sau khi đã nhận dữ liệu mới nhất từ máy chủ (tránh báo nhầm từ cache phiên cũ)
      if (isFreshNetwork) {
        state.urlParamApplied = true;
        showFormAlert(
          'Chương trình trong đường dẫn không tồn tại hoặc đã kết thúc. Bạn vui lòng chọn chương trình khác trong danh sách.',
          'warning'
        );
      }
    } catch (_) {
      state.urlParamApplied = true;
    }
  }

  /* Lucian UX/UI Prompt #426 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#426 */
  const U426_DIGITS_HTML = '01234567890123456789'
    .split('')
    .map(function (d) {
      return '<b>' + d + '</b>';
    })
    .join('');

  function rollStatOdometer(from) {
    const odo = state.statOdometer;
    if (!els.statPrograms || !odo || !odo.cols.length) return;
    if (isReducedMotionPreferred()) {
      odo.cols.forEach(function (strip) {
        strip.style.transition = 'none';
        strip.style.setProperty('--d', String(Number(strip.getAttribute('data-d')) + 10));
      });
      odo.rolled = true;
      return;
    }
    odo.cols.forEach(function (strip) {
      const d = Number(strip.getAttribute('data-d')) || 0;
      strip.style.transition = 'none';
      strip.style.setProperty('--d', String(from === null ? d : from));
    });
    void els.statPrograms.offsetWidth;
    odo.cols.forEach(function (strip) {
      const d = Number(strip.getAttribute('data-d')) || 0;
      strip.style.transition = '';
      strip.style.setProperty('--d', String(d + 10));
    });
    odo.rolled = true;
  }

  function initStatProgramsOdometer() {
    const target = els.overviewSection || els.statProgramsCard || els.statPrograms;
    if (!target) return;

    if (els.statProgramsCard) {
      els.statProgramsCard.addEventListener(
        'pointerenter',
        function () {
          const odo = state.statOdometer;
          if (!odo.rolled || !odo.cols.length || isReducedMotionPreferred()) return;
          const now = Date.now();
          if (now - odo.busyAt < 900) return;
          odo.busyAt = now;
          rollStatOdometer(null);
        },
        { passive: true }
      );
    }

    if (!('IntersectionObserver' in window)) {
      state.statOdometer.inView = true;
      if (state.statOdometer.cols.length && !state.statOdometer.rolled) {
        rollStatOdometer(0);
      }
      return;
    }

    const observer = new IntersectionObserver(
      function (entries) {
        if (!entries[0] || !entries[0].isIntersecting) return;
        state.statOdometer.inView = true;
        if (state.statOdometer.cols.length && !state.statOdometer.rolled) {
          rollStatOdometer(0);
        }
        observer.disconnect();
        if (state.odometerObserver === observer) {
          state.odometerObserver = null;
        }
      },
      { threshold: 0.35 }
    );
    state.odometerObserver = observer;
    observer.observe(target);
  }

  function animateStatProgramsCount(targetCount) {
    if (!els.statPrograms) return;
    const count = Math.max(0, Number(targetCount) || 0);
    if (state.statCountFrame) {
      window.cancelAnimationFrame(state.statCountFrame);
      state.statCountFrame = null;
    }
    const digitsText = String(count).padStart(2, '0');
    const fullLabel = digitsText + ' chương trình';
    const odo = state.statOdometer;

    if (state.statProgramsAnimatedTo === count && odo.cols.length) {
      if (odo.inView && !odo.rolled) {
        rollStatOdometer(0);
      }
      return;
    }

    state.statProgramsAnimatedTo = count;
    odo.count = count;
    odo.cols = [];
    odo.rolled = false;

    const sr = document.createElement('span');
    sr.className = 'sr-only';
    sr.textContent = fullLabel;

    const visual = document.createElement('span');
    visual.className = 'u426-n';
    visual.setAttribute('aria-hidden', 'true');

    let k = 0;
    digitsText.split('').forEach(function (ch) {
      if (/\d/.test(ch)) {
        const col = document.createElement('span');
        col.className = 'u426-col';
        col.innerHTML = '<span>' + U426_DIGITS_HTML + '</span>';
        const strip = col.firstChild;
        strip.style.setProperty('--k', String(k++));
        strip.setAttribute('data-d', ch);
        strip.style.setProperty('--d', isReducedMotionPreferred() ? String(Number(ch) + 10) : '0');
        visual.appendChild(col);
        odo.cols.push(strip);
      } else {
        const lit = document.createElement('i');
        lit.textContent = ch;
        visual.appendChild(lit);
      }
    });

    const suf = document.createElement('i');
    suf.className = 'u426-suf';
    suf.textContent = 'chương trình';
    visual.appendChild(suf);

    els.statPrograms.innerHTML = '';
    els.statPrograms.setAttribute('aria-label', fullLabel);
    els.statPrograms.appendChild(sr);
    els.statPrograms.appendChild(visual);

    if (isReducedMotionPreferred()) {
      odo.rolled = true;
      return;
    }

    const rect = (els.overviewSection || els.statPrograms).getBoundingClientRect();
    const currentlyVisible = rect.top < window.innerHeight * 0.92 && rect.bottom > 0;
    if (odo.inView || currentlyVisible) {
      odo.inView = true;
      rollStatOdometer(0);
    }
  }

  function clearHeroTickerTimers() {
    if (state.tickerTimer) {
      window.clearInterval(state.tickerTimer);
      state.tickerTimer = null;
    }
    if (state.tickerSwapTimer) {
      window.clearTimeout(state.tickerSwapTimer);
      state.tickerSwapTimer = null;
    }
  }

  function renderHeroTickerItem(prog, animate) {
    if (!els.heroTickerBtn || !els.heroTickerText) return;
    if (!prog) {
      els.heroTickerBtn.disabled = true;
      els.heroTickerBtn.removeAttribute('data-program-id');
      els.heroTickerBtn.removeAttribute('aria-label');
      els.heroTickerText.textContent = 'Hiện chưa có chương trình nào mở tra cứu';
      return;
    }
    const applyText = function () {
      els.heroTickerBtn.disabled = false;
      els.heroTickerBtn.dataset.programId = prog.id;
      els.heroTickerBtn.title = 'Chọn nhanh: ' + prog.name;
      els.heroTickerBtn.setAttribute('aria-label', 'Chọn nhanh chương trình: ' + prog.name);
      els.heroTickerText.textContent = prog.name;
    };
    if (!animate || isReducedMotionPreferred()) {
      els.heroTickerBtn.classList.remove('is-leaving', 'is-entering');
      applyText();
      return;
    }
    if (state.tickerSwapTimer) {
      window.clearTimeout(state.tickerSwapTimer);
      state.tickerSwapTimer = null;
    }
    els.heroTickerBtn.classList.add('is-leaving');
    state.tickerSwapTimer = window.setTimeout(function () {
      state.tickerSwapTimer = null;
      applyText();
      els.heroTickerBtn.classList.remove('is-leaving');
      els.heroTickerBtn.classList.add('is-entering');
      void els.heroTickerBtn.offsetWidth;
      window.requestAnimationFrame(function () {
        if (els.heroTickerBtn) {
          els.heroTickerBtn.classList.remove('is-entering');
        }
      });
    }, 195);
  }

  function updateHeroTicker(programs) {
    if (!els.heroTicker || !els.heroTickerBtn || !els.heroTickerText) return;
    clearHeroTickerTimers();
    const list = Array.isArray(programs) ? programs.slice(0, 8) : [];
    state.tickerPrograms = list;
    state.tickerIndex = 0;

    if (!list.length) {
      renderHeroTickerItem(null, false);
      return;
    }

    renderHeroTickerItem(list[0], false);

    if (list.length <= 1 || isReducedMotionPreferred()) {
      return;
    }

    state.tickerTimer = window.setInterval(function () {
      if (
        state.tickerPaused ||
        document.visibilityState === 'hidden' ||
        isReducedMotionPreferred() ||
        state.tickerPrograms.length <= 1
      ) {
        return;
      }
      state.tickerIndex = (state.tickerIndex + 1) % state.tickerPrograms.length;
      renderHeroTickerItem(state.tickerPrograms[state.tickerIndex], true);
    }, 3400);
  }

  function applyProgramsPayload(programs, syncedAt, isFreshNetwork) {
    const nextSyncedAt = syncedAt || '';
    if (state.syncedAt && nextSyncedAt && state.syncedAt !== nextSyncedAt) {
      clearSearchMemCache();
    }
    state.programs = programs;
    state.programsLoaded = true;
    state.programsError = null;
    state.syncedAt = nextSyncedAt;

    applyProgramFromUrlParam(Boolean(isFreshNetwork));
    renderProgramsSelect();
    renderProgramsDirectory();
    updateHeroTicker(state.programs);

    animateStatProgramsCount(state.programs.length);
    if (isFreshNetwork) {
      state.serverVerified = true;
      state.healthConsecutiveFailures = 0;
      setStatus('ready', 'Đang hoạt động');
    } else if (!state.serverVerified) {
      setStatus('loading', 'Đang đồng bộ máy chủ...');
    }
    updateSubmitAvailability();
    if (typeof state.recalcLayout === 'function') {
      window.requestAnimationFrame(state.recalcLayout);
    }
  }

  async function loadPrograms(forceRefresh) {
    if (state.activeProgramsController) {
      state.activeProgramsController.abort();
    }

    const endpoint = buildProgramsEndpoint(Boolean(forceRefresh));
    if (!endpoint) {
      state.programsLoaded = false;
      state.programsError = 'Hệ thống chưa sẵn sàng tra cứu. Vui lòng thử lại sau.';
      setStatus('error', 'Hệ thống tạm thời gián đoạn');
      renderProgramsDirectory();
      updateSubmitAvailability();
      return;
    }

    if (forceRefresh) {
      clearProgramsSessionCache();
      clearSearchMemCache();
      state.warmedPrograms = Object.create(null);
    } else if (!state.programsLoaded) {
      // Hiển thị tức thì từ cache phiên nếu còn hiệu lực (stale-while-revalidate)
      const cachedPayload = readProgramsSessionCache();
      if (cachedPayload) {
        applyProgramsPayload(cachedPayload.programs, cachedPayload.syncedAt, false);
      }
    }

    const controller = new AbortController();
    state.activeProgramsController = controller;
    state.programsError = null;

    setRefreshSpinning(true);
    if (!state.programsLoaded) {
      setStatus('loading', 'Đang tải danh sách...');
      renderDirectorySkeletons();
    }

    try {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        const offlineErr = new Error('Thiết bị đang ngoại tuyến. Vui lòng kiểm tra kết nối mạng và thử lại.');
        offlineErr.code = 'E_NETWORK';
        throw offlineErr;
      }

      let data = null;
      let loadAttempt = 0;
      while (true) {
        try {
          data = await fetchJsonWithTimeout(
            endpoint,
            { method: 'GET' },
            REQUEST_TIMEOUT_MS,
            controller
          );
          if (state.activeProgramsController !== controller) return;

          const retryAfterVal = Number(data.error && data.error.retryAfterSec);
          const canRetryProgramErr =
            data.status === 'error' &&
            data.error &&
            loadAttempt < 1 &&
            ((data.error.code === 'E_BUSY' && (!Number.isFinite(retryAfterVal) || retryAfterVal <= 5)) ||
              (data.error.code === 'E_RATE_LIMIT' &&
                Number.isFinite(retryAfterVal) &&
                retryAfterVal > 0 &&
                retryAfterVal <= 5));
          if (canRetryProgramErr) {
            loadAttempt += 1;
            const retryWaitMs =
              Math.max(1000, (Number.isFinite(retryAfterVal) && retryAfterVal > 0 ? retryAfterVal : 2) * 1000) +
              Math.floor(Math.random() * 400);
            await waitMs(retryWaitMs, controller.signal);
            if (state.activeProgramsController !== controller || controller.signal.aborted) return;
            continue;
          }
          break;
        } catch (fetchErr) {
          if (
            loadAttempt >= 1 ||
            !isRetryableSearchError(fetchErr) ||
            (typeof navigator !== 'undefined' && navigator.onLine === false) ||
            state.activeProgramsController !== controller ||
            controller.signal.aborted
          ) {
            throw fetchErr;
          }
          loadAttempt += 1;
          const backoffMs = SEARCH_RETRY_DELAY_MS + Math.floor(Math.random() * 350);
          await waitMs(backoffMs, controller.signal);
          if (state.activeProgramsController !== controller || controller.signal.aborted) return;
        }
      }

      if (data.status === 'error') {
        const errMessage =
          (data.error && data.error.message) || 'Không thể tải danh sách chương trình.';
        throw new Error(errMessage);
      }

      const rawList = Array.isArray(data.programs) ? data.programs : [];
      const sanitizedList = rawList
        .filter(function (item) {
          return item && item.id && item.name;
        })
        .map(function (item) {
          return {
            id: String(item.id),
            name: String(item.name).trim(),
            updatedAt: item.updatedAt ? String(item.updatedAt) : '',
          };
        });

      const syncedAt = data.syncedAt ? String(data.syncedAt) : '';
      syncServerCacheVersion(data.cacheVersion);
      state.lastProgramsFetchAt = Date.now();
      writeProgramsSessionCache(sanitizedList, syncedAt);
      applyProgramsPayload(sanitizedList, syncedAt, true);

      if (forceRefresh) {
        if (data.cooldownActive === true) {
          const cdSec = Number(data.cooldownSec) > 0 ? Number(data.cooldownSec) : 15;
          showToast('Đang trong thời gian giới hạn làm mới (' + cdSec + ' giây).');
        } else if (data.cached === true) {
          showToast('Đang sử dụng danh sách từ bộ nhớ đệm.');
        } else {
          showToast('Đã làm mới danh sách chương trình.');
        }
      }
    } catch (err) {
      if (state.activeProgramsController !== controller || (err && err.code === 'E_ABORTED')) {
        return;
      }
      const errMsg = (err && err.message) || 'Không thể kết nối máy chủ tra cứu.';
      if (!state.programsLoaded) {
        state.programsError = errMsg;
        if (els.programSelect) {
          els.programSelect.innerHTML =
            '<option value="">Không tải được danh sách chương trình</option>';
          els.programSelect.disabled = true;
        }
        if (els.statPrograms) {
          els.statPrograms.textContent = '--';
          els.statPrograms.removeAttribute('aria-label');
        }
        state.statProgramsAnimatedTo = null;
        state.statOdometer.count = null;
        state.statOdometer.cols = [];
        state.statOdometer.rolled = false;
        if (els.heroTickerBtn && els.heroTickerText) {
          clearHeroTickerTimers();
          els.heroTickerBtn.disabled = true;
          els.heroTickerText.textContent = 'Chưa thể tải danh mục chương trình';
        }
        renderProgramsDirectory();
        setStatus('error', 'Hệ thống tạm thời gián đoạn');
      } else {
        state.programsError = null;
        setStatus(
          'degraded',
          'Đang dùng dữ liệu lưu tạm',
          'Không thể đồng bộ danh sách mới từ máy chủ lúc này — hệ thống đang hiển thị dữ liệu đã tải gần nhất.'
        );
      }
      if (forceRefresh || !state.programsLoaded) {
        showToast(errMsg, 'error');
      }
    } finally {
      if (state.activeProgramsController === controller) {
        state.activeProgramsController = null;
        setRefreshSpinning(false);
        updateSubmitAvailability();
      }
    }
  }

  /* ========================================================================
     Quản lý Modal (animation mượt, chống kẹt trạng thái & hỗ trợ Focus Trap)
     ======================================================================== */
  function getFocusableElements(container) {
    if (!container) return [];
    const selector =
      'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';
    return Array.from(container.querySelectorAll(selector)).filter(function (el) {
      return !el.hidden && el.offsetParent !== null;
    });
  }

  function handleModalKeydown(e) {
    if (!els.resultModal || els.resultModal.hidden || e.key !== 'Tab') return;
    const dialog = els.resultModal.querySelector('.modal-dialog');
    const focusables = getFocusableElements(dialog);
    if (!focusables.length) return;

    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    const activeIdx = focusables.indexOf(document.activeElement);

    if (!dialog.contains(document.activeElement) || activeIdx === -1) {
      e.preventDefault();
      (e.shiftKey ? last : first).focus();
      return;
    }

    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  }

  function clearModalOpenFrame(modalEl) {
    if (!modalEl) return;
    const frameIds = state.modalOpenFrames.get(modalEl);
    if (frameIds) {
      if (frameIds.outer) window.cancelAnimationFrame(frameIds.outer);
      if (frameIds.inner) window.cancelAnimationFrame(frameIds.inner);
      state.modalOpenFrames.delete(modalEl);
    }
  }

  function clearModalTimer(modalEl) {
    if (!modalEl) return;
    const existingTimer = state.modalCloseTimers.get(modalEl);
    if (existingTimer) {
      window.clearTimeout(existingTimer);
      state.modalCloseTimers.delete(modalEl);
    }
    const cleanupListener = state.modalCloseCleanups.get(modalEl);
    if (typeof cleanupListener === 'function') {
      cleanupListener();
      state.modalCloseCleanups.delete(modalEl);
    }
  }

  function setBackgroundInert(isInert) {
    const bgTargets = [
      els.header,
      document.querySelector('main'),
      document.querySelector('footer'),
      els.inappBanner,
      els.mobileDock,
      els.backToTop,
    ];
    bgTargets.forEach(function (el) {
      if (!el) return;
      if (isInert) {
        el.setAttribute('aria-hidden', 'true');
        if ('inert' in el) el.inert = true;
      } else {
        el.removeAttribute('aria-hidden');
        if ('inert' in el) el.inert = false;
      }
    });
  }

  function clearSearchLoadingTimers() {
    if (Array.isArray(state.searchLoadingTimers) && state.searchLoadingTimers.length) {
      state.searchLoadingTimers.forEach(function (id) {
        window.clearTimeout(id);
      });
      state.searchLoadingTimers = [];
    }
  }

  function clearErrorCountdownTimer() {
    if (state.errorCountdownTimer) {
      window.clearInterval(state.errorCountdownTimer);
      state.errorCountdownTimer = null;
    }
  }

  function focusModalInitialElement(modalEl) {
    if (!modalEl) return;
    if (modalEl === els.resultModal && els.resultModalTitle) {
      els.resultModalTitle.setAttribute('tabindex', '-1');
      els.resultModalTitle.focus({ preventScroll: true });
      return;
    }
    const dialog = modalEl.querySelector('.modal-dialog');
    const focusables = getFocusableElements(dialog);
    if (focusables.length) {
      focusables[0].focus({ preventScroll: true });
    }
  }

  function openModal(modalEl) {
    if (!modalEl) return;
    if (els.navMenu && els.navMenu.classList.contains('is-open')) {
      setMobileNav(false, false);
    }
    if (state.focusTimer) {
      window.clearTimeout(state.focusTimer);
      state.focusTimer = null;
    }
    clearModalOpenFrame(modalEl);
    clearModalTimer(modalEl);

    const alreadyOpen = !modalEl.hidden && modalEl.classList.contains('is-open');
    if (modalEl.hidden) {
      state.lastFocusedElement = document.activeElement;
    }

    if (alreadyOpen) {
      focusModalInitialElement(modalEl);
      return;
    }
    modalEl.classList.remove('is-closing', 'is-open');
    modalEl.hidden = false;
    document.documentElement.classList.add('modal-open');
    document.body.classList.add('modal-open');
    setBackgroundInert(true);

    // Ép trình duyệt cập nhật trạng thái ẩn ban đầu trước khi kích hoạt transition mở
    void modalEl.offsetWidth;

    if (isReducedMotionPreferred()) {
      modalEl.classList.add('is-open');
      focusModalInitialElement(modalEl);
      return;
    }

    const frameState = { outer: 0, inner: 0 };
    frameState.outer = window.requestAnimationFrame(function () {
      frameState.inner = window.requestAnimationFrame(function () {
        state.modalOpenFrames.delete(modalEl);
        if (modalEl.hidden) return;
        modalEl.classList.add('is-open');
        focusModalInitialElement(modalEl);
      });
    });
    state.modalOpenFrames.set(modalEl, frameState);
  }

  function closeModalElement(modalEl, overrideCallback) {
    if (!modalEl || modalEl.hidden) {
      if (typeof overrideCallback === 'function') overrideCallback();
      return;
    }

    clearModalOpenFrame(modalEl);
    if (modalEl === els.resultModal) {
      clearModalErrorShake();
      clearModalSequentialFrame();
      clearModalSkeletonExit();
      clearSearchLoadingTimers();
      clearErrorCountdownTimer();
      if (state.activeSearchController) {
        state.searchRequestSeq += 1;
        state.activeSearchController.abort();
        state.activeSearchController = null;
        state.activeSearchKey = '';
        setSearchLoading(false, false);
      }
      if (state.activeLoadMoreController) {
        state.activeLoadMoreController.abort();
        state.activeLoadMoreController = null;
      }
      state.activePagination = null;
    }

    if (state.modalCloseTimers.has(modalEl)) {
      if (typeof overrideCallback === 'function') {
        modalEl._pendingCloseCallback = overrideCallback;
      }
      return;
    }
    modalEl._pendingCloseCallback = typeof overrideCallback === 'function' ? overrideCallback : null;

    let closed = false;
    const dialog = modalEl.querySelector('.modal-dialog');
    const finishClose = function () {
      if (closed) return;
      closed = true;
      const pendingCb = modalEl._pendingCloseCallback;
      modalEl._pendingCloseCallback = null;
      const tId = state.modalCloseTimers.get(modalEl);
      if (tId) {
        window.clearTimeout(tId);
        state.modalCloseTimers.delete(modalEl);
      }
      if (dialog) {
        dialog.removeEventListener('transitionend', onTransitionEnd);
        dialog.classList.remove('is-dragging');
        dialog.style.transform = '';
      }
      if (els.resultModalBackdrop) {
        els.resultModalBackdrop.classList.remove('is-dragging');
        els.resultModalBackdrop.style.opacity = '';
      }
      state.modalCloseCleanups.delete(modalEl);
      modalEl.classList.remove(
        'is-open',
        'is-closing',
        'is-seq-animating',
        'modal--from-skeleton',
        'modal--state-loading',
        'modal--state-success',
        'modal--state-not-found',
        'modal--state-error'
      );
      if (modalEl === els.resultModal) {
        state.lastModalResultState = null;
        modalEl.removeAttribute('aria-describedby');
        if (els.resultModalBody) {
          els.resultModalBody.classList.remove('is-retrying');
          els.resultModalBody.removeAttribute('aria-busy');
        }
      }
      modalEl.hidden = true;
      document.documentElement.classList.remove('modal-open');
      document.body.classList.remove('modal-open');
      setBackgroundInert(false);

      if (typeof pendingCb === 'function') {
        pendingCb();
      } else if (
        state.lastFocusedElement &&
        document.contains(state.lastFocusedElement) &&
        typeof state.lastFocusedElement.focus === 'function'
      ) {
        state.lastFocusedElement.focus();
      }
    };

    const onTransitionEnd = function (e) {
      if (e.target === dialog && (e.propertyName === 'opacity' || e.propertyName === 'transform')) {
        finishClose();
      }
    };

    modalEl.classList.remove('is-open');

    if (isReducedMotionPreferred()) {
      finishClose();
      return;
    }

    modalEl.classList.add('is-closing');
    if (dialog) {
      dialog.addEventListener('transitionend', onTransitionEnd);
      state.modalCloseCleanups.set(modalEl, function () {
        closed = true;
        dialog.removeEventListener('transitionend', onTransitionEnd);
      });
    }
    const timerId = window.setTimeout(finishClose, MODAL_CLOSE_DURATION_MS + 60);
    state.modalCloseTimers.set(modalEl, timerId);
  }

  /* ========================================================================
     Render Kết quả tra cứu trong Modal
     ======================================================================== */
  function getModalStatusIconSvg(iconType) {
    if (iconType === 'loading') {
      return '<span class="modal-loading-spinner" aria-hidden="true"></span>';
    }
    if (iconType === 'success') {
      return (
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">' +
        '<circle class="svg-check-circle" cx="12" cy="12" r="9.5"></circle>' +
        '<polyline class="svg-check-mark" points="7.8 12.3 10.7 15.2 16.4 9.2"></polyline>' +
        '</svg>'
      );
    }
    if (iconType === 'not_found') {
      return (
        '<svg class="svg-notfound-loupe" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">' +
        '<circle cx="11" cy="11" r="7"></circle>' +
        '<line x1="20" y1="20" x2="16.2" y2="16.2"></line>' +
        '</svg>'
      );
    }
    if (iconType === 'warning') {
      return (
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">' +
        '<circle cx="12" cy="12" r="10"></circle>' +
        '<line x1="12" y1="8" x2="12" y2="12"></line>' +
        '<line x1="12" y1="16" x2="12.01" y2="16"></line>' +
        '</svg>'
      );
    }
    if (iconType === 'error') {
      return (
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">' +
        '<circle cx="12" cy="12" r="10"></circle>' +
        '<line x1="15" y1="9" x2="9" y2="15"></line>' +
        '<line x1="9" y1="9" x2="15" y2="15"></line>' +
        '</svg>'
      );
    }
    return (
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">' +
      '<circle cx="12" cy="12" r="10"></circle>' +
      '<line x1="12" y1="16" x2="12" y2="12"></line>' +
      '<line x1="12" y1="8" x2="12.01" y2="8"></line>' +
      '</svg>'
    );
  }

  function clearModalSequentialFrame() {
    if (state.modalSeqFrame) {
      window.cancelAnimationFrame(state.modalSeqFrame);
      state.modalSeqFrame = null;
    }
  }

  function applyModalSequentialTiming(resultStateKey, itemCount, hasNotice) {
    if (!els.resultModal) return;
    const count = Math.max(0, Math.min(Number(itemCount) || 0, 4));
    const fromSkeleton = state.previousModalResultState === 'loading';
    els.resultModal.classList.toggle('modal--from-skeleton', fromSkeleton);

    // Nhịp xuất hiện có thứ tự rõ ràng: header -> tóm tắt -> danh sách -> ghi chú -> chân hộp thoại
    const listBase = fromSkeleton ? (hasNotice ? 105 : 90) : (hasNotice ? 130 : 115);
    const step = 42;
    const lastItemStart = listBase + Math.max(0, count - 1) * step;
    const noteDelay = Math.min(lastItemStart + 45, 270);
    const footerDelay = Math.max(fromSkeleton ? 145 : 175, noteDelay + 30);

    els.resultModal.style.setProperty('--rm-delay-list-base', listBase + 'ms');
    els.resultModal.style.setProperty('--rm-stagger-step', step + 'ms');
    els.resultModal.style.setProperty('--rm-delay-note', noteDelay + 'ms');
    els.resultModal.style.setProperty('--rm-delay-footer', footerDelay + 'ms');
  }

  function restartModalSequentialAnimations(resultStateKey, itemCount, hasNotice) {
    clearModalSequentialFrame();
    if (!els.resultModal) return;

    els.resultModal.classList.remove('is-seq-animating');

    if (resultStateKey === 'loading' || isReducedMotionPreferred()) {
      return;
    }

    applyModalSequentialTiming(resultStateKey, itemCount, hasNotice);

    // Ép reflow 1 lần duy nhất để đảm bảo chuỗi animation chạy lại chuẩn xác mỗi lần mở/chuyển trạng thái
    void els.resultModal.offsetWidth;
    state.modalSeqFrame = window.requestAnimationFrame(function () {
      state.modalSeqFrame = null;
      if (!els.resultModal || els.resultModal.hidden) return;
      els.resultModal.classList.add('is-seq-animating');
    });
  }

  function clearModalErrorShake() {
    if (state.modalErrorShakeDelayTimer) {
      window.clearTimeout(state.modalErrorShakeDelayTimer);
      state.modalErrorShakeDelayTimer = null;
    }
    if (state.modalErrorShakeCleanupTimer) {
      window.clearTimeout(state.modalErrorShakeCleanupTimer);
      state.modalErrorShakeCleanupTimer = null;
    }
    if (!els.resultModal) return;
    const dialog = els.resultModal.querySelector('.modal-dialog');
    if (dialog) {
      dialog.classList.remove('is-error-shaking');
    }
  }

  function triggerModalErrorShake(delayMs) {
    clearModalErrorShake();
    if (!els.resultModal || isReducedMotionPreferred()) return;
    const waitMs = typeof delayMs === 'number' && delayMs >= 0 ? delayMs : 400;
    state.modalErrorShakeDelayTimer = window.setTimeout(function () {
      state.modalErrorShakeDelayTimer = null;
      if (
        !els.resultModal ||
        els.resultModal.hidden ||
        !els.resultModal.classList.contains('is-open') ||
        !els.resultModal.classList.contains('modal--state-error')
      ) {
        return;
      }
      const dialog = els.resultModal.querySelector('.modal-dialog');
      if (!dialog) return;
      dialog.classList.remove('is-error-shaking');
      void dialog.offsetWidth;
      dialog.classList.add('is-error-shaking');
      state.modalErrorShakeCleanupTimer = window.setTimeout(function () {
        state.modalErrorShakeCleanupTimer = null;
        dialog.classList.remove('is-error-shaking');
      }, 400);
    }, waitMs);
  }

  function clearModalSkeletonExit() {
    if (state.modalSkeletonExitTimer) {
      window.clearTimeout(state.modalSkeletonExitTimer);
      state.modalSkeletonExitTimer = null;
    }
    if (state.modalHeightAnimFrame) {
      window.cancelAnimationFrame(state.modalHeightAnimFrame);
      state.modalHeightAnimFrame = null;
    }
    if (state.modalHeightAnimTimer) {
      window.clearTimeout(state.modalHeightAnimTimer);
      state.modalHeightAnimTimer = null;
    }
    if (!els.resultModalBody) return;
    els.resultModalBody.classList.remove('is-height-animating');
    els.resultModalBody.style.height = '';
    els.resultModalBody.querySelectorAll('.modal-skeleton--exiting').forEach(function (node) {
      if (node.parentNode) node.parentNode.removeChild(node);
    });
  }

  function swapModalBodySmoothly(renderFn) {
    if (!els.resultModalBody) {
      renderFn();
      return;
    }
    clearModalSkeletonExit();

    const isAlreadyOpen =
      els.resultModal && !els.resultModal.hidden && els.resultModal.classList.contains('is-open');
    els.resultModalBody.removeAttribute('aria-busy');
    if (!isAlreadyOpen || isReducedMotionPreferred()) {
      els.resultModalBody.classList.remove('is-retrying', 'is-height-animating');
      els.resultModalBody.style.height = '';
      renderFn();
      return;
    }

    const prevSkeleton = els.resultModalBody.querySelector('.modal-skeleton');
    const exitingSkeleton = prevSkeleton ? prevSkeleton.cloneNode(true) : null;
    const startHeight = els.resultModalBody.offsetHeight;

    renderFn();
    els.resultModalBody.classList.remove('is-retrying', 'is-swapped-in');
    els.resultModalBody.style.height = 'auto';
    const rawTargetHeight = els.resultModalBody.offsetHeight;
    const dialogEl = els.resultModal ? els.resultModal.querySelector('.modal-dialog') : null;
    const headerEl = els.resultModal ? els.resultModal.querySelector('.modal-header') : null;
    const footerEl = els.resultModalFooter;
    const maxDialogH = dialogEl
      ? parseFloat(window.getComputedStyle(dialogEl).maxHeight) || window.innerHeight * 0.88
      : window.innerHeight * 0.88;
    const availableBodyH = Math.max(
      140,
      Math.floor(
        maxDialogH -
          (headerEl ? headerEl.offsetHeight : 0) -
          (footerEl ? footerEl.offsetHeight : 0) -
          8
      )
    );
    const targetHeight = Math.min(rawTargetHeight, availableBodyH);

    // Crossfade mượt: giữ lớp Skeleton ở dạng overlay tuyệt đối (không chiếm thêm layout) và mờ dần 290ms
    if (exitingSkeleton) {
      exitingSkeleton.classList.add('modal-skeleton--exiting');
      exitingSkeleton.setAttribute('aria-hidden', 'true');
      exitingSkeleton.removeAttribute('aria-busy');
      els.resultModalBody.appendChild(exitingSkeleton);
      void exitingSkeleton.offsetWidth;
      window.requestAnimationFrame(function () {
        if (exitingSkeleton.parentNode) {
          exitingSkeleton.classList.add('is-fading-out');
        }
      });
      state.modalSkeletonExitTimer = window.setTimeout(function () {
        state.modalSkeletonExitTimer = null;
        if (exitingSkeleton.parentNode) {
          exitingSkeleton.parentNode.removeChild(exitingSkeleton);
        }
      }, 260);
    }

    if (Math.abs(targetHeight - startHeight) < 4) {
      els.resultModalBody.style.height = '';
      return;
    }

    els.resultModalBody.style.height = startHeight + 'px';
    els.resultModalBody.classList.add('is-height-animating');
    void els.resultModalBody.offsetHeight;

    state.modalHeightAnimFrame = window.requestAnimationFrame(function () {
      state.modalHeightAnimFrame = null;
      if (!els.resultModalBody) return;
      els.resultModalBody.style.height = targetHeight + 'px';
    });

    state.modalHeightAnimTimer = window.setTimeout(function () {
      state.modalHeightAnimTimer = null;
      if (!els.resultModalBody) return;
      els.resultModalBody.classList.remove('is-height-animating');
      els.resultModalBody.style.height = '';
    }, 265);
  }

  function resolveModalResultState(variant, iconType) {
    if (variant === 'loading' || iconType === 'loading') return 'loading';
    if (variant === 'success' || iconType === 'success') return 'success';
    if (iconType === 'not_found') return 'not_found';
    return 'error';
  }

  function setModalHeader(badgeText, badgeVariant, titleText, iconTypeOverride) {
    clearModalErrorShake();
    const variant = badgeVariant || 'info';
    const iconType = iconTypeOverride || variant;
    const resultState = resolveModalResultState(variant, iconType);
    state.previousModalResultState = state.lastModalResultState || null;
    state.lastModalResultState = resultState;

    if (els.resultModal) {
      els.resultModal.classList.remove(
        'modal--success',
        'modal--warning',
        'modal--error',
        'modal--info',
        'modal--loading',
        'modal--state-loading',
        'modal--state-success',
        'modal--state-not-found',
        'modal--state-error'
      );
      els.resultModal.classList.add('modal--' + variant);
      els.resultModal.classList.add('modal--state-' + resultState.replace('_', '-'));
    }
    if (els.resultModalIcon) {
      els.resultModalIcon.className = 'modal-status-icon modal-status-icon--' + variant;
      els.resultModalIcon.innerHTML = getModalStatusIconSvg(iconType);
    }
    if (els.resultModalBadge) {
      els.resultModalBadge.textContent = badgeText || '';
      els.resultModalBadge.className = 'modal-badge modal-badge--' + variant;
    }
    if (els.resultModalTitle) {
      els.resultModalTitle.textContent = titleText || 'Kết quả tra cứu';
    }
  }

  function renderSearchSkeletonModal(programName, queriedName) {
    clearSearchLoadingTimers();
    clearErrorCountdownTimer();
    if (els.resultModal) els.resultModal.removeAttribute('aria-describedby');
    setModalHeader('Đang tra cứu', 'loading', 'Đang tìm kiếm giấy chứng nhận...', 'loading');
    swapModalBodySmoothly(function () {
      els.resultModalBody.innerHTML = '';

      const wrap = document.createElement('div');
      wrap.className = 'modal-skeleton';
      wrap.setAttribute('aria-busy', 'true');
      wrap.setAttribute('aria-label', 'Đang tải kết quả tra cứu cho ' + queriedName);

      /* Lucian UX/UI Prompt #083 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#083 */
      wrap.innerHTML =
        '<p class="modal-skeleton__status" id="modal-loading-status" role="status">Đang đối chiếu dữ liệu chương trình...</p>' +
        '<div class="ux u083-trk u083-trk--modal" role="progressbar" aria-label="Tiến trình tra cứu"><span class="u083-seg a" aria-hidden="true"></span><span class="u083-seg b" aria-hidden="true"></span><span class="u083-fill" aria-hidden="true"></span></div>' +
        '<div class="modal-skeleton__message">' +
        '  <div class="skeleton-line skeleton-line--md skeleton-w-96"></div>' +
        '  <div class="skeleton-line skeleton-line--md skeleton-w-72"></div>' +
        '</div>' +
        '<div class="modal-skeleton__hint">' +
        '  <div class="skeleton-line skeleton-line--md skeleton-w-46"></div>' +
        '  <div class="modal-skeleton__checklist">' +
        '    <div class="modal-skeleton__check-row">' +
        '      <span class="modal-skeleton__dot" aria-hidden="true"></span>' +
        '      <div class="skeleton-line skeleton-line--sm skeleton-w-84"></div>' +
        '    </div>' +
        '    <div class="modal-skeleton__check-row">' +
        '      <span class="modal-skeleton__dot" aria-hidden="true"></span>' +
        '      <div class="skeleton-line skeleton-line--sm skeleton-w-76"></div>' +
        '    </div>' +
        '    <div class="modal-skeleton__check-row">' +
        '      <span class="modal-skeleton__dot" aria-hidden="true"></span>' +
        '      <div class="skeleton-line skeleton-line--sm skeleton-w-88"></div>' +
        '    </div>' +
        '  </div>' +
        '  <div class="skeleton-line skeleton-line--sm skeleton-w-90"></div>' +
        '</div>';

      els.resultModalBody.appendChild(wrap);
    });

    if (els.resultModalFooter) {
      els.resultModalFooter.innerHTML = '';
      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'btn-result-secondary';
      cancelBtn.textContent = 'Hủy tra cứu';
      cancelBtn.addEventListener('click', function () {
        if (state.activeSearchController) {
          state.activeSearchController.abort();
        }
        closeModalElement(els.resultModal);
        showToast('Đã hủy yêu cầu tra cứu.');
      });
      els.resultModalFooter.appendChild(cancelBtn);
    }

    state.searchLoadingTimers.push(
      window.setTimeout(function () {
        const st = document.getElementById('modal-loading-status');
        if (st && state.isSearching) {
          st.textContent = 'Thư mục có nhiều tệp, hệ thống đang tiếp tục tìm kiếm...';
        }
      }, 4000)
    );
    state.searchLoadingTimers.push(
      window.setTimeout(function () {
        const st = document.getElementById('modal-loading-status');
        if (st && state.isSearching) {
          st.textContent = 'Vẫn đang xử lý dữ liệu từ Google Drive, vui lòng giữ nguyên cửa sổ...';
        }
      }, 11000)
    );

    openModal(els.resultModal);
  }

  function buildResultSummary(programName, queriedName, matchCount) {
    const summary = document.createElement('div');
    summary.className = 'result-summary';

    const progRow = document.createElement('div');
    progRow.className = 'result-summary__row';
    progRow.style.setProperty('--row-index', '0');
    const progLabel = document.createElement('span');
    progLabel.className = 'result-summary__label';
    progLabel.textContent = 'Chương trình tham gia';
    const progVal = document.createElement('strong');
    progVal.className = 'result-summary__value';
    progVal.textContent = programName;
    progRow.appendChild(progLabel);
    progRow.appendChild(progVal);
    summary.appendChild(progRow);

    const queryRow = document.createElement('div');
    queryRow.className = 'result-summary__row';
    queryRow.style.setProperty('--row-index', '1');
    const queryLabel = document.createElement('span');
    queryLabel.className = 'result-summary__label';
    queryLabel.textContent = 'Họ và tên người tham gia';
    const queryVal = document.createElement('strong');
    queryVal.className = 'result-summary__value';
    queryVal.textContent =
      matchCount > 1
        ? queriedName + ' (' + String(matchCount).padStart(2, '0') + ' kết quả phù hợp)'
        : queriedName;
    queryRow.appendChild(queryLabel);
    queryRow.appendChild(queryVal);
    summary.appendChild(queryRow);

    return summary;
  }

  function buildResultNoteBox() {
    const box = document.createElement('aside');
    box.className = 'result-note-box';
    box.setAttribute('role', 'note');
    box.setAttribute('aria-label', 'Lưu ý về việc kiểm tra và lưu trữ giấy chứng nhận');

    const icon = document.createElement('span');
    icon.className = 'result-note-box__icon';
    icon.setAttribute('aria-hidden', 'true');
    icon.innerHTML =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">' +
      '<path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"></path>' +
      '<line x1="12" y1="9" x2="12" y2="13"></line>' +
      '<line x1="12" y1="17" x2="12.01" y2="17"></line>' +
      '</svg>';

    const text = document.createElement('p');
    text.className = 'result-note-box__text';

    const label = document.createElement('strong');
    label.className = 'result-note-box__label';
    label.textContent = 'Lưu ý: ';

    text.appendChild(label);
    text.appendChild(document.createTextNode(RESULT_NOTE_TEXT));

    box.appendChild(icon);
    box.appendChild(text);
    return box;
  }

  function buildAccentlessNotice(isMultiple) {
    const notice = document.createElement('div');
    notice.className = 'result-truncation-notice';
    notice.setAttribute('role', 'status');
    const strong = document.createElement('strong');
    strong.textContent = 'Lưu ý đối chiếu tên không dấu: ';
    notice.appendChild(strong);
    notice.appendChild(
      document.createTextNode(
        isMultiple
          ? 'Bạn đang tra cứu bằng tên không dấu nên hệ thống hiển thị tất cả các họ tên gần giống nhau. Bạn hãy mở Xem bản gốc để đối chiếu chính xác thông tin cá nhân hoặc nhập lại họ tên có dấu.'
          : 'Kết quả này khớp theo tên không dấu (có thể khác dấu thanh/nguyên âm). Bạn vui lòng mở Xem bản gốc để kiểm tra chính xác họ tên và thông tin cá nhân trước khi tải xuống.'
      )
    );
    return notice;
  }

  function buildAccentlessExtraNotice(extraCount, queriedName) {
    const box = document.createElement('div');
    box.className = 'result-accentless-extra';
    box.setAttribute('role', 'status');

    const text = document.createElement('span');
    text.textContent =
      'Ngoài kết quả trên, còn có ' +
      extraCount +
      ' tệp trùng tên dạng không dấu trong chương trình này. Nếu bản gốc trên chưa đúng của bạn, hãy xem thêm kết quả không dấu.';

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'result-accentless-extra__btn';
    btn.textContent = 'Xem thêm kết quả không dấu';
    btn.addEventListener('click', function () {
      performSearch({
        fromModalRetry: true,
        nameOverride: normalizeText(queriedName),
      });
    });

    box.appendChild(text);
    box.appendChild(btn);
    return box;
  }

  function triggerButtonFeedback(el) {
    if (!el || isReducedMotionPreferred()) return;
    const prevTimer = state.clickFeedbackTimers.get(el);
    if (prevTimer) window.clearTimeout(prevTimer);
    el.classList.remove('is-clicked');
    void el.offsetWidth;
    el.classList.add('is-clicked');
    const nextTimer = window.setTimeout(function () {
      el.classList.remove('is-clicked');
      state.clickFeedbackTimers.delete(el);
    }, 240);
    state.clickFeedbackTimers.set(el, nextTimer);
  }

  function buildMatchCard(match, index, cardOptions) {
    const prioritizeView = Boolean(cardOptions && cardOptions.prioritizeView);
    const isExactMatch = Boolean(cardOptions && cardOptions.isExact);
    const headingTag = cardOptions && cardOptions.headingTag === 'h4' ? 'h4' : 'h3';
    const item = document.createElement('article');
    item.className = 'result-item result-item--credential';
    if (typeof index === 'number') {
      item.style.setProperty('--item-index', String(Math.min(index, 4)));
    }

    const mime = String(match.mimeType || '').toLowerCase();
    const isPdf = mime.indexOf('pdf') !== -1;

    const head = document.createElement('div');
    head.className = 'result-item__head';

    const iconWrap = document.createElement('span');
    iconWrap.className = 'result-item__icon';
    iconWrap.setAttribute('aria-hidden', 'true');
    iconWrap.innerHTML = isPdf
      ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><line x1="16" y1="13" x2="8" y2="13"></line><line x1="16" y1="17" x2="8" y2="17"></line></svg>'
      : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><rect x="3" y="3" width="18" height="18" rx="2"></rect><circle cx="8.5" cy="8.5" r="1.5"></circle><polyline points="21 15 16 10 5 21"></polyline></svg>';

    const infoWrap = document.createElement('div');
    infoWrap.className = 'result-item__info';

    const cardDisplayName = match.fileName || match.name || 'Giấy chứng nhận điện tử';
    const nameEl = document.createElement(headingTag);
    nameEl.className = 'result-item__name';
    nameEl.textContent = cardDisplayName;
    infoWrap.appendChild(nameEl);

    const chipsWrap = document.createElement('div');
    chipsWrap.className = 'result-item__chips';

    let formatLabel = '';
    if (isPdf) {
      formatLabel = 'PDF';
    } else if (mime.indexOf('png') !== -1) {
      formatLabel = 'PNG';
    } else if (mime.indexOf('jpeg') !== -1 || mime.indexOf('jpg') !== -1) {
      formatLabel = 'JPG';
    }

    const rawMatchReason = typeof match.matchReason === 'string' ? match.matchReason.trim() : '';
    const matchReason =
      rawMatchReason === 'Tên tệp có kèm thông tin bổ sung (lớp/MSSV)' ? '' : rawMatchReason;
    const showExactBadge = isExactMatch && !matchReason;

    if (formatLabel && showExactBadge) {
      const doublePill = document.createElement('span');
      doublePill.className = 'result-double-pill';

      const fmtPart = document.createElement('span');
      fmtPart.className = 'result-double-pill__fmt';
      fmtPart.textContent = formatLabel;

      const verPart = document.createElement('span');
      verPart.className = 'result-double-pill__ver';
      verPart.innerHTML =
        '<svg class="result-double-pill__check" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
        '<path d="M3.2 8.4l3.1 3.1 6.5-6.8"></path>' +
        '</svg><span>Khớp chính xác</span>';

      doublePill.appendChild(fmtPart);
      doublePill.appendChild(verPart);
      chipsWrap.appendChild(doublePill);
    } else {
      if (formatLabel) {
        const fmtChip = document.createElement('span');
        fmtChip.className = 'result-chip result-chip--format';
        fmtChip.textContent = formatLabel;
        chipsWrap.appendChild(fmtChip);
      }
      if (showExactBadge) {
        const verifiedChip = document.createElement('span');
        verifiedChip.className = 'result-chip result-chip--verified';
        verifiedChip.innerHTML =
          '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" aria-hidden="true">' +
          '<polyline points="20 6 9 17 4 12"></polyline>' +
          '</svg><span>Khớp chính xác</span>';
        chipsWrap.appendChild(verifiedChip);
      }
    }

    const sizeText = formatFileSizeVi(match.fileSize);
    if (sizeText) {
      const sizeChip = document.createElement('span');
      sizeChip.className = 'result-chip';
      sizeChip.textContent = sizeText;
      chipsWrap.appendChild(sizeChip);
    }

    if (chipsWrap.childNodes.length) {
      infoWrap.appendChild(chipsWrap);
    }

    if (matchReason) {
      const reasonEl = document.createElement('span');
      reasonEl.className = 'result-item__reason';
      reasonEl.innerHTML =
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" aria-hidden="true">' +
        '<circle cx="12" cy="12" r="10"></circle>' +
        '<line x1="12" y1="16" x2="12" y2="12"></line>' +
        '<line x1="12" y1="8" x2="12.01" y2="8"></line>' +
        '</svg>';
      const reasonText = document.createElement('span');
      reasonText.textContent = matchReason;
      reasonEl.appendChild(reasonText);
      infoWrap.appendChild(reasonEl);
    }

    head.appendChild(iconWrap);
    head.appendChild(infoWrap);

    const actions = document.createElement('div');
    actions.className = 'result-item__actions';

    if (isSafeCertificateUrl(match.viewUrl)) {
      const viewLink = document.createElement('a');
      viewLink.href = match.viewUrl;
      viewLink.target = '_blank';
      viewLink.rel = 'noopener noreferrer';
      viewLink.className = prioritizeView ? 'btn-result-primary' : 'btn-result-secondary';
      viewLink.setAttribute('aria-label', 'Xem bản gốc ' + cardDisplayName + ' (mở trong tab mới)');
      viewLink.innerHTML =
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">' +
        '<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path>' +
        '<circle cx="12" cy="12" r="3"></circle>' +
        '</svg><span>Xem bản gốc</span>';
      viewLink.addEventListener('click', function () {
        triggerButtonFeedback(viewLink);
      });
      actions.appendChild(viewLink);
    }

    if (isSafeCertificateUrl(match.downloadUrl)) {
      /* Lucian UX/UI Prompt #004 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#004 */
      const downloadLink = document.createElement('a');
      downloadLink.href = match.downloadUrl;
      downloadLink.target = '_blank';
      downloadLink.rel = 'noopener noreferrer';
      downloadLink.className = (prioritizeView ? 'btn-result-secondary' : 'btn-result-primary') + ' ux u004-dl';
      downloadLink.dataset.state = 'idle';
      downloadLink.setAttribute('aria-label', 'Tải xuống ' + cardDisplayName + ' (mở trong tab mới)');
      downloadLink.innerHTML =
        '<span class="u004-track" aria-hidden="true"><span class="u004-bar"></span></span>' +
        '<span class="u004-idle" aria-hidden="true">' +
        '<span class="u004-arw"><svg viewBox="0 0 24 24">' +
        '<g class="u004-a"><path d="M12 4.5v11M7 11l5 5 5-5"></path></g>' +
        '<path d="M5 19.5h14"></path>' +
        '</svg></span>' +
        '<span class="u004-txt">Tải xuống</span>' +
        '</span>' +
        '<span class="u004-ok" aria-hidden="true">' +
        '<i class="u004-chk"><svg viewBox="0 0 16 16"><path d="M3.5 8.4l3 3 6-6.4"></path></svg></i>' +
        '<span>Đã bắt đầu tải</span>' +
        '</span>';

      let dlRaf = 0;
      let dlTimers = [];

      const clearDlAnim = function () {
        dlTimers.forEach(function (t) {
          window.clearTimeout(t);
        });
        dlTimers = [];
        if (dlRaf) {
          window.cancelAnimationFrame(dlRaf);
          dlRaf = 0;
        }
      };

      const scheduleDl = function (fn, ms) {
        dlTimers.push(
          window.setTimeout(function () {
            if (downloadLink.isConnected) fn();
          }, ms)
        );
      };

      const finishDownloadState = function () {
        downloadLink.dataset.state = 'done';
        downloadLink.style.setProperty('--p', '1');
        announceLiveStatus('Đã bắt đầu tải giấy chứng nhận ' + cardDisplayName);
        scheduleDl(function () {
          clearDlAnim();
          downloadLink.dataset.state = 'idle';
          downloadLink.style.setProperty('--p', '0');
        }, 1500);
      };

      downloadLink.addEventListener('click', function () {
        clearDlAnim();
        downloadLink.style.setProperty('--p', '0');
        if (isReducedMotionPreferred()) {
          finishDownloadState();
          return;
        }
        downloadLink.dataset.state = 'run';
        const dur = 360;
        const t0 = performance.now();
        const step = function (now) {
          if (!downloadLink.isConnected) return;
          const x = Math.min(1, (now - t0) / dur);
          const v = Math.min(1, x + Math.sin(x * Math.PI * 3) * 0.045 * (1 - x));
          downloadLink.style.setProperty('--p', v.toFixed(4));
          if (x < 1) {
            dlRaf = window.requestAnimationFrame(step);
          } else {
            dlRaf = 0;
            finishDownloadState();
          }
        };
        dlRaf = window.requestAnimationFrame(step);
      });
      actions.appendChild(downloadLink);
    }

    const shareUrl = isSafeCertificateUrl(match.viewUrl)
      ? match.viewUrl
      : isSafeCertificateUrl(match.downloadUrl)
        ? match.downloadUrl
        : '';
    if (shareUrl) {
      const copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.className = 'btn-result-copy';
      copyBtn.setAttribute('aria-label', 'Sao chép liên kết ' + cardDisplayName);
      const copyIconSvg =
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">' +
        '<rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect>' +
        '<path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>' +
        '</svg>';
      const copiedIconSvg =
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true">' +
        '<polyline points="20 6 9 17 4 12"></polyline>' +
        '</svg>';
      copyBtn.innerHTML =
        '<span class="btn-result-copy__icon" aria-hidden="true">' +
        copyIconSvg +
        '</span><span class="btn-result-copy__label">Sao chép liên kết</span>';
      copyBtn.addEventListener('click', async function () {
        const ok = await copyText(shareUrl);
        if (ok) {
          const iconEl = copyBtn.querySelector('.btn-result-copy__icon');
          const labelEl = copyBtn.querySelector('.btn-result-copy__label');
          copyBtn.classList.add('is-copied');
          if (iconEl) iconEl.innerHTML = copiedIconSvg;
          if (labelEl) labelEl.textContent = 'Đã sao chép';
          const prevTimer = state.copyTimers.get(copyBtn);
          if (prevTimer) window.clearTimeout(prevTimer);
          const nextTimer = window.setTimeout(function () {
            copyBtn.classList.remove('is-copied');
            if (iconEl) iconEl.innerHTML = copyIconSvg;
            if (labelEl) labelEl.textContent = 'Sao chép liên kết';
            state.copyTimers.delete(copyBtn);
          }, 2000);
          state.copyTimers.set(copyBtn, nextTimer);
        }
        showToast(
          ok
            ? 'Đã sao chép liên kết giấy chứng nhận.'
            : 'Không thể sao chép tự động. Vui lòng nhấn giữ nút Xem bản gốc để sao chép liên kết.',
          ok ? 'success' : 'error'
        );
      });
      actions.appendChild(copyBtn);
    }

    item.appendChild(head);
    item.appendChild(actions);
    return item;
  }

  function buildInAppModalTip() {
    const tip = document.createElement('p');
    tip.className = 'result-inapp-tip';
    tip.textContent =
      'Nếu nút Tải xuống không phản hồi khi mở bằng Zalo, Facebook hoặc Messenger, bạn hãy chọn Sao chép liên kết rồi dán vào Chrome hoặc Safari để tải giấy chứng nhận.';
    return tip;
  }

  function renderModalFooter(primaryAction, secondaryAction) {
    if (!els.resultModalFooter) return;
    els.resultModalFooter.innerHTML = '';

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'btn-result-secondary';
    closeBtn.textContent = 'Đóng';
    closeBtn.addEventListener('click', function () {
      closeModalElement(els.resultModal);
    });
    els.resultModalFooter.appendChild(closeBtn);

    if (secondaryAction) {
      const secBtn = document.createElement('button');
      secBtn.type = 'button';
      secBtn.className = 'btn-result-secondary';
      secBtn.textContent = secondaryAction.label;
      secBtn.addEventListener('click', function () {
        closeModalElement(els.resultModal, secondaryAction.onClick);
      });
      els.resultModalFooter.appendChild(secBtn);
    }

    if (primaryAction) {
      const actBtn = document.createElement('button');
      actBtn.type = 'button';
      actBtn.className = 'btn-result-primary';
      actBtn.textContent = primaryAction.label;
      actBtn.addEventListener('click', function () {
        if (primaryAction.keepOpen) {
          if (typeof primaryAction.onClick === 'function') {
            primaryAction.onClick(actBtn);
          }
        } else {
          closeModalElement(els.resultModal, primaryAction.onClick);
        }
      });
      els.resultModalFooter.appendChild(actBtn);
    }
  }

  function formatFoundCountTitle(count) {
    if (typeof count === 'number' && count > 0) {
      return 'Đã tìm thấy ' + String(count).padStart(2, '0') + ' giấy chứng nhận phù hợp';
    }
    return 'Đã tìm thấy giấy chứng nhận phù hợp';
  }

  function renderSuccess(data, programName, queriedName) {
    clearSearchLoadingTimers();
    clearErrorCountdownTimer();
    const rawMatches = Array.isArray(data.matches) ? data.matches : [];
    const matches = rawMatches.filter(hasValidCertificateLink);
    if (!matches.length) {
      if (rawMatches.length > 0) {
        renderErrorModal({
          code: 'E_INVALID_LINK',
          title: 'Liên kết giấy chứng nhận không hợp lệ',
          message: 'Không thể xác minh đường dẫn xem hoặc tải giấy chứng nhận trả về từ máy chủ.',
          actionHint: 'Bạn vui lòng thử tra cứu lại hoặc liên hệ Ban Tuyên giáo – Truyền thông để được hỗ trợ.',
          retryable: true,
        });
        return;
      }
      renderNotFound(data, programName, queriedName);
      return;
    }

    const titleText = formatFoundCountTitle(matches.length);
    if (els.resultModal) els.resultModal.removeAttribute('aria-describedby');
    setModalHeader('Tra cứu thành công', 'success', titleText, 'success');
    swapModalBodySmoothly(function () {
      els.resultModalBody.innerHTML = '';

      els.resultModalBody.appendChild(buildResultSummary(programName, queriedName, 1));

      const isAccentlessMatch =
        data.matchedBy === 'accentless_query' || data.matchedBy === 'accentless_file';
      if (isAccentlessMatch) {
        els.resultModalBody.appendChild(buildAccentlessNotice(false));
      }

      const list = document.createElement('div');
      list.className = 'result-list';
      list.appendChild(
        buildMatchCard(matches[0], 0, {
          prioritizeView: isAccentlessMatch,
          isExact: !isAccentlessMatch,
        })
      );
      els.resultModalBody.appendChild(list);

      if (Number(data.accentlessExtraCount) > 0 && hasVietnameseDiacritics(queriedName)) {
        els.resultModalBody.appendChild(
          buildAccentlessExtraNotice(Number(data.accentlessExtraCount), queriedName)
        );
      }

      els.resultModalBody.appendChild(buildResultNoteBox());
      if (isInAppBrowser()) {
        els.resultModalBody.appendChild(buildInAppModalTip());
      }
    });

    renderModalFooter({
      label: 'Tiếp tục tra cứu',
      onClick: function () {
        if (els.fullnameInput) {
          els.fullnameInput.focus();
          els.fullnameInput.select();
        }
      },
    });
    state.hasCompletedSearch = true;
    syncStepCompletionUI();
    announceLiveStatus(titleText);
    openModal(els.resultModal);
    restartModalSequentialAnimations(
      'success',
      1,
      data.matchedBy === 'accentless_query' || data.matchedBy === 'accentless_file'
    );
  }

  function renderMulti(data, programName, queriedName, programIdArg) {
    clearSearchLoadingTimers();
    clearErrorCountdownTimer();
    const rawMatches = Array.isArray(data.matches) ? data.matches : [];
    const matches = rawMatches.filter(hasValidCertificateLink);
    if (!matches.length) {
      if (rawMatches.length > 0) {
        renderErrorModal({
          code: 'E_INVALID_LINK',
          title: 'Liên kết giấy chứng nhận không hợp lệ',
          message: 'Không thể xác minh đường dẫn xem hoặc tải giấy chứng nhận trả về từ máy chủ.',
          actionHint: 'Bạn vui lòng thử tra cứu lại hoặc liên hệ Ban Tuyên giáo – Truyền thông để được hỗ trợ.',
          retryable: true,
        });
        return;
      }
      renderNotFound(data, programName, queriedName);
      return;
    }

    const totalMatches =
      typeof data.totalMatches === 'number' && data.totalMatches >= matches.length
        ? data.totalMatches
        : matches.length;
    const currentPage = Number(data.page) > 0 ? Number(data.page) : 1;
    const pageSize = Number(data.pageSize) > 0 ? Number(data.pageSize) : 20;
    const totalPages = Number(data.totalPages) > 0 ? Number(data.totalPages) : 0;
    const maxDisplayable =
      Number(data.maxDisplayableMatches) > 0
        ? Math.min(totalMatches, Number(data.maxDisplayableMatches))
        : totalPages > 0
          ? Math.min(totalMatches, totalPages * pageSize)
          : totalMatches;
    const hasHiddenMatches = totalMatches > matches.length;
    const hasMore =
      typeof data.hasMore === 'boolean'
        ? data.hasMore &&
          matches.length < maxDisplayable &&
          !(totalPages > 0 && currentPage >= totalPages)
        : hasHiddenMatches;
    const isInitialCapped =
      Boolean(data.paginationCapped) ||
      (!hasMore && totalPages > 0 && totalMatches > totalPages * pageSize);
    const activeProgramId =
      (programIdArg && String(programIdArg).trim()) ||
      (els.programSelect ? els.programSelect.value.trim() : '');
    const paginationSeq = state.searchRequestSeq;
    const isAccentlessMatch =
      data.matchedBy === 'accentless_query' || data.matchedBy === 'accentless_file';

    state.activePagination = hasMore
      ? {
          seq: paginationSeq,
          programId: activeProgramId,
          programName: programName,
          fullName: queriedName,
          page: currentPage,
          pageSize: pageSize,
          totalPages: totalPages,
          maxDisplayable: maxDisplayable,
          loadedCount: matches.length,
          loadedIds: new Set(
            matches
              .map(function (m) {
                return m && m.id ? String(m.id) : '';
              })
              .filter(Boolean)
          ),
          totalMatches: totalMatches,
          isLoadingMore: false,
        }
      : null;

    const titleText =
      hasMore || isInitialCapped
        ? 'Tìm thấy ' + totalMatches + ' kết quả (đang hiển thị ' + matches.length + '/' + totalMatches + ')'
        : formatFoundCountTitle(matches.length);
    if (els.resultModal) els.resultModal.removeAttribute('aria-describedby');
    setModalHeader('Tra cứu thành công', 'success', titleText, 'success');
    swapModalBodySmoothly(function () {
      els.resultModalBody.innerHTML = '';

      els.resultModalBody.appendChild(
        buildResultSummary(programName, queriedName, hasMore || isInitialCapped ? totalMatches : matches.length)
      );

      let truncationNoticeEl = null;
      let truncationNoticeTextNode = null;
      if (hasMore || isInitialCapped) {
        const notice = document.createElement('div');
        notice.className = 'result-truncation-notice';
        notice.setAttribute('role', 'status');
        const strong = document.createElement('strong');
        strong.textContent = 'Có nhiều kết quả trùng khớp: ';
        notice.appendChild(strong);
        truncationNoticeTextNode = document.createTextNode(
          hasMore
            ? 'Đang hiển thị ' +
                matches.length +
                '/' +
                totalMatches +
                ' tệp. Bạn có thể nhấn "Tải thêm kết quả" bên dưới hoặc nhập đầy đủ họ và tên có dấu để thu hẹp.'
            : 'Đã hiển thị tối đa ' +
                matches.length +
                '/' +
                totalMatches +
                ' tệp. Vui lòng nhập đầy đủ họ và tên có dấu để thu hẹp kết quả.'
        );
        notice.appendChild(truncationNoticeTextNode);
        truncationNoticeEl = notice;
        els.resultModalBody.appendChild(notice);
      }
      if (isAccentlessMatch) {
        els.resultModalBody.appendChild(buildAccentlessNotice(true));
      }

      const list = document.createElement('div');
      list.className = 'result-list';
      matches.forEach(function (match, idx) {
        list.appendChild(
          buildMatchCard(match, idx, {
            prioritizeView: true,
            isExact: !isAccentlessMatch,
          })
        );
      });
      els.resultModalBody.appendChild(list);

      if (Number(data.accentlessExtraCount) > 0 && hasVietnameseDiacritics(queriedName)) {
        els.resultModalBody.appendChild(
          buildAccentlessExtraNotice(Number(data.accentlessExtraCount), queriedName)
        );
      }

      if (hasMore) {
        const loadMoreWrap = document.createElement('div');
        loadMoreWrap.className = 'result-load-more-wrap';

        const loadMoreBtn = document.createElement('button');
        loadMoreBtn.type = 'button';
        loadMoreBtn.className = 'btn-result-secondary btn-load-more';
        const initialLoadableRemaining = Math.max(1, maxDisplayable - matches.length);
        loadMoreBtn.textContent =
          'Tải thêm kết quả (' + initialLoadableRemaining + ' còn lại)';

        loadMoreBtn.addEventListener('click', async function () {
          const pag = state.activePagination;
          if (!pag || pag.isLoadingMore || pag.seq !== state.searchRequestSeq) return;
          const endpoint = buildSearchEndpoint();
          if (!endpoint || !pag.programId) return;

          if (state.activeLoadMoreController) {
            state.activeLoadMoreController.abort();
          }
          const loadMoreController = new AbortController();
          state.activeLoadMoreController = loadMoreController;

          pag.isLoadingMore = true;
          loadMoreBtn.disabled = true;
          loadMoreBtn.textContent = 'Đang tải thêm kết quả...';

          try {
            const prevPage = pag.page;
            const nextPage = prevPage + 1;
            const nextData = await executeSearchRequest(
              endpoint,
              {
                method: 'POST',
                headers: {
                  'Content-Type': API_MODE === 'gas' ? 'text/plain;charset=utf-8' : 'application/json',
                },
                body: JSON.stringify({
                  programId: pag.programId,
                  fullName: pag.fullName,
                  sessionId: state.sessionId,
                  page: nextPage,
                  pageSize: pag.pageSize,
                }),
              },
              loadMoreController,
              pag.seq
            );

            if (
              state.activeLoadMoreController !== loadMoreController ||
              !state.activePagination ||
              state.activePagination.seq !== state.searchRequestSeq ||
              !els.resultModal ||
              els.resultModal.hidden
            ) {
              return;
            }

            if (nextData && nextData.status === 'not_found') {
              clearSearchMemCache();
              if (truncationNoticeEl && truncationNoticeEl.parentNode) {
                truncationNoticeEl.parentNode.removeChild(truncationNoticeEl);
              }
              loadMoreWrap.remove();
              state.activePagination = null;
              if (els.resultModalTitle) {
                els.resultModalTitle.textContent = formatFoundCountTitle(pag.loadedCount);
              }
              showToast('Danh sách giấy chứng nhận vừa được cập nhật. Bạn vui lòng tra cứu lại.', 'warning');
              return;
            }

            if (!nextData || nextData.status !== 'ok' || !Array.isArray(nextData.matches)) {
              throw new Error(
                (nextData && nextData.error && nextData.error.message) ||
                  'Không thể tải thêm kết quả lúc này.'
              );
            }

            syncServerCacheVersion(nextData.cacheVersion);
            const serverShrank =
              typeof nextData.totalMatches === 'number' && nextData.totalMatches < pag.loadedCount;
            if (typeof nextData.totalMatches === 'number' && nextData.totalMatches >= pag.loadedCount) {
              pag.totalMatches = nextData.totalMatches;
            }
            if (Number(nextData.totalPages) > 0) {
              pag.totalPages = Number(nextData.totalPages);
            }
            if (Number(nextData.maxDisplayableMatches) > 0) {
              pag.maxDisplayable = Math.min(pag.totalMatches, Number(nextData.maxDisplayableMatches));
            } else if (pag.totalPages > 0) {
              pag.maxDisplayable = Math.min(pag.totalMatches, pag.totalPages * pag.pageSize);
            } else {
              pag.maxDisplayable = pag.totalMatches;
            }

            let firstNewCard = null;
            let appendedCount = 0;
            nextData.matches.forEach(function (match) {
              if (!hasValidCertificateLink(match)) {
                return;
              }
              const mid = match && match.id ? String(match.id) : '';
              if (mid && pag.loadedIds && pag.loadedIds.has(mid)) {
                return;
              }
              if (mid && pag.loadedIds) {
                pag.loadedIds.add(mid);
              }
              const cardEl = buildMatchCard(match, pag.loadedCount + appendedCount, {
                prioritizeView: true,
                isExact: !isAccentlessMatch,
              });
              cardEl.classList.add('is-loaded-more');
              cardEl.style.setProperty('--load-more-delay', Math.min(appendedCount, 5) * 45 + 'ms');
              if (appendedCount === 0) firstNewCard = cardEl;
              appendedCount += 1;
              list.appendChild(cardEl);
            });

            const returnedPage = Number(nextData.page) > 0 ? Number(nextData.page) : nextPage;
            pag.page = Math.max(prevPage, returnedPage);
            pag.loadedCount += appendedCount;
            if (firstNewCard) {
              firstNewCard.setAttribute('tabindex', '-1');
              firstNewCard.focus({ preventScroll: true });
            }
            const totalRemaining = Math.max(0, pag.totalMatches - pag.loadedCount);
            const loadableRemaining = Math.max(0, pag.maxDisplayable - pag.loadedCount);
            const reachedPageCap = pag.totalPages > 0 && pag.page >= pag.totalPages;
            const stalledPagination = returnedPage <= prevPage && appendedCount === 0;
            const stillHasMore =
              Boolean(nextData.hasMore) &&
              loadableRemaining > 0 &&
              !reachedPageCap &&
              !stalledPagination &&
              nextData.matches.length > 0;
            const isServerCapped =
              Boolean(nextData.paginationCapped) ||
              (pag.totalPages > 0 && pag.totalMatches > pag.totalPages * pag.pageSize);
            const stoppedByCap =
              !stillHasMore &&
              totalRemaining > 0 &&
              !serverShrank &&
              (isServerCapped || (stalledPagination && Boolean(nextData.hasMore)));

            announceLiveStatus(
              stoppedByCap
                ? 'Đã tải thêm ' +
                    appendedCount +
                    ' kết quả (đã hiển thị tối đa ' +
                    pag.loadedCount +
                    '/' +
                    pag.totalMatches +
                    ').'
                : stillHasMore
                  ? 'Đã tải thêm ' +
                      appendedCount +
                      ' kết quả (đang hiển thị ' +
                      pag.loadedCount +
                      '/' +
                      pag.totalMatches +
                      ').'
                  : 'Đã hiển thị đầy đủ ' + pag.loadedCount + ' kết quả.'
            );

            if (els.resultModalTitle) {
              els.resultModalTitle.textContent =
                stillHasMore || stoppedByCap
                  ? 'Tìm thấy ' +
                    pag.totalMatches +
                    ' kết quả (đang hiển thị ' +
                    pag.loadedCount +
                    '/' +
                    pag.totalMatches +
                    ')'
                  : formatFoundCountTitle(pag.loadedCount);
            }

            if (stillHasMore) {
              if (truncationNoticeTextNode) {
                truncationNoticeTextNode.nodeValue =
                  'Đang hiển thị ' +
                  pag.loadedCount +
                  '/' +
                  pag.totalMatches +
                  ' tệp. Bạn có thể nhấn "Tải thêm kết quả" bên dưới hoặc nhập đầy đủ họ và tên có dấu để thu hẹp.';
              }
              loadMoreBtn.disabled = false;
              loadMoreBtn.textContent = 'Tải thêm kết quả (' + loadableRemaining + ' còn lại)';
            } else {
              if (stoppedByCap) {
                if (truncationNoticeTextNode) {
                  truncationNoticeTextNode.nodeValue =
                    'Đã hiển thị tối đa ' +
                    pag.loadedCount +
                    '/' +
                    pag.totalMatches +
                    ' tệp. Vui lòng nhập đầy đủ họ và tên có dấu để thu hẹp kết quả.';
                }
              } else {
                if (truncationNoticeEl && truncationNoticeEl.parentNode) {
                  truncationNoticeEl.parentNode.removeChild(truncationNoticeEl);
                }
                if (serverShrank) {
                  clearSearchMemCache();
                }
              }
              loadMoreWrap.remove();
              state.activePagination = null;
            }
          } catch (loadErr) {
            if (loadErr && loadErr.code === 'E_ABORTED') return;
            loadMoreBtn.disabled = false;
            const retryRemaining = Math.max(
              1,
              (pag.maxDisplayable || pag.totalMatches) - pag.loadedCount
            );
            loadMoreBtn.textContent = 'Thử tải thêm lại (' + retryRemaining + ' còn lại)';
            showToast(
              (loadErr && loadErr.message) || 'Không thể tải thêm kết quả. Vui lòng thử lại.',
              'error'
            );
          } finally {
            if (state.activeLoadMoreController === loadMoreController) {
              state.activeLoadMoreController = null;
            }
            if (state.activePagination && state.activePagination.seq === pag.seq) {
              state.activePagination.isLoadingMore = false;
            }
          }
        });

        loadMoreWrap.appendChild(loadMoreBtn);
        els.resultModalBody.appendChild(loadMoreWrap);
      }

      els.resultModalBody.appendChild(buildResultNoteBox());
      if (isInAppBrowser()) {
        els.resultModalBody.appendChild(buildInAppModalTip());
      }
    });

    renderModalFooter({
      label: 'Tiếp tục tra cứu',
      onClick: function () {
        if (els.fullnameInput) {
          els.fullnameInput.focus();
          els.fullnameInput.select();
        }
      },
    });
    state.hasCompletedSearch = true;
    syncStepCompletionUI();
    announceLiveStatus(titleText);
    openModal(els.resultModal);
    restartModalSequentialAnimations(
      'success',
      matches.length,
      hasMore || isInitialCapped || isAccentlessMatch
    );
  }

  function renderNotFound(data, programName, queriedName) {
    clearSearchLoadingTimers();
    clearErrorCountdownTimer();
    const isEmptyProgram = Boolean(data && data.emptyProgram === true);
    if (isEmptyProgram) {
      if (els.resultModal) els.resultModal.setAttribute('aria-describedby', 'result-modal-desc');
      setModalHeader('Chưa cập nhật', 'info', 'Chương trình chưa có giấy chứng nhận', 'info');
      swapModalBodySmoothly(function () {
        els.resultModalBody.innerHTML = '';

        const msg = document.createElement('p');
        msg.id = 'result-modal-desc';
        msg.className = 'modal-message';
        msg.textContent =
          (data && data.message) ||
          'Chương trình “' +
            programName +
            '” hiện chưa có tệp giấy chứng nhận hợp lệ nào được cập nhật trên hệ thống.';

        const hint = document.createElement('div');
        hint.className = 'modal-hint';

        const hintTitle = document.createElement('strong');
        hintTitle.textContent = 'Thông tin thêm: ';
        hint.appendChild(hintTitle);
        hint.appendChild(
          document.createTextNode(
            'Thư mục giấy chứng nhận của chương trình này đang trống hoặc đang trong quá trình hoàn tất phát hành. Bạn không cần nhập lại họ và tên — hãy quay lại sau khi có thông báo mới trên Fanpage hoặc liên hệ Ban Tuyên giáo – Truyền thông để được xác nhận tiến độ.'
          )
        );

        els.resultModalBody.appendChild(msg);
        els.resultModalBody.appendChild(hint);
      });

      renderModalFooter(
        {
          label: 'Chọn chương trình khác',
          onClick: function () {
            const programsEl = document.getElementById('programs');
            if (programsEl && typeof programsEl.scrollIntoView === 'function') {
              programsEl.scrollIntoView({
                behavior: isReducedMotionPreferred() ? 'auto' : 'smooth',
                block: 'start',
              });
              window.setTimeout(function () {
                if (els.programFilterInput && !els.programFilterInput.disabled) {
                  els.programFilterInput.focus({ preventScroll: true });
                } else if (els.programSelect && !els.programSelect.disabled) {
                  els.programSelect.focus({ preventScroll: true });
                }
              }, 350);
            } else if (els.programSelect) {
              els.programSelect.focus();
            }
          },
        },
        {
          label: 'Liên hệ hỗ trợ',
          onClick: function () {
            const contactEl = document.getElementById('contact');
            if (contactEl && typeof contactEl.scrollIntoView === 'function') {
              contactEl.scrollIntoView({
                behavior: isReducedMotionPreferred() ? 'auto' : 'smooth',
                block: 'start',
              });
              window.setTimeout(function () {
                if (typeof contactEl.focus === 'function') {
                  contactEl.focus({ preventScroll: true });
                }
              }, 350);
            }
          },
        }
      );
      announceLiveStatus('Chương trình hiện chưa có giấy chứng nhận được cập nhật.');
      openModal(els.resultModal);
      restartModalSequentialAnimations('not_found', 0, true);
      return;
    }

    if (els.resultModal) els.resultModal.setAttribute('aria-describedby', 'result-modal-desc');
    setModalHeader('Tra cứu thất bại', 'warning', 'Không tìm thấy giấy chứng nhận phù hợp', 'not_found');
    swapModalBodySmoothly(function () {
      els.resultModalBody.innerHTML = '';

      const msg = document.createElement('p');
      msg.id = 'result-modal-desc';
      msg.className = 'modal-message';
      msg.textContent =
        (data && data.message) ||
        'Không tìm thấy giấy chứng nhận phù hợp cho “' +
          queriedName +
          '” trong chương trình “' +
          programName +
          '”.';

      const hint = document.createElement('div');
      hint.className = 'modal-hint modal-hint--warning';

      const hintIntro = document.createElement('strong');
      hintIntro.textContent = 'Bạn vui lòng kiểm tra lại:';
      hint.appendChild(hintIntro);

      const checklist = document.createElement('ul');
      checklist.className = 'modal-checklist';
      const items = [
        'Đã chọn đúng chương trình tham gia chưa.',
        'Họ và tên đã nhập đầy đủ, chính xác chưa.',
        'Giấy chứng nhận có thể chưa được cập nhật nếu thuộc đợt cấp bổ sung.',
      ];
      const queryHasDiacritics = hasVietnameseDiacritics(queriedName);
      if (!queryHasDiacritics) {
        items.splice(2, 0, 'Thử nhập đầy đủ họ và tên có dấu tiếng Việt để đối chiếu chính xác hơn.');
      } else {
        items.splice(
          2,
          0,
          'Nếu chưa chắc chắn về dấu thanh hoặc tên tệp có thể bị sai dấu, hãy thử tra cứu bằng họ và tên không dấu.'
        );
      }
      items.forEach(function (itemText, idx) {
        const li = document.createElement('li');
        li.textContent = itemText;
        li.style.setProperty('--item-index', String(Math.min(idx, 4)));
        checklist.appendChild(li);
      });
      hint.appendChild(checklist);

      const hintFooter = document.createElement('span');
      hintFooter.textContent =
        'Nếu vẫn không tìm thấy, bạn vui lòng liên hệ Ban Tuyên giáo – Truyền thông để được hỗ trợ.';
      hint.appendChild(hintFooter);

      els.resultModalBody.appendChild(msg);
      els.resultModalBody.appendChild(hint);

      const suggestions = Array.isArray(data && data.suggestions)
        ? data.suggestions.filter(hasValidCertificateLink)
        : [];
      if (suggestions.length) {
        const sugSection = document.createElement('section');
        sugSection.className = 'result-suggestions';
        sugSection.setAttribute('aria-label', 'Gợi ý tệp gần đúng');

        const sugHeader = document.createElement('div');
        sugHeader.className = 'result-suggestions__header';

        const sugTitle = document.createElement('h3');
        sugTitle.className = 'result-suggestions__title';
        sugTitle.textContent = 'Gợi ý tên gần giống (' + suggestions.length + ' tệp)';

        const sugWarn = document.createElement('p');
        sugWarn.className = 'result-suggestions__warning';
        sugWarn.textContent =
          'Lưu ý: Đây là các tệp gần đúng, không chắc chắn là của bạn. Vui lòng chọn Xem bản gốc để đối chiếu thông tin cá nhân trước khi tải xuống.';

        sugHeader.appendChild(sugTitle);
        sugHeader.appendChild(sugWarn);
        sugSection.appendChild(sugHeader);

        const sugList = document.createElement('div');
        sugList.className = 'result-suggestions__list';
        suggestions.forEach(function (item, idx) {
          sugList.appendChild(
            buildMatchCard(item, idx, { prioritizeView: true, headingTag: 'h4' })
          );
        });
        sugSection.appendChild(sugList);
        els.resultModalBody.appendChild(sugSection);
      }
    });

    renderModalFooter(
      {
        label: 'Tra cứu khác',
        onClick: function () {
          if (els.fullnameInput) {
            els.fullnameInput.focus();
            els.fullnameInput.select();
          }
        },
      },
      {
        label: 'Liên hệ hỗ trợ',
        onClick: function () {
          const contactEl = document.getElementById('contact');
          if (contactEl && typeof contactEl.scrollIntoView === 'function') {
            contactEl.scrollIntoView({
              behavior: isReducedMotionPreferred() ? 'auto' : 'smooth',
              block: 'start',
            });
            window.setTimeout(function () {
              if (typeof contactEl.focus === 'function') {
                contactEl.focus({ preventScroll: true });
              }
            }, 350);
          }
        },
      }
    );
    announceLiveStatus('Không tìm thấy giấy chứng nhận phù hợp.');
    openModal(els.resultModal);
    restartModalSequentialAnimations('not_found', 4, false);
  }

  function renderErrorModal(errObj) {
    clearErrorCountdownTimer();
    const code = (errObj && errObj.code) || '';
    const isWarning =
      code === 'E_VALIDATION' ||
      code === 'E_PAYLOAD_TOO_LARGE' ||
      code === 'E_RATE_LIMIT' ||
      code === 'E_BUSY' ||
      code === 'E_INCOMPLETE_INDEX' ||
      code === 'E_INDEX_LARGE';
    const isConnectionError = code === 'E_NETWORK' || code === 'E_TIMEOUT';
    const badgeVariant = isWarning ? 'warning' : 'error';
    const badgeLabel = isWarning
      ? 'Lưu ý thao tác'
      : isConnectionError
        ? 'Lỗi kết nối'
        : 'Lỗi hệ thống';

    let title = (errObj && errObj.title) || 'Không thể hoàn tất tra cứu';
    let message =
      (errObj && errObj.message) || 'Không thể tra cứu giấy chứng nhận. Vui lòng thử lại.';

    if (code === 'E_VALIDATION' && (!errObj || !errObj.title)) {
      title = 'Yêu cầu tra cứu không hợp lệ';
    }
    if (code === 'E_VALIDATION' && (!errObj || !errObj.message)) {
      message = 'Yêu cầu tra cứu chưa hợp lệ. Vui lòng kiểm tra thông tin và thử lại.';
    }
    if (code === 'E_INTERNAL' && (!errObj || !errObj.title)) {
      title = 'Hệ thống tạm thời gián đoạn';
    }
    if (code === 'E_INTERNAL' && (!errObj || !errObj.message)) {
      message = 'Không thể xử lý yêu cầu vào lúc này. Vui lòng thử lại sau.';
    }

    const actionHint = (errObj && errObj.actionHint) || '';

    if (els.resultModal) els.resultModal.setAttribute('aria-describedby', 'result-modal-desc');
    setModalHeader(badgeLabel, badgeVariant, title, badgeVariant);
    swapModalBodySmoothly(function () {
      els.resultModalBody.innerHTML = '';

      const msg = document.createElement('p');
      msg.id = 'result-modal-desc';
      msg.className = 'modal-message';
      msg.textContent = message;
      els.resultModalBody.appendChild(msg);

      if (actionHint) {
        const hint = document.createElement('p');
        hint.className = 'modal-hint modal-hint--' + badgeVariant;
        hint.textContent = actionHint;
        els.resultModalBody.appendChild(hint);
      }

      if (errObj && errObj.correlationId) {
        const cidEl = document.createElement('p');
        cidEl.className = 'error-correlation-id';
        cidEl.textContent = 'Mã tra soát: ' + String(errObj.correlationId);
        els.resultModalBody.appendChild(cidEl);
      }
    });

    let primaryAction = null;
    if (code === 'E_NOT_FOUND_PROGRAM') {
      primaryAction = {
        label: 'Làm mới danh sách',
        onClick: function () {
          loadPrograms(true);
        },
      };
    } else if (errObj && errObj.retryable) {
      const retryAfterSec =
        errObj && Number(errObj.retryAfterSec) > 0 ? Math.min(60, Math.ceil(Number(errObj.retryAfterSec))) : 0;
      primaryAction = {
        label: retryAfterSec > 0 ? 'Thử lại sau ' + retryAfterSec + 's' : 'Thử lại ngay',
        keepOpen: true,
        onClick: function (btnEl) {
          if (btnEl) {
            btnEl.disabled = true;
            btnEl.textContent = 'Đang thử lại...';
          }
          const retryOpts = Object.assign({}, state.lastSearchOptions || {}, { fromModalRetry: true });
          performSearch(retryOpts).then(function (started) {
            if (started === false && btnEl && document.contains(btnEl)) {
              btnEl.disabled = false;
              btnEl.textContent = 'Thử lại ngay';
            }
          });
        },
      };
    }

    const wasAlreadyOpen =
      els.resultModal && !els.resultModal.hidden && els.resultModal.classList.contains('is-open');
    const enteredErrorState = !wasAlreadyOpen || state.previousModalResultState !== 'error';
    renderModalFooter(primaryAction);

    const retryAfterSecInit =
      errObj && errObj.retryable && Number(errObj.retryAfterSec) > 0
        ? Math.min(60, Math.ceil(Number(errObj.retryAfterSec)))
        : 0;
    if (retryAfterSecInit > 0 && els.resultModalFooter) {
      const retryBtn = els.resultModalFooter.querySelector('.btn-result-primary');
      if (retryBtn) {
        let secsLeft = retryAfterSecInit;
        retryBtn.disabled = true;
        retryBtn.textContent = 'Thử lại sau ' + secsLeft + 's';
        state.errorCountdownTimer = window.setInterval(function () {
          secsLeft -= 1;
          if (secsLeft <= 0 || !document.contains(retryBtn)) {
            clearErrorCountdownTimer();
            if (document.contains(retryBtn)) {
              retryBtn.disabled = false;
              retryBtn.textContent = 'Thử lại ngay';
            }
          } else {
            retryBtn.textContent = 'Thử lại sau ' + secsLeft + 's';
          }
        }, 1000);
      }
    }
    announceLiveStatus(title);
    openModal(els.resultModal);
    restartModalSequentialAnimations('error', 0, Boolean(actionHint));

    // Rung nhẹ hộp thoại 1 lần duy nhất (±5px, 300ms) khi chuyển sang trạng thái lỗi / quá tải
    if (
      enteredErrorState &&
      (badgeVariant === 'error' || code === 'E_RATE_LIMIT' || code === 'E_BUSY')
    ) {
      triggerModalErrorShake(wasAlreadyOpen ? 180 : 400);
    }
  }

  /* ========================================================================
     Thực hiện tra cứu (chống ghi đè kết quả, chống gửi trùng & retry có kiểm soát)
     ======================================================================== */
  /* Lucian UX/UI Prompt #083 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#083 */
  let searchDoneTimer = null;

  function setSearchLoading(isLoading, didSucceed) {
    const wasSearching = state.isSearching;
    state.isSearching = Boolean(isLoading);
    if (els.lookupCard) {
      if (searchDoneTimer) {
        window.clearTimeout(searchDoneTimer);
        searchDoneTimer = null;
      }
      if (state.isSearching) {
        els.lookupCard.classList.remove('is-search-done');
        els.lookupCard.classList.add('is-searching');
      } else {
        els.lookupCard.classList.remove('is-searching');
        if (wasSearching && didSucceed === true && !isReducedMotionPreferred()) {
          els.lookupCard.classList.add('is-search-done');
          searchDoneTimer = window.setTimeout(function () {
            if (els.lookupCard) els.lookupCard.classList.remove('is-search-done');
            searchDoneTimer = null;
          }, 420);
        }
      }
    }
    if (!els.submitBtn) return;
    els.submitBtn.classList.toggle('is-loading', state.isSearching);
    els.submitBtn.setAttribute('aria-busy', state.isSearching ? 'true' : 'false');
    if (els.submitLabel) {
      els.submitLabel.textContent = state.isSearching
        ? 'Đang tìm kiếm giấy chứng nhận...'
        : 'Tra cứu giấy chứng nhận';
    }
    if (state.isSearching) {
      announceLiveStatus('Đang tìm kiếm giấy chứng nhận...');
    }
    updateSubmitAvailability();
  }

  async function executeSearchRequest(endpoint, fetchOptions, controller, searchSeq) {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      const offlineErr = new Error('Thiết bị đang ngoại tuyến. Vui lòng kiểm tra kết nối mạng và thử lại.');
      offlineErr.code = 'E_NETWORK';
      throw offlineErr;
    }
    let networkAttempt = 0;
    let busyAttempt = 0;
    while (true) {
      try {
        const res = await fetchJsonWithTimeout(
          endpoint,
          fetchOptions,
          REQUEST_TIMEOUT_MS,
          controller
        );
        // GAS luôn trả HTTP 200 kể cả khi E_BUSY -> thử lại có kiểm soát 1 lần kèm jitter
        if (
          res &&
          res.status === 'error' &&
          res.error &&
          res.error.code === 'E_BUSY' &&
          busyAttempt < SEARCH_BUSY_MAX_RETRIES &&
          searchSeq === state.searchRequestSeq &&
          !controller.signal.aborted
        ) {
          busyAttempt += 1;
          const retrySec = Number(res.error.retryAfterSec);
          const baseDelayMs = retrySec > 0 ? Math.min(4500, retrySec * 1000) : 2600;
          const jitter = Math.floor(Math.random() * 600);
          await waitMs(baseDelayMs + jitter, controller.signal);
          if (searchSeq !== state.searchRequestSeq || controller.signal.aborted) {
            const abortErr = new Error('Yêu cầu đã được hủy do có thao tác mới hơn.');
            abortErr.code = 'E_ABORTED';
            throw abortErr;
          }
          continue;
        }
        return res;
      } catch (err) {
        if (
          networkAttempt >= SEARCH_MAX_RETRIES ||
          !isRetryableSearchError(err) ||
          (typeof navigator !== 'undefined' && navigator.onLine === false) ||
          searchSeq !== state.searchRequestSeq ||
          controller.signal.aborted
        ) {
          throw err;
        }
        const backoffMs = SEARCH_RETRY_DELAY_MS * Math.pow(2, networkAttempt);
        networkAttempt += 1;
        const jitter = Math.floor(Math.random() * 350);
        await waitMs(backoffMs + jitter, controller.signal);
        if (searchSeq !== state.searchRequestSeq || controller.signal.aborted) {
          const abortErr = new Error('Yêu cầu đã được hủy do có thao tác mới hơn.');
          abortErr.code = 'E_ABORTED';
          throw abortErr;
        }
      }
    }
  }

  async function performSearch(options) {
    const fromModalRetry = Boolean(options && options.fromModalRetry);
    const hasNameOverride = Boolean(options && typeof options.nameOverride === 'string');

    showFormAlert('');
    setProgramFieldInvalid(false);
    setFieldError('');

    if (!state.programsLoaded) {
      showFormAlert('Danh sách chương trình đang được tải. Vui lòng chờ trong giây lát.', 'warning');
      return false;
    }

    if (!state.programs.length) {
      showFormAlert('Hiện chưa có chương trình nào trong danh mục để tra cứu.', 'warning');
      return false;
    }

    const endpoint = buildSearchEndpoint();
    if (!endpoint) {
      showFormAlert('Hệ thống chưa sẵn sàng tra cứu. Vui lòng thử lại sau.', 'error');
      return false;
    }

    const programId = els.programSelect ? els.programSelect.value.trim() : '';
    const rawName = hasNameOverride
      ? options.nameOverride
      : els.fullnameInput
        ? els.fullnameInput.value
        : '';
    const fullName = sanitizeInputName(rawName);

    if (!programId) {
      setProgramFieldInvalid(true);
      showFormAlert('Vui lòng chọn chương trình tham gia trước khi tra cứu.', 'warning');
      triggerShake(els.programSelect);
      if (els.programSelect) els.programSelect.focus();
      return false;
    }

    if (fullName.length < 2) {
      setFieldError('Vui lòng nhập đầy đủ họ và tên (tối thiểu 2 ký tự).');
      triggerShake(els.fullnameInput);
      if (els.fullnameInput) els.fullnameInput.focus();
      return false;
    }

    if (fullName.length > 100) {
      setFieldError('Họ và tên không được vượt quá 100 ký tự.');
      triggerShake(els.fullnameInput);
      if (els.fullnameInput) els.fullnameInput.focus();
      return false;
    }

    if (!hasLetters(fullName)) {
      setFieldError('Vui lòng nhập họ và tên có ít nhất một chữ cái hợp lệ.');
      triggerShake(els.fullnameInput);
      if (els.fullnameInput) els.fullnameInput.focus();
      return false;
    }

    const nextSearchKey = makeSearchCacheKey(programId, fullName);
    const nowTs = Date.now();

    // Chặn gửi trùng lặp cho CÙNG một truy vấn đang chạy; nếu truy vấn KHÁC sẽ chủ động hủy yêu cầu cũ bằng AbortController
    if (state.isSearching && state.activeSearchKey === nextSearchKey) {
      showToast('Hệ thống đang tra cứu, vui lòng chờ trong giây lát...');
      return false;
    }
    if (!fromModalRetry && state.lastSubmitKey === nextSearchKey && nowTs - state.lastSubmitAt < SEARCH_SUBMIT_DEDUP_MS) {
      return false;
    }
    state.lastSubmitKey = nextSearchKey;
    state.lastSubmitAt = nowTs;
    state.lastSearchOptions = hasNameOverride ? { nameOverride: options.nameOverride } : null;

    if (els.fullnameInput) {
      els.fullnameInput.classList.add('is-valid');
      // Ẩn bàn phím ảo trên điện thoại khi gửi tra cứu để bottom-sheet mở toàn khung
      if (isTouchCoarsePointer() && document.activeElement === els.fullnameInput) {
        els.fullnameInput.blur();
      }
    }
    syncStepCompletionUI();

    const selectedProgram = state.programs.find(function (p) {
      return p.id === programId;
    });
    const programName = selectedProgram ? selectedProgram.name : 'Chương trình đã chọn';

    // Kiểm tra bộ nhớ đệm phiên (bỏ qua khi người dùng nhấn Thử lại từ modal để lấy dữ liệu mới nhất)
    const cachedSearchData = fromModalRetry ? null : readSearchMemCache(programId, fullName);
    if (cachedSearchData) {
      // Hủy mọi tác vụ tải thêm / tra cứu cũ và tăng seq để tránh phản hồi cũ ghi đè kết quả cache
      cancelPendingWarm(false);
      clearSearchLoadingTimers();
      clearErrorCountdownTimer();
      if (state.activeLoadMoreController) {
        state.activeLoadMoreController.abort();
        state.activeLoadMoreController = null;
      }
      state.activePagination = null;
      if (state.activeSearchController) {
        state.activeSearchController.abort();
        state.activeSearchController = null;
        state.activeSearchKey = '';
        setSearchLoading(false, false);
      }
      state.searchRequestSeq += 1;

      const cachedMatches = Array.isArray(cachedSearchData.matches)
        ? cachedSearchData.matches.filter(hasValidCertificateLink)
        : [];
      if (!cachedMatches.length) {
        renderNotFound(cachedSearchData, cachedSearchData.programName || programName, fullName);
        return true;
      }
      const cachedSingle =
        cachedMatches.length === 1 &&
        !cachedSearchData.hasMore &&
        !(typeof cachedSearchData.totalMatches === 'number' && cachedSearchData.totalMatches > 1);
      if (cachedSingle) {
        renderSuccess(cachedSearchData, cachedSearchData.programName || programName, fullName);
      } else {
        renderMulti(cachedSearchData, cachedSearchData.programName || programName, fullName, programId);
      }
      return true;
    }

    // Hủy tác vụ làm ấm nền (nếu đang chờ) để ưu tiên toàn bộ băng thông cho yêu cầu tra cứu
    cancelPendingWarm(false);

    if (state.activeLoadMoreController) {
      state.activeLoadMoreController.abort();
      state.activeLoadMoreController = null;
    }
    state.activePagination = null;
    if (state.activeSearchController) {
      state.activeSearchController.abort();
    }

    const searchSeq = ++state.searchRequestSeq;
    const controller = new AbortController();
    let searchCompletedCleanly = false;
    state.activeSearchController = controller;
    state.activeSearchKey = nextSearchKey;
    setSearchLoading(true);

    const modalIsOpenNow =
      els.resultModal && !els.resultModal.hidden && els.resultModal.classList.contains('is-open');
    if (fromModalRetry && modalIsOpenNow && els.resultModalBody) {
      els.resultModalBody.classList.add('is-retrying');
      els.resultModalBody.setAttribute('aria-busy', 'true');
    } else {
      renderSearchSkeletonModal(programName, fullName);
    }

    try {
      const payload = {
        programId: programId,
        fullName: fullName,
        sessionId: state.sessionId,
      };

      const fetchOptions = {
        method: 'POST',
        headers: {
          'Content-Type': API_MODE === 'gas' ? 'text/plain;charset=utf-8' : 'application/json',
        },
        body: JSON.stringify(payload),
      };

      const data = await executeSearchRequest(endpoint, fetchOptions, controller, searchSeq);
      if (state.searchRequestSeq !== searchSeq || state.activeSearchController !== controller) {
        return;
      }

      syncServerCacheVersion(data.cacheVersion);
      // Đánh dấu chương trình đã được lập chỉ mục trên máy chủ
      if (data.status !== 'error') {
        state.warmedPrograms[programId] = Date.now();
      }

      if (data.status === 'error') {
        renderErrorModal(
          data.error || {
            code: 'E_INTERNAL',
            title: 'Hệ thống tạm thời gián đoạn',
            message: 'Không thể xử lý yêu cầu tra cứu. Vui lòng thử lại sau.',
            retryable: true,
          }
        );
        return;
      }

      if (data.status === 'not_found') {
        searchCompletedCleanly = true;
        renderNotFound(data, data.programName || programName, fullName);
        return;
      }

      const rawMatches = Array.isArray(data.matches) ? data.matches : [];
      const matches = rawMatches.filter(hasValidCertificateLink);
      if (!matches.length) {
        if (rawMatches.length > 0) {
          renderErrorModal({
            code: 'E_INVALID_LINK',
            title: 'Liên kết giấy chứng nhận không hợp lệ',
            message: 'Không thể xác minh đường dẫn xem hoặc tải giấy chứng nhận trả về từ máy chủ.',
            actionHint: 'Bạn vui lòng thử tra cứu lại hoặc liên hệ Ban Tuyên giáo – Truyền thông để được hỗ trợ.',
            retryable: true,
          });
          return;
        }
        searchCompletedCleanly = true;
        renderNotFound(data, data.programName || programName, fullName);
        return;
      }

      searchCompletedCleanly = true;
      const sanitizedData = Object.assign({}, data, { matches: matches });
      writeSearchMemCache(programId, fullName, sanitizedData);
      const isSingleResult =
        matches.length === 1 &&
        !sanitizedData.hasMore &&
        !(typeof sanitizedData.totalMatches === 'number' && sanitizedData.totalMatches > 1);
      if (isSingleResult) {
        renderSuccess(sanitizedData, sanitizedData.programName || programName, fullName);
      } else {
        renderMulti(sanitizedData, sanitizedData.programName || programName, fullName, programId);
      }
    } catch (err) {
      if (
        state.searchRequestSeq !== searchSeq ||
        state.activeSearchController !== controller ||
        (err && err.code === 'E_ABORTED')
      ) {
        return;
      }
      if (err && err.payload && err.payload.error) {
        renderErrorModal(err.payload.error);
      } else {
        const errCode = (err && err.code) || 'E_NETWORK';
        const isTimeout = errCode === 'E_TIMEOUT';
        const isNetwork = errCode === 'E_NETWORK';
        renderErrorModal({
          code: errCode,
          title: isTimeout
            ? 'Hết thời gian chờ phản hồi'
            : isNetwork
              ? 'Lỗi kết nối máy chủ'
              : 'Hệ thống tạm thời gián đoạn',
          message:
            (err && err.message) ||
            (isTimeout || isNetwork
              ? 'Không thể tra cứu giấy chứng nhận. Vui lòng thử lại.'
              : 'Không thể xử lý yêu cầu tra cứu. Vui lòng thử lại sau.'),
          actionHint: 'Vui lòng kiểm tra đường truyền mạng và nhấn Thử lại ngay.',
          retryable: true,
        });
      }
    } finally {
      if (state.searchRequestSeq === searchSeq && state.activeSearchController === controller) {
        clearSearchLoadingTimers();
        if (els.resultModalBody) {
          els.resultModalBody.classList.remove('is-retrying');
          els.resultModalBody.removeAttribute('aria-busy');
        }
        state.activeSearchController = null;
        state.activeSearchKey = '';
        setSearchLoading(false, searchCompletedCleanly);
      }
    }
  }

  /* ========================================================================
     Điều hướng Mobile, Scroll-spy tối ưu rAF, Parallax nhẹ & Hiệu ứng xuất hiện
     ======================================================================== */
  function handleMobileNavKeydown(e) {
    if (!els.navMenu || !els.navMenu.classList.contains('is-open') || e.key !== 'Tab') return;
    const focusables = getFocusableElements(els.navMenu);
    if (els.navToggle && !els.navToggle.hidden && els.navToggle.offsetParent !== null) {
      focusables.unshift(els.navToggle);
    }
    if (!focusables.length) return;

    const first = focusables[0];
    const last = focusables[focusables.length - 1];

    if (focusables.indexOf(document.activeElement) === -1) {
      e.preventDefault();
      (e.shiftKey ? last : first).focus();
      return;
    }

    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  }

  function setMobileNavBackgroundInert(isInert) {
    const bgTargets = [
      document.querySelector('main'),
      document.querySelector('footer'),
      els.inappBanner,
      els.mobileDock,
      els.backToTop,
    ];
    bgTargets.forEach(function (el) {
      if (!el) return;
      if (isInert) {
        el.setAttribute('aria-hidden', 'true');
        if ('inert' in el) el.inert = true;
      } else {
        el.removeAttribute('aria-hidden');
        if ('inert' in el) el.inert = false;
      }
    });
  }

  function setMobileNav(open, restoreFocus) {
    if (!els.navMenu || !els.navToggle || !els.navBackdrop) return;
    if (open && els.header) {
      if (state.headerHidden) {
        state.headerHidden = false;
        els.header.classList.remove('is-scroll-hidden');
        document.documentElement.classList.remove('header-is-hidden');
      }
      const headerBox = els.header.querySelector('.header-inner') || els.header;
      const headerTopOffset = parseFloat(window.getComputedStyle(els.header).top) || 0;
      const headerBottom = Math.max(58, Math.round((headerBox.offsetHeight || 64) + headerTopOffset));
      document.documentElement.style.setProperty('--nav-drawer-top', headerBottom + 'px');
    }
    if (state.navBackdropTimer) {
      window.clearTimeout(state.navBackdropTimer);
      state.navBackdropTimer = null;
    }
    if (state.navBackdropFrame) {
      window.cancelAnimationFrame(state.navBackdropFrame);
      state.navBackdropFrame = null;
    }
    const wasOpen = els.navMenu.classList.contains('is-open');
    els.navMenu.classList.toggle('is-open', open);
    if (els.header) els.header.classList.toggle('is-nav-open', open);
    els.navToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    els.navToggle.setAttribute('aria-label', open ? 'Đóng menu điều hướng' : 'Mở menu điều hướng');

    if (open) {
      els.navBackdrop.hidden = false;
      if (isReducedMotionPreferred()) {
        els.navBackdrop.classList.add('is-open');
      } else {
        void els.navBackdrop.offsetWidth;
        state.navBackdropFrame = window.requestAnimationFrame(function () {
          state.navBackdropFrame = null;
          if (!els.navBackdrop.hidden) {
            els.navBackdrop.classList.add('is-open');
          }
        });
      }
    } else {
      els.navBackdrop.classList.remove('is-open');
      if (isReducedMotionPreferred() || !wasOpen) {
        els.navBackdrop.hidden = true;
      } else {
        state.navBackdropTimer = window.setTimeout(function () {
          state.navBackdropTimer = null;
          if (!els.navMenu.classList.contains('is-open')) {
            els.navBackdrop.hidden = true;
          }
        }, 210);
      }
    }
    document.documentElement.classList.toggle('nav-open', open);
    document.body.classList.toggle('nav-open', open);
    setMobileNavBackgroundInert(open);

    if (open && !wasOpen) {
      const focusables = getFocusableElements(els.navMenu);
      if (focusables.length) {
        window.requestAnimationFrame(function () {
          focusables[0].focus();
        });
      }
    } else if (!open && wasOpen && restoreFocus) {
      els.navToggle.focus();
    }
  }

  function initScrollAndReveal() {
    const revealEls = Array.from(document.querySelectorAll('.reveal'));
    const reducedMotion = isReducedMotionPreferred();

    if (reducedMotion || !('IntersectionObserver' in window)) {
      revealEls.forEach(function (el) {
        el.style.setProperty('--reveal-delay', '0ms');
        el.classList.add('is-visible', 'is-revealed');
      });
    } else {
      const vh = window.innerHeight || document.documentElement.clientHeight || 800;
      const pendingReveal = [];

      // Hiển thị ngay các phần tử đã nằm trong hoặc phía trên khung nhìn ban đầu (0ms delay)
      revealEls.forEach(function (el) {
        const rect = el.getBoundingClientRect();
        if (rect.top <= vh * 0.96) {
          el.style.setProperty('--reveal-delay', '0ms');
          el.classList.add('is-visible', 'is-revealed');
        } else {
          pendingReveal.push(el);
        }
      });

      if (pendingReveal.length) {
        let remainingReveals = pendingReveal.length;
        const revealObserver = new IntersectionObserver(
          function (entries) {
            let batchIndex = 0;
            entries.forEach(function (entry) {
              if (!entry.isIntersecting && entry.boundingClientRect.top > 0) {
                return;
              }
              const target = entry.target;
              const scrolledPast = entry.boundingClientRect.top < 0;
              const delayMs = scrolledPast ? 0 : Math.min(batchIndex * 80, 160);
              target.style.setProperty('--reveal-delay', delayMs + 'ms');
              if (scrolledPast && target.classList.contains('reveal-group')) {
                target.classList.add('is-revealed-instant');
              }
              target.classList.add('is-visible', 'is-revealed');
              revealObserver.unobserve(target);
              remainingReveals -= 1;
              batchIndex += 1;
            });
            if (remainingReveals <= 0) {
              revealObserver.disconnect();
              if (state.revealObserver === revealObserver) {
                state.revealObserver = null;
              }
            }
          },
          { threshold: 0.06, rootMargin: '0px 0px -64px 0px' }
        );

        state.revealObserver = revealObserver;
        pendingReveal.forEach(function (el) {
          revealObserver.observe(el);
        });
      }
    }

    const sections = ['lookup', 'programs', 'guide', 'faq', 'contact']
      .map(function (id) {
        return document.getElementById(id);
      })
      .filter(Boolean);

    // Đã lược bỏ JS parallax để tránh thay đổi transform mỗi frame cuộn

    // Chuẩn bị nút back-to-top cho hiệu ứng chuyển mượt bằng CSS
    if (els.backToTop) {
      els.backToTop.hidden = false;
      els.backToTop.setAttribute('aria-hidden', 'true');
      els.backToTop.tabIndex = -1;
    }

    let scrollTicking = false;
    let resizeTimer = null;
    let sectionOffsets = [];
    let cachedDocHeight = 0;
    let navMetrics = new Map();
    let lastIndicatorId = null;
    let navIndicatorSnapFrame = null;
    let navClickTargetId = null;
    let navClickLockTimer = null;

    function clearNavClickLock() {
      navClickTargetId = null;
      if (navClickLockTimer) {
        window.clearTimeout(navClickLockTimer);
        navClickLockTimer = null;
      }
    }

    function setActiveNavLinks(targetId) {
      let activeLinkEl = null;
      els.navLinks.forEach(function (link) {
        const hrefId = (link.getAttribute('href') || '').replace(/^#/, '');
        const isActive = hrefId === targetId;
        link.classList.toggle('is-active', isActive);
        if (isActive) {
          activeLinkEl = link;
          link.setAttribute('aria-current', 'location');
        } else {
          link.removeAttribute('aria-current');
        }
      });
      if (els.mobileDockLinks && els.mobileDockLinks.length) {
        const dockTarget = targetId === 'guide' ? 'programs' : targetId;
        els.mobileDockLinks.forEach(function (item) {
          const isMatch = (item.dataset.dockTarget || '') === dockTarget;
          item.classList.toggle('is-active', isMatch);
          if (isMatch) {
            item.setAttribute('aria-current', 'location');
          } else {
            item.removeAttribute('aria-current');
          }
        });
      }
      return activeLinkEl;
    }

    function measureNavIndicatorMetrics() {
      navMetrics.clear();
      if (!els.navIndicator || window.innerWidth < 1201) return;
      const firstLink = els.navLinks[0];
      const navList = firstLink ? firstLink.closest('.nav-list') : null;
      if (!navList) return;
      const listRect = navList.getBoundingClientRect();
      const borderLeft = navList.clientLeft || 0;
      els.navLinks.forEach(function (link) {
        const hrefId = (link.getAttribute('href') || '').replace(/^#/, '');
        if (!hrefId) return;
        const linkRect = link.getBoundingClientRect();
        // Rút ngắn 20% so với độ dài (linkRect.width - 20) và căn giữa dưới mục điều hướng
        const width = Math.max(16, Math.round((linkRect.width - 20) * 0.8));
        const left = Math.round(linkRect.left - listRect.left - borderLeft + (linkRect.width - width) / 2);
        navMetrics.set(hrefId, { left: left, width: width });
      });
    }

    function updateNavIndicator(sectionId, force, snap) {
      if (!els.navIndicator) return;
      if (window.innerWidth < 1201) {
        if (lastIndicatorId !== null || force) {
          els.navIndicator.classList.remove('is-ready', 'is-snapping');
          els.navIndicator.style.transform = '';
          els.navIndicator.style.width = '';
          lastIndicatorId = null;
        }
        return;
      }
      if (!force && lastIndicatorId === sectionId) return;
      let metric = navMetrics.get(sectionId);
      if (!metric) {
        measureNavIndicatorMetrics();
        metric = navMetrics.get(sectionId);
      }
      if (metric) {
        const isFirstPaint = !els.navIndicator.classList.contains('is-ready');
        const shouldSnap = Boolean(snap || isFirstPaint || isReducedMotionPreferred());
        if (shouldSnap) {
          els.navIndicator.classList.add('is-snapping');
        }
        els.navIndicator.style.width = metric.width + 'px';
        els.navIndicator.style.transform = 'translate3d(' + metric.left + 'px, 0, 0)';
        lastIndicatorId = sectionId;
        if (shouldSnap) {
          if (navIndicatorSnapFrame) {
            window.cancelAnimationFrame(navIndicatorSnapFrame);
          }
          navIndicatorSnapFrame = window.requestAnimationFrame(function () {
            navIndicatorSnapFrame = window.requestAnimationFrame(function () {
              navIndicatorSnapFrame = null;
              if (els.navIndicator && window.innerWidth >= 1201) {
                els.navIndicator.classList.remove('is-snapping');
                els.navIndicator.classList.add('is-ready');
              }
            });
          });
        }
      } else {
        els.navIndicator.classList.remove('is-ready', 'is-snapping');
        lastIndicatorId = null;
      }
    }

    state.selectNavSection = function (targetId) {
      if (!targetId) return;
      clearNavClickLock();
      state.lastActiveSectionId = targetId;
      const activeLinkEl = setActiveNavLinks(targetId);
      const reducedMotion = isReducedMotionPreferred();
      if (!reducedMotion) {
        navClickTargetId = targetId;
      }
      if (activeLinkEl) {
        measureNavIndicatorMetrics();
        updateNavIndicator(targetId, true, reducedMotion);
      }
      if (!reducedMotion) {
        navClickLockTimer = window.setTimeout(function () {
          navClickTargetId = null;
          navClickLockTimer = null;
        }, 1150);
      }
    };

    window.addEventListener('wheel', clearNavClickLock, { passive: true });
    window.addEventListener('touchstart', clearNavClickLock, { passive: true });
    if ('onscrollend' in window) {
      window.addEventListener('scrollend', clearNavClickLock, { passive: true });
    }

    function measureLayout() {
      sectionOffsets = sections.map(function (sec) {
        return { id: sec.id, top: sec.offsetTop };
      });
      cachedDocHeight = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
      measureNavIndicatorMetrics();
      if (state.lastActiveSectionId) {
        updateNavIndicator(state.lastActiveSectionId, true, true);
      }
    }

    if (document.fonts && document.fonts.ready && typeof document.fonts.ready.then === 'function') {
      document.fonts.ready.then(function () {
        measureNavIndicatorMetrics();
        if (state.lastActiveSectionId) {
          updateNavIndicator(state.lastActiveSectionId, true, true);
        }
      });
    }

    function updateOnScroll() {
      scrollTicking = false;
      const scrollY = window.scrollY || window.pageYOffset;

      const docHeight =
        cachedDocHeight > 0
          ? cachedDocHeight
          : Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
      const ratio = docHeight > 0 ? Math.min(1, Math.max(0, scrollY / docHeight)) : 0;
      const atBottom =
        scrollY + window.innerHeight >= document.documentElement.scrollHeight - 24;

      if (els.header) {
        els.header.classList.toggle('is-scrolled', scrollY > 20);
        const delta = scrollY - state.lastScrollY;
        const canHideHeader =
          !isReducedMotionPreferred() &&
          !(els.navMenu && els.navMenu.classList.contains('is-open')) &&
          !(els.resultModal && !els.resultModal.hidden) &&
          !els.header.contains(document.activeElement);

        if (!canHideHeader || scrollY <= 120) {
          if (state.headerHidden) {
            state.headerHidden = false;
            els.header.classList.remove('is-scroll-hidden');
            document.documentElement.classList.remove('header-is-hidden');
          }
        } else if (delta > 10 && scrollY > 160 && !navClickTargetId) {
          if (!state.headerHidden) {
            state.headerHidden = true;
            els.header.classList.add('is-scroll-hidden');
            document.documentElement.classList.add('header-is-hidden');
          }
        } else if (delta < -6) {
          if (state.headerHidden) {
            state.headerHidden = false;
            els.header.classList.remove('is-scroll-hidden');
            document.documentElement.classList.remove('header-is-hidden');
          }
        }
        state.lastScrollY = scrollY;
      }

      if (els.scrollProgress) {
        els.scrollProgress.style.transform = 'scaleX(' + ratio.toFixed(4) + ')';
        els.scrollProgress.classList.toggle('is-near-end', ratio > 0.9 || atBottom);
      }

      /* Lucian UX/UI Prompt #450 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#450 */
      if (els.backToTop) {
        const shouldShow = scrollY >= 420;
        els.backToTop.classList.toggle('is-visible', shouldShow);
        els.backToTop.setAttribute('aria-hidden', shouldShow ? 'false' : 'true');
        els.backToTop.tabIndex = shouldShow ? 0 : -1;
        els.backToTop.style.setProperty('--p', ratio.toFixed(3));
      }



      if (!sectionOffsets.length && sections.length) {
        measureLayout();
      }

      const marker = scrollY + 140;
      let currentId = 'lookup';
      if (atBottom && sectionOffsets.length) {
        currentId = sectionOffsets[sectionOffsets.length - 1].id;
      } else {
        for (let i = 0; i < sectionOffsets.length; i++) {
          if (sectionOffsets[i].top <= marker) {
            currentId = sectionOffsets[i].id;
          }
        }
      }
      if (navClickTargetId) {
        if (currentId === navClickTargetId) {
          clearNavClickLock();
        } else {
          currentId = navClickTargetId;
        }
      }

      const activeLinkEl = setActiveNavLinks(currentId);
      updateNavIndicator(activeLinkEl ? currentId : '', false, false);

      state.lastActiveSectionId = currentId || 'lookup';
    }

    function handleScroll() {
      if (!scrollTicking) {
        scrollTicking = true;
        window.requestAnimationFrame(updateOnScroll);
      }
    }

    function handleResize() {
      if (resizeTimer) window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(function () {
        measureLayout();
        updateOnScroll();
      }, 150);
    }

    state.recalcLayout = function () {
      measureLayout();
      updateOnScroll();
      if (typeof state.repositionFaqNode === 'function') {
        state.repositionFaqNode();
      }
    };

    if (typeof window.ResizeObserver === 'function' && document.body) {
      let bodyResizeTimer = null;
      state.layoutObserver = new window.ResizeObserver(function () {
        if (bodyResizeTimer) window.clearTimeout(bodyResizeTimer);
        bodyResizeTimer = window.setTimeout(function () {
          measureLayout();
          updateOnScroll();
        }, 120);
      });
      state.layoutObserver.observe(document.body);
      const navListEl = els.navLinks[0] ? els.navLinks[0].closest('.nav-list') : null;
      if (navListEl) {
        state.navListObserver = new window.ResizeObserver(function () {
          measureNavIndicatorMetrics();
          updateNavIndicator(state.lastActiveSectionId || 'lookup', true, true);
        });
        state.navListObserver.observe(navListEl);
      }
    }

    window.addEventListener('scroll', handleScroll, { passive: true });
    window.addEventListener('resize', handleResize, { passive: true });
    measureLayout();
    updateOnScroll();
  }

  /* ========================================================================
     Gắn sự kiện & Khởi tạo
     ======================================================================== */
  function bindEvents() {
    if (els.navToggle) {
      els.navToggle.addEventListener('click', function () {
        const isOpen = els.navMenu && els.navMenu.classList.contains('is-open');
        setMobileNav(!isOpen);
      });
    }

    if (els.navBackdrop) {
      els.navBackdrop.addEventListener('click', function () {
        setMobileNav(false);
      });
    }

    els.navLinks.forEach(function (link) {
      link.addEventListener('click', function () {
        const targetId = (link.getAttribute('href') || '').replace(/^#/, '');
        if (targetId && typeof state.selectNavSection === 'function') {
          state.selectNavSection(targetId);
        }
        setMobileNav(false);
      });
    });

    const navCta = document.querySelector('.btn-nav-cta');
    if (navCta) {
      navCta.addEventListener('click', function () {
        setMobileNav(false);
      });
    }

    // Tự động đóng menu di động nếu người dùng mở rộng cửa sổ sang kích thước máy tính
    if (window.matchMedia) {
      const desktopMq = window.matchMedia('(min-width: 1201px)');
      const handleMqChange = function (e) {
        if (e.matches && els.navMenu && els.navMenu.classList.contains('is-open')) {
          setMobileNav(false);
        }
      };
      if (typeof desktopMq.addEventListener === 'function') {
        desktopMq.addEventListener('change', handleMqChange);
      } else if (typeof desktopMq.addListener === 'function') {
        desktopMq.addListener(handleMqChange);
      }
    }

    if (els.lookupForm) {
      els.lookupForm.addEventListener('submit', function (e) {
        e.preventDefault();
        performSearch();
      });
    }

    if (els.programSelect) {
      els.programSelect.addEventListener('change', function () {
        state.selectedProgramId = els.programSelect.value;
        setProgramFieldInvalid(false);
        showFormAlert('');
        syncStepCompletionUI();
        updateSelectedProgramCards();
        if (state.selectedProgramId) {
          scheduleProgramPrewarm(state.selectedProgramId);
        } else {
          cancelPendingWarm(true);
        }
      });
    }

    if (els.fullnameInput) {
      els.fullnameInput.addEventListener('input', function () {
        setFieldError('');
        showFormAlert('');
        const val = sanitizeInputName(els.fullnameInput.value);
        els.fullnameInput.classList.toggle('is-valid', val.length >= 2 && val.length <= 100 && hasLetters(val));
        if (els.fullnameClearBtn) {
          els.fullnameClearBtn.hidden = !els.fullnameInput.value.length;
        }
        syncStepCompletionUI();
      });
    }

    if (els.fullnameClearBtn && els.fullnameInput) {
      els.fullnameClearBtn.addEventListener('pointerdown', function (e) {
        e.preventDefault();
      });
      els.fullnameClearBtn.addEventListener('click', function () {
        els.fullnameInput.value = '';
        els.fullnameInput.classList.remove('is-valid');
        els.fullnameClearBtn.hidden = true;
        setFieldError('');
        syncStepCompletionUI();
        els.fullnameInput.focus();
      });
    }

    if (els.heroTicker && els.heroTickerBtn) {
      els.heroTicker.addEventListener('mouseenter', function () {
        state.tickerPaused = true;
      });
      els.heroTicker.addEventListener('mouseleave', function () {
        state.tickerPaused = false;
      });
      els.heroTicker.addEventListener('focusin', function () {
        state.tickerPaused = true;
      });
      els.heroTicker.addEventListener('focusout', function (e) {
        if (!els.heroTicker.contains(e.relatedTarget)) {
          state.tickerPaused = false;
        }
      });
      els.heroTickerBtn.addEventListener('click', function () {
        const pid = els.heroTickerBtn.dataset.programId;
        if (!pid) return;
        const found = state.programs.find(function (p) {
          return p.id === pid;
        });
        if (found) {
          selectProgramAndScroll(found);
        }
      });
    }

    if (els.header) {
      els.header.addEventListener('focusin', function () {
        if (state.headerHidden) {
          state.headerHidden = false;
          els.header.classList.remove('is-scroll-hidden');
          document.documentElement.classList.remove('header-is-hidden');
        }
      });
    }

    if (els.programRefreshBtn) {
      els.programRefreshBtn.addEventListener('click', function () {
        loadPrograms(true);
      });
    }

    if (els.programsDirectoryRefresh) {
      els.programsDirectoryRefresh.addEventListener('click', function () {
        loadPrograms(true);
      });
    }

    if (els.programFilterInput) {
      els.programFilterInput.addEventListener('input', function () {
        const nextVal = els.programFilterInput.value;
        if (els.programFilterClear) {
          els.programFilterClear.hidden = !nextVal.length;
        }
        if (state.filterDebounceTimer) {
          window.clearTimeout(state.filterDebounceTimer);
          state.filterDebounceTimer = null;
        }
        if (els.directorySearch) {
          els.directorySearch.classList.toggle('is-debouncing', nextVal.trim().length > 0);
        }
        state.filterDebounceTimer = window.setTimeout(function () {
          state.filterDebounceTimer = null;
          if (els.directorySearch) {
            els.directorySearch.classList.remove('is-debouncing');
          }
          state.filterQuery = nextVal;
          renderProgramsDirectory();
        }, FILTER_DEBOUNCE_MS);
      });
    }

    if (els.programFilterClear && els.programFilterInput) {
      els.programFilterClear.addEventListener('click', function () {
        if (state.filterDebounceTimer) {
          window.clearTimeout(state.filterDebounceTimer);
          state.filterDebounceTimer = null;
        }
        if (els.directorySearch) {
          els.directorySearch.classList.remove('is-debouncing');
        }
        state.filterQuery = '';
        els.programFilterInput.value = '';
        els.programFilterClear.hidden = true;
        renderProgramsDirectory();
        els.programFilterInput.focus();
      });
    }

    const formProgramsLinks = document.querySelectorAll('a.form-label-link[href="#programs"]');
    formProgramsLinks.forEach(function (linkEl) {
      linkEl.addEventListener('click', function () {
        if (typeof state.selectNavSection === 'function') {
          state.selectNavSection('programs');
        }
        if (
          state.programsLoaded &&
          !state.showAllPrograms &&
          state.programs.length > INITIAL_VISIBLE_PROGRAMS
        ) {
          state.showAllPrograms = true;
          state._animateExpandedPrograms = true;
          renderProgramsDirectory();
          announceProgramsStatus('Đang hiển thị tất cả ' + state.programs.length + ' chương trình.');
          if (typeof state.recalcLayout === 'function') {
            window.requestAnimationFrame(state.recalcLayout);
          }
        }
      });
    });

    if (els.programsToggleMore) {
      els.programsToggleMore.addEventListener('click', function () {
        const wasShowingAll = state.showAllPrograms;
        state.showAllPrograms = !state.showAllPrograms;
        if (state.showAllPrograms) {
          state._animateExpandedPrograms = true;
        }
        renderProgramsDirectory();
        announceProgramsStatus(
          state.showAllPrograms
            ? 'Đang hiển thị tất cả ' + state.programs.length + ' chương trình.'
            : 'Đã thu gọn danh sách chương trình.'
        );
        if (typeof state.recalcLayout === 'function') {
          window.requestAnimationFrame(state.recalcLayout);
        }
        if (wasShowingAll) {
          const sec = document.getElementById('programs');
          if (sec && typeof sec.scrollIntoView === 'function') {
            sec.scrollIntoView({
              behavior: isReducedMotionPreferred() ? 'auto' : 'smooth',
              block: 'start',
            });
          }
        }
      });
    }

    if (els.resultModalBackdrop) {
      els.resultModalBackdrop.addEventListener('click', function () {
        if (state.isSearching) {
          return;
        }
        closeModalElement(els.resultModal);
      });
    }

    if (els.resultModalClose) {
      els.resultModalClose.addEventListener('click', function () {
        const wasSearching = state.isSearching;
        if (wasSearching && state.activeSearchController) {
          state.activeSearchController.abort();
        }
        closeModalElement(els.resultModal);
        if (wasSearching) {
          showToast('Đã hủy yêu cầu tra cứu.');
        }
      });
    }

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Tab') {
        if (els.resultModal && !els.resultModal.hidden) {
          handleModalKeydown(e);
        } else if (els.navMenu && els.navMenu.classList.contains('is-open')) {
          handleMobileNavKeydown(e);
        }
        return;
      }
      if (e.key !== 'Escape') return;
      if (els.resultModal && !els.resultModal.hidden) {
        const wasSearching = state.isSearching;
        if (wasSearching && state.activeSearchController) {
          state.activeSearchController.abort();
        }
        closeModalElement(els.resultModal);
        if (wasSearching) {
          showToast('Đã hủy yêu cầu tra cứu.');
        }
        return;
      }
      if (els.navMenu && els.navMenu.classList.contains('is-open')) {
        setMobileNav(false, true);
      }
    });

    document.querySelectorAll('[data-copy]').forEach(function (btn) {
      btn.addEventListener('click', async function () {
        const value = btn.getAttribute('data-copy') || '';
        if (!value) return;
        const ok = await copyText(value);
        if (ok) {
          const labelEl = btn.querySelector('.btn-hotline-copy__label') || btn;
          if (!btn.dataset.originalLabel) {
            btn.dataset.originalLabel = labelEl.textContent;
          }
          const prevTimer = state.copyTimers.get(btn);
          if (prevTimer) window.clearTimeout(prevTimer);
          btn.classList.remove('is-copied');
          void btn.offsetWidth;
          btn.classList.add('is-copied');
          labelEl.textContent = 'Đã sao chép';
          let tipEl = btn.querySelector('.hotline-copy-tooltip');
          if (!tipEl) {
            tipEl = document.createElement('span');
            tipEl.className = 'hotline-copy-tooltip';
            tipEl.setAttribute('aria-hidden', 'true');
            btn.appendChild(tipEl);
          }
          const formattedPhone = /^\d{10}$/.test(value) ? value.replace(/^(\d{4})(\d{3})(\d{3})$/, '$1 $2 $3') : value;
          tipEl.textContent = 'Đã sao chép ' + formattedPhone;
          tipEl.classList.add('is-visible');
          const prevTipTimer = state.hotlineTooltipTimers.get(btn);
          if (prevTipTimer) window.clearTimeout(prevTipTimer);
          state.hotlineTooltipTimers.set(
            btn,
            window.setTimeout(function () {
              tipEl.classList.remove('is-visible');
              state.hotlineTooltipTimers.delete(btn);
            }, 2000)
          );
          const nextTimer = window.setTimeout(function () {
            btn.classList.remove('is-copied');
            labelEl.textContent = btn.dataset.originalLabel;
            state.copyTimers.delete(btn);
          }, 2000);
          state.copyTimers.set(btn, nextTimer);
        }
        showToast(
          ok
            ? 'Đã sao chép số điện thoại'
            : 'Không thể sao chép tự động. Bạn vui lòng sao chép thủ công.',
          ok ? 'success' : 'error'
        );
      });
    });

    const INAPP_DISMISSED_KEY = 'gcn_inapp_banner_dismissed_v1';
    let inappDismissed = false;
    try {
      inappDismissed = window.sessionStorage.getItem(INAPP_DISMISSED_KEY) === '1';
    } catch (_) {
      inappDismissed = false;
    }

    if (els.inappBanner && isInAppBrowser() && !inappDismissed) {
      els.inappBanner.hidden = false;
    }

    if (els.inappCopyBtn) {
      els.inappCopyBtn.addEventListener('click', async function () {
        const ok = await copyText(window.location.href);
        if (ok) {
          const iconEl = els.inappCopyBtn.querySelector('.btn-banner-copy__icon');
          const labelEl = els.inappCopyBtn.querySelector('.btn-banner-copy__label');
          if (!els.inappCopyBtn.dataset.origIcon && iconEl) {
            els.inappCopyBtn.dataset.origIcon = iconEl.innerHTML;
          }
          if (!els.inappCopyBtn.dataset.origLabel && labelEl) {
            els.inappCopyBtn.dataset.origLabel = labelEl.textContent;
          }
          els.inappCopyBtn.classList.add('is-copied');
          if (iconEl) {
            iconEl.innerHTML =
              '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"><polyline points="20 6 9 17 4 12"></polyline></svg>';
          }
          if (labelEl) labelEl.textContent = 'Đã sao chép';
          const prevT = state.copyTimers.get(els.inappCopyBtn);
          if (prevT) window.clearTimeout(prevT);
          state.copyTimers.set(
            els.inappCopyBtn,
            window.setTimeout(function () {
              els.inappCopyBtn.classList.remove('is-copied');
              if (iconEl && els.inappCopyBtn.dataset.origIcon) {
                iconEl.innerHTML = els.inappCopyBtn.dataset.origIcon;
              }
              if (labelEl && els.inappCopyBtn.dataset.origLabel) {
                labelEl.textContent = els.inappCopyBtn.dataset.origLabel;
              }
              state.copyTimers.delete(els.inappCopyBtn);
            }, 2000)
          );
        }
        showToast(
          ok
            ? 'Đã sao chép liên kết trang. Bạn hãy dán vào trình duyệt Chrome hoặc Safari.'
            : 'Không thể sao chép liên kết.',
          ok ? 'success' : 'error'
        );
      });
    }

    if (els.inappDismissBtn && els.inappBanner) {
      els.inappDismissBtn.addEventListener('click', function () {
        try {
          window.sessionStorage.setItem(INAPP_DISMISSED_KEY, '1');
        } catch (_) {
          // Bỏ qua nếu sessionStorage bị chặn
        }
        if (isReducedMotionPreferred()) {
          els.inappBanner.hidden = true;
          return;
        }
        els.inappBanner.classList.add('is-dismissing');
        window.setTimeout(function () {
          els.inappBanner.hidden = true;
          els.inappBanner.classList.remove('is-dismissing');
        }, 240);
      });
    }

    if (els.backToTop) {
      let backTopFlyTimer = null;
      els.backToTop.addEventListener('click', function () {
        const reduced = isReducedMotionPreferred();
        if (!reduced) {
          els.backToTop.classList.remove('is-fly');
          void els.backToTop.offsetWidth;
          els.backToTop.classList.add('is-fly');
          if (backTopFlyTimer) window.clearTimeout(backTopFlyTimer);
          backTopFlyTimer = window.setTimeout(function () {
            els.backToTop.classList.remove('is-fly');
            backTopFlyTimer = null;
          }, 720);
        }
        window.scrollTo({
          top: 0,
          behavior: reduced ? 'auto' : 'smooth',
        });
      });
    }

    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState !== 'visible') return;
      const isOnlineNow = typeof navigator === 'undefined' || navigator.onLine !== false;
      const programsNeedSync =
        state.lastProgramsFetchAt === 0 ||
        Date.now() - state.lastProgramsFetchAt > PROGRAMS_CACHE_TTL_MS;
      if (
        isOnlineNow &&
        state.programsLoaded &&
        !state.isSearching &&
        !state.activeProgramsController &&
        programsNeedSync
      ) {
        state.pendingReconnectHealthCheck = false;
        loadPrograms(false);
        return;
      }
      if (
        state.pendingReconnectHealthCheck &&
        state.programsLoaded &&
        !state.programsError &&
        !state.activeProgramsController &&
        isOnlineNow
      ) {
        state.pendingReconnectHealthCheck = false;
        if (!buildHealthEndpoint()) {
          setStatus('ready', 'Đang hoạt động');
          return;
        }
        setStatus('loading', 'Đang kết nối lại máy chủ...');
        state.reconnectingStatus = true;
        checkSystemHealth({ fromReconnect: true });
      }
    });

    window.addEventListener('offline', function () {
      state.pendingReconnectHealthCheck = false;
      setStatus(
        'degraded',
        'Mất kết nối mạng',
        'Thiết bị đang ngoại tuyến — vui lòng kiểm tra kết nối Internet trước khi tra cứu.'
      );
    });

    window.addEventListener('online', function () {
      state.pendingReconnectHealthCheck = false;
      const programsNeedSync =
        state.lastProgramsFetchAt === 0 ||
        Date.now() - state.lastProgramsFetchAt > PROGRAMS_CACHE_TTL_MS;
      if (!state.programsLoaded && !state.activeProgramsController) {
        loadPrograms(false);
      } else if (
        state.programsLoaded &&
        !state.activeProgramsController &&
        programsNeedSync
      ) {
        loadPrograms(false);
      } else if (state.programsLoaded && !state.programsError && !state.activeProgramsController) {
        if (!buildHealthEndpoint()) {
          setStatus('ready', 'Đang hoạt động');
          return;
        }
        if (document.visibilityState === 'hidden') {
          state.pendingReconnectHealthCheck = true;
          return;
        }
        setStatus('loading', 'Đang kết nối lại máy chủ...');
        state.reconnectingStatus = true;
        checkSystemHealth({ fromReconnect: true });
      }
    });

    window.addEventListener('orientationchange', function () {
      if (els.navMenu && els.navMenu.classList.contains('is-open')) {
        setMobileNav(false, false);
      }
      if (typeof state.recalcLayout === 'function') {
        window.setTimeout(state.recalcLayout, 180);
      }
    });

    if (els.mobileDockLinks && els.mobileDockLinks.length) {
      els.mobileDockLinks.forEach(function (item) {
        item.addEventListener('click', function (e) {
          const targetId = item.dataset.dockTarget || '';
          if (targetId && typeof state.selectNavSection === 'function') {
            state.selectNavSection(targetId);
          }
          if (targetId === 'lookup' && els.lookupCard) {
            const rect = els.lookupCard.getBoundingClientRect();
            const alreadyNearForm = rect.top >= 0 && rect.top <= window.innerHeight * 0.45;
            if (alreadyNearForm) {
              e.preventDefault();
              if (els.programSelect && !els.programSelect.value && !els.programSelect.disabled) {
                els.programSelect.focus();
              } else if (els.fullnameInput) {
                els.fullnameInput.focus();
              }
            }
          }
        });
      });
    }

    if (window.visualViewport) {
      let baseViewportHeight = Math.max(
        window.innerHeight || 0,
        Math.round(window.visualViewport.height || 0)
      );
      const syncVisualViewport = function () {
        const vvHeight = Math.round(window.visualViewport.height || window.innerHeight);
        if (vvHeight > 200) {
          document.documentElement.style.setProperty('--vvh', vvHeight + 'px');
        }
        const activeTag = document.activeElement ? document.activeElement.tagName : '';
        const isInputFocused =
          activeTag === 'INPUT' || activeTag === 'TEXTAREA' || activeTag === 'SELECT';
        if (!isInputFocused && vvHeight > baseViewportHeight - 40) {
          baseViewportHeight = Math.max(vvHeight, window.innerHeight || 0);
        }
        const heightDrop = baseViewportHeight - vvHeight;
        const isKeyboardOpen =
          window.innerWidth <= 900 &&
          ((isInputFocused && heightDrop > 110) || heightDrop > 160);
        document.documentElement.classList.toggle('is-keyboard-open', isKeyboardOpen);
      };
      window.visualViewport.addEventListener('resize', syncVisualViewport);
      window.addEventListener('focusin', syncVisualViewport);
      window.addEventListener('focusout', function () {
        window.setTimeout(syncVisualViewport, 120);
      });
      syncVisualViewport();
    }

    window.addEventListener('pagehide', function () {
      if (state.activeProgramsController) state.activeProgramsController.abort();
      if (state.activeSearchController) state.activeSearchController.abort();
      if (state.activeLoadMoreController) state.activeLoadMoreController.abort();
      if (state.activeHealthController) state.activeHealthController.abort();
      state.activePagination = null;
      cancelPendingWarm(true);
      clearSearchMemCache();
      clearSearchLoadingTimers();
      clearErrorCountdownTimer();
      clearHeroTickerTimers();
      if (state.statCountFrame) window.cancelAnimationFrame(state.statCountFrame);
      if (state.healthInitialTimer) window.clearTimeout(state.healthInitialTimer);
      if (state.healthPollTimer) window.clearInterval(state.healthPollTimer);
      if (state.highlightTimer) window.clearTimeout(state.highlightTimer);
      if (state.focusTimer) window.clearTimeout(state.focusTimer);
      if (state.filterDebounceTimer) window.clearTimeout(state.filterDebounceTimer);
      if (state.layoutObserver) state.layoutObserver.disconnect();
      if (state.navListObserver) state.navListObserver.disconnect();
      if (state.revealObserver) state.revealObserver.disconnect();
      if (state.ambientObserver) state.ambientObserver.disconnect();
      if (state.odometerObserver) state.odometerObserver.disconnect();
      if (state.guideObserver) state.guideObserver.disconnect();
      if (state.guideFlowRaf) window.cancelAnimationFrame(state.guideFlowRaf);
      if (Array.isArray(state.guideFlowTimers)) {
        state.guideFlowTimers.forEach(function (tId) {
          window.clearTimeout(tId);
        });
        state.guideFlowTimers = [];
      }
      if (state.guideFlowResizeTimer) window.clearTimeout(state.guideFlowResizeTimer);
      if (Array.isArray(state.faqStageAnimTimers)) {
        state.faqStageAnimTimers.forEach(function (tId) {
          window.clearTimeout(tId);
        });
        state.faqStageAnimTimers = [];
      }
      if (state.faqStageResizeTimer) window.clearTimeout(state.faqStageResizeTimer);
      clearModalOpenFrame(els.resultModal);
      clearModalTimer(els.resultModal);
      clearModalErrorShake();
      clearModalSequentialFrame();
      clearModalSkeletonExit();
      if (state.navBackdropTimer) window.clearTimeout(state.navBackdropTimer);
      if (state.navBackdropFrame) window.cancelAnimationFrame(state.navBackdropFrame);
    });
  }

  // =========================================================================
  // Smooth Accordion cho khu vực Câu hỏi thường gặp (Web Animations API + CSS)
  // =========================================================================
  function initFaqAccordion() {
    const items = Array.from(document.querySelectorAll('details.faq-item'));
    if (!items.length) return;

    /* Lucian UX/UI Prompt #424 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#424 */
    const summaries = items
      .map(function (it) {
        return it.querySelector('summary.faq-question');
      })
      .filter(Boolean);
    summaries.forEach(function (summary, idx) {
      summary.addEventListener('keydown', function (e) {
        const visibleSummaries = summaries.filter(function (s) {
          const parent = s.closest('details.faq-item');
          return parent && !parent.hidden;
        });
        const pos = visibleSummaries.indexOf(summary);
        if (pos === -1 || visibleSummaries.length < 2) return;
        let next = null;
        if (e.key === 'ArrowDown') next = (pos + 1) % visibleSummaries.length;
        else if (e.key === 'ArrowUp') next = (pos - 1 + visibleSummaries.length) % visibleSummaries.length;
        else if (e.key === 'Home') next = 0;
        else if (e.key === 'End') next = visibleSummaries.length - 1;
        if (next === null) return;
        e.preventDefault();
        visibleSummaries[next].focus();
      });
    });

    const supportsWAAPI =
      typeof Element !== 'undefined' && typeof Element.prototype.animate === 'function';
    if (!supportsWAAPI) return;

    const animStateMap = new WeakMap();

    function cleanupStyles(answer) {
      answer.style.height = '';
      answer.style.overflow = '';
    }

    function cancelRunning(item) {
      const record = animStateMap.get(item);
      if (!record) return null;
      if (record.containerAnim) {
        try {
          record.containerAnim.cancel();
        } catch (_err) {
          // Bỏ qua nếu animation đã kết thúc
        }
      }
      if (record.contentAnim) {
        try {
          record.contentAnim.cancel();
        } catch (_err) {
          // Bỏ qua nếu animation đã kết thúc
        }
      }
      animStateMap.delete(item);
      return record;
    }

    state.cancelAllFaqAnimations = function () {
      items.forEach(function (item) {
        cancelRunning(item);
        item.classList.remove('is-opening', 'is-closing');
        const ans = item.querySelector('.faq-answer');
        if (ans) cleanupStyles(ans);
      });
    };

    items.forEach(function (item) {
      const summary = item.querySelector('summary.faq-question');
      const answer = item.querySelector('.faq-answer');
      if (!summary || !answer) return;

      summary.addEventListener('click', function (e) {
        if (window.innerWidth >= 1025 && typeof state.selectFaqStageItem === 'function') {
          return;
        }
        // Khi người dùng bật giảm chuyển động hoặc trình duyệt cũ không hỗ trợ WAAPI, chuyển trạng thái tức thời
        if (isReducedMotionPreferred() || typeof answer.animate !== 'function') {
          cancelRunning(item);
          item.classList.remove('is-opening', 'is-closing');
          cleanupStyles(answer);
          if (typeof state.recalcLayout === 'function') {
            window.requestAnimationFrame(state.recalcLayout);
          }
          return;
        }

        e.preventDefault();

        const answerContent = answer.firstElementChild || answer;
        const currentHeight = item.open ? answer.getBoundingClientRect().height : 0;
        const currentOpacity = item.open
          ? parseFloat(window.getComputedStyle(answerContent).opacity || '1')
          : 0;
        const prevRecord = cancelRunning(item);

        // Nếu đang mở (và không ở trạng thái đang đóng dở) -> thực hiện thu gọn
        const shouldClose = item.open && (!prevRecord || prevRecord.mode !== 'closing');

        if (shouldClose) {
          item.classList.remove('is-opening');
          item.classList.add('is-closing');

          answer.style.overflow = 'hidden';

          const containerAnim = answer.animate(
            [{ height: currentHeight + 'px' }, { height: '0px' }],
            {
              duration: 195,
              easing: 'cubic-bezier(0.4, 0, 1, 1)',
            }
          );

          const contentAnim = answerContent.animate(
            [
              {
                opacity: Number.isFinite(currentOpacity) ? currentOpacity : 1,
                transform: 'translateY(0)',
              },
              { opacity: 0, transform: 'translateY(-4px)' },
            ],
            {
              duration: 160,
              easing: 'cubic-bezier(0.4, 0, 1, 1)',
              fill: 'forwards',
            }
          );

          const record = {
            mode: 'closing',
            containerAnim: containerAnim,
            contentAnim: contentAnim,
          };
          animStateMap.set(item, record);

          containerAnim.onfinish = function () {
            if (animStateMap.get(item) !== record) return;
            item.open = false;
            item.classList.remove('is-closing');
            try {
              contentAnim.cancel();
            } catch (_err) {
              // Bỏ qua
            }
            cleanupStyles(answer);
            animStateMap.delete(item);
            if (typeof state.recalcLayout === 'function') {
              state.recalcLayout();
            }
            if (typeof state.updateFaqRail === 'function') {
              state.updateFaqRail();
            }
          };

          containerAnim.oncancel = function () {
            if (animStateMap.get(item) !== record) return;
            item.classList.remove('is-closing');
            cleanupStyles(answer);
            animStateMap.delete(item);
          };

          return;
        }

        // Mở rộng từ chiều cao hiện tại (0 hoặc điểm dừng giữa chừng) tới chiều cao thực tế
        item.classList.remove('is-closing');
        item.classList.add('is-opening');
        if (!item.open) {
          item.open = true;
        }

        cleanupStyles(answer);
        const targetHeight = answer.scrollHeight;
        answer.style.overflow = 'hidden';

        const startHeight = prevRecord ? currentHeight : 0;
        const startOpacity = prevRecord && Number.isFinite(currentOpacity) ? currentOpacity : 0;

        const containerAnim = answer.animate(
          [{ height: startHeight + 'px' }, { height: targetHeight + 'px' }],
          {
            duration: 250,
            easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
          }
        );

        const contentAnim = answerContent.animate(
          [
            { opacity: startOpacity, transform: 'translateY(-6px)' },
            { opacity: 1, transform: 'translateY(0)' },
          ],
          {
            duration: 250,
            easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
          }
        );

        const record = {
          mode: 'opening',
          containerAnim: containerAnim,
          contentAnim: contentAnim,
        };
        animStateMap.set(item, record);

        containerAnim.onfinish = function () {
          if (animStateMap.get(item) !== record) return;
          item.classList.remove('is-opening');
          cleanupStyles(answer);
          animStateMap.delete(item);
          if (typeof state.recalcLayout === 'function') {
            state.recalcLayout();
          }
          if (typeof state.updateFaqRail === 'function') {
            state.updateFaqRail(item);
          }
          const rect = item.getBoundingClientRect();
          if (rect.bottom > window.innerHeight - 16 || rect.top < 80) {
            try {
              item.scrollIntoView({
                block: 'nearest',
                behavior: isReducedMotionPreferred() ? 'auto' : 'smooth',
              });
            } catch (_) {
              // Bỏ qua nếu trình duyệt cũ không hỗ trợ
            }
          }
        };

        containerAnim.oncancel = function () {
          if (animStateMap.get(item) !== record) return;
          item.classList.remove('is-opening');
          cleanupStyles(answer);
          animStateMap.delete(item);
        };
      });
    });
  }

  function clearFaqHighlights(container) {
    if (!container) return;
    container.querySelectorAll('mark.faq-highlight').forEach(function (mark) {
      const textNode = document.createTextNode(mark.textContent || '');
      if (mark.parentNode) {
        mark.parentNode.replaceChild(textNode, mark);
        textNode.parentNode.normalize();
      }
    });
  }

  function highlightAccentInsensitive(container, normQuery) {
    if (!container || !normQuery) return;
    const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT, null);
    const textNodes = [];
    let current;
    while ((current = walker.nextNode())) {
      if (current.nodeValue && current.nodeValue.trim()) {
        textNodes.push(current);
      }
    }

    textNodes.forEach(function (node) {
      const original = node.nodeValue;
      // Ánh xạ từng ký tự gốc sang chuỗi không dấu (gộp khoảng trắng liên tiếp) để giữ đúng vị trí
      const normChars = [];
      const indexMap = [];
      let prevWasSpace = false;
      for (let i = 0; i < original.length; i++) {
        const ch = original[i];
        if (/\s/.test(ch)) {
          if (!prevWasSpace) {
            normChars.push(' ');
            indexMap.push(i);
            prevWasSpace = true;
          }
          continue;
        }
        prevWasSpace = false;
        const normCh = ch
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .replace(/đ/g, 'd')
          .replace(/Đ/g, 'd')
          .toLowerCase();
        for (let k = 0; k < normCh.length; k++) {
          normChars.push(normCh[k]);
          indexMap.push(i);
        }
      }
      const normStr = normChars.join('');
      let searchFrom = 0;
      let pos = normStr.indexOf(normQuery, searchFrom);
      if (pos === -1) return;

      const frag = document.createDocumentFragment();
      let lastOrigIdx = 0;
      while (pos !== -1) {
        const origStart = indexMap[pos];
        const origEnd = indexMap[Math.min(pos + normQuery.length - 1, indexMap.length - 1)] + 1;
        if (origStart > lastOrigIdx) {
          frag.appendChild(document.createTextNode(original.slice(lastOrigIdx, origStart)));
        }
        const mark = document.createElement('mark');
        mark.className = 'faq-highlight';
        mark.textContent = original.slice(origStart, origEnd);
        frag.appendChild(mark);
        lastOrigIdx = origEnd;
        searchFrom = pos + normQuery.length;
        pos = normStr.indexOf(normQuery, searchFrom);
      }
      if (lastOrigIdx < original.length) {
        frag.appendChild(document.createTextNode(original.slice(lastOrigIdx)));
      }
      if (node.parentNode) {
        node.parentNode.replaceChild(frag, node);
      }
    });
  }

  function initFaqSearch() {
    if (!els.faqSearchInput) return;
    const faqItems = Array.from(document.querySelectorAll('details.faq-item'));
    if (!faqItems.length) return;

    let wasFilteringFaq = false;
    const indexedFaq = faqItems.map(function (item) {
      return {
        el: item,
        savedOpen: Boolean(item.open),
        haystack: normalizeText(item.textContent || ''),
      };
    });

    function applyFaqFilter(raw) {
      if (typeof state.cancelAllFaqAnimations === 'function') {
        state.cancelAllFaqAnimations();
      }
      const q = normalizeText(raw || '');
      if (q && !wasFilteringFaq) {
        indexedFaq.forEach(function (entry) {
          entry.savedOpen = Boolean(entry.el.open);
        });
        wasFilteringFaq = true;
      }
      if (els.faqSearchClear) {
        els.faqSearchClear.hidden = !(raw && raw.length);
      }
      let visibleCount = 0;
      indexedFaq.forEach(function (entry) {
        clearFaqHighlights(entry.el);
        const matched = !q || entry.haystack.indexOf(q) !== -1;
        entry.el.hidden = !matched;
        if (matched) {
          visibleCount += 1;
          if (q) {
            entry.el.open = true;
            highlightAccentInsensitive(entry.el.querySelector('.faq-question__text'), q);
            highlightAccentInsensitive(entry.el.querySelector('.faq-answer__inner'), q);
          } else {
            entry.el.open = entry.savedOpen;
          }
        }
      });
      if (!q) {
        wasFilteringFaq = false;
      }
      if (els.faqEmptyState) {
        els.faqEmptyState.hidden = visibleCount > 0;
      }
      if (els.faqStageFrame) {
        els.faqStageFrame.hidden = visibleCount === 0;
      }
      if (els.faqStatusLive) {
        els.faqStatusLive.textContent = q
          ? visibleCount > 0
            ? 'Tìm thấy ' + visibleCount + ' câu hỏi phù hợp.'
            : 'Không tìm thấy câu hỏi phù hợp.'
          : '';
      }
      if (typeof state.recalcLayout === 'function') {
        state.recalcLayout();
      }
      if (typeof state.syncFaqStage === 'function') {
        window.requestAnimationFrame(function () {
          state.syncFaqStage(false);
        });
      }
      if (typeof state.updateFaqRail === 'function') {
        window.requestAnimationFrame(function () {
          state.updateFaqRail();
        });
      }
    }

    els.faqSearchInput.addEventListener('input', function () {
      applyFaqFilter(els.faqSearchInput.value);
    });

    if (els.faqSearchClear) {
      els.faqSearchClear.addEventListener('click', function () {
        els.faqSearchInput.value = '';
        applyFaqFilter('');
        els.faqSearchInput.focus();
      });
    }

    if (els.faqEmptyClear) {
      els.faqEmptyClear.addEventListener('click', function () {
        els.faqSearchInput.value = '';
        applyFaqFilter('');
        els.faqSearchInput.focus();
      });
    }
  }

  function initMicroInteractions() {
    // Ripple nhẹ tại điểm click cho nút CTA chính
    document.querySelectorAll('.btn-primary, .btn-nav-cta').forEach(function (btn) {
      btn.addEventListener('click', function (e) {
        if (
          isReducedMotionPreferred() ||
          btn.disabled ||
          btn.classList.contains('is-disabled-soft') ||
          btn.getAttribute('aria-disabled') === 'true'
        ) {
          return;
        }
        const rect = btn.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        const size = Math.max(rect.width, rect.height);
        const ripple = document.createElement('span');
        ripple.className = 'btn-ripple';
        ripple.style.width = size + 'px';
        ripple.style.height = size + 'px';
        const clientX = typeof e.clientX === 'number' && e.clientX > 0 ? e.clientX : rect.left + rect.width / 2;
        const clientY = typeof e.clientY === 'number' && e.clientY > 0 ? e.clientY : rect.top + rect.height / 2;
        ripple.style.left = clientX - rect.left - size / 2 + 'px';
        ripple.style.top = clientY - rect.top - size / 2 + 'px';
        let removed = false;
        const cleanup = function () {
          if (removed) return;
          removed = true;
          ripple.removeEventListener('animationend', cleanup);
          if (ripple.parentNode) ripple.parentNode.removeChild(ripple);
        };
        ripple.addEventListener('animationend', cleanup);
        btn.appendChild(ripple);
        window.setTimeout(cleanup, 480);
      });
    });

    // Inline validation khi blur ô nhập họ tên
    if (els.fullnameInput) {
      els.fullnameInput.addEventListener('blur', function (e) {
        if (e.relatedTarget === els.fullnameClearBtn) return;
        const raw = els.fullnameInput.value;
        if (!raw.trim()) return;
        const cleaned = sanitizeInputName(raw);
        if (cleaned.length < 2) {
          setFieldError('Vui lòng nhập đầy đủ họ và tên (tối thiểu 2 ký tự).');
        } else if (!hasLetters(cleaned)) {
          setFieldError('Họ và tên phải chứa ít nhất một chữ cái hợp lệ.');
        } else {
          setFieldError('');
          syncStepCompletionUI();
        }
      });
    }
  }

  function initAmbientViewportObserver() {
    const sections = Array.from(document.querySelectorAll('main > section'));
    const heroSection = document.getElementById('hero');
    const heroStreamSvg = document.querySelector('#hero .hero-stream__svg');
    let heroInView = true;

    function syncHeroStreamPlayback() {
      if (!heroStreamSvg) return;
      const shouldPause =
        isReducedMotionPreferred() ||
        document.visibilityState === 'hidden' ||
        !heroInView;
      try {
        if (shouldPause && typeof heroStreamSvg.pauseAnimations === 'function') {
          heroStreamSvg.pauseAnimations();
        } else if (!shouldPause && typeof heroStreamSvg.unpauseAnimations === 'function') {
          heroStreamSvg.unpauseAnimations();
        }
      } catch (_) {
        // Bỏ qua nếu trình duyệt không hỗ trợ SVG SMIL pauseAnimations
      }
    }

    state.syncHeroStreamPlayback = syncHeroStreamPlayback;
    if (!sections.length) {
      syncHeroStreamPlayback();
      return;
    }

    if (!('IntersectionObserver' in window) || isReducedMotionPreferred()) {
      sections.forEach(function (sec) {
        sec.classList.add('is-in-view');
      });
      syncHeroStreamPlayback();
      return;
    }

    const observer = new IntersectionObserver(
      function (entries) {
        entries.forEach(function (entry) {
          entry.target.classList.toggle('is-in-view', entry.isIntersecting);
          if (entry.target === heroSection) {
            heroInView = entry.isIntersecting;
            syncHeroStreamPlayback();
          }
        });
      },
      { rootMargin: '120px 0px 120px 0px', threshold: 0.01 }
    );

    state.ambientObserver = observer;
    sections.forEach(function (sec) {
      observer.observe(sec);
    });

    document.addEventListener('visibilitychange', function () {
      document.documentElement.classList.toggle(
        'is-page-hidden',
        document.visibilityState === 'hidden'
      );
      syncHeroStreamPlayback();
    });

    syncHeroStreamPlayback();
  }

  function initReducedMotionListener() {
    if (!window.matchMedia) return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = function (e) {
      if (typeof state.syncHeroStreamPlayback === 'function') {
        state.syncHeroStreamPlayback();
      }
      if (!e.matches) return;
      if (state.revealObserver) {
        state.revealObserver.disconnect();
        state.revealObserver = null;
      }
      if (state.odometerObserver) {
        state.odometerObserver.disconnect();
        state.odometerObserver = null;
      }
      document.querySelectorAll('.reveal').forEach(function (el) {
        el.style.setProperty('--reveal-delay', '0ms');
        el.classList.add('is-visible', 'is-revealed', 'is-revealed-instant');
      });
      if (typeof state.cancelAllFaqAnimations === 'function') {
        state.cancelAllFaqAnimations();
      }
      if (typeof state.settleGuideFlowInstant === 'function') {
        state.settleGuideFlowInstant();
      }
      if (state.statOdometer && state.statOdometer.cols.length && !state.statOdometer.rolled) {
        rollStatOdometer(null);
      }
      clearHeroTickerTimers();
      if (state.headerHidden && els.header) {
        state.headerHidden = false;
        els.header.classList.remove('is-scroll-hidden');
        document.documentElement.classList.remove('header-is-hidden');
      }
      clearModalErrorShake();
    };
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', onChange);
    } else if (typeof mq.addListener === 'function') {
      mq.addListener(onChange);
    }
  }

  function initFaqRail() {
    if (!els.faqRailThumb) return;
    const stack = document.querySelector('.faq-items-stack');
    if (!stack) return;
    const items = Array.from(stack.querySelectorAll('details.faq-item'));
    if (!items.length) return;

    function moveThumbTo(targetItem) {
      if (!els.faqRailThumb || window.innerWidth >= 1025 || window.innerWidth <= 767) return;
      const visibleItems = items.filter(function (el) {
        return !el.hidden;
      });
      if (!visibleItems.length) {
        els.faqRailThumb.classList.remove('is-ready');
        return;
      }
      let active =
        targetItem && !targetItem.hidden
          ? targetItem
          : visibleItems.find(function (el) {
              return el.open && !el.classList.contains('is-closing');
            }) || visibleItems[0];
      if (!active) return;

      const stackRect = stack.getBoundingClientRect();
      const itemRect = active.getBoundingClientRect();
      if (!stackRect.height || !itemRect.height) return;

      const topOffset = Math.max(0, Math.round(itemRect.top - stackRect.top));
      const thumbHeight = Math.max(36, Math.round(itemRect.height));
      els.faqRailThumb.style.transform = 'translate3d(0, ' + topOffset + 'px, 0)';
      els.faqRailThumb.style.height = thumbHeight + 'px';
      els.faqRailThumb.classList.add('is-ready');
    }

    state.updateFaqRail = moveThumbTo;

    items.forEach(function (item) {
      item.addEventListener('mouseenter', function () {
        moveThumbTo(item);
      });
      item.addEventListener('focusin', function () {
        moveThumbTo(item);
      });
      item.addEventListener('toggle', function () {
        moveThumbTo(item.open ? item : null);
      });
    });

    stack.addEventListener('mouseleave', function () {
      moveThumbTo(null);
    });

    window.addEventListener(
      'resize',
      function () {
        moveThumbTo(null);
      },
      { passive: true }
    );

    window.requestAnimationFrame(function () {
      moveThumbTo(null);
    });
  }

  /* Lucian UX/UI Prompt #002 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#002 */
  function initMagneticButtons() {
    const wraps = Array.from(document.querySelectorAll('.u002-wrap'));
    if (!wraps.length) return;
    const finePointer =
      window.matchMedia && window.matchMedia('(hover: hover) and (pointer: fine)').matches;

    wraps.forEach(function (root) {
      const btn = root.querySelector('.u002-btn');
      const mag = root.querySelector('.u002-mag');
      const txt = root.querySelector('.u002-txt');
      const orb = root.querySelector('.u002-orb');
      if (!btn || !mag) return;
      let timer = 0;

      if (finePointer) {
        btn.addEventListener(
          'pointermove',
          function (e) {
            if (isReducedMotionPreferred()) return;
            const r = btn.getBoundingClientRect();
            const dx = e.clientX - (r.left + r.width / 2);
            const dy = e.clientY - (r.top + r.height / 2);
            const p = Math.max(0, 1 - Math.hypot(dx, dy) / 220);
            mag.style.translate = (dx * 0.1 * p).toFixed(1) + 'px ' + (dy * 0.18 * p).toFixed(1) + 'px';
            if (txt) txt.style.translate = (dx * 0.04 * p).toFixed(1) + 'px ' + (dy * 0.07 * p).toFixed(1) + 'px';
            if (orb) orb.style.translate = (dx * 0.08 * p).toFixed(1) + 'px ' + (dy * 0.12 * p).toFixed(1) + 'px';
          },
          { passive: true }
        );
        btn.addEventListener(
          'pointerleave',
          function () {
            mag.style.translate = '0px 0px';
            if (txt) txt.style.translate = '0px 0px';
            if (orb) orb.style.translate = '0px 0px';
          },
          { passive: true }
        );
      }

      btn.addEventListener('click', function () {
        if (isReducedMotionPreferred()) return;
        window.clearTimeout(timer);
        root.dataset.state = 'idle';
        void btn.offsetWidth;
        root.dataset.state = 'go';
        timer = window.setTimeout(function () {
          if (root.isConnected) root.dataset.state = 'idle';
        }, 900);
      });
    });
  }

  /* Lucian UX/UI Prompt #228 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#228 */
  function initCardSpotlight() {
    if (
      isReducedMotionPreferred() ||
      !window.matchMedia ||
      !window.matchMedia('(hover: hover) and (pointer: fine)').matches
    ) {
      return;
    }
    const gridConfigs = [
      { grid: '.stats-grid', card: '.stat-card' },
      { grid: '.programs-grid', card: '.program-card' },
      { grid: '.guide-grid', card: '.guide-card' },
      { grid: '.contact-grid', card: '.contact-card:not(.contact-card--highlight)' },
    ];

    gridConfigs.forEach(function (cfg) {
      const root = document.querySelector(cfg.grid);
      if (!root) return;
      let px = -500;
      let py = -500;
      let o = 0;
      let oTarget = 0;
      let rafId = 0;
      let last = 0;

      function apply() {
        const cards = root.querySelectorAll(cfg.card);
        if (!cards.length) return;
        const rb = root.getBoundingClientRect();
        cards.forEach(function (el) {
          const r = el.getBoundingClientRect();
          const lx = px - (r.left - rb.left);
          const ly = py - (r.top - rb.top);
          el.style.setProperty('--cx', lx.toFixed(1) + 'px');
          el.style.setProperty('--cy', ly.toFixed(1) + 'px');
          el.style.setProperty('--o', o.toFixed(3));
          el.style.setProperty('--spot-x', lx.toFixed(1) + 'px');
          el.style.setProperty('--spot-y', ly.toFixed(1) + 'px');
        });
      }

      function frame(now) {
        rafId = 0;
        if (!root.isConnected || isReducedMotionPreferred()) return;
        const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
        last = now;
        o += (oTarget - o) * Math.min(1, dt * (oTarget ? 8 : 2.5));
        apply();
        if (Math.abs(oTarget - o) > 0.005) {
          rafId = window.requestAnimationFrame(frame);
        }
      }

      function kick() {
        if (!rafId) {
          last = performance.now();
          rafId = window.requestAnimationFrame(frame);
        }
      }

      root.addEventListener(
        'pointermove',
        function (e) {
          if (isReducedMotionPreferred()) return;
          const b = root.getBoundingClientRect();
          px = e.clientX - b.left;
          py = e.clientY - b.top;
          oTarget = 1;
          apply();
          kick();
        },
        { passive: true }
      );

      root.addEventListener(
        'pointerleave',
        function () {
          oTarget = 0;
          kick();
        },
        { passive: true }
      );
    });
  }

  function initModalSwipeToDismiss() {
    if (!els.resultModal) return;
    const dialog = els.resultModal.querySelector('.modal-dialog');
    const header = els.resultModal.querySelector('.modal-header');
    const body = els.resultModalBody;
    const backdrop = els.resultModalBackdrop;
    if (!dialog || !header) return;

    let tracking = false;
    let dragging = false;
    let startY = 0;
    let startX = 0;
    let currentDy = 0;
    let startTime = 0;

    function resetDragVisual(animateBack) {
      dialog.classList.remove('is-dragging');
      if (backdrop) backdrop.classList.remove('is-dragging');
      if (animateBack) {
        dialog.style.transform = '';
        if (backdrop) backdrop.style.opacity = '';
      }
    }

    function canStartSwipe(target) {
      if (window.innerWidth > 640) return false;
      if (state.isSearching || els.resultModal.hidden || !els.resultModal.classList.contains('is-open')) {
        return false;
      }
      if (target && target.closest && target.closest('button, a, input, select')) {
        return false;
      }
      if (header.contains(target)) return true;
      if (body && body.contains(target) && body.scrollTop <= 0) return true;
      return false;
    }

    dialog.addEventListener(
      'touchstart',
      function (e) {
        if (!e.touches || e.touches.length !== 1) return;
        if (!canStartSwipe(e.target)) return;
        tracking = true;
        dragging = false;
        startY = e.touches[0].clientY;
        startX = e.touches[0].clientX;
        currentDy = 0;
        startTime = Date.now();
      },
      { passive: true }
    );

    dialog.addEventListener(
      'touchmove',
      function (e) {
        if (!tracking || !e.touches || e.touches.length !== 1) return;
        const dy = e.touches[0].clientY - startY;
        const dx = Math.abs(e.touches[0].clientX - startX);

        if (!dragging) {
          if (dy < 8 || (dx > dy && dx > 10)) {
            if (dy < -8 || dx > 14) tracking = false;
            return;
          }
          if (body && body.contains(e.target) && body.scrollTop > 0) {
            tracking = false;
            return;
          }
          dragging = true;
          dialog.classList.add('is-dragging');
          if (backdrop) backdrop.classList.add('is-dragging');
        }

        if (dy > 0) {
          currentDy = dy;
          if (e.cancelable) e.preventDefault();
          dialog.style.transform = 'translate3d(0, ' + Math.round(dy) + 'px, 0)';
          if (backdrop) {
            backdrop.style.opacity = String(Math.max(0.18, 1 - dy / 340).toFixed(3));
          }
        }
      },
      { passive: false }
    );

    function finishSwipe() {
      if (!tracking) return;
      tracking = false;
      if (!dragging) return;
      dragging = false;
      const elapsed = Math.max(1, Date.now() - startTime);
      const velocity = currentDy / elapsed;
      const shouldDismiss = currentDy > 95 || (currentDy > 42 && velocity > 0.55);

      if (shouldDismiss) {
        dialog.classList.remove('is-dragging');
        if (backdrop) backdrop.classList.remove('is-dragging');
        dialog.style.transform = '';
        if (backdrop) backdrop.style.opacity = '';
        closeModalElement(els.resultModal);
      } else {
        resetDragVisual(true);
      }
      currentDy = 0;
    }

    dialog.addEventListener('touchend', finishSwipe, { passive: true });
    dialog.addEventListener('touchcancel', finishSwipe, { passive: true });
  }

  function initResponsiveImageFallback() {
    function applyFallback(img) {
      if (!img || img.dataset.fallbackApplied === '1') return;
      const fallbackSrc = (img.getAttribute('data-fallback-src') || '').trim();
      if (!fallbackSrc || !/^(?:\.\/|\/|https:\/\/)/i.test(fallbackSrc)) return;
      img.dataset.fallbackApplied = '1';
      const picture = img.closest('picture');
      if (picture) {
        picture.querySelectorAll('source').forEach(function (srcEl) {
          srcEl.remove();
        });
      }
      img.removeAttribute('srcset');
      img.removeAttribute('sizes');
      img.src = fallbackSrc;
    }

    document.querySelectorAll('img[data-fallback-src]').forEach(function (img) {
      img.addEventListener('error', function () {
        applyFallback(img);
      });
      if (img.complete && img.naturalWidth === 0) {
        applyFallback(img);
      }
    });
  }

  function syncRuntimeSocialMeta() {
    try {
      const configuredSiteUrl =
        typeof CONFIG.siteUrl === 'string' && /^https?:\/\//i.test(CONFIG.siteUrl.trim())
          ? CONFIG.siteUrl.trim().replace(/\/+$/, '')
          : '';
      const runtimeBase =
        configuredSiteUrl ||
        (window.location &&
        /^https:$/i.test(window.location.protocol) &&
        !/^(localhost|127\.0\.0\.1)$/i.test(window.location.hostname || '')
          ? (window.location.origin + window.location.pathname.replace(/\/[^/]*$/, '')).replace(/\/+$/, '')
          : '');
      if (!runtimeBase) return;

      const canonical = document.querySelector('link[rel="canonical"]');
      if (canonical) {
        const curHref = canonical.getAttribute('href') || '';
        if (/YOUR-DOMAIN/i.test(curHref) || (configuredSiteUrl && curHref.indexOf(runtimeBase) !== 0)) {
          canonical.setAttribute('href', runtimeBase + '/');
        }
      }
      document
        .querySelectorAll(
          'meta[property="og:url"], meta[property="og:image"], meta[property="og:image:secure_url"], meta[name="twitter:image"]'
        )
        .forEach(function (meta) {
          const val = meta.getAttribute('content') || '';
          const prop = meta.getAttribute('property') || meta.getAttribute('name') || '';
          if (/YOUR-DOMAIN/i.test(val)) {
            meta.setAttribute('content', val.replace(/^https?:\/\/YOUR-DOMAIN/i, runtimeBase));
          } else if (configuredSiteUrl && val) {
            if (prop === 'og:url') {
              meta.setAttribute('content', runtimeBase + '/');
            } else if (/\/assets\//i.test(val)) {
              meta.setAttribute('content', runtimeBase + val.slice(val.indexOf('/assets/')));
            }
          }
        });
    } catch (_) {
      // Bỏ qua nếu môi trường không hỗ trợ
    }
  }

  function initFaqStage() {
    if (!els.faqStageFrame || !els.faqStageQuestion || !els.faqStageAnswer) return;
    const items = Array.from(els.faqStageFrame.querySelectorAll('details.faq-item'));
    if (!items.length) return;

    function isDesktopStage() {
      return window.innerWidth >= 1025;
    }

    function positionConnectorNode(activeItem) {
      if (!els.faqConnectorNode || !isDesktopStage() || !activeItem || activeItem.hidden) {
        if (els.faqConnectorNode) els.faqConnectorNode.classList.remove('is-ready');
        return;
      }
      const dividerEl = els.faqConnectorNode.parentElement || els.faqStageFrame;
      const dividerRect = dividerEl.getBoundingClientRect();
      const itemRect = activeItem.getBoundingClientRect();
      if (!dividerRect.height || !itemRect.height) return;
      const centerY = itemRect.top - dividerRect.top + itemRect.height / 2;
      els.faqConnectorNode.style.transform = 'translate3d(0, ' + centerY.toFixed(1) + 'px, 0)';
      els.faqConnectorNode.classList.add('is-ready');
    }

    function selectFaqStageItem(targetItem, animate) {
      const visibleItems = items.filter(function (el) {
        return !el.hidden;
      });
      if (!visibleItems.length) {
        if (els.faqConnectorNode) els.faqConnectorNode.classList.remove('is-ready');
        return;
      }
      const active =
        targetItem && !targetItem.hidden
          ? targetItem
          : visibleItems.find(function (el) {
              return el.classList.contains('is-stage-active');
            }) || visibleItems[0];
      if (!active) return;

      const activeIdx = items.indexOf(active);
      items.forEach(function (el) {
        const isCurrent = el === active;
        el.classList.toggle('is-stage-active', isCurrent);
        const sumEl = el.querySelector('summary.faq-question');
        if (sumEl) {
          if (isDesktopStage()) {
            sumEl.setAttribute('aria-controls', 'faq-stage-panel');
            if (isCurrent) {
              sumEl.setAttribute('aria-current', 'true');
            } else {
              sumEl.removeAttribute('aria-current');
            }
          } else {
            sumEl.removeAttribute('aria-controls');
            sumEl.removeAttribute('aria-current');
          }
        }
        if (isDesktopStage()) {
          el.open = isCurrent;
        }
      });

      if (els.faqStageIndex) {
        els.faqStageIndex.textContent = 'Câu hỏi ' + String(activeIdx + 1).padStart(2, '0');
      }

      const qSource = active.querySelector('.faq-question__text');
      if (qSource) {
        els.faqStageQuestion.innerHTML = '';
        Array.from(qSource.childNodes).forEach(function (node) {
          els.faqStageQuestion.appendChild(node.cloneNode(true));
        });
        if (animate && els.faqStatusLive) {
          els.faqStatusLive.textContent =
            'Đang hiển thị câu hỏi ' +
            String(activeIdx + 1).padStart(2, '0') +
            ': ' +
            (qSource.textContent || '').trim();
        }
      }

      const aSource = active.querySelector('.faq-answer__inner');
      if (aSource) {
        els.faqStageAnswer.innerHTML = '';
        Array.from(aSource.childNodes).forEach(function (node) {
          els.faqStageAnswer.appendChild(node.cloneNode(true));
        });
      }

      if (Array.isArray(state.faqStageAnimTimers) && state.faqStageAnimTimers.length) {
        state.faqStageAnimTimers.forEach(function (tId) {
          window.clearTimeout(tId);
        });
        state.faqStageAnimTimers = [];
      }

      if (animate && !isReducedMotionPreferred()) {
        const swapTargets = [els.faqStageIndex, els.faqStageQuestion, els.faqStageAnswer];
        swapTargets.forEach(function (el) {
          if (!el) return;
          el.classList.remove('is-swapping');
          void el.offsetWidth;
          el.classList.add('is-swapping');
        });
        if (els.faqConnectorNode) {
          els.faqConnectorNode.classList.remove('is-pulsing');
          void els.faqConnectorNode.offsetWidth;
          els.faqConnectorNode.classList.add('is-pulsing');
        }
        state.faqStageAnimTimers.push(
          window.setTimeout(function () {
            swapTargets.forEach(function (el) {
              if (el) el.classList.remove('is-swapping');
            });
            if (els.faqConnectorNode) {
              els.faqConnectorNode.classList.remove('is-pulsing');
            }
            state.faqStageAnimTimers = [];
          }, 560)
        );
      } else {
        [els.faqStageIndex, els.faqStageQuestion, els.faqStageAnswer].forEach(function (el) {
          if (el) el.classList.remove('is-swapping');
        });
        if (els.faqConnectorNode) {
          els.faqConnectorNode.classList.remove('is-pulsing');
        }
      }

      window.requestAnimationFrame(function () {
        positionConnectorNode(active);
      });
    }

    state.selectFaqStageItem = selectFaqStageItem;
    state.syncFaqStage = function (animate) {
      selectFaqStageItem(null, Boolean(animate));
    };
    state.repositionFaqNode = function () {
      const active =
        items.find(function (el) {
          return !el.hidden && el.classList.contains('is-stage-active');
        }) || items[0];
      positionConnectorNode(active);
    };

    items.forEach(function (item) {
      const summary = item.querySelector('summary.faq-question');
      if (!summary) return;
      summary.addEventListener('click', function (e) {
        if (!isDesktopStage()) return;
        e.preventDefault();
        selectFaqStageItem(item, true);
      });
    });

    let wasDesktopStage = isDesktopStage();
    window.addEventListener(
      'resize',
      function () {
        if (state.faqStageResizeTimer) window.clearTimeout(state.faqStageResizeTimer);
        state.faqStageResizeTimer = window.setTimeout(function () {
          state.faqStageResizeTimer = null;
          const nowDesktopStage = isDesktopStage();
          const active =
            items.find(function (el) {
              return !el.hidden && el.classList.contains('is-stage-active');
            }) || items[0];
          if (nowDesktopStage !== wasDesktopStage) {
            wasDesktopStage = nowDesktopStage;
            if (typeof state.cancelAllFaqAnimations === 'function') {
              state.cancelAllFaqAnimations();
            }
            selectFaqStageItem(active, false);
          } else {
            positionConnectorNode(active);
          }
        }, 120);
      },
      { passive: true }
    );

    selectFaqStageItem(items[0], false);

    if (document.fonts && document.fonts.ready && typeof document.fonts.ready.then === 'function') {
      document.fonts.ready.then(function () {
        const active =
          items.find(function (el) {
            return !el.hidden && el.classList.contains('is-stage-active');
          }) || items[0];
        positionConnectorNode(active);
      });
    }
  }

  function attachRadialBlueprint(containerEl, layerEl, varPrefix) {
    if (
      !containerEl ||
      !layerEl ||
      isReducedMotionPreferred() ||
      !window.matchMedia ||
      !window.matchMedia('(hover: hover) and (pointer: fine)').matches
    ) {
      return;
    }

    let rafId = 0;
    let lastX = 0;
    let lastY = 0;

    function flushBlueprint() {
      rafId = 0;
      const rect = containerEl.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      layerEl.style.setProperty('--' + varPrefix + '-mx', Math.round(lastX - rect.left) + 'px');
      layerEl.style.setProperty('--' + varPrefix + '-my', Math.round(lastY - rect.top) + 'px');
    }

    containerEl.addEventListener(
      'pointerenter',
      function (e) {
        lastX = e.clientX;
        lastY = e.clientY;
        containerEl.classList.add('is-blueprint-active');
        if (!rafId) rafId = window.requestAnimationFrame(flushBlueprint);
      },
      { passive: true }
    );

    containerEl.addEventListener(
      'pointermove',
      function (e) {
        lastX = e.clientX;
        lastY = e.clientY;
        if (!rafId) rafId = window.requestAnimationFrame(flushBlueprint);
      },
      { passive: true }
    );

    containerEl.addEventListener(
      'pointerleave',
      function () {
        containerEl.classList.remove('is-blueprint-active');
      },
      { passive: true }
    );
  }

  /* Lucian UX/UI Prompt #201 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#201 */
  function initGuideStepFlow() {
    if (!els.guideGrid || !els.guideFlowSvg) return;
    const cards = Array.from(els.guideGrid.querySelectorAll('.guide-card'));
    const basePaths = Array.from(els.guideFlowSvg.querySelectorAll('.u201-base'));
    const segPaths = Array.from(els.guideFlowSvg.querySelectorAll('.u201-seg'));
    const nodes = Array.from(els.guideFlowSvg.querySelectorAll('.u201-node'));
    const dot = els.guideFlowSvg.querySelector('.u201-dot');
    const halo = els.guideFlowSvg.querySelector('.u201-dot-halo');
    if (cards.length < 3 || segPaths.length < 2 || nodes.length < 3 || !dot || !halo) return;

    function syncRailGeometry() {
      if (window.innerWidth <= 900) return;
      const stageRect = els.guideGrid.getBoundingClientRect();
      if (!stageRect.width) return;
      const w = Math.max(300, Math.round(stageRect.width));
      els.guideFlowSvg.setAttribute('viewBox', '0 0 ' + w + ' 28');
      const xs = cards.slice(0, 3).map(function (card) {
        const r = card.getBoundingClientRect();
        return Math.round(r.left - stageRect.left + r.width / 2);
      });
      const d1 = 'M' + xs[0] + ' 14 H' + xs[1];
      const d2 = 'M' + xs[1] + ' 14 H' + xs[2];
      if (basePaths[0]) basePaths[0].setAttribute('d', d1);
      if (basePaths[1]) basePaths[1].setAttribute('d', d2);
      segPaths[0].setAttribute('d', d1);
      segPaths[1].setAttribute('d', d2);
      nodes.forEach(function (node, idx) {
        node.setAttribute('cx', String(xs[idx]));
        node.setAttribute('cy', '14');
      });
      if (!state.guideFlowPlayed) {
        dot.setAttribute('cx', String(xs[0]));
        dot.setAttribute('cy', '14');
        halo.setAttribute('cx', String(xs[0]));
        halo.setAttribute('cy', '14');
      } else {
        segPaths.forEach(function (p) {
          p.style.strokeDasharray = '';
          p.style.strokeDashoffset = '';
        });
      }
    }

    function scheduleGuideTimer(fn, ms) {
      const tId = window.setTimeout(function () {
        const idx = state.guideFlowTimers.indexOf(tId);
        if (idx !== -1) state.guideFlowTimers.splice(idx, 1);
        fn();
      }, ms);
      state.guideFlowTimers.push(tId);
      return tId;
    }

    function clearGuideFlowPending() {
      if (state.guideFlowRaf) {
        window.cancelAnimationFrame(state.guideFlowRaf);
        state.guideFlowRaf = 0;
      }
      if (Array.isArray(state.guideFlowTimers) && state.guideFlowTimers.length) {
        state.guideFlowTimers.forEach(function (tId) {
          window.clearTimeout(tId);
        });
        state.guideFlowTimers = [];
      }
    }

    function settleGuideFlowInstant() {
      clearGuideFlowPending();
      if (state.guideObserver) {
        state.guideObserver.disconnect();
        state.guideObserver = null;
      }
      state.guideFlowPlayed = true;
      nodes.forEach(function (n) {
        n.classList.remove('is-hit');
        n.classList.add('is-done');
      });
      cards.forEach(function (c) {
        c.classList.remove('is-u201-hit');
      });
      segPaths.forEach(function (p) {
        p.style.strokeDasharray = '';
        p.style.strokeDashoffset = '';
        p.classList.add('is-on', 'is-settled');
      });
      dot.style.opacity = '0';
      halo.style.opacity = '0';
    }
    state.settleGuideFlowInstant = settleGuideFlowInstant;

    function pulseStep(idx) {
      if (nodes[idx]) nodes[idx].classList.add('is-hit');
      if (cards[idx]) cards[idx].classList.add('is-u201-hit');
      scheduleGuideTimer(function () {
        if (nodes[idx]) {
          nodes[idx].classList.remove('is-hit');
          nodes[idx].classList.add('is-done');
        }
        if (cards[idx]) cards[idx].classList.remove('is-u201-hit');
      }, 420);
    }

    function travelSegment(segIdx, ms, done) {
      const p = segPaths[segIdx];
      const L = typeof p.getTotalLength === 'function' ? p.getTotalLength() : 0;
      p.style.strokeDasharray = String(L);
      p.style.strokeDashoffset = String(L);
      p.classList.add('is-on');
      if (!L || isReducedMotionPreferred() || window.innerWidth <= 900) {
        p.style.strokeDashoffset = '0';
        p.classList.add('is-settled');
        done();
        return;
      }
      dot.style.opacity = '1';
      halo.style.opacity = '1';
      const t0 = performance.now();
      (function frame(now) {
        if (isReducedMotionPreferred()) {
          settleGuideFlowInstant();
          return;
        }
        const q = Math.min(1, (now - t0) / ms);
        const e = q < 0.5 ? 2 * q * q : 1 - Math.pow(-2 * q + 2, 2) / 2;
        const pt = p.getPointAtLength(L * e);
        dot.setAttribute('cx', pt.x.toFixed(1));
        dot.setAttribute('cy', pt.y.toFixed(1));
        halo.setAttribute('cx', pt.x.toFixed(1));
        halo.setAttribute('cy', pt.y.toFixed(1));
        p.style.strokeDashoffset = String((L * (1 - e)).toFixed(1));
        if (q < 1) {
          state.guideFlowRaf = window.requestAnimationFrame(frame);
        } else {
          state.guideFlowRaf = 0;
          p.classList.add('is-settled');
          done();
        }
      })(t0);
    }

    function playOnce() {
      if (state.guideFlowPlayed) return;
      state.guideFlowPlayed = true;
      syncRailGeometry();
      if (isReducedMotionPreferred()) {
        settleGuideFlowInstant();
        return;
      }
      scheduleGuideTimer(function () {
        pulseStep(0);
        scheduleGuideTimer(function () {
          travelSegment(0, 560, function () {
            pulseStep(1);
            scheduleGuideTimer(function () {
              travelSegment(1, 560, function () {
                pulseStep(2);
                dot.style.opacity = '0';
                halo.style.opacity = '0';
              });
            }, 140);
          });
        }, 160);
      }, 220);
    }

    syncRailGeometry();
    window.addEventListener(
      'resize',
      function () {
        if (state.guideFlowResizeTimer) window.clearTimeout(state.guideFlowResizeTimer);
        state.guideFlowResizeTimer = window.setTimeout(function () {
          state.guideFlowResizeTimer = null;
          syncRailGeometry();
        }, 120);
      },
      { passive: true }
    );

    if (!('IntersectionObserver' in window)) {
      playOnce();
      return;
    }

    const observer = new IntersectionObserver(
      function (entries) {
        if (!entries[0] || !entries[0].isIntersecting) return;
        playOnce();
        observer.disconnect();
        if (state.guideObserver === observer) {
          state.guideObserver = null;
        }
      },
      { threshold: 0.3 }
    );
    state.guideObserver = observer;
    observer.observe(els.guideGrid);
  }

  function initRadialBlueprints() {
    attachRadialBlueprint(els.guideSection, els.guideBlueprint, 'gd');
    attachRadialBlueprint(els.siteFooter, els.footerBlueprint, 'ft');
  }

  function init() {
    initResponsiveImageFallback();
    syncRuntimeSocialMeta();
    bindEvents();
    initMicroInteractions();
    initMagneticButtons();
    initCardSpotlight();
    initStatProgramsOdometer();
    initGuideStepFlow();
    initRadialBlueprints();
    initModalSwipeToDismiss();
    initFaqStage();
    initFaqAccordion();
    initFaqSearch();
    initFaqRail();
    initScrollAndReveal();
    initAmbientViewportObserver();
    initReducedMotionListener();
    if (els.programFilterInput && els.programFilterClear) {
      els.programFilterClear.hidden = !els.programFilterInput.value.length;
      state.filterQuery = els.programFilterInput.value || '';
    }
    syncStepCompletionUI();
    loadPrograms(false);
    initHealthPolling();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();