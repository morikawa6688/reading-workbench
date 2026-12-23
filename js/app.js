/**
 * app.js — Main application controller & view renderer
 */

import { store } from './store.js?v=14';
import { parseLocalBookFile } from './parsers.js?v=14';
import { ReaderController } from './reader.js?v=14';
import { exportWorkspaceZip } from './exporter.js?v=1';
import { GEMINI_MODELS, THINKING_LEVELS, PROMPT_CATEGORIES, getDefaultPromptByCategory, getActivePrompt, getGeminiConfig, saveGeminiConfig, listAvailableModels, summarizeWithGemini, buildSummaryPrompt } from './ai.js?v=14';

let currentView = 'dashboard';
let shelfFilter = 'reading'; // 'reading' | 'finished' | 'all'
let tagFilter = 'all';   // 'all' | tag name
let searchQuery = '';
let activeNoteBook = null; // null = notes overview, string = bookTitle subpage

const viewContainer = document.getElementById('viewContainer');
const navMenu = document.getElementById('navMenu');
const bookFileInput = document.getElementById('bookFileInput');
const globalSearchInput = document.getElementById('globalSearchInput');
const sidebarUploadBtn = document.getElementById('sidebarUploadBtn');
const sidebarExportBtn = document.getElementById('sidebarExportBtn');
const modalBackdrop = document.getElementById('modalBackdrop');
const modalTitle = document.getElementById('modalTitle');
const modalBody = document.getElementById('modalBody');
const modalCloseBtn = document.getElementById('modalCloseBtn');
const toastContainer = document.getElementById('toastContainer');
const bookContextMenu = document.getElementById('bookContextMenu');
const bookContextMenuTitle = document.getElementById('bookContextMenuTitle');
const importBookMenu = document.getElementById('importBookMenu');
const exportDataMenu = document.getElementById('exportDataMenu');
let contextBookId = null;
let isExportingZip = false;

function escapeHtml(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const LATEX_SYMBOL_MAP = {
  '\\rightarrow': '→',
  '\\to': '→',
  '\\longrightarrow': '⟶',
  '\\leftarrow': '←',
  '\\longleftarrow': '⟵',
  '\\leftrightarrow': '↔',
  '\\longleftrightarrow': '⟷',
  '\\Rightarrow': '⇒',
  '\\Longrightarrow': '⟹',
  '\\Leftarrow': '⇐',
  '\\Leftrightarrow': '⇔',
  '\\iff': '⇔',
  '\\uparrow': '↑',
  '\\downarrow': '↓',
  '\\times': '×',
  '\\div': '÷',
  '\\pm': '±',
  '\\approx': '≈',
  '\\neq': '≠',
  '\\ne': '≠',
  '\\le': '≤',
  '\\leq': '≤',
  '\\ge': '≥',
  '\\geq': '≥',
  '\\infty': '∞',
  '\\cdot': '·',
  '\\ldots': '…',
  '\\cdots': '⋯',
  '\\dots': '…',
  '\\alpha': 'α',
  '\\beta': 'β',
  '\\gamma': 'γ',
  '\\delta': 'δ',
  '\\Delta': 'Δ',
  '\\pi': 'π',
  '\\sigma': 'σ',
  '\\mu': 'μ',
  '\\theta': 'θ',
  '\\lambda': 'λ',
  '\\sum': '∑',
  '\\in': '∈',
  '\\notin': '∉',
  '\\subset': '⊂',
  '\\subseteq': '⊆',
};

function renderLatexInline(text) {
  return text.replace(/\$([^$\n]+?)\$/g, (match, inner) => {
    let replaced = inner.trim();
    let changed = false;
    replaced = replaced.replace(/\\[a-zA-Z]+/g, (cmd) => {
      if (LATEX_SYMBOL_MAP[cmd]) {
        changed = true;
        return LATEX_SYMBOL_MAP[cmd];
      }
      return cmd;
    });
    return changed ? replaced : match;
  });
}

function renderInlineMarkdown(escapedText) {
  return renderLatexInline(escapedText)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([\s\S]+?)\*\*/g, '<strong>$1</strong>')
    .replace(/__([\s\S]+?)__/g, '<strong>$1</strong>')
    .replace(/(^|[^\w*])\*([^*\n]+)\*(?!\*)/g, '$1<em>$2</em>');
}

function renderMarkdown(raw = '') {
  const lines = String(raw).replace(/\r\n/g, '\n').split('\n');
  const out = [];
  let listType = null; // 'ul' | 'ol'
  let paraBuf = [];

  const flushPara = () => {
    if (!paraBuf.length) return;
    out.push(`<p>${paraBuf.map((l) => renderInlineMarkdown(escapeHtml(l))).join('<br/>')}</p>`);
    paraBuf = [];
  };

  const closeList = () => {
    if (listType) {
      out.push(`</${listType}>`);
      listType = null;
    }
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      flushPara();
      closeList();
      continue;
    }

    if (/^---+$|^\*\*\*+$/.test(trimmed)) {
      flushPara();
      closeList();
      out.push('<hr/>');
      continue;
    }

    const headingMatch = trimmed.match(/^(#{1,4})\s+(.*)$/);
    if (headingMatch) {
      flushPara();
      closeList();
      const level = headingMatch[1].length;
      out.push(`<h${level}>${renderInlineMarkdown(escapeHtml(headingMatch[2]))}</h${level}>`);
      continue;
    }

    const quoteMatch = trimmed.match(/^>\s?(.*)$/);
    if (quoteMatch) {
      flushPara();
      closeList();
      out.push(`<blockquote>${renderInlineMarkdown(escapeHtml(quoteMatch[1]))}</blockquote>`);
      continue;
    }

    const ulMatch = trimmed.match(/^[-*+]\s+(.*)$/);
    if (ulMatch) {
      flushPara();
      if (listType !== 'ul') {
        closeList();
        listType = 'ul';
        out.push('<ul>');
      }
      out.push(`<li>${renderInlineMarkdown(escapeHtml(ulMatch[1]))}</li>`);
      continue;
    }

    const olMatch = trimmed.match(/^(\d+)[.)]\s+(.*)$/);
    if (olMatch) {
      flushPara();
      if (listType !== 'ol') {
        closeList();
        listType = 'ol';
        const startNum = Number(olMatch[1]) || 1;
        out.push(startNum > 1 ? `<ol start="${startNum}">` : '<ol>');
      }
      out.push(`<li>${renderInlineMarkdown(escapeHtml(olMatch[2]))}</li>`);
      continue;
    }

    closeList();
    paraBuf.push(trimmed);
  }

  flushPara();
  closeList();
  return out.join('');
}

function formatDuration(minutes = 0) {
  const m = Math.round(Number(minutes) || 0);
  if (m < 60) return `${m} 分钟`;
  const hrs = (m / 60).toFixed(1).replace(/\.0$/, '');
  return `${hrs}h`;
}

function showToast(message) {
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = message;
  toastContainer.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transition = 'opacity 0.25s ease';
    setTimeout(() => el.remove(), 260);
  }, 2600);
}

function openModal({ title, html, onBind }) {
  modalTitle.textContent = title;
  modalBody.innerHTML = html;
  modalBackdrop.classList.remove('hidden');
  const closeModal = () => modalBackdrop.classList.add('hidden');
  if (onBind) onBind(closeModal);
}

modalCloseBtn.addEventListener('click', () => modalBackdrop.classList.add('hidden'));

function openNoteDetailModal(noteId, { onBack = null } = {}) {
  const showViewMode = () => {
    const note = store.state.notes.find((n) => n.id === noteId);
    if (!note) {
      modalBackdrop.classList.add('hidden');
      return;
    }
    openModal({
      title: `${note.title} · 《${note.bookTitle}》`,
      html: `
        <div class="md-body">${renderMarkdown(note.content)}</div>
        <div class="modal-footer" style="${onBack ? 'justify-content:space-between;' : ''}">
          ${onBack ? '<button class="btn-secondary" id="noteDetailBackBtn">← 返回本书笔记</button>' : ''}
          <div style="display:flex;gap:10px;">
            <button class="btn-secondary" id="noteDetailEditBtn">编辑</button>
            <button class="btn-primary" id="noteDetailCloseBtn">关闭</button>
          </div>
        </div>
      `,
      onBind: (close) => {
        if (onBack) {
          document.getElementById('noteDetailBackBtn').addEventListener('click', onBack);
        }
        document.getElementById('noteDetailEditBtn').addEventListener('click', showEditMode);
        document.getElementById('noteDetailCloseBtn').addEventListener('click', close);
      },
    });
  };

  const showEditMode = () => {
    const note = store.state.notes.find((n) => n.id === noteId);
    if (!note) {
      modalBackdrop.classList.add('hidden');
      return;
    }
    openModal({
      title: `编辑笔记 · 《${note.bookTitle}》`,
      html: `
        <div class="form-group">
          <label class="form-label">章节 / 笔记标题</label>
          <input class="form-input" id="noteEditTitle" placeholder="输入笔记标题…" />
        </div>
        <div class="form-group">
          <label class="form-label">笔记内容（支持 Markdown）</label>
          <textarea class="form-textarea" id="noteEditContent" style="min-height:320px;" placeholder="输入笔记内容…"></textarea>
        </div>
        <div class="modal-footer">
          <button class="btn-secondary" id="noteEditCancelBtn">取消</button>
          <button class="btn-primary" id="noteEditSaveBtn">保存</button>
        </div>
      `,
      onBind: () => {
        const titleEl = document.getElementById('noteEditTitle');
        const contentEl = document.getElementById('noteEditContent');
        titleEl.value = note.title || '';
        contentEl.value = note.content || '';
        contentEl.focus();

        const handleSave = () => {
          const nextTitle = titleEl.value.trim();
          const nextContent = contentEl.value.trim();
          if (!nextTitle || !nextContent) {
            showToast('标题和内容不能为空');
            return;
          }
          store.updateNote(note.id, { title: nextTitle, content: nextContent });
          render();
          showToast('笔记已保存');
          showViewMode();
        };

        document.getElementById('noteEditCancelBtn').addEventListener('click', showViewMode);
        document.getElementById('noteEditSaveBtn').addEventListener('click', handleSave);

        const onKeydown = (e) => {
          if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
            e.preventDefault();
            handleSave();
          }
        };
        titleEl.addEventListener('keydown', onKeydown);
        contentEl.addEventListener('keydown', onKeydown);
      },
    });
  };

  showViewMode();
}

