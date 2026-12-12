/**
 * ============================================================================
 * 應用主控制器 (src/main.js)
 * ============================================================================
 */

import { dataService } from './services/dataService.js';
import {
  AI_MODEL_PRESETS,
  compressImageFile,
  recognizeExamPaper,
  verifyOpenRouterKey
} from './services/aiVisionService.js';
import {
  DEFAULT_EXAM_TYPES,
  DEFAULT_SUBJECTS,
  GRADE_OPTIONS,
  calculatePercentage,
  computeChildPointsSummary,
  encodeRuleCategory,
  evaluateReward,
  formatRuleLabel,
  isSharedRule,
  parseRuleCategory
} from './utils/rewardEngine.js';
import { renderTrendChart } from './utils/chartRenderer.js';

const CUSTOM_SUBJECTS_KEY = 'kids_exam_custom_subjects_v1';

function loadCustomSubjects() {
  try {
    const arr = JSON.parse(localStorage.getItem(CUSTOM_SUBJECTS_KEY) || '[]');
    return Array.isArray(arr) ? arr.map((s) => String(s || '').trim()).filter(Boolean) : [];
  } catch (e) {
    return [];
  }
}

function saveCustomSubject(name) {
  const clean = String(name || '').trim();
  if (!clean) return false;
  const list = loadCustomSubjects();
  if (!list.includes(clean)) {
    list.push(clean);
    try {
      localStorage.setItem(CUSTOM_SUBJECTS_KEY, JSON.stringify(list));
    } catch (e) {}
  }
  return true;
}

// ==================== App State ====================

const urlParams = new URLSearchParams(window.location.search);
const isKidMode = urlParams.get('mode') === 'kid';
const kidUrlChildId = urlParams.get('child_id') || '';
const kidUrlGas = urlParams.get('gas') || '';

const BANK_CATEGORY_PRESETS = {
  deposit: ['🧧 新年利是', '💵 零用錢', '🏆 成績獎金', '🎂 生日利是', '💰 儲錢存入'],
  withdraw: ['🧸 買玩具', '📚 買書/文具', '🍔 小食/飲品', '🎮 遊戲/娛樂', '💵 攞出現金']
};

const state = {
  isKidMode,
  activeView: 'dashboard',
  activeChildId: '',
  filterGrade: '',
  filterSubject: '',
  data: dataService.loadLocalData(),
  draftImage: null, // { dataUrl, base64, mimeType, sizeKB }
  editingRecordId: '',
  modalRecordId: '',
  ruleDraftSubjects: [],
  ruleDraftExamTypes: [],
  bankTxType: 'deposit'
};

// ==================== Helpers ====================

function formatHKD(val) {
  const num = Number(val) || 0;
  const rounded = Math.round(num * 100) / 100;
  const absStr = Number.isInteger(rounded)
    ? Math.abs(rounded).toLocaleString('en-US')
    : Math.abs(rounded).toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 2 });
  return rounded < 0 ? `-HK$ ${absStr}` : `HK$ ${absStr}`;
}

function computeChildBankSummary(childId) {
  let totalIn = 0;
  let totalOut = 0;
  let count = 0;
  for (const tx of state.data.money_transactions || []) {
    if (tx.child_id !== childId) continue;
    count += 1;
    const amt = Math.abs(Number(tx.amount) || 0);
    if (tx.tx_type === 'withdraw') totalOut += amt;
    else totalIn += amt;
  }
  const balance = Math.round((totalIn - totalOut) * 100) / 100;
  return {
    totalIn: Math.round(totalIn * 100) / 100,
    totalOut: Math.round(totalOut * 100) / 100,
    balance,
    count
  };
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function todayStr() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

let toastTimer = null;
function showToast(msg, duration = 2800) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.add('visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('visible'), duration);
}

function setSyncStatus(status, label) {
  const pill = document.getElementById('sync-pill');
  const text = document.getElementById('sync-pill-text');
  if (!pill || !text) return;
  pill.className = `sync-pill ${status}`;
  text.textContent = label;
}

function getActiveChild() {
  return state.data.children.find((c) => c.child_id === state.activeChildId) || state.data.children[0] || null;
}

function getAllSubjects() {
  const set = new Set([...DEFAULT_SUBJECTS, ...loadCustomSubjects()]);
  for (const r of state.data.exam_records) {
    if (r.subject) set.add(String(r.subject).trim());
  }
  for (const rule of state.data.reward_rules || []) {
    const { subjects } = parseRuleCategory(rule);
    subjects.forEach((s) => set.add(s));
  }
  return Array.from(set);
}

// ==================== Initialization ====================

async function init() {
  populateStaticSelects();
  bindEvents();

  if (state.isKidMode) {
    applyKidModeIsolation();
    await loadKidModeData();
  } else {
    state.activeChildId = state.data.children[0]?.child_id || '';
    resetExamForm();
    renderAll();

    if (dataService.isParentCloudReady()) {
      await syncFromCloud(true);
    } else {
      setSyncStatus('local', '本機模式');
    }
  }
}

function applyKidModeIsolation() {
  document.getElementById('app-shell').classList.add('kid-mode');
  document.querySelectorAll('.parent-only').forEach((el) => el.remove());
  document.getElementById('child-switcher').classList.add('hidden');
  document.getElementById('kid-wishlist-card').classList.remove('hidden');
  document.getElementById('kid-bank-card').classList.remove('hidden');
  setSyncStatus('readonly', '小朋友唯讀模式');
}

async function loadKidModeData() {
  setSyncStatus('syncing', '載入成績中…');
  try {
    const res = await dataService.fetchKidReadOnlyData(kidUrlChildId, kidUrlGas);
    const { child, exam_records, redeem_logs, reward_catalog, money_transactions } = res.data || {};
    if (!child) {
      showToast('搵唔到該小朋友嘅檔案，請向家長確認連結', 4500);
      setSyncStatus('err', '找不到檔案');
      return;
    }
    state.data = {
      children: [child],
      exam_records: exam_records || [],
      reward_rules: [],
      redeem_logs: redeem_logs || [],
      reward_catalog: reward_catalog || [],
      money_transactions: money_transactions || []
    };
    state.activeChildId = child.child_id;
    document.getElementById('app-title').textContent = `${child.name} 嘅成績與小銀行`;
    setSyncStatus('readonly', res.source === 'cloud' ? '唯讀・雲端同步' : '唯讀模式');
    renderDashboard();
  } catch (err) {
    console.error(err);
    setSyncStatus('err', '載入失敗');
    showToast(`無法載入成績：${err.message}`, 4500);
  }
}

async function syncFromCloud(silent = false) {
  if (!dataService.isParentCloudReady()) {
    setSyncStatus('local', '本機模式');
    return;
  }
  setSyncStatus('syncing', '同步中…');
  try {
    const res = await dataService.fetchAllData();
    state.data = res.data;
    if (!state.data.children.some((c) => c.child_id === state.activeChildId)) {
      state.activeChildId = state.data.children[0]?.child_id || '';
    }
    setSyncStatus('ok', '雲端已同步');
    renderAll();
    if (!silent) showToast('已從 Google Sheets 同步最新資料');
  } catch (err) {
    console.error(err);
    setSyncStatus('err', '同步失敗');
    if (!silent) showToast(`同步失敗：${err.message}`, 4000);
  }
}

function populateStaticSelects() {
  const gradeOptionsHtml = GRADE_OPTIONS.map((g) => `<option value="${g}">${g}</option>`).join('');
  const examGrade = document.getElementById('exam-grade');
  const childGrade = document.getElementById('child-grade');
  if (examGrade) examGrade.innerHTML = gradeOptionsHtml;
  if (childGrade) childGrade.innerHTML = gradeOptionsHtml;
}

// ==================== Navigation ====================

function switchView(viewName) {
  if (state.isKidMode) return;
  state.activeView = viewName;
  document.querySelectorAll('.view-section').forEach((sec) => {
    sec.classList.toggle('active', sec.id === `view-${viewName}`);
  });
  document.querySelectorAll('.nav-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.view === viewName);
  });

  if (viewName === 'dashboard') renderDashboard();
  if (viewName === 'scan') renderScanContext();
  if (viewName === 'bank') renderBankView();
  if (viewName === 'rules') renderRulesView();
  if (viewName === 'redeem') renderRedeemView();
  if (viewName === 'settings') renderSettingsView();
}

// ==================== Rendering ====================

function renderAll() {
  renderChildSwitcher();
  renderSubjectDatalist();
  renderDashboard();
  if (!state.isKidMode) {
    renderScanContext();
    renderBankView();
    renderRulesView();
    renderRedeemView();
    renderSettingsView();
  }
}

function renderChildSwitcher() {
  const active = getActiveChild();
  if (active) {
    document.documentElement.style.setProperty('--accent-child', active.avatar_color || '#2563EB');
  }
  if (state.isKidMode) return;

  const container = document.getElementById('child-switcher');
  container.innerHTML = state.data.children
    .map((child) => {
      const summary = computeChildPointsSummary(child.child_id, state.data.exam_records, state.data.redeem_logs);
      const isActive = child.child_id === state.activeChildId;
      const initial = escapeHtml(String(child.name || '?').slice(0, 1));
      return `
        <button
          type="button"
          class="child-chip ${isActive ? 'active' : ''}"
          style="--chip-color: ${escapeHtml(child.avatar_color || '#2563EB')};"
          data-child-id="${escapeHtml(child.child_id)}"
        >
          <span class="child-avatar-dot">${initial}</span>
          <span>${escapeHtml(child.name)}</span>
          <span class="child-chip-grade">${escapeHtml(child.current_grade)}・${summary.balance}分</span>
        </button>
      `;
    })
    .join('');

  container.querySelectorAll('.child-chip').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.activeChildId = btn.dataset.childId;
      state.filterGrade = '';
      state.filterSubject = '';
      renderAll();
    });
  });
}

function renderSubjectDatalist() {
  const dl = document.getElementById('subject-datalist');
  if (!dl) return;
  dl.innerHTML = getAllSubjects()
    .map((s) => `<option value="${escapeHtml(s)}"></option>`)
    .join('');
}

