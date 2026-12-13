/**
 * ============================================================================
 * HỆ THỐNG TRA CỨU GIẤY CHỨNG NHẬN ĐIỆN TỬ — GOOGLE APPS SCRIPT BACKEND
 * Đơn vị: Đoàn Thanh niên – Hội Sinh viên Trường Đại học Tây Nguyên
 * Quyền tối thiểu: https://www.googleapis.com/auth/drive.readonly
 * ============================================================================
 */

const GAS_CONFIG = Object.freeze({
  ROOT_FOLDER_ID:
    PropertiesService.getScriptProperties().getProperty('GOOGLE_DRIVE_ROOT_FOLDER_ID') ||
    '13CkvoWWoMWMQMwdvZre3cf16klwHdUpl',
  FUZZY_THRESHOLD: 0.85,
  MAX_RESULTS: 20,
  MIN_NAME_LENGTH: 2,
  MAX_NAME_LENGTH: 100,
  PROGRAMS_CACHE_TTL_SEC: 600,
  FILES_CACHE_TTL_SEC: 420,
  CACHE_VERSION_TTL_SEC: 21600, // 6 giờ (mức tối đa của CacheService)
  REFRESH_COOLDOWN_SEC: 15, // Hạn chế xóa cache liên tục khi nhiều người cùng làm mới
  CACHE_CHUNK_SIZE: 40000, // An toàn dưới ngưỡng 100KB UTF-8 cho tiếng Việt có dấu
  CACHE_MAX_CHUNKS: 40,
  RATE_LIMIT_WINDOW_SEC: 60,
  RATE_LIMIT_MAX_REQ: 25,
  MAX_FOLDER_DEPTH: 5,
  SCAN_TIME_BUDGET_MS: 20000, // Ngưỡng an toàn tránh treo vượt timeout phía trình duyệt
  MAX_INDEXED_FILES: 5000,
  LOCK_TIMEOUT_MS: 8000,
  ALLOWED_MIMES: ['application/pdf', 'image/png', 'image/jpeg'],
});

const ALLOWED_FILES_QUERY_ =
  'trashed = false and (mimeType = "application/pdf" or mimeType = "image/png" or mimeType = "image/jpeg")';

function jsonResponse(payload) {
  return ContentService.createTextOutput(JSON.stringify(payload)).setMimeType(
    ContentService.MimeType.JSON
  );
}

function makeError(code, title, message, retryable, actionHint, retryAfterSec) {
  const errObj = {
    code: code,
    title: title,
    message: message,
    actionHint: actionHint || '',
    retryable: Boolean(retryable),
  };
  if (retryAfterSec && Number(retryAfterSec) > 0) {
    errObj.retryAfterSec = Math.ceil(Number(retryAfterSec));
  }
  return {
    status: 'error',
    error: errObj,
  };
}

function doGet(e) {
  try {
    const params = (e && e.parameter) || {};
    const action = String(params.action || 'programs').toLowerCase();

    if (action === 'health') {
      return jsonResponse(handleHealth_());
    }
    if (action === 'programs') {
      const refresh = params.refresh === '1';
      return jsonResponse(handlePrograms_(refresh));
    }
    return jsonResponse(
      makeError('E_VALIDATION', 'Yêu cầu không hợp lệ', 'Tham số truy vấn không hợp lệ.', false)
    );
  } catch (err) {
    return jsonResponse(
      makeError(
        'E_INTERNAL',
        'Hệ thống tạm thời gián đoạn',
        'Không thể xử lý yêu cầu vào lúc này. Vui lòng thử lại sau.',
        true
      )
    );
  }
}

function doPost(e) {
  let body;
  try {
    const raw = (e && e.postData && e.postData.contents) || '{}';
    body = JSON.parse(raw);
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return jsonResponse(
        makeError(
          'E_VALIDATION',
          'Dữ liệu không hợp lệ',
          'Nội dung yêu cầu không đúng định dạng.',
          false
        )
      );
    }
  } catch (parseErr) {
    return jsonResponse(
      makeError(
        'E_VALIDATION',
        'Dữ liệu không hợp lệ',
        'Không thể đọc dữ liệu yêu cầu.',
        false
      )
    );
  }

  try {
    const rateLimited = checkRateLimit_(body.sessionId);
    if (rateLimited) {
      return jsonResponse(rateLimited);
    }

    return jsonResponse(handleSearch_(body.programId, body.fullName));
  } catch (err) {
    return jsonResponse(
      makeError(
        'E_INTERNAL',
        'Tra cứu không thành công',
        'Hệ thống gặp lỗi tạm thời khi truy xuất dữ liệu. Vui lòng thử lại sau.',
        true
      )
    );
  }
}

