/**
 * ============================================================================
 * 小朋友學業成績記錄與分類獎勵追蹤 — Google Apps Script 後端 (Code.gs)
 * ============================================================================
 * 部署指引（請務必開一個全新嘅 Google Sheet，例如命名為 Kids_Exam_Tracker）：
 * 1. 於新 Google Sheet 上方選單點選「擴充功能 → Apps Script」。
 * 2. 將此檔案完整內容貼上到 Code.gs（覆蓋原有內容）。
 * 3. 修改下方 DEFAULT_PASSCODE 為你自訂嘅家長管理通行碼（或於專案設定 → 指令碼屬性加入 PASSCODE）。
 * 4. 點選右上角「部署 → 新增部署作業 → 類型選『網頁應用程式』」：
 *    - 執行身分：我 (Me)
 *    - 誰可以存取：所有人 (Anyone)
 * 5. 複製部署後嘅 Web App URL（以 /exec 結尾），貼到前端網頁嘅「設定」分頁即可！
 *
 * 安全設計：
 * - doGet(e)：允許免密碼唯讀請求（供小朋友唯讀連結 ?mode=kid&child_id=xxx 載入成績與積分）。
 * - doPost(e)：所有寫入 / 修改 / 刪除 / 兌換 / 讀取全表操作均強制驗證家長 PASSCODE，
 *   驗證失敗即回傳 { ok: false, status: 403, error: 'FORBIDDEN' } 拒絕存取。
 * ============================================================================
 */

// ★ 請修改為你自訂嘅家長管理通行碼（建議至少 6 位英數）
const DEFAULT_PASSCODE = 'CHANGE_ME_1234';

// 試卷原圖儲存於 Google Drive 嘅專屬資料夾名稱（與食飯分賬完全獨立）
const DRIVE_FOLDER_NAME = 'Exam_Papers';

// SQL 兼容標準 snake_case 資料表結構（第一欄皆為主鍵 *_id）
const SCHEMA = {
  children: ['child_id', 'name', 'current_grade', 'avatar_color', 'created_at'],
  exam_records: [
    'record_id',
    'child_id',
    'exam_date',
    'subject',
    'exam_type',
    'grade',
    'score',
    'max_score',
    'percentage',
    'points_delta',
    'image_url',
    'notes',
    'created_at'
  ],
  reward_rules: [
    'rule_id',
    'category_type',
    'category_value',
    'min_pct',
    'max_pct',
    'points',
    'description',
    'child_id'
  ],
  redeem_logs: ['redeem_id', 'child_id', 'redeem_date', 'reward_name', 'points_spent'],
  reward_catalog: ['reward_id', 'reward_name', 'points_cost', 'icon', 'created_at']
};

// ==================== HTTP Entry Points ====================

/**
 * 唯讀端點（免 Passcode，專供小朋友唯讀查看模式使用）
 * 支援：
 * - ?action=ping
 * - ?action=getKidData&child_id=child_elder
 */
function doGet(e) {
  try {
    ensureAllSheetsInitialized();
    const params = (e && e.parameter) || {};
    const action = String(params.action || 'ping').trim();

    if (action === 'ping') {
      return jsonResponse({ ok: true, status: 200, mode: 'readonly', message: 'Kids Exam Tracker API 運作正常' });
    }

    if (action === 'getKidData') {
      const childId = String(params.child_id || '').trim();
      if (!childId) {
        return jsonResponse({ ok: false, status: 400, error: 'MISSING_CHILD_ID', message: '缺少 child_id 參數' });
      }
      const children = readTable('children');
      const child = children.find(function (c) {
        return String(c.child_id) === childId;
      });
      if (!child) {
        return jsonResponse({ ok: false, status: 404, error: 'CHILD_NOT_FOUND', message: '搵唔到該小朋友檔案' });
      }

      const allRecords = readTable('exam_records');
      const allLogs = readTable('redeem_logs');
      const catalog = readTable('reward_catalog');

      return jsonResponse({
        ok: true,
        status: 200,
        data: {
          child: child,
          exam_records: allRecords.filter(function (r) {
            return String(r.child_id) === childId;
          }),
          redeem_logs: allLogs.filter(function (l) {
            return String(l.child_id) === childId;
          }),
          reward_catalog: catalog
        }
      });
    }

    return jsonResponse({ ok: false, status: 400, error: 'UNKNOWN_ACTION', message: '不支援嘅 GET 操作' });
  } catch (err) {
    return jsonResponse({ ok: false, status: 500, error: 'SERVER_ERROR', message: String(err.message || err) });
  }
}