function renderDashboard() {
  const child = getActiveChild();
  if (!child) return;

  document.documentElement.style.setProperty('--accent-child', child.avatar_color || '#2563EB');

  const summary = computeChildPointsSummary(child.child_id, state.data.exam_records, state.data.redeem_logs);
  document.getElementById('hero-child-label').textContent = `${child.name}・累積積分結餘`;
  const balEl = document.getElementById('hero-balance');
  balEl.className = `hero-balance ${summary.balance < 0 ? 'negative' : ''}`;
  balEl.innerHTML = `${summary.balance}<span class="hero-unit">分</span>`;
  document.getElementById('hero-grade-badge').textContent = child.current_grade || 'P1';

  document.getElementById('stat-earned').textContent = `+${summary.totalEarned}`;
  document.getElementById('stat-deducted').textContent = `-${summary.totalDeducted}`;
  document.getElementById('stat-spent').textContent = `${summary.totalSpent}`;

  // Goal progress bar (find next unreached reward or cheapest reward)
  const catalog = [...(state.data.reward_catalog || [])].sort((a, b) => Number(a.points_cost) - Number(b.points_cost));
  const nextGoal = catalog.find((item) => Number(item.points_cost) > summary.balance) || catalog[catalog.length - 1];
  const progressWrap = document.getElementById('goal-progress-wrap');
  if (nextGoal) {
    progressWrap.classList.remove('hidden');
    const cost = Math.max(1, Number(nextGoal.points_cost) || 100);
    const pct = Math.max(0, Math.min(100, Math.round((summary.balance / cost) * 100)));
    const remain = Math.max(0, cost - summary.balance);
    document.getElementById('goal-progress-title').textContent =
      remain === 0
        ? `🎉 已達標！可兌換「${nextGoal.icon || '🎁'} ${nextGoal.reward_name}」`
        : `🎯 目標：${nextGoal.icon || '🎁'} ${nextGoal.reward_name}（差 ${remain} 分）`;
    document.getElementById('goal-progress-pct').textContent = `${pct}%`;
    document.getElementById('goal-progress-fill').style.width = `${pct}%`;
  } else {
    progressWrap.classList.add('hidden');
  }

  // Child's records & dynamic filters
  const childRecords = state.data.exam_records.filter((r) => r.child_id === child.child_id);
  const grades = Array.from(new Set(childRecords.map((r) => r.grade).filter(Boolean)));
  const subjects = Array.from(new Set(childRecords.map((r) => r.subject).filter(Boolean)));

  const gradeSel = document.getElementById('filter-grade');
  const subjSel = document.getElementById('filter-subject');
  gradeSel.innerHTML = `<option value="">全部年級</option>` + grades.map((g) => `<option value="${escapeHtml(g)}">${escapeHtml(g)}</option>`).join('');
  subjSel.innerHTML = `<option value="">全部科目</option>` + subjects.map((s) => `<option value="${escapeHtml(s)}">${escapeHtml(s)}</option>`).join('');
  gradeSel.value = grades.includes(state.filterGrade) ? state.filterGrade : '';
  subjSel.value = subjects.includes(state.filterSubject) ? state.filterSubject : '';

  const filtered = childRecords
    .filter((r) => (!gradeSel.value || r.grade === gradeSel.value) && (!subjSel.value || r.subject === subjSel.value))
    .sort((a, b) => String(b.exam_date || '').localeCompare(String(a.exam_date || '')) || String(b.created_at || '').localeCompare(String(a.created_at || '')));

  const passLine = dataService.getSettings().passLine || 60;
  renderTrendChart(document.getElementById('trend-chart-container'), filtered, {
    passLine,
    accentColor: child.avatar_color || '#2563EB',
    onSelectRecord: (rec) => openRecordModal(rec)
  });

  document.getElementById('records-count-subtitle').textContent = `共 ${filtered.length} 筆成績紀錄`;
  const listEl = document.getElementById('exam-records-list');
  if (filtered.length === 0) {
    listEl.innerHTML = `<div class="empty-state">暫時未有成績紀錄${state.isKidMode ? '' : '，點選下方「影卷記分」新增第一份試卷！'}</div>`;
  } else {
    listEl.innerHTML = filtered
      .map((rec) => {
        const pct = Number(rec.percentage) || 0;
        const isPass = pct >= passLine;
        const delta = Number(rec.points_delta) || 0;
        const deltaClass = delta > 0 ? 'pos' : delta < 0 ? 'neg' : 'zero';
        const deltaText = delta > 0 ? `+${delta}分` : `${delta}分`;
        return `
          <div class="record-item" data-record-id="${escapeHtml(rec.record_id)}">
            <div class="record-left">
              <div class="score-ring ${isPass ? 'pass' : 'fail'}">
                <span>${Math.round(pct)}%</span>
                <span class="score-ring-sub">${rec.score}/${rec.max_score}</span>
              </div>
              <div class="record-meta">
                <div class="record-title">
                  <span>${escapeHtml(rec.subject)}</span>
                  <span class="tag-chip">${escapeHtml(rec.exam_type)}</span>
                  <span class="tag-chip">${escapeHtml(rec.grade)}</span>
                </div>
                <div class="record-sub">${escapeHtml(rec.exam_date)}${rec.notes ? `・${escapeHtml(rec.notes)}` : ''}</div>
              </div>
            </div>
            <div class="record-right">
              <span class="points-badge ${deltaClass}">${deltaText}</span>
              ${rec.image_url ? '<span class="paper-thumb-tag">📄 睇試卷</span>' : ''}
            </div>
          </div>
        `;
      })
      .join('');

    listEl.querySelectorAll('.record-item').forEach((el) => {
      el.addEventListener('click', () => {
        const rec = filtered.find((r) => r.record_id === el.dataset.recordId);
        if (rec) openRecordModal(rec);
      });
    });
  }

  // Dashboard Kids Bank summary card (Parent & Kid Mode)
  const bankSummary = computeChildBankSummary(child.child_id);
  const dashBankLabel = document.getElementById('dash-bank-label');
  const dashBankBal = document.getElementById('dash-bank-balance');
  const dashBankSub = document.getElementById('dash-bank-sub');
  if (dashBankLabel && dashBankBal && dashBankSub) {
    dashBankLabel.textContent = `🏦 ${child.name}・爸媽保管戶口結餘`;
    dashBankBal.textContent = formatHKD(bankSummary.balance);
    dashBankSub.textContent = `累計存入 ${formatHKD(bankSummary.totalIn)}・累計提取 ${formatHKD(bankSummary.totalOut)}`;
  }

  // Kid Mode Read-Only Wishlist & Bank Ledger
  if (state.isKidMode) {
    const wishEl = document.getElementById('kid-wishlist-container');
    if (catalog.length === 0) {
      wishEl.innerHTML = '<div class="empty-state">爸爸媽媽仲未設定獎品願望清單</div>';
    } else {
      wishEl.innerHTML = catalog
        .map((item) => {
          const cost = Number(item.points_cost) || 0;
          const enough = summary.balance >= cost;
          const diff = cost - summary.balance;
          return `
            <div class="reward-card">
              <div class="reward-card-left">
                <div class="reward-icon">${escapeHtml(item.icon || '🎁')}</div>
                <div>
                  <div class="reward-name">${escapeHtml(item.reward_name)}</div>
                  <div class="reward-cost">需要 ${cost} 積分</div>
                </div>
              </div>
              <span class="wishlist-status ${enough ? 'ready' : 'need'}">
                ${enough ? '✅ 夠分啦！' : `仲差 ${diff} 分`}
              </span>
            </div>
          `;
        })
        .join('');
    }

    const kidBankList = document.getElementById('kid-bank-list');
    if (kidBankList) {
      const txs = (state.data.money_transactions || [])
        .filter((t) => t.child_id === child.child_id)
        .sort((a, b) => String(b.tx_date || '').localeCompare(String(a.tx_date || '')) || String(b.created_at || '').localeCompare(String(a.created_at || '')));
      if (txs.length === 0) {
        kidBankList.innerHTML = '<div class="empty-state">暫時未有利是或零用錢存提紀錄</div>';
      } else {
        kidBankList.innerHTML = txs
          .map((t) => {
            const isWithdraw = t.tx_type === 'withdraw';
            return `
              <div class="rule-row">
                <div class="rule-info">
                  <div class="rule-title">${escapeHtml(t.category || (isWithdraw ? '提取' : '存入'))}</div>
                  <div class="rule-sub">${escapeHtml(t.tx_date)}${t.notes ? `・${escapeHtml(t.notes)}` : ''}</div>
                </div>
                <span class="points-badge ${isWithdraw ? 'neg' : 'pos'}">${isWithdraw ? '-' : '+'}${formatHKD(t.amount)}</span>
              </div>
            `;
          })
          .join('');
      }
    }
  }
}

// ==================== Kids Bank View (Parent Only) ====================

function renderBankCategoryChips() {
  const wrap = document.getElementById('bank-category-chips');
  if (!wrap) return;
  const presets = BANK_CATEGORY_PRESETS[state.bankTxType] || BANK_CATEGORY_PRESETS.deposit;
  const currentVal = document.getElementById('bank-tx-category')?.value.trim() || '';
  wrap.innerHTML = presets
    .map((label) => {
      const selected = currentVal === label;
      return `<button type="button" class="multi-chip ${selected ? 'selected' : ''}" data-cat="${escapeHtml(label)}">${escapeHtml(label)}</button>`;
    })
    .join('');
  wrap.querySelectorAll('.multi-chip').forEach((btn) => {
    btn.addEventListener('click', () => {
      const catInput = document.getElementById('bank-tx-category');
      if (catInput) catInput.value = btn.dataset.cat;
      renderBankCategoryChips();
    });
  });
}

function updateBankTypeButtons() {
  const depBtn = document.getElementById('btn-tx-deposit');
  const witBtn = document.getElementById('btn-tx-withdraw');
  const saveBtn = document.getElementById('btn-save-bank-tx');
  if (!depBtn || !witBtn || !saveBtn) return;

  const isDeposit = state.bankTxType !== 'withdraw';
  depBtn.className = `tx-type-btn ${isDeposit ? 'active-deposit' : ''}`;
  witBtn.className = `tx-type-btn ${!isDeposit ? 'active-withdraw' : ''}`;
  saveBtn.className = `btn ${isDeposit ? 'btn-success' : 'btn-danger'} btn-block`;
  saveBtn.textContent = isDeposit ? '💾 確認存入 HK$' : '💾 確認提取 HK$';
  renderBankCategoryChips();
}

function renderBankView() {
  const child = getActiveChild();
  if (!child) return;

  const summary = computeChildBankSummary(child.child_id);
  const labelEl = document.getElementById('bank-hero-label');
  const balEl = document.getElementById('bank-hero-balance');
  if (labelEl) labelEl.textContent = `🏦 ${child.name}・爸媽保管戶口結餘`;
  if (balEl) {
    balEl.className = `hero-balance ${summary.balance < 0 ? 'negative' : ''}`;
    balEl.textContent = formatHKD(summary.balance);
  }
  const inEl = document.getElementById('bank-stat-in');
  const outEl = document.getElementById('bank-stat-out');
  const cntEl = document.getElementById('bank-stat-count');
  if (inEl) inEl.textContent = `+${formatHKD(summary.totalIn)}`;
  if (outEl) outEl.textContent = `-${formatHKD(summary.totalOut)}`;
  if (cntEl) cntEl.textContent = `${summary.count} 筆`;

  const subEl = document.getElementById('bank-form-subtitle');
  if (subEl) subEl.textContent = `操作戶口：${child.name}（${child.current_grade}）`;

  const dateInput = document.getElementById('bank-tx-date');
  if (dateInput && !dateInput.value) dateInput.value = todayStr();

  updateBankTypeButtons();

  const txs = (state.data.money_transactions || [])
    .filter((t) => t.child_id === child.child_id)
    .sort((a, b) => String(b.tx_date || '').localeCompare(String(a.tx_date || '')) || String(b.created_at || '').localeCompare(String(a.created_at || '')));

  const countSub = document.getElementById('bank-tx-count-sub');
  if (countSub) countSub.textContent = `共 ${txs.length} 筆存提紀錄`;

  const listEl = document.getElementById('bank-tx-list');
  if (!listEl) return;
  if (txs.length === 0) {
    listEl.innerHTML = '<div class="empty-state">暫時未有存提紀錄，可喺上方存入新年利是或零用錢！</div>';
    return;
  }

  listEl.innerHTML = txs
    .map((t) => {
      const isWithdraw = t.tx_type === 'withdraw';
      return `
        <div class="rule-row">
          <div class="rule-info">
            <div class="rule-title">${escapeHtml(t.category || (isWithdraw ? '提取' : '存入'))}</div>
            <div class="rule-sub">${escapeHtml(t.tx_date)}${t.notes ? `・${escapeHtml(t.notes)}` : ''}</div>
          </div>
          <div style="display:flex; align-items:center; gap:6px; flex-shrink:0;">
            <span class="points-badge ${isWithdraw ? 'neg' : 'pos'}">${isWithdraw ? '-' : '+'}${formatHKD(t.amount)}</span>
            <button type="button" class="btn btn-danger btn-sm btn-del-bank-tx" data-tx-id="${escapeHtml(t.tx_id)}">刪除</button>
          </div>
        </div>
      `;
    })
    .join('');

  listEl.querySelectorAll('.btn-del-bank-tx').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const txId = btn.dataset.txId;
      const target = txs.find((t) => t.tx_id === txId);
      if (!target) return;
      const actionLabel = target.tx_type === 'withdraw' ? '提取' : '存入';
      if (!confirm(`確定刪除呢筆「${target.category}（${actionLabel} ${formatHKD(target.amount)}）」紀錄？戶口結餘會自動重新計算。`)) {
        return;
      }
      try {
        await dataService.deleteMoneyTx(txId);
        state.data.money_transactions = (state.data.money_transactions || []).filter((t) => t.tx_id !== txId);
        dataService.saveLocalData(state.data);
        renderAll();
        showToast('已刪除該筆存提紀錄並更新結餘');
      } catch (err) {
        showToast(`刪除失敗：${err.message}`, 4000);
      }
    });
  });
}

