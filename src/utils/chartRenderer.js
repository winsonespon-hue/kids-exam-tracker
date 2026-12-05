/**
 * ============================================================================
 * 輕量原生 SVG 成績趨勢折線圖 (src/utils/chartRenderer.js)
 * ============================================================================
 * 零外部依賴，專為手機螢幕優化：
 * - 自動繪製 0%–100% 刻度與合格線虛線（預設 60%）
 * - 合格點與唔合格點分色標示
 * - 支援點擊節點觸發回調（查看該次試卷詳情）
 */

export function renderTrendChart(container, records = [], { passLine = 60, accentColor = '#2563EB', onSelectRecord = null } = {}) {
  if (!container) return;

  const sorted = [...records]
    .filter((r) => Number.isFinite(Number(r.percentage)))
    .sort((a, b) => {
      const da = String(a.exam_date || '');
      const db = String(b.exam_date || '');
      if (da !== db) return da.localeCompare(db);
      return String(a.created_at || '').localeCompare(String(b.created_at || ''));
    })
    .slice(-16); // 最近 16 次，保持手機畫面清晰

  if (sorted.length === 0) {
    container.innerHTML = `
      <div class="chart-empty">
        <div class="chart-empty-icon">📈</div>
        <div>暫時未有符合篩選條件嘅成績紀錄</div>
      </div>
    `;
    return;
  }

  const width = 460;
  const height = 210;
  const pad = { top: 24, right: 24, bottom: 36, left: 42 };
  const innerW = width - pad.left - pad.right;
  const innerH = height - pad.top - pad.bottom;
  const xInset = 18;

  const xAt = (idx) => {
    if (sorted.length === 1) return pad.left + innerW / 2;
    return pad.left + xInset + (idx / (sorted.length - 1)) * (innerW - xInset * 2);
  };
  const yAt = (pct) => {
    const clamped = Math.max(0, Math.min(100, Number(pct) || 0));
    return pad.top + innerH - (clamped / 100) * innerH;
  };

  const passY = yAt(passLine);
  const points = sorted.map((rec, i) => ({
    rec,
    x: xAt(i),
    y: yAt(rec.percentage),
    pct: Number(rec.percentage),
    isPass: Number(rec.percentage) >= passLine
  }));

  const polylineStr = points.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const areaStr =
    points.length > 1
      ? `${points[0].x.toFixed(1)},${(pad.top + innerH).toFixed(1)} ${polylineStr} ${points[points.length - 1].x.toFixed(1)},${(pad.top + innerH).toFixed(1)}`
      : '';

  const yTicks = [0, 25, 50, 75, 100];
  const gridLines = yTicks
    .map((tick) => {
      const y = yAt(tick);
      return `
        <line x1="${pad.left}" y1="${y}" x2="${width - pad.right}" y2="${y}" stroke="#E8E5DF" stroke-width="1" />
        <text x="${pad.left - 8}" y="${y + 4}" text-anchor="end" font-size="10" fill="#8A94A6">${tick}%</text>
      `;
    })
    .join('');

  // X 軸日期標籤（最多顯示 5 個避免重疊）
  const labelStep = Math.max(1, Math.ceil(points.length / 5));
  const xLabels = points
    .map((p, i) => {
      if (i % labelStep !== 0 && i !== points.length - 1) return '';
      const shortDate = String(p.rec.exam_date || '').slice(5) || `#${i + 1}`;
      return `<text x="${p.x}" y="${height - 10}" text-anchor="middle" font-size="10" fill="#64748B">${escapeXml(shortDate)}</text>`;
    })
    .join('');

  const dots = points
    .map((p, i) => {
      const fill = p.isPass ? accentColor : '#DC2626';
      const labelText = `${Math.round(p.pct)}%`;
      const showLabel = points.length <= 8 || i === points.length - 1 || !p.isPass;
      return `
        <g class="chart-point" data-record-id="${escapeXml(p.rec.record_id)}" style="cursor:pointer;">
          <circle cx="${p.x}" cy="${p.y}" r="14" fill="transparent" />
          <circle cx="${p.x}" cy="${p.y}" r="5" fill="#FFFFFF" stroke="${fill}" stroke-width="2.5" />
          ${showLabel ? `<text x="${p.x}" y="${Math.max(12, p.y - 9)}" text-anchor="middle" font-size="10" font-weight="700" fill="${fill}">${labelText}</text>` : ''}
        </g>
      `;
    })
    .join('');

  const gradId = `trendGrad_${Math.random().toString(36).slice(2, 8)}`;

  container.innerHTML = `
    <svg viewBox="0 0 ${width} ${height}" class="trend-svg" role="img" aria-label="成績趨勢折線圖">
      <defs>
        <linearGradient id="${gradId}" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="${accentColor}" stop-opacity="0.22" />
          <stop offset="100%" stop-color="${accentColor}" stop-opacity="0.01" />
        </linearGradient>
      </defs>
      ${gridLines}
      <line x1="${pad.left}" y1="${passY}" x2="${width - pad.right}" y2="${passY}" stroke="#DC2626" stroke-width="1.25" stroke-dasharray="4 4" opacity="0.7" />
      <text x="${width - pad.right}" y="${passY - 4}" text-anchor="end" font-size="9.5" font-weight="600" fill="#DC2626">合格線 ${passLine}%</text>
      ${areaStr ? `<polygon points="${areaStr}" fill="url(#${gradId})" />` : ''}
      ${points.length > 1 ? `<polyline points="${polylineStr}" fill="none" stroke="${accentColor}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" />` : ''}
      ${dots}
      ${xLabels}
    </svg>
  `;

  if (typeof onSelectRecord === 'function') {
    container.querySelectorAll('.chart-point').forEach((el) => {
      el.addEventListener('click', () => {
        const recId = el.getAttribute('data-record-id');
        const found = sorted.find((r) => r.record_id === recId);
        if (found) onSelectRecord(found);
      });
    });
  }
}

function escapeXml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
