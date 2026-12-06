/**
 * ============================================================================
 * 分類獎勵計劃與「唔合格扣減」規則引擎 (src/utils/rewardEngine.js)
 * ============================================================================
 * 規則匹配優先順序：
 * 1. 特定科目規則 (category_type === 'subject' 且 category_value === subject)
 * 2. 特定評估類型規則 (category_type === 'exam_type' 且 category_value === exam_type)
 * 3. 全域預設規則 (category_type === 'all')
 *
 * 每一層內會按分數區間 [min_pct, max_pct] 匹配（支援 0–100 區間，含小數邊界容錯）。
 */

export const DEFAULT_PASS_LINE = 60;

export const DEFAULT_SUBJECTS = [
  '中文',
  '英文',
  '數學',
  '常識',
  '科學',
  '普通話',
  '人文',
  '綜合科學'
];

export const DEFAULT_EXAM_TYPES = ['默書', '小測', '測驗', '考試'];

export const GRADE_OPTIONS = [
  'K3',
  'P1',
  'P2',
  'P3',
  'P4',
  'P5',
  'P6',
  'S1',
  'S2',
  'S3',
  'S4',
  'S5',
  'S6'
];

export function createDefaultRules() {
  return [
    {
      rule_id: 'rule_all_95',
      child_id: '*',
      category_type: 'all',
      category_value: '*',
      min_pct: 95,
      max_pct: 100,
      points: 30,
      description: '特優表現獎勵（95%–100%）'
    },
    {
      rule_id: 'rule_all_85',
      child_id: '*',
      category_type: 'all',
      category_value: '*',
      min_pct: 85,
      max_pct: 94.99,
      points: 15,
      description: '優良表現獎勵（85%–94%）'
    },
    {
      rule_id: 'rule_all_75',
      child_id: '*',
      category_type: 'all',
      category_value: '*',
      min_pct: 75,
      max_pct: 84.99,
      points: 5,
      description: '良好達標獎勵（75%–84%）'
    },
    {
      rule_id: 'rule_all_fail_50',
      child_id: '*',
      category_type: 'all',
      category_value: '*',
      min_pct: 50,
      max_pct: 59.99,
      points: -10,
      description: '唔合格扣減（50%–59%）'
    },
    {
      rule_id: 'rule_all_fail_0',
      child_id: '*',
      category_type: 'all',
      category_value: '*',
      min_pct: 0,
      max_pct: 49.99,
      points: -20,
      description: '嚴重唔合格扣減（低於 50%）'
    },
    {
      rule_id: 'rule_exam_90',
      child_id: '*',
      category_type: 'exam_type',
      category_value: '考試',
      min_pct: 90,
      max_pct: 100,
      points: 50,
      description: '大考高分特別獎（90%–100%）'
    },
    {
      rule_id: 'rule_exam_80',
      child_id: '*',
      category_type: 'exam_type',
      category_value: '考試',
      min_pct: 80,
      max_pct: 89.99,
      points: 25,
      description: '大考優良獎（80%–89%）'
    },
    {
      rule_id: 'rule_exam_fail',
      child_id: '*',
      category_type: 'exam_type',
      category_value: '考試',
      min_pct: 0,
      max_pct: 59.99,
      points: -25,
      description: '大考唔合格扣減（低於 60%）'
    }
  ];
}

export function isSharedRule(rule) {
  const cid = String(rule?.child_id || '').trim();
  return !cid || cid === '*' || cid === 'all';
}

function splitList(str) {
  return Array.from(
    new Set(
      String(str || '')
        .split(/[,，、]/)
        .map((s) => s.trim())
        .filter((s) => s && s !== '*')
    )
  );
}

export function parseRuleCategory(rule) {
  const type = String(rule?.category_type || 'all').trim();
  const val = String(rule?.category_value || '').trim();
  if (type === 'both') {
    const [subjPart = '', typePart = ''] = val.split('|');
    return { subjects: splitList(subjPart), examTypes: splitList(typePart) };
  }
  if (type === 'subject') {
    return { subjects: splitList(val), examTypes: [] };
  }
  if (type === 'exam_type') {
    return { subjects: [], examTypes: splitList(val) };
  }
  return { subjects: [], examTypes: [] };
}

export function encodeRuleCategory(subjectsInput, examTypesInput) {
  const subjects = Array.isArray(subjectsInput) ? splitList(subjectsInput.join(',')) : splitList(subjectsInput);
  const examTypes = Array.isArray(examTypesInput) ? splitList(examTypesInput.join(',')) : splitList(examTypesInput);
  if (subjects.length > 0 && examTypes.length > 0) {
    return { category_type: 'both', category_value: `${subjects.join(',')}|${examTypes.join(',')}` };
  }
  if (subjects.length > 0) {
    return { category_type: 'subject', category_value: subjects.join(',') };
  }
  if (examTypes.length > 0) {
    return { category_type: 'exam_type', category_value: examTypes.join(',') };
  }
  return { category_type: 'all', category_value: '*' };
}

export function calculatePercentage(score, maxScore) {
  const s = Number(score);
  const m = Number(maxScore);
  if (!Number.isFinite(s) || !Number.isFinite(m) || m <= 0) return 0;
  return Math.round((s / m) * 1000) / 10; // 保留 1 位小數，例如 85.5
}

function matchesRange(pct, minPct, maxPct) {
  const min = Number(minPct);
  const max = Number(maxPct);
  if (!Number.isFinite(min) || !Number.isFinite(max)) return false;
  // 容許整數上限（例如設定 85-94 時，94.5 仍落入 94.99 範圍，避免小數點跌落縫隙）
  const effectiveMax = max < 100 && Number.isInteger(max) ? max + 0.99 : max;
  return pct >= min && pct <= effectiveMax;
}