// ============================================================================
// CACHE & RATE LIMIT HELPERS
// ============================================================================

function getCacheVersion_(cache) {
  const verKey = 'ver:' + GAS_CONFIG.ROOT_FOLDER_ID;
  try {
    const existing = cache.get(verKey);
    if (existing) return existing;
    const initVer = '1';
    cache.put(verKey, initVer, GAS_CONFIG.CACHE_VERSION_TTL_SEC);
    return initVer;
  } catch (ignore) {
    return '1';
  }
}

function bumpCacheVersionWithCooldown_(cache) {
  const verKey = 'ver:' + GAS_CONFIG.ROOT_FOLDER_ID;
  const cooldownKey = 'ver_cd:' + GAS_CONFIG.ROOT_FOLDER_ID;
  try {
    const inCooldown = cache.get(cooldownKey);
    if (inCooldown) {
      return { ver: getCacheVersion_(cache), refreshed: false };
    }
    const nextVer = String(Date.now());
    cache.put(verKey, nextVer, GAS_CONFIG.CACHE_VERSION_TTL_SEC);
    cache.put(cooldownKey, '1', GAS_CONFIG.REFRESH_COOLDOWN_SEC);
    return { ver: nextVer, refreshed: true };
  } catch (ignore) {
    return { ver: String(Date.now()), refreshed: true };
  }
}

function putChunkedCache_(cache, baseKey, valueStr, ttlSec) {
  try {
    const chunkSize = GAS_CONFIG.CACHE_CHUNK_SIZE;
    const totalChunks = Math.ceil(valueStr.length / chunkSize) || 1;
    if (totalChunks > GAS_CONFIG.CACHE_MAX_CHUNKS) return;

    const entries = {};
    entries[baseKey + ':meta'] = JSON.stringify({ chunks: totalChunks });
    for (let i = 0; i < totalChunks; i++) {
      entries[baseKey + ':c' + i] = valueStr.slice(i * chunkSize, (i + 1) * chunkSize);
    }
    cache.putAll(entries, ttlSec);
  } catch (ignore) {}
}

function getChunkedJson_(cache, baseKey) {
  try {
    const metaRaw = cache.get(baseKey + ':meta');
    if (!metaRaw) return null;
    const meta = JSON.parse(metaRaw);
    const totalChunks = Number(meta && meta.chunks) || 0;
    if (totalChunks <= 0 || totalChunks > GAS_CONFIG.CACHE_MAX_CHUNKS) return null;

    const keys = [];
    for (let i = 0; i < totalChunks; i++) {
      keys.push(baseKey + ':c' + i);
    }
    const map = cache.getAll(keys);
    let combined = '';
    for (let i = 0; i < totalChunks; i++) {
      const part = map[keys[i]];
      if (typeof part !== 'string') return null;
      combined += part;
    }
    return JSON.parse(combined);
  } catch (ignore) {
    return null;
  }
}

