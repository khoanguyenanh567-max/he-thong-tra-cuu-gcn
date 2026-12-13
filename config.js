/**
 * Cấu hình kết nối Backend cho Frontend (KHÔNG chứa API Key hay Secret).
 *
 * - Khi chạy cùng Backend Node.js: giữ nguyên `mode: 'node'`, `apiBaseUrl: ''`.
 * - Khi triển khai Frontend trên GitHub Pages + Backend trên Google Apps Script:
 *   đổi `mode: 'gas'` và dán URL Web App (/exec) vào `gasUrl`.
 */
window.APP_CONFIG = {
  mode: 'gas', // 'node' | 'gas'
  apiBaseUrl: '',
  gasUrl: 'https://script.google.com/macros/s/AKfycbwJhl_asEExP091T4dW6LfbPo2yzR9Qwv6OOe6UrakBG46Vo-aDzGubJdmEu9fCurQM/exec',
};