/**
 * 根據小朋友、科目、評估類型與百分比計算積分變動
 * 優先順序（由最精準到通用）：
 * 1. 該小朋友專屬：特定科目＋類型 ＞ 特定科目 ＞ 特定評估類型 ＞ 通用
 * 2. 全部小朋友共用：特定科目＋類型 ＞ 特定科目 ＞ 特定評估類型 ＞ 通用
 * @returns {{ points: number, matchedRule: object | null, isPass: boolean, reason: string }}
 */
export function evaluateReward({ childId = '', subject, examType, percentage, rules = [], passLine = DEFAULT_PASS_LINE }) {
  const pct = Number(percentage);
  const safePct = Number.isFinite(pct) ? pct : 0;
  const isPass = safePct >= Number(passLine);

  const normalizedChild = String(childId || '').trim();
  const normalizedSubject = String(subject || '').trim();
  const normalizedType = String(examType || '').trim();

  const findInBucket = (bucket) => {
    const sorted = [...bucket].sort((a, b) => (a.max_pct - a.min_pct) - (b.max_pct - b.min_pct));
    return sorted.find((r) => matchesRange(safePct, r.min_pct, r.max_pct)) || null;
  };

  const matchScope = (scopedRules) => {
    // 1. 同時符合「特定科目（可多選）＋特定類型（可多選）」
    const bothRules = scopedRules.filter((r) => {
      const { subjects, examTypes } = parseRuleCategory(r);
      return (
        subjects.length > 0 &&
        examTypes.length > 0 &&
        subjects.includes(normalizedSubject) &&
        examTypes.includes(normalizedType)
      );
    });
    let m = findInBucket(bothRules);
    if (m) return m;

    // 2. 只指定「特定科目（可多選）」
    const subjectRules = scopedRules.filter((r) => {
      const { subjects, examTypes } = parseRuleCategory(r);
      return subjects.length > 0 && examTypes.length === 0 && subjects.includes(normalizedSubject);
    });
    m = findInBucket(subjectRules);
    if (m) return m;

    // 3. 只指定「特定評估類型（可多選）」
    const typeRules = scopedRules.filter((r) => {
      const { subjects, examTypes } = parseRuleCategory(r);
      return subjects.length === 0 && examTypes.length > 0 && examTypes.includes(normalizedType);
    });
    m = findInBucket(typeRules);
    if (m) return m;

    // 4. 通用規則（不限科目與類型）
    const allRules = scopedRules.filter((r) => {
      const { subjects, examTypes } = parseRuleCategory(r);
      return subjects.length === 0 && examTypes.length === 0;
    });
    return findInBucket(allRules);
  };

  // 1. 優先匹配該小朋友專屬規則
  let matched = null;
  if (normalizedChild) {
    const childSpecificRules = rules.filter((r) => String(r.child_id || '').trim() === normalizedChild);
    matched = matchScope(childSpecificRules);
  }

  // 2. 若該小朋友沒有專屬匹配規則，則套用全部小朋友共用規則
  if (!matched) {
    const sharedRules = rules.filter((r) => isSharedRule(r));
    matched = matchScope(sharedRules);
  }

  if (matched) {
    const pts = Number(matched.points) || 0;
    return {
      points: pts,
      matchedRule: matched,
      isPass,
      reason: matched.description || formatRuleLabel(matched)
    };
  }

  return {
    points: 0,
    matchedRule: null,
    isPass,
    reason: isPass ? '合格（未達加分區間）' : `低於合格線 ${passLine}%（未有對應扣減規則）`
  };
}

export function formatRuleLabel(rule, childName = '') {
  const owner = isSharedRule(rule) ? '全部共用' : `${childName || rule.child_id} 專屬`;
  const { subjects, examTypes } = parseRuleCategory(rule);
  let scope = '所有科目通用';
  if (subjects.length > 0 && examTypes.length > 0) {
    scope = `${subjects.join('、')}＋${examTypes.join('、')}`;
  } else if (subjects.length > 0) {
    scope = `科目：${subjects.join('、')}`;
  } else if (examTypes.length > 0) {
    scope = `類型：${examTypes.join('、')}`;
  }
  const sign = Number(rule.points) >= 0 ? `+${rule.points}` : `${rule.points}`;
  return `${owner}・${scope}（${rule.min_pct}%–${Math.floor(rule.max_pct)}%）→ ${sign} 分`;
}

/**
 * 計算指定小朋友嘅積分總覽（支援負數結餘）
 */
export function computeChildPointsSummary(childId, examRecords = [], redeemLogs = []) {
  let totalEarned = 0;
  let totalDeducted = 0; // 正數表示共扣咗幾多分
  let totalSpent = 0;
  let examCount = 0;
  let passCount = 0;

  for (const rec of examRecords) {
    if (rec.child_id !== childId) continue;
    examCount += 1;
    const delta = Number(rec.points_delta) || 0;
    if (delta > 0) totalEarned += delta;
    else if (delta < 0) totalDeducted += Math.abs(delta);
    if (Number(rec.percentage) >= DEFAULT_PASS_LINE) passCount += 1;
  }

  for (const log of redeemLogs) {
    if (log.child_id !== childId) continue;
    totalSpent += Math.abs(Number(log.points_spent) || 0);
  }

  const balance = totalEarned - totalDeducted - totalSpent;
  return {
    totalEarned,
    totalDeducted,
    totalSpent,
    balance,
    examCount,
    passCount
  };
}
