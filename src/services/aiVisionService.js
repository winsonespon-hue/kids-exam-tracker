/**
 * ============================================================================
 * AI Vision 試卷識別模組 (src/services/aiVisionService.js)
 * ============================================================================
 * 直接沿用「同事食飯分賬 App (lunch-split)」嘅同一套 AI Vision API 呼叫方式、
 * 模型清單、免費模型備援機制及圖片壓縮邏輯，讓你無需重新設定或研究新平台。
 */

export const AI_MODEL_PRESETS = {
  openrouter: [
    { value: 'nvidia/nemotron-3.5-super-vl:free', label: 'nvidia/nemotron-3.5-super-vl:free（免費推薦・實測 3 秒極準）' },
    { value: 'google/gemma-4-26b-a4b-it:free', label: 'google/gemma-4-26b-a4b-it:free（免費備用・Gemma 4 視覺）' },
    { value: 'google/gemma-4-31b-it:free', label: 'google/gemma-4-31b-it:free（免費・Gemma 4 大模型）' },
    { value: 'google/gemini-2.5-flash', label: 'google/gemini-2.5-flash（付費極平・最穩定）' },
    { value: 'qwen/qwen2.5-vl-72b-instruct', label: 'qwen/qwen2.5-vl-72b-instruct（付費・中文手寫強）' },
    { value: 'openai/gpt-4o-mini', label: 'openai/gpt-4o-mini（付費・穩定快速）' }
  ],
  gemini: [
    { value: 'gemini-2.5-flash', label: 'gemini-2.5-flash（推薦・快準省額度）' },
    { value: 'gemini-2.5-flash-lite', label: 'gemini-2.5-flash-lite（超快輕量）' },
    { value: 'gemini-2.5-pro', label: 'gemini-2.5-pro（複雜手寫試卷推薦）' }
  ],
  custom: [
    { value: 'glm-4v-flash', label: '智譜 glm-4v-flash（免費視覺模型）' },
    { value: 'qwen-vl-plus', label: '阿里雲通義千問 qwen-vl-plus' },
    { value: 'gpt-4o-mini', label: 'OpenAI gpt-4o-mini' }
  ]
};

export const OPENROUTER_FREE_VISION_FALLBACKS = [
  'nvidia/nemotron-3.5-super-vl:free',
  'google/gemma-4-26b-a4b-it:free',
  'google/gemma-4-31b-it:free'
];

/**
 * 壓縮試卷相片（保留手寫分數清晰度同時節省流量及 Drive 空間）
 */
export function compressImageFile(file, maxDimension = 1400, quality = 0.8) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('讀取圖片失敗'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('無法解碼圖片檔案'));
      img.onload = () => {
        let { width, height } = img;
        if (width > maxDimension || height > maxDimension) {
          if (width >= height) {
            height = Math.round((height * maxDimension) / width);
            width = maxDimension;
          } else {
            width = Math.round((width * maxDimension) / height);
            height = maxDimension;
          }
        }

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);

        const mimeType = 'image/jpeg';
        const dataUrl = canvas.toDataURL(mimeType, quality);
        const base64 = dataUrl.split(',')[1];
        const sizeKB = Math.round((base64.length * 3) / 4 / 1024);

        resolve({ dataUrl, base64, mimeType, sizeKB });
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

function buildExamOcrPrompt(defaultGrade = '') {
  return [
    '你係一位專精香港及華語中小學試卷、默書簿及測驗卷嘅 AI 視覺識別助手。請仔細閱讀相片上嘅印刷及老師紅筆手寫資料，並嚴格只輸出 JSON（不要加 markdown 代碼塊或任何額外解釋文字）。',
    'JSON 結構必須如下：',
    '{',
    '  "exam_date": "YYYY-MM-DD（若卷面無日期請留空字串）",',
    '  "subject": "科目名稱（請盡量標準化為：中文、英文、數學、常識、科學、普通話、人文、綜合科學；如屬其他科目請如實填寫）",',
    '  "exam_type": "評估類型（只限四選一：默書、小測、測驗、考試；Dictation 填默書、Quiz 填小測、Test 填測驗、Exam/期中/期終填考試）",',
    `  "grade": "所屬年級（例如 P1 至 P6 或 S1 至 S6；例如小三填 P3、中一填 S1；若試卷無寫請填 ${defaultGrade ? `"${defaultGrade}"` : '空字串'}）",`,
    '  "score": 85,',
    '  "max_score": 100,',
    '  "notes": "簡短備註（例如單元名稱、卷別 Paper 1 / Listening 等，無則留空字串）"',
    '}',
    '規則：',
    '1. 老師紅筆寫「85/100」或「42 / 50」時，score 填分子（85 或 42），max_score 填分母（100 或 50）。',
    '2. 若卷面只寫單一得分（例如「92分」或「88」），未見滿分，max_score 預設填 100。',
    '3. 若卷面分數無法辨認，score 填 null，max_score 填 100。',
    '4. score 與 max_score 必須為純數字（不要帶「分」字或 % 符號）。'
  ].join('\n');
}

export function extractJsonObject(rawText) {
  const cleaned = String(rawText || '')
    .replace(/```json\s*/gi, '')
    .replace(/```/g, '')
    .trim();
  try {
    return JSON.parse(cleaned);
  } catch (e) {
    const firstBrace = cleaned.indexOf('{');
    const lastBrace = cleaned.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      return JSON.parse(cleaned.slice(firstBrace, lastBrace + 1));
    }
    throw new Error('無法解析 AI 回傳嘅 JSON 格式');
  }
}