// ==================== Scan & Exam Form (Parent Only) ====================

function renderScanContext() {
  const child = getActiveChild();
  if (!child) return;
  document.getElementById('scan-child-hint').textContent = `記錄對象：${child.name}（${child.current_grade}）`;
  if (!state.editingRecordId && !document.getElementById('exam-grade').value) {
    document.getElementById('exam-grade').value = child.current_grade || 'P1';
  }
  updateLiveRewardPreview();
}

function resetExamForm() {
  const child = getActiveChild();
  state.editingRecordId = '';
  state.draftImage = null;
  document.getElementById('exam-record-id').value = '';
  document.getElementById('scan-form-title').textContent = '📷 影卷自動識別並記分';
  document.getElementById('exam-date').value = todayStr();
  document.getElementById('exam-grade').value = child?.current_grade || 'P1';
  document.getElementById('exam-subject').value = '';
  document.getElementById('exam-type').value = '測驗';
  document.getElementById('exam-score').value = '';
  document.getElementById('exam-max-score').value = '100';
  document.getElementById('exam-points-override').value = '';
  document.getElementById('exam-notes').value = '';
  document.getElementById('paper-preview-wrap').classList.remove('visible');
  document.getElementById('paper-preview-img').src = '';
  hideOcrBanner();
  updateLiveRewardPreview();
}

function loadRecordIntoForm(rec) {
  state.editingRecordId = rec.record_id;
  state.draftImage = null;
  document.getElementById('exam-record-id').value = rec.record_id;
  document.getElementById('scan-form-title').textContent = '✏️ 修改成績紀錄';
  document.getElementById('exam-date').value = rec.exam_date || todayStr();
  document.getElementById('exam-grade').value = rec.grade || 'P1';
  document.getElementById('exam-subject').value = rec.subject || '';
  document.getElementById('exam-type').value = rec.exam_type || '測驗';
  document.getElementById('exam-score').value = rec.score;
  document.getElementById('exam-max-score').value = rec.max_score || 100;
  document.getElementById('exam-points-override').value = rec.points_delta;
  document.getElementById('exam-notes').value = rec.notes || '';

  if (rec.image_url) {
    document.getElementById('paper-preview-img').src = rec.image_url;
    document.getElementById('paper-preview-wrap').classList.add('visible');
  } else {
    document.getElementById('paper-preview-wrap').classList.remove('visible');
  }
  hideOcrBanner();
  updateLiveRewardPreview();
  switchView('scan');
}

function updateLiveRewardPreview() {
  const scoreVal = document.getElementById('exam-score')?.value;
  const maxVal = document.getElementById('exam-max-score')?.value;
  const subject = document.getElementById('exam-subject')?.value || '';
  const examType = document.getElementById('exam-type')?.value || '';
  const box = document.getElementById('reward-preview-box');
  const pctEl = document.getElementById('reward-preview-pct');
  const reasonEl = document.getElementById('reward-preview-reason');
  const ptsEl = document.getElementById('reward-preview-pts');

  if (!box) return;
  if (scoreVal === '' || !Number(maxVal)) {
    box.className = 'reward-preview-box';
    pctEl.textContent = '得分百分比：--%';
    reasonEl.textContent = '輸入分數後將自動套用獎勵 / 唔合格扣減規則';
    ptsEl.textContent = '0 分';
    return;
  }

  const pct = calculatePercentage(scoreVal, maxVal);
  const passLine = dataService.getSettings().passLine || 60;
  const activeChild = getActiveChild();
  const res = evaluateReward({
    childId: activeChild?.child_id || '',
    subject,
    examType,
    percentage: pct,
    rules: state.data.reward_rules,
    passLine
  });

  pctEl.textContent = `得分百分比：${pct}%（${res.isPass ? '合格' : '唔合格'}）`;
  reasonEl.textContent = res.reason;
  const sign = res.points > 0 ? `+${res.points}` : `${res.points}`;
  ptsEl.textContent = `${sign} 分`;
  box.className = `reward-preview-box ${res.points > 0 ? 'pos' : res.points < 0 ? 'neg' : ''}`;
}

function showOcrBanner(msg, { loading = false, isError = false } = {}) {
  const banner = document.getElementById('ocr-status-banner');
  const spinner = document.getElementById('ocr-spinner');
  const text = document.getElementById('ocr-status-text');
  banner.classList.add('visible');
  banner.classList.toggle('error', isError);
  spinner.style.display = loading ? 'inline-block' : 'none';
  text.textContent = msg;
}

function hideOcrBanner() {
  document.getElementById('ocr-status-banner')?.classList.remove('visible');
}

async function handlePaperFileSelected(file) {
  if (!file) return;
  if (!file.type.startsWith('image/')) {
    showToast('請選擇圖片檔案（JPG / PNG / HEIC）');
    return;
  }

  try {
    showOcrBanner('正在壓縮試卷相片以加快 AI 識別…', { loading: true });
    const compressed = await compressImageFile(file);
    state.draftImage = compressed;
    document.getElementById('paper-preview-img').src = compressed.dataUrl;
    document.getElementById('paper-preview-wrap').classList.add('visible');
    await runAiOcrOnDraft();
  } catch (err) {
    showOcrBanner(`處理圖片失敗：${err.message}`, { isError: true });
  }
}

async function runAiOcrOnDraft() {
  if (!state.draftImage?.base64) {
    showToast('請先影相或選擇試卷相片');
    return;
  }
  const child = getActiveChild();
  const settings = dataService.getSettings();
  const hasLocalKey = Boolean((settings.aiApiKey || '').trim());
  const hasCloud = dataService.isParentCloudReady();

  if (!hasLocalKey && !hasCloud) {
    showOcrBanner('尚未填寫 AI API Key，亦未連線雲端 Apps Script：請前往「設定」連線雲端或輸入 API Key。', { isError: true });
    return;
  }

  try {
    let parsed;
    let usedModel;
    if (hasLocalKey) {
      const result = await recognizeExamPaper({
        base64: state.draftImage.base64,
        mimeType: state.draftImage.mimeType,
        aiSettings: settings,
        defaultGrade: child?.current_grade || 'P1',
        onStatus: (msg) => showOcrBanner(msg, { loading: true })
      });
      parsed = result.parsed;
      usedModel = result.usedModel;
    } else {
      showOcrBanner('正透過私人雲端後端（Apps Script）呼叫 AI 分析試卷（約需 3–10 秒）…', { loading: true });
      const result = await dataService.ocrExamPaperCloud({
        base64: state.draftImage.base64,
        mimeType: state.draftImage.mimeType,
        model: settings.aiModel,
        defaultGrade: child?.current_grade || 'P1'
      });
      parsed = result.parsed;
      usedModel = `${result.usedModel}（雲端安全代理）`;
    }

    if (parsed.exam_date && /^\d{4}-\d{2}-\d{2}$/.test(String(parsed.exam_date))) {
      document.getElementById('exam-date').value = parsed.exam_date;
    }
    if (parsed.subject) {
      document.getElementById('exam-subject').value = String(parsed.subject).trim();
    }
    if (parsed.exam_type && ['默書', '小測', '測驗', '考試'].includes(parsed.exam_type)) {
      document.getElementById('exam-type').value = parsed.exam_type;
    }
    if (parsed.grade && GRADE_OPTIONS.includes(String(parsed.grade).toUpperCase())) {
      document.getElementById('exam-grade').value = String(parsed.grade).toUpperCase();
    } else if (child?.current_grade) {
      document.getElementById('exam-grade').value = child.current_grade;
    }
    if (parsed.score !== null && parsed.score !== undefined && !isNaN(Number(parsed.score))) {
      document.getElementById('exam-score').value = Number(parsed.score);
    }
    if (parsed.max_score && !isNaN(Number(parsed.max_score)) && Number(parsed.max_score) > 0) {
      document.getElementById('exam-max-score').value = Number(parsed.max_score);
    }
    if (parsed.notes) {
      document.getElementById('exam-notes').value = String(parsed.notes).trim();
    }
    document.getElementById('exam-points-override').value = '';
    updateLiveRewardPreview();
    showOcrBanner(`AI 識別完成（使用 ${usedModel}）！請核對欄位後按儲存。`);
    showToast('試卷 AI 識別完成！');
  } catch (err) {
    console.error('OCR Error:', err);
    showOcrBanner(`AI 識別失敗：${err.message}（你仍可手動填寫）`, { isError: true });
  }
}

// ==================== Rules View (Parent Only) ====================

function populateRuleChildSelect(selectedValue = null) {
  const sel = document.getElementById('rule-child-id');
  if (!sel) return;
  const active = getActiveChild();
  const options = [
    ...state.data.children.map(
      (c) => `<option value="${escapeHtml(c.child_id)}">${escapeHtml(c.name)}（${escapeHtml(c.current_grade)}）專屬</option>`
    ),
    `<option value="*">全部小朋友共用（預設）</option>`
  ];
  sel.innerHTML = options.join('');
  sel.value = selectedValue !== null ? selectedValue : active?.child_id || '*';
}

function renderRuleChips() {
  const subjWrap = document.getElementById('rule-subject-chips');
  const typeWrap = document.getElementById('rule-exam-type-chips');
  if (subjWrap) {
    const subjects = getAllSubjects();
    subjWrap.innerHTML = subjects
      .map((s) => {
        const selected = state.ruleDraftSubjects.includes(s);
        return `<button type="button" class="multi-chip ${selected ? 'selected' : ''}" data-subject="${escapeHtml(s)}">${escapeHtml(s)}</button>`;
      })
      .join('');
    subjWrap.querySelectorAll('.multi-chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        const val = btn.dataset.subject;
        if (state.ruleDraftSubjects.includes(val)) {
          state.ruleDraftSubjects = state.ruleDraftSubjects.filter((x) => x !== val);
        } else {
          state.ruleDraftSubjects = [...state.ruleDraftSubjects, val];
        }
        renderRuleChips();
      });
    });
  }

  if (typeWrap) {
    typeWrap.innerHTML = DEFAULT_EXAM_TYPES.map((t) => {
      const selected = state.ruleDraftExamTypes.includes(t);
      return `<button type="button" class="multi-chip ${selected ? 'selected' : ''}" data-exam-type="${escapeHtml(t)}">${escapeHtml(t)}</button>`;
    }).join('');
    typeWrap.querySelectorAll('.multi-chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        const val = btn.dataset.examType;
        if (state.ruleDraftExamTypes.includes(val)) {
          state.ruleDraftExamTypes = state.ruleDraftExamTypes.filter((x) => x !== val);
        } else {
          state.ruleDraftExamTypes = [...state.ruleDraftExamTypes, val];
        }
        renderRuleChips();
      });
    });
  }
}

