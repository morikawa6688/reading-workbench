/**
 * ai.js — Gemini API client for summarizing chapters and selected passages into Chapter Notes
 */

import { store } from './store.js?v=14';

export const GEMINI_MODELS = [
  { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash Lite（推荐 · 免费快速）' },
  { id: 'gemini-3.5-flash', label: 'Gemini 3.5 Flash（均衡）' },
  { id: 'gemini-3.5-pro', label: 'Gemini 3.5 Pro（深度总结）' },
  { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro' },
];

export const THINKING_LEVELS = [
  { id: 'LOW', label: '轻度思考（推荐 · 兼顾速度与质量）' },
  { id: 'MINIMAL', label: '极简思考（最快）' },
  { id: 'MEDIUM', label: '中度思考（更细致）' },
  { id: 'HIGH', label: '深度思考（最深入 · 耗时较长）' },
  { id: 'default', label: '模型默认（不显式指定）' },
];

export const PROMPT_CATEGORIES = [
  {
    id: 'fiction',
    label: '小说',
    prompt: `请用简洁生动的中文整理这篇小说/文学章节的读书笔记，包含：
1. 【情节脉络】2-3 句话概括本章核心情节与推进；
2. 【人物与心理】梳理主要人物的言行、心理变化或关系张力；
3. 【细节与伏笔】提炼值得留意的象征、意象或可能埋下的伏笔；
4. 【金句与感悟】摘录或提炼 1-2 句打动人的表达及阅读感悟。
不要使用多余开场白，直接输出清晰易读的 Markdown 笔记。`,
  },
  {
    id: 'nonfiction',
    label: '非虚构',
    prompt: `请用简洁清晰的中文整理这篇非虚构/社科章节的读书笔记，包含：
1. 【核心论点】1-2 句话提炼作者在本章最想证明的观点；
2. 【论证与案例】3-5 条关键论据、历史/现实案例或数据支撑；
3. 【核心概念】解释本章出现的重要术语或思维模型；
4. 【延伸思考】1-2 个值得进一步追问或结合现实反思的问题。
不要使用多余开场白，直接输出清晰易读的 Markdown 笔记。`,
  },
  {
    id: 'skill',
    label: '技能',
    prompt: `请用精炼、偏实操的中文整理这篇技能/方法论章节的读书笔记，包含：
1. 【解决什么问题】1-2 句话说明本章方法针对的核心痛点；
2. 【核心步骤 / 方法】按顺序列出可复用的关键步骤或原则（3-5 条）；
3. 【常见误区】指出实践时容易踩的坑或前提边界；
4. 【行动清单】给出 2-3 条立刻可以在日常中演练的具体小行动。
不要使用多余开场白，直接输出清晰易读的 Markdown 笔记。`,
  },
  {
    id: 'reference',
    label: '教材',
    prompt: `请用条理清晰、适合系统学习与复习的中文整理这章教材笔记，包含：
1. 【学习目标与知识脉络】1-2 句话说明本章要掌握的核心目标，并用层级要点梳理知识结构；
2. 【核心概念 / 定理 / 公式】准确提炼本章必须掌握的定义、原理、公式或推导逻辑；
3. 【重点、难点与易错辨析】标出高频考点、最难理解的部分以及容易混淆的概念对比；
4. 【自测思考题】出 2-3 道简短的自测问题（附简明参考答案要点）帮助检验掌握程度。
不要使用多余开场白，直接输出清晰易读的 Markdown 笔记。`,
  },
];

export function getDefaultPromptByCategory(categoryId) {
  const found = PROMPT_CATEGORIES.find((c) => c.id === categoryId) || PROMPT_CATEGORIES[0];
  return found.prompt;
}

export function getGeminiConfig() {
  const saved = store.state.geminiConfig || {};
  let model = saved.model || 'gemini-3.5-flash-lite';
  if (model === 'gemini-2.5-flash' || model === 'gemini-2.0-flash') {
    model = 'gemini-3.5-flash-lite';
    store.state.geminiConfig = { ...saved, model };
    store.save();
  }
  const promptCategory = PROMPT_CATEGORIES.some((c) => c.id === saved.promptCategory)
    ? saved.promptCategory
    : 'fiction';
  const promptTemplates = { ...(saved.promptTemplates || {}) };
  if (!saved.textbookPromptResetV1) {
    delete promptTemplates.reference;
    store.state.geminiConfig = {
      ...saved,
      promptTemplates,
      textbookPromptResetV1: true,
    };
    store.save();
  }
  return {
    apiKey: (saved.apiKey || '').trim(),
    model,
    thinkingLevel: saved.thinkingLevel || 'LOW',
    summaryMode: saved.summaryMode === 'web' ? 'web' : 'api',
    hideAiSettings: Boolean(saved.hideAiSettings),
    promptCategory,
    promptTemplates,
    baseUrl: (saved.baseUrl || 'https://generativelanguage.googleapis.com').replace(/\/+$/, ''),
  };
}

export function getActivePrompt(categoryId) {
  const cfg = getGeminiConfig();
  const cat = categoryId || cfg.promptCategory;
  const custom = cfg.promptTemplates?.[cat];
  return typeof custom === 'string' && custom.trim() ? custom : getDefaultPromptByCategory(cat);
}

export function saveGeminiConfig(patch) {
  store.state.geminiConfig = {
    ...getGeminiConfig(),
    ...patch,
  };
  store.save();
}

export async function listAvailableModels({ apiKey, baseUrl }) {
  const key = (apiKey || '').trim();
  if (!key) throw new Error('请先填写 Gemini API Key');
  const base = (baseUrl || 'https://generativelanguage.googleapis.com').replace(/\/+$/, '');
  const res = await fetch(`${base}/v1beta/models?key=${encodeURIComponent(key)}&pageSize=100`);
  if (!res.ok) {
    let detail = `HTTP ${res.status}`;
    try {
      const err = await res.json();
      if (err?.error?.message) detail = err.error.message;
    } catch (_) {}
    throw new Error(`拉取模型列表失败：${detail}`);
  }
  const data = await res.json();
  return (data.models || [])
    .filter((m) => Array.isArray(m.supportedGenerationMethods) && m.supportedGenerationMethods.includes('generateContent'))
    .map((m) => ({
      id: (m.name || '').replace(/^models\//, ''),
      label: m.displayName ? `${m.displayName} (${(m.name || '').replace(/^models\//, '')})` : (m.name || '').replace(/^models\//, ''),
    }))
    .filter((m) => m.id);
}

export function buildSummaryPrompt({ mode, bookTitle, chapterTitle, text, categoryId, forWeb = false }) {
  const trimmed = (text || '').replace(/\s+/g, ' ').trim();
  if (!trimmed) {
    throw new Error('该内容为空，无法汇总');
  }

  // Cap very long texts while allowing a broader budget for whole-book summaries
  const maxLen = mode === 'book' ? 56000 : 28000;
  const clipped = trimmed.length > maxLen ? trimmed.slice(0, maxLen) + '\n…（后文已截断）' : trimmed;

  const userInstruction = getActivePrompt(categoryId);
  let sourceLabel = `以下《${bookTitle}》的「${chapterTitle || '本章'}」全文`;
  if (mode === 'passage') {
    sourceLabel = `以下选自《${bookTitle}》（${chapterTitle || '正文'}）的原文片段`;
  } else if (mode === 'book') {
    sourceLabel = `以下整本《${bookTitle}》的目录与各章节核心内容`;
  }

  const webFormatRule = forWeb
    ? `\n\n格式要求：请将最终生成的完整笔记以标准 Markdown（.md）格式，放在一个 \`\`\`markdown 代码块中输出，方便我一键复制或保存为 .md 文件。`
    : '';

  return `你是一位擅长深度阅读与读书笔记整理的助手。请根据以下要求，针对${sourceLabel}进行整理：

${userInstruction}${webFormatRule}

原文内容：
${clipped}`;
}

export async function summarizeWithGemini({ mode, bookTitle, chapterTitle, text, categoryId }) {
  const cfg = getGeminiConfig();
  if (!cfg.apiKey) {
    throw new Error('NO_API_KEY');
  }

  const prompt = buildSummaryPrompt({ mode, bookTitle, chapterTitle, text, categoryId });

  const url = `${cfg.baseUrl}/v1beta/models/${encodeURIComponent(cfg.model)}:generateContent?key=${encodeURIComponent(cfg.apiKey)}`;

  const generationConfig = {
    temperature: 0.4,
  };
  if (cfg.thinkingLevel && cfg.thinkingLevel !== 'default') {
    generationConfig.thinkingConfig = {
      thinkingLevel: cfg.thinkingLevel,
    };
  }

  const bodyStr = JSON.stringify({
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    generationConfig,
  });

  let res;
  for (let attempt = 0; attempt < 2; attempt++) {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: bodyStr,
    });
    if (res.ok || (res.status !== 503 && res.status !== 429) || attempt === 1) {
      break;
    }
    await new Promise((r) => setTimeout(r, 1500));
  }

  if (!res.ok) {
    let detail = `HTTP ${res.status}`;
    try {
      const errJson = await res.json();
      if (errJson?.error?.message) detail = errJson.error.message;
    } catch (_) {
      // ignore
    }
    throw new Error(`Gemini 调用失败：${detail}`);
  }

  const data = await res.json();
  const parts = data?.candidates?.[0]?.content?.parts || [];
  const summary = parts.map((p) => p.text || '').join('').trim();
  if (!summary) {
    throw new Error('Gemini 未返回有效内容，请稍后重试');
  }
  return summary;
}