function openGeminiSettingsModal(onSaved) {
  const cfg = getGeminiConfig();
  const isPreset = GEMINI_MODELS.some((m) => m.id === cfg.model);
  const modelOptions = [
    ...GEMINI_MODELS.map(
      (m) => `<option value="${m.id}" ${cfg.model === m.id ? 'selected' : ''}>${m.label}</option>`
    ),
    `<option value="__custom__" ${!isPreset ? 'selected' : ''}>自定义模型 ID…</option>`,
  ].join('');

  const thinkingOptions = THINKING_LEVELS.map(
    (t) => `<option value="${t.id}" ${cfg.thinkingLevel === t.id ? 'selected' : ''}>${t.label}</option>`
  ).join('');

  let editingCat = cfg.promptCategory;
  const draftTemplates = { ...(cfg.promptTemplates || {}) };

  const catTabsHtml = PROMPT_CATEGORIES.map(
    (c) => `<button type="button" class="filter-tab ${c.id === editingCat ? 'active' : ''}" data-prompt-cat="${c.id}">${c.label}</button>`
  ).join('');

  openModal({
    title: '✦ Gemini 配置',
    html: `
      <div class="form-group" style="display:flex;align-items:center;justify-content:space-between;gap:12px;padding:10px 12px;background:rgba(88,116,83,0.08);border:1px solid rgba(88,116,83,0.2);border-radius:9px;">
        <label for="geminiHideAiToggle" style="font-size:13px;color:var(--ink-primary);cursor:pointer;margin:0;">隐藏所有 AI 总结设置</label>
        <input type="checkbox" id="geminiHideAiToggle" ${cfg.hideAiSettings ? 'checked' : ''} style="width:16px;height:16px;cursor:pointer;" />
      </div>
      <div id="geminiAllAiSettingsGroup" class="${cfg.hideAiSettings ? 'hidden' : ''}">
        <div class="form-group">
          <label class="form-label">总结方式</label>
          <select class="form-select" id="geminiSummaryModeSelect">
            <option value="web" ${cfg.summaryMode === 'web' ? 'selected' : ''}>使用 Gemini 网页版（Pro 会员 · 仅复制不自动跳转）</option>
            <option value="api" ${cfg.summaryMode !== 'web' ? 'selected' : ''}>使用 Gemini API（后台自动生成）</option>
          </select>
        </div>
        <div id="geminiApiFieldsGroup" class="${cfg.summaryMode === 'web' ? 'hidden' : ''}">
          <div class="form-group">
            <label class="form-label">Gemini API Key（仅保存在当前浏览器本地）</label>
            <input type="password" class="form-input" id="geminiKeyInput" value="${escapeHtml(cfg.apiKey)}" placeholder="AIza..." />
          </div>
          <div class="form-group">
            <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:6px;">
              <label class="form-label" style="margin-bottom:0;">选择模型</label>
              <button type="button" class="link-more" id="fetchGeminiModelsBtn" style="font-size:12px;">↻ 拉取账号可用模型</button>
            </div>
            <select class="form-select" id="geminiModelSelect">${modelOptions}</select>
          </div>
          <div class="form-group ${isPreset ? 'hidden' : ''}" id="geminiCustomModelGroup">
            <label class="form-label">自定义模型 ID</label>
            <input type="text" class="form-input" id="geminiCustomModelInput" value="${!isPreset ? escapeHtml(cfg.model) : ''}" placeholder="例如：gemini-3.5-flash-lite" />
          </div>
          <div class="form-group">
            <label class="form-label">思考深度（Thinking Level）</label>
            <select class="form-select" id="geminiThinkingSelect">${thinkingOptions}</select>
          </div>
          <div class="form-group">
            <label class="form-label">接口地址（可选，使用中转/代理时可修改）</label>
            <input type="text" class="form-input" id="geminiBaseUrlInput" value="${escapeHtml(cfg.baseUrl)}" placeholder="https://generativelanguage.googleapis.com" />
          </div>
        </div>
        <div class="form-group">
          <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px;gap:8px;flex-wrap:wrap;">
            <label class="form-label" style="margin-bottom:0;">提示词类别（Prompt）</label>
            <div class="filter-tabs" id="promptCatTabs">${catTabsHtml}</div>
          </div>
          <textarea class="form-textarea" id="geminiPromptInput" style="min-height:118px;">${escapeHtml(getActivePrompt(editingCat))}</textarea>
          <div style="display:flex;justify-content:flex-end;margin-top:4px;">
            <button type="button" class="link-more" id="resetGeminiPromptBtn" style="font-size:12px;">恢复该类默认提示词</button>
          </div>
        </div>
      </div>
      <div class="modal-footer">
        <button class="btn-secondary" id="gCancel">取消</button>
        <button class="btn-primary" id="gSave">保存配置</button>
      </div>
    `,
    onBind: (close) => {
      const hideAiToggle = document.getElementById('geminiHideAiToggle');
      const allAiSettingsGroup = document.getElementById('geminiAllAiSettingsGroup');
      const modeSelect = document.getElementById('geminiSummaryModeSelect');
      const apiFieldsGroup = document.getElementById('geminiApiFieldsGroup');
      const selectEl = document.getElementById('geminiModelSelect');
      const customGroup = document.getElementById('geminiCustomModelGroup');
      const customInput = document.getElementById('geminiCustomModelInput');
      const fetchBtn = document.getElementById('fetchGeminiModelsBtn');
      const promptInput = document.getElementById('geminiPromptInput');
      const promptCatTabs = document.getElementById('promptCatTabs');

      hideAiToggle.addEventListener('change', () => {
        allAiSettingsGroup.classList.toggle('hidden', hideAiToggle.checked);
      });

      modeSelect.addEventListener('change', () => {
        apiFieldsGroup.classList.toggle('hidden', modeSelect.value === 'web');
      });

      promptCatTabs.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-prompt-cat]');
        if (!btn) return;
        const nextCat = btn.dataset.promptCat;
        if (nextCat === editingCat) return;
        // Save current textarea draft before switching
        draftTemplates[editingCat] = promptInput.value.trim();
        editingCat = nextCat;
        promptCatTabs.querySelectorAll('[data-prompt-cat]').forEach((b) => {
          b.classList.toggle('active', b.dataset.promptCat === editingCat);
        });
        const nextVal = draftTemplates[editingCat];
        promptInput.value =
          typeof nextVal === 'string' && nextVal.trim() ? nextVal : getDefaultPromptByCategory(editingCat);
      });

      document.getElementById('resetGeminiPromptBtn').addEventListener('click', () => {
        const def = getDefaultPromptByCategory(editingCat);
        draftTemplates[editingCat] = def;
        promptInput.value = def;
      });

      selectEl.addEventListener('change', () => {
        customGroup.classList.toggle('hidden', selectEl.value !== '__custom__');
      });

      fetchBtn.addEventListener('click', async () => {
        const apiKey = document.getElementById('geminiKeyInput').value.trim();
        const baseUrl = document.getElementById('geminiBaseUrlInput').value.trim();
        const origText = fetchBtn.textContent;
        fetchBtn.textContent = '拉取中…';
        fetchBtn.disabled = true;
        try {
          const models = await listAvailableModels({ apiKey, baseUrl });
          if (!models.length) {
            showToast('未查到支持生成的模型');
          } else {
            const currentVal = selectEl.value === '__custom__' ? customInput.value.trim() : selectEl.value;
            selectEl.innerHTML = [
              ...models.map((m) => `<option value="${escapeHtml(m.id)}">${escapeHtml(m.label)}</option>`),
              `<option value="__custom__">自定义模型 ID…</option>`,
            ].join('');
            const hydro = models.find((m) => m.id.toLowerCase().includes('hydrogen') || m.label.toLowerCase().includes('hydrogen'));
            if (hydro) {
              selectEl.value = hydro.id;
              customGroup.classList.add('hidden');
              showToast(`已拉取 ${models.length} 个模型，并自动定位到 ${hydro.id}`);
            } else if (models.some((m) => m.id === currentVal)) {
              selectEl.value = currentVal;
              customGroup.classList.add('hidden');
              showToast(`已拉取 ${models.length} 个可用模型`);
            } else {
              showToast(`已拉取 ${models.length} 个可用模型，请在下拉列表中选择`);
            }
          }
        } catch (err) {
          showToast(err.message || '拉取模型失败');
        } finally {
          fetchBtn.textContent = origText;
          fetchBtn.disabled = false;
        }
      });

      document.getElementById('gCancel').addEventListener('click', close);
      document.getElementById('gSave').addEventListener('click', () => {
        const hideAiSettings = hideAiToggle.checked;
        const summaryMode = modeSelect.value;
        const apiKey = document.getElementById('geminiKeyInput').value.trim();
        const model =
          selectEl.value === '__custom__'
            ? customInput.value.trim() || 'gemini-3.5-flash-lite'
            : selectEl.value;
        const thinkingLevel = document.getElementById('geminiThinkingSelect').value;
        draftTemplates[editingCat] = promptInput.value.trim();
        const baseUrl = document.getElementById('geminiBaseUrlInput').value.trim() || 'https://generativelanguage.googleapis.com';
        saveGeminiConfig({
          hideAiSettings,
          summaryMode,
          apiKey,
          model,
          thinkingLevel,
          promptCategory: editingCat,
          promptTemplates: draftTemplates,
          baseUrl,
        });
        showToast(hideAiSettings ? '已隐藏所有 AI 总结设置' : 'Gemini 配置已保存');
        close();
        if (!hideAiSettings && (summaryMode === 'web' || apiKey) && onSaved) onSaved();
      });
    },
  });
}

function openReaderBookNotesModal(book) {
  const showList = () => {
    const bookNotes = [...store.state.notes]
      .filter((n) => n.bookTitle === book.title || (n.bookId && n.bookId === book.id))
      .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));

    openModal({
      title: `《${book.title}》 · 章节笔记（${bookNotes.length} 篇）`,
      html: `
        <div style="display:flex;justify-content:flex-end;margin-bottom:12px;">
          <button type="button" class="btn-primary" id="rbnNewBtn" style="padding:6px 12px;font-size:12.5px;">+ 新建本书笔记</button>
        </div>
        ${
          bookNotes.length
            ? `<div class="notes-list" id="rbnList">
                ${bookNotes
                  .map(
                    (n) => `
                  <div class="note-row" data-rbn-open="${n.id}" style="flex-direction:column;align-items:stretch;gap:6px;">
                    <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
                      <strong style="font-family:var(--font-serif);font-size:14.5px;">${escapeHtml(n.title)}</strong>
                      <button type="button" class="excerpt-action-btn danger" data-rbn-del="${n.id}">删除</button>
                    </div>
                    <div class="md-body md-preview">${renderMarkdown(n.content)}</div>
                  </div>
                `
                  )
                  .join('')}
              </div>`
            : `<div class="empty-state" style="padding:24px 8px;">本书暂时还没有章节笔记，可在左侧目录右键章节总结，或点右上角新建。</div>`
        }
        <div class="modal-footer">
          <button class="btn-secondary" id="rbnCloseBtn">关闭</button>
        </div>
      `,
      onBind: (close) => {
        document.getElementById('rbnCloseBtn').addEventListener('click', close);
        document.getElementById('rbnNewBtn').addEventListener('click', () => showCreate());

        const listEl = document.getElementById('rbnList');
        if (listEl) {
          listEl.addEventListener('click', (e) => {
            const delBtn = e.target.closest('[data-rbn-del]');
            if (delBtn) {
              e.stopPropagation();
              if (!window.confirm('确定要删除这篇章节笔记吗？删除后无法恢复。')) return;
              store.deleteNote(delBtn.dataset.rbnDel);
              showToast('已删除笔记');
              showList();
              return;
            }
            const card = e.target.closest('[data-rbn-open]');
            if (card) {
              const note = store.state.notes.find((x) => x.id === card.dataset.rbnOpen);
              if (note) showDetail(note);
            }
          });
        }
      },
    });
  };

  const showDetail = (note) => {
    openNoteDetailModal(note.id, { onBack: showList });
  };

  const showCreate = () => {
    const defaultTitle = book.currentChapterTitle || '';
    openModal({
      title: `新建《${book.title}》笔记`,
      html: `
        <div class="form-group">
          <label class="form-label">章节 / 笔记标题</label>
          <input class="form-input" id="rbnCreateTitle" value="${escapeHtml(defaultTitle)}" placeholder="例如：第2章 · 核心观点" />
        </div>
        <div class="form-group">
          <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:6px;">
            <label class="form-label" style="margin-bottom:0;">笔记内容（支持 Markdown）</label>
            <button type="button" class="link-more" id="rbnImportMdBtn" style="font-size:12px;">📄 导入 .md 文件</button>
            <input type="file" id="rbnImportMdInput" accept=".md,.txt" hidden />
          </div>
          <textarea class="form-textarea" id="rbnCreateContent" style="min-height:170px;" placeholder="记录思考与总结，或导入 .md 文件…"></textarea>
        </div>
        <div class="modal-footer" style="justify-content:space-between;">
          <button class="btn-secondary" id="rbnCreateBackBtn">← 返回列表</button>
          <div style="display:flex;gap:8px;">
            <button class="btn-secondary" id="rbnCreateCancelBtn">取消</button>
            <button class="btn-primary" id="rbnCreateSaveBtn">保存笔记</button>
          </div>
        </div>
      `,
      onBind: (close) => {
        const mdInput = document.getElementById('rbnImportMdInput');
        document.getElementById('rbnImportMdBtn').addEventListener('click', () => mdInput.click());
        mdInput.addEventListener('change', async (e) => {
          const file = e.target.files?.[0];
          mdInput.value = '';
          if (!file) return;
          document.getElementById('rbnCreateContent').value = await file.text();
          const titleEl = document.getElementById('rbnCreateTitle');
          if (!titleEl.value.trim()) {
            titleEl.value = file.name.replace(/\.[^.]+$/, '').trim();
          }
          showToast(`已导入 ${file.name}`);
        });
        document.getElementById('rbnCreateBackBtn').addEventListener('click', showList);
        document.getElementById('rbnCreateCancelBtn').addEventListener('click', close);
        document.getElementById('rbnCreateSaveBtn').addEventListener('click', () => {
          const title = document.getElementById('rbnCreateTitle').value.trim();
          const content = document.getElementById('rbnCreateContent').value.trim();
          if (!title || !content) return;
          store.addNote({
            bookId: book.id,
            bookTitle: book.title,
            title,
            content,
          });
          showToast('章节笔记已保存');
          showList();
        });
      },
    });
  };

  showList();
}