function checkRateLimit_(sessionId) {
  const cleanSession = String(sessionId || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .slice(0, 64);
  const isAnon = !cleanSession;
  const bucketId = isAnon ? 'anon' : cleanSession;

  const cache = CacheService.getScriptCache();
  const windowSec = GAS_CONFIG.RATE_LIMIT_WINDOW_SEC;
  const maxReq = isAnon ? GAS_CONFIG.RATE_LIMIT_MAX_REQ * 3 : GAS_CONFIG.RATE_LIMIT_MAX_REQ;
  const nowSec = Math.floor(Date.now() / 1000);
  const bucket = Math.floor(nowSec / windowSec);
  const key = 'rl:' + bucketId + ':' + bucket;

  try {
    const count = Number(cache.get(key) || '0') + 1;
    const retryAfterSec = Math.max(1, (bucket + 1) * windowSec - nowSec);
    cache.put(key, String(count), windowSec + 5);
    if (count > maxReq) {
      return makeError(
        'E_RATE_LIMITED',
        'Thao tác quá nhanh',
        'Bạn đã gửi nhiều yêu cầu tra cứu liên tiếp. Vui lòng chờ một lát trước khi thử lại.',
        true,
        '',
        retryAfterSec
      );
    }
  } catch (ignore) {}
  return null;
}

// ============================================================================
// HANDLERS: HEALTH, PROGRAMS, SEARCH
// ============================================================================

function handleHealth_() {
  const nowIso = new Date().toISOString();
  try {
    const root = DriveApp.getFolderById(GAS_CONFIG.ROOT_FOLDER_ID);
    const accessible = Boolean(root && !root.isTrashed());
    return {
      status: accessible ? 'ready' : 'degraded',
      configured: true,
      authMode: 'gas_oauth_drive_readonly',
      drive: {
        rootAccessible: accessible,
        lastCheckedAt: nowIso,
        errorCode: accessible ? null : 'E_DRIVE_ROOT_NOT_FOUND',
      },
      timestamp: nowIso,
    };
  } catch (err) {
    return {
      status: 'degraded',
      configured: true,
      authMode: 'gas_oauth_drive_readonly',
      drive: {
        rootAccessible: false,
        lastCheckedAt: nowIso,
        errorCode: 'E_DRIVE_ROOT_NO_ACCESS',
      },
      timestamp: nowIso,
    };
  }
}

function handlePrograms_(forceRefresh) {
  const cache = CacheService.getScriptCache();
  let ver = getCacheVersion_(cache);
  let shouldBypassCache = false;

  if (forceRefresh) {
    const bump = bumpCacheVersionWithCooldown_(cache);
    ver = bump.ver;
    shouldBypassCache = bump.refreshed;
  }

  let cacheKey = 'programs:' + ver + ':' + GAS_CONFIG.ROOT_FOLDER_ID;

  if (!shouldBypassCache) {
    const cachedObj = getChunkedJson_(cache, cacheKey);
    if (cachedObj && Array.isArray(cachedObj.programs)) {
      return {
        status: cachedObj.programs.length > 0 ? 'ok' : 'empty',
        errorCode: cachedObj.programs.length > 0 ? null : 'E_PROGRAM_LIST_EMPTY',
        programs: cachedObj.programs,
        totalPrograms: cachedObj.programs.length,
        cacheStatus: forceRefresh ? 'COOLDOWN_HIT' : 'HIT',
        syncedAt: cachedObj.syncedAt || null,
      };
    }
  }

  const lock = LockService.getScriptLock();
  let hasLock = false;
  try {
    hasLock = lock.tryLock(GAS_CONFIG.LOCK_TIMEOUT_MS);
  } catch (ignore) {
    hasLock = false;
  }

  try {
    if (!shouldBypassCache) {
      ver = getCacheVersion_(cache);
      cacheKey = 'programs:' + ver + ':' + GAS_CONFIG.ROOT_FOLDER_ID;
      const rechecked = getChunkedJson_(cache, cacheKey);
      if (rechecked && Array.isArray(rechecked.programs)) {
        return {
          status: rechecked.programs.length > 0 ? 'ok' : 'empty',
          errorCode: rechecked.programs.length > 0 ? null : 'E_PROGRAM_LIST_EMPTY',
          programs: rechecked.programs,
          totalPrograms: rechecked.programs.length,
          cacheStatus: forceRefresh ? 'COOLDOWN_HIT' : 'HIT',
          syncedAt: rechecked.syncedAt || null,
        };
      }
    }

    let root;
    try {
      root = DriveApp.getFolderById(GAS_CONFIG.ROOT_FOLDER_ID);
      if (root.isTrashed()) {
        return makeError(
          'E_DRIVE_ROOT_NOT_FOUND',
          'Không tìm thấy thư mục dữ liệu gốc',
          'Thư mục lưu trữ chương trình hiện không còn khả dụng.',
          false
        );
      }
    } catch (err) {
      return makeError(
        'E_DRIVE_ROOT_NO_ACCESS',
        'Không thể truy cập kho dữ liệu',
        'Hệ thống hiện không có quyền đọc thư mục chương trình.',
        true,
        'Vui lòng thử lại sau hoặc liên hệ Ban Tổ chức để kiểm tra quyền chia sẻ.'
      );
    }

    const programs = [];
    try {
      let folders;
      try {
        folders = root.searchFolders('trashed = false');
      } catch (searchErr) {
        folders = root.getFolders();
      }
      while (folders.hasNext()) {
        const folder = folders.next();
        if (!folder.isTrashed()) {
          programs.push({ programId: folder.getId(), name: folder.getName() });
        }
      }
    } catch (err) {
      return makeError(
        'E_PROGRAM_LIST_FAILED',
        'Không thể tải danh sách chương trình',
        'Quá trình đọc danh mục chương trình bị gián đoạn. Vui lòng thử lại sau.',
        true
      );
    }

    programs.sort(function (a, b) {
      return a.name.localeCompare(b.name, 'vi');
    });

    const syncedAt = new Date().toISOString();
    putChunkedCache_(
      cache,
      cacheKey,
      JSON.stringify({ programs: programs, syncedAt: syncedAt }),
      GAS_CONFIG.PROGRAMS_CACHE_TTL_SEC
    );

    return {
      status: programs.length > 0 ? 'ok' : 'empty',
      errorCode: programs.length > 0 ? null : 'E_PROGRAM_LIST_EMPTY',
      programs: programs,
      totalPrograms: programs.length,
      cacheStatus: forceRefresh ? 'REFRESHED' : 'MISS',
      syncedAt: syncedAt,
    };
  } finally {
    if (hasLock) {
      try {
        lock.releaseLock();
      } catch (ignore) {}
    }
  }
}

function verifyProgramInRoot_(programId) {
  const folder = DriveApp.getFolderById(programId);
  if (folder.isTrashed()) return null;
  const parents = folder.getParents();
  while (parents.hasNext()) {
    if (parents.next().getId() === GAS_CONFIG.ROOT_FOLDER_ID) {
      return { programId: folder.getId(), name: folder.getName(), folder: folder };
    }
  }
  return null;
}

function collectProgramFiles_(folder, relPath, depth, acc, ctx) {
  if (depth > GAS_CONFIG.MAX_FOLDER_DEPTH) return;
  if (ctx.timedOut || acc.length >= GAS_CONFIG.MAX_INDEXED_FILES) {
    ctx.truncated = true;
    return;
  }

  let folderId = '';
  try {
    folderId = folder.getId();
  } catch (ignore) {
    return;
  }
  if (ctx.visited[folderId]) return;
  ctx.visited[folderId] = true;

  if (Date.now() - ctx.startMs >= GAS_CONFIG.SCAN_TIME_BUDGET_MS) {
    ctx.timedOut = true;
    return;
  }

  let files;
  let usedSearchQuery = false;
  try {
    files = folder.searchFiles(ALLOWED_FILES_QUERY_);
    usedSearchQuery = true;
  } catch (searchErr) {
    try {
      files = folder.getFiles();
    } catch (readErr) {
      return;
    }
  }

  let iterCount = 0;
  while (files.hasNext()) {
    iterCount++;
    if (iterCount % 40 === 0 && Date.now() - ctx.startMs >= GAS_CONFIG.SCAN_TIME_BUDGET_MS) {
      ctx.timedOut = true;
      return;
    }
    if (acc.length >= GAS_CONFIG.MAX_INDEXED_FILES) {
      ctx.truncated = true;
      return;
    }

    const file = files.next();
    let mime;
    if (!usedSearchQuery) {
      if (file.isTrashed()) continue;
      mime = file.getMimeType();
      if (GAS_CONFIG.ALLOWED_MIMES.indexOf(mime) === -1) continue;
    } else {
      mime = file.getMimeType();
    }

    acc.push({
      id: file.getId(),
      name: file.getName(),
      mimeType: mime,
      subfolderPath: relPath || null,
    });
  }

  if (depth >= GAS_CONFIG.MAX_FOLDER_DEPTH) return;

  let subs;
  let usedFolderSearch = false;
  try {
    subs = folder.searchFolders('trashed = false');
    usedFolderSearch = true;
  } catch (subSearchErr) {
    try {
      subs = folder.getFolders();
    } catch (subReadErr) {
      return;
    }
  }

  while (subs.hasNext()) {
    if (Date.now() - ctx.startMs >= GAS_CONFIG.SCAN_TIME_BUDGET_MS) {
      ctx.timedOut = true;
      return;
    }
    if (acc.length >= GAS_CONFIG.MAX_INDEXED_FILES) {
      ctx.truncated = true;
      return;
    }
    try {
      const sub = subs.next();
      if (!usedFolderSearch && sub.isTrashed()) continue;
      const nextPath = relPath ? relPath + ' / ' + sub.getName() : sub.getName();
      collectProgramFiles_(sub, nextPath, depth + 1, acc, ctx);
    } catch (ignore) {}
  }
}

function handleSearch_(programId, fullName) {
  const cleanProgramId = String(programId || '').trim();
  const cleanName = String(fullName || '').normalize('NFC').trim().replace(/\s+/g, ' ');

  if (!cleanProgramId) {
    return makeError(
      'E_VALIDATION',
      'Chưa chọn chương trình',
      'Vui lòng chọn chương trình cần tra cứu.',
      false
    );
  }
  if (!/^[a-zA-Z0-9_-]{10,100}$/.test(cleanProgramId)) {
    return makeError(
      'E_PROGRAM_NOT_FOUND',
      'Chương trình không hợp lệ',
      'Mã chương trình đã chọn không hợp lệ.',
      false,
      'Vui lòng nhấn "Làm mới danh sách" để tải lại chương trình.'
    );
  }
  if (
    cleanName.length < GAS_CONFIG.MIN_NAME_LENGTH ||
    cleanName.length > GAS_CONFIG.MAX_NAME_LENGTH ||
    !/\p{L}/u.test(cleanName)
  ) {
    return makeError(
      'E_VALIDATION',
      'Họ và tên không hợp lệ',
      'Họ và tên cần có chữ cái và độ dài từ ' +
        GAS_CONFIG.MIN_NAME_LENGTH +
        ' đến ' +
        GAS_CONFIG.MAX_NAME_LENGTH +
        ' ký tự.',
      false
    );
  }

  let verified;
  try {
    verified = verifyProgramInRoot_(cleanProgramId);
  } catch (err) {
    return makeError(
      'E_PROGRAM_ACCESS_DENIED',
      'Không thể truy cập dữ liệu chương trình',
      'Hệ thống tạm thời không đọc được thư mục chương trình đã chọn.',
      true,
      'Vui lòng nhấn "Làm mới danh sách" và thử lại.'
    );
  }

  if (!verified) {
    return makeError(
      'E_PROGRAM_NOT_FOUND',
      'Chương trình không còn khả dụng',
      'Chương trình đã chọn không còn tồn tại trong danh mục hiện hành.',
      false,
      'Vui lòng nhấn "Làm mới danh sách" để cập nhật danh mục mới nhất.'
    );
  }

  const cache = CacheService.getScriptCache();
  const ver = getCacheVersion_(cache);
  const filesKey = 'files:' + ver + ':' + GAS_CONFIG.ROOT_FOLDER_ID + ':' + cleanProgramId;
  let files = getChunkedJson_(cache, filesKey);
  let scanIncomplete = false;

  if (!Array.isArray(files)) {
    const lock = LockService.getScriptLock();
    let hasLock = false;
    try {
      hasLock = lock.tryLock(GAS_CONFIG.LOCK_TIMEOUT_MS);
    } catch (ignore) {
      hasLock = false;
    }

    try {
      files = getChunkedJson_(cache, filesKey);
      if (!Array.isArray(files)) {
        files = [];
        const ctx = {
          visited: {},
          startMs: Date.now(),
          timedOut: false,
          truncated: false,
        };
        collectProgramFiles_(verified.folder, '', 0, files, ctx);
        scanIncomplete = ctx.timedOut;
        if (!ctx.timedOut) {
          putChunkedCache_(cache, filesKey, JSON.stringify(files), GAS_CONFIG.FILES_CACHE_TTL_SEC);
        }
      }
    } finally {
      if (hasLock) {
        try {
          lock.releaseLock();
        } catch (ignore) {}
      }
    }
  }

  const decision = matchCertificatesGas_(cleanName, files);
  if (scanIncomplete && decision.outcome === 'empty') {
    return makeError(
      'E_TIMEOUT',
      'Dữ liệu đang được đồng bộ',
      'Thư mục chương trình có dung lượng lớn nên quá trình đọc dữ liệu chưa hoàn tất. Vui lòng nhấn Thử lại sau vài giây.',
      true
    );
  }

  return {
    status: decision.outcome,
    errorCode: decision.errorCode,
    program: { programId: verified.programId, name: verified.name },
    matches: decision.matches,
    totalMatches: decision.totalMatches,
    truncated: decision.truncated,
    maxResults: GAS_CONFIG.MAX_RESULTS,
    needsOrganizerVerification: decision.needsOrganizerVerification,
    nearExactNotice: decision.nearExactNotice,
    isFuzzyOnly: Boolean(decision.isFuzzyOnly),
  };
}

// ============================================================================
// NORMALIZATION & 5-TIER MATCHING PIPELINE
// ============================================================================

function stripDiacriticsGas_(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .normalize('NFC');
}

function detectFormatGas_(mimeType, filename) {
  if (mimeType === 'application/pdf') return 'PDF';
  if (mimeType === 'image/png') return 'PNG';
  if (mimeType === 'image/jpeg') return 'JPG';
  if (/\.pdf$/i.test(filename)) return 'PDF';
  if (/\.png$/i.test(filename)) return 'PNG';
  return 'JPG';
}

function normalizeGas_(raw, isFilename) {
  let s = String(raw || '').normalize('NFC').trim();
  if (isFilename) s = s.replace(/\.(pdf|png|jpe?g)$/i, '');
  let accented = s.toLowerCase().replace(/[_–—]+/g, ' ').replace(/\s+/g, ' ').trim();
  let accentless = stripDiacriticsGas_(accented);

  if (isFilename) {
    const suffixes = [
      /\s*\(\s*\d{2,6}\s*\)\s*$/,
      /(?:\s*[-_]\s*|\s+)(?:sv|mssv|msv|id|stt|no|so)?\d{2,10}[a-z]?\s*$/i,
    ];
    suffixes.forEach(function (re) {
      const m = accentless.match(re);
      if (!m) return;
      const nextNoAcc = accentless.slice(0, m.index).trim();
      if (/[a-z]/i.test(nextNoAcc)) {
        let kept = '';
        let idx = 0;
        while (idx < accented.length && kept.trim().length < nextNoAcc.length) {
          kept += stripDiacriticsGas_(accented[idx]);
          idx++;
        }
        accented = accented.slice(0, idx).replace(/[-_\s]+$/, '').trim();
        accentless = nextNoAcc;
      }
    });

    const prefixRe =
      /^(?:(?:giay\s+chung\s+nhan|chung\s+nhan|gcn|certificate(?:\s+of\s+(?:participation|completion|achievement))?)\s*(?:[-_:–—|.,]+\s*|\s+)?|(?:stt\s*)?\d{1,5}\s*(?:[-_:–—|.,)]+\s*|\s+))/i;

    for (let i = 0; i < 3; i++) {
      const m = accentless.match(prefixRe);
      if (m && m[0].length > 0 && m[0].length < accentless.length) {
        const remainder = accentless.slice(m[0].length).trim();
        if (!/[a-z]/i.test(remainder)) break;

        accentless = remainder;
        const targetPrefixLen = m[0].trim().length;
        let acc = '';
        let idx = 0;
        while (idx < accented.length && acc.trim().length < targetPrefixLen) {
          acc += stripDiacriticsGas_(accented[idx]);
          idx++;
        }
        accented = accented.slice(idx).replace(/^[-_:–—|.,)\s]+/, '').trim();
      } else {
        break;
      }
    }
  }

  const accClean = accented.replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
  const noAccClean = accentless.replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
  return {
    accented: accClean,
    accentless: noAccClean,
    tokens: noAccClean ? noAccClean.split(' ') : [],
  };
}