/**
 * 寫入與家長管理端點（強制驗證 Passcode，否則回傳 403 拒絕）
 */
function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    const rawBody = e && e.postData && e.postData.contents ? e.postData.contents : '{}';
    const body = JSON.parse(rawBody);
    const providedPass = String(body.passcode || '').trim();
    const expectedPass = getParentPasscode();

    if (!expectedPass || providedPass !== expectedPass) {
      return jsonResponse({
        ok: false,
        status: 403,
        error: 'FORBIDDEN',
        message: '403 拒絕存取：家長通行碼不正確，無法執行寫入或管理操作'
      });
    }

    lock.waitLock(15000);
    ensureAllSheetsInitialized();

    const action = String(body.action || '').trim();

    switch (action) {
      case 'ping':
        return jsonResponse({ ok: true, status: 200, message: '家長管理連線成功！已連接 Kids_Exam_Tracker' });

      case 'getAllData':
        return jsonResponse({
          ok: true,
          status: 200,
          data: {
            children: readTable('children'),
            exam_records: readTable('exam_records'),
            reward_rules: readTable('reward_rules'),
            redeem_logs: readTable('redeem_logs'),
            reward_catalog: readTable('reward_catalog')
          }
        });

      case 'saveChild': {
        const child = body.child || {};
        if (!child.child_id) child.child_id = 'child_' + Utilities.getUuid().slice(0, 8);
        if (!child.created_at) child.created_at = new Date().toISOString();
        upsertRow('children', 'child_id', child);
        return jsonResponse({ ok: true, status: 200, data: child });
      }

      case 'deleteChild': {
        const childId = String(body.child_id || '').trim();
        if (!childId) return jsonResponse({ ok: false, status: 400, error: 'MISSING_ID', message: '缺少 child_id' });
        deleteRowById('children', 'child_id', childId);
        return jsonResponse({ ok: true, status: 200 });
      }

      case 'saveExamRecord': {
        const record = body.record || {};
        if (!record.record_id) record.record_id = 'rec_' + Utilities.getUuid().slice(0, 10);
        if (!record.created_at) record.created_at = new Date().toISOString();

        // 若前端傳入壓縮後試卷圖片，先上傳至 Google Drive Exam_Papers 資料夾
        if (body.image && body.image.base64) {
          record.image_url = savePaperImageToDrive(
            body.image.base64,
            body.image.mimeType || 'image/jpeg',
            body.image.filename || record.record_id + '.jpg'
          );
        }

        upsertRow('exam_records', 'record_id', record);
        return jsonResponse({ ok: true, status: 200, data: record });
      }

      case 'deleteExamRecord': {
        const recordId = String(body.record_id || '').trim();
        if (!recordId) return jsonResponse({ ok: false, status: 400, error: 'MISSING_ID', message: '缺少 record_id' });
        deleteRowById('exam_records', 'record_id', recordId);
        return jsonResponse({ ok: true, status: 200 });
      }

      case 'saveRewardRule': {
        const rule = body.rule || {};
        if (!rule.rule_id) rule.rule_id = 'rule_' + Utilities.getUuid().slice(0, 8);
        upsertRow('reward_rules', 'rule_id', rule);
        return jsonResponse({ ok: true, status: 200, data: rule });
      }

      case 'deleteRewardRule': {
        const ruleId = String(body.rule_id || '').trim();
        if (!ruleId) return jsonResponse({ ok: false, status: 400, error: 'MISSING_ID', message: '缺少 rule_id' });
        deleteRowById('reward_rules', 'rule_id', ruleId);
        return jsonResponse({ ok: true, status: 200 });
      }

      case 'redeemReward': {
        const log = body.redeem_log || {};
        if (!log.redeem_id) log.redeem_id = 'rdm_' + Utilities.getUuid().slice(0, 10);
        if (!log.redeem_date) log.redeem_date = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd');
        upsertRow('redeem_logs', 'redeem_id', log);
        return jsonResponse({ ok: true, status: 200, data: log });
      }

      case 'deleteRedeemLog': {
        const redeemId = String(body.redeem_id || '').trim();
        if (!redeemId) return jsonResponse({ ok: false, status: 400, error: 'MISSING_ID', message: '缺少 redeem_id' });
        deleteRowById('redeem_logs', 'redeem_id', redeemId);
        return jsonResponse({ ok: true, status: 200 });
      }

      case 'saveRewardItem': {
        const item = body.item || {};
        if (!item.reward_id) item.reward_id = 'rw_' + Utilities.getUuid().slice(0, 8);
        if (!item.created_at) item.created_at = new Date().toISOString();
        upsertRow('reward_catalog', 'reward_id', item);
        return jsonResponse({ ok: true, status: 200, data: item });
      }

      case 'deleteRewardItem': {
        const rewardId = String(body.reward_id || '').trim();
        if (!rewardId) return jsonResponse({ ok: false, status: 400, error: 'MISSING_ID', message: '缺少 reward_id' });
        deleteRowById('reward_catalog', 'reward_id', rewardId);
        return jsonResponse({ ok: true, status: 200 });
      }

      default:
        return jsonResponse({ ok: false, status: 400, error: 'UNKNOWN_ACTION', message: '不支援嘅操作：' + action });
    }
  } catch (err) {
    return jsonResponse({ ok: false, status: 500, error: 'SERVER_ERROR', message: String(err.message || err) });
  } finally {
    try {
      lock.releaseLock();
    } catch (_) {}
  }
}

