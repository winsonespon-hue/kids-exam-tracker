/**
 * ============================================================================
 * 獨立資料層模組 (src/services/dataService.js)
 * ============================================================================
 * 設計目的：
 * 1. 將所有雲端讀寫、圖片上傳與本機暫存邏輯完全封裝於此模組，不散落於 UI 元件。
 * 2. 所有表結構與欄位命名均採用標準 SQL 兼容 snake_case（第一欄為 *_id 主鍵）：
 *    - children:       child_id, name, current_grade, avatar_color, created_at
 *    - exam_records:   record_id, child_id, exam_date, subject, exam_type, grade,
 *                      score, max_score, percentage, points_delta, image_url, notes, created_at
 *    - reward_rules:   rule_id, category_type, category_value, min_pct, max_pct, points, description
 *    - redeem_logs:    redeem_id, child_id, redeem_date, reward_name, points_spent
 *    - reward_catalog: reward_id, reward_name, points_cost, icon, created_at (選配商店清單)
 * 3. 日後遷移至 Cloud SQL / PostgreSQL / MS SQL Server 時，只需替換此檔案內嘅 API 呼叫，
 *    UI 及業務邏輯完全無需重寫。
 * 4. 防 CORS 錯誤：所有 Apps Script doPost 請求均使用 Content-Type: text/plain;charset=utf-8
 *    並加上 redirect: 'follow'。
 */

import { createDefaultRules, DEFAULT_PASS_LINE } from '../utils/rewardEngine.js';

const STORAGE_KEYS = {
  SETTINGS: 'kids_exam_settings_v1',
  SESSION_PASSCODE: 'kids_exam_session_passcode_v1',
  DATA_CACHE: 'kids_exam_data_cache_v1'
};

export function createDefaultData() {
  const now = new Date().toISOString();
  return {
    children: [
      {
        child_id: 'child_elder',
        name: '大仔',
        current_grade: 'P5',
        avatar_color: '#2563EB',
        created_at: now
      },
      {
        child_id: 'child_younger',
        name: '細仔',
        current_grade: 'P2',
        avatar_color: '#EA580C',
        created_at: now
      }
    ],
    exam_records: [],
    reward_rules: createDefaultRules(),
    redeem_logs: [],
    reward_catalog: [
      { reward_id: 'rw_movie', reward_name: '週末睇戲 / 揀一套戲睇', points_cost: 100, icon: '🎬', created_at: now },
      { reward_id: 'rw_game', reward_name: '額外打機 / iPad 時間 30 分鐘', points_cost: 60, icon: '🎮', created_at: now },
      { reward_id: 'rw_stationery', reward_name: '揀心水文具 / 圖書一件', points_cost: 120, icon: '📚', created_at: now },
      { reward_id: 'rw_treat', reward_name: '任揀雪糕或小食一份', points_cost: 40, icon: '🍦', created_at: now }
    ],
    money_transactions: []
  };
}

class DataService {
  constructor() {
    this.defaultCfg = window.APP_CONFIG || {};
    this.settings = this.loadSettings();
  }

  // ==================== Settings Storage ====================

  loadSettings() {
    let saved = {};
    try {
      saved = JSON.parse(localStorage.getItem(STORAGE_KEYS.SETTINGS) || '{}');
    } catch (e) {
      saved = {};
    }

    const rememberDevice = Boolean(saved.rememberDevice);
    let sessionPass = '';
    try {
      sessionPass = sessionStorage.getItem(STORAGE_KEYS.SESSION_PASSCODE) || '';
    } catch (e) {}

    const aiProvider = saved.aiProvider || this.defaultCfg.AI_PROVIDER || 'openrouter';
    const aiApiKey = saved.aiApiKey ?? this.defaultCfg.AI_API_KEY ?? '';
    const defaultModel =
      aiProvider === 'gemini'
        ? 'gemini-2.5-flash'
        : this.defaultCfg.AI_MODEL || 'nvidia/nemotron-3.5-super-vl:free';
    const aiModel = saved.aiModel || defaultModel;

    return {
      gasUrl: saved.gasUrl || this.defaultCfg.GAS_WEBAPP_URL || '',
      passcode: sessionPass || (rememberDevice ? saved.passcode || '' : '') || this.defaultCfg.PASSCODE || '',
      rememberDevice,
      aiProvider,
      aiApiKey,
      aiModel,
      aiCustomEndpoint: saved.aiCustomEndpoint ?? this.defaultCfg.AI_CUSTOM_ENDPOINT ?? '',
      passLine: Number(saved.passLine ?? this.defaultCfg.DEFAULT_PASS_LINE ?? DEFAULT_PASS_LINE)
    };
  }