function levSimGas_(a, b) {
  if (a === b) return 1;
  const maxLen = Math.max(a.length, b.length);
  if (!maxLen) return 1;
  const minLen = Math.min(a.length, b.length);
  if (minLen / maxLen < GAS_CONFIG.FUZZY_THRESHOLD) return 0;

  const prev = Array.from({ length: b.length + 1 }, function (_, j) {
    return j;
  });
  const curr = new Array(b.length + 1);
  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= b.length; j++) prev[j] = curr[j];
  }
  return 1 - prev[b.length] / maxLen;
}

function matchCertificatesGas_(rawQuery, files) {
  const qn = normalizeGas_(rawQuery, false);
  const scored = [];
  const escaped = qn.accentless.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const wordBoundaryRe = qn.tokens.length >= 2 ? new RegExp('(?:^|\\s)' + escaped + '(?:$|\\s)') : null;

  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    const fn = normalizeGas_(f.name, true);
    let m = null;

    if (qn.accented && qn.accented === fn.accented) {
      m = { level: 1, score: 100 };
    } else if (qn.accentless && qn.accentless === fn.accentless) {
      m = { level: 2, score: 95 };
    } else if (qn.tokens.length >= 2) {
      if (wordBoundaryRe && wordBoundaryRe.test(fn.accentless)) {
        m = { level: 3, score: 85 };
      } else if (Math.abs(qn.tokens.length - fn.tokens.length) <= 1) {
        const sim = levSimGas_(qn.accentless, fn.accentless);
        if (sim >= GAS_CONFIG.FUZZY_THRESHOLD) {
          m = { level: 4, score: Math.round(sim * 100) };
        }
      }
    }

    if (m) scored.push({ file: f, level: m.level, score: m.score });
  }

  if (!scored.length) {
    return {
      outcome: 'empty',
      errorCode: 'E_FILE_NOT_FOUND',
      matches: [],
      totalMatches: 0,
      truncated: false,
      needsOrganizerVerification: false,
      nearExactNotice: false,
      isFuzzyOnly: false,
    };
  }

  scored.sort(function (a, b) {
    return a.level - b.level || b.score - a.score || a.file.name.localeCompare(b.file.name, 'vi');
  });

  const l12 = scored.filter(function (s) {
    return s.level <= 2;
  });
  const l123 = scored.filter(function (s) {
    return s.level <= 3;
  });
  const l4 = scored.filter(function (s) {
    return s.level === 4;
  });

  const fmt = function (s) {
    const safeId = encodeURIComponent(s.file.id);
    return {
      id: s.file.id,
      name: s.file.name,
      mimeType: s.file.mimeType,
      format: detectFormatGas_(s.file.mimeType, s.file.name),
      webViewLink: 'https://drive.google.com/file/d/' + safeId + '/view',
      downloadUrl: 'https://drive.google.com/uc?export=download&id=' + safeId,
      subfolderPath: s.file.subfolderPath || null,
      matchLevel: s.level,
      matchScore: s.score,
    };
  };

  if (l12.length === 1) {
    return {
      outcome: 'success',
      errorCode: null,
      matches: [fmt(l12[0])],
      totalMatches: 1,
      truncated: false,
      needsOrganizerVerification: false,
      nearExactNotice: false,
      isFuzzyOnly: false,
    };
  }
  if (l12.length === 0 && l123.length === 1) {
    return {
      outcome: 'success',
      errorCode: null,
      matches: [fmt(l123[0])],
      totalMatches: 1,
      truncated: false,
      needsOrganizerVerification: false,
      nearExactNotice: true,
      isFuzzyOnly: false,
    };
  }
  if (l123.length >= 2) {
    const pool = l12.length >= 2 ? l12 : l123;
    const sliced = pool.slice(0, GAS_CONFIG.MAX_RESULTS).map(fmt);
    return {
      outcome: 'multi',
      errorCode: 'E_FILE_AMBIGUOUS',
      matches: sliced,
      totalMatches: pool.length,
      truncated: pool.length > GAS_CONFIG.MAX_RESULTS,
      needsOrganizerVerification: true,
      nearExactNotice: false,
      isFuzzyOnly: false,
    };
  }
  return {
    outcome: 'multi',
    errorCode: 'E_FILE_AMBIGUOUS',
    matches: l4.slice(0, GAS_CONFIG.MAX_RESULTS).map(fmt),
    totalMatches: l4.length,
    truncated: l4.length > GAS_CONFIG.MAX_RESULTS,
    needsOrganizerVerification: true,
    nearExactNotice: true,
    isFuzzyOnly: true,
  };
}