const reader = new ReaderController({
  onClose: () => render(),
  onDataChange: () => {
    if (document.getElementById('readerOverlay').classList.contains('hidden')) {
      render();
    }
  },
  onToast: showToast,
  onOpenModal: openModal,
  onOpenGeminiSettings: openGeminiSettingsModal,
  onOpenBookNotes: openReaderBookNotesModal,
});

function renderBookCover(book, compact = false) {
  if (book.coverDataUrl) {
    return `<img class="book-cover-img" src="${book.coverDataUrl}" alt="${escapeHtml(book.title)}" />`;
  }
  const titleSize = compact ? '12px' : '17px';
  return `
    <div class="book-cover-art" style="background:${book.coverStyle || 'linear-gradient(155deg,#2a4033,#18261e)'};color:${book.coverTextColor || '#f5eedf'};">
      <div class="book-cover-art-title" style="font-size:${titleSize}">${escapeHtml(book.title)}</div>
      ${compact ? '' : `<div class="book-cover-art-author">${escapeHtml(book.author || '')}</div>`}
    </div>
  `;
}

function getBookTagsList(book) {
  if (Array.isArray(book.tags)) return book.tags;
  if (book.tag && book.tag !== '本地导入') return [book.tag];
  return [];
}

function renderTagFilterSelect() {
  const tags = store.getAllTags();
  const options = [
    `<option value="all" ${tagFilter === 'all' ? 'selected' : ''}>🏷 全部标签</option>`,
    ...tags.map(
      (t) => `<option value="${escapeHtml(t)}" ${tagFilter === t ? 'selected' : ''}>🏷 ${escapeHtml(t)}</option>`
    ),
  ];
  return `<select class="tag-filter-select" data-tag-filter-select title="按标签筛选">${options.join('')}</select>`;
}

function renderBookCard(book) {
  const isFinished = book.status === 'finished';
  const formatBadge =
    book.format && book.format !== 'DEMO'
      ? `<span class="book-format-tag">${escapeHtml(book.format)}</span>`
      : '';
  const tagsHtml = getBookTagsList(book)
    .slice(0, 2)
    .map((t) => `<span class="book-tag-chip">${escapeHtml(t)}</span>`)
    .join('');
  return `
    <div class="book-card" data-open-book="${book.id}">
      <div class="book-cover-wrap">
        ${renderBookCover(book)}
        ${formatBadge}
        <button class="book-delete-btn" data-delete-book="${book.id}" title="从书架移除">×</button>
      </div>
      <div class="book-title" title="${escapeHtml(book.title)}">${escapeHtml(book.title)}</div>
      <div class="book-meta-row">
        <span class="status-badge ${isFinished ? 'finished' : ''}">${isFinished ? '已读' : '在读'}</span>
        ${tagsHtml}
      </div>
      <div class="book-progress-row">
        <div class="progress-track">
          <div class="progress-fill" style="width:${book.progress || 0}%"></div>
        </div>
        <span class="progress-pct">${book.progress || 0}%</span>
      </div>
    </div>
  `;
}

function renderExcerptCard(ex) {
  return `
    <div class="excerpt-card">
      <div>
        <div class="excerpt-quote-mark">“</div>
        <div class="excerpt-text">${escapeHtml(ex.text)}</div>
        ${ex.note ? `<div class="excerpt-note">${escapeHtml(ex.note)}</div>` : ''}
      </div>
      <div class="excerpt-footer">
        <span class="excerpt-source">——《${escapeHtml(ex.bookTitle)}》</span>
        <div class="excerpt-actions">
          <button class="excerpt-action-btn" data-copy-excerpt="${ex.id}">复制</button>
          <button class="excerpt-action-btn danger" data-delete-excerpt="${ex.id}">删除</button>
        </div>
      </div>
    </div>
  `;
}

function getFilteredBooks() {
  const q = searchQuery.trim().toLowerCase();
  return store.state.books.filter((b) => {
    const bTags = getBookTagsList(b);
    if (q) {
      return (
        b.title.toLowerCase().includes(q) ||
        (b.author || '').toLowerCase().includes(q) ||
        bTags.some((t) => t.toLowerCase().includes(q))
      );
    }
    if (shelfFilter === 'reading' && b.status !== 'reading') return false;
    if (shelfFilter === 'finished' && b.status !== 'finished') return false;
    if (tagFilter !== 'all' && !bTags.includes(tagFilter)) return false;
    return true;
  });
}

function renderDashboard() {
  const stats = store.getStats();
  const filteredBooks = getFilteredBooks();
  const displayBooks = filteredBooks.slice(0, 4);

  const continueBook =
    [...store.state.books]
      .filter((b) => b.status === 'reading')
      .sort((a, b) => (b.lastReadAt || 0) - (a.lastReadAt || 0))[0] || null;

  const q = searchQuery.trim().toLowerCase();
  const excerpts = store.state.excerpts
    .filter((e) => !q || e.text.toLowerCase().includes(q) || e.bookTitle.toLowerCase().includes(q))
    .slice(0, 2);

  const notes = store.state.notes
    .filter((n) => !q || n.title.toLowerCase().includes(q) || n.bookTitle.toLowerCase().includes(q))
    .slice(0, 3);

  const maxWeekHours = Math.max(3, ...stats.weekDays.map((d) => d.hours));

  viewContainer.innerHTML = `
    <!-- KPI Row -->
    <section class="stats-grid">
      <div class="stat-card">
        <div class="stat-icon">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
            <path d="M2 5.5C2 4.67 2.67 4 3.5 4H9C10.66 4 12 5.34 12 7V20C12 18.9 11.1 18 10 18H3.5C2.67 18 2 17.33 2 16.5V5.5Z"/>
            <path d="M22 5.5C22 4.67 21.33 4 20.5 4H15C13.34 4 12 5.34 12 7V20C12 18.9 12.9 18 14 18H20.5C21.33 18 22 17.33 22 16.5V5.5Z"/>
          </svg>
        </div>
        <div>
          <div class="stat-label">在读书籍</div>
          <div class="stat-value">${stats.readingCount}</div>
        </div>
      </div>

      <div class="stat-card">
        <div class="stat-icon">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
            <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/>
            <path d="M6.5 2H20V22H6.5A2.5 2.5 0 0 1 4 19.5V4.5A2.5 2.5 0 0 1 6.5 2Z"/>
          </svg>
        </div>
        <div>
          <div class="stat-label">本年已读</div>
          <div class="stat-value">${stats.finishedCount}</div>
        </div>
        <button class="stat-reset-btn" data-reset-yearly-finished title="清零本年已读统计">清零</button>
      </div>

      <div class="stat-card">
        <div class="stat-icon">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
            <path d="M19 21L12 16L5 21V5A2 2 0 0 1 7 3H17A2 2 0 0 1 19 5V21Z"/>
          </svg>
        </div>
        <div>
          <div class="stat-label">收藏摘录</div>
          <div class="stat-value">${stats.excerptCount}</div>
        </div>
      </div>

      <div class="stat-card">
        <div class="stat-icon">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
            <circle cx="12" cy="12" r="9"/>
            <path d="M12 7V12L15.5 14"/>
          </svg>
        </div>
        <div>
          <div class="stat-label">周阅读时长</div>
          <div class="stat-value">${formatDuration(stats.weekTotalMinutes)}</div>
        </div>
      </div>
    </section>

    <!-- Main 2-Column Dashboard -->
    <section class="dashboard-grid">
      <div class="dashboard-col">
        <!-- My Bookshelf Panel -->
        <div class="panel">
          <div class="panel-header">
            <div class="panel-title">
              <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
                <path d="M4 16V4M8 16V4M12 16V5.5L16 16"/>
              </svg>
              <span>我的书架</span>
            </div>
            <div class="panel-actions">
              <div class="filter-tabs">
                <button class="filter-tab ${!q && shelfFilter === 'reading' ? 'active' : ''}" data-shelf-filter="reading">在读</button>
                <button class="filter-tab ${!q && shelfFilter === 'finished' ? 'active' : ''}" data-shelf-filter="finished">已读</button>
                <button class="filter-tab ${q || shelfFilter === 'all' ? 'active' : ''}" data-shelf-filter="all">全部</button>
              </div>
              ${renderTagFilterSelect()}
              <button class="btn-secondary" data-trigger-upload style="padding:4px 10px;font-size:12px;">+ 导入书籍</button>
              <button class="link-more" data-goto-view="bookshelf">查看全部 &gt;</button>
            </div>
          </div>

          ${
            displayBooks.length
              ? `<div class="books-grid">${displayBooks.map(renderBookCard).join('')}</div>`
              : `<div class="empty-state">${q ? `未在全部书籍中找到「${escapeHtml(searchQuery.trim())}」` : '当前筛选下没有书籍，点击右上角「+ 导入书籍」上传 EPUB / PDF / TXT。'}</div>`
          }
        </div>

        <!-- Excerpt Cards Panel -->
        <div class="panel">
          <div class="panel-header">
            <div class="panel-title">
              <span style="font-family:Georgia,serif;font-size:20px;line-height:1;color:var(--sage-dark);">“</span>
              <span>摘录卡片</span>
            </div>
            <button class="link-more" data-goto-view="excerpts">查看全部 &gt;</button>
          </div>

          ${
            excerpts.length
              ? `<div class="excerpts-grid">${excerpts.map(renderExcerptCard).join('')}</div>`
              : `<div class="empty-state">还没有摘录卡片。打开任意书籍，划选句子后右键即可添加。</div>`
          }
        </div>
      </div>

      <div class="dashboard-col">
        <!-- Weekly Reading Chart -->
        <div class="panel">
          <div class="panel-header" style="margin-bottom:8px;">
            <div class="panel-title">
              <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round">
                <path d="M4.5 15.5V10.5M8.5 15.5V7M12.5 15.5V9M16.5 15.5V4.5"/>
              </svg>
              <span>本周阅读</span>
            </div>
            <span class="weekly-total">共 ${formatDuration(stats.weekTotalMinutes)}</span>
          </div>

          <div class="bar-chart">
            ${stats.weekDays
              .map((d) => {
                const pct = Math.max(5, Math.round((d.hours / maxWeekHours) * 100));
                return `
                  <div class="bar-col ${d.isToday ? 'today' : ''}" title="${d.key}：${Math.round(d.minutes)} 分钟">
                    <span class="bar-val">${d.hours.toFixed(1)}h</span>
                    <div class="bar-fill-wrap">
                      <div class="bar-fill" style="height:${pct}%"></div>
                    </div>
                    <span class="bar-label">${d.label}</span>
                  </div>
                `;
              })
              .join('')}
          </div>

          <div class="weekly-footer" style="justify-content:flex-end;">
            <button class="link-more" id="manualLogTimeBtn">+ 手动补录时长</button>
          </div>
        </div>

        <!-- Continue Reading -->
        <div class="panel">
          <div class="panel-header" style="margin-bottom:12px;">
            <div class="panel-title">
              <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
                <path d="M2.5 4.5C2.5 3.95 2.95 3.5 3.5 3.5H7.5C8.88 3.5 10 4.62 10 6V16.5C10 15.67 9.33 15 8.5 15H3.5C2.95 15 2.5 14.55 2.5 14V4.5Z"/>
                <path d="M17.5 4.5C17.5 3.95 17.05 3.5 16.5 3.5H12.5C11.12 3.5 10 4.62 10 6V16.5C10 15.67 10.67 15 11.5 15H16.5C17.05 15 17.5 14.55 17.5 14V4.5Z"/>
              </svg>
              <span>继续阅读</span>
            </div>
          </div>

          ${
            continueBook
              ? `
              <div class="continue-card">
                <div class="continue-thumb">${renderBookCover(continueBook, true)}</div>
                <div class="continue-info">
                  <div class="continue-book-name">${escapeHtml(continueBook.title)}</div>
                  <div class="continue-chapter">${escapeHtml(continueBook.currentChapterTitle || '开始阅读')}</div>
                  <div class="continue-progress">已读 ${continueBook.progress || 0}%</div>
                </div>
                <button class="btn-primary" data-open-book="${continueBook.id}">继续阅读 &gt;</button>
              </div>
              `
              : `<div class="empty-state">导入一本书开始阅读吧</div>`
          }
        </div>

        <!-- Chapter Notes -->
        <div class="panel">
          <div class="panel-header" style="margin-bottom:12px;">
            <div class="panel-title">
              <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
                <rect x="4" y="3.5" width="12" height="13" rx="1.8"/>
                <path d="M7 7.5H13M7 10.5H13M7 13.5H10"/>
              </svg>
              <span>章节笔记</span>
            </div>
            <button class="link-more" data-goto-view="notes">查看全部 &gt;</button>
          </div>

          <div class="notes-list">
            ${
              notes.length
                ? notes
                    .map(
                      (n) => `
                    <div class="note-row" data-view-note="${n.id}">
                      <div class="note-row-left">
                        <span class="note-row-icon">▤</span>
                        <span class="note-row-title">${escapeHtml(n.title)}</span>
                      </div>
                      <span class="note-row-book">《${escapeHtml(n.bookTitle)}》 &gt;</span>
                    </div>
                  `
                    )
                    .join('')
                : `<div class="empty-state" style="padding:18px 0;">暂无章节笔记</div>`
            }
          </div>
        </div>
      </div>
    </section>
  `;
}