function resetRuleForm() {
  const form = document.getElementById('rule-form');
  if (form) form.reset();
  const editInput = document.getElementById('rule-edit-id');
  if (editInput) {
    editInput.value = '';
    delete editInput.dataset.sourceSharedId;
  }
  state.ruleDraftSubjects = [];
  state.ruleDraftExamTypes = [];
  populateRuleChildSelect();
  renderRuleChips();
  const titleEl = document.getElementById('rule-form-title');
  if (titleEl) titleEl.textContent = '➕ 新增獎勵 / 唔合格扣減規則';
  const saveBtn = document.getElementById('btn-save-rule');
  if (saveBtn) saveBtn.textContent = '新增規則';
  document.getElementById('btn-cancel-rule-edit')?.classList.add('hidden');
}

function loadRuleIntoForm(rule) {
  const activeChild = getActiveChild();
  const editInput = document.getElementById('rule-edit-id');
  const editingSharedForActiveChild = isSharedRule(rule) && Boolean(activeChild);

  if (editingSharedForActiveChild) {
    // 點擊「全部共用」規則編輯時，預設只為目前小朋友建立專屬副本，唔會改動其他小朋友！
    editInput.value = '';
    editInput.dataset.sourceSharedId = rule.rule_id;
    populateRuleChildSelect(activeChild.child_id);
  } else {
    editInput.value = rule.rule_id;
    delete editInput.dataset.sourceSharedId;
    populateRuleChildSelect(isSharedRule(rule) ? '*' : rule.child_id);
  }

  const parsed = parseRuleCategory(rule);
  state.ruleDraftSubjects = [...parsed.subjects];
  state.ruleDraftExamTypes = [...parsed.examTypes];
  renderRuleChips();

  document.getElementById('rule-min-pct').value = rule.min_pct;
  document.getElementById('rule-max-pct').value = rule.max_pct;
  document.getElementById('rule-points').value = rule.points;
  document.getElementById('rule-desc').value = rule.description || '';

  if (editingSharedForActiveChild) {
    document.getElementById('rule-form-title').textContent = `✏️ 為「${activeChild.name}」自訂此規則（唔影響其他人）`;
    document.getElementById('btn-save-rule').textContent = `儲存為 ${activeChild.name} 專屬規則`;
  } else {
    document.getElementById('rule-form-title').textContent = '✏️ 修改獎勵 / 扣減規則';
    document.getElementById('btn-save-rule').textContent = '儲存修改';
  }
  document.getElementById('btn-cancel-rule-edit')?.classList.remove('hidden');
  document.getElementById('rule-form-card')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function ruleSignature(r) {
  const { subjects, examTypes } = parseRuleCategory(r);
  return `${[...subjects].sort().join(',')}|${[...examTypes].sort().join(',')}|${Number(r.min_pct)}|${Number(r.max_pct)}`;
}

function getEffectiveRulesForChild(childId) {
  const ownRules = (state.data.reward_rules || []).filter(
    (r) => childId && String(r.child_id || '').trim() === childId
  );
  const ownSignatures = new Set(ownRules.map(ruleSignature));
  const sharedRules = (state.data.reward_rules || []).filter(
    (r) => isSharedRule(r) && !ownSignatures.has(ruleSignature(r))
  );
  return [...ownRules, ...sharedRules];
}

function renderRulesView() {
  const settings = dataService.getSettings();
  document.getElementById('setting-pass-line').value = settings.passLine || 60;

  const activeChild = getActiveChild();
  const editInput = document.getElementById('rule-edit-id');
  const isEditing = Boolean(editInput?.value || editInput?.dataset.sourceSharedId);
  if (!isEditing) {
    populateRuleChildSelect();
  }
  renderRuleChips();

  // 更新「複製他人規則」下拉選單
  const copySel = document.getElementById('copy-rules-source');
  const copyBtn = document.getElementById('btn-duplicate-child-rules');
  const transferSub = document.getElementById('rule-transfer-subtitle');
  if (copySel && activeChild) {
    const others = state.data.children.filter((c) => c.child_id !== activeChild.child_id);
    if (others.length === 0) {
      copySel.innerHTML = '<option value="">未有其他小朋友檔案</option>';
      if (copyBtn) copyBtn.disabled = true;
    } else {
      copySel.innerHTML = others
        .map((c) => {
          const count = getEffectiveRulesForChild(c.child_id).length;
          return `<option value="${escapeHtml(c.child_id)}">${escapeHtml(c.name)}（${escapeHtml(c.current_grade)}・共 ${count} 條規則）</option>`;
        })
        .join('');
      if (copyBtn) copyBtn.disabled = false;
    }
    if (transferSub) {
      transferSub.textContent = `目標對象：${activeChild.name}（複製或匯入嘅規則會成為 ${activeChild.name} 專屬，唔影響其他人）`;
    }
  }

  const titleEl = document.getElementById('rules-list-title');
  const subEl = document.getElementById('rules-list-subtitle');
  if (activeChild && titleEl && subEl) {
    titleEl.textContent = `📋 ${activeChild.name} 適用嘅獎勵與扣減規則`;
    subEl.textContent = `點選任何規則按「編輯」只會修改 ${activeChild.name} 專屬規則，唔會影響其他小朋友`;
  }

  const container = document.getElementById('rules-list-container');
  const rules = activeChild ? getEffectiveRulesForChild(activeChild.child_id) : [...(state.data.reward_rules || [])];

  if (rules.length === 0) {
    container.innerHTML = '<div class="empty-state">暫時未有獎勵規則，請於上方新增。</div>';
    return;
  }

  // 排序：目前小朋友專屬規則優先 -> 全部共用；同層再按 both -> subject -> exam_type -> all，min_pct 降序
  const catOrder = { both: 0, subject: 1, exam_type: 2, all: 3 };
  rules.sort((a, b) => {
    const aOwn = !isSharedRule(a) ? 0 : 1;
    const bOwn = !isSharedRule(b) ? 0 : 1;
    if (aOwn !== bOwn) return aOwn - bOwn;
    return (catOrder[a.category_type] ?? 9) - (catOrder[b.category_type] ?? 9) || Number(b.min_pct) - Number(a.min_pct);
  });

  const childMap = new Map(state.data.children.map((c) => [c.child_id, c]));

  container.innerHTML = rules
    .map((rule) => {
      const pts = Number(rule.points) || 0;
      const badgeClass = pts > 0 ? 'pos' : pts < 0 ? 'neg' : 'zero';
      const ownerChild = !isSharedRule(rule) ? childMap.get(rule.child_id) : null;
      const ownerBadge = ownerChild
        ? `<span class="tag-chip" style="background:${escapeHtml(ownerChild.avatar_color)}20; color:${escapeHtml(ownerChild.avatar_color)};">${escapeHtml(ownerChild.name)}專屬</span>`
        : `<span class="tag-chip">預設共用</span>`;
      return `
        <div class="rule-row">
          <div class="rule-info">
            <div class="rule-title" style="display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
              ${ownerBadge}
              <span>${escapeHtml(rule.description || formatRuleLabel(rule, ownerChild?.name))}</span>
            </div>
            <div class="rule-sub">${escapeHtml(formatRuleLabel(rule, ownerChild?.name))}</div>
          </div>
          <div style="display:flex; align-items:center; gap:6px; flex-shrink:0;">
            <span class="points-badge ${badgeClass}">${pts > 0 ? `+${pts}` : pts}分</span>
            <button type="button" class="btn btn-secondary btn-sm btn-edit-rule" data-rule-id="${escapeHtml(rule.rule_id)}">編輯</button>
            <button type="button" class="btn btn-danger btn-sm btn-del-rule" data-rule-id="${escapeHtml(rule.rule_id)}">刪除</button>
          </div>
        </div>
      `;
    })
    .join('');

  container.querySelectorAll('.btn-edit-rule').forEach((btn) => {
    btn.addEventListener('click', () => {
      const rule = state.data.reward_rules.find((r) => r.rule_id === btn.dataset.ruleId);
      if (rule) loadRuleIntoForm(rule);
    });
  });

  container.querySelectorAll('.btn-del-rule').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const ruleId = btn.dataset.ruleId;
      if (!confirm('確定要刪除此獎勵規則？')) return;
      try {
        await dataService.deleteRewardRule(ruleId);
        state.data.reward_rules = state.data.reward_rules.filter((r) => r.rule_id !== ruleId);
        dataService.saveLocalData(state.data);
        if (document.getElementById('rule-edit-id')?.value === ruleId) {
          resetRuleForm();
        }
        renderRulesView();
        showToast('已刪除規則');
      } catch (err) {
        showToast(`刪除失敗：${err.message}`, 4000);
      }
    });
  });
}

// ==================== Redeem Store View (Parent Only) ====================

function extractRewardCashAmount(item) {
  if (!item) return 0;
  const explicit = Number(item.cash_amount);
  if (Number.isFinite(explicit) && explicit > 0) return Math.round(explicit * 100) / 100;
  const name = String(item.reward_name || '');
  const match = name.match(/(?:HK\$|\$|港幣)\s*(\d+(?:\.\d{1,2})?)|(\d+(?:\.\d{1,2})?)\s*(?:蚊|元)/i);
  if (match) {
    const val = Number(match[1] || match[2]);
    if (Number.isFinite(val) && val > 0) return Math.round(val * 100) / 100;
  }
  return 0;
}

