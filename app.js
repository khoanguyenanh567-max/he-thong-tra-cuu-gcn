(function () {
  'use strict';

  /**
   * Cấu hình kết nối runtime (không lưu khóa truy cập hay thông tin bảo mật).
   */
  const CFG = window.APP_CONFIG || {};
  const BACKEND_MODE = CFG.mode === 'gas' || (CFG.gasUrl && !CFG.apiBaseUrl) ? 'gas' : 'node';
  const API_BASE = CFG.apiBaseUrl || '';
  const GAS_URL = (CFG.gasUrl || '').trim();
  const MIN_NAME_LEN = 2;
  const MAX_NAME_LEN = 100;
  const FETCH_TIMEOUT_MS = 25000;
  const LAST_PROGRAM_KEY = 'gcn_last_program_id';

  // Mã phiên tạm thời phục vụ giới hạn tần suất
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
  const programError = document.getElementById('program-error');
  const fullNameError = document.getElementById('fullname-error');
  const resultSection = document.getElementById('result-section');
  const resultContainer = document.getElementById('result-container');
  const noticeSection = document.getElementById('notice-section');

  // In-app browser banner
  const inAppBanner = document.getElementById('inapp-browser-banner');
  const dismissInAppBanner = document.getElementById('dismiss-inapp-banner');

  // Statistics references
  const statPrograms = document.getElementById('stat-programs');
  const statSynced = document.getElementById('stat-synced');
  const statStatus = document.getElementById('stat-status');
  const statStatusDot = document.getElementById('stat-status-dot');

  // Navigation & utility references
  const navToggle = document.getElementById('nav-toggle');
  const primaryNav = document.getElementById('primary-nav');
  const navLinks = Array.from(document.querySelectorAll('.nav-link'));
  const focusSearchLinks = Array.from(document.querySelectorAll('.js-focus-search'));
  const copyHotlineBtn = document.getElementById('copy-hotline-btn');
  const backToTopBtn = document.getElementById('back-to-top-btn');

  // Pop-up Modal & Toast references
  const resultModal = document.getElementById('result-modal');
  const resultModalIcon = document.getElementById('result-modal-icon');
  const resultModalTitle = document.getElementById('result-modal-title');
  const resultModalDesc = document.getElementById('result-modal-desc');
  const resultModalExtra = document.getElementById('result-modal-extra');
  const resultModalActions = document.getElementById('result-modal-actions');

  const guideModal = document.getElementById('guide-modal');
  const guideModalConfirm = document.getElementById('guide-modal-confirm');
  const mobileGuideTriggers = Array.from(document.querySelectorAll('.js-open-mobile-guide'));

  const toastNotice = document.getElementById('toast-notice');
  const toastText = document.getElementById('toast-text');

  // Biểu tượng SVG cho Pop-up kết quả
  const MODAL_ICONS = {
    success: `
      <svg class="icon" viewBox="0 0 24 24">
        <circle cx="12" cy="12" r="9" />
        <path d="M8.5 12.5l2.5 2.5 4.5-5" />
      </svg>
    `,
    multi: `
      <svg class="icon" viewBox="0 0 24 24">
        <path d="M16 3H5a2 2 0 00-2 2v11" />
        <rect x="7" y="7" width="14" height="14" rx="2" />
        <path d="M11 12h6M11 16h4" />
      </svg>
    `,
    empty: `
      <svg class="icon" viewBox="0 0 24 24">
        <circle cx="11" cy="11" r="7" />
        <path d="M21 21l-4.35-4.35" />
        <path d="M8.5 8.5l5 5M13.5 8.5l-5 5" />
      </svg>
    `,
    error: `
      <svg class="icon" viewBox="0 0 24 24">
        <circle cx="12" cy="12" r="9" />
        <line x1="12" y1="8" x2="12" y2="12" />
        <line x1="12" y1="16" x2="12.01" y2="16" />
      </svg>
    `,
  };

  // Trạng thái ứng dụng
  const state = {
    uiState: 'idle',
    lastSearchedProgramId: '',
    programsLoaded: false,
    programs: [],
    activeSearchController: null,
    activeProgramsController: null,
    retryTimerId: null,
    retryLockedUntil: 0,
    activeModal: null,
    previousFocusEl: null,
    onResultModalClose: null,
    modalCloseTimers: new WeakMap(),
    toastTimerId: null,
    toastHideTimerId: null,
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

  function hasLetters(str) {
    try {
      return /\p{L}/u.test(str);
    } catch {
      return /[a-zA-Z\u00C0-\u1EF9]/.test(str);
    }
  }

  function stripVietnamese(str) {
    return String(str || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/g, 'd')
      .replace(/Đ/g, 'D')
      .toLowerCase();
  }

  function formatSyncedTime(isoString) {
    if (!isoString) return 'Vừa cập nhật';
    const date = new Date(isoString);
    if (Number.isNaN(date.getTime())) return 'Vừa cập nhật';
    try {
      return new Intl.DateTimeFormat('vi-VN', {
        hour: '2-digit',
        minute: '2-digit',
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
      }).format(date);
    } catch {
      return date.toLocaleString('vi-VN');
    }
  }

  function updateSystemStats({ programCount, syncedAt, statusType, statusText }) {
    if (statPrograms && programCount !== undefined) {
      statPrograms.textContent = programCount;
    }
    if (statSynced && syncedAt !== undefined) {
      statSynced.textContent = syncedAt;
    }
    if (statStatus && statusText) {
      statStatus.textContent = statusText;
    }
    if (statStatusDot && statusType) {
      statStatusDot.className = `status-dot status-dot--${statusType}`;
    }
  }

  function showToast(message) {
    if (!toastNotice || !toastText) return;
    clearTimeout(state.toastTimerId);
    clearTimeout(state.toastHideTimerId);
    toastText.textContent = message;
    toastNotice.hidden = false;
    requestAnimationFrame(() => {
      toastNotice.classList.add('is-visible');
    });
    state.toastTimerId = setTimeout(() => {
      toastNotice.classList.remove('is-visible');
      state.toastHideTimerId = setTimeout(() => {
        if (!toastNotice.classList.contains('is-visible')) {
          toastNotice.hidden = true;
        }
      }, 240);
    }, 2800);
  }

  function updateClearNameButton() {
    if (clearNameBtn) {
      clearNameBtn.hidden = fullNameInput.value.length === 0;
    }
  }

  function setFieldError(el, errorEl, message) {
    if (message) {
      el.classList.add('is-invalid');
      el.classList.remove('is-valid');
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

  function updateFieldValidHighlight(el, isValid) {
    if (!el.classList.contains('is-invalid')) {
      el.classList.toggle('is-valid', Boolean(isValid));
    }
  }

  function updateSearchButtonState() {
    const leftSec = Math.ceil((state.retryLockedUntil - Date.now()) / 1000);
    const isRateLocked = leftSec > 0;
    const isLoading = state.uiState === 'loading';

    searchBtn.disabled = !state.programsLoaded || isLoading || isRateLocked;
    searchBtn.classList.toggle('is-loading', isLoading);
    form.setAttribute('aria-busy', String(isLoading));

    if (isLoading) {
      searchBtnLabel.textContent = 'Đang tra cứu...';
    } else if (isRateLocked) {
      searchBtnLabel.textContent = `Chờ ${leftSec} giây...`;
    } else {
      searchBtnLabel.textContent = 'Tra cứu';
    }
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
      updateFieldValidHighlight(programSelect, true);
    }

    const cleaned = cleanInputName(fullNameInput.value);
    if (!cleaned) {
      firstInvalidEl = firstInvalidEl || fullNameInput;
      if (showMessages) {
        setFieldError(fullNameInput, fullNameError, 'Vui lòng nhập đầy đủ họ và tên.');
      }
    } else if (cleaned.length < MIN_NAME_LEN || cleaned.length > MAX_NAME_LEN || !hasLetters(cleaned)) {
      firstInvalidEl = firstInvalidEl || fullNameInput;
      if (showMessages) {
        setFieldError(
          fullNameInput,
          fullNameError,
          `Họ và tên cần có chữ cái và độ dài từ ${MIN_NAME_LEN} đến ${MAX_NAME_LEN} ký tự.`
        );
      }
    } else {
      setFieldError(fullNameInput, fullNameError, '');
      updateFieldValidHighlight(fullNameInput, true);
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
    state.lastSearchedProgramId = '';
  }

  function scrollToResults() {
    if (resultSection.hidden) return;
    const prefersReduced =
      window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    resultSection.scrollIntoView({
      behavior: prefersReduced ? 'auto' : 'smooth',
      block: 'start',
    });
    resultSection.focus({ preventScroll: true });
  }

  async function fetchJsonWithTimeout(url, options, externalController) {
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      externalController.abort();
    }, FETCH_TIMEOUT_MS);

    try {
      const res = await fetch(url, options);
      const rawText = await res.text();
      let payload = null;
      if (rawText) {
        try {
          payload = JSON.parse(rawText);
        } catch {
          payload = null;
        }
      }
      return { res, payload };
    } catch (err) {
      if (timedOut) {
        throw Object.assign(new Error('Request timeout'), { isTimeout: true });
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  // ========================================================================
  // QUẢN LÝ POP-UP MODAL & FOCUS TRAP
  // ========================================================================

  function getFocusableElements(container) {
    return Array.from(
      container.querySelectorAll(
        'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'
      )
    );
  }

  function cancelPendingModalClose(modalEl) {
    const existingTimer = state.modalCloseTimers.get(modalEl);
    if (existingTimer) {
      clearTimeout(existingTimer);
      state.modalCloseTimers.delete(modalEl);
    }
  }

  function forceHideModalImmediate(modalEl) {
    if (!modalEl) return;
    cancelPendingModalClose(modalEl);
    modalEl.classList.remove('is-open');
    modalEl.hidden = true;
    if (modalEl === resultModal) {
      state.onResultModalClose = null;
    }
    if (state.activeModal === modalEl) {
      state.activeModal = null;
    }
  }

  function openModalElement(modalEl, focusTarget) {
    if (!modalEl) return;

    if (state.activeModal && state.activeModal !== modalEl) {
      forceHideModalImmediate(state.activeModal);
    }
    cancelPendingModalClose(modalEl);

    if (!state.previousFocusEl || !document.contains(state.previousFocusEl)) {
      state.previousFocusEl = document.activeElement;
    }
    state.activeModal = modalEl;
    modalEl.hidden = false;
    document.body.classList.add('modal-open');

    requestAnimationFrame(() => {
      if (state.activeModal !== modalEl || modalEl.hidden) return;
      modalEl.classList.add('is-open');
      if (focusTarget && typeof focusTarget.focus === 'function') {
        focusTarget.focus();
      }
    });
  }

  function closeModalElement(modalEl, runCallback, overrideCallback) {
    if (!modalEl || modalEl.hidden) return;
    if (state.modalCloseTimers.has(modalEl)) return;

    modalEl.classList.remove('is-open');
    const cb =
      typeof overrideCallback === 'function'
        ? overrideCallback
        : modalEl === resultModal && runCallback
          ? state.onResultModalClose
          : null;
    const prevFocus = state.previousFocusEl;

    if (modalEl === resultModal) {
      state.onResultModalClose = null;
    }
    if (state.activeModal === modalEl) {
      state.activeModal = null;
      state.previousFocusEl = null;
      document.body.classList.remove('modal-open');
    }

    const timerId = setTimeout(() => {
      state.modalCloseTimers.delete(modalEl);
      if (state.activeModal === modalEl) return;
      modalEl.hidden = true;
      if (typeof cb === 'function') {
        cb();
      } else if (
        !state.activeModal &&
        prevFocus &&
        document.contains(prevFocus) &&
        typeof prevFocus.focus === 'function'
      ) {
        prevFocus.focus({ preventScroll: true });
      }
    }, 210);

    state.modalCloseTimers.set(modalEl, timerId);
  }

  function showResultPopup({
    variant = 'success',
    iconType = 'success',
    title = '',
    description = '',
    extraHtml = '',
    secondaryAction = null,
    onConfirm = null,
  }) {
    if (!resultModal) return;

    resultModalIcon.className = `modal-icon-halo modal-icon-halo--${variant}`;
    resultModalIcon.innerHTML = MODAL_ICONS[iconType] || MODAL_ICONS.success;
    resultModalTitle.textContent = title;
    resultModalDesc.textContent = description;

    if (extraHtml) {
      resultModalExtra.innerHTML = extraHtml;
      resultModalExtra.hidden = false;
    } else {
      resultModalExtra.innerHTML = '';
      resultModalExtra.hidden = true;
    }

    resultModalActions.innerHTML = '';

    if (secondaryAction && typeof secondaryAction.onClick === 'function') {
      const secBtn = document.createElement('button');
      secBtn.type = 'button';
      secBtn.className = 'btn-modal-secondary';
      if (secondaryAction.id) secBtn.id = secondaryAction.id;
      secBtn.textContent = secondaryAction.label;
      secBtn.addEventListener('click', () => {
        closeModalElement(resultModal, false, secondaryAction.onClick);
      });
      resultModalActions.appendChild(secBtn);
    }

    const confirmBtn = document.createElement('button');
    confirmBtn.type = 'button';
    confirmBtn.id = 'result-modal-confirm';
    confirmBtn.className = 'btn-modal-confirm';
    confirmBtn.textContent = 'Xác nhận';
    confirmBtn.addEventListener('click', () => {
      closeModalElement(resultModal, true);
    });
    resultModalActions.appendChild(confirmBtn);

    state.onResultModalClose = onConfirm;
    openModalElement(resultModal, confirmBtn);
  }

  // ========================================================================
  // HIỂN THỊ KẾT QUẢ TRA CỨU
  // ========================================================================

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
    const searchableText = escapeHtml(
      stripVietnamese(`${displayName || ''} ${item.name || ''} ${item.subfolderPath || ''}`)
    );

    const subfolderHtml = item.subfolderPath
      ? `<span class="meta-pill meta-pill--subtle">${escapeHtml(item.subfolderPath)}</span>`
      : '';

    const recipientHeadingHtml = hasViewUrl
      ? `<a href="${safeViewUrl}" target="_blank" rel="noopener noreferrer" class="cert-stretched-link">${safeRecipient}</a>`
      : safeRecipient;

    const viewBtnHtml = hasViewUrl
      ? `<a href="${safeViewUrl}" target="_blank" rel="noopener noreferrer" class="btn-card-view">
          <svg class="icon" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z" />
            <circle cx="12" cy="12" r="3" />
          </svg>
          <span>Xem giấy chứng nhận</span>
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
      <article class="result-card" data-search-key="${searchableText}">
        <div class="result-card-main">
          <div class="cert-icon-box" aria-hidden="true">
            <svg class="icon" viewBox="0 0 24 24">
              <circle cx="12" cy="8" r="6" />
              <path d="M15.477 12.89L17 22l-5-3-5 3 1.523-9.11" />
            </svg>
          </div>
          <div class="cert-info">
            <h3 class="cert-recipient">${recipientHeadingHtml}</h3>
            <p class="cert-program">${safeProgram}</p>
            <div class="cert-meta">
              <span class="meta-pill">Định dạng ${safeFormat}</span>
              ${subfolderHtml}
              <span class="cert-filename">Tên tệp: ${safeFileName}</span>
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

  function bindResultToolbarEvents() {
    const clearBtn = document.getElementById('result-clear-btn');
    if (clearBtn) {
      clearBtn.addEventListener('click', () => {
        clearResults();
        state.uiState = 'idle';
        fullNameInput.focus();
        fullNameInput.select();
      });
    }

    const filterInput = document.getElementById('result-filter-input');
    const listGrid = document.getElementById('result-list-grid');
    const emptyFilterEl = document.getElementById('result-filter-empty');
    if (filterInput && listGrid) {
      filterInput.addEventListener('input', () => {
        const keyword = stripVietnamese(filterInput.value.trim());
        const cards = Array.from(listGrid.querySelectorAll('.result-card'));
        let visibleCount = 0;
        cards.forEach((card) => {
          const hay = card.getAttribute('data-search-key') || '';
          const matched = !keyword || hay.includes(keyword);
          card.hidden = !matched;
          if (matched) visibleCount++;
        });
        if (emptyFilterEl) {
          emptyFilterEl.hidden = visibleCount > 0;
        }
      });
    }
  }

  function buildResultToolbarHtml({ countLabel, showFilter }) {
    const filterHtml = showFilter
      ? `<div class="result-filter-wrap">
          <svg class="icon" viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="11" cy="11" r="7" />
            <path d="M21 21l-4.35-4.35" />
          </svg>
          <input
            type="search"
            id="result-filter-input"
            class="result-filter-input"
            placeholder="Lọc nhanh theo tên tệp hoặc thư mục..."
            aria-label="Lọc nhanh trong danh sách kết quả"
          />
        </div>`
      : '';

    return `
      <div class="result-toolbar">
        <div class="result-toolbar-meta">
          <span class="result-count-badge">
            <svg class="icon" viewBox="0 0 24 24" aria-hidden="true">
              <circle cx="12" cy="12" r="9" />
              <path d="M8.5 12.5l2.5 2.5 4.5-5" />
            </svg>
            <span>${escapeHtml(countLabel)}</span>
          </span>
        </div>
        <div class="result-toolbar-actions">
          ${filterHtml}
          <button type="button" id="result-clear-btn" class="btn-result-reset">
            <span>Tra cứu mới</span>
          </button>
        </div>
      </div>
    `;
  }

  function buildVerifyNoticeHtml(data) {
    if (!data.nearExactNotice && !data.isFuzzyOnly) return '';
    const message = data.isFuzzyOnly
      ? 'Kết quả bên dưới được đối chiếu gần đúng theo họ và tên đã nhập. Vui lòng mở xem trực tiếp để kiểm tra chính xác thông tin trước khi tải xuống.'
      : 'Hệ thống tìm thấy tệp khớp gần đúng với từ khóa của bạn. Vui lòng kiểm tra kỹ họ và tên trên giấy chứng nhận trước khi tải xuống.';

    return `
      <div class="result-verify-banner" role="note">
        <svg class="icon" viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="12" cy="12" r="9" />
          <line x1="12" y1="8" x2="12" y2="12" />
          <line x1="12" y1="16" x2="12.01" y2="16" />
        </svg>
        <span>${escapeHtml(message)}</span>
      </div>
    `;
  }

  function renderSuccess(data, enteredName) {
    if (!data || !Array.isArray(data.matches) || data.matches.length === 0) {
      renderEmpty();
      return;
    }

    state.uiState = 'success';
    const item = data.matches[0];
    const programName = data.program ? data.program.name : '';

    resultContainer.innerHTML = `
      ${buildResultToolbarHtml({ countLabel: 'Tìm thấy 1 giấy chứng nhận', showFilter: false })}
      ${buildVerifyNoticeHtml(data)}
      <div id="result-list-grid" class="result-list">
        ${buildResultCardHtml(item, programName, enteredName)}
      </div>
    `;
    bindResultToolbarEvents();
    resultSection.hidden = false;
    showNotice(true);

    showResultPopup({
      variant: 'success',
      iconType: 'success',
      title: 'Tra cứu thành công',
      description: 'Đã tìm thấy giấy chứng nhận của bạn. Nhấn Xác nhận để xem và tải xuống.',
      onConfirm: scrollToResults,
    });
  }

  function renderMulti(data) {
    if (!data || !Array.isArray(data.matches) || data.matches.length === 0) {
      renderEmpty();
      return;
    }

    state.uiState = 'multi';
    const programName = data.program ? data.program.name : '';
    const cardsHtml = data.matches
      .map((item) =>
        buildResultCardHtml(item, programName, item.name.replace(/\.(pdf|png|jpe?g)$/i, ''))
      )
      .join('');

    const totalMatches = Number(data.totalMatches) || data.matches.length;
    const countLabel = data.truncated
      ? `Hiển thị ${data.matches.length}/${totalMatches} giấy chứng nhận`
      : `Tìm thấy ${totalMatches} giấy chứng nhận`;

    resultContainer.innerHTML = `
      ${buildResultToolbarHtml({ countLabel, showFilter: data.matches.length >= 3 })}
      ${buildVerifyNoticeHtml(data)}
      <div id="result-list-grid" class="result-list">
        ${cardsHtml}
      </div>
      <div id="result-filter-empty" class="result-filter-empty" hidden>
        Không có mục nào khớp với từ khóa lọc hiện tại.
      </div>
    `;
    bindResultToolbarEvents();
    resultSection.hidden = false;
    showNotice(true);

    const extraText = data.truncated
      ? `Đang hiển thị ${data.maxResults || data.matches.length} kết quả tiêu biểu nhất. Bạn có thể nhập đầy đủ họ và tên để thu hẹp danh sách.`
      : '';

    showResultPopup({
      variant: 'info',
      iconType: 'multi',
      title: `Tìm thấy ${totalMatches} giấy chứng nhận`,
      description:
        'Có nhiều giấy chứng nhận trùng khớp với thông tin đã nhập. Vui lòng đối chiếu đúng họ và tên trước khi tải xuống.',
      extraHtml: extraText ? escapeHtml(extraText) : '',
      onConfirm: scrollToResults,
    });
  }

  function renderEmpty() {
    state.uiState = 'empty';
    clearResults();

    showResultPopup({
      variant: 'warn',
      iconType: 'empty',
      title: 'Không tìm thấy giấy chứng nhận',
      description:
        'Chưa tìm thấy giấy chứng nhận phù hợp trong chương trình đã chọn. Vui lòng kiểm tra lại họ và tên hoặc chọn đúng chương trình.',
      onConfirm: () => {
        fullNameInput.focus();
        fullNameInput.select();
      },
    });
  }

  function startRateLimitCountdown(seconds) {
    clearInterval(state.retryTimerId);
    const secs = Math.max(1, Number(seconds) || 15);
    state.retryLockedUntil = Date.now() + secs * 1000;
    updateSearchButtonState();

    const tick = () => {
      const left = Math.ceil((state.retryLockedUntil - Date.now()) / 1000);
      const retryBtn = document.getElementById('modal-retry-btn');
      const countdownEl = document.getElementById('retry-countdown');

      if (left <= 0) {
        clearInterval(state.retryTimerId);
        state.retryTimerId = null;
        state.retryLockedUntil = 0;
        if (retryBtn) retryBtn.disabled = false;
        if (countdownEl) countdownEl.textContent = 'Bạn có thể thực hiện tra cứu lại ngay bây giờ.';
        updateSearchButtonState();
      } else {
        if (retryBtn) retryBtn.disabled = true;
        if (countdownEl) countdownEl.textContent = `Vui lòng thử lại sau ${left} giây.`;
        updateSearchButtonState();
      }
    };

    tick();
    state.retryTimerId = setInterval(tick, 1000);
  }

  function renderError(errObj, { onRetry, showRefreshPrograms = false } = {}) {
    state.uiState = 'error';
    clearResults();

    const title = errObj.title || 'Tra cứu không thành công';
    const message =
      errObj.message || 'Không thể kết nối đến kho dữ liệu lúc này. Vui lòng thử lại sau.';

    const extraParts = [];
    if (errObj.actionHint) extraParts.push(escapeHtml(errObj.actionHint));
    if (errObj.retryAfterSec) {
      extraParts.push('<span id="retry-countdown" style="font-weight:600;"></span>');
    }

    let secondaryAction = null;
    if (showRefreshPrograms) {
      secondaryAction = {
        label: 'Làm mới danh sách',
        onClick: () => loadPrograms({ forceRefresh: true, notifyUser: true }),
      };
    } else if (errObj.retryable !== false && typeof onRetry === 'function') {
      secondaryAction = {
        id: 'modal-retry-btn',
        label: 'Thử lại',
        onClick: onRetry,
      };
    }

    showResultPopup({
      variant: 'error',
      iconType: 'error',
      title,
      description: message,
      extraHtml: extraParts.join('<br />'),
      secondaryAction,
      onConfirm: () => {
        if (!programSelect.disabled) {
          fullNameInput.focus();
        }
      },
    });

    if (errObj.retryAfterSec) {
      startRateLimitCountdown(errObj.retryAfterSec);
    }
  }

  // ========================================================================
  // TẢI DANH SÁCH CHƯƠNG TRÌNH & THỰC HIỆN TRA CỨU
  // ========================================================================

  function getSavedProgramId() {
    try {
      return sessionStorage.getItem(LAST_PROGRAM_KEY) || '';
    } catch {
      return '';
    }
  }

  function saveProgramId(id) {
    try {
      if (id) {
        sessionStorage.setItem(LAST_PROGRAM_KEY, id);
      } else {
        sessionStorage.removeItem(LAST_PROGRAM_KEY);
      }
    } catch {
      // Bỏ qua khi trình duyệt hạn chế lưu trữ phiên
    }
  }

  async function loadPrograms({ forceRefresh = false, notifyUser = false } = {}) {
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
    programSelect.innerHTML = '<option value="">Đang tải danh sách chương trình...</option>';
    updateSystemStats({
      statusType: 'loading',
      statusText: 'Đang đồng bộ',
    });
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
        fetchOpts = {
          method: 'GET',
          headers: { Accept: 'application/json' },
          signal: controller.signal,
        };
      }

      const { res, payload } = await fetchJsonWithTimeout(url, fetchOpts, controller);
      if (state.activeProgramsController !== controller) return;

      if (!res.ok || !payload || payload.status === 'error') {
        const err = (payload && payload.error) || {
          code: 'E_PROGRAM_LIST_FAILED',
          title: 'Không thể tải danh sách chương trình',
          message: 'Không thể đọc danh sách chương trình vào lúc này. Vui lòng thử lại sau.',
          retryable: true,
        };
        programSelect.innerHTML = '<option value="">Không thể tải danh sách chương trình</option>';
        updateSystemStats({
          programCount: '—',
          syncedAt: 'Chưa đồng bộ',
          statusType: 'error',
          statusText: 'Tạm gián đoạn',
        });
        renderError(err, { onRetry: () => loadPrograms({ forceRefresh: true, notifyUser: true }) });
        return;
      }

      const list = Array.isArray(payload.programs) ? payload.programs : [];
      state.programs = list;

      if (list.length === 0) {
        programSelect.innerHTML = '<option value="">Chưa có chương trình khả dụng</option>';
        programSelect.disabled = true;
        state.programsLoaded = false;
        updateSystemStats({
          programCount: '0',
          syncedAt: formatSyncedTime(payload.syncedAt),
          statusType: 'warn',
          statusText: 'Chưa mở chương trình',
        });
        if (notifyUser) showToast('Hiện chưa có chương trình mở tra cứu.');
        return;
      }

      const options = ['<option value="">Chọn chương trình cần tra cứu</option>'];
      for (const p of list) {
        options.push(`<option value="${escapeHtml(p.programId)}">${escapeHtml(p.name)}</option>`);
      }
      programSelect.innerHTML = options.join('');

      if (prevSelected && list.some((p) => p.programId === prevSelected)) {
        programSelect.value = prevSelected;
        updateFieldValidHighlight(programSelect, true);
      } else if (list.length === 1) {
        programSelect.value = list[0].programId;
        saveProgramId(list[0].programId);
        updateFieldValidHighlight(programSelect, true);
      }

      programSelect.disabled = false;
      state.programsLoaded = true;
      updateSystemStats({
        programCount: String(payload.totalPrograms || list.length),
        syncedAt: formatSyncedTime(payload.syncedAt),
        statusType: 'ready',
        statusText: 'Sẵn sàng tra cứu',
      });

      if (notifyUser) {
        if (payload.cacheStatus === 'COOLDOWN_HIT') {
          showToast('Danh sách vừa được cập nhật cách đây ít giây.');
        } else {
          showToast('Đã cập nhật danh sách chương trình mới nhất.');
        }
      }
    } catch (err) {
      if (state.activeProgramsController !== controller) return;
      if (err && err.name === 'AbortError' && !err.isTimeout) return;

      updateSystemStats({
        programCount: '—',
        syncedAt: 'Chưa đồng bộ',
        statusType: 'error',
        statusText: 'Tạm gián đoạn',
      });

      if (err && err.isMissingGasConfig) {
        programSelect.innerHTML = '<option value="">Chưa cấu hình kết nối dữ liệu</option>';
        renderError({
          code: 'E_CONFIG',
          title: 'Chưa hoàn tất cấu hình',
          message: 'Chưa thiết lập đường dẫn kết nối dữ liệu cho trang tra cứu.',
          retryable: false,
        });
        return;
      }

      const timeoutErr = err && err.isTimeout;
      programSelect.innerHTML = '<option value="">Không thể tải danh sách chương trình</option>';
      renderError(
        {
          code: timeoutErr ? 'E_TIMEOUT' : 'E_NETWORK',
          title: timeoutErr ? 'Kết nối quá thời gian chờ' : 'Không thể kết nối dữ liệu',
          message: timeoutErr
            ? 'Thời gian phản hồi lâu hơn bình thường. Vui lòng kiểm tra kết nối mạng và thử lại.'
            : 'Không thể kết nối đến kho dữ liệu lúc này. Vui lòng thử lại sau.',
          retryable: true,
        },
        { onRetry: () => loadPrograms({ forceRefresh: true, notifyUser: true }) }
      );
    } finally {
      if (state.activeProgramsController === controller) {
        state.activeProgramsController = null;
        refreshBtn.disabled = false;
        refreshBtn.classList.remove('is-spinning');
        updateSearchButtonState();
      }
    }
  }

  async function performSearch() {
    if (!state.programsLoaded || state.uiState === 'loading' || Date.now() < state.retryLockedUntil) {
      return;
    }

    if (BACKEND_MODE === 'gas' && !GAS_URL) {
      renderError({
        code: 'E_CONFIG',
        title: 'Chưa hoàn tất cấu hình',
        message: 'Chưa thiết lập đường dẫn kết nối dữ liệu cho trang tra cứu.',
        retryable: false,
      });
      return;
    }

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
      let responseBundle;
      if (BACKEND_MODE === 'gas') {
        responseBundle = await fetchJsonWithTimeout(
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
        responseBundle = await fetchJsonWithTimeout(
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

      if (state.activeSearchController !== controller) return;

      const { res, payload } = responseBundle;
      const retryAfterHeader = res.headers.get('Retry-After');

      if (!res.ok || !payload || payload.status === 'error') {
        const err = (payload && payload.error) || {
          code: 'E_NETWORK',
          title: 'Tra cứu không thành công',
          message: 'Không thể truy xuất dữ liệu lúc này. Vui lòng thử lại sau.',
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
      if (state.activeSearchController !== controller) return;
      if (err && err.name === 'AbortError' && !err.isTimeout) return;
      const timeoutErr = err && err.isTimeout;
      renderError(
        {
          code: timeoutErr ? 'E_TIMEOUT' : 'E_NETWORK',
          title: timeoutErr ? 'Tra cứu quá thời gian chờ' : 'Tra cứu không thành công',
          message: timeoutErr
            ? 'Yêu cầu tra cứu mất nhiều thời gian hơn bình thường. Vui lòng thử lại.'
            : 'Không thể kết nối đến kho dữ liệu lúc này. Vui lòng thử lại sau.',
          retryable: true,
        },
        { onRetry: () => performSearch() }
      );
    } finally {
      if (state.activeSearchController === controller) {
        state.activeSearchController = null;
        if (state.uiState === 'loading') {
          state.uiState = 'idle';
        }
        updateSearchButtonState();
      }
    }
  }

  // ========================================================================
  // ĐIỀU HƯỚNG, POP-UP HƯỚNG DẪN & TIỆN ÍCH
  // ========================================================================

  function initInAppBrowserNotice() {
    if (!inAppBanner) return;
    const ua = navigator.userAgent || '';
    const isInApp = /Zalo|FBAN|FBAV|FB_IAB|Messenger|Instagram|Line|BytedanceWebview|TikTok/i.test(ua);
    if (isInApp) {
      inAppBanner.hidden = false;
    }
    if (dismissInAppBanner) {
      dismissInAppBanner.addEventListener('click', () => {
        inAppBanner.hidden = true;
      });
    }
  }

  function initModals() {
    [resultModal, guideModal].forEach((modalEl) => {
      if (!modalEl) return;
      modalEl.addEventListener('click', (e) => {
        if (e.target === modalEl) {
          closeModalElement(modalEl, true);
        }
      });
    });

    if (guideModal && guideModalConfirm) {
      guideModalConfirm.addEventListener('click', () => {
        closeModalElement(guideModal, false);
      });
    }

    mobileGuideTriggers.forEach((btn) => {
      btn.addEventListener('click', () => {
        openModalElement(guideModal, guideModalConfirm);
      });
    });

    document.addEventListener('keydown', (e) => {
      if (!state.activeModal) return;

      if (e.key === 'Escape') {
        closeModalElement(state.activeModal, true);
        return;
      }

      if (e.key === 'Tab') {
        const focusables = getFocusableElements(state.activeModal);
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
    });
  }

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
        navToggle.setAttribute(
          'aria-label',
          willOpen ? 'Đóng menu điều hướng' : 'Mở menu điều hướng'
        );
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
        if (e.key === 'Escape' && !state.activeModal && primaryNav.classList.contains('is-open')) {
          closeMenu();
          navToggle.focus();
        }
      });
    }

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
        { rootMargin: '-22% 0px -58% 0px', threshold: 0 }
      );

      sectionIds.forEach((hash) => {
        const target = document.querySelector(hash);
        if (target) sectionObserver.observe(target);
      });
    }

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
      { threshold: 0.01, rootMargin: '0px 0px -10px 0px' }
    );

    elements.forEach((el) => observer.observe(el));
  }

  function initCopyHotline() {
    if (!copyHotlineBtn) return;

    copyHotlineBtn.addEventListener('click', async () => {
      const text = copyHotlineBtn.getAttribute('data-copy') || '0775108005';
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
          const copied = document.execCommand('copy');
          document.body.removeChild(temp);
          if (!copied) {
            throw new Error('Copy command rejected');
          }
        }
        showToast('Đã sao chép số điện thoại 0775.108.005.');
      } catch {
        showToast('Số điện thoại hỗ trợ: 0775.108.005.');
      }
    });
  }

  // Gắn sự kiện tương tác
  programSelect.addEventListener('change', () => {
    setFieldError(programSelect, programError, '');
    updateFieldValidHighlight(programSelect, Boolean(programSelect.value));
    saveProgramId(programSelect.value);
    if (state.lastSearchedProgramId && state.lastSearchedProgramId !== programSelect.value) {
      clearResults();
      state.uiState = 'idle';
    }
    updateSearchButtonState();
  });

  fullNameInput.addEventListener('input', () => {
    setFieldError(fullNameInput, fullNameError, '');
    const cleaned = cleanInputName(fullNameInput.value);
    updateFieldValidHighlight(
      fullNameInput,
      cleaned.length >= MIN_NAME_LEN && cleaned.length <= MAX_NAME_LEN && hasLetters(cleaned)
    );
    updateClearNameButton();
    updateSearchButtonState();
  });

  if (clearNameBtn) {
    clearNameBtn.addEventListener('click', () => {
      fullNameInput.value = '';
      setFieldError(fullNameInput, fullNameError, '');
      updateFieldValidHighlight(fullNameInput, false);
      updateClearNameButton();
      fullNameInput.focus();
    });
  }

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    performSearch();
  });

  refreshBtn.addEventListener('click', () => {
    loadPrograms({ forceRefresh: true, notifyUser: true });
  });

  window.addEventListener('beforeunload', () => {
    if (state.activeSearchController) state.activeSearchController.abort();
    if (state.activeProgramsController) state.activeProgramsController.abort();
    clearInterval(state.retryTimerId);
    clearTimeout(state.toastTimerId);
    clearTimeout(state.toastHideTimerId);
  });

  // Khởi chạy
  updateClearNameButton();
  initInAppBrowserNotice();
  initModals();
  initNavigation();
  initScrollReveal();
  initCopyHotline();
  loadPrograms({ forceRefresh: false, notifyUser: false });
})();