function renderBookshelfView() {
  const q = searchQuery.trim();
  const books = getFilteredBooks();
  viewContainer.innerHTML = `
    <div class="upload-dropzone" id="uploadDropzone">
      <div class="upload-dropzone-title">拖拽电子书到此处，或点击导入书籍</div>
      <div class="upload-dropzone-sub">支持主流格式：EPUB、PDF、TXT、Markdown（保存在本地 resources 目录，离线可读）</div>
    </div>

    <div class="panel">
      <div class="panel-header">
        <div class="panel-title">我的书架（${books.length} 本）</div>
        <div class="panel-actions">
          <div class="filter-tabs">
            <button class="filter-tab ${!q && shelfFilter === 'reading' ? 'active' : ''}" data-shelf-filter="reading">在读</button>
            <button class="filter-tab ${!q && shelfFilter === 'finished' ? 'active' : ''}" data-shelf-filter="finished">已读</button>
            <button class="filter-tab ${q || shelfFilter === 'all' ? 'active' : ''}" data-shelf-filter="all">全部</button>
          </div>
          ${renderTagFilterSelect()}
          <button class="btn-primary" data-trigger-upload>+ 导入书籍</button>
        </div>
      </div>

      ${
        books.length
          ? `<div class="books-grid full-shelf">${books.map(renderBookCard).join('')}</div>`
          : `<div class="empty-state">${q ? `未在全部书籍中找到「${escapeHtml(q)}」` : '书架空空如也，上传你的第一本 EPUB 或 PDF 吧。'}</div>`
      }
    </div>
  `;

  const dropzone = document.getElementById('uploadDropzone');
  if (dropzone) {
    dropzone.addEventListener('click', () => bookFileInput.click());
    dropzone.addEventListener('dragover', (e) => {
      e.preventDefault();
      dropzone.classList.add('dragover');
    });
    dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
    dropzone.addEventListener('drop', (e) => {
      e.preventDefault();
      dropzone.classList.remove('dragover');
      if (e.dataTransfer.files?.length) {
        handleFilesUpload(e.dataTransfer.files);
      }
    });
  }
}

function renderExcerptsView() {
  const q = searchQuery.trim().toLowerCase();
  const list = store.state.excerpts.filter(
    (e) =>
      !q ||
      e.text.toLowerCase().includes(q) ||
      e.bookTitle.toLowerCase().includes(q) ||
      (e.note || '').toLowerCase().includes(q)
  );

  viewContainer.innerHTML = `
    <div class="panel">
      <div class="panel-header">
        <div class="panel-title">摘录卡片（${list.length} 条）</div>
        <div class="panel-actions">
          <button class="btn-primary" id="newExcerptBtn">+ 手动新建摘录</button>
        </div>
      </div>
      <p style="font-size:12.5px;color:var(--ink-secondary);margin-bottom:16px;">
        提示：在阅读器中划选任意句子并点击 <strong>鼠标右键 → 添加到摘录卡片</strong>，摘录会自动沉淀到这里。
      </p>
      ${
        list.length
          ? `<div class="excerpts-grid full-gallery">${list.map(renderExcerptCard).join('')}</div>`
          : `<div class="empty-state">暂无匹配的摘录卡片。</div>`
      }
    </div>
  `;
}

function renderNoteCardItem(n, showBookTag = true) {
  return `
    <div class="note-row" data-view-note="${n.id}" style="flex-direction:column;align-items:stretch;gap:6px;">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;">
        <strong style="font-family:var(--font-serif);font-size:15px;">${escapeHtml(n.title)}</strong>
        <div style="display:flex;align-items:center;gap:10px;flex-shrink:0;">
          ${showBookTag ? `<span class="note-row-book" data-open-note-book="${escapeHtml(n.bookTitle)}" title="进入本书笔记页">《${escapeHtml(n.bookTitle)}》</span>` : ''}
          <button class="excerpt-action-btn danger" data-delete-note="${n.id}">删除</button>
        </div>
      </div>
      <div class="md-body md-preview">${renderMarkdown(n.content)}</div>
    </div>
  `;
}

function renderNotesView() {
  const q = searchQuery.trim().toLowerCase();
  const allNotes = [...store.state.notes].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));

  // Subpage: Notes for a single book
  if (activeNoteBook) {
    const bookNotes = allNotes.filter(
      (n) =>
        (n.bookTitle || '未分类') === activeNoteBook &&
        (!q || n.title.toLowerCase().includes(q) || n.content.toLowerCase().includes(q))
    );

    viewContainer.innerHTML = `
      <div class="panel">
        <div class="panel-header">
          <div class="subpage-back-row">
            <button class="btn-secondary" id="backToNotesMainBtn" style="padding:5px 11px;font-size:12.5px;">← 返回章节笔记</button>
            <div class="panel-title">《${escapeHtml(activeNoteBook)}》（${bookNotes.length} 篇）</div>
          </div>
          <div class="panel-actions">
            <button class="btn-secondary" id="geminiSettingsBtn">✦ Gemini 配置</button>
            <button class="btn-primary" id="newNoteBtn">+ 新建本书笔记</button>
          </div>
        </div>
        ${
          bookNotes.length
            ? `<div class="notes-list">${bookNotes.map((n) => renderNoteCardItem(n, false)).join('')}</div>`
            : `<div class="empty-state">这本书下暂时没有笔记。</div>`
        }
      </div>
    `;
    return;
  }

  // Main Notes Overview: 1) Book Categories Grid  2) Latest Notes
  const filteredNotes = allNotes.filter(
    (n) =>
      !q ||
      n.title.toLowerCase().includes(q) ||
      n.content.toLowerCase().includes(q) ||
      (n.bookTitle || '').toLowerCase().includes(q)
  );

  // Group notes by bookTitle
  const groupMap = new Map();
  for (const n of filteredNotes) {
    const key = n.bookTitle || '未分类';
    if (!groupMap.has(key)) {
      groupMap.set(key, {
        bookTitle: key,
        notes: [],
        latestAt: n.createdAt || 0,
      });
    }
    const g = groupMap.get(key);
    g.notes.push(n);
    if ((n.createdAt || 0) > g.latestAt) g.latestAt = n.createdAt || 0;
  }
  const bookGroups = Array.from(groupMap.values()).sort((a, b) => b.latestAt - a.latestAt);
  const latestNotes = filteredNotes.slice(0, 6);

  const bookCardsHtml = bookGroups
    .map((g) => {
      const matchedBook = store.state.books.find((b) => b.title === g.bookTitle);
      const coverHtml = matchedBook
        ? renderBookCover(matchedBook, true)
        : `<div class="book-cover-art" style="background:linear-gradient(155deg,#4f6950,#2d4030);color:#f5eedf;"><div class="book-cover-art-title" style="font-size:11px;">${escapeHtml(g.bookTitle.slice(0, 6))}</div></div>`;
      const latestTitle = g.notes[0]?.title || '';
      return `
        <div class="note-book-card" data-open-note-book="${escapeHtml(g.bookTitle)}">
          <div class="note-book-thumb">${coverHtml}</div>
          <div class="note-book-info">
            <div class="note-book-name" title="${escapeHtml(g.bookTitle)}">《${escapeHtml(g.bookTitle)}》</div>
            <div class="note-book-count">共 ${g.notes.length} 篇笔记</div>
            <div class="note-book-latest" title="${escapeHtml(latestTitle)}">最新：${escapeHtml(latestTitle)}</div>
          </div>
        </div>
      `;
    })
    .join('');

  viewContainer.innerHTML = `
    <div class="panel" style="margin-bottom:18px;">
      <div class="panel-header">
        <div class="panel-title">按书籍分类（${bookGroups.length} 本书 · 共 ${filteredNotes.length} 篇）</div>
        <div class="panel-actions">
          <button class="btn-secondary" id="geminiSettingsBtn">✦ Gemini 配置</button>
          <button class="btn-primary" id="newNoteBtn">+ 新建章节笔记</button>
        </div>
      </div>
      ${
        bookGroups.length
          ? `<div class="note-books-grid" style="margin-bottom:0;">${bookCardsHtml}</div>`
          : `<div class="empty-state">暂无章节笔记，去阅读器右键章节或划选段落生成第一篇笔记吧。</div>`
      }
    </div>

    <div class="panel">
      <div class="panel-header">
        <div class="panel-title">最新笔记</div>
        <span style="font-size:12px;color:var(--ink-muted);">展示最近更新的 ${latestNotes.length} 篇</span>
      </div>
      ${
        latestNotes.length
          ? `<div class="notes-list">${latestNotes.map((n) => renderNoteCardItem(n, true)).join('')}</div>`
          : `<div class="empty-state">暂无最新笔记。</div>`
      }
    </div>
  `;
}

