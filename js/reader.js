/**
 * reader.js — Immersive Reader (EPUB / PDF / TXT / DEMO)
 * Includes:
 * - Live reading timer & daily check-in
 * - Right-click selected text -> Add to Excerpt Card / Chapter Note / Action List
 * - PDF selectable text layer
 * - Theme & font size controls + TOC drawer
 */

import { store } from './store.js?v=14';
import { summarizeWithGemini, buildSummaryPrompt, getGeminiConfig, saveGeminiConfig, PROMPT_CATEGORIES } from './ai.js?v=14';

const BUILTIN_FONTS = [
  {
    id: 'preset-serif',
    label: '默认书体 (衬线)',
    family: '"Times New Roman", "Cambria", "Noto Serif SC", "Source Han Serif SC", "STSong", "SimSun", serif',
  },
  {
    id: 'preset-sans',
    label: '现代雅黑 (无衬线)',
    family: '"Segoe UI", "PingFang SC", "Microsoft YaHei", system-ui, sans-serif',
  },
  {
    id: 'preset-kaiti',
    label: '温润楷体',
    family: '"Times New Roman", "Kaiti SC", "KaiTi", "STKaiti", serif',
  },
  {
    id: 'preset-fangsong',
    label: '典雅仿宋',
    family: '"Times New Roman", "FangSong", "STFangsong", serif',
  },
  {
    id: 'preset-georgia',
    label: '经典英文 (Georgia)',
    family: 'Georgia, "Times New Roman", "Microsoft YaHei", serif',
  },
];

export class ReaderController {
  constructor({ onClose, onDataChange, onToast, onOpenModal, onOpenGeminiSettings, onOpenBookNotes }) {
    this.onClose = onClose;
    this.onDataChange = onDataChange;
    this.onToast = onToast;
    this.onOpenModal = onOpenModal;
    this.onOpenGeminiSettings = onOpenGeminiSettings;
    this.onOpenBookNotes = onOpenBookNotes;

    const saved = store.state.readerSettings || {};
    this.currentBook = null;
    this.bookContent = null;
    this.pdfDoc = null;
    this.pdfScale = 1.15;
    this.fontSize = saved.fontSize || 18;
    this.theme = saved.theme || 'paper';
    this.fontId = saved.fontId || 'preset-serif';

    // Timer state
    this.sessionSeconds = 0;
    this.unsavedSeconds = 0;
    this.timerPaused = false;
    this.timerInterval = null;
    this.lastEyeCareMilestone = 0;
    this.eyeCareHideTimeout = null;

    // Right-click selection & TOC state
    this.pendingSelectionText = '';
    this.pendingTocTarget = null;

    this.bindElements();
    this.bindEvents();
    this.initFonts();
  }

  bindElements() {
    this.overlay = document.getElementById('readerOverlay');
    this.backBtn = document.getElementById('readerBackBtn');
    this.tocToggleBtn = document.getElementById('readerTocToggleBtn');
    this.tocDrawer = document.getElementById('readerTocDrawer');
    this.tocList = document.getElementById('readerTocList');
    this.formatBadge = document.getElementById('readerFormatBadge');
    this.bookTitleEl = document.getElementById('readerBookTitle');
    this.chapterLabelEl = document.getElementById('readerChapterLabel');

    this.timerWidget = document.getElementById('readerTimerWidget');
    this.timerClockEl = document.getElementById('readerTimerClock');
    this.timerPauseBtn = document.getElementById('timerPauseBtn');
    this.readerNotesBtn = document.getElementById('readerNotesBtn');
    this.eyeCareHintEl = document.getElementById('readerEyeCareHint');
    this.eyeCareTextEl = document.getElementById('readerEyeCareText');
    this.eyeCareCloseBtn = document.getElementById('readerEyeCareCloseBtn');

    this.fontControls = document.getElementById('readerFontControls');
    this.fontSelect = document.getElementById('readerFontSelect');
    this.importFontBtn = document.getElementById('importFontBtn');
    this.fontFileInput = document.getElementById('fontFileInput');
    this.fontDecBtn = document.getElementById('fontDecBtn');
    this.fontIncBtn = document.getElementById('fontIncBtn');

    this.pdfControls = document.getElementById('readerPdfControls');
    this.pdfZoomOutBtn = document.getElementById('pdfZoomOutBtn');
    this.pdfZoomInBtn = document.getElementById('pdfZoomInBtn');
    this.pdfZoomLabel = document.getElementById('pdfZoomLabel');

    this.stage = document.getElementById('readerStage');
    this.article = document.getElementById('readerArticle');
    this.pdfWrapper = document.getElementById('readerPdfWrapper');
    this.pdfCanvas = document.getElementById('pdfCanvas');
    this.pdfTextLayer = document.getElementById('pdfTextLayer');

    this.prevBtn = document.getElementById('readerPrevBtn');
    this.nextBtn = document.getElementById('readerNextBtn');
    this.progressText = document.getElementById('readerProgressText');
    this.progressFill = document.getElementById('readerProgressFill');

    this.contextMenu = document.getElementById('readerContextMenu');
    this.contextMenuPreview = document.getElementById('contextMenuPreview');
    this.tocContextMenu = document.getElementById('tocContextMenu');
    this.tocContextMenuTitle = document.getElementById('tocContextMenuTitle');
  }

