(function () {
  'use strict';

  /**
   * Cấu hình kết nối runtime (không lưu API key hay thông tin bảo mật).
   */
  const CFG = window.APP_CONFIG || {};
  const BACKEND_MODE = CFG.mode === 'gas' || (CFG.gasUrl && !CFG.apiBaseUrl) ? 'gas' : 'node';
  const API_BASE = CFG.apiBaseUrl || '';
  const GAS_URL = (CFG.gasUrl || '').trim();
  const MIN_NAME_LEN = 2;
  const MAX_NAME_LEN = 100;
  const FETCH_TIMEOUT_MS = 25000;
  const LAST_PROGRAM_KEY = 'gcn_last_program_id';

  // Mã phiên tạm thời phục vụ giới hạn tần suất (không truyền trên URL)
  const SESSION_ID = (function getSessionId() {
    try {
      let id = sessionStorage.getItem('gcn_session_id');
      if (!id) {
        id = 's_' + Math.random().toString(36).slice(2, 12) + Date.now().toString(36);
        sessionStorage.setItem('gcn_session_id', id);
      }
      return id;
    } catch {
      return 's_' + Math.random().toString(36).slice(2, 12);
    }
  })();

  // DOM references
  const siteHeader = document.getElementById('site-header');
  const form = document.getElementById('lookup-form');
  const programSelect = document.getElementById('program-select');
  const fullNameInput = document.getElementById('fullname-input');
  const clearNameBtn = document.getElementById('clear-name-btn');
  const searchBtn = document.getElementById('search-btn');
  const searchBtnLabel = document.getElementById('search-btn-label');
  const refreshBtn = document.getElementById('refresh-programs-btn');
  const programStatusText = document.getElementById('program-status-text');
  const programStatusDot = document.getElementById('program-status-dot');
  const programError = document.getElementById('program-error');
  const fullNameError = document.getElementById('fullname-error');
  const resultSection = document.getElementById('result-section');
  const resultContainer = document.getElementById('result-container');
  const noticeSection = document.getElementById('notice-section');
  const statProgramCount = document.getElementById('stat-program-count');

  // Navigation & utility references
  const navToggle = document.getElementById('nav-toggle');
  const primaryNav = document.getElementById('primary-nav');
  const navLinks = Array.from(document.querySelectorAll('.nav-link'));
  const focusSearchLinks = Array.from(document.querySelectorAll('.js-focus-search'));
  const copyHotlineBtn = document.getElementById('copy-hotline-btn');
  const backToTopBtn = document.getElementById('back-to-top-btn');

  // State Machine: idle -> validating -> loading -> success | empty | multi | error
  const state = {
    uiState: 'idle',
    lastErrorSource: null, // 'programs' | 'search' | null
    lastSearchedProgramId: '',
    programsLoaded: false,
    programs: [],
    activeSearchController: null,
    activeProgramsController: null,
    retryTimerId: null,
    retryLockedUntil: 0,
  };

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function isSafeHttpUrl(url) {
    if (!url || typeof url !== 'string') return false;
    try {
      const parsed = new URL(url.trim());
      return parsed.protocol === 'https:' || parsed.protocol === 'http:';
    } catch {
      return false;
    }
  }

  function cleanInputName(raw) {
    return String(raw || '').normalize('NFC').trim().replace(/\s+/g, ' ');
  }

  function setStatusDotState(mode) {
    if (!programStatusDot) return;
    programStatusDot.classList.remove('is-loading', 'is-ready', 'is-error');
    if (mode) programStatusDot.classList.add(`is-${mode}`);
  }

  function updateStatProgramCount(value) {
    if (statProgramCount) {
      statProgramCount.textContent = value;
    }
  }

  function updateClearNameButton() {
    if (clearNameBtn) {
      clearNameBtn.hidden = fullNameInput.value.length === 0;
    }
  }

  function setFieldError(el, errorEl, message) {
    if (message) {
      el.classList.add('is-invalid');
      el.setAttribute('aria-invalid', 'true');
      errorEl.textContent = message;
      errorEl.hidden = false;
    } else {
      el.classList.remove('is-invalid');
      el.removeAttribute('aria-invalid');
      errorEl.textContent = '';
      errorEl.hidden = true;
    }
  }

  function updateSearchButtonState() {
    const isRateLocked = Date.now() < state.retryLockedUntil;
    const isLoading = state.uiState === 'loading';

    searchBtn.disabled = !state.programsLoaded || isLoading || isRateLocked;
    searchBtn.classList.toggle('is-loading', isLoading);
    form.setAttribute('aria-busy', String(isLoading));
    searchBtnLabel.textContent = isLoading ? 'Đang tra cứu...' : 'Tra cứu';
  }

  function validateInputs(showMessages) {
    let firstInvalidEl = null;

    if (!programSelect.value) {
      firstInvalidEl = firstInvalidEl || programSelect;
      if (showMessages) {
        setFieldError(programSelect, programError, 'Vui lòng chọn chương trình cần tra cứu.');
      }
    } else {
      setFieldError(programSelect, programError, '');
    }

    const cleaned = cleanInputName(fullNameInput.value);
    if (!cleaned) {
      firstInvalidEl = firstInvalidEl || fullNameInput;
      if (showMessages) {
        setFieldError(fullNameInput, fullNameError, 'Vui lòng nhập đầy đủ họ và tên.');
      }
    } else if (cleaned.length < MIN_NAME_LEN || cleaned.length > MAX_NAME_LEN) {
      firstInvalidEl = firstInvalidEl || fullNameInput;
      if (showMessages) {
        setFieldError(
          fullNameInput,
          fullNameError,
          `Họ và tên cần từ ${MIN_NAME_LEN} đến ${MAX_NAME_LEN} ký tự.`
        );
      }
    } else {
      setFieldError(fullNameInput, fullNameError, '');
    }

    if (firstInvalidEl && showMessages) {
      firstInvalidEl.focus();
    }

    return !firstInvalidEl;
  }

  function showNotice(visible) {
    noticeSection.hidden = !visible;
  }

  function clearResults() {
    resultContainer.innerHTML = '';
    resultSection.hidden = true;
    showNotice(false);
    state.lastErrorSource = null;
    state.lastSearchedProgramId = '';
  }

  function focusResults() {
    resultSection.hidden = false;
    const prefersReduced =
      window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    resultSection.scrollIntoView({
      behavior: prefersReduced ? 'auto' : 'smooth',
      block: 'start',
    });
    resultSection.focus({ preventScroll: true });
  }

  function resetForNewSearch() {
    clearResults();
    fullNameInput.value = '';
    updateClearNameButton();
    setFieldError(fullNameInput, fullNameError, '');
    fullNameInput.focus();
  }

  function fetchWithTimeout(url, options, externalController) {
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      externalController.abort();
    }, FETCH_TIMEOUT_MS);

    return fetch(url, options)
      .catch((err) => {
        if (timedOut) {
          throw Object.assign(new Error('Request timeout'), { isTimeout: true });
        }
        throw err;
      })
      .finally(() => clearTimeout(timer));
  }

  function renderLoadingSkeleton() {
    showNotice(false);
    resultSection.hidden = false;
    resultContainer.innerHTML = `
      <div class="skeleton-card" aria-label="Đang tải kết quả tra cứu">
        <div class="skeleton-line skeleton-line--title"></div>
        <div class="skeleton-line"></div>
        <div class="skeleton-line skeleton-line--short"></div>
      </div>
    `;
  }

  function buildResultCardHtml(item, programName, displayName) {
    const safeFileName = escapeHtml(item.name);
    const safeProgram = escapeHtml(programName);
    const safeRecipient = escapeHtml(displayName || item.name);
    const safeFormat = escapeHtml(item.format || 'PDF');
    const hasViewUrl = isSafeHttpUrl(item.webViewLink);
    const hasDownloadUrl = isSafeHttpUrl(item.downloadUrl);
    const safeViewUrl = hasViewUrl ? escapeHtml(item.webViewLink) : '#';
    const safeDownloadUrl = hasDownloadUrl ? escapeHtml(item.downloadUrl) : '';

    const subfolderHtml = item.subfolderPath
      ? `<span class="meta-pill">Thư mục: ${escapeHtml(item.subfolderPath)}</span>`
      : '';

    const matchBadgeHtml =
      item.matchLevel <= 2
        ? '<span class="meta-pill meta-pill--exact">Khớp chính xác</span>'
        : item.matchLevel === 3
          ? '<span class="meta-note">Khớp gần đúng — vui lòng đối chiếu tên tệp</span>'
          : '<span class="meta-note">Gợi ý gần đúng — cần kiểm tra kỹ</span>';

    const recipientHeadingHtml = hasViewUrl
      ? `<a href="${safeViewUrl}" target="_blank" rel="noopener noreferrer" class="cert-stretched-link">${safeRecipient}</a>`
      : safeRecipient;

    const viewBtnHtml = hasViewUrl
      ? `<a href="${safeViewUrl}" target="_blank" rel="noopener noreferrer" class="btn-card-view">
           <svg class="icon" viewBox="0 0 24 24" aria-hidden="true">
             <path d="M18 13v6a2 2 0 01-2 2H5a2 2 0 01-2-2V8a2 2 0 012-2h6M15 3h6v6M10 14L21 3" />
           </svg>
           <span>Xem chứng nhận</span>
         </a>`
      : '';

    const downloadBtnHtml = hasDownloadUrl
      ? `<a href="${safeDownloadUrl}" target="_blank" rel="noopener noreferrer" class="btn-card-download">
           <svg class="icon" viewBox="0 0 24 24" aria-hidden="true">
             <path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4" />
             <polyline points="7 10 12 15 17 10" />
             <line x1="12" y1="15" x2="12" y2="3" />
           </svg>
           <span>Tải xuống</span>
         </a>`
      : '';

    return `
      <article class="result-card">
        <div class="result-card-main">
          <div class="cert-icon-box" aria-hidden="true">
            <svg class="icon" viewBox="0 0 24 24">
              <path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z" />
              <polyline points="14 2 14 8 20 8" />
              <path d="M9 15l2 2 4-4" />
            </svg>
          </div>
          <div class="cert-info">
            <h3 class="cert-recipient">${recipientHeadingHtml}</h3>
            <p class="cert-program">${safeProgram}</p>
            <div class="cert-meta">
              <span class="meta-pill">${safeFormat}</span>
              ${matchBadgeHtml}
              ${subfolderHtml}
              <span class="cert-filename">Tệp: ${safeFileName}</span>
            </div>
          </div>
        </div>
        <div class="cert-actions">
          ${viewBtnHtml}
          ${downloadBtnHtml}
        </div>
      </article>
    `;
  }

  function renderSuccess(data, enteredName) {
    state.uiState = 'success';
    state.lastErrorSource = null;
    const item = data.matches[0];
    const programName = data.program ? data.program.name : '';
    const nearNotice = data.nearExactNotice
      ? '<p class="status-desc status-desc--note"><strong>Lưu ý:</strong> Kết quả khớp gần đúng theo tên tệp — vui lòng kiểm tra kỹ trước khi tải xuống.</p>'
      : '';

    resultContainer.innerHTML = `
      <div class="status-banner status-banner--success" role="status">
        <div class="status-banner-icon" aria-hidden="true">
          <svg class="icon" viewBox="0 0 24 24">
            <path d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
          </svg>
        </div>
        <div class="status-banner-body">
          <h2 class="status-title">Đã tìm thấy giấy chứng nhận</h2>
          <p class="status-desc">Vui lòng kiểm tra thông tin trên thẻ kết quả và tải tệp về lưu trữ.</p>
          ${nearNotice}
        </div>
      </div>
      <div class="result-list">
        ${buildResultCardHtml(item, programName, enteredName)}
      </div>
    `;
    showNotice(true);
    focusResults();
  }

  function renderEmpty() {
    state.uiState = 'empty';
    state.lastErrorSource = null;
    showNotice(false);
    resultContainer.innerHTML = `
      <div class="status-banner status-banner--empty" role="status">
        <div class="status-banner-icon" aria-hidden="true">
          <svg class="icon" viewBox="0 0 24 24">
            <circle cx="11" cy="11" r="7" />
            <path d="M21 21l-4.35-4.35" />
          </svg>
        </div>
        <div class="status-banner-body">
          <h2 class="status-title">Chưa tìm thấy giấy chứng nhận</h2>
          <p class="status-desc">
            Không có tệp phù hợp với thông tin đã nhập trong chương trình đang chọn.
          </p>
          <ul class="status-suggestions">
            <li>Kiểm tra lại họ và tên (thử nhập có dấu hoặc không dấu tiếng Việt).</li>
            <li>Đảm bảo đã chọn đúng tên chương trình tham gia.</li>
            <li>Liên hệ Hotline hoặc Fanpage bên dưới nếu cần Ban Tổ chức rà soát.</li>
          </ul>
          <div class="status-actions">
            <button type="button" id="reset-search-btn" class="btn-secondary">Nhập lại thông tin</button>
          </div>
        </div>
      </div>
    `;
    const resetBtn = document.getElementById('reset-search-btn');
    if (resetBtn) resetBtn.addEventListener('click', resetForNewSearch);
    focusResults();
  }

  function renderMulti(data) {
    state.uiState = 'multi';
    state.lastErrorSource = null;
    const programName = data.program ? data.program.name : '';
    const cardsHtml = data.matches
      .map((item) => buildResultCardHtml(item, programName, item.name.replace(/\.(pdf|png|jpe?g)$/i, '')))
      .join('');

    const title = data.isFuzzyOnly
      ? 'Tìm thấy kết quả gần đúng — vui lòng đối chiếu'
      : `Tìm thấy ${data.totalMatches} kết quả phù hợp`;

    const verifyNote = data.needsOrganizerVerification
      ? '<p class="status-desc status-desc--note"><strong>Khuyến nghị:</strong> Nếu không phân biệt được giữa các tệp trùng tên, vui lòng liên hệ Hotline bên dưới để xác minh.</p>'
      : '';

    const truncateNote = data.truncated
      ? `<p class="status-desc status-desc--note">Đang hiển thị ${data.maxResults} kết quả phù hợp nhất. Vui lòng nhập đầy đủ họ và tên để thu hẹp danh sách.</p>`
      : '';

    resultContainer.innerHTML = `
      <div class="status-banner status-banner--warn" role="status">
        <div class="status-banner-icon" aria-hidden="true">
          <svg class="icon" viewBox="0 0 24 24">
            <path d="M12 9v4m0 4h.01M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z" />
          </svg>
        </div>
        <div class="status-banner-body">
          <h2 class="status-title">${escapeHtml(title)}</h2>
          <p class="status-desc">
            Có nhiều tệp khớp với thông tin đã nhập. Vui lòng đối chiếu tên tệp trước khi mở hoặc tải xuống.
          </p>
          ${verifyNote}
          ${truncateNote}
        </div>
      </div>
      <div class="result-list">
        ${cardsHtml}
      </div>
    `;
    showNotice(!data.isFuzzyOnly);
    focusResults();
  }

  function startRateLimitCountdown(seconds) {
    clearInterval(state.retryTimerId);
    const secs = Math.max(1, Number(seconds) || 15);
    state.retryLockedUntil = Date.now() + secs * 1000;
    updateSearchButtonState();

    const tick = () => {
      const left = Math.ceil((state.retryLockedUntil - Date.now()) / 1000);
      const retryBtn = document.getElementById('retry-action-btn');
      const countdownEl = document.getElementById('retry-countdown');
      if (left <= 0) {
        clearInterval(state.retryTimerId);
        state.retryLockedUntil = 0;
        if (retryBtn) retryBtn.disabled = false;
        if (countdownEl) countdownEl.textContent = 'Bạn có thể tiếp tục tra cứu ngay bây giờ.';
        updateSearchButtonState();
      } else {
        if (retryBtn) retryBtn.disabled = true;
        if (countdownEl) countdownEl.textContent = `Vui lòng thử lại sau ${left} giây.`;
      }
    };
    tick();
    state.retryTimerId = setInterval(tick, 1000);
  }

  function renderError(errObj, { onRetry, showRefreshPrograms = false, source = 'search' } = {}) {
    state.uiState = 'error';
    state.lastErrorSource = source;
    showNotice(false);
    const title = errObj.title || 'Không thể kết nối hệ thống dữ liệu';
    const message = errObj.message || 'Hệ thống tạm thời gián đoạn khi truy xuất dữ liệu. Vui lòng thử lại sau.';
    const hint = errObj.actionHint
      ? `<p class="status-desc status-desc--note">${escapeHtml(errObj.actionHint)}</p>`
      : '';
    const countdownHtml = errObj.retryAfterSec
      ? '<p id="retry-countdown" class="status-desc status-desc--note" style="font-weight:600;"></p>'
      : '';

    const retryBtnHtml =
      errObj.retryable !== false && typeof onRetry === 'function'
        ? '<button type="button" id="retry-action-btn" class="btn-secondary">Thử lại</button>'
        : '';
    const refreshBtnHtml = showRefreshPrograms
      ? '<button type="button" id="error-refresh-programs-btn" class="btn-secondary">Làm mới danh sách</button>'
      : '';

    resultContainer.innerHTML = `
      <div class="status-banner status-banner--error" role="alert">
        <div class="status-banner-icon" aria-hidden="true">
          <svg class="icon" viewBox="0 0 24 24">
            <circle cx="12" cy="12" r="9" />
            <line x1="12" y1="8" x2="12" y2="12" />
            <line x1="12" y1="16" x2="12.01" y2="16" />
          </svg>
        </div>
        <div class="status-banner-body">
          <h2 class="status-title">${escapeHtml(title)}</h2>
          <p class="status-desc">${escapeHtml(message)}</p>
          ${hint}
          ${countdownHtml}
          <div class="status-actions">
            ${retryBtnHtml}
            ${refreshBtnHtml}
          </div>
        </div>
      </div>
    `;

    const retryBtn = document.getElementById('retry-action-btn');
    if (retryBtn && typeof onRetry === 'function') {
      retryBtn.addEventListener('click', onRetry);
    }
    const errRefreshBtn = document.getElementById('error-refresh-programs-btn');
    if (errRefreshBtn) {
      errRefreshBtn.addEventListener('click', () => loadPrograms({ forceRefresh: true }));
    }

    if (errObj.retryAfterSec) {
      startRateLimitCountdown(errObj.retryAfterSec);
    }
    focusResults();
  }

  function getSavedProgramId() {
    try {
      return sessionStorage.getItem(LAST_PROGRAM_KEY) || '';
    } catch {
      return '';
    }
  }

  function saveProgramId(id) {
    try {
      if (id) sessionStorage.setItem(LAST_PROGRAM_KEY, id);
    } catch {
      // Bỏ qua khi trình duyệt chặn sessionStorage
    }
  }

  async function loadPrograms({ forceRefresh = false } = {}) {
    if (state.activeProgramsController) {
      state.activeProgramsController.abort();
    }
    const controller = new AbortController();
    state.activeProgramsController = controller;

    const prevSelected = programSelect.value || getSavedProgramId();
    state.programsLoaded = false;
    programSelect.disabled = true;
    refreshBtn.disabled = true;
    refreshBtn.classList.add('is-spinning');
    setStatusDotState('loading');
    programStatusText.textContent = 'Đang tải danh sách chương trình...';
    programSelect.innerHTML = '<option value="">Đang tải danh sách chương trình...</option>';
    updateStatProgramCount('...');
    updateSearchButtonState();

    try {
      let url;
      let fetchOpts;
      if (BACKEND_MODE === 'gas') {
        if (!GAS_URL) {
          throw Object.assign(new Error('Missing GAS_URL'), { isMissingGasConfig: true });
        }
        const sep = GAS_URL.includes('?') ? '&' : '?';
        url = `${GAS_URL}${sep}action=programs${forceRefresh ? '&refresh=1' : ''}`;
        fetchOpts = { method: 'GET', redirect: 'follow', signal: controller.signal };
      } else {
        const qs = forceRefresh ? '?refresh=1' : '';
        url = `${API_BASE}/api/programs${qs}`;
        fetchOpts = { method: 'GET', headers: { Accept: 'application/json' }, signal: controller.signal };
      }

      const res = await fetchWithTimeout(url, fetchOpts, controller);
      const payload = await res.json().catch(() => null);

      if (!res.ok || !payload || payload.status === 'error') {
        const err = (payload && payload.error) || {
          code: 'E_PROGRAM_LIST_FAILED',
          title: 'Không thể tải danh sách chương trình',
          message: 'Hệ thống đang gặp gián đoạn khi đọc dữ liệu chương trình.',
          retryable: true,
        };
        programSelect.innerHTML = '<option value="">Không thể tải danh sách chương trình</option>';
        programStatusText.textContent = err.title;
        setStatusDotState('error');
        updateStatProgramCount('—');
        renderError(err, {
          onRetry: () => loadPrograms({ forceRefresh: true }),
          source: 'programs',
        });
        return;
      }

      const list = Array.isArray(payload.programs) ? payload.programs : [];
      state.programs = list;

      if (state.lastErrorSource === 'programs') {
        clearResults();
        state.uiState = 'idle';
      }

      if (list.length === 0) {
        programSelect.innerHTML = '<option value="">Chưa có chương trình khả dụng</option>';
        programSelect.disabled = true;
        state.programsLoaded = false;
        setStatusDotState('error');
        programStatusText.textContent = 'Hiện chưa có chương trình mở tra cứu.';
        updateStatProgramCount('0');
        return;
      }

      const options = ['<option value="">Chọn chương trình cần tra cứu</option>'];
      for (const p of list) {
        options.push(`<option value="${escapeHtml(p.programId)}">${escapeHtml(p.name)}</option>`);
      }
      programSelect.innerHTML = options.join('');

      if (prevSelected && list.some((p) => p.programId === prevSelected)) {
        programSelect.value = prevSelected;
      } else if (list.length === 1) {
        programSelect.value = list[0].programId;
        saveProgramId(list[0].programId);
      }

      programSelect.disabled = false;
      state.programsLoaded = true;
      setStatusDotState('ready');
      programStatusText.textContent = `Hiện có ${list.length} chương trình đang mở tra cứu.`;
      updateStatProgramCount(String(list.length));
    } catch (err) {
      if (err && err.name === 'AbortError' && !err.isTimeout) return;
      setStatusDotState('error');
      updateStatProgramCount('—');

      if (err && err.isMissingGasConfig) {
        programSelect.innerHTML = '<option value="">Hệ thống chưa được cấu hình kết nối</option>';
        programStatusText.textContent = 'Chưa cấu hình đường dẫn dữ liệu.';
        renderError(
          {
            code: 'E_CONFIG',
            title: 'Hệ thống cần hoàn tất cấu hình',
            message: 'Chưa thiết lập đường dẫn máy chủ trong tệp cấu hình.',
            retryable: false,
          },
          { source: 'programs' }
        );
        return;
      }

      const timeoutErr = err && err.isTimeout;
      programSelect.innerHTML = '<option value="">Không thể kết nối máy chủ</option>';
      programStatusText.textContent = timeoutErr
        ? 'Kết nối quá thời gian chờ.'
        : 'Không thể kết nối hệ thống dữ liệu.';
      renderError(
        {
          code: timeoutErr ? 'E_TIMEOUT' : 'E_NETWORK',
          title: timeoutErr ? 'Kết nối quá thời gian chờ' : 'Không thể kết nối hệ thống dữ liệu',
          message: timeoutErr
            ? 'Máy chủ phản hồi chậm hơn bình thường. Vui lòng kiểm tra kết nối mạng và thử lại.'
            : 'Hệ thống tạm thời gián đoạn khi truy xuất dữ liệu. Vui lòng thử lại sau.',
          retryable: true,
        },
        {
          onRetry: () => loadPrograms({ forceRefresh: true }),
          source: 'programs',
        }
      );
    } finally {
      refreshBtn.disabled = false;
      refreshBtn.classList.remove('is-spinning');
      updateSearchButtonState();
    }
  }

  async function performSearch() {
    state.uiState = 'validating';
    if (!validateInputs(true)) {
      state.uiState = 'idle';
      updateSearchButtonState();
      return;
    }

    if (state.activeSearchController) {
      state.activeSearchController.abort();
    }
    const controller = new AbortController();
    state.activeSearchController = controller;

    const programId = programSelect.value;
    const fullName = cleanInputName(fullNameInput.value);
    fullNameInput.value = fullName;
    updateClearNameButton();
    saveProgramId(programId);

    state.uiState = 'loading';
    state.lastSearchedProgramId = programId;
    updateSearchButtonState();
    renderLoadingSkeleton();

    try {
      let res;
      if (BACKEND_MODE === 'gas') {
        res = await fetchWithTimeout(
          GAS_URL,
          {
            method: 'POST',
            redirect: 'follow',
            headers: { 'Content-Type': 'text/plain;charset=utf-8' },
            body: JSON.stringify({ programId, fullName, sessionId: SESSION_ID }),
            signal: controller.signal,
          },
          controller
        );
      } else {
        res = await fetchWithTimeout(
          `${API_BASE}/api/search`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Accept: 'application/json',
              'X-Session-Id': SESSION_ID,
            },
            body: JSON.stringify({ programId, fullName }),
            signal: controller.signal,
          },
          controller
        );
      }

      const payload = await res.json().catch(() => null);
      const retryAfterHeader = res.headers.get('Retry-After');

      if (!res.ok || !payload || payload.status === 'error') {
        const err = (payload && payload.error) || {
          code: 'E_NETWORK',
          title: 'Không thể kết nối hệ thống dữ liệu',
          message: 'Hệ thống tạm thời gián đoạn khi truy xuất dữ liệu. Vui lòng thử lại sau.',
          retryable: true,
        };
        if (retryAfterHeader && !err.retryAfterSec) {
          err.retryAfterSec = Number(retryAfterHeader);
        }
        const needRefresh =
          err.code === 'E_PROGRAM_NOT_FOUND' || err.code === 'E_PROGRAM_ACCESS_DENIED';
        renderError(err, {
          onRetry: () => performSearch(),
          showRefreshPrograms: needRefresh,
          source: 'search',
        });
        return;
      }

      if (payload.status === 'success') {
        renderSuccess(payload, fullName);
      } else if (payload.status === 'multi') {
        renderMulti(payload);
      } else {
        renderEmpty();
      }
    } catch (err) {
      if (err && err.name === 'AbortError' && !err.isTimeout) return;
      const timeoutErr = err && err.isTimeout;
      renderError(
        {
          code: timeoutErr ? 'E_TIMEOUT' : 'E_NETWORK',
          title: timeoutErr ? 'Tra cứu quá thời gian chờ' : 'Không thể kết nối hệ thống dữ liệu',
          message: timeoutErr
            ? 'Yêu cầu tra cứu mất nhiều thời gian hơn dự kiến. Vui lòng nhấn Thử lại.'
            : 'Hệ thống tạm thời gián đoạn khi truy xuất dữ liệu. Vui lòng thử lại sau.',
          retryable: true,
        },
        { onRetry: () => performSearch(), source: 'search' }
      );
    } finally {
      if (state.activeSearchController === controller) {
        state.activeSearchController = null;
      }
      if (state.uiState === 'loading') {
        state.uiState = 'idle';
      }
      updateSearchButtonState();
    }
  }

  // Điều hướng, đánh dấu mục đang xem & nút quay về đầu trang
  function initNavigation() {
    const setActiveLink = (hash) => {
      navLinks.forEach((link) => {
        link.classList.toggle('is-active', link.getAttribute('href') === hash);
      });
    };

    if (navToggle && primaryNav) {
      const closeMenu = () => {
        primaryNav.classList.remove('is-open');
        navToggle.setAttribute('aria-expanded', 'false');
        navToggle.setAttribute('aria-label', 'Mở menu điều hướng');
      };

      navToggle.addEventListener('click', (e) => {
        e.stopPropagation();
        const willOpen = !primaryNav.classList.contains('is-open');
        primaryNav.classList.toggle('is-open', willOpen);
        navToggle.setAttribute('aria-expanded', String(willOpen));
        navToggle.setAttribute('aria-label', willOpen ? 'Đóng menu điều hướng' : 'Mở menu điều hướng');
      });

      primaryNav.addEventListener('click', (e) => {
        if (e.target.closest('a')) closeMenu();
      });

      document.addEventListener('click', (e) => {
        if (
          primaryNav.classList.contains('is-open') &&
          !primaryNav.contains(e.target) &&
          !navToggle.contains(e.target)
        ) {
          closeMenu();
        }
      });

      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && primaryNav.classList.contains('is-open')) {
          closeMenu();
          navToggle.focus();
        }
      });
    }

    // Bấm "Tra cứu ngay" sẽ cuộn tới biểu mẫu và tự động đặt con trỏ vào ô phù hợp
    focusSearchLinks.forEach((cta) => {
      cta.addEventListener('click', () => {
        setActiveLink('#search-section');
        setTimeout(() => {
          if (!programSelect.disabled && !programSelect.value) {
            programSelect.focus({ preventScroll: true });
          } else {
            fullNameInput.focus({ preventScroll: true });
          }
        }, 260);
      });
    });

    if (navLinks.length > 0 && 'IntersectionObserver' in window) {
      const sectionIds = navLinks
        .map((link) => link.getAttribute('href'))
        .filter((href) => href && href.startsWith('#'));

      navLinks.forEach((link) => {
        link.addEventListener('click', () => setActiveLink(link.getAttribute('href')));
      });

      const sectionObserver = new IntersectionObserver(
        (entries) => {
          entries.forEach((entry) => {
            if (entry.isIntersecting) {
              setActiveLink(`#${entry.target.id}`);
            }
          });
        },
        { rootMargin: '-22% 0px -58% 0px', threshold: 0.05 }
      );

      sectionIds.forEach((hash) => {
        const target = document.querySelector(hash);
        if (target) sectionObserver.observe(target);
      });
    }

    // Theo dõi cuộn trang cho hiệu ứng nổi Navbar, Back-to-top và mục đầu/cuối
    const handleScroll = () => {
      const y = window.scrollY || window.pageYOffset || 0;
      if (siteHeader) {
        siteHeader.classList.toggle('is-scrolled', y > 16);
      }
      if (backToTopBtn) {
        backToTopBtn.hidden = y < 480;
      }
      if (y < 120) {
        setActiveLink('#search-section');
      } else if (window.innerHeight + y >= document.documentElement.scrollHeight - 28) {
        setActiveLink('#contact-section');
      }
    };

    window.addEventListener('scroll', handleScroll, { passive: true });
    handleScroll();

    if (backToTopBtn) {
      backToTopBtn.addEventListener('click', () => {
        const prefersReduced =
          window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        window.scrollTo({ top: 0, behavior: prefersReduced ? 'auto' : 'smooth' });
      });
    }
  }

  // Hiệu ứng xuất hiện nhẹ khi cuộn
  function initScrollReveal() {
    const prefersReduced =
      window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const elements = document.querySelectorAll('[data-reveal]');
    if (!elements.length || prefersReduced || !('IntersectionObserver' in window)) {
      return;
    }

    document.documentElement.classList.add('js-reveal-ready');

    const observer = new IntersectionObserver(
      (entries, obs) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add('is-visible');
            obs.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.12, rootMargin: '0px 0px -32px 0px' }
    );

    elements.forEach((el) => observer.observe(el));
  }

  // Sao chép nhanh số Hotline
  function initCopyHotline() {
    if (!copyHotlineBtn) return;
    let feedbackTimer = null;

    copyHotlineBtn.addEventListener('click', async () => {
      const text = copyHotlineBtn.getAttribute('data-copy') || '0775108005';
      const labelEl = copyHotlineBtn.querySelector('span');
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          await navigator.clipboard.writeText(text);
        } else {
          const temp = document.createElement('textarea');
          temp.value = text;
          temp.style.position = 'fixed';
          temp.style.opacity = '0';
          document.body.appendChild(temp);
          temp.select();
          document.execCommand('copy');
          document.body.removeChild(temp);
        }
        if (labelEl) labelEl.textContent = 'Đã sao chép';
        clearTimeout(feedbackTimer);
        feedbackTimer = setTimeout(() => {
          if (labelEl) labelEl.textContent = 'Sao chép';
        }, 2000);
      } catch {
        if (labelEl) labelEl.textContent = '0775.108.005';
      }
    });
  }

  // Event bindings
  programSelect.addEventListener('change', () => {
    setFieldError(programSelect, programError, '');
    saveProgramId(programSelect.value);
    // Xóa kết quả cũ của chương trình khác để tránh nhầm lẫn khi đối chiếu
    if (state.lastSearchedProgramId && state.lastSearchedProgramId !== programSelect.value) {
      clearResults();
      state.uiState = 'idle';
    }
    updateSearchButtonState();
  });

  fullNameInput.addEventListener('input', () => {
    setFieldError(fullNameInput, fullNameError, '');
    updateClearNameButton();
    updateSearchButtonState();
  });

  if (clearNameBtn) {
    clearNameBtn.addEventListener('click', () => {
      fullNameInput.value = '';
      setFieldError(fullNameInput, fullNameError, '');
      updateClearNameButton();
      fullNameInput.focus();
    });
  }

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    performSearch();
  });

  refreshBtn.addEventListener('click', () => {
    loadPrograms({ forceRefresh: true });
  });

  window.addEventListener('beforeunload', () => {
    if (state.activeSearchController) state.activeSearchController.abort();
    if (state.activeProgramsController) state.activeProgramsController.abort();
  });

  // Khởi tạo giao diện và tải danh sách chương trình
  updateClearNameButton();
  initNavigation();
  initScrollReveal();
  initCopyHotline();
  loadPrograms({ forceRefresh: false });
})();