function renderActionsView() {
  const plans = store.getReadingPlans();
  const q = searchQuery.trim().toLowerCase();
  const filteredPlans = plans.filter((p) => {
    if (!q) return true;
    return (
      (p.theme || '').toLowerCase().includes(q) ||
      (p.books || []).some((b) => (b.title || '').toLowerCase().includes(q))
    );
  });

  const totalBooks = plans.reduce((sum, p) => sum + (p.books || []).length, 0);
  const doneBooks = plans.reduce(
    (sum, p) => sum + (p.books || []).filter((b) => b.done).length,
    0
  );

  viewContainer.innerHTML = `
    <div class="panel">
      <div class="panel-header">
        <div class="panel-title">阅读计划（${plans.length} 个书单 · 已读 ${doneBooks} / ${totalBooks} 本）</div>
        <button class="btn-primary" id="newActionBtn">+ 新建书单</button>
      </div>
      ${
        filteredPlans.length
          ? `<div class="plan-cards-grid">
              ${filteredPlans
                .map((p) => {
                  const books = p.books || [];
                  const pDone = books.filter((b) => b.done).length;
                  return `
                    <div class="plan-card" data-plan-card="${p.id}">
                      <div class="plan-card-header">
                        <div class="plan-theme-wrap">
                          <div class="plan-theme-title">${escapeHtml(p.theme)}</div>
                          <span class="plan-progress-badge">${pDone} / ${books.length} 本</span>
                        </div>
                        <button class="excerpt-action-btn danger" data-delete-plan="${p.id}">删除书单</button>
                      </div>
                      ${
                        books.length
                          ? `<div class="plan-books-list">
                              ${books
                                .map(
                                  (b) => `
                                <div class="plan-book-item ${b.done ? 'done' : ''}">
                                  <label class="action-left">
                                    <input type="checkbox" class="action-checkbox" data-toggle-plan-book="${p.id}::${b.id}" ${b.done ? 'checked' : ''} />
                                    <span class="action-text">${escapeHtml(b.title)}</span>
                                  </label>
                                  <button class="plan-book-del" data-delete-plan-book="${p.id}::${b.id}" title="移除这本书">×</button>
                                </div>
                              `
                                )
                                .join('')}
                            </div>`
                          : `<div class="plan-books-empty">暂无想读书目，在下方添加吧</div>`
                      }
                      <div class="plan-quick-add">
                        <input type="text" class="plan-quick-input" data-plan-quick-input="${p.id}" placeholder="+ 添加想读的书名，回车保存…" />
                        <button type="button" class="btn-secondary plan-quick-btn" data-plan-quick-add="${p.id}">添加</button>
                      </div>
                    </div>
                  `;
                })
                .join('')}
            </div>`
          : `<div class="empty-state">还没有阅读计划，点击右上角「+ 新建书单」，按主题写下想读的书吧！</div>`
      }
    </div>
  `;
}

function renderReviewView() {
  const stats = store.getStats();
  // Build last 35 days heatmap
  const cells = [];
  const today = new Date();
  const currentYear = today.getFullYear();
  for (let i = 34; i >= 0; i--) {
    const d = new Date(today);
    d.setDate(today.getDate() - i);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const mins = Number(store.state.dailyMinutes[key] || 0);
    const level = mins >= 120 ? 'l4' : mins >= 60 ? 'l3' : mins >= 25 ? 'l2' : mins > 0 ? 'l1' : '';
    cells.push(`<div class="cal-day ${level}" title="${key}：阅读 ${Math.round(mins)} 分钟"></div>`);
  }

  // Finished books from bookshelf (current year, after reset)
  const resetAt = Number(store.state.yearlyFinishedResetAt || 0);
  const finishedShelfBooks = [...store.state.books]
    .filter((b) => {
      if (b.status !== 'finished') return false;
      const ts = Number(b.finishedAt || 0);
      if (!ts || ts < resetAt) return false;
      return new Date(ts).getFullYear() === currentYear;
    })
    .sort((a, b) => (b.finishedAt || 0) - (a.finishedAt || 0));

  // Checked-off books from Reading Plans (书单)
  const finishedPlanBooks = [];
  for (const plan of store.getReadingPlans()) {
    for (const b of plan.books || []) {
      if (b.done) {
        finishedPlanBooks.push({ title: b.title, theme: plan.theme });
      }
    }
  }

  const totalCompleted = finishedShelfBooks.length + finishedPlanBooks.length;

  const formatFinishedDate = (ts) => {
    if (!ts) return '';
    const d = new Date(ts);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };

  const shelfCardsHtml = finishedShelfBooks
    .map((b) => {
      const tagsHtml = getBookTagsList(b)
        .slice(0, 2)
        .map((t) => `<span class="book-tag-chip">${escapeHtml(t)}</span>`)
        .join('');
      const dateStr = formatFinishedDate(b.finishedAt);
      return `
        <div class="review-book-card" data-open-book="${b.id}">
          <div class="review-book-thumb">${renderBookCover(b, true)}</div>
          <div class="review-book-info">
            <div class="review-book-title" title="${escapeHtml(b.title)}">${escapeHtml(b.title)}</div>
            ${b.author ? `<div class="review-book-author">${escapeHtml(b.author)}</div>` : ''}
            <div class="review-book-meta">
              <span class="status-badge finished">已读</span>
              ${tagsHtml}
              ${dateStr ? `<span class="review-book-date">${dateStr}</span>` : ''}
            </div>
          </div>
        </div>
      `;
    })
    .join('');

  const planCompletedHtml = finishedPlanBooks.length
    ? `
      <div class="review-plan-section">
        <div class="review-sub-heading">阅读计划已完成（${finishedPlanBooks.length} 本）</div>
        <div class="review-plan-list">
          ${finishedPlanBooks
            .map(
              (item) => `
            <div class="review-plan-chip">
              <span class="review-plan-check">✓</span>
              <span class="review-plan-title">${escapeHtml(item.title)}</span>
              <span class="book-tag-chip">${escapeHtml(item.theme)}</span>
            </div>
          `
            )
            .join('')}
        </div>
      </div>
    `
    : '';

  viewContainer.innerHTML = `
    <section class="stats-grid">
      <div class="stat-card">
        <div>
          <div class="stat-label">年阅读时长</div>
          <div class="stat-value">${formatDuration(stats.yearTotalMinutes)}</div>
        </div>
      </div>
      <div class="stat-card">
        <div>
          <div class="stat-label">章节笔记</div>
          <div class="stat-value">${store.state.notes.length} 篇</div>
        </div>
      </div>
      <div class="stat-card">
        <div>
          <div class="stat-label">沉淀摘录卡片</div>
          <div class="stat-value">${stats.excerptCount} 条</div>
        </div>
      </div>
      <div class="stat-card">
        <div>
          <div class="stat-label">本年已读书籍</div>
          <div class="stat-value">${stats.finishedCount} 本</div>
        </div>
        <button class="stat-reset-btn" data-reset-yearly-finished title="清零本年已读统计">清零</button>
      </div>
    </section>

    <div class="panel" style="margin-bottom:18px;">
      <div class="panel-header">
        <div class="panel-title">近 35 天阅读时长热力图</div>
        <button class="btn-secondary" id="reviewLogTimeBtn">+ 补录阅读时长</button>
      </div>
      <div class="checkin-calendar">${cells.join('')}</div>
    </div>

    <div class="panel">
      <div class="panel-header">
        <div class="panel-title">${currentYear} 已完成书单（共 ${totalCompleted} 本）</div>
      </div>
      ${
        totalCompleted
          ? `
            ${finishedShelfBooks.length ? `<div class="review-books-grid">${shelfCardsHtml}</div>` : ''}
            ${planCompletedHtml}
          `
          : `<div class="empty-state">今年还没有已读书籍，读完后在书架右键设为「已读」，或在「阅读计划」勾选即可出现在这里。</div>`
      }
    </div>
  `;
}

function render() {
  navMenu.querySelectorAll('.nav-item').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.view === currentView);
  });

  if (currentView === 'dashboard') renderDashboard();
  else if (currentView === 'bookshelf') renderBookshelfView();
  else if (currentView === 'excerpts') renderExcerptsView();
  else if (currentView === 'notes') renderNotesView();
  else if (currentView === 'actions') renderActionsView();
  else if (currentView === 'review') renderReviewView();
}

async function handleFilesUpload(fileList) {
  const files = Array.from(fileList || []);
  if (!files.length) return;

  let importedCount = 0;
  let lastBookId = null;

  for (const file of files) {
    try {
      showToast(`正在解析《${file.name}》…`);
      const parsed = await parseLocalBookFile(file);
      await store.saveBookContent(parsed.meta.id, parsed.content);
      store.addBook(parsed.meta);
      importedCount += 1;
      lastBookId = parsed.meta.id;
    } catch (err) {
      console.error(err);
      showToast(err.message || `导入失败：${file.name}`);
    }
  }

  if (importedCount > 0) {
    render();
    showToast(`成功导入 ${importedCount} 本书籍！点击封面即可开始阅读`);
    if (importedCount === 1 && lastBookId) {
      // Offer immediate reading if user uploaded on bookshelf/dashboard
      reader.open(lastBookId);
    }
  }
}

// Navigation & Global Event Delegation
navMenu.addEventListener('click', (e) => {
  const btn = e.target.closest('.nav-item');
  if (!btn) return;
  currentView = btn.dataset.view;
  if (currentView === 'notes') activeNoteBook = null;
  render();
});

function hideImportBookMenu() {
  if (importBookMenu) importBookMenu.classList.add('hidden');
}

function hideExportDataMenu() {
  if (exportDataMenu) exportDataMenu.classList.add('hidden');
}

function showImportBookMenu(anchorEl) {
  if (!importBookMenu || !anchorEl) return;
  hideBookContextMenu();
  hideExportDataMenu();
  importBookMenu.classList.remove('hidden');

  const btnRect = anchorEl.getBoundingClientRect();
  const menuRect = importBookMenu.getBoundingClientRect();
  const left = Math.max(12, Math.min(btnRect.left, window.innerWidth - menuRect.width - 12));
  const spaceBelow = window.innerHeight - btnRect.bottom - 12;
  const top =
    spaceBelow >= menuRect.height
      ? btnRect.bottom + 6
      : Math.max(12, btnRect.top - menuRect.height - 6);

  importBookMenu.style.left = `${left}px`;
  importBookMenu.style.top = `${top}px`;
}

