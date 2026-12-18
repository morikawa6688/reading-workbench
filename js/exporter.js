/**
 * exporter.js — Package books, notes, excerpts, and reading plans into downloadable ZIP archives
 */

function sanitizeFileName(name, fallback = '未命名') {
  const cleaned = String(name || '')
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/, '');
  return (cleaned || fallback).slice(0, 90);
}

function makeUniqueName(usedSet, baseName, ext) {
  const safeBase = sanitizeFileName(baseName);
  let candidate = `${safeBase}${ext}`;
  let index = 2;
  while (usedSet.has(candidate.toLowerCase())) {
    candidate = `${safeBase} (${index})${ext}`;
    index += 1;
  }
  usedSet.add(candidate.toLowerCase());
  return candidate;
}

function formatDateStamp(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}${m}${d}`;
}

function formatDateTime(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function escapeHtml(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function htmlToPlainText(html = '') {
  const doc = new DOMParser().parseFromString(String(html), 'text/html');
  const blocks = doc.body.querySelectorAll('p, div, h1, h2, h3, h4, h5, h6, li, blockquote, br');
  if (blocks.length === 0) {
    return (doc.body.textContent || '').trim();
  }
  const lines = [];
  const walk = (node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      return node.textContent || '';
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return '';
    const tag = node.tagName.toLowerCase();
    if (tag === 'br') return '\n';
    const text = Array.from(node.childNodes).map(walk).join('');
    if (/^(p|div|h[1-6]|li|blockquote|section|article)$/.test(tag)) {
      return `${text.trim()}\n\n`;
    }
    return text;
  };
  lines.push(walk(doc.body));
  return lines.join('').replace(/\n{3,}/g, '\n\n').trim();
}

function buildStandaloneBookHtml(book, chapters) {
  const tocItems = chapters
    .map((ch, idx) => `<li><a href="#ch-${idx + 1}">${escapeHtml(ch.title || `第 ${idx + 1} 章`)}</a></li>`)
    .join('\n      ');
  const bodySections = chapters
    .map(
      (ch, idx) => `
    <section class="chapter" id="ch-${idx + 1}">
      <div class="chapter-meta">${escapeHtml(ch.title || `第 ${idx + 1} 章`)}</div>
      ${ch.html || ''}
    </section>`
    )
    .join('\n');

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(book.title || '未命名书籍')}</title>
  <style>
    body { max-width: 780px; margin: 0 auto; padding: 36px 24px 64px; font-family: "Noto Serif SC", "Songti SC", Georgia, serif; line-height: 1.85; color: #2b241c; background: #faf6ee; }
    h1.book-title { font-size: 28px; margin: 0 0 8px; }
    .book-author { color: #706252; margin-bottom: 24px; font-size: 14px; }
    nav.toc { background: #f2eadc; border-radius: 10px; padding: 16px 22px; margin-bottom: 36px; }
    nav.toc h2 { margin: 0 0 10px; font-size: 16px; }
    nav.toc ol { margin: 0; padding-left: 20px; }
    nav.toc li { margin: 4px 0; }
    nav.toc a { color: #355240; text-decoration: none; }
    nav.toc a:hover { text-decoration: underline; }
    section.chapter { margin-bottom: 44px; padding-top: 16px; border-top: 1px solid #e4d8c3; }
    .chapter-meta { font-size: 12px; color: #8c7b66; margin-bottom: 10px; }
    img { max-width: 100%; height: auto; display: block; margin: 14px auto; }
  </style>
</head>
<body>
  <h1 class="book-title">${escapeHtml(book.title || '未命名书籍')}</h1>
  <div class="book-author">作者：${escapeHtml(book.author || '未知作者')} · 格式：${escapeHtml(book.format || 'BOOK')}</div>
  <nav class="toc">
    <h2>目录</h2>
    <ol>
      ${tocItems}
    </ol>
  </nav>
  ${bodySections}
</body>
</html>`;
}

