/**
 * ============================================================================
 * 預設設定檔 (config.js) — 小朋友學業成績記錄與分類獎勵追蹤 App
 * ============================================================================
 * 提示：
 * 1. AI Vision 欄位名稱與設定方式完全沿用「同事食飯分賬 App (lunch-split)」，
 *    你可以直接貼上同一組 OpenRouter / Gemini API Key 及模型設定。
 * 2. 若部署到公開嘅 GitHub Pages，請保持 API Key 及 PASSCODE 留空，
 *    改於網頁「設定」分頁輸入（安全儲存於瀏覽器 localStorage）。
 * ============================================================================
 */
window.APP_CONFIG = {
  // 新建嘅 Google Apps Script 部署後 Web App URL（以 /exec 結尾，請勿與食飯分賬共用）
  GAS_WEBAPP_URL: 'https://script.google.com/macros/s/AKfycbx4y5r78GmDY1Ug2cBpnQ1wC_WyHX-GQiGwS3YtvLiqGhbB_em_vovSikovY8tQiaKdNw/exec',

  // 家長管理模式通行碼（對應 Code.gs 內設定嘅 PASSCODE）
  PASSCODE: '',

  // AI 試卷識別供應商：'openrouter'（香港免 VPN 推薦）| 'gemini' | 'custom'
  AI_PROVIDER: 'openrouter',

  // AI API Key（留空即可；請喺網頁「設定」分頁輸入，OpenRouter 以 sk-or-v1-... 開頭）
  AI_API_KEY: '',

  // 預設視覺識別模型（與 lunch-split 相同）
  AI_MODEL: 'nvidia/nemotron-3.5-super-vl:free',

  // 自訂 OpenAI 相容端點（僅於 AI_PROVIDER === 'custom' 時使用）
  AI_CUSTOM_ENDPOINT: '',

  // 預設合格線（百分比）
  DEFAULT_PASS_LINE: 60
};