function showExportDataMenu(anchorEl) {
  if (!exportDataMenu || !anchorEl) return;
  hideBookContextMenu();
  hideImportBookMenu();
  exportDataMenu.classList.remove('hidden');

  const btnRect = anchorEl.getBoundingClientRect();
  const menuRect = exportDataMenu.getBoundingClientRect();
  const left = Math.max(12, Math.min(btnRect.left, window.innerWidth - menuRect.width - 12));
  const spaceBelow = window.innerHeight - btnRect.bottom - 12;
  const top =
    spaceBelow >= menuRect.height
      ? btnRect.bottom + 6
      : Math.max(12, btnRect.top - menuRect.height - 6);

  exportDataMenu.style.left = `${left}px`;
  exportDataMenu.style.top = `${top}px`;
}

async function handleExportZip(mode) {
  if (isExportingZip) return;
  isExportingZip = true;
  if (sidebarExportBtn) {
    sidebarExportBtn.disabled = true;
    const labelEl = sidebarExportBtn.querySelector('span');
    if (labelEl) labelEl.textContent = '正在打包…';
  }
  const modeLabel =
    mode === 'all' ? '全部书籍与笔记' : mode === 'books' ? '所有书籍' : '所有笔记与摘录';
  showToast(`正在打包${modeLabel}，请稍候…`);
  try {
    const res = await exportWorkspaceZip(store, mode);
    if (res.empty) {
      showToast(res.message);
    } else if (mode === 'all') {
      showToast(`已导出 ${res.fileName}（${res.exportedBooks} 本书，${res.noteCount} 篇笔记，${res.excerptCount} 条摘录）`);
    } else if (mode === 'books') {
      showToast(`已导出 ${res.fileName}（共 ${res.exportedBooks} 本书籍）`);
    } else {
      showToast(`已导出 ${res.fileName}（${res.noteCount} 篇笔记，${res.excerptCount} 条摘录）`);
    }
  } catch (err) {
    console.error('Export zip failed:', err);
    showToast(`打包导出失败：${err.message || err}`);
  } finally {
    isExportingZip = false;
    if (sidebarExportBtn) {
      sidebarExportBtn.disabled = false;
      const labelEl = sidebarExportBtn.querySelector('span');
      if (labelEl) labelEl.textContent = '资料下载';
    }
  }
}

if (exportDataMenu) {
  exportDataMenu.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-export-mode]');
    if (!btn) return;
    const mode = btn.dataset.exportMode;
    hideExportDataMenu();
    handleExportZip(mode);
  });
}

if (sidebarExportBtn) {
  sidebarExportBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (isExportingZip) return;
    showExportDataMenu(sidebarExportBtn);
  });
}

if (importBookMenu) {
  importBookMenu.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-import-action]');
    if (!btn) return;
    const action = btn.dataset.importAction;
    hideImportBookMenu();
    if (action === 'local') {
      bookFileInput.click();
    } else if (action === 'zlibrary') {
      window.open('https://z-library.im/', '_blank', 'noopener');
    }
  });
}

sidebarUploadBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  showImportBookMenu(sidebarUploadBtn);
});

bookFileInput.addEventListener('change', (e) => {
  if (e.target.files?.length) {
    handleFilesUpload(e.target.files);
    bookFileInput.value = '';
  }
});

globalSearchInput.addEventListener('input', (e) => {
  searchQuery = e.target.value;
  render();
});

function openManualTimeModal() {
  openModal({
    title: '补录今日阅读时长',
    html: `
      <div class="form-group">
        <label class="form-label">本次补充阅读时长（分钟）</label>
        <input type="number" class="form-input" id="manualMinsInput" value="30" min="1" max="600" />
      </div>
      <div class="modal-footer">
        <button class="btn-secondary" id="mCancel">取消</button>
        <button class="btn-primary" id="mConfirm">保存</button>
      </div>
    `,
    onBind: (close) => {
      document.getElementById('mCancel').addEventListener('click', close);
      document.getElementById('mConfirm').addEventListener('click', () => {
        const mins = Math.max(1, Number(document.getElementById('manualMinsInput').value) || 0);
        store.addReadingSeconds(mins * 60);
        render();
        showToast(`已补录 ${mins} 分钟阅读时长`);
        close();
      });
    },
  });
}

// Right-click on any book card to change status (在读 / 已读) or manage
function hideBookContextMenu() {
  bookContextMenu.classList.add('hidden');
  contextBookId = null;
}

viewContainer.addEventListener('contextmenu', (e) => {
  const card = e.target.closest('.book-card[data-open-book]');
  if (!card) {
    hideBookContextMenu();
    return;
  }
  e.preventDefault();
  const bookId = card.dataset.openBook;
  const book = store.state.books.find((b) => b.id === bookId);
  if (!book) return;

  contextBookId = bookId;
  const summarizeItem = bookContextMenu.querySelector('[data-book-action="summarize-book"]');
  if (summarizeItem) {
    summarizeItem.classList.toggle('hidden', getGeminiConfig().hideAiSettings);
  }
  bookContextMenuTitle.textContent = `《${book.title}》 · 当前：${book.status === 'finished' ? '已读' : '在读'}`;
  bookContextMenu.classList.remove('hidden');

  const rect = bookContextMenu.getBoundingClientRect();
  const maxX = window.innerWidth - rect.width - 12;
  const maxY = window.innerHeight - rect.height - 12;
  bookContextMenu.style.left = `${Math.max(12, Math.min(e.clientX, maxX))}px`;
  bookContextMenu.style.top = `${Math.max(12, Math.min(e.clientY, maxY))}px`;
});

async function extractWholeBookText(book) {
  const MAX_CHARS = 52000;
  const stripHtml = (html) => {
    const tmp = document.createElement('div');
    tmp.innerHTML = html || '';
    return (tmp.textContent || '').replace(/\s+/g, ' ').trim();
  };

  if (book.format === 'DEMO') {
    const chapters = book.demoChapters || [];
    const toc = chapters.map((c, i) => `${i + 1}. ${c.title}`).join('\n');
    const body = chapters.map((c) => `【${c.title}】\n${stripHtml(c.html)}`).join('\n\n');
    return `【目录】\n${toc}\n\n${body}`.slice(0, MAX_CHARS);
  }

  const content = await store.getBookContent(book.id);
  if (!content) {
    throw new Error('找不到该书籍的本地内容，请重新导入');
  }

  if (book.format === 'PDF') {
    if (!window.pdfjsLib) throw new Error('PDF 解析库未加载');
    const pdf = await window.pdfjsLib.getDocument({ data: content.arrayBuffer.slice(0) }).promise;
    const total = pdf.numPages;
    const sampleCount = Math.min(total, 24);
    const pageIndices = [];
    for (let i = 0; i < sampleCount; i++) {
      const p = sampleCount === 1 ? 1 : Math.round(1 + (i * (total - 1)) / (sampleCount - 1));
      if (!pageIndices.includes(p)) pageIndices.push(p);
    }
    const perPageBudget = Math.floor(MAX_CHARS / pageIndices.length);
    const chunks = [];
    for (const p of pageIndices) {
      const page = await pdf.getPage(p);
      const tc = await page.getTextContent();
      const txt = tc.items.map((it) => it.str).join(' ').replace(/\s+/g, ' ').trim();
      if (txt) chunks.push(`【第 ${p} 页】\n${txt.slice(0, perPageBudget)}`);
    }
    return `全书共 ${total} 页，以下为均匀抽取的全文内容：\n\n${chunks.join('\n\n')}`;
  }

  // EPUB / TXT / MD
  const chapters = content.chapters || [];
  if (!chapters.length) throw new Error('该书籍没有可提取的正文内容');
  const toc = chapters.map((c, i) => `${i + 1}. ${c.title || `第 ${i + 1} 节`}`).join('\n');
  const totalPlain = chapters.map((c) => ({
    title: c.title || '',
    text: stripHtml(c.html),
  }));
  const totalLength = totalPlain.reduce((s, c) => s + c.text.length, 0);

  if (totalLength <= MAX_CHARS) {
    return `【目录】\n${toc}\n\n` + totalPlain.map((c) => `【${c.title}】\n${c.text}`).join('\n\n');
  }

  // Evenly sample across chapters so beginning, middle, and ending are all covered
  const budgetForChapters = MAX_CHARS - Math.min(toc.length, 4000) - 500;
  const perChapter = Math.max(400, Math.floor(budgetForChapters / totalPlain.length));
  const sampled = totalPlain
    .map((c) => (c.text ? `【${c.title}】\n${c.text.slice(0, perChapter)}` : ''))
    .filter(Boolean)
    .join('\n\n');

  return `【目录】\n${toc.slice(0, 4000)}\n\n${sampled}`.slice(0, MAX_CHARS);
}