function buildTextBookContent(book, chapters) {
  const header = [`# ${book.title || '未命名书籍'}`, book.author ? `作者：${book.author}` : '', '']
    .filter((v, idx) => idx < 2 ? Boolean(v) : true)
    .join('\n');
  const body = chapters
    .map((ch, idx) => {
      const title = ch.title || `第 ${idx + 1} 章`;
      const plain = htmlToPlainText(ch.html || '');
      return `## ${title}\n\n${plain}`;
    })
    .join('\n\n---\n\n');
  return `${header}\n${body}\n`;
}

function triggerBlobDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    a.remove();
    URL.revokeObjectURL(url);
  }, 1500);
}

async function appendBooksToZip(zip, store) {
  const books = store.state.books || [];
  const booksFolder = zip.folder('书籍');
  const usedNames = new Set();
  const manifest = [];
  let exportedCount = 0;

  for (const book of books) {
    const baseTitle = sanitizeFileName(book.title, book.id || '未命名书籍');
    const content = book.format === 'DEMO' ? null : await store.getBookContent(book.id);
    let exportedFile = null;
    let exportNote = '';

    if (content && content.arrayBuffer) {
      // PDF original binary
      const ext = book.format === 'PDF' ? '.pdf' : '.bin';
      const fileName = makeUniqueName(usedNames, baseTitle, ext);
      booksFolder.file(fileName, content.arrayBuffer, { binary: true, compression: 'STORE' });
      exportedFile = `书籍/${fileName}`;
      exportNote = '原始文件';
      exportedCount += 1;
    } else if (content && content.rawBuffer) {
      // Newly imported EPUB / TXT / MD original file
      const rawName = content.fileName || '';
      const extMatch = rawName.match(/\.[^.]+$/);
      const ext = extMatch
        ? extMatch[0].toLowerCase()
        : book.format === 'EPUB'
          ? '.epub'
          : book.format === 'MD'
            ? '.md'
            : '.txt';
      const fileName = makeUniqueName(usedNames, baseTitle, ext);
      const isCompressed = ext === '.epub' || ext === '.pdf';
      booksFolder.file(fileName, content.rawBuffer, {
        binary: true,
        compression: isCompressed ? 'STORE' : 'DEFLATE',
      });
      exportedFile = `书籍/${fileName}`;
      exportNote = '原始文件';
      exportedCount += 1;
    } else {
      const chapters = (content && Array.isArray(content.chapters) && content.chapters)
        || (Array.isArray(book.demoChapters) && book.demoChapters)
        || [];
      if (chapters.length > 0) {
        if (book.format === 'EPUB') {
          const fileName = makeUniqueName(usedNames, baseTitle, '.html');
          booksFolder.file(fileName, buildStandaloneBookHtml(book, chapters));
          exportedFile = `书籍/${fileName}`;
          exportNote = '由已解析章节重建为可阅读 HTML（含插图）';
        } else {
          const ext = book.format === 'TXT' ? '.txt' : '.md';
          const fileName = makeUniqueName(usedNames, baseTitle, ext);
          booksFolder.file(fileName, buildTextBookContent(book, chapters));
          exportedFile = `书籍/${fileName}`;
          exportNote = book.format === 'DEMO' ? '内置示例书' : '由已解析章节导出';
        }
        exportedCount += 1;
      } else {
        exportNote = '仅含元数据（未找到正文内容）';
      }
    }

    const { demoChapters, ...cleanMeta } = book;
    manifest.push({
      ...cleanMeta,
      exportedFile,
      exportNote,
    });
  }

  zip.file('书籍清单.json', JSON.stringify(manifest, null, 2));
  return { totalBooks: books.length, exportedBooks: exportedCount };
}

