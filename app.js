(function () {
  'use strict';

  /**
   * Optional runtime configuration for decoupled deployments (e.g. GitHub Pages + GAS backend).
   * Never store API keys or secrets here.
   */
  const CFG = window.APP_CONFIG || {};
  const BACKEND_MODE = CFG.mode === 'gas' || (CFG.gasUrl && !CFG.apiBaseUrl) ? 'gas' : 'node';
  const API_BASE = CFG.apiBaseUrl || '';
  const GAS_URL = (CFG.gasUrl || '').trim();
  const MIN_NAME_LEN = 2;
  const MAX_NAME_LEN = 100;

  // Ephemeral client session ID for session-level rate limiting (never sent in URL)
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
  const form = document.getElementById('lookup-form');
  const programSelect = document.getElementById('program-select');
  const fullNameInput = document.getElementById('fullname-input');
  const searchBtn = document.getElementById('search-btn');
  const searchBtnLabel = document.getElementById('search-btn-label');
  const refreshBtn = document.getElementById('refresh-programs-btn');
  const programStatusText = document.getElementById('program-status-text');
  const programError = document.getElementById('program-error');
  const fullNameError = document.getElementById('fullname-error');
  const resultSection = document.getElementById('result-section');
  const resultContainer = document.getElementById('result-container');
  const noticeSection = document.getElementById('notice-section');
  const statProgramCount = document.getElementById('stat-program-count');

  // Navigation & UI enhancement references
  const navToggle = document.getElementById('nav-toggle');
  const primaryNav = document.getElementById('primary-nav');
  const navLinks = Array.from(document.querySelectorAll('.nav-link'));

  // State Machine: idle -> validating -> loading -> success | empty | multi | error
  const state = {
    uiState: 'idle',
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

  function cleanInputName(raw) {
    return String(raw || '').normalize('NFC').trim().replace(/\s+/g, ' ');
  }

  function updateStatProgramCount(value) {
    if (statProgramCount) {
      statProgramCount.textContent = value;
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
    const hasProgram = Boolean(programSelect.value);
    const cleaned = cleanInputName(fullNameInput.value);
    const hasValidName = cleaned.length >= MIN_NAME_LEN && cleaned.length <= MAX_NAME_LEN;
    const isRateLocked = Date.now() < state.retryLockedUntil;
    const isLoading = state.uiState === 'loading';

    searchBtn.disabled = !state.programsLoaded || !hasProgram || !hasValidName || isLoading || isRateLocked;
    searchBtn.classList.toggle('is-loading', isLoading);
    searchBtnLabel.textContent = isLoading ? 'ĐANG TRA CỨU...' : 'TRA CỨU';
  }

  function validateInputs(showMessages) {
    let valid = true;
    if (!programSelect.value) {
      valid = false;
      if (showMessages) {
        setFieldError(programSelect, programError, 'Vui lòng chọn chương trình cần tra cứu.');
      }
    } else {
      setFieldError(programSelect, programError, '');
    }

    const cleaned = cleanInputName(fullNameInput.value);
    if (!cleaned) {
      valid = false;
      if (showMessages) {
        setFieldError(fullNameInput, fullNameError, 'Vui lòng nhập họ và tên.');
      }
    } else if (cleaned.length < MIN_NAME_LEN || cleaned.length > MAX_NAME_LEN) {
      valid = false;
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

    return valid;
  }

  function showNotice(visible) {
    noticeSection.hidden = !visible;
  }

  function focusResults() {
    resultSection.hidden = false;
    resultSection.focus({ preventScroll: false });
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
    const safeViewUrl = escapeHtml(item.webViewLink);
    const safeDownloadUrl = escapeHtml(item.downloadUrl);
    const subfolderHtml = item.subfolderPath
      ? `<span class="meta-pill">Thư mục: ${escapeHtml(item.subfolderPath)}</span>`
      : '';
    const nearNoteHtml =
      item.matchLevel === 3
        ? '<span class="meta-note">Khớp gần đúng — vui lòng đối chiếu tên tệp</span>'
        : item.matchLevel === 4
          ? '<span class="meta-note">Gợi ý gần đúng — cần kiểm tra kỹ</span>'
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
            <h3 class="cert-recipient">
              <a
                href="${safeViewUrl}"
                target="_blank"
                rel="noopener noreferrer"
                class="cert-stretched-link"
              >${safeRecipient}</a>
            </h3>
            <p class="cert-program">${safeProgram}</p>
            <div class="cert-meta">
              <span class="meta-pill">${safeFormat}</span>
              <span>Tệp: ${safeFileName}</span>
              ${subfolderHtml}
              ${nearNoteHtml}
            </div>
          </div>
        </div>
        <div class="cert-actions">
          <a
            href="${safeViewUrl}"
            target="_blank"
            rel="noopener noreferrer"
            class="btn-card-view"
          >XEM GIẤY CHỨNG NHẬN</a>
          <a
            href="${safeDownloadUrl}"
            target="_blank"
            rel="noopener noreferrer"
            class="btn-card-download"
          >TẢI GIẤY CHỨNG NHẬN</a>
        </div>
      </article>
    `;
  }

  function renderSuccess(data, enteredName) {
    state.uiState = 'success';
    const item = data.matches[0];
    const programName = data.program ? data.program.name : '';
    const nearNotice = data.nearExactNotice
      ? '<p class="status-desc" style="margin-top:6px;"><strong>Lưu ý:</strong> Kết quả khớp gần đúng theo tên tệp — vui lòng đối chiếu kỹ trước khi tải xuống.</p>'
      : '';

    resultContainer.innerHTML = `
      <div class="status-banner status-banner--success" role="status">
        <div>
          <span class="status-badge">TRA CỨU THÀNH CÔNG!</span>
          <h2 class="status-title">TRA CỨU THÀNH CÔNG!</h2>
          <p class="status-desc">Hệ thống đã tìm thấy giấy chứng nhận của bạn.</p>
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
    showNotice(false);
    resultContainer.innerHTML = `
      <div class="status-banner status-banner--empty" role="status">
        <div>
          <h2 class="status-title">KHÔNG TÌM THẤY GIẤY CHỨNG NHẬN</h2>
          <p class="status-desc">
            Hệ thống hiện chưa tìm thấy giấy chứng nhận phù hợp với thông tin bạn cung cấp trong chương trình đã chọn.
          </p>
          <ul class="status-suggestions">
            <li>Kiểm tra lại họ và tên (thử nhập đầy đủ có dấu tiếng Việt).</li>
            <li>Kiểm tra chương trình đã lựa chọn.</li>
            <li>Thử nhập lại thông tin và thực hiện tra cứu.</li>
          </ul>
        </div>
      </div>
    `;
    focusResults();
  }

  function renderMulti(data) {
    state.uiState = 'multi';
    const programName = data.program ? data.program.name : '';
    const cardsHtml = data.matches
      .map((item) => buildResultCardHtml(item, programName, item.name.replace(/\.(pdf|png|jpe?g)$/i, '')))
      .join('');

    const title = data.isFuzzyOnly
      ? 'TÌM THẤY KẾT QUẢ GẦN ĐÚNG — VUI LÒNG ĐỐI CHIẾU'
      : `TÌM THẤY ${data.totalMatches} KẾT QUẢ PHÙ HỢP TRONG CHƯƠNG TRÌNH`;

    const verifyNote = data.needsOrganizerVerification
      ? '<p class="status-desc" style="margin-top:6px;"><strong>Khuyến nghị:</strong> Nếu không đủ thông tin phân biệt giữa các tệp trùng tên, vui lòng liên hệ Ban Tổ chức (Hotline bên dưới) để xác minh chính xác.</p>'
      : '';

    const truncateNote = data.truncated
      ? `<p class="status-desc" style="margin-top:6px;">Hiển thị tối đa ${data.maxResults} kết quả phù hợp nhất. Vui lòng nhập đầy đủ họ và tên chính xác hơn để thu hẹp danh sách.</p>`
      : '';

    resultContainer.innerHTML = `
      <div class="status-banner status-banner--warn" role="status">
        <div>
          <h2 class="status-title">${escapeHtml(title)}</h2>
          <p class="status-desc">
            Hệ thống không tự động chọn tệp khi có nhiều kết quả. Vui lòng kiểm tra kỹ tên tệp và mở đúng giấy chứng nhận của bạn.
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
        if (countdownEl) countdownEl.textContent = 'Bạn có thể thử lại ngay bây giờ.';
        updateSearchButtonState();
      } else {
        if (retryBtn) retryBtn.disabled = true;
        if (countdownEl) countdownEl.textContent = `Vui lòng thử lại sau ${left} giây.`;
      }
    };
    tick();
    state.retryTimerId = setInterval(tick, 1000);
  }

  function renderError(errObj, { onRetry, showRefreshPrograms = false } = {}) {
    state.uiState = 'error';
    showNotice(false);
    const title = errObj.title || 'KHÔNG THỂ KẾT NỐI ĐẾN HỆ THỐNG DỮ LIỆU';
    const message = errObj.message || 'Hệ thống đang gặp sự cố khi truy xuất dữ liệu. Vui lòng thử lại sau.';
    const hint = errObj.actionHint ? `<p class="status-desc" style="margin-top:6px;">${escapeHtml(errObj.actionHint)}</p>` : '';
    const countdownHtml = errObj.retryAfterSec
      ? `<p id="retry-countdown" class="status-desc" style="margin-top:6px;font-weight:600;"></p>`
      : '';

    const retryBtnHtml =
      errObj.retryable !== false && typeof onRetry === 'function'
        ? '<button type="button" id="retry-action-btn" class="btn-secondary">THỬ LẠI</button>'
        : '';
    const refreshBtnHtml = showRefreshPrograms
      ? '<button type="button" id="error-refresh-programs-btn" class="btn-secondary">LÀM MỚI DANH SÁCH CHƯƠNG TRÌNH</button>'
      : '';

    resultContainer.innerHTML = `
      <div class="status-banner status-banner--error" role="alert">
        <div>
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

  async function loadPrograms({ forceRefresh = false } = {}) {
    if (state.activeProgramsController) {
      state.activeProgramsController.abort();
    }
    const controller = new AbortController();
    state.activeProgramsController = controller;

    const prevSelected = programSelect.value;
    state.programsLoaded = false;
    programSelect.disabled = true;
    refreshBtn.disabled = true;
    refreshBtn.classList.add('is-spinning');
    programStatusText.textContent = 'Đang tải danh sách chương trình từ Google Drive...';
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
      const res = await fetch(url, fetchOpts);

      const payload = await res.json().catch(() => null);
      if (!res.ok || !payload || payload.status === 'error') {
        const err = (payload && payload.error) || {
          code: 'E_PROGRAM_LIST_FAILED',
          title: 'KHÔNG THỂ TẢI DANH SÁCH CHƯƠNG TRÌNH',
          message: 'Hệ thống đang gặp sự cố khi đọc danh sách chương trình từ Google Drive.',
          retryable: true,
        };
        programSelect.innerHTML = '<option value="">Không thể tải danh sách chương trình</option>';
        programStatusText.textContent = err.title;
        updateStatProgramCount('—');
        renderError(err, { onRetry: () => loadPrograms({ forceRefresh: true }) });
        return;
      }

      const list = Array.isArray(payload.programs) ? payload.programs : [];
      state.programs = list;

      if (list.length === 0) {
        programSelect.innerHTML = '<option value="">Chưa có chương trình khả dụng</option>';
        programSelect.disabled = true;
        state.programsLoaded = false;
        programStatusText.textContent = 'Chưa có chương trình khả dụng trong thư mục Google Drive.';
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
      }
      programSelect.disabled = false;
      state.programsLoaded = true;
      programStatusText.textContent = `Đã đồng bộ ${list.length} chương trình từ Google Drive.`;
      updateStatProgramCount(String(list.length));
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      updateStatProgramCount('—');
      if (err && err.isMissingGasConfig) {
        programSelect.innerHTML = '<option value="">Hệ thống đang cần cấu hình URL Apps Script</option>';
        programStatusText.textContent = 'Chưa cấu hình gasUrl trong public/config.js.';
        renderError({
          code: 'E_CONFIG',
          title: 'HỆ THỐNG ĐANG CẦN CẤU HÌNH',
          message: 'Chưa điền URL Web App Google Apps Script (/exec) trong tệp public/config.js.',
          retryable: false,
        });
        return;
      }
      programSelect.innerHTML = '<option value="">Không thể kết nối máy chủ</option>';
      programStatusText.textContent = 'Không thể kết nối đến hệ thống dữ liệu.';
      renderError(
        {
          code: 'E_NETWORK',
          title: 'KHÔNG THỂ KẾT NỐI ĐẾN HỆ THỐNG DỮ LIỆU',
          message: 'Hệ thống đang gặp sự cố khi truy xuất dữ liệu. Vui lòng thử lại sau.',
          retryable: true,
        },
        { onRetry: () => loadPrograms({ forceRefresh: true }) }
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

    state.uiState = 'loading';
    updateSearchButtonState();
    renderLoadingSkeleton();

    try {
      let res;
      if (BACKEND_MODE === 'gas') {
        res = await fetch(GAS_URL, {
          method: 'POST',
          redirect: 'follow',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify({ programId, fullName, sessionId: SESSION_ID }),
          signal: controller.signal,
        });
      } else {
        res = await fetch(`${API_BASE}/api/search`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            'X-Session-Id': SESSION_ID,
          },
          body: JSON.stringify({ programId, fullName }),
          signal: controller.signal,
        });
      }

      const payload = await res.json().catch(() => null);
      const retryAfterHeader = res.headers.get('Retry-After');

      if (!res.ok || !payload || payload.status === 'error') {
        const err = (payload && payload.error) || {
          code: 'E_NETWORK',
          title: 'KHÔNG THỂ KẾT NỐI ĐẾN HỆ THỐNG DỮ LIỆU',
          message: 'Hệ thống đang gặp sự cố khi truy xuất dữ liệu. Vui lòng thử lại sau.',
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
      if (err && err.name === 'AbortError') return;
      renderError(
        {
          code: 'E_NETWORK',
          title: 'KHÔNG THỂ KẾT NỐI ĐẾN HỆ THỐNG DỮ LIỆU',
          message: 'Hệ thống đang gặp sự cố khi truy xuất dữ liệu. Vui lòng thử lại sau.',
          retryable: true,
        },
        { onRetry: () => performSearch() }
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

  // Mobile Navigation Drawer & Active Link Feedback
  function initNavigation() {
    if (navToggle && primaryNav) {
      const closeMenu = () => {
        primaryNav.classList.remove('is-open');
        navToggle.setAttribute('aria-expanded', 'false');
        navToggle.setAttribute('aria-label', 'Mở menu điều hướng');
      };

      navToggle.addEventListener('click', () => {
        const willOpen = !primaryNav.classList.contains('is-open');
        primaryNav.classList.toggle('is-open', willOpen);
        navToggle.setAttribute('aria-expanded', String(willOpen));
        navToggle.setAttribute('aria-label', willOpen ? 'Đóng menu điều hướng' : 'Mở menu điều hướng');
      });

      primaryNav.addEventListener('click', (e) => {
        if (e.target.closest('a')) {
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

    if (navLinks.length > 0 && 'IntersectionObserver' in window) {
      const sectionIds = navLinks
        .map((link) => link.getAttribute('href'))
        .filter((href) => href && href.startsWith('#'));

      const setActiveLink = (hash) => {
        navLinks.forEach((link) => {
          link.classList.toggle('is-active', link.getAttribute('href') === hash);
        });
      };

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
        { rootMargin: '-25% 0px -60% 0px', threshold: 0.05 }
      );

      sectionIds.forEach((hash) => {
        const target = document.querySelector(hash);
        if (target) sectionObserver.observe(target);
      });
    }
  }

  // Subtle Scroll Reveal Animation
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

  // Event bindings
  programSelect.addEventListener('change', () => {
    setFieldError(programSelect, programError, '');
    updateSearchButtonState();
  });

  fullNameInput.addEventListener('input', () => {
    setFieldError(fullNameInput, fullNameError, '');
    updateSearchButtonState();
  });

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

  // Initialize UI enhancements and initial program sync
  initNavigation();
  initScrollReveal();
  loadPrograms({ forceRefresh: false });
})();