async function runWholeBookSummary(book, categoryId, forceWeb = false) {
  const cfg = getGeminiConfig();
  if (cfg.hideAiSettings) {
    showToast('AI 总结设置已隐藏，可在「章节笔记 → Gemini 配置」中重新开启');
    return;
  }
  const useWeb = forceWeb || cfg.summaryMode === 'web';
  if (!useWeb && !cfg.apiKey) {
    showToast('请先配置 Gemini API Key，或切换为「网页版 Pro 联动」');
    openGeminiSettingsModal(() => runWholeBookSummary(book, categoryId));
    return;
  }

  const activeCat = categoryId || cfg.promptCategory;
  const defaultTitle = `《${book.title}》全书笔记`;
  const catTabsHtml = PROMPT_CATEGORIES.map(
    (c) => `<button type="button" class="filter-tab ${c.id === activeCat ? 'active' : ''}" data-book-summary-cat="${c.id}">${c.label}</button>`
  ).join('');

  if (useWeb) {
    let fullText = '';
    let promptStr = '';
    try {
      showToast('正在提取全书内容…');
      fullText = await extractWholeBookText(book);
      promptStr = buildSummaryPrompt({
        mode: 'book',
        bookTitle: book.title,
        chapterTitle: '全书',
        text: fullText,
        categoryId: activeCat,
        forWeb: true,
      });
    } catch (err) {
      showToast(err.message || '提取全书内容失败');
      return;
    }

    const copyPrompt = async () => {
      try {
        await navigator.clipboard.writeText(promptStr);
        showToast('已复制「提示词 + 全书内容」到剪贴板，未自动跳转网页');
      } catch (_) {
        showToast('自动复制受限，请点下方「重新复制提示词与原文」');
      }
    };

    copyPrompt();

    openModal({
      title: `✦ 网页版 Pro 总结：《${book.title}》`,
      html: `
        <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:12px;flex-wrap:wrap;">
          <span style="font-size:12.5px;color:var(--ink-secondary);">提示词类别</span>
          <div class="filter-tabs" id="bookSummaryCatTabs">${catTabsHtml}</div>
        </div>
        <div style="background:rgba(88,116,83,0.08);border:1px solid rgba(88,116,83,0.22);border-radius:9px;padding:10px 12px;font-size:12.5px;color:var(--ink-secondary);line-height:1.6;margin-bottom:12px;">
          已自动复制「提示词 + 全书目录与核心内容」到剪贴板（默认不自动跳转 Gemini 页面）。如需使用，请自行在对话窗口粘贴发送，将生成结果粘贴到下方保存即可。
          <div style="display:flex;gap:8px;margin-top:8px;flex-wrap:wrap;">
            <button type="button" class="btn-secondary" id="bookWebRecopy" style="padding:4px 10px;font-size:12px;">📋 重新复制提示词与原文</button>
          </div>
        </div>
        <div class="form-group">
          <label class="form-label">笔记标题</label>
          <input class="form-input" id="bookSummaryTitle" value="${escapeHtml(defaultTitle)}" />
        </div>
        <div class="form-group">
          <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:6px;">
            <label class="form-label" style="margin-bottom:0;">粘贴 Gemini 生成的 Markdown 笔记（或直接导入 .md）</label>
            <button type="button" class="link-more" id="bookWebImportMdBtn" style="font-size:12px;">📄 导入 .md 文件</button>
            <input type="file" id="bookWebImportMdInput" accept=".md,.txt" hidden />
          </div>
          <textarea class="form-textarea" id="bookSummaryContent" style="min-height:190px;" placeholder="在 Gemini 代码块右上角点复制，然后粘贴到这里…"></textarea>
        </div>
        <div class="modal-footer">
          <button class="btn-secondary" id="bookSummaryCancel">取消</button>
          <button class="btn-primary" id="bookSummarySave">保存到章节笔记</button>
        </div>
      `,
      onBind: (closeModal) => {
        document.getElementById('bookSummaryCatTabs').addEventListener('click', (e) => {
          const btn = e.target.closest('[data-book-summary-cat]');
          if (!btn) return;
          const nextCat = btn.dataset.bookSummaryCat;
          if (nextCat === activeCat) return;
          saveGeminiConfig({ promptCategory: nextCat });
          runWholeBookSummary(book, nextCat, true);
        });
        document.getElementById('bookWebRecopy').addEventListener('click', () => copyPrompt());
        const mdInput = document.getElementById('bookWebImportMdInput');
        document.getElementById('bookWebImportMdBtn').addEventListener('click', () => mdInput.click());
        mdInput.addEventListener('change', async (e) => {
          const file = e.target.files?.[0];
          mdInput.value = '';
          if (!file) return;
          document.getElementById('bookSummaryContent').value = await file.text();
          showToast(`已导入 ${file.name}`);
        });
        document.getElementById('bookSummaryCancel').addEventListener('click', closeModal);
        document.getElementById('bookSummarySave').addEventListener('click', () => {
          const title = document.getElementById('bookSummaryTitle').value.trim() || defaultTitle;
          const content = document.getElementById('bookSummaryContent').value.trim();
          if (!content) {
            showToast('请先粘贴总结内容');
            return;
          }
          store.addNote({
            bookId: book.id,
            bookTitle: book.title,
            title,
            content,
          });
          render();
          showToast('全书笔记已保存到「章节笔记」');
          closeModal();
        });
      },
    });
    return;
  }

  openModal({
    title: `✦ 整理整本书：《${book.title}》`,
    html: `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:14px;flex-wrap:wrap;">
        <div class="filter-tabs" id="bookSummaryCatTabs">${catTabsHtml}</div>
        <button type="button" class="link-more" id="bookSwitchToWebBtn" style="font-size:12px;">↗ 改用网页版 Pro</button>
      </div>
      <div id="bookSummaryLoading" style="padding:26px 8px;text-align:center;color:var(--ink-secondary);font-size:13.5px;">
        正在提取全书脉络并生成笔记，请稍候…
      </div>
      <div id="bookSummaryResult" class="hidden">
        <div class="form-group">
          <label class="form-label">笔记标题</label>
          <input class="form-input" id="bookSummaryTitle" value="${escapeHtml(defaultTitle)}" />
        </div>
        <div class="form-group">
          <label class="form-label">笔记内容（保存前可自由编辑）</label>
          <textarea class="form-textarea" id="bookSummaryContent" style="min-height:230px;"></textarea>
        </div>
        <div class="modal-footer">
          <button class="btn-secondary" id="bookSummaryCancel">取消</button>
          <button class="btn-primary" id="bookSummarySave">保存到章节笔记</button>
        </div>
      </div>
    `,
    onBind: async (closeModal) => {
      const loadingEl = document.getElementById('bookSummaryLoading');
      const resultEl = document.getElementById('bookSummaryResult');
      const titleEl = document.getElementById('bookSummaryTitle');
      const contentEl = document.getElementById('bookSummaryContent');
      const catTabs = document.getElementById('bookSummaryCatTabs');

      document.getElementById('bookSwitchToWebBtn').addEventListener('click', () => {
        runWholeBookSummary(book, activeCat, true);
      });

      catTabs.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-book-summary-cat]');
        if (!btn) return;
        const nextCat = btn.dataset.bookSummaryCat;
        if (nextCat === activeCat) return;
        saveGeminiConfig({ promptCategory: nextCat });
        runWholeBookSummary(book, nextCat);
      });

      document.getElementById('bookSummaryCancel').addEventListener('click', closeModal);
      document.getElementById('bookSummarySave').addEventListener('click', () => {
        const title = titleEl.value.trim() || defaultTitle;
        const content = contentEl.value.trim();
        if (!content) return;
        store.addNote({
          bookId: book.id,
          bookTitle: book.title,
          title,
          content,
        });
        render();
        showToast('全书笔记已保存到「章节笔记」');
        closeModal();
      });

      try {
        const fullText = await extractWholeBookText(book);
        const summary = await summarizeWithGemini({
          mode: 'book',
          bookTitle: book.title,
          chapterTitle: '全书',
          text: fullText,
          categoryId: activeCat,
        });
        loadingEl.classList.add('hidden');
        resultEl.classList.remove('hidden');
        contentEl.value = summary;
      } catch (err) {
        loadingEl.innerHTML = `
          <div style="color:#a8493e;margin-bottom:14px;">${escapeHtml(err.message || String(err))}</div>
          <div style="display:flex;justify-content:center;gap:10px;flex-wrap:wrap;">
            <button class="btn-primary" id="bookSummaryRetry">重试</button>
            <button class="btn-secondary" id="bookSummaryFallbackWeb">↗ 改用网页版 Pro 总结</button>
            <button class="btn-secondary" id="bookSummaryConfig">检查 Gemini 配置</button>
          </div>
        `;
        document.getElementById('bookSummaryRetry')?.addEventListener('click', () => {
          runWholeBookSummary(book, activeCat);
        });
        document.getElementById('bookSummaryFallbackWeb')?.addEventListener('click', () => {
          runWholeBookSummary(book, activeCat, true);
        });
        document.getElementById('bookSummaryConfig')?.addEventListener('click', () => {
          closeModal();
          openGeminiSettingsModal();
        });
      }
    },
  });
}

function openBookTagsModal(book) {
  const selected = new Set(getBookTagsList(book));

  const renderModalContent = () => {
    const allTags = store.getAllTags();
    const pillsHtml = allTags
      .map(
        (t) =>
          `<button type="button" class="tag-pick-pill ${selected.has(t) ? 'selected' : ''}" data-toggle-tag="${escapeHtml(t)}">${escapeHtml(t)}</button>`
      )
      .join('');

    openModal({
      title: `🏷 设置标签 · 《${book.title}》`,
      html: `
        <div class="form-group">
          <label class="form-label">点击选择或取消标签（可多选）</label>
          <div class="tag-picker-grid" id="tagPickerGrid">${pillsHtml}</div>
        </div>
        <div class="form-group">
          <label class="form-label">添加自定义新标签</label>
          <div class="tag-add-row">
            <input type="text" class="form-input" id="newCustomTagInput" placeholder="例如：心理学、历史、科幻…" />
            <button type="button" class="btn-secondary" id="addCustomTagBtn">添加</button>
          </div>
        </div>
        <div class="modal-footer">
          <button class="btn-secondary" id="tagsCancelBtn">取消</button>
          <button class="btn-primary" id="tagsSaveBtn">保存标签</button>
        </div>
      `,
      onBind: (close) => {
        const grid = document.getElementById('tagPickerGrid');
        const input = document.getElementById('newCustomTagInput');

        grid.addEventListener('click', (e) => {
          const pill = e.target.closest('[data-toggle-tag]');
          if (!pill) return;
          const tag = pill.dataset.toggleTag;
          if (selected.has(tag)) selected.delete(tag);
          else selected.add(tag);
          pill.classList.toggle('selected', selected.has(tag));
        });

        const addNewTag = () => {
          const val = input.value.trim();
          if (!val) return;
          store.addBookTagOption(val);
          selected.add(val);
          renderModalContent();
        };

        document.getElementById('addCustomTagBtn').addEventListener('click', addNewTag);
        input.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            addNewTag();
          }
        });

        document.getElementById('tagsCancelBtn').addEventListener('click', close);
        document.getElementById('tagsSaveBtn').addEventListener('click', () => {
          store.setBookTags(book.id, Array.from(selected));
          render();
          showToast('书籍标签已更新');
          close();
        });
      },
    });
  };

  renderModalContent();
}

bookContextMenu.addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-book-action]');
  if (!btn || !contextBookId) return;
  const action = btn.dataset.bookAction;
  const bookId = contextBookId;
  hideBookContextMenu();

  if (action === 'open') {
    reader.open(bookId);
  } else if (action === 'summarize-book') {
    const book = store.state.books.find((b) => b.id === bookId);
    if (book) runWholeBookSummary(book);
  } else if (action === 'edit-tags') {
    const book = store.state.books.find((b) => b.id === bookId);
    if (book) openBookTagsModal(book);
  } else if (action === 'set-reading') {
    store.setBookStatus(bookId, 'reading');
    render();
    showToast('已标记为「在读」');
  } else if (action === 'set-finished') {
    store.setBookStatus(bookId, 'finished');
    render();
    showToast('已标记为「已读」，已计入本年已读');
  } else if (action === 'delete') {
    await store.removeBook(bookId);
    render();
    showToast('已从书架移除');
  }
});

document.addEventListener('click', (e) => {
  if (!bookContextMenu.contains(e.target)) {
    hideBookContextMenu();
  }
  if (
    importBookMenu &&
    !importBookMenu.contains(e.target) &&
    !e.target.closest('[data-trigger-upload]') &&
    !sidebarUploadBtn.contains(e.target)
  ) {
    hideImportBookMenu();
  }
  if (
    exportDataMenu &&
    !exportDataMenu.contains(e.target) &&
    (!sidebarExportBtn || !sidebarExportBtn.contains(e.target))
  ) {
    hideExportDataMenu();
  }
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    hideBookContextMenu();
    hideImportBookMenu();
    hideExportDataMenu();
  }
});