function appendNotesToZip(zip, store) {
  const notes = store.state.notes || [];
  const excerpts = store.state.excerpts || [];
  const readingPlans = store.getReadingPlans ? store.getReadingPlans() : (store.state.readingPlans || []);
  const actions = store.state.actions || [];

  // 1. Chapter Notes grouped by book
  if (notes.length > 0) {
    const notesRoot = zip.folder('章节笔记');
    const perBookUsedNames = new Map();

    for (const note of notes) {
      const bookDirName = sanitizeFileName(note.bookTitle || '通用笔记', '通用笔记');
      const bookFolder = notesRoot.folder(bookDirName);
      if (!perBookUsedNames.has(bookDirName)) {
        perBookUsedNames.set(bookDirName, new Set());
      }
      const usedSet = perBookUsedNames.get(bookDirName);
      const fileName = makeUniqueName(usedSet, note.title || '未命名笔记', '.md');

      const lines = [
        `# ${note.title || '未命名笔记'}`,
        '',
        `- **所属书籍**：${note.bookTitle || '通用笔记'}`,
        note.createdAt ? `- **创建时间**：${formatDateTime(note.createdAt)}` : '',
        note.updatedAt ? `- **更新时间**：${formatDateTime(note.updatedAt)}` : '',
        '',
        '---',
        '',
        note.content || '',
        '',
      ].filter((line, idx) => (idx === 3 || idx === 4 ? Boolean(line) : true));

      bookFolder.file(fileName, lines.join('\n'));
    }
  }

  // 2. Excerpt Cards
  if (excerpts.length > 0) {
    const excerptsFolder = zip.folder('摘录卡片');
    const byBook = new Map();
    for (const ex of excerpts) {
      const key = ex.bookTitle || '其他阅读';
      if (!byBook.has(key)) byBook.set(key, []);
      byBook.get(key).push(ex);
    }

    const formatExcerptBlock = (ex) => {
      const parts = [
        `> ${String(ex.text || '').replace(/\r?\n/g, '\n> ')}`,
        '',
      ];
      if (ex.note) {
        parts.push(`**批注**：${ex.note}`, '');
      }
      const meta = [
        ex.bookTitle ? `《${ex.bookTitle}》` : '',
        ex.chapter || '',
        ex.createdAt ? formatDateTime(ex.createdAt) : '',
      ].filter(Boolean).join(' · ');
      if (meta) {
        parts.push(`*${meta}*`, '');
      }
      return parts.join('\n');
    };

    const allMd = [
      `# 全部摘录卡片（共 ${excerpts.length} 条）`,
      '',
      ...excerpts.map((ex) => `${formatExcerptBlock(ex)}\n---\n`),
    ].join('\n');
    excerptsFolder.file('全部摘录.md', allMd);

    const usedExNames = new Set(['全部摘录.md']);
    for (const [bookTitle, items] of byBook.entries()) {
      const fileName = makeUniqueName(usedExNames, `${bookTitle}-摘录`, '.md');
      const md = [
        `# 《${bookTitle}》摘录卡片（共 ${items.length} 条）`,
        '',
        ...items.map((ex) => `${formatExcerptBlock(ex)}\n---\n`),
      ].join('\n');
      excerptsFolder.file(fileName, md);
    }
  }

  // 3. Reading Plans & Actions
  if (readingPlans.length > 0 || actions.length > 0) {
    const planLines = ['# 阅读计划与书单', ''];
    for (const plan of readingPlans) {
      planLines.push(`## ${plan.theme || '未命名主题书单'}`);
      if (plan.createdAt) {
        planLines.push(`*创建于 ${formatDateTime(plan.createdAt)}*`);
      }
      planLines.push('');
      for (const b of plan.books || []) {
        planLines.push(`- [${b.done ? 'x' : ' '}] ${b.title}`);
      }
      planLines.push('');
    }
    if (actions.length > 0) {
      planLines.push('## 阅读行动清单', '');
      for (const act of actions) {
        const prefix = act.bookTitle ? `《${act.bookTitle}》` : '';
        planLines.push(`- [${act.done ? 'x' : ' '}] ${prefix}${act.text}`);
      }
      planLines.push('');
    }
    zip.folder('阅读计划').file('阅读计划.md', planLines.join('\n'));
  }

  // 4. Structured JSON backup of notes & reading records
  const notesBackup = {
    exportedAt: new Date().toISOString(),
    notes,
    excerpts,
    readingPlans,
    actions,
    dailyMinutes: store.state.dailyMinutes || {},
    checkinDates: store.state.checkinDates || [],
  };
  zip.file('笔记与阅读记录.json', JSON.stringify(notesBackup, null, 2));

  return {
    noteCount: notes.length,
    excerptCount: excerpts.length,
    planCount: readingPlans.length,
    actionCount: actions.length,
  };
}