  saveSettings(partial) {
    this.settings = { ...this.settings, ...partial };
    const toPersist = {
      ...this.settings,
      passcode: this.settings.rememberDevice ? this.settings.passcode : ''
    };
    localStorage.setItem(STORAGE_KEYS.SETTINGS, JSON.stringify(toPersist));
    try {
      if (this.settings.passcode) {
        sessionStorage.setItem(STORAGE_KEYS.SESSION_PASSCODE, this.settings.passcode);
      } else {
        sessionStorage.removeItem(STORAGE_KEYS.SESSION_PASSCODE);
      }
    } catch (e) {}
    return this.settings;
  }

  getSettings() {
    return this.settings;
  }

  isCloudConfigured() {
    return Boolean(this.settings.gasUrl && this.settings.gasUrl.trim());
  }

  isParentCloudReady() {
    return Boolean(
      this.settings.gasUrl &&
        this.settings.gasUrl.trim() &&
        this.settings.passcode &&
        this.settings.passcode.trim()
    );
  }

  // ==================== Local Cache ====================

  loadLocalData() {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.DATA_CACHE);
      if (!raw) return createDefaultData();
      const parsed = JSON.parse(raw);
      const defaults = createDefaultData();
      return {
        children: Array.isArray(parsed.children) && parsed.children.length > 0 ? parsed.children : defaults.children,
        exam_records: Array.isArray(parsed.exam_records) ? parsed.exam_records : [],
        reward_rules: Array.isArray(parsed.reward_rules) && parsed.reward_rules.length > 0 ? parsed.reward_rules : defaults.reward_rules,
        redeem_logs: Array.isArray(parsed.redeem_logs) ? parsed.redeem_logs : [],
        reward_catalog: Array.isArray(parsed.reward_catalog) && parsed.reward_catalog.length > 0 ? parsed.reward_catalog : defaults.reward_catalog,
        money_transactions: Array.isArray(parsed.money_transactions) ? parsed.money_transactions : []
      };
    } catch (e) {
      return createDefaultData();
    }
  }

  saveLocalData(data) {
    try {
      localStorage.setItem(STORAGE_KEYS.DATA_CACHE, JSON.stringify(data));
    } catch (e) {
      // 若本機相片過大觸發 quota，移除本機暫存嘅 dataUrl 再重試
      try {
        const slim = {
          ...data,
          exam_records: (data.exam_records || []).map((r) => ({
            ...r,
            image_url: String(r.image_url || '').startsWith('data:') ? '' : r.image_url
          }))
        };
        localStorage.setItem(STORAGE_KEYS.DATA_CACHE, JSON.stringify(slim));
      } catch (_) {}
    }
  }

  // ==================== GAS Transport Layer ====================

  /**
   * 唯讀 GET 請求（小朋友唯讀模式免 Passcode 使用）
   */
  async gasGet(params = {}, overrideGasUrl = '') {
    const baseUrl = (overrideGasUrl || this.settings.gasUrl || '').trim();
    if (!baseUrl) {
      throw new Error('尚未設定 Google Apps Script Web App URL');
    }

    const url = new URL(baseUrl);
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== '') {
        url.searchParams.set(k, String(v));
      }
    });

    const resp = await fetch(url.toString(), {
      method: 'GET',
      redirect: 'follow'
    });

    if (!resp.ok) {
      throw new Error(`HTTP 錯誤 ${resp.status}`);
    }

    const text = await resp.text();
    let json;
    try {
      json = JSON.parse(text);
    } catch (e) {
      throw new Error('Apps Script 回傳格式非 JSON，請檢查部署權限是否設為「所有人 (Anyone)」');
    }

    if (!json.ok) {
      const err = new Error(json.message || json.error || '讀取雲端資料失敗');
      err.status = json.status || 500;
      err.code = json.error || 'SERVER_ERROR';
      throw err;
    }

    return json;
  }

  /**
   * 寫入 / 管理 POST 請求（防 CORS：使用 text/plain;charset=utf-8 + redirect: 'follow'）
   * 所有 doPost 均攜帶家長 passcode，由 Code.gs 驗證，否則回傳 403 拒絕。
   */
  async gasPost(action, payload = {}) {
    if (!this.isParentCloudReady()) {
      throw new Error('尚未設定 Google Apps Script URL 或家長通行碼');
    }

    const bodyObj = {
      action,
      passcode: this.settings.passcode.trim(),
      ...payload
    };

    const resp = await fetch(this.settings.gasUrl.trim(), {
      method: 'POST',
      headers: {
        'Content-Type': 'text/plain;charset=utf-8'
      },
      body: JSON.stringify(bodyObj),
      redirect: 'follow'
    });

    if (!resp.ok) {
      throw new Error(`HTTP 錯誤 ${resp.status}`);
    }

    const text = await resp.text();
    let json;
    try {
      json = JSON.parse(text);
    } catch (e) {
      throw new Error('Apps Script 回傳格式非 JSON，請檢查部署權限是否設為「所有人 (Anyone)」');
    }

    if (!json.ok) {
      const err = new Error(json.message || json.error || '雲端操作失敗');
      err.status = json.status || 500;
      err.code = json.error || 'SERVER_ERROR';
      throw err;
    }

    return json;
  }

  // ==================== Public Domain API (SQL-Ready Interface) ====================

  async ping() {
    return this.gasPost('ping');
  }

  /**
   * 家長模式：拉取所有表資料
   */
  async fetchAllData() {
    if (!this.isParentCloudReady()) {
      return { source: 'local', data: this.loadLocalData() };
    }
    const res = await this.gasPost('getAllData');
    const defaults = createDefaultData();
    const data = {
      children: Array.isArray(res.data?.children) && res.data.children.length > 0 ? res.data.children : defaults.children,
      exam_records: Array.isArray(res.data?.exam_records) ? res.data.exam_records : [],
      reward_rules: Array.isArray(res.data?.reward_rules) && res.data.reward_rules.length > 0 ? res.data.reward_rules : defaults.reward_rules,
      redeem_logs: Array.isArray(res.data?.redeem_logs) ? res.data.redeem_logs : [],
      reward_catalog: Array.isArray(res.data?.reward_catalog) && res.data.reward_catalog.length > 0 ? res.data.reward_catalog : defaults.reward_catalog,
      money_transactions: Array.isArray(res.data?.money_transactions) ? res.data.money_transactions : []
    };
    this.saveLocalData(data);
    return { source: 'cloud', data };
  }

  /**
   * 小朋友唯讀模式：免密碼透過 doGet 拉取單一小朋友資料
   */
  async fetchKidReadOnlyData(childId, overrideGasUrl = '') {
    const targetUrl = (overrideGasUrl || this.settings.gasUrl || '').trim();
    if (!targetUrl) {
      const local = this.loadLocalData();
      const child = local.children.find((c) => c.child_id === childId) || local.children[0] || null;
      return {
        source: 'local',
        data: {
          child,
          exam_records: child ? local.exam_records.filter((r) => r.child_id === child.child_id) : [],
          redeem_logs: child ? local.redeem_logs.filter((l) => l.child_id === child.child_id) : [],
          reward_catalog: local.reward_catalog || [],
          money_transactions: child ? (local.money_transactions || []).filter((t) => t.child_id === child.child_id) : []
        }
      };
    }

    const res = await this.gasGet({ action: 'getKidData', child_id: childId }, targetUrl);
    return { source: 'cloud', data: res.data };
  }

  async saveChild(child) {
    if (this.isParentCloudReady()) {
      const res = await this.gasPost('saveChild', { child });
      return res.data;
    }
    return child;
  }

  async deleteChild(childId) {
    if (this.isParentCloudReady()) {
      await this.gasPost('deleteChild', { child_id: childId });
    }
    return true;
  }

  /**
   * 儲存成績紀錄（若有 imagePayload 會連同 base64 上傳至 Google Drive Exam_Papers 資料夾）
   */
  async saveExamRecord(record, imagePayload = null) {
    if (this.isParentCloudReady()) {
      const res = await this.gasPost('saveExamRecord', {
        record,
        image: imagePayload
          ? {
              base64: imagePayload.base64,
              mimeType: imagePayload.mimeType || 'image/jpeg',
              filename: `${record.child_id}_${record.exam_date || 'paper'}_${record.subject || 'exam'}.jpg`
            }
          : null
      });
      return res.data;
    }
    // 本機模式保留壓縮後 dataUrl 方便重溫試卷原圖
    return {
      ...record,
      image_url: imagePayload?.dataUrl || record.image_url || ''
    };
  }

  async deleteExamRecord(recordId) {
    if (this.isParentCloudReady()) {
      await this.gasPost('deleteExamRecord', { record_id: recordId });
    }
    return true;
  }

  async saveRewardRule(rule) {
    if (this.isParentCloudReady()) {
      const res = await this.gasPost('saveRewardRule', { rule });
      return res.data;
    }
    return rule;
  }

  async deleteRewardRule(ruleId) {
    if (this.isParentCloudReady()) {
      await this.gasPost('deleteRewardRule', { rule_id: ruleId });
    }
    return true;
  }

  async redeemReward(redeemLog) {
    if (this.isParentCloudReady()) {
      const res = await this.gasPost('redeemReward', { redeem_log: redeemLog });
      return res.data;
    }
    return redeemLog;
  }

  async deleteRedeemLog(redeemId) {
    if (this.isParentCloudReady()) {
      await this.gasPost('deleteRedeemLog', { redeem_id: redeemId });
    }
    return true;
  }

  async saveRewardCatalogItem(item) {
    if (this.isParentCloudReady()) {
      const res = await this.gasPost('saveRewardItem', { item });
      return res.data;
    }
    return item;
  }

  async deleteRewardCatalogItem(rewardId) {
    if (this.isParentCloudReady()) {
      await this.gasPost('deleteRewardItem', { reward_id: rewardId });
    }
    return true;
  }

  async saveMoneyTx(tx) {
    if (this.isParentCloudReady()) {
      const res = await this.gasPost('saveMoneyTx', { tx });
      return res.data;
    }
    return tx;
  }

  async deleteMoneyTx(txId) {
    if (this.isParentCloudReady()) {
      await this.gasPost('deleteMoneyTx', { tx_id: txId });
    }
    return true;
  }

  /**
   * 透過私人 Google Apps Script 代理呼叫 OpenRouter AI 識別試卷（免於手機本機輸入 API Key）
   */
  async ocrExamPaperCloud({ base64, mimeType, model, defaultGrade }) {
    const res = await this.gasPost('ocrExamPaper', {
      imageBase64: base64,
      mimeType: mimeType || 'image/jpeg',
      model: model || 'nvidia/nemotron-3.5-super-vl:free',
      defaultGrade: defaultGrade || ''
    });
    return {
      parsed: res.data,
      usedModel: res.usedModel || model || 'OpenRouter (Cloud)'
    };
  }
}

export const dataService = new DataService();