// ==================== Helper Functions ====================

function getParentPasscode() {
  const props = PropertiesService.getScriptProperties();
  const propPass = props.getProperty('PASSCODE');
  return String(propPass || DEFAULT_PASSCODE || '').trim();
}

function jsonResponse(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function getSpreadsheet() {
  return SpreadsheetApp.getActiveSpreadsheet();
}

function ensureAllSheetsInitialized() {
  const ss = getSpreadsheet();
  Object.keys(SCHEMA).forEach(function (sheetName) {
    const headers = SCHEMA[sheetName];
    let sheet = ss.getSheetByName(sheetName);
    if (!sheet) {
      sheet = ss.insertSheet(sheetName);
      sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
      sheet.getRange(1, 1, 1, headers.length).setFontWeight('bold');
      sheet.setFrozenRows(1);
      seedDefaultRows(sheetName, sheet);
    } else if (sheet.getLastRow() === 0) {
      sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
      sheet.getRange(1, 1, 1, headers.length).setFontWeight('bold');
      sheet.setFrozenRows(1);
      seedDefaultRows(sheetName, sheet);
    } else if (sheet.getLastColumn() < headers.length) {
      // 自動為舊版工作表補上新增嘅標題欄（例如 reward_rules 嘅 child_id）
      sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
      sheet.getRange(1, 1, 1, headers.length).setFontWeight('bold');
    }
  });
}

function seedDefaultRows(sheetName, sheet) {
  const now = new Date().toISOString();
  if (sheetName === 'children') {
    sheet.getRange(2, 1, 2, 5).setValues([
      ['child_elder', '大仔', 'P5', '#2563EB', now],
      ['child_younger', '細仔', 'P2', '#EA580C', now]
    ]);
  } else if (sheetName === 'reward_rules') {
    const rules = [
      ['rule_all_95', 'all', '*', 95, 100, 30, '特優表現獎勵（95%–100%）', '*'],
      ['rule_all_85', 'all', '*', 85, 94.99, 15, '優良表現獎勵（85%–94%）', '*'],
      ['rule_all_75', 'all', '*', 75, 84.99, 5, '良好達標獎勵（75%–84%）', '*'],
      ['rule_all_fail_50', 'all', '*', 50, 59.99, -10, '唔合格扣減（50%–59%）', '*'],
      ['rule_all_fail_0', 'all', '*', 0, 49.99, -20, '嚴重唔合格扣減（低於 50%）', '*'],
      ['rule_exam_90', 'exam_type', '考試', 90, 100, 50, '大考高分特別獎（90%–100%）', '*'],
      ['rule_exam_80', 'exam_type', '考試', 80, 89.99, 25, '大考優良獎（80%–89%）', '*'],
      ['rule_exam_fail', 'exam_type', '考試', 0, 59.99, -25, '大考唔合格扣減（低於 60%）', '*']
    ];
    sheet.getRange(2, 1, rules.length, 8).setValues(rules);
  } else if (sheetName === 'reward_catalog') {
    const items = [
      ['rw_movie', '週末睇戲 / 揀一套戲睇', 100, '🎬', now],
      ['rw_game', '額外打機 / iPad 時間 30 分鐘', 60, '🎮', now],
      ['rw_stationery', '揀心水文具 / 圖書一件', 120, '📚', now],
      ['rw_treat', '任揀雪糕或小食一份', 40, '🍦', now]
    ];
    sheet.getRange(2, 1, items.length, 5).setValues(items);
  }
}

function readTable(sheetName) {
  const ss = getSpreadsheet();
  const sheet = ss.getSheetByName(sheetName);
  if (!sheet || sheet.getLastRow() < 2) return [];

  const headers = SCHEMA[sheetName];
  const values = sheet.getRange(2, 1, sheet.getLastRow() - 1, headers.length).getValues();
  const numericFields = {
    score: true,
    max_score: true,
    percentage: true,
    points_delta: true,
    min_pct: true,
    max_pct: true,
    points: true,
    points_spent: true,
    points_cost: true
  };

  const rows = [];
  for (var i = 0; i < values.length; i++) {
    var rowVals = values[i];
    if (!rowVals[0]) continue; // 略過空白行
    var obj = {};
    for (var j = 0; j < headers.length; j++) {
      var key = headers[j];
      var val = rowVals[j];
      if (val instanceof Date) {
        if (key === 'exam_date' || key === 'redeem_date') {
          val = Utilities.formatDate(val, Session.getScriptTimeZone(), 'yyyy-MM-dd');
        } else {
          val = val.toISOString();
        }
      } else if (numericFields[key]) {
        val = Number(val) || 0;
      } else {
        val = val === null || val === undefined ? '' : String(val);
      }
      obj[key] = val;
    }
    rows.push(obj);
  }
  return rows;
}

function upsertRow(sheetName, pkField, dataObj) {
  const ss = getSpreadsheet();
  const sheet = ss.getSheetByName(sheetName);
  const headers = SCHEMA[sheetName];
  const rowData = headers.map(function (h) {
    return dataObj[h] !== undefined && dataObj[h] !== null ? dataObj[h] : '';
  });

  const lastRow = sheet.getLastRow();
  if (lastRow >= 2) {
    const ids = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
    const targetId = String(dataObj[pkField]);
    for (var i = 0; i < ids.length; i++) {
      if (String(ids[i][0]) === targetId) {
        sheet.getRange(i + 2, 1, 1, headers.length).setValues([rowData]);
        return;
      }
    }
  }
  sheet.appendRow(rowData);
}

function deleteRowById(sheetName, pkField, targetId) {
  const ss = getSpreadsheet();
  const sheet = ss.getSheetByName(sheetName);
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return;

  const ids = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
  for (var i = ids.length - 1; i >= 0; i--) {
    if (String(ids[i][0]) === String(targetId)) {
      sheet.deleteRow(i + 2);
      return;
    }
  }
}

function getOrCreatePaperFolder() {
  const folders = DriveApp.getFoldersByName(DRIVE_FOLDER_NAME);
  if (folders.hasNext()) {
    return folders.next();
  }
  return DriveApp.createFolder(DRIVE_FOLDER_NAME);
}

function savePaperImageToDrive(base64Data, mimeType, filename) {
  const folder = getOrCreatePaperFolder();
  const decoded = Utilities.base64Decode(base64Data);
  const blob = Utilities.newBlob(decoded, mimeType || 'image/jpeg', filename || 'exam_paper.jpg');
  const file = folder.createFile(blob);
  // 讓家長與小朋友唯讀模式皆可直接於網頁顯示試卷原圖
  file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  return 'https://lh3.googleusercontent.com/d/' + file.getId() + '=w1400';
}