  bindEvents() {
    this.backBtn.addEventListener('click', () => this.close());
    this.tocToggleBtn.addEventListener('click', () => {
      this.tocDrawer.classList.toggle('collapsed');
    });

    // Font family & local font import
    this.fontSelect.addEventListener('change', (e) => {
      this.fontId = e.target.value;
      store.updateReaderSettings({ fontId: this.fontId });
      this.applyTypography();
    });

    this.importFontBtn.addEventListener('click', () => this.fontFileInput.click());
    this.fontFileInput.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      this.fontFileInput.value = '';
      if (!file) return;
      try {
        const buf = await file.arrayBuffer();
        const fontName = file.name.replace(/\.[^.]+$/, '').trim() || '自定义字体';
        const meta = await store.addCustomFont(fontName, buf.slice(0));
        await this.registerFontFace(meta.family, buf);
        this.fontId = meta.id;
        store.updateReaderSettings({ fontId: this.fontId });
        this.renderFontOptions();
        this.applyTypography();
        this.onToast(`已导入并应用字体「${fontName}」`);
      } catch (err) {
        console.error(err);
        this.onToast('字体导入失败，请确认文件为有效的 TTF / OTF / WOFF2 字体');
      }
    });

    // Font size
    this.fontDecBtn.addEventListener('click', () => {
      this.fontSize = Math.max(14, this.fontSize - 2);
      store.updateReaderSettings({ fontSize: this.fontSize });
      this.applyTypography();
    });
    this.fontIncBtn.addEventListener('click', () => {
      this.fontSize = Math.min(28, this.fontSize + 2);
      store.updateReaderSettings({ fontSize: this.fontSize });
      this.applyTypography();
    });

    // PDF zoom
    this.pdfZoomOutBtn.addEventListener('click', () => {
      this.pdfScale = Math.max(0.7, Number((this.pdfScale - 0.15).toFixed(2)));
      this.renderCurrentUnit();
    });
    this.pdfZoomInBtn.addEventListener('click', () => {
      this.pdfScale = Math.min(2.2, Number((this.pdfScale + 0.15).toFixed(2)));
      this.renderCurrentUnit();
    });

    // Themes
    this.overlay.querySelectorAll('.theme-dot').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.theme = btn.dataset.theme;
        store.updateReaderSettings({ theme: this.theme });
        this.overlay.setAttribute('data-theme', this.theme);
        this.overlay.querySelectorAll('.theme-dot').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
      });
    });

    // Prev / Next
    this.prevBtn.addEventListener('click', () => this.goPrev());
    this.nextBtn.addEventListener('click', () => this.goNext());

    // Open current book's chapter notes drawer/modal from bottom-right
    this.readerNotesBtn.addEventListener('click', () => {
      if (!this.currentBook || !this.onOpenBookNotes) return;
      this.onOpenBookNotes(this.currentBook);
    });

    // Timer pause / resume
    this.timerPauseBtn.addEventListener('click', () => {
      this.timerPaused = !this.timerPaused;
      this.timerPauseBtn.textContent = this.timerPaused ? '继续' : '暂停';
      this.timerWidget.classList.toggle('paused', this.timerPaused);
      this.updateTimerDisplay();
    });

    // Dismiss subtle eye-care reminder
    if (this.eyeCareCloseBtn) {
      this.eyeCareCloseBtn.addEventListener('click', () => this.hideEyeCareHint());
    }

    // Right-click inside reader content -> Custom Excerpt Menu
    const handleContextMenu = (e) => {
      const sel = window.getSelection();
      const text = sel ? sel.toString().trim() : '';
      if (!text) {
        this.hideContextMenu();
        return;
      }
      e.preventDefault();
      this.pendingSelectionText = text;
      this.showContextMenu(e.clientX, e.clientY, text);
    };

    this.article.addEventListener('contextmenu', handleContextMenu);
    this.pdfTextLayer.addEventListener('contextmenu', handleContextMenu);

    // Context menu actions
    this.contextMenu.addEventListener('click', (e) => {
      const btn = e.target.closest('.context-menu-item');
      if (!btn) return;
      const action = btn.dataset.action;
      const selected = this.pendingSelectionText;
      this.hideContextMenu();
      if (!selected || !this.currentBook) return;

      if (action === 'excerpt-quick') {
        store.addExcerpt({
          bookId: this.currentBook.id,
          bookTitle: this.currentBook.title,
          chapter: this.currentBook.currentChapterTitle || '',
          text: selected,
        });
        this.highlightCurrentSelection();
        this.onDataChange();
        this.onToast('已添加到「摘录卡片」');
      } else if (action === 'excerpt-note') {
        this.openExcerptNoteModal(selected);
      } else if (action === 'chapter-note') {
        store.addNote({
          bookId: this.currentBook.id,
          bookTitle: this.currentBook.title,
          title: this.currentBook.currentChapterTitle || '阅读笔记',
          content: selected,
        });
        this.onDataChange();
        this.onToast('已保存到「章节笔记」');
      } else if (action === 'gemini-passage') {
        this.runGeminiSummary({
          mode: 'passage',
          chapterTitle: this.currentBook.currentChapterTitle || '正文片段',
          text: selected,
        });
      } else if (action === 'action-item') {
        store.addBookToDefaultPlan(
          selected.length > 80 ? selected.slice(0, 80) + '…' : selected,
          '阅读灵感书单'
        );
        this.onDataChange();
        this.onToast('已加入「阅读计划」');
      } else if (action === 'copy') {
        navigator.clipboard?.writeText(selected).catch(() => {});
        this.onToast('已复制到剪贴板');
      }
    });

    // TOC right-click context menu actions
    this.tocContextMenu.addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-toc-action]');
      if (!btn || !this.pendingTocTarget || !this.currentBook) return;
      const action = btn.dataset.tocAction;
      const target = this.pendingTocTarget;
      this.hideContextMenu();

      if (action === 'jump') {
        this.currentBook.currentPosition = target.position;
        this.renderCurrentUnit();
      } else if (action === 'gemini-chapter') {
        const text = await this.extractChapterPlainText(target.position);
        this.runGeminiSummary({
          mode: 'chapter',
          chapterTitle: target.title,
          text,
        });
      }
    });

    // Dismiss context menu on outside click / scroll / Escape
    document.addEventListener('click', (e) => {
      if (!this.contextMenu.contains(e.target) && !this.tocContextMenu.contains(e.target)) {
        this.hideContextMenu();
      }
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        this.hideContextMenu();
      }
    });
    this.stage.addEventListener('scroll', () => this.hideContextMenu());
  }

  async initFonts() {
    const customFonts = store.state.customFonts || [];
    for (const f of customFonts) {
      try {
        const record = await store.getBookContent(f.id);
        if (record?.arrayBuffer) {
          await this.registerFontFace(f.family, record.arrayBuffer.slice(0));
        }
      } catch (err) {
        console.warn('Failed to load custom font:', f.name, err);
      }
    }
    this.renderFontOptions();
    this.applyTypography();
  }

  async registerFontFace(family, arrayBuffer) {
    const face = new FontFace(family, arrayBuffer);
    const loaded = await face.load();
    document.fonts.add(loaded);
  }

  renderFontOptions() {
    if (!this.fontSelect) return;
    const customFonts = store.state.customFonts || [];
    const options = [
      ...BUILTIN_FONTS.map((f) => `<option value="${f.id}">${f.label}</option>`),
      ...customFonts.map((f) => `<option value="${f.id}">自定义 · ${f.name}</option>`),
    ];
    this.fontSelect.innerHTML = options.join('');
    this.fontSelect.value = this.fontId;
  }

  applyTypography() {
    if (!this.article) return;
    const preset = BUILTIN_FONTS.find((f) => f.id === this.fontId);
    const custom = (store.state.customFonts || []).find((f) => f.id === this.fontId);
    const family = custom
      ? `"${custom.family}", Georgia, "Microsoft YaHei", serif`
      : (preset || BUILTIN_FONTS[0]).family;
    this.article.style.fontFamily = family;
    this.article.style.fontSize = `${this.fontSize}px`;
  }

  showContextMenu(x, y, text) {
    const geminiItem = this.contextMenu.querySelector('[data-action="gemini-passage"]');
    if (geminiItem) {
      geminiItem.classList.toggle('hidden', getGeminiConfig().hideAiSettings);
    }
    this.contextMenuPreview.textContent = `“${text}”`;
    this.contextMenu.classList.remove('hidden');

    const menuRect = this.contextMenu.getBoundingClientRect();
    const maxX = window.innerWidth - menuRect.width - 12;
    const maxY = window.innerHeight - menuRect.height - 12;
    this.contextMenu.style.left = `${Math.max(12, Math.min(x, maxX))}px`;
    this.contextMenu.style.top = `${Math.max(12, Math.min(y, maxY))}px`;
  }

  hideContextMenu() {
    this.contextMenu.classList.add('hidden');
    if (this.tocContextMenu) this.tocContextMenu.classList.add('hidden');
  }

  showTocContextMenu(x, y, target) {
    const geminiItem = this.tocContextMenu.querySelector('[data-toc-action="gemini-chapter"]');
    if (geminiItem) {
      geminiItem.classList.toggle('hidden', getGeminiConfig().hideAiSettings);
    }
    this.pendingTocTarget = target;
    this.tocContextMenuTitle.textContent = target.title;
    this.tocContextMenu.classList.remove('hidden');

    const menuRect = this.tocContextMenu.getBoundingClientRect();
    const maxX = window.innerWidth - menuRect.width - 12;
    const maxY = window.innerHeight - menuRect.height - 12;
    this.tocContextMenu.style.left = `${Math.max(12, Math.min(x, maxX))}px`;
    this.tocContextMenu.style.top = `${Math.max(12, Math.min(y, maxY))}px`;
  }

  async extractChapterPlainText(position) {
    if (!this.currentBook) return '';
    if (this.currentBook.format === 'PDF' && this.pdfDoc) {
      const page = await this.pdfDoc.getPage(position);
      const tc = await page.getTextContent();
      return tc.items.map((it) => it.str).join(' ');
    }
    const chapters = this.bookContent?.chapters || [];
    const ch = chapters[position];
    if (!ch) return '';
    const temp = document.createElement('div');
    temp.innerHTML = ch.html || '';
    return temp.textContent || '';
  }

  async runGeminiSummary({ mode, chapterTitle, text, categoryId, forceWeb = false }) {
    if (!this.currentBook) return;
    const cfg = getGeminiConfig();
    if (cfg.hideAiSettings) {
      this.onToast('AI 总结设置已隐藏，可在「章节笔记 → Gemini 配置」中重新开启');
      return;
    }
    const useWeb = forceWeb || cfg.summaryMode === 'web';

    if (!useWeb && !cfg.apiKey) {
      this.onToast('请先配置 Gemini API Key，或切换为「网页版 Pro 联动」');
      if (this.onOpenGeminiSettings) {
        this.onOpenGeminiSettings(() => {
          this.runGeminiSummary({ mode, chapterTitle, text, categoryId });
        });
      }
      return;
    }

    const activeCat = categoryId || cfg.promptCategory;
    const defaultNoteTitle =
      mode === 'passage'
        ? `${chapterTitle || '正文'} · 片段笔记`
        : `${chapterTitle || '章节笔记'}`;

    const safeTitle = defaultNoteTitle.replace(/"/g, '&quot;').replace(/</g, '&lt;');
    const catTabsHtml = PROMPT_CATEGORIES.map(
      (c) => `<button type="button" class="filter-tab ${c.id === activeCat ? 'active' : ''}" data-summary-cat="${c.id}">${c.label}</button>`
    ).join('');

    if (useWeb) {
      let promptStr = '';
      try {
        promptStr = buildSummaryPrompt({
          mode,
          bookTitle: this.currentBook.title,
          chapterTitle,
          text,
          categoryId: activeCat,
          forWeb: true,
        });
      } catch (err) {
        this.onToast(err.message || '内容为空，无法复制');
        return;
      }

      const copyPrompt = async () => {
        try {
          await navigator.clipboard.writeText(promptStr);
          this.onToast('已复制「提示词 + 原文」到剪贴板，未自动跳转网页');
        } catch (_) {
          this.onToast('自动复制受限，请点击下方「重新复制提示词与原文」');
        }
      };

      copyPrompt();

      this.onOpenModal({
        title: mode === 'passage' ? '✦ 网页版 Pro 总结：选中段落' : `✦ 网页版 Pro 总结：${chapterTitle}`,
        html: `
          <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:12px;flex-wrap:wrap;">
            <span style="font-size:12.5px;color:var(--ink-secondary);">提示词类别</span>
            <div class="filter-tabs" id="summaryCatTabs">${catTabsHtml}</div>
          </div>
          <div style="background:rgba(88,116,83,0.08);border:1px solid rgba(88,116,83,0.22);border-radius:9px;padding:10px 12px;font-size:12.5px;color:var(--ink-secondary);line-height:1.6;margin-bottom:12px;">
            已自动复制「提示词 + 原文」到剪贴板（默认不自动跳转 Gemini 页面）。如需使用，请自行在对话窗口粘贴发送，将生成结果粘贴到下方即可归档。
            <div style="display:flex;gap:8px;margin-top:8px;flex-wrap:wrap;">
              <button type="button" class="btn-secondary" id="webRecopyBtn" style="padding:4px 10px;font-size:12px;">📋 重新复制提示词与原文</button>
            </div>
          </div>
          <div class="form-group">
            <label class="form-label">笔记标题</label>
            <input class="form-input" id="geminiNoteTitle" value="${safeTitle}" />
          </div>
          <div class="form-group">
            <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:6px;">
              <label class="form-label" style="margin-bottom:0;">粘贴 Gemini 生成的 Markdown 笔记（或直接导入 .md）</label>
              <button type="button" class="link-more" id="webImportMdBtn" style="font-size:12px;">📄 导入 .md 文件</button>
              <input type="file" id="webImportMdInput" accept=".md,.txt" hidden />
            </div>
            <textarea class="form-textarea" id="geminiNoteContent" style="min-height:190px;" placeholder="在 Gemini 代码块右上角点复制，然后粘贴到这里…"></textarea>
          </div>
          <div class="modal-footer">
            <button class="btn-secondary" id="geminiCancelBtn">取消</button>
            <button class="btn-primary" id="geminiSaveBtn">保存到章节笔记</button>
          </div>
        `,
        onBind: (closeModal) => {
          document.getElementById('summaryCatTabs').addEventListener('click', (e) => {
            const btn = e.target.closest('[data-summary-cat]');
            if (!btn) return;
            const nextCat = btn.dataset.summaryCat;
            if (nextCat === activeCat) return;
            saveGeminiConfig({ promptCategory: nextCat });
            this.runGeminiSummary({ mode, chapterTitle, text, categoryId: nextCat, forceWeb: true });
          });

          document.getElementById('webRecopyBtn').addEventListener('click', () => copyPrompt());
          const mdInput = document.getElementById('webImportMdInput');
          document.getElementById('webImportMdBtn').addEventListener('click', () => mdInput.click());
          mdInput.addEventListener('change', async (e) => {
            const file = e.target.files?.[0];
            mdInput.value = '';
            if (!file) return;
            document.getElementById('geminiNoteContent').value = await file.text();
            this.onToast(`已导入 ${file.name}`);
          });
          document.getElementById('geminiCancelBtn').addEventListener('click', closeModal);
          document.getElementById('geminiSaveBtn').addEventListener('click', () => {
            const title = document.getElementById('geminiNoteTitle').value.trim() || defaultNoteTitle;
            const content = document.getElementById('geminiNoteContent').value.trim();
            if (!content) {
              this.onToast('请先粘贴总结内容');
              return;
            }
            store.addNote({
              bookId: this.currentBook.id,
              bookTitle: this.currentBook.title,
              title,
              content,
            });
            this.onDataChange();
            this.onToast('已保存到「章节笔记」');
            closeModal();
          });
        },
      });
      return;
    }

    this.onOpenModal({
      title: mode === 'passage' ? '✦ 整理选中段落' : `✦ 整理章节：${chapterTitle}`,
      html: `
        <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:14px;flex-wrap:wrap;">
          <div class="filter-tabs" id="summaryCatTabs">${catTabsHtml}</div>
          <button type="button" class="link-more" id="switchToWebProBtn" style="font-size:12px;">↗ 改用网页版 Pro</button>
        </div>
        <div id="geminiLoadingBox" style="padding:26px 8px;text-align:center;color:var(--ink-secondary);font-size:13.5px;">
          正在生成章节笔记，请稍候…
        </div>
        <div id="geminiResultBox" class="hidden">
          <div class="form-group">
            <label class="form-label">笔记标题</label>
            <input class="form-input" id="geminiNoteTitle" value="${safeTitle}" />
          </div>
          <div class="form-group">
            <label class="form-label">笔记内容（保存前可自由编辑）</label>
            <textarea class="form-textarea" id="geminiNoteContent" style="min-height:220px;"></textarea>
          </div>
          <div class="modal-footer">
            <button class="btn-secondary" id="geminiCancelBtn">取消</button>
            <button class="btn-primary" id="geminiSaveBtn">保存到章节笔记</button>
          </div>
        </div>
      `,
      onBind: async (closeModal) => {
        const loadingEl = document.getElementById('geminiLoadingBox');
        const resultEl = document.getElementById('geminiResultBox');
        const contentEl = document.getElementById('geminiNoteContent');
        const titleEl = document.getElementById('geminiNoteTitle');
        const catTabs = document.getElementById('summaryCatTabs');

        document.getElementById('switchToWebProBtn').addEventListener('click', () => {
          this.runGeminiSummary({ mode, chapterTitle, text, categoryId: activeCat, forceWeb: true });
        });

        catTabs.addEventListener('click', (e) => {
          const btn = e.target.closest('[data-summary-cat]');
          if (!btn) return;
          const nextCat = btn.dataset.summaryCat;
          if (nextCat === activeCat) return;
          saveGeminiConfig({ promptCategory: nextCat });
          this.runGeminiSummary({ mode, chapterTitle, text, categoryId: nextCat });
        });

        document.getElementById('geminiCancelBtn').addEventListener('click', closeModal);
        document.getElementById('geminiSaveBtn').addEventListener('click', () => {
          const title = titleEl.value.trim() || defaultNoteTitle;
          const content = contentEl.value.trim();
          if (!content) return;
          store.addNote({
            bookId: this.currentBook.id,
            bookTitle: this.currentBook.title,
            title,
            content,
          });
          this.onDataChange();
          this.onToast('已保存到「章节笔记」');
          closeModal();
        });

        try {
          const summary = await summarizeWithGemini({
            mode,
            bookTitle: this.currentBook.title,
            chapterTitle,
            text,
            categoryId: activeCat,
          });
          loadingEl.classList.add('hidden');
          resultEl.classList.remove('hidden');
          contentEl.value = summary;
        } catch (err) {
          loadingEl.innerHTML = `
            <div style="color:#a8493e;margin-bottom:14px;">${String(err.message || err).replace(/</g, '&lt;')}</div>
            <div style="display:flex;justify-content:center;gap:10px;flex-wrap:wrap;">
              <button class="btn-primary" id="geminiRetryNowBtn">重试</button>
              <button class="btn-secondary" id="geminiFallbackWebBtn">↗ 改用网页版 Pro 总结</button>
              <button class="btn-secondary" id="geminiConfigRetryBtn">检查 Gemini 配置</button>
            </div>
          `;
          document.getElementById('geminiRetryNowBtn')?.addEventListener('click', () => {
            this.runGeminiSummary({ mode, chapterTitle, text, categoryId: activeCat });
          });
          document.getElementById('geminiFallbackWebBtn')?.addEventListener('click', () => {
            this.runGeminiSummary({ mode, chapterTitle, text, categoryId: activeCat, forceWeb: true });
          });
          document.getElementById('geminiConfigRetryBtn')?.addEventListener('click', () => {
            closeModal();
            this.onOpenGeminiSettings?.();
          });
        }
      },
    });
  }

  highlightCurrentSelection() {
    if (this.currentBook?.format === 'PDF') return;
    try {
      const sel = window.getSelection();
      if (!sel || sel.rangeCount === 0) return;
      const range = sel.getRangeAt(0);
      if (!this.article.contains(range.commonAncestorContainer)) return;
      const mark = document.createElement('mark');
      mark.className = 'excerpt-highlight';
      range.surroundContents(mark);
      sel.removeAllRanges();
    } catch (_) {
      // Cross-paragraph selection can't use surroundContents; ignore gracefully
    }
  }

  openExcerptNoteModal(selectedText) {
    const safeQuote = selectedText.replace(/</g, '&lt;').replace(/>/g, '&gt;');
    this.onOpenModal({
      title: '添加到摘录卡片',
      html: `
        <div class="form-group">
          <label class="form-label">摘录原句</label>
          <textarea class="form-textarea" id="modalExcerptText">${safeQuote}</textarea>
        </div>
        <div class="form-group">
          <label class="form-label">我的思考 / 批注（可选）</label>
          <textarea class="form-textarea" id="modalExcerptNote" placeholder="写下此刻的灵感或联想…"></textarea>
        </div>
        <div class="modal-footer">
          <button class="btn-secondary" id="modalCancelBtn">取消</button>
          <button class="btn-primary" id="modalSaveExcerptBtn">保存摘录卡片</button>
        </div>
      `,
      onBind: (closeModal) => {
        document.getElementById('modalCancelBtn').addEventListener('click', closeModal);
        document.getElementById('modalSaveExcerptBtn').addEventListener('click', () => {
          const text = document.getElementById('modalExcerptText').value.trim();
          const note = document.getElementById('modalExcerptNote').value.trim();
          if (!text) return;
          store.addExcerpt({
            bookId: this.currentBook.id,
            bookTitle: this.currentBook.title,
            chapter: this.currentBook.currentChapterTitle || '',
            text,
            note,
          });
          this.onDataChange();
          this.onToast('摘录卡片与批注已保存');
          closeModal();
        });
      },
    });
  }

  async open(bookId) {
    store.syncFromStorage();
    const book = store.state.books.find((b) => b.id === bookId);
    if (!book) return;

    this.currentBook = book;
    this.pdfDoc = null;
    this.bookContent = null;

    this.bookTitleEl.textContent = book.title;
    this.formatBadge.textContent = book.format === 'DEMO' ? '示例书' : book.format;

    if (book.format === 'DEMO') {
      this.bookContent = { format: 'DEMO', chapters: book.demoChapters || [] };
    } else {
      const stored = await store.getBookContent(book.id);
      if (!stored) {
        this.onToast('找不到该书籍的本地缓存内容，请重新导入。');
        return;
      }
      this.bookContent = stored;
      if (book.format === 'PDF') {
        const bufferCopy = stored.arrayBuffer.slice(0);
        this.pdfDoc = await window.pdfjsLib.getDocument({ data: bufferCopy }).promise;
      }
    }

    // Configure controls by format
    const isPdf = book.format === 'PDF';
    this.fontControls.classList.toggle('hidden', isPdf);
    this.pdfControls.classList.toggle('hidden', !isPdf);
    this.article.classList.toggle('hidden', isPdf);
    this.pdfWrapper.classList.toggle('hidden', !isPdf);

    this.overlay.classList.remove('hidden');
    this.overlay.setAttribute('data-theme', this.theme);
    this.overlay.querySelectorAll('.theme-dot').forEach((b) => {
      b.classList.toggle('active', b.dataset.theme === this.theme);
    });
    this.applyTypography();

    this.renderToc();
    await this.renderCurrentUnit();
    this.startTimer();

    store.updateBook(book.id, { lastReadAt: Date.now() });
  }

  close() {
    this.stopTimer();
    this.hideEyeCareHint();
    this.hideContextMenu();
    this.overlay.classList.add('hidden');
    this.currentBook = null;
    this.pdfDoc = null;
    this.onDataChange();
    if (this.onClose) this.onClose();
  }

  renderToc() {
    if (!this.currentBook) return;
    this.tocList.innerHTML = '';

    if (this.currentBook.format === 'PDF' && this.pdfDoc) {
      for (let p = 1; p <= this.pdfDoc.numPages; p++) {
        const title = `第 ${p} 页`;
        const btn = document.createElement('button');
        btn.className = 'toc-item' + (this.currentBook.currentPosition === p ? ' active' : '');
        btn.dataset.pos = String(p);
        btn.textContent = title;
        btn.addEventListener('click', () => {
          this.currentBook.currentPosition = p;
          this.renderCurrentUnit();
        });
        btn.addEventListener('contextmenu', (e) => {
          e.preventDefault();
          this.showTocContextMenu(e.clientX, e.clientY, { position: p, title });
        });
        this.tocList.appendChild(btn);
      }
    } else {
      const chapters = this.bookContent?.chapters || [];
      const FALLBACK_TITLE_RE = /^第\s*\d+\s*节$/;
      const MAJOR_CHAPTER_RE =
        /^(第\s*[0-9一二三四五六七八九十百千两〇零]+\s*[部卷篇编章回集]|Part\s+\w+|Book\s+\w+|Chapter\s+\w+|Prologue|Epilogue|Introduction|Preface|Appendix|Afterword|序[言论幕一二三]?|前言|引言|导[言论读]|自序|代序|推荐序|译者序|中文版序|绪论|结语|尾声|后记|译者后记|致谢|附录|注释|参考文献|版权|目录)/i;

      const isFallbackItem = (ch) =>
        ch.isFallbackTitle === true || FALLBACK_TITLE_RE.test((ch.title || '').trim());

      const namedChapters = chapters.filter((ch) => !isFallbackItem(ch));
      const hideFallbacks = namedChapters.length > 0;
      const hasExplicitLevels = namedChapters.some((ch) => typeof ch.tocLevel === 'number');

      // For books without explicit EPUB tocLevel (already imported), detect whether there's a chapter/section mix
      let inferHierarchy = false;
      if (!hasExplicitLevels && namedChapters.length > 1) {
        const majorCount = namedChapters.filter((ch) => MAJOR_CHAPTER_RE.test((ch.title || '').trim())).length;
        inferHierarchy = majorCount > 0 && majorCount < namedChapters.length;
      }

      chapters.forEach((ch, idx) => {
        if (hideFallbacks && isFallbackItem(ch)) return;

        const title = ch.title || `第 ${idx + 1} 章`;
        let levelClass = '';
        if (hasExplicitLevels) {
          const lvl = typeof ch.tocLevel === 'number' ? Math.min(ch.tocLevel, 2) : 1;
          levelClass = ` toc-level-${lvl}`;
        } else if (inferHierarchy) {
          const isMajor = MAJOR_CHAPTER_RE.test(title.trim());
          levelClass = isMajor ? ' toc-level-0' : ' toc-level-1';
        }

        const btn = document.createElement('button');
        btn.className = `toc-item${levelClass}`;
        btn.dataset.pos = String(idx);
        btn.textContent = title;
        btn.addEventListener('click', () => {
          this.currentBook.currentPosition = idx;
          this.renderCurrentUnit();
        });
        btn.addEventListener('contextmenu', (e) => {
          e.preventDefault();
          this.showTocContextMenu(e.clientX, e.clientY, { position: idx, title });
        });
        this.tocList.appendChild(btn);
      });
    }
  }

  async renderCurrentUnit() {
    if (!this.currentBook) return;
    this.hideContextMenu();

    if (this.currentBook.format === 'PDF' && this.pdfDoc) {
      const pageNum = Math.min(Math.max(1, this.currentBook.currentPosition || 1), this.pdfDoc.numPages);
      this.currentBook.currentPosition = pageNum;
      const total = this.pdfDoc.numPages;
      const chapterTitle = `第 ${pageNum} 页 / 共 ${total} 页`;
      this.chapterLabelEl.textContent = chapterTitle;
      this.pdfZoomLabel.textContent = `${Math.round(this.pdfScale * 100)}%`;

      await this.renderPdfPage(pageNum);

      const pct = Math.round((pageNum / total) * 100);
      this.updateProgressUI(pageNum, total, pct, chapterTitle);
      this.prevBtn.textContent = '← 上一页';
      this.nextBtn.textContent = '下一页 →';
      this.prevBtn.disabled = pageNum <= 1;
      this.nextBtn.disabled = pageNum >= total;
    } else {
      const chapters = this.bookContent?.chapters || [];
      const total = Math.max(1, chapters.length);
      const idx = Math.min(Math.max(0, this.currentBook.currentPosition || 0), total - 1);
      this.currentBook.currentPosition = idx;
      const chapter = chapters[idx] || { title: '正文', html: '<p>暂无内容</p>' };

      this.chapterLabelEl.textContent = chapter.title;
      this.article.innerHTML = chapter.html;
      this.stage.scrollTop = 0;

      const pct = Math.round(((idx + 1) / total) * 100);
      this.updateProgressUI(idx + 1, total, pct, chapter.title);
      this.prevBtn.textContent = '← 上一章';
      this.nextBtn.textContent = '下一章 →';
      this.prevBtn.disabled = idx <= 0;
      this.nextBtn.disabled = idx >= total - 1;
    }

    // Highlight active TOC item (matching exact position or nearest preceding visible entry)
    const items = Array.from(this.tocList.querySelectorAll('.toc-item'));
    const currentPos =
      this.currentBook.format === 'PDF'
        ? this.currentBook.currentPosition || 1
        : this.currentBook.currentPosition || 0;
    let activeEl = null;
    for (const el of items) {
      const pos = Number(el.dataset.pos);
      if (pos <= currentPos) {
        activeEl = el;
      } else {
        break;
      }
    }
    items.forEach((el) => el.classList.toggle('active', el === activeEl));
  }

  async renderPdfPage(pageNum) {
    const page = await this.pdfDoc.getPage(pageNum);
    const viewport = page.getViewport({ scale: this.pdfScale });
    const dpr = window.devicePixelRatio || 1;

    this.pdfCanvas.width = Math.floor(viewport.width * dpr);
    this.pdfCanvas.height = Math.floor(viewport.height * dpr);
    this.pdfCanvas.style.width = `${viewport.width}px`;
    this.pdfCanvas.style.height = `${viewport.height}px`;

    const ctx = this.pdfCanvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    await page.render({ canvasContext: ctx, viewport }).promise;

    // Render selectable text layer aligned with canvas
    this.pdfTextLayer.innerHTML = '';
    this.pdfTextLayer.style.width = `${viewport.width}px`;
    this.pdfTextLayer.style.height = `${viewport.height}px`;

    const textContent = await page.getTextContent();
    const Util = window.pdfjsLib.Util;

    for (const item of textContent.items) {
      if (!item.str) continue;
      const tx = Util.transform(viewport.transform, item.transform);
      const fontHeight = Math.hypot(tx[2], tx[3]) || 12;
      const angle = Math.atan2(tx[1], tx[0]);

      const span = document.createElement('span');
      span.textContent = item.str;
      span.style.left = `${tx[4]}px`;
      span.style.top = `${tx[5] - fontHeight}px`;
      span.style.fontSize = `${fontHeight}px`;
      span.style.fontFamily = 'sans-serif';
      if (Math.abs(angle) > 0.01) {
        span.style.transform = `rotate(${angle}rad)`;
      }
      this.pdfTextLayer.appendChild(span);
    }

    this.stage.scrollTop = 0;
  }

  updateProgressUI(current, total, pct, chapterTitle) {
    this.progressText.textContent = `${current} / ${total} (${pct}%)`;
    this.progressFill.style.width = `${pct}%`;

    store.updateBook(this.currentBook.id, {
      currentPosition: this.currentBook.currentPosition,
      currentChapterTitle: chapterTitle,
      progress: pct,
      lastReadAt: Date.now(),
    });
  }

  goPrev() {
    if (!this.currentBook) return;
    if (this.currentBook.format === 'PDF') {
      if (this.currentBook.currentPosition > 1) {
        this.currentBook.currentPosition -= 1;
        this.renderCurrentUnit();
      }
    } else if (this.currentBook.currentPosition > 0) {
      this.currentBook.currentPosition -= 1;
      this.renderCurrentUnit();
    }
  }

  goNext() {
    if (!this.currentBook) return;
    if (this.currentBook.format === 'PDF' && this.pdfDoc) {
      if (this.currentBook.currentPosition < this.pdfDoc.numPages) {
        this.currentBook.currentPosition += 1;
        this.renderCurrentUnit();
      }
    } else {
      const total = this.bookContent?.chapters?.length || 1;
      if (this.currentBook.currentPosition < total - 1) {
        this.currentBook.currentPosition += 1;
        this.renderCurrentUnit();
      }
    }
  }

  startTimer() {
    this.stopTimer();
    this.hideEyeCareHint();
    this.sessionSeconds = 0;
    this.unsavedSeconds = 0;
    this.lastDisplayedMinute = -1;
    this.lastEyeCareMilestone = 0;
    this.timerPaused = false;
    this.timerPauseBtn.textContent = '暂停';
    this.timerWidget.classList.remove('paused');
    this.updateTimerDisplay();

    this.timerInterval = setInterval(() => {
      if (this.timerPaused || document.hidden) return;
      this.sessionSeconds += 1;
      this.unsavedSeconds += 1;

      const currentMin = Math.floor(this.sessionSeconds / 60);
      if (currentMin !== this.lastDisplayedMinute) {
        this.updateTimerDisplay();
        const milestone = Math.floor(currentMin / 30);
        if (milestone > this.lastEyeCareMilestone) {
          this.lastEyeCareMilestone = milestone;
          this.showEyeCareHint(currentMin);
        }
      }

      // Persist reading duration every 30 seconds automatically
      if (this.unsavedSeconds >= 30) {
        this.flushReadingTime();
      }
    }, 1000);
  }

  showEyeCareHint(minutes) {
    if (!this.eyeCareHintEl || !this.eyeCareTextEl) return;
    if (this.eyeCareHideTimeout) {
      clearTimeout(this.eyeCareHideTimeout);
      this.eyeCareHideTimeout = null;
    }
    this.eyeCareTextEl.textContent = `已阅读 ${minutes} 分钟，远眺片刻让眼睛歇一会`;
    this.eyeCareHintEl.classList.add('visible');
    this.eyeCareHideTimeout = setTimeout(() => {
      this.hideEyeCareHint();
    }, 18000);
  }

  hideEyeCareHint() {
    if (this.eyeCareHideTimeout) {
      clearTimeout(this.eyeCareHideTimeout);
      this.eyeCareHideTimeout = null;
    }
    if (this.eyeCareHintEl) {
      this.eyeCareHintEl.classList.remove('visible');
    }
  }

  updateTimerDisplay() {
    const mins = Math.floor(this.sessionSeconds / 60);
    this.lastDisplayedMinute = mins;
    let label = '';
    if (mins >= 60) {
      const hrs = Math.floor(mins / 60);
      const rem = mins % 60;
      label = rem > 0 ? `已读 ${hrs} 小时 ${rem} 分钟` : `已读 ${hrs} 小时`;
    } else {
      label = `已读 ${mins} 分钟`;
    }
    this.timerClockEl.textContent = this.timerPaused ? `${label}（已暂停）` : label;
  }

  flushReadingTime() {
    if (this.unsavedSeconds > 0) {
      store.addReadingSeconds(this.unsavedSeconds);
      this.unsavedSeconds = 0;
    }
  }

  stopTimer() {
    if (this.timerInterval) {
      clearInterval(this.timerInterval);
      this.timerInterval = null;
    }
    this.flushReadingTime();
  }

  formatClock(totalSec) {
    const hrs = Math.floor(totalSec / 3600);
    const mins = Math.floor((totalSec % 3600) / 60);
    const secs = totalSec % 60;
    if (hrs > 0) {
      return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
    }
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
}
