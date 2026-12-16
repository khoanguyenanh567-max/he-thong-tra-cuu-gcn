/**
 * ============================================================================
 * HỆ THỐNG TRA CỨU GIẤY CHỨNG NHẬN ĐIỆN TỬ — FRONTEND LOGIC
 * Đơn vị: Đoàn Thanh niên – Hội Sinh viên Trường Đại học Tây Nguyên
 * ============================================================================
 */
(function () {
  'use strict';

  const CONFIG = window.APP_CONFIG || {};
  const API_MODE = (CONFIG.mode || (CONFIG.gasUrl ? 'gas' : 'node')).toLowerCase();
  const GAS_URL = String(CONFIG.gasUrl || '').trim();
  const API_BASE_URL = String(CONFIG.apiBaseUrl || '').replace(/\/+$/, '');
  const REQUEST_TIMEOUT_MS = Number(CONFIG.timeoutMs) > 0 ? Number(CONFIG.timeoutMs) : 25000;
  const INITIAL_VISIBLE_PROGRAMS = 6;
  const FILTER_DEBOUNCE_MS = 120;
  const MODAL_CLOSE_DURATION_MS = 190;

  // Cấu hình tối ưu nền (cache danh mục công khai, làm ấm chỉ mục & retry lỗi tạm thời)
  const PROGRAMS_SESSION_CACHE_KEY = 'ttn_cert_programs_cache_v1';
  const PROGRAMS_CACHE_TTL_MS = 5 * 60 * 1000;
  const WARM_TTL_MS = 5 * 60 * 1000;
  const WARM_DEBOUNCE_MS = 220;
  const WARM_TIMEOUT_MS = 18000;
  const SEARCH_MAX_RETRIES = 1;
  const SEARCH_RETRY_DELAY_MS = 600;
  const SEARCH_MEM_CACHE_TTL_MS = 90 * 1000;
  const SEARCH_MEM_CACHE_MAX_ITEMS = 20;
  const DEFAULT_RESULT_NOTE_TEXT =
    'Vui lòng kiểm tra thông tin cá nhân trên giấy chứng nhận, sau đó tải giấy chứng nhận về thiết bị để lưu trữ. Thư mục dùng chung sẽ được Ban Tổ chức xóa trong thời gian tới, vì vậy hãy chủ động tải xuống trước khi ngừng hoạt động để tránh mất quyền truy cập.';
  const RESULT_NOTE_TEXT =
    typeof CONFIG.storageNoticeText === 'string' && CONFIG.storageNoticeText.trim()
      ? CONFIG.storageNoticeText.trim()
      : DEFAULT_RESULT_NOTE_TEXT;

  const state = {
    programs: [],
    programsLoaded: false,
    programsError: null,
    syncedAt: '',
    lastProgramsFetchAt: 0,
    searchMemCache: new Map(),
    selectedProgramId: '',
    filterQuery: '',
    showAllPrograms: false,
    isSearching: false,
    searchRequestSeq: 0,
    activeProgramsController: null,
    activeSearchController: null,
    activeWarmController: null,
    warmDebounceTimer: null,
    warmedPrograms: Object.create(null),
    recalcLayout: null,
    layoutObserver: null,
    modalOpenFrames: new WeakMap(),
    modalCloseTimers: new WeakMap(),
    lastFocusedElement: null,
    highlightTimer: null,
    filterDebounceTimer: null,
    shakeTimers: new WeakMap(),
    urlParamApplied: false,
    copyTimers: new WeakMap(),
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
    resultModalClose: document.getElementById('result-modal-close'),
    resultModalIcon: document.getElementById('result-modal-icon'),
    resultModalBadge: document.getElementById('result-modal-badge'),
    resultModalTitle: document.getElementById('result-modal-title'),
    resultModalBody: document.getElementById('result-modal-body'),
    resultModalFooter: document.getElementById('result-modal-footer'),

    toastContainer: document.getElementById('toast-container'),
    backToTop: document.getElementById('back-to-top'),
  };

  /* ========================================================================
     Tiện ích chung
     ======================================================================== */
  function getOrCreateSessionId() {
    const key = 'ttn_cert_session_id';
    try {
      let existing = window.sessionStorage.getItem(key);
      if (!existing) {
        existing = 'sess_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 10);
        window.sessionStorage.setItem(key, existing);
      }
      return existing;
    } catch (_) {
      return 'sess_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 10);
    }
  }

  function sanitizeInputName(value) {
    return String(value || '')
      .replace(/[\u200B-\u200D\uFEFF]/g, '')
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

  function hasLetters(value) {
    const str = sanitizeInputName(value);
    try {
      return /\p{L}/u.test(str);
    } catch (_) {
      return /[a-zA-ZÀ-ỹ]/.test(str);
    }
  }

  function isSafeHttpUrl(url) {
    if (typeof url !== 'string' || !url.trim()) return false;
    try {
      const parsed = new URL(url, window.location.origin);
      return parsed.protocol === 'https:' || parsed.protocol === 'http:';
    } catch (_) {
      return false;
    }
  }

  function formatDateVi(isoString, includeTime) {
    if (!isoString) return '';
    const date = new Date(isoString);
    if (Number.isNaN(date.getTime())) return '';
    try {
      if (includeTime) {
        return new Intl.DateTimeFormat('vi-VN', {
          day: '2-digit',
          month: '2-digit',
          year: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
        }).format(date);
      }
      return new Intl.DateTimeFormat('vi-VN', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
      }).format(date);
    } catch (_) {
      return '';
    }
  }

  function isInAppBrowser() {
    const ua = navigator.userAgent || navigator.vendor || window.opera || '';
    return /FBAN|FBAV|Instagram|Zalo|Line|BytedanceWebview|TikTok|Messenger/i.test(ua);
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
    }, 320);
    state.shakeTimers.set(el, nextTimer);
  }

  function announceLiveStatus(message) {
    if (els.lookupStatusLive) {
      els.lookupStatusLive.textContent = message || '';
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
      const group = els.fullnameInput.closest('.form-group');
      if (group) {
        const val = sanitizeInputName(els.fullnameInput.value);
        group.classList.toggle('is-done', val.length >= 2 && hasLetters(val));
      }
    }
  }

  function showToast(message, type) {
    if (!els.toastContainer || !message) return;
    while (els.toastContainer.children.length >= 3) {
      els.toastContainer.removeChild(els.toastContainer.firstChild);
    }

    const toast = document.createElement('div');
    toast.className = 'toast' + (type === 'error' ? ' toast--error' : '');
    toast.textContent = message;
    els.toastContainer.appendChild(toast);

    window.setTimeout(function () {
      toast.classList.add('is-leaving');
      window.setTimeout(function () {
        if (toast.parentNode) toast.parentNode.removeChild(toast);
      }, 210);
    }, 3200);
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
    textarea.style.left = '-9999px';
    document.body.appendChild(textarea);
    textarea.select();

    let copied = false;
    try {
      copied = document.execCommand('copy');
    } catch (_) {
      copied = false;
    }
    document.body.removeChild(textarea);
    return Boolean(copied);
  }

  function setStatus(status, label) {
    if (els.statStatusDot) {
      els.statStatusDot.className = 'status-dot status-dot--' + status;
    }
    if (els.statStatusText) {
      els.statStatusText.textContent = label;
    }
  }

  function showFormAlert(message, variant) {
    if (!els.formAlert) return;
    if (!message) {
      els.formAlert.hidden = true;
      els.formAlert.textContent = '';
      els.formAlert.className = 'form-alert';
      return;
    }
    els.formAlert.textContent = message;
    els.formAlert.className = 'form-alert form-alert--' + (variant || 'error');
    els.formAlert.hidden = false;
  }

  function setFieldError(message) {
    if (!els.fullnameError || !els.fullnameInput) return;
    if (!message) {
      els.fullnameError.hidden = true;
      els.fullnameError.textContent = '';
      els.fullnameInput.classList.remove('is-invalid');
      els.fullnameInput.removeAttribute('aria-invalid');
      return;
    }
    els.fullnameError.textContent = message;
    els.fullnameError.hidden = false;
    els.fullnameInput.classList.remove('is-valid');
    els.fullnameInput.classList.add('is-invalid');
    els.fullnameInput.setAttribute('aria-invalid', 'true');
  }

  function updateSubmitAvailability() {
    if (!els.submitBtn) return;
    const isBusy = state.isSearching || els.submitBtn.classList.contains('is-loading');
    const canSubmit = state.programsLoaded && state.programs.length > 0 && !isBusy;
    els.submitBtn.disabled = !canSubmit;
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
    if (!data || (data.status !== 'ok' && data.status !== 'not_found')) return;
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
          'Máy chủ tạm thời không phản hồi (mã ' + response.status + ').';
        const httpErr = new Error(errMsg);
        httpErr.code = 'E_HTTP';
        httpErr.httpStatus = response.status;
        httpErr.payload = parsed;
        throw httpErr;
      }

      if (!parsed || typeof parsed !== 'object') {
        const parseErr = new Error('Dữ liệu phản hồi từ hệ thống không đúng định dạng.');
        parseErr.code = 'E_PARSE';
        throw parseErr;
      }

      return parsed;
    } catch (err) {
      if (didTimeout) {
        const timeoutErr = new Error('Kết nối vượt quá thời gian chờ. Vui lòng thử lại.');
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

  function waitMs(ms) {
    return new Promise(function (resolve) {
      window.setTimeout(resolve, ms);
    });
  }

  /* ========================================================================
     Tải danh mục chương trình, làm ấm chỉ mục nền & Render Dropdown + Directory
     ======================================================================== */
  function buildProgramsEndpoint(forceRefresh) {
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

  function buildWarmEndpoint(programId) {
    if (API_MODE !== 'gas' || !GAS_URL || !programId) return '';
    const sep = GAS_URL.indexOf('?') === -1 ? '?' : '&';
    return GAS_URL + sep + 'action=warm&programId=' + encodeURIComponent(programId);
  }

  function buildSearchEndpoint() {
    if (API_MODE === 'gas') {
      return GAS_URL;
    }
    return API_BASE_URL + '/api/search';
  }

  function cancelPendingWarm() {
    if (state.warmDebounceTimer) {
      window.clearTimeout(state.warmDebounceTimer);
      state.warmDebounceTimer = null;
    }
    if (state.activeWarmController) {
      state.activeWarmController.abort();
      state.activeWarmController = null;
    }
  }

  function scheduleProgramPrewarm(programId) {
    if (API_MODE !== 'gas' || !programId || state.isSearching) return;

    const lastWarmed = state.warmedPrograms[programId] || 0;
    if (Date.now() - lastWarmed < WARM_TTL_MS) {
      return;
    }

    cancelPendingWarm();
    const endpoint = buildWarmEndpoint(programId);
    if (!endpoint) return;

    state.warmDebounceTimer = window.setTimeout(function () {
      state.warmDebounceTimer = null;
      if (state.isSearching || state.selectedProgramId !== programId) return;

      const controller = new AbortController();
      state.activeWarmController = controller;
      state.warmedPrograms[programId] = Date.now();

      fetchJsonWithTimeout(endpoint, { method: 'GET' }, WARM_TIMEOUT_MS, controller)
        .then(function (res) {
          if (!res || res.warmed === false) {
            delete state.warmedPrograms[programId];
          }
        })
        .catch(function () {
          delete state.warmedPrograms[programId];
        })
        .finally(function () {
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
        '<div class="skeleton-line skeleton-line--sm"></div>' +
        '<div class="skeleton-line skeleton-line--lg"></div>' +
        '<div class="skeleton-line skeleton-line--md"></div>';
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
    placeholder.textContent = 'Chọn chương trình cần tra cứu';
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
      state.selectedProgramId = '';
      els.programSelect.value = '';
    }
    syncStepCompletionUI();
  }

  function createProgramCard(program, indexNumber) {
    const isSelected = state.selectedProgramId === program.id;
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'program-card' + (isSelected ? ' is-selected' : '');
    card.dataset.programId = program.id;
    card.setAttribute('aria-pressed', isSelected ? 'true' : 'false');
    card.title = program.name;
    card.style.animationDelay = Math.min((indexNumber - 1) * 40, 240) + 'ms';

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

    const badge = document.createElement('span');
    badge.className = 'program-card__badge';
    badge.textContent = isSelected ? 'Đang chọn' : 'Hiện có';

    top.appendChild(iconGroup);
    top.appendChild(badge);

    const body = document.createElement('div');
    body.className = 'program-card__body';

    const title = document.createElement('h3');
    title.className = 'program-card__title';
    title.textContent = program.name;
    body.appendChild(title);

    const formattedDate = formatDateVi(program.updatedAt, false);
    if (formattedDate) {
      const dateEl = document.createElement('p');
      dateEl.className = 'program-card__date';
      dateEl.textContent = 'Cập nhật: ' + formattedDate;
      body.appendChild(dateEl);
    }

    const footer = document.createElement('div');
    footer.className = 'program-card__footer';

    const ctaText = document.createElement('span');
    ctaText.className = 'program-card__cta';
    ctaText.textContent = isSelected ? 'Đã chọn — Nhập họ và tên để tra cứu' : 'Chọn chương trình';

    const arrow = document.createElement('span');
    arrow.className = 'program-card__arrow';
    arrow.setAttribute('aria-hidden', 'true');
    arrow.innerHTML =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2">' +
      '<line x1="5" y1="12" x2="19" y2="12"></line>' +
      '<polyline points="12 5 19 12 12 19"></polyline>' +
      '</svg>';

    footer.appendChild(ctaText);
    footer.appendChild(arrow);

    card.appendChild(top);
    card.appendChild(body);
    card.appendChild(footer);

    card.addEventListener('click', function () {
      selectProgramAndScroll(program);
    });

    return card;
  }

  function updateSelectedProgramCards() {
    if (!els.programsDirectoryGrid) return;
    const cards = els.programsDirectoryGrid.querySelectorAll('.program-card');
    if (!cards.length) return;

    cards.forEach(function (card) {
      const isSelected = card.dataset.programId === state.selectedProgramId;
      card.classList.toggle('is-selected', isSelected);
      card.setAttribute('aria-pressed', isSelected ? 'true' : 'false');

      const badge = card.querySelector('.program-card__badge');
      if (badge) {
        badge.textContent = isSelected ? 'Đang chọn' : 'Hiện có';
      }
      const cta = card.querySelector('.program-card__cta');
      if (cta) {
        cta.textContent = isSelected
          ? 'Đã chọn — Nhập họ và tên để tra cứu'
          : 'Chọn chương trình';
      }
    });
  }

  function renderProgramsDirectory() {
    if (!els.programsDirectoryGrid) return;
    els.programsDirectoryGrid.innerHTML = '';

    if (state.programsError) {
      const errBox = document.createElement('div');
      errBox.className = 'directory-state-box';

      const h3 = document.createElement('h3');
      h3.textContent = 'Chưa thể tải danh mục chương trình';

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
      return;
    }

    if (!state.programsLoaded) {
      renderDirectorySkeletons();
      return;
    }

    const normQuery = normalizeText(state.filterQuery);
    const filtered = normQuery
      ? state.programs.filter(function (prog) {
          return normalizeText(prog.name).indexOf(normQuery) !== -1;
        })
      : state.programs;

    if (!filtered.length) {
      const emptyBox = document.createElement('div');
      emptyBox.className = 'directory-state-box';

      const h3 = document.createElement('h3');
      h3.textContent = normQuery
        ? 'Không tìm thấy chương trình khớp từ khóa "' + state.filterQuery.trim() + '"'
        : 'Hiện chưa có chương trình nào trong danh mục';

      const p = document.createElement('p');
      p.textContent = normQuery
        ? 'Thử nhập từ khóa ngắn gọn hơn hoặc xóa từ khóa để xem toàn bộ danh mục chương trình.'
        : 'Vui lòng chọn Làm mới danh sách sau ít phút khi hệ thống cập nhật thêm chương trình mới.';

      const actionBtn = document.createElement('button');
      actionBtn.type = 'button';
      actionBtn.className = 'btn-outline-md';
      if (normQuery) {
        actionBtn.textContent = 'Xóa từ khóa tìm kiếm';
        actionBtn.addEventListener('click', function () {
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
      return;
    }

    const shouldTruncate =
      !normQuery && !state.showAllPrograms && filtered.length > INITIAL_VISIBLE_PROGRAMS;
    const visibleItems = shouldTruncate ? filtered.slice(0, INITIAL_VISIBLE_PROGRAMS) : filtered;

    const fragment = document.createDocumentFragment();
    visibleItems.forEach(function (prog, idx) {
      fragment.appendChild(createProgramCard(prog, idx + 1));
    });
    els.programsDirectoryGrid.appendChild(fragment);

    if (els.programsDirectoryFooter && els.programsToggleMore) {
      if (!normQuery && filtered.length > INITIAL_VISIBLE_PROGRAMS) {
        els.programsDirectoryFooter.hidden = false;
        els.programsToggleMore.textContent = state.showAllPrograms
          ? 'Thu gọn danh mục'
          : 'Xem tất cả ' + filtered.length + ' chương trình';
      } else {
        els.programsDirectoryFooter.hidden = true;
      }
    }
  }

  function selectProgramAndScroll(program) {
    if (!program || !els.programSelect) return;
    state.selectedProgramId = program.id;
    els.programSelect.value = program.id;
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

    window.setTimeout(function () {
      if (els.fullnameInput) {
        els.fullnameInput.focus({ preventScroll: true });
      }
    }, 360);

    showToast('Đã chọn chương trình: ' + program.name);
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

  function applyProgramFromUrlParam() {
    if (state.urlParamApplied) return;
    state.urlParamApplied = true;
    try {
      const params = new URLSearchParams(window.location.search);
      const target = (params.get('program') || params.get('programId') || '').trim();
      if (!target || !state.programs.length) return;

      const normTarget = normalizeText(target);
      const matched = state.programs.find(function (p) {
        return p.id === target || normalizeText(p.name) === normTarget;
      });
      if (matched) {
        state.selectedProgramId = matched.id;
        if (els.programSelect) els.programSelect.value = matched.id;
        scheduleProgramPrewarm(matched.id);
      }
    } catch (_) {
      // Bỏ qua nếu tham số URL không hợp lệ
    }
  }

  function applyProgramsPayload(programs, syncedAt) {
    state.programs = programs;
    state.programsLoaded = true;
    state.programsError = null;
    state.syncedAt = syncedAt || '';

    applyProgramFromUrlParam();
    renderProgramsSelect();
    renderProgramsDirectory();

    if (els.statPrograms) {
      els.statPrograms.textContent =
        state.programs.length > 0
          ? String(state.programs.length).padStart(2, '0') + ' chương trình'
          : '0 chương trình';
    }
    setStatus('ready', 'Hệ thống đang hoạt động');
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
      state.programsError = 'Chưa cấu hình địa chỉ máy chủ tra cứu trong tệp config.js.';
      setStatus('error', 'Thiếu cấu hình');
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
        applyProgramsPayload(cachedPayload.programs, cachedPayload.syncedAt);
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
      const data = await fetchJsonWithTimeout(
        endpoint,
        { method: 'GET' },
        REQUEST_TIMEOUT_MS,
        controller
      );
      if (state.activeProgramsController !== controller) return;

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
      state.lastProgramsFetchAt = Date.now();
      writeProgramsSessionCache(sanitizedList, syncedAt);
      applyProgramsPayload(sanitizedList, syncedAt);

      if (forceRefresh) {
        showToast('Đã làm mới danh sách chương trình.');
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
        if (els.statPrograms) els.statPrograms.textContent = '--';
        renderProgramsDirectory();
        setStatus('error', 'Tạm thời gián đoạn');
      } else {
        state.programsError = null;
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
  }

  function forceHideModalImmediate(modalEl) {
    if (!modalEl) return;
    clearModalOpenFrame(modalEl);
    clearModalTimer(modalEl);
    modalEl.classList.remove('is-open', 'is-closing');
    modalEl.hidden = true;
    document.body.classList.remove('modal-open');
  }

  function focusModalInitialElement(modalEl) {
    if (!modalEl) return;
    if (els.resultModalClose && els.resultModalClose.offsetParent !== null) {
      els.resultModalClose.focus({ preventScroll: true });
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
    clearModalOpenFrame(modalEl);
    clearModalTimer(modalEl);

    if (modalEl.hidden) {
      state.lastFocusedElement = document.activeElement;
    }

    modalEl.classList.remove('is-closing', 'is-open');
    modalEl.hidden = false;
    document.body.classList.add('modal-open');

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

    if (state.modalCloseTimers.has(modalEl)) {
      return;
    }

    const finishClose = function () {
      state.modalCloseTimers.delete(modalEl);
      modalEl.classList.remove('is-open', 'is-closing');
      modalEl.hidden = true;
      document.body.classList.remove('modal-open');

      if (typeof overrideCallback === 'function') {
        overrideCallback();
      } else if (
        state.lastFocusedElement &&
        document.contains(state.lastFocusedElement) &&
        typeof state.lastFocusedElement.focus === 'function'
      ) {
        state.lastFocusedElement.focus();
      }
    };

    modalEl.classList.remove('is-open');

    if (isReducedMotionPreferred()) {
      finishClose();
      return;
    }

    modalEl.classList.add('is-closing');
    const timerId = window.setTimeout(finishClose, MODAL_CLOSE_DURATION_MS);
    state.modalCloseTimers.set(modalEl, timerId);
  }

  /* ========================================================================
     Render Kết quả tra cứu trong Modal
     ======================================================================== */
  function getModalStatusIconSvg(variant) {
    if (variant === 'success') {
      return (
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">' +
        '<path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"></path>' +
        '<polyline points="22 4 12 14.01 9 11.01"></polyline>' +
        '</svg>'
      );
    }
    if (variant === 'warning') {
      return (
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">' +
        '<circle cx="12" cy="12" r="10"></circle>' +
        '<line x1="12" y1="8" x2="12" y2="12"></line>' +
        '<line x1="12" y1="16" x2="12.01" y2="16"></line>' +
        '</svg>'
      );
    }
    if (variant === 'error') {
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

  function setModalHeader(badgeText, badgeVariant, titleText) {
    const variant = badgeVariant || 'info';
    if (els.resultModal) {
      els.resultModal.classList.remove(
        'modal--success',
        'modal--warning',
        'modal--error',
        'modal--info'
      );
      els.resultModal.classList.add('modal--' + variant);
    }
    if (els.resultModalIcon) {
      els.resultModalIcon.className = 'modal-status-icon modal-status-icon--' + variant;
      els.resultModalIcon.innerHTML = getModalStatusIconSvg(variant);
    }
    if (els.resultModalBadge) {
      els.resultModalBadge.textContent = badgeText;
      els.resultModalBadge.className = 'modal-badge modal-badge--' + variant;
    }
    if (els.resultModalTitle) {
      els.resultModalTitle.textContent = titleText;
    }
  }

  function buildResultSummary(programName, queriedName, matchCount) {
    const summary = document.createElement('div');
    summary.className = 'result-summary';

    const progRow = document.createElement('div');
    progRow.className = 'result-summary__row';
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
    const queryLabel = document.createElement('span');
    queryLabel.className = 'result-summary__label';
    queryLabel.textContent = 'Họ và tên người tham gia';
    const queryVal = document.createElement('strong');
    queryVal.className = 'result-summary__value';
    queryVal.textContent =
      matchCount > 1
        ? queriedName + ' (' + matchCount + ' kết quả phù hợp)'
        : queriedName;
    queryRow.appendChild(queryLabel);
    queryRow.appendChild(queryVal);
    summary.appendChild(queryRow);

    return summary;
  }