// Delegated clicks inside viewContainer
viewContainer.addEventListener('click', async (e) => {
  if (e.target.closest('[data-reset-yearly-finished]')) {
    store.resetYearlyFinished();
    render();
    showToast('「本年已读」统计已清零');
    return;
  }
  const deleteBookBtn = e.target.closest('[data-delete-book]');
  if (deleteBookBtn) {
    e.stopPropagation();
    const id = deleteBookBtn.dataset.deleteBook;
    await store.removeBook(id);
    render();
    showToast('已从书架移除');
    return;
  }

  const openBookEl = e.target.closest('[data-open-book]');
  if (openBookEl) {
    reader.open(openBookEl.dataset.openBook);
    return;
  }

  const filterBtn = e.target.closest('[data-shelf-filter]');
  if (filterBtn) {
    shelfFilter = filterBtn.dataset.shelfFilter;
    render();
    return;
  }

  const gotoBtn = e.target.closest('[data-goto-view]');
  if (gotoBtn) {
    currentView = gotoBtn.dataset.gotoView;
    render();
    return;
  }

  const uploadTrigger = e.target.closest('[data-trigger-upload]');
  if (uploadTrigger) {
    e.stopPropagation();
    showImportBookMenu(uploadTrigger);
    return;
  }

  const copyEx = e.target.closest('[data-copy-excerpt]');
  if (copyEx) {
    const item = store.state.excerpts.find((x) => x.id === copyEx.dataset.copyExcerpt);
    if (item) {
      navigator.clipboard?.writeText(`“${item.text}” ——《${item.bookTitle}》`).catch(() => {});
      showToast('已复制摘录');
    }
    return;
  }

  const delEx = e.target.closest('[data-delete-excerpt]');
  if (delEx) {
    store.deleteExcerpt(delEx.dataset.deleteExcerpt);
    render();
    showToast('已删除摘录卡片');
    return;
  }

  if (e.target.id === 'backToNotesMainBtn') {
    activeNoteBook = null;
    render();
    return;
  }

  const openNoteBookEl = e.target.closest('[data-open-note-book]');
  if (openNoteBookEl) {
    e.stopPropagation();
    activeNoteBook = openNoteBookEl.dataset.openNoteBook;
    currentView = 'notes';
    render();
    return;
  }

  const delNote = e.target.closest('[data-delete-note]');
  if (delNote) {
    e.stopPropagation();
    if (!window.confirm('确定要删除这篇章节笔记吗？删除后无法恢复。')) return;
    store.deleteNote(delNote.dataset.deleteNote);
    render();
    showToast('已删除笔记');
    return;
  }

  const viewNote = e.target.closest('[data-view-note]');
  if (viewNote) {
    const note = store.state.notes.find((n) => n.id === viewNote.dataset.viewNote);
    if (note) {
      openNoteDetailModal(note.id);
    }
    return;
  }

  const delAction = e.target.closest('[data-delete-action]');
  if (delAction) {
    store.deleteAction(delAction.dataset.deleteAction);
    render();
    return;
  }

  if (e.target.id === 'manualLogTimeBtn' || e.target.id === 'reviewLogTimeBtn') {
    openManualTimeModal();
    return;
  }

  if (e.target.id === 'newExcerptBtn') {
    const bookOptions = store.state.books
      .map((b) => `<option value="${escapeHtml(b.title)}">${escapeHtml(b.title)}</option>`)
      .join('');
    openModal({
      title: '新建摘录卡片',
      html: `
        <div class="form-group">
          <label class="form-label">所属书籍</label>
          <select class="form-select" id="neBook">${bookOptions}<option value="其他阅读">其他阅读</option></select>
        </div>
        <div class="form-group">
          <label class="form-label">摘录句子</label>
          <textarea class="form-textarea" id="neText" placeholder="输入你喜欢的句子…"></textarea>
        </div>
        <div class="form-group">
          <label class="form-label">批注（可选）</label>
          <input class="form-input" id="neNote" placeholder="写下你的想法…" />
        </div>
        <div class="modal-footer">
          <button class="btn-secondary" id="neCancel">取消</button>
          <button class="btn-primary" id="neSave">保存</button>
        </div>
      `,
      onBind: (close) => {
        document.getElementById('neCancel').addEventListener('click', close);
        document.getElementById('neSave').addEventListener('click', () => {
          const text = document.getElementById('neText').value.trim();
          if (!text) return;
          store.addExcerpt({
            bookId: '',
            bookTitle: document.getElementById('neBook').value,
            chapter: '',
            text,
            note: document.getElementById('neNote').value.trim(),
          });
          render();
          showToast('摘录卡片已创建');
          close();
        });
      },
    });
    return;
  }

  if (e.target.id === 'geminiSettingsBtn') {
    openGeminiSettingsModal();
    return;
  }

  if (e.target.id === 'newNoteBtn') {
    const bookTitles = Array.from(
      new Set([...(activeNoteBook ? [activeNoteBook] : []), ...store.state.books.map((b) => b.title), '随笔'])
    );
    const bookOptions = bookTitles
      .map((t) => `<option value="${escapeHtml(t)}" ${t === activeNoteBook ? 'selected' : ''}>${escapeHtml(t)}</option>`)
      .join('');
    openModal({
      title: activeNoteBook ? `新建《${activeNoteBook}》笔记` : '新建章节笔记',
      html: `
        <div class="form-group">
          <label class="form-label">所属书籍</label>
          <select class="form-select" id="nnBook">${bookOptions}</select>
        </div>
        <div class="form-group">
          <label class="form-label">章节 / 笔记标题</label>
          <input class="form-input" id="nnTitle" placeholder="例如：第2章 · 核心观点" />
        </div>
        <div class="form-group">
          <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:6px;">
            <label class="form-label" style="margin-bottom:0;">笔记内容（支持 Markdown）</label>
            <button type="button" class="link-more" id="nnImportMdBtn" style="font-size:12px;">📄 导入 .md 文件</button>
            <input type="file" id="nnImportMdInput" accept=".md,.txt" hidden />
          </div>
          <textarea class="form-textarea" id="nnContent" style="min-height:150px;" placeholder="记录思考与总结，或点击右上角导入 .md 文件…"></textarea>
        </div>
        <div class="modal-footer">
          <button class="btn-secondary" id="nnCancel">取消</button>
          <button class="btn-primary" id="nnSave">保存笔记</button>
        </div>
      `,
      onBind: (close) => {
        const mdInput = document.getElementById('nnImportMdInput');
        document.getElementById('nnImportMdBtn').addEventListener('click', () => mdInput.click());
        mdInput.addEventListener('change', async (e) => {
          const file = e.target.files?.[0];
          mdInput.value = '';
          if (!file) return;
          const text = await file.text();
          document.getElementById('nnContent').value = text;
          const titleEl = document.getElementById('nnTitle');
          if (!titleEl.value.trim()) {
            titleEl.value = file.name.replace(/\.[^.]+$/, '').trim();
          }
          showToast(`已导入 ${file.name}`);
        });

        document.getElementById('nnCancel').addEventListener('click', close);
        document.getElementById('nnSave').addEventListener('click', () => {
          const title = document.getElementById('nnTitle').value.trim();
          const content = document.getElementById('nnContent').value.trim();
          if (!title || !content) return;
          store.addNote({
            bookTitle: document.getElementById('nnBook').value,
            title,
            content,
          });
          render();
          showToast('章节笔记已保存');
          close();
        });
      },
    });
    return;
  }

  const delPlan = e.target.closest('[data-delete-plan]');
  if (delPlan) {
    if (!window.confirm('确定要删除这个主题书单吗？')) return;
    store.deleteReadingPlan(delPlan.dataset.deletePlan);
    render();
    showToast('已删除书单');
    return;
  }

  const delPlanBook = e.target.closest('[data-delete-plan-book]');
  if (delPlanBook) {
    const [planId, bookItemId] = delPlanBook.dataset.deletePlanBook.split('::');
    store.removeBookFromPlan(planId, bookItemId);
    render();
    return;
  }

  const quickAddBtn = e.target.closest('[data-plan-quick-add]');
  if (quickAddBtn) {
    const planId = quickAddBtn.dataset.planQuickAdd;
    const input = viewContainer.querySelector(`[data-plan-quick-input="${planId}"]`);
    const title = input ? input.value.trim() : '';
    if (!title) return;
    store.addBookToPlan(planId, title);
    render();
    showToast(`已添加到书单：《${title}》`);
    return;
  }

  if (e.target.id === 'newActionBtn') {
    openModal({
      title: '新建书单',
      html: `
        <div class="form-group">
          <label class="form-label">阅读主题</label>
          <input class="form-input" id="npTheme" placeholder="例如：认知心理学、俄国文学、2026 必读书单…" />
        </div>
        <div class="form-group">
          <label class="form-label">想读的书名（每行一本）</label>
          <textarea class="form-textarea" id="npBooks" style="min-height:140px;" placeholder="思考，快与慢&#10;助推&#10;卡拉马佐夫兄弟"></textarea>
        </div>
        <div class="modal-footer">
          <button class="btn-secondary" id="npCancel">取消</button>
          <button class="btn-primary" id="npSave">保存书单</button>
        </div>
      `,
      onBind: (close) => {
        const themeInput = document.getElementById('npTheme');
        themeInput?.focus();
        document.getElementById('npCancel').addEventListener('click', close);
        document.getElementById('npSave').addEventListener('click', () => {
          const theme = themeInput.value.trim();
          const rawLines = document.getElementById('npBooks').value
            .replace(/\r\n/g, '\n')
            .split('\n')
            .map((line) => line.replace(/^\s*(?:[-*•·]|\d+[.、)])\s*/, '').trim())
            .filter(Boolean);
          if (!theme && !rawLines.length) {
            showToast('请填写阅读主题或想读的书名');
            return;
          }
          store.addReadingPlan({
            theme: theme || '未命名主题书单',
            bookTitles: rawLines,
          });
          render();
          showToast('书单已创建');
          close();
        });
      },
    });
  }
});

viewContainer.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return;
  const input = e.target.closest('[data-plan-quick-input]');
  if (!input) return;
  e.preventDefault();
  const title = input.value.trim();
  if (!title) return;
  const planId = input.dataset.planQuickInput;
  store.addBookToPlan(planId, title);
  render();
  showToast(`已添加到书单：《${title}》`);
});

viewContainer.addEventListener('change', (e) => {
  const tagSelect = e.target.closest('[data-tag-filter-select]');
  if (tagSelect) {
    tagFilter = tagSelect.value;
    render();
    return;
  }

  const planCb = e.target.closest('[data-toggle-plan-book]');
  if (planCb) {
    const [planId, bookItemId] = planCb.dataset.togglePlanBook.split('::');
    store.togglePlanBook(planId, bookItemId);
    render();
    return;
  }

  const cb = e.target.closest('[data-toggle-action]');
  if (cb) {
    store.toggleAction(cb.dataset.toggleAction);
    render();
  }
});

// Global Fullscreen Toggle (Bottom-Right)
const fullscreenToggleBtn = document.getElementById('fullscreenToggleBtn');
const fsIconEnter = document.getElementById('fsIconEnter');
const fsIconExit = document.getElementById('fsIconExit');

function syncFullscreenIcon() {
  const isFs = Boolean(document.fullscreenElement);
  fsIconEnter.classList.toggle('hidden', isFs);
  fsIconExit.classList.toggle('hidden', !isFs);
  fullscreenToggleBtn.title = isFs ? '退出全屏 (Esc)' : '进入全屏';
}

fullscreenToggleBtn.addEventListener('click', async () => {
  try {
    if (!document.fullscreenElement) {
      await document.documentElement.requestFullscreen();
    } else {
      await document.exitFullscreen();
    }
  } catch (err) {
    console.warn('Fullscreen toggle failed:', err);
    showToast('当前环境暂不支持全屏切换');
  }
});

document.addEventListener('fullscreenchange', syncFullscreenIcon);

window.addEventListener('store-synced', () => {
  if (document.getElementById('readerOverlay').classList.contains('hidden')) {
    render();
  }
});

window.addEventListener('store-migrated', (e) => {
  const count = e.detail?.migratedFiles || 0;
  showToast(
    count > 0
      ? `已将本地数据与 ${count} 个书籍/字体文件迁移至 resources 目录并释放浏览器旧缓存`
      : '已将本地数据同步至 resources 目录'
  );
});

window.addEventListener('store-cache-cleaned', (e) => {
  const count = e.detail?.cleanedFiles || 0;
  showToast(`已清理浏览器旧书籍缓存（${count} 项），数据安全保存在 resources 目录`);
});

window.addEventListener('store-save-error', () => {
  showToast('⚠️ 本地存储写入失败，请确认本地服务正常运行！');
});

// Initial render
render();