async function callOpenAICompatibleVision({ endpoint, apiKey, model, base64, mimeType, prompt, isOpenRouter = false }) {
  const headers = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${apiKey}`
  };
  if (isOpenRouter) {
    headers['HTTP-Referer'] = window.location.origin || 'https://kids-exam-tracker.app';
    headers['X-Title'] = 'KidsExamTracker';
  }

  const resp = await fetch(endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model,
      temperature: 0.1,
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: prompt },
            {
              type: 'image_url',
              image_url: {
                url: `data:${mimeType};base64,${base64}`
              }
            }
          ]
        }
      ]
    })
  });

  if (!resp.ok) {
    const errTxt = await resp.text();
    if (resp.status === 401) throw new Error('API Key 無效或未正確複製 (401)');
    if (resp.status === 402) throw new Error('帳戶餘額不足 (402)：可改選 :free 免費模型或增值少少');
    if (resp.status === 429) throw new Error('免費模型暫時繁忙或超過速率限制 (429)，請稍候再試或改用其他模型');
    if (resp.status === 404) throw new Error(`搵唔到模型「${model}」(404)，請喺設定更換其他模型 ID`);
    throw new Error(`AI API 錯誤 (${resp.status})：${errTxt.slice(0, 180)}`);
  }

  const data = await resp.json();
  const content = data?.choices?.[0]?.message?.content;
  const rawText = Array.isArray(content)
    ? content.map((part) => (typeof part === 'string' ? part : part.text || '')).join('\n')
    : content;

  if (!rawText) {
    throw new Error('AI 沒有回傳任何識別文字');
  }
  return extractJsonObject(rawText);
}

async function callGeminiDirect({ apiKey, model, base64, mimeType, prompt }) {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const resp = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [
        {
          parts: [
            { text: prompt },
            {
              inline_data: {
                mime_type: mimeType,
                data: base64
              }
            }
          ]
        }
      ],
      generationConfig: {
        temperature: 0.1,
        responseMimeType: 'application/json'
      }
    })
  });

  if (!resp.ok) {
    const errTxt = await resp.text();
    throw new Error(`Gemini API 錯誤 (${resp.status})：${errTxt.slice(0, 180)}`);
  }

  const data = await resp.json();
  const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!rawText) {
    throw new Error('Gemini 沒有回傳任何識別文字');
  }
  return extractJsonObject(rawText);
}

/**
 * 統一試卷 OCR 入口（支援 OpenRouter 自動免費備援、Gemini 直連、自訂 OpenAI 相容端點）
 */
export async function recognizeExamPaper({ base64, mimeType, aiSettings, defaultGrade = '', onStatus = null }) {
  const provider = aiSettings.aiProvider || 'openrouter';
  const apiKey = (aiSettings.aiApiKey || '').trim();
  const model =
    (aiSettings.aiModel || '').trim() ||
    (provider === 'gemini' ? 'gemini-2.5-flash' : 'nvidia/nemotron-3.5-super-vl:free');

  if (!apiKey) {
    throw new Error('尚未填寫 AI API Key：請前往「設定」分頁輸入 OpenRouter / Gemini API Key（可直接沿用食飯分賬 App 同一組 Key）。');
  }

  const prompt = buildExamOcrPrompt(defaultGrade);
  const providerLabel = provider === 'openrouter' ? 'OpenRouter AI' : provider === 'gemini' ? 'Gemini AI' : '自訂視覺 AI';
  onStatus?.(`${providerLabel}（${model}）正在分析試卷（約需 3–10 秒）…`);

  if (provider === 'openrouter') {
    const candidates = model.endsWith(':free')
      ? [model, ...OPENROUTER_FREE_VISION_FALLBACKS.filter((m) => m !== model)]
      : [model];

    let lastErr = null;
    for (let i = 0; i < candidates.length; i++) {
      const candidate = candidates[i];
      if (i > 0) {
        onStatus?.(`模型繁忙，自動切換備用免費模型（${candidate}）…`);
      }
      try {
        const parsed = await callOpenAICompatibleVision({
          endpoint: 'https://openrouter.ai/api/v1/chat/completions',
          apiKey,
          model: candidate,
          base64,
          mimeType,
          prompt,
          isOpenRouter: true
        });
        return { parsed, usedModel: candidate };
      } catch (err) {
        lastErr = err;
        const retryable = /429|404/.test(err.message || '');
        if (!retryable || i === candidates.length - 1) throw err;
      }
    }
    throw lastErr;
  }

  if (provider === 'custom') {
    const customEndpoint = (aiSettings.aiCustomEndpoint || '').trim();
    if (!customEndpoint) {
      throw new Error('請先喺「設定」分頁填寫自訂 API Endpoint URL');
    }
    const parsed = await callOpenAICompatibleVision({
      endpoint: customEndpoint,
      apiKey,
      model,
      base64,
      mimeType,
      prompt,
      isOpenRouter: false
    });
    return { parsed, usedModel: model };
  }

  const parsed = await callGeminiDirect({
    apiKey,
    model,
    base64,
    mimeType,
    prompt
  });
  return { parsed, usedModel: model };
}

/**
 * 驗證 OpenRouter API Key（沿用 lunch-split 驗證方式）
 */
export async function verifyOpenRouterKey(apiKey) {
  const resp = await fetch('https://openrouter.ai/api/v1/auth/key', {
    headers: { Authorization: `Bearer ${apiKey.trim()}` }
  });
  if (!resp.ok) {
    throw new Error(`驗證失敗 (HTTP ${resp.status})`);
  }
  const json = await resp.json();
  return json?.data || {};
}