function renderRedeemView() {
  const child = getActiveChild();
  if (!child) return;
  const summary = computeChildPointsSummary(child.child_id, state.data.exam_records, state.data.redeem_logs);
  document.getElementById('redeem-balance-hint').textContent = `${child.name} 目前結餘：${summary.balance} 積分`;

  const catalogEl = document.getElementById('redeem-catalog-list');
  const catalog = state.data.reward_catalog || [];
  if (catalog.length === 0) {
    catalogEl.innerHTML = '<div class="empty-state">尚未建立獎品項目，請於下方新增。</div>';
  } else {
    catalogEl.innerHTML = catalog
      .map((item) => {
        const cost = Number(item.points_cost) || 0;
        const canRedeem = summary.balance >= cost;
        const cashAmt = extractRewardCashAmount(item);
        const cashBadge =
          cashAmt > 0
            ? `<span class="tag-chip" style="background:var(--success-soft); color:var(--success); margin-left:4px;">🏦 自動存 ${formatHKD(cashAmt)}</span>`
            : '';
        return `
          <div class="reward-card">
            <div class="reward-card-left">
              <div class="reward-icon">${escapeHtml(item.icon || '🎁')}</div>
              <div>
                <div class="reward-name">${escapeHtml(item.reward_name)}</div>
                <div class="reward-cost">${cost} 積分${cashBadge}</div>
              </div>
            </div>
            <div style="display:flex; gap:6px; align-items:center;">
              <button
                type="button"
                class="btn btn-success btn-sm btn-redeem-now"
                data-reward-id="${escapeHtml(item.reward_id)}"
                ${canRedeem ? '' : 'disabled'}
              >兌換</button>
              <button
                type="button"
                class="btn btn-danger btn-sm btn-del-reward-item"
                data-reward-id="${escapeHtml(item.reward_id)}"
                title="移除獎品"
              >✕</button>
            </div>
          </div>
        `;
      })
      .join('');

    catalogEl.querySelectorAll('.btn-redeem-now').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const item = catalog.find((i) => i.reward_id === btn.dataset.rewardId);
        if (!item) return;
        const cashAmt = extractRewardCashAmount(item);
        const confirmMsg =
          cashAmt > 0
            ? `確定為「${child.name}」兌換「${item.reward_name}」（扣除 ${item.points_cost} 積分，並自動存入 ${formatHKD(cashAmt)} 到爸媽保管戶口）？`
            : `確定為「${child.name}」兌換「${item.reward_name}」（扣除 ${item.points_cost} 積分）？`;
        if (!confirm(confirmMsg)) return;

        const log = {
          redeem_id: `rdm_${Date.now().toString(36)}`,
          child_id: child.child_id,
          redeem_date: todayStr(),
          reward_name: item.reward_name,
          points_spent: Number(item.points_cost) || 0
        };
        try {
          const saved = await dataService.redeemReward(log);
          state.data.redeem_logs.unshift(saved);

          if (cashAmt > 0) {
            const bankTx = {
              tx_id: `tx_${Date.now().toString(36)}_rw`,
              child_id: child.child_id,
              tx_date: todayStr(),
              tx_type: 'deposit',
              amount: cashAmt,
              category: '🏆 積分兌換現金',
              notes: `兌換獎賞：${item.reward_name}（-${item.points_cost}分）`,
              created_at: new Date().toISOString()
            };
            const savedTx = await dataService.saveMoneyTx(bankTx);
            if (!Array.isArray(state.data.money_transactions)) state.data.money_transactions = [];
            state.data.money_transactions.unshift(savedTx);
          }

          dataService.saveLocalData(state.data);
          renderAll();
          showToast(
            cashAmt > 0
              ? `已兌換「${item.reward_name}」並自動存入 ${formatHKD(cashAmt)} 到小銀行！`
              : `已成功為 ${child.name} 兌換「${item.reward_name}」！`,
            3800
          );
        } catch (err) {
          showToast(`兌換失敗：${err.message}`, 4000);
        }
      });
    });

    catalogEl.querySelectorAll('.btn-del-reward-item').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.dataset.rewardId;
        if (!confirm('確定從商店移除此獎品？')) return;
        try {
          await dataService.deleteRewardCatalogItem(id);
          state.data.reward_catalog = state.data.reward_catalog.filter((i) => i.reward_id !== id);
          dataService.saveLocalData(state.data);
          renderRedeemView();
          showToast('已移除獎品');
        } catch (err) {
          showToast(`移除失敗：${err.message}`, 4000);
        }
      });
    });
  }

  const logs = state.data.redeem_logs
    .filter((l) => l.child_id === child.child_id)
    .sort((a, b) => String(b.redeem_date || '').localeCompare(String(a.redeem_date || '')));
  const logsEl = document.getElementById('redeem-logs-list');
  if (logs.length === 0) {
    logsEl.innerHTML = '<div class="empty-state">暫時未有獎品兌換紀錄</div>';
  } else {
    logsEl.innerHTML = logs
      .map(
        (l) => `
          <div class="rule-row">
            <div class="rule-info">
              <div class="rule-title">🎁 ${escapeHtml(l.reward_name)}</div>
              <div class="rule-sub">兌換日期：${escapeHtml(l.redeem_date)}</div>
            </div>
            <div style="display:flex; align-items:center; gap:6px; flex-shrink:0;">
              <span class="points-badge neg">-${l.points_spent}分</span>
              <button type="button" class="btn btn-danger btn-sm btn-del-redeem-log" data-redeem-id="${escapeHtml(l.redeem_id)}">刪除</button>
            </div>
          </div>
        `
      )
      .join('');

    logsEl.querySelectorAll('.btn-del-redeem-log').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const redeemId = btn.dataset.redeemId;
        const target = logs.find((l) => l.redeem_id === redeemId);
        if (!target) return;
        if (!confirm(`確定要刪除「${target.reward_name}」兌換紀錄？已扣除嘅 ${target.points_spent} 積分將會退回結餘。`)) return;
        try {
          await dataService.deleteRedeemLog(redeemId);
          state.data.redeem_logs = state.data.redeem_logs.filter((l) => l.redeem_id !== redeemId);
          dataService.saveLocalData(state.data);
          renderAll();
          showToast(`已刪除兌換紀錄並退回 ${target.points_spent} 積分`);
        } catch (err) {
          showToast(`刪除失敗：${err.message}`, 4000);
        }
      });
    });
  }
}

// ==================== Settings View (Parent Only) ====================

function buildKidReadOnlyLink(childId) {
  const url = new URL(window.location.href);
  url.search = '';
  url.hash = '';
  url.searchParams.set('mode', 'kid');
  url.searchParams.set('child_id', childId);
  const gasUrl = dataService.getSettings().gasUrl?.trim();
  if (gasUrl) {
    url.searchParams.set('gas', gasUrl);
  }
  return url.toString();
}

function renderAiProviderFields(provider, currentModel) {
  const prov = provider || 'openrouter';
  const customWrap = document.getElementById('custom-endpoint-field');
  const keyLabel = document.getElementById('label-ai-key');
  const keyInput = document.getElementById('setting-ai-key');
  const keyHint = document.getElementById('hint-ai-key');
  const presetSelect = document.getElementById('setting-ai-model-preset');
  const modelInput = document.getElementById('setting-ai-model');

  customWrap.style.display = prov === 'custom' ? 'flex' : 'none';

  if (prov === 'openrouter') {
    keyLabel.textContent = 'OpenRouter API Key';
    keyInput.placeholder = 'sk-or-v1-...（沿用食飯分賬 App 同一組 Key）';
    keyHint.innerHTML =
      'API Key 只儲存於此瀏覽器本機（localStorage），唔會寫入公開程式碼。可直接沿用食飯分賬 App 嘅 Key，或前往 <a href="https://openrouter.ai/keys" target="_blank" rel="noopener noreferrer" style="color:var(--brand-primary); font-weight:700;">openrouter.ai/keys</a> 免費建立（香港免 VPN 直連）。';
  } else if (prov === 'gemini') {
    keyLabel.textContent = 'Google Gemini API Key';
    keyInput.placeholder = 'AIzaSy...（需位於支援地區）';
    keyHint.textContent = 'API Key 只儲存於此瀏覽器本機；若於受限地區建議轉用 OpenRouter。';
  } else {
    keyLabel.textContent = '自訂供應商 API Key';
    keyInput.placeholder = '輸入該平台嘅 Bearer API Key';
    keyHint.textContent = '支援任何相容 OpenAI Chat Completions 視覺格式嘅供應商（智譜 AI、通義千問、OpenAI 等）。';
  }

  const presets = AI_MODEL_PRESETS[prov] || AI_MODEL_PRESETS.openrouter;
  presetSelect.innerHTML =
    presets.map((p) => `<option value="${escapeHtml(p.value)}">${escapeHtml(p.label)}</option>`).join('') +
    '<option value="__custom__">自訂其他模型 ID（於下方手動輸入）</option>';

  const effectiveModel = currentModel || presets[0].value;
  const matched = presets.some((p) => p.value === effectiveModel);
  presetSelect.value = matched ? effectiveModel : '__custom__';
  modelInput.value = effectiveModel;
}

function renderSettingsView() {
  const settings = dataService.getSettings();

  // Children list & Kid read-only links
  const listEl = document.getElementById('settings-children-list');
  listEl.innerHTML = state.data.children
    .map(
      (child) => `
        <div class="child-manage-row">
          <div style="display:flex; align-items:center; gap:10px; min-width:0;">
            <span class="child-avatar-dot" style="--chip-color:${escapeHtml(child.avatar_color)}; width:30px; height:30px; font-size:0.85rem;">
              ${escapeHtml(String(child.name).slice(0, 1))}
            </span>
            <div>
              <div style="font-weight:800; font-size:0.9rem;">${escapeHtml(child.name)} <span class="tag-chip">${escapeHtml(child.current_grade)}</span></div>
              <div class="field-hint">ID: ${escapeHtml(child.child_id)}</div>
            </div>
          </div>
          <div style="display:flex; gap:6px; flex-wrap:wrap; justify-content:flex-end;">
            <button type="button" class="btn btn-primary btn-sm btn-copy-kid-link" data-child-id="${escapeHtml(child.child_id)}">🔗 複製唯讀連結</button>
            <button type="button" class="btn btn-secondary btn-sm btn-edit-child" data-child-id="${escapeHtml(child.child_id)}">編輯</button>
          </div>
        </div>
      `
    )
    .join('');

  listEl.querySelectorAll('.btn-copy-kid-link').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const child = state.data.children.find((c) => c.child_id === btn.dataset.childId);
      const link = buildKidReadOnlyLink(btn.dataset.childId);
      try {
        await navigator.clipboard.writeText(link);
        showToast(`已複製「${child?.name || ''}」專屬唯讀連結！可直接 WhatsApp 傳給小朋友`);
      } catch (e) {
        prompt(`請複製「${child?.name || ''}」專屬唯讀連結：`, link);
      }
    });
  });

  listEl.querySelectorAll('.btn-edit-child').forEach((btn) => {
    btn.addEventListener('click', () => {
      const child = state.data.children.find((c) => c.child_id === btn.dataset.childId);
      if (!child) return;
      document.getElementById('child-edit-id').value = child.child_id;
      document.getElementById('child-name').value = child.name;
      document.getElementById('child-grade').value = child.current_grade || 'P1';
      document.getElementById('child-color').value = child.avatar_color || '#2563EB';
      document.getElementById('btn-cancel-child-edit').classList.remove('hidden');
      document.getElementById('btn-save-child').textContent = '更新小朋友檔案';
    });
  });

  // Cloud settings
  document.getElementById('setting-gas-url').value = settings.gasUrl || '';
  document.getElementById('setting-passcode').value = settings.passcode || '';
  document.getElementById('setting-remember-device').checked = Boolean(settings.rememberDevice);

  const statusBox = document.getElementById('cloud-status-box');
  if (dataService.isParentCloudReady()) {
    statusBox.className = 'status-box ok';
    statusBox.textContent = '已連接 Google Apps Script 雲端後端，所有成績、獎勵規則、兌換紀錄及試卷相片均會自動同步至 Google Sheets 與 Drive (Exam_Papers)。';
  } else {
    statusBox.className = 'status-box warn';
    statusBox.textContent = '尚未設定 Web App URL 或家長通行碼，目前資料暫存於此瀏覽器本機。完成部署後貼上 URL 即可跨裝置同步。';
  }

  // AI settings
  document.getElementById('setting-ai-provider').value = settings.aiProvider || 'openrouter';
  document.getElementById('setting-ai-endpoint').value = settings.aiCustomEndpoint || '';
  document.getElementById('setting-ai-key').value = settings.aiApiKey || '';
  renderAiProviderFields(settings.aiProvider || 'openrouter', settings.aiModel);
}

// ==================== Modal ====================