/**
 * mode: 'all' | 'books' | 'notes'
 */
export async function exportWorkspaceZip(store, mode = 'all') {
  if (!window.JSZip) {
    throw new Error('打包库 (JSZip) 未加载，请刷新页面后重试');
  }

  store.syncFromStorage();
  const books = store.state.books || [];
  const notes = store.state.notes || [];
  const excerpts = store.state.excerpts || [];
  const readingPlans = store.getReadingPlans ? store.getReadingPlans() : (store.state.readingPlans || []);
  const actions = store.state.actions || [];

  if (mode === 'books' && books.length === 0) {
    return { empty: true, message: '书架暂无可打包的书籍' };
  }
  if (mode === 'notes' && notes.length === 0 && excerpts.length === 0 && readingPlans.length === 0 && actions.length === 0) {
    return { empty: true, message: '暂无可打包的笔记、摘录或阅读计划' };
  }
  if (mode === 'all' && books.length === 0 && notes.length === 0 && excerpts.length === 0 && readingPlans.length === 0) {
    return { empty: true, message: '工作台暂无可打包的数据' };
  }

  const zip = new window.JSZip();
  const stamp = formatDateStamp();
  const summaryLines = [
    '读书笔记 · 工作台 导出说明',
    `导出时间：${formatDateTime(Date.now())}`,
    `导出类型：${mode === 'all' ? '全部数据（书籍 + 笔记）' : mode === 'books' ? '仅书籍' : '仅笔记与摘录'}`,
    '',
  ];

  let bookStats = { totalBooks: 0, exportedBooks: 0 };
  let noteStats = { noteCount: 0, excerptCount: 0, planCount: 0, actionCount: 0 };

  if (mode === 'all' || mode === 'books') {
    bookStats = await appendBooksToZip(zip, store);
    summaryLines.push(
      `书籍：共 ${bookStats.totalBooks} 本（已导出正文 ${bookStats.exportedBooks} 本，见「书籍/」与「书籍清单.json」）`
    );
  }

  if (mode === 'all' || mode === 'notes') {
    noteStats = appendNotesToZip(zip, store);
    summaryLines.push(
      `笔记：章节笔记 ${noteStats.noteCount} 篇、摘录卡片 ${noteStats.excerptCount} 条、主题书单 ${noteStats.planCount} 个`
    );
  }

  summaryLines.push(
    '',
    '说明：',
    '- PDF 与新导入的 EPUB/TXT/MD 书籍会直接导出原始文件。',
    '- 早期已导入但未保留原文件的 EPUB 书籍会自动导出为含插图的独立 HTML 文件，双击即可在浏览器阅读。',
    '- 所有章节笔记、摘录卡片与阅读计划均已导出为标准 Markdown (.md) 及 JSON 备份文件。'
  );
  zip.file('说明-README.txt', summaryLines.join('\n'));

  const fileName =
    mode === 'all'
      ? `读书笔记-完整备份-${stamp}.zip`
      : mode === 'books'
        ? `读书笔记-书籍打包-${stamp}.zip`
        : `读书笔记-笔记打包-${stamp}.zip`;

  const blob = await zip.generateAsync({
    type: 'blob',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });

  triggerBlobDownload(blob, fileName);

  return {
    empty: false,
    fileName,
    ...bookStats,
    ...noteStats,
  };
}