function openRecordModal(rec) {
  state.modalRecordId = rec.record_id;
  document.getElementById('modal-title').textContent = `${rec.subject}・${rec.exam_type}（${rec.grade}）`;
  const delta = Number(rec.points_delta) || 0;
  const deltaStr = delta > 0 ? `+${delta} 積分` : `${delta} 積分`;
  document.getElementById('modal-body').innerHTML = `
    <div style="display:grid; grid-template-columns:1fr 1fr; gap:8px; margin-bottom:10px; font-size:0.86rem;">
      <div><strong>評估日期：</strong>${escapeHtml(rec.exam_date)}</div>
      <div><strong>得分：</strong>${rec.score} / ${rec.max_score}（${rec.percentage}%）</div>
      <div><strong>積分變動：</strong><span style="font-weight:800; color:${delta >= 0 ? 'var(--success)' : 'var(--danger)'};">${deltaStr}</span></div>
      <div><strong>備註：</strong>${escapeHtml(rec.notes || '—')}</div>
    </div>
    ${
      rec.image_url
        ? `<img src="${escapeHtml(rec.image_url)}" alt="試卷原圖" class="modal-paper-img" />`
        : '<div class="empty-state" style="padding:14px;">此筆紀錄沒有附加試卷相片</div>'
    }
  `;
  document.getElementById('record-modal').classList.add('open');
}

function closeRecordModal() {
  document.getElementById('record-modal').classList.remove('open');
  state.modalRecordId = '';
}

// ==================== Export Report (CSV & Printable PDF) ====================

function csvCell(val) {
  const s = String(val ?? '');
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function getReportDataForActiveChild() {
  const child = getActiveChild();
  if (!child) return null;
  const pts = computeChildPointsSummary(child.child_id, state.data.exam_records, state.data.redeem_logs);
  const bank = computeChildBankSummary(child.child_id);
  const exams = (state.data.exam_records || [])
    .filter(
      (r) =>
        r.child_id === child.child_id &&
        (!state.filterGrade || r.grade === state.filterGrade) &&
        (!state.filterSubject || r.subject === state.filterSubject)
    )
    .sort((a, b) => String(b.exam_date || '').localeCompare(String(a.exam_date || '')));
  const redeems = (state.data.redeem_logs || [])
    .filter((l) => l.child_id === child.child_id)
    .sort((a, b) => String(b.redeem_date || '').localeCompare(String(a.redeem_date || '')));
  const bankTxs = (state.data.money_transactions || [])
    .filter((t) => t.child_id === child.child_id)
    .sort((a, b) => String(b.tx_date || '').localeCompare(String(a.tx_date || '')));

  // 按科目計算平均分
  const subjMap = new Map();
  for (const r of exams) {
    const key = r.subject || '其他';
    if (!subjMap.has(key)) subjMap.set(key, { subject: key, count: 0, totalPct: 0, pass: 0 });
    const entry = subjMap.get(key);
    entry.count += 1;
    entry.totalPct += Number(r.percentage) || 0;
    if (Number(r.percentage) >= (dataService.getSettings().passLine || 60)) entry.pass += 1;
  }
  const subjectStats = Array.from(subjMap.values()).map((s) => ({
    ...s,
    avgPct: Math.round((s.totalPct / s.count) * 10) / 10
  }));

  return { child, pts, bank, exams, redeems, bankTxs, subjectStats };
}

function exportChildReportCsv() {
  const report = getReportDataForActiveChild();
  if (!report) return;
  const { child, pts, bank, exams, redeems, bankTxs, subjectStats } = report;
  const filterNote = [state.filterGrade || '全部年級', state.filterSubject || '全部科目'].join('・');

  const rows = [
    ['小朋友學業成績與小銀行報告'],
    ['小朋友', child.name, '現時年級', child.current_grade, '篩選範圍', filterNote, '匯出日期', todayStr()],
    [],
    ['【積分總覽】'],
    ['現時積分結餘', '總獲得獎勵', '唔合格扣減', '已兌換積分', '評估總次數'],
    [pts.balance, pts.totalEarned, -pts.totalDeducted, pts.totalSpent, pts.examCount],
    [],
    ['【爸媽保管戶口總覽 (HK$)】'],
    ['現時保管結餘 (HK$)', '累計存入 (HK$)', '累計提取 (HK$)', '存提筆數'],
    [bank.balance, bank.totalIn, bank.totalOut, bank.count],
    [],
    ['【各科平均表現】'],
    ['科目', '評估次數', '平均百分比 (%)', '合格次數'],
    ...subjectStats.map((s) => [s.subject, s.count, s.avgPct, s.pass]),
    [],
    ['【成績明細】'],
    ['評估日期', '年級', '科目', '評估類型', '得分', '滿分', '百分比 (%)', '積分變動', '備註'],
    ...exams.map((r) => [r.exam_date, r.grade, r.subject, r.exam_type, r.score, r.max_score, r.percentage, r.points_delta, r.notes || '']),
    [],
    ['【獎品兌換明細】'],
    ['兌換日期', '獎品名稱', '消耗積分'],
    ...redeems.map((l) => [l.redeem_date, l.reward_name, l.points_spent]),
    [],
    ['【爸媽保管戶口存提明細 (HK$)】'],
    ['日期', '類型', '金額 (HK$)', '項目分類', '備註'],
    ...bankTxs.map((t) => [t.tx_date, t.tx_type === 'withdraw' ? '提取' : '存入', t.tx_type === 'withdraw' ? -t.amount : t.amount, t.category, t.notes || ''])
  ];

  const csvContent = '\uFEFF' + rows.map((row) => row.map(csvCell).join(',')).join('\r\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `學習與小銀行報告_${child.name}_${todayStr()}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  showToast(`已匯出「${child.name}」Excel 報告（.csv）！`);
}

function openPrintableReport() {
  const report = getReportDataForActiveChild();
  if (!report) return;
  const { child, pts, bank, exams, redeems, bankTxs, subjectStats } = report;
  const filterNote = [state.filterGrade || '全部年級', state.filterSubject || '全部科目'].join('・');
  const passLine = dataService.getSettings().passLine || 60;

  const win = window.open('', '_blank');
  if (!win) {
    showToast('瀏覽器封鎖了彈出視窗，請允許彈出視窗或改用「匯出 Excel (.csv)」', 4000);
    return;
  }

  const html = `<!DOCTYPE html>
<html lang="zh-HK">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(child.name)} 學習成績與小銀行報告 (${todayStr()})</title>
  <style>
    body { font-family: 'Noto Sans TC', -apple-system, sans-serif; color: #1e293b; max-width: 820px; margin: 0 auto; padding: 24px 18px; line-height: 1.5; }
    .header { display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 2px solid #1e293b; padding-bottom: 12px; margin-bottom: 18px; }
    .header h1 { margin: 0; font-size: 1.35rem; }
    .meta { font-size: 0.85rem; color: #475569; }
    .summary-grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 12px; margin-bottom: 20px; }
    .box { border: 1px solid #cbd5e1; border-radius: 10px; padding: 12px 14px; background: #f8fafc; }
    .box h3 { margin: 0 0 6px; font-size: 0.9rem; color: #475569; }
    .big { font-size: 1.45rem; font-weight: 800; color: #0f172a; }
    .sub { font-size: 0.8rem; color: #64748b; margin-top: 4px; }
    h2 { font-size: 1rem; margin: 20px 0 8px; border-left: 4px solid ${escapeHtml(child.avatar_color || '#2563EB')}; padding-left: 8px; }
    table { width: 100%; border-collapse: collapse; font-size: 0.84rem; margin-bottom: 14px; }
    th, td { border: 1px solid #e2e8f0; padding: 7px 9px; text-align: left; }
    th { background: #f1f5f9; font-weight: 700; }
    .pos { color: #059669; font-weight: 700; }
    .neg { color: #dc2626; font-weight: 700; }
    .print-bar { text-align: right; margin-bottom: 14px; }
    .print-btn { padding: 8px 16px; background: #2563eb; color: #fff; border: none; border-radius: 8px; font-weight: 700; cursor: pointer; }
    @media print { .print-bar { display: none; } body { padding: 0; } }
  </style>
</head>
<body>
  <div class="print-bar">
    <button class="print-btn" onclick="window.print()">🖨️ 列印 / 儲存為 PDF</button>
  </div>
  <div class="header">
    <div>
      <h1>🎓 ${escapeHtml(child.name)}（${escapeHtml(child.current_grade)}）學業成績與小銀行報告</h1>
      <div class="meta">篩選範圍：${escapeHtml(filterNote)}・報告日期：${todayStr()}</div>
    </div>
  </div>
  <div class="summary-grid">
    <div class="box">
      <h3>🏆 獎勵積分結餘</h3>
      <div class="big">${pts.balance} 分</div>
      <div class="sub">總獲得 +${pts.totalEarned}・扣減 -${pts.totalDeducted}・已兌換 ${pts.totalSpent}</div>
    </div>
    <div class="box">
      <h3>🏦 爸媽保管戶口結餘</h3>
      <div class="big">${escapeHtml(formatHKD(bank.balance))}</div>
      <div class="sub">累計存入 ${escapeHtml(formatHKD(bank.totalIn))}・累計提取 ${escapeHtml(formatHKD(bank.totalOut))}</div>
    </div>
  </div>

  <h2>📊 各科平均表現</h2>
  ${
    subjectStats.length === 0
      ? '<p class="meta">暫無成績紀錄</p>'
      : `<table><thead><tr><th>科目</th><th>評估次數</th><th>平均百分比</th><th>合格次數（≥${passLine}%）</th></tr></thead><tbody>
        ${subjectStats.map((s) => `<tr><td>${escapeHtml(s.subject)}</td><td>${s.count}</td><td class="${s.avgPct >= passLine ? 'pos' : 'neg'}">${s.avgPct}%</td><td>${s.pass} / ${s.count}</td></tr>`).join('')}
      </tbody></table>`
  }

  <h2>📝 成績紀錄明細（共 ${exams.length} 筆）</h2>
  ${
    exams.length === 0
      ? '<p class="meta">暫無成績紀錄</p>'
      : `<table><thead><tr><th>日期</th><th>年級</th><th>科目</th><th>類型</th><th>分數</th><th>百分比</th><th>積分</th><th>備註</th></tr></thead><tbody>
        ${exams
          .map(
            (r) =>
              `<tr><td>${escapeHtml(r.exam_date)}</td><td>${escapeHtml(r.grade)}</td><td>${escapeHtml(r.subject)}</td><td>${escapeHtml(r.exam_type)}</td><td>${r.score}/${r.max_score}</td><td class="${Number(r.percentage) >= passLine ? 'pos' : 'neg'}">${r.percentage}%</td><td class="${Number(r.points_delta) >= 0 ? 'pos' : 'neg'}">${Number(r.points_delta) >= 0 ? '+' : ''}${r.points_delta}</td><td>${escapeHtml(r.notes || '')}</td></tr>`
          )
          .join('')}
      </tbody></table>`
  }

  <h2>🎁 獎品兌換紀錄（共 ${redeems.length} 筆）</h2>
  ${
    redeems.length === 0
      ? '<p class="meta">暫無兌換紀錄</p>'
      : `<table><thead><tr><th>日期</th><th>獎品名稱</th><th>消耗積分</th></tr></thead><tbody>
        ${redeems.map((l) => `<tr><td>${escapeHtml(l.redeem_date)}</td><td>${escapeHtml(l.reward_name)}</td><td class="neg">-${l.points_spent} 分</td></tr>`).join('')}
      </tbody></table>`
  }

  <h2>🏦 爸媽保管戶口存提明細（共 ${bankTxs.length} 筆）</h2>
  ${
    bankTxs.length === 0
      ? '<p class="meta">暫無存提紀錄</p>'
      : `<table><thead><tr><th>日期</th><th>類型</th><th>項目分類</th><th>金額</th><th>備註</th></tr></thead><tbody>
        ${bankTxs
          .map((t) => {
            const isW = t.tx_type === 'withdraw';
            return `<tr><td>${escapeHtml(t.tx_date)}</td><td>${isW ? '提取' : '存入'}</td><td>${escapeHtml(t.category)}</td><td class="${isW ? 'neg' : 'pos'}">${isW ? '-' : '+'}${escapeHtml(formatHKD(t.amount))}</td><td>${escapeHtml(t.notes || '')}</td></tr>`;
          })
          .join('')}
      </tbody></table>`
  }
</body>
</html>`;

  win.document.open();
  win.document.write(html);
  win.document.close();
}

// ==================== Event Bindings ====================

function bindEvents() {
  // Bottom Nav
  document.querySelectorAll('.nav-btn').forEach((btn) => {
    btn.addEventListener('click', () => switchView(btn.dataset.view));
  });

  // Sync pill click
  document.getElementById('sync-pill')?.addEventListener('click', () => {
    if (!state.isKidMode) syncFromCloud(false);
  });

  // Dashboard filters & export report
  document.getElementById('filter-grade')?.addEventListener('change', (e) => {
    state.filterGrade = e.target.value;
    renderDashboard();
  });
  document.getElementById('filter-subject')?.addEventListener('change', (e) => {
    state.filterSubject = e.target.value;
    renderDashboard();
  });
  document.getElementById('btn-quick-add-exam')?.addEventListener('click', () => {
    resetExamForm();
    switchView('scan');
  });
  document.getElementById('btn-export-report-csv')?.addEventListener('click', exportChildReportCsv);
  document.getElementById('btn-export-report-print')?.addEventListener('click', openPrintableReport);

  // Modal controls
  document.getElementById('btn-close-modal')?.addEventListener('click', closeRecordModal);
  document.getElementById('record-modal')?.addEventListener('click', (e) => {
    if (e.target.id === 'record-modal') closeRecordModal();
  });

  if (state.isKidMode) return;

  // Parent-only modal actions
  document.getElementById('btn-modal-edit')?.addEventListener('click', () => {
    const rec = state.data.exam_records.find((r) => r.record_id === state.modalRecordId);
    closeRecordModal();
    if (rec) loadRecordIntoForm(rec);
  });

  document.getElementById('btn-modal-delete')?.addEventListener('click', async () => {
    const recId = state.modalRecordId;
    if (!recId || !confirm('確定要刪除此筆成績紀錄？對應積分將會同步更新。')) return;
    try {
      await dataService.deleteExamRecord(recId);
      state.data.exam_records = state.data.exam_records.filter((r) => r.record_id !== recId);
      dataService.saveLocalData(state.data);
      closeRecordModal();
      renderAll();
      showToast('已刪除成績紀錄');
    } catch (err) {
      showToast(`刪除失敗：${err.message}`, 4000);
    }
  });

  // Scan / Exam paper inputs
  document.getElementById('input-paper-camera')?.addEventListener('change', (e) => {
    handlePaperFileSelected(e.target.files?.[0]);
    e.target.value = '';
  });
  document.getElementById('input-paper-album')?.addEventListener('change', (e) => {
    handlePaperFileSelected(e.target.files?.[0]);
    e.target.value = '';
  });
  document.getElementById('btn-rerun-ocr')?.addEventListener('click', runAiOcrOnDraft);
  document.getElementById('btn-clear-paper')?.addEventListener('click', () => {
    state.draftImage = null;
    document.getElementById('paper-preview-wrap').classList.remove('visible');
    document.getElementById('paper-preview-img').src = '';
    hideOcrBanner();
  });
  document.getElementById('btn-reset-scan')?.addEventListener('click', resetExamForm);

  ['exam-score', 'exam-max-score', 'exam-subject', 'exam-type'].forEach((id) => {
    document.getElementById(id)?.addEventListener('input', updateLiveRewardPreview);
    document.getElementById(id)?.addEventListener('change', updateLiveRewardPreview);
  });

  // Save Exam Record
  document.getElementById('exam-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const child = getActiveChild();
    if (!child) return;

    const score = Number(document.getElementById('exam-score').value);
    const maxScore = Number(document.getElementById('exam-max-score').value) || 100;
    const subject = document.getElementById('exam-subject').value.trim();
    const examType = document.getElementById('exam-type').value;
    const grade = document.getElementById('exam-grade').value || child.current_grade;
    const examDate = document.getElementById('exam-date').value || todayStr();
    const notes = document.getElementById('exam-notes').value.trim();
    const pct = calculatePercentage(score, maxScore);

    const overrideRaw = document.getElementById('exam-points-override').value.trim();
    const autoEval = evaluateReward({
      childId: child.child_id,
      subject,
      examType,
      percentage: pct,
      rules: state.data.reward_rules,
      passLine: dataService.getSettings().passLine || 60
    });
    const pointsDelta = overrideRaw !== '' ? Number(overrideRaw) : autoEval.points;

    const existing = state.data.exam_records.find((r) => r.record_id === state.editingRecordId);
    const record = {
      record_id: state.editingRecordId || `rec_${Date.now().toString(36)}`,
      child_id: child.child_id,
      exam_date: examDate,
      subject,
      exam_type: examType,
      grade,
      score,
      max_score: maxScore,
      percentage: pct,
      points_delta: pointsDelta,
      image_url: existing?.image_url || '',
      notes,
      created_at: existing?.created_at || new Date().toISOString()
    };

    const btn = document.getElementById('btn-save-exam');
    btn.disabled = true;
    btn.textContent = '儲存及上傳中…';
    try {
      const saved = await dataService.saveExamRecord(record, state.draftImage);
      const idx = state.data.exam_records.findIndex((r) => r.record_id === saved.record_id);
      if (idx >= 0) state.data.exam_records[idx] = saved;
      else state.data.exam_records.unshift(saved);

      dataService.saveLocalData(state.data);
      resetExamForm();
      renderAll();
      switchView('dashboard');
      showToast(`已儲存「${subject} ${pct}%」，積分 ${pointsDelta >= 0 ? `+${pointsDelta}` : pointsDelta}！`);
    } catch (err) {
      showToast(`儲存失敗：${err.message}`, 4500);
    } finally {
      btn.disabled = false;
      btn.textContent = '💾 確認儲存成績並更新積分';
    }
  });

  // Pass line setting
  document.getElementById('btn-save-pass-line')?.addEventListener('click', () => {
    const val = Math.max(1, Math.min(99, Number(document.getElementById('setting-pass-line').value) || 60));
    dataService.saveSettings({ passLine: val });
    renderAll();
    showToast(`已更新合格線為 ${val}%`);
  });

  // Rule form & custom subject adder
  const handleAddCustomSubject = () => {
    const input = document.getElementById('new-custom-subject');
    const name = (input?.value || '').trim();
    if (!name) {
      showToast('請先輸入新科目名稱');
      return;
    }
    saveCustomSubject(name);
    if (!state.ruleDraftSubjects.includes(name)) {
      state.ruleDraftSubjects = [...state.ruleDraftSubjects, name];
    }
    input.value = '';
    renderRuleChips();
    renderSubjectDatalist();
    showToast(`已新增並選取「${name}」，以後可直接點選！`);
  };

  document.getElementById('btn-add-custom-subject')?.addEventListener('click', handleAddCustomSubject);
  document.getElementById('new-custom-subject')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleAddCustomSubject();
    }
  });

  document.getElementById('btn-cancel-rule-edit')?.addEventListener('click', resetRuleForm);

  document.getElementById('rule-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const editInput = document.getElementById('rule-edit-id');
    const childId = document.getElementById('rule-child-id').value || '*';
    const sourceSharedId = editInput.dataset.sourceSharedId || '';
    // 若原本係「共用規則」且用戶手動改返揀「全部共用(*)」，先會覆蓋原共用規則；否則建立專屬新規則
    const editId = editInput.value.trim() || (sourceSharedId && childId === '*' ? sourceSharedId : '');
    const { category_type, category_value } = encodeRuleCategory(state.ruleDraftSubjects, state.ruleDraftExamTypes);
    const rule = {
      rule_id: editId || `rule_${Date.now().toString(36)}`,
      child_id: childId,
      category_type,
      category_value,
      min_pct: Number(document.getElementById('rule-min-pct').value),
      max_pct: Number(document.getElementById('rule-max-pct').value),
      points: Number(document.getElementById('rule-points').value),
      description: document.getElementById('rule-desc').value.trim()
    };

    try {
      const saved = await dataService.saveRewardRule(rule);
      const idx = state.data.reward_rules.findIndex((r) => r.rule_id === saved.rule_id);
      if (idx >= 0) state.data.reward_rules[idx] = saved;
      else state.data.reward_rules.push(saved);

      dataService.saveLocalData(state.data);
      resetRuleForm();
      renderRulesView();
      updateLiveRewardPreview();
      showToast(editId ? '已更新獎勵規則！' : '已新增獎勵規則！');
    } catch (err) {
      showToast(`${editId ? '更新' : '新增'}規則失敗：${err.message}`, 4000);
    }
  });

  // Duplicate / Export / Import Rules
  async function batchCopyRulesToChild(sourceRules, targetChild) {
    if (!targetChild) return { added: 0, skipped: 0 };
    const existingOwn = (state.data.reward_rules || []).filter(
      (r) => String(r.child_id || '').trim() === targetChild.child_id
    );
    const existingSigs = new Set(existingOwn.map(ruleSignature));
    let added = 0;
    let skipped = 0;
    const baseTs = Date.now().toString(36);

    for (let i = 0; i < sourceRules.length; i++) {
      const src = sourceRules[i];
      if (!src || !Number.isFinite(Number(src.min_pct)) || !Number.isFinite(Number(src.max_pct))) continue;
      const candidate = {
        rule_id: `rule_${baseTs}_${i}`,
        child_id: targetChild.child_id,
        category_type: String(src.category_type || 'all').trim(),
        category_value: String(src.category_value ?? '*').trim() || '*',
        min_pct: Number(src.min_pct),
        max_pct: Number(src.max_pct),
        points: Number(src.points) || 0,
        description: String(src.description || '').trim()
      };
      const sig = ruleSignature(candidate);
      if (existingSigs.has(sig)) {
        skipped += 1;
        continue;
      }
      const saved = await dataService.saveRewardRule(candidate);
      state.data.reward_rules.push(saved);
      existingSigs.add(sig);
      // 同步記住匯入規則入面用過嘅自訂科目
      const { subjects } = parseRuleCategory(saved);
      subjects.forEach((s) => saveCustomSubject(s));
      added += 1;
    }

    dataService.saveLocalData(state.data);
    renderSubjectDatalist();
    renderRulesView();
    updateLiveRewardPreview();
    return { added, skipped };
  }

  document.getElementById('btn-duplicate-child-rules')?.addEventListener('click', async () => {
    const targetChild = getActiveChild();
    const sourceId = document.getElementById('copy-rules-source')?.value;
    const sourceChild = state.data.children.find((c) => c.child_id === sourceId);
    if (!targetChild || !sourceChild) {
      showToast('請先選擇要複製邊位小朋友嘅規則');
      return;
    }
    const sourceRules = getEffectiveRulesForChild(sourceChild.child_id);
    if (sourceRules.length === 0) {
      showToast(`${sourceChild.name} 暫時未有規則可以複製`);
      return;
    }
    if (!confirm(`確定將「${sourceChild.name}」嘅 ${sourceRules.length} 條規則複製一份成為「${targetChild.name}」專屬規則？`)) {
      return;
    }

    const btn = document.getElementById('btn-duplicate-child-rules');
    btn.disabled = true;
    btn.textContent = '複製中…';
    try {
      const { added, skipped } = await batchCopyRulesToChild(sourceRules, targetChild);
      showToast(
        added > 0
          ? `已成功複製 ${added} 條規則畀「${targetChild.name}」${skipped ? `（略過 ${skipped} 條重複）` : ''}！`
          : `「${targetChild.name}」已有全部相同區間規則（略過 ${skipped} 條）`,
        3800
      );
    } catch (err) {
      showToast(`複製失敗：${err.message}`, 4500);
    } finally {
      btn.disabled = false;
      btn.textContent = '📋 一鍵複製';
    }
  });

  document.getElementById('btn-export-rules')?.addEventListener('click', () => {
    const child = getActiveChild();
    if (!child) return;
    const rules = getEffectiveRulesForChild(child.child_id).map((r) => ({
      category_type: r.category_type,
      category_value: r.category_value,
      min_pct: Number(r.min_pct),
      max_pct: Number(r.max_pct),
      points: Number(r.points),
      description: r.description || ''
    }));
    const payload = {
      app: 'KidsExamTracker',
      exported_from: child.name,
      exported_at: new Date().toISOString(),
      rules
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `rules_${child.name}_${todayStr()}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast(`已匯出「${child.name}」嘅 ${rules.length} 條規則（JSON）！`);
  });

  document.getElementById('input-import-rules')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const targetChild = getActiveChild();
    if (!targetChild) return;

    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.rules) ? parsed.rules : null;
      if (!list || list.length === 0) {
        throw new Error('檔案內搵唔到有效嘅規則清單');
      }
      if (!confirm(`檔案內共有 ${list.length} 條規則，確定匯入成為「${targetChild.name}」專屬規則？`)) {
        return;
      }
      showToast('正在匯入規則…');
      const { added, skipped } = await batchCopyRulesToChild(list, targetChild);
      showToast(
        added > 0
          ? `已成功匯入 ${added} 條規則畀「${targetChild.name}」${skipped ? `（略過 ${skipped} 條重複）` : ''}！`
          : `所有規則已存在（略過 ${skipped} 條重複）`,
        3800
      );
    } catch (err) {
      showToast(`匯入失敗：${err.message}`, 4500);
    }
  });

  // Reward catalog item form
  document.getElementById('reward-item-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    let rewardName = document.getElementById('reward-item-name').value.trim();
    const cashVal = Number(document.getElementById('reward-item-cash')?.value || 0);
    if (Number.isFinite(cashVal) && cashVal > 0 && !/(?:HK\$|\$|港幣)\s*\d|\d\s*(?:蚊|元)/i.test(rewardName)) {
      rewardName = `${rewardName} (HK$${cashVal})`;
    }
    const item = {
      reward_id: `rw_${Date.now().toString(36)}`,
      reward_name: rewardName,
      points_cost: Number(document.getElementById('reward-item-cost').value) || 50,
      icon: document.getElementById('reward-item-icon').value.trim() || (cashVal > 0 ? '💵' : '🎁'),
      created_at: new Date().toISOString()
    };
    try {
      const saved = await dataService.saveRewardCatalogItem(item);
      state.data.reward_catalog.push(saved);
      dataService.saveLocalData(state.data);
      e.target.reset();
      document.getElementById('reward-item-icon').value = '🎁';
      renderRedeemView();
      showToast(cashVal > 0 ? `已加入現金獎賞（兌換自動存入 HK$${cashVal}）！` : '已加入獎品商店！');
    } catch (err) {
      showToast(`新增失敗：${err.message}`, 4000);
    }
  });

  // Child profile form
  document.getElementById('btn-cancel-child-edit')?.addEventListener('click', () => {
    document.getElementById('child-form').reset();
    document.getElementById('child-edit-id').value = '';
    document.getElementById('btn-cancel-child-edit').classList.add('hidden');
    document.getElementById('btn-save-child').textContent = '儲存小朋友檔案';
  });

  document.getElementById('child-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const editId = document.getElementById('child-edit-id').value.trim();
    const existing = state.data.children.find((c) => c.child_id === editId);
    const child = {
      child_id: editId || `child_${Date.now().toString(36)}`,
      name: document.getElementById('child-name').value.trim(),
      current_grade: document.getElementById('child-grade').value,
      avatar_color: document.getElementById('child-color').value || '#2563EB',
      created_at: existing?.created_at || new Date().toISOString()
    };
    try {
      const saved = await dataService.saveChild(child);
      const idx = state.data.children.findIndex((c) => c.child_id === saved.child_id);
      if (idx >= 0) state.data.children[idx] = saved;
      else state.data.children.push(saved);
      dataService.saveLocalData(state.data);
      e.target.reset();
      document.getElementById('child-edit-id').value = '';
      document.getElementById('btn-cancel-child-edit').classList.add('hidden');
      document.getElementById('btn-save-child').textContent = '儲存小朋友檔案';
      renderAll();
      showToast(`已儲存「${saved.name}」檔案！`);
    } catch (err) {
      showToast(`儲存失敗：${err.message}`, 4000);
    }
  });

  // Cloud Sync settings
  document.getElementById('btn-save-sync-settings')?.addEventListener('click', async () => {
    dataService.saveSettings({
      gasUrl: document.getElementById('setting-gas-url').value.trim(),
      passcode: document.getElementById('setting-passcode').value.trim(),
      rememberDevice: document.getElementById('setting-remember-device').checked
    });
    renderSettingsView();

    if (!dataService.isParentCloudReady()) {
      setSyncStatus('local', '本機模式');
      showToast('已切換為本機模式');
      return;
    }

    setSyncStatus('syncing', '測試連線…');
    try {
      const res = await dataService.ping();
      showToast(res.message || '連線成功！正在同步雲端資料…');
      await syncFromCloud(true);
    } catch (err) {
      setSyncStatus('err', '連線失敗');
      showToast(`連線失敗：${err.message}`, 4500);
    }
  });

  document.getElementById('btn-pull-cloud')?.addEventListener('click', () => syncFromCloud(false));

  // AI settings (identical UX to lunch-split)
  document.getElementById('setting-ai-provider')?.addEventListener('change', (e) => {
    const nextProv = e.target.value;
    const defaultModel = AI_MODEL_PRESETS[nextProv]?.[0]?.value || '';
    renderAiProviderFields(nextProv, defaultModel);
  });

  document.getElementById('setting-ai-model-preset')?.addEventListener('change', (e) => {
    if (e.target.value && e.target.value !== '__custom__') {
      document.getElementById('setting-ai-model').value = e.target.value;
    }
  });

  document.getElementById('setting-ai-model')?.addEventListener('input', (e) => {
    const prov = document.getElementById('setting-ai-provider').value;
    const presets = AI_MODEL_PRESETS[prov] || [];
    const val = e.target.value.trim();
    document.getElementById('setting-ai-model-preset').value = presets.some((p) => p.value === val) ? val : '__custom__';
  });

  document.getElementById('btn-save-ai-settings')?.addEventListener('click', () => {
    dataService.saveSettings({
      aiProvider: document.getElementById('setting-ai-provider').value,
      aiCustomEndpoint: document.getElementById('setting-ai-endpoint').value.trim(),
      aiApiKey: document.getElementById('setting-ai-key').value.trim(),
      aiModel: document.getElementById('setting-ai-model').value.trim() || 'nvidia/nemotron-3.5-super-vl:free'
    });
    showToast('已儲存 AI 試卷識別設定！');
  });

  document.getElementById('btn-test-ai-key')?.addEventListener('click', async () => {
    const prov = document.getElementById('setting-ai-provider').value;
    const apiKey = document.getElementById('setting-ai-key').value.trim();
    if (!apiKey) {
      showToast('請先貼上 API Key');
      return;
    }
    if (prov === 'openrouter') {
      showToast('正在驗證 OpenRouter API Key…');
      try {
        const data = await verifyOpenRouterKey(apiKey);
        const label = data?.label ? `（${data.label}）` : '';
        showToast(`OpenRouter API Key 有效${label}！可以直接影卷識別`, 3500);
      } catch (err) {
        showToast(`OpenRouter Key 驗證失敗：${err.message}`, 4000);
      }
    } else {
      showToast('已就緒！可直接去「影卷記分」上傳試卷測試識別');
    }
  });

  // Kids Bank controls
  document.getElementById('btn-goto-bank')?.addEventListener('click', () => switchView('bank'));

  document.getElementById('btn-tx-deposit')?.addEventListener('click', () => {
    state.bankTxType = 'deposit';
    const catInput = document.getElementById('bank-tx-category');
    if (catInput && BANK_CATEGORY_PRESETS.withdraw.includes(catInput.value.trim())) {
      catInput.value = '';
    }
    updateBankTypeButtons();
  });

  document.getElementById('btn-tx-withdraw')?.addEventListener('click', () => {
    state.bankTxType = 'withdraw';
    const catInput = document.getElementById('bank-tx-category');
    if (catInput && BANK_CATEGORY_PRESETS.deposit.includes(catInput.value.trim())) {
      catInput.value = '';
    }
    updateBankTypeButtons();
  });

  document.getElementById('bank-tx-category')?.addEventListener('input', renderBankCategoryChips);

  document.getElementById('bank-tx-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const child = getActiveChild();
    if (!child) return;

    const amount = Number(document.getElementById('bank-tx-amount').value);
    if (!Number.isFinite(amount) || amount <= 0) {
      showToast('請輸入大於 0 嘅金額');
      return;
    }
    const txDate = document.getElementById('bank-tx-date').value || todayStr();
    const category = document.getElementById('bank-tx-category').value.trim() || (state.bankTxType === 'withdraw' ? '提取' : '存入');
    const notes = document.getElementById('bank-tx-notes').value.trim();

    const tx = {
      tx_id: `tx_${Date.now().toString(36)}`,
      child_id: child.child_id,
      tx_date: txDate,
      tx_type: state.bankTxType,
      amount: Math.round(amount * 100) / 100,
      category,
      notes,
      created_at: new Date().toISOString()
    };

    const btn = document.getElementById('btn-save-bank-tx');
    btn.disabled = true;
    btn.textContent = '儲存中…';
    try {
      const saved = await dataService.saveMoneyTx(tx);
      if (!Array.isArray(state.data.money_transactions)) state.data.money_transactions = [];
      state.data.money_transactions.unshift(saved);
      dataService.saveLocalData(state.data);
      document.getElementById('bank-tx-amount').value = '';
      document.getElementById('bank-tx-notes').value = '';
      renderAll();
      const verb = tx.tx_type === 'withdraw' ? '提取' : '存入';
      showToast(`已為「${child.name}」${verb} ${formatHKD(tx.amount)}（${category}）！`);
    } catch (err) {
      showToast(`儲存失敗：${err.message}`, 4500);
    } finally {
      btn.disabled = false;
      updateBankTypeButtons();
    }
  });
}

init();
