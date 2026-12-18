/**
 * parsers.js — Local EPUB, PDF, TXT/MD book parsers
 */

import { compressCoverDataUrl } from './store.js?v=14';

if (window.pdfjsLib) {
  window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'vendor/pdf.worker.min.js';
}

const COVER_PALETTES = [
  { bg: 'linear-gradient(155deg, #283f33 0%, #192921 100%)', text: '#efe6d5' },
  { bg: 'linear-gradient(155deg, #f3e8d2 0%, #d8be92 100%)', text: '#35271a' },
  { bg: 'linear-gradient(155deg, #5c7157 0%, #394b37 100%)', text: '#f6f1e6' },
  { bg: 'linear-gradient(155deg, #7d5c45 0%, #4e3727 100%)', text: '#f7eee2' },
  { bg: 'linear-gradient(155deg, #3c4d57 0%, #243038 100%)', text: '#edf2f5' },
];

function pickCoverPalette(seedStr) {
  let hash = 0;
  for (let i = 0; i < seedStr.length; i++) {
    hash = (hash * 31 + seedStr.charCodeAt(i)) >>> 0;
  }
  return COVER_PALETTES[hash % COVER_PALETTES.length];
}

function stripExt(filename) {
  return filename.replace(/\.[^.]+$/, '').trim() || '未命名书籍';
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function resolvePath(baseDir, relPath) {
  const cleanRel = relPath.split('#')[0].split('?')[0];
  if (!baseDir) return cleanRel.replace(/^\/+/, '');
  const parts = (baseDir + '/' + cleanRel).split('/');
  const out = [];
  for (const p of parts) {
    if (!p || p === '.') continue;
    if (p === '..') out.pop();
    else out.push(p);
  }
  return out.join('/');
}

function guessMime(path) {
  const lower = path.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.svg')) return 'image/svg+xml';
  return 'image/jpeg';
}

async function parseEpubFile(file) {
  if (!window.JSZip) {
    throw new Error('EPUB 解析库 (JSZip) 未加载');
  }
  const arrayBuffer = await file.arrayBuffer();
  const zip = await window.JSZip.loadAsync(arrayBuffer);

  // 1. Locate OPF via META-INF/container.xml
  const containerEntry = zip.file('META-INF/container.xml');
  if (!containerEntry) {
    throw new Error('无效的 EPUB 文件：缺少 container.xml');
  }
  const containerXml = await containerEntry.async('text');
  const parser = new DOMParser();
  const containerDoc = parser.parseFromString(containerXml, 'application/xml');
  const rootfileEl = containerDoc.querySelector('rootfile');
  const opfPath = rootfileEl ? rootfileEl.getAttribute('full-path') : null;
  if (!opfPath) {
    throw new Error('无效的 EPUB 文件：无法定位 OPF 路径');
  }

  const opfDir = opfPath.includes('/') ? opfPath.slice(0, opfPath.lastIndexOf('/')) : '';
  const opfEntry = zip.file(opfPath);
  if (!opfEntry) {
    throw new Error('无效的 EPUB 文件：找不到 OPF 文件');
  }
  const opfXml = await opfEntry.async('text');
  const opfDoc = parser.parseFromString(opfXml, 'application/xml');

  const getTagText = (doc, names) => {
    for (const n of names) {
      const el = doc.getElementsByTagName(n)[0];
      if (el && el.textContent.trim()) return el.textContent.trim();
    }
    return '';
  };

  const title = getTagText(opfDoc, ['dc:title', 'title']) || stripExt(file.name);
  const author = getTagText(opfDoc, ['dc:creator', 'creator']) || '未知作者';

  // Manifest map
  const manifest = new Map();
  let coverHref = null;
  let ncxId = null;
  let navHref = null;

  const coverMeta = Array.from(opfDoc.getElementsByTagName('meta')).find(
    (m) => m.getAttribute('name') === 'cover'
  );
  const coverMetaId = coverMeta ? coverMeta.getAttribute('content') : null;

  Array.from(opfDoc.getElementsByTagName('item')).forEach((item) => {
    const id = item.getAttribute('id');
    const href = item.getAttribute('href');
    const mediaType = item.getAttribute('media-type') || '';
    const props = item.getAttribute('properties') || '';
    if (id && href) {
      manifest.set(id, { id, href, mediaType, props });
      if (props.includes('cover-image') || (coverMetaId && id === coverMetaId)) {
        coverHref = href;
      }
      if (props.includes('nav')) {
        navHref = href;
      }
      if (mediaType === 'application/x-dtbncx+xml') {
        ncxId = id;
      }
    }
  });

  // Extract cover image as compressed thumbnail data URL if present
  let coverDataUrl = null;
  if (coverHref) {
    const fullCoverPath = resolvePath(opfDir, decodeURIComponent(coverHref));
    const coverFile = zip.file(fullCoverPath);
    if (coverFile) {
      const b64 = await coverFile.async('base64');
      const rawDataUrl = `data:${guessMime(fullCoverPath)};base64,${b64}`;
      coverDataUrl = await compressCoverDataUrl(rawDataUrl);
    }
  }

  // Parse TOC titles map (href -> { label, level }) preserving chapter/section hierarchy
  const tocMap = new Map();
  if (ncxId && manifest.has(ncxId)) {
    const ncxPath = resolvePath(opfDir, decodeURIComponent(manifest.get(ncxId).href));
    const ncxFile = zip.file(ncxPath);
    if (ncxFile) {
      const ncxText = await ncxFile.async('text');
      const ncxDoc = parser.parseFromString(ncxText, 'application/xml');
      const ncxDir = ncxPath.includes('/') ? ncxPath.slice(0, ncxPath.lastIndexOf('/')) : '';

      const walkNavPoints = (parentEl, level) => {
        if (!parentEl) return;
        const children = Array.from(parentEl.children).filter(
          (el) => el.localName === 'navPoint' || el.tagName.toLowerCase() === 'navpoint'
        );
        for (const np of children) {
          const navLabel = Array.from(np.children).find(
            (el) => el.localName === 'navLabel' || el.tagName.toLowerCase() === 'navlabel'
          );
          const labelEl = navLabel ? navLabel.getElementsByTagName('text')[0] : null;
          const contentEl = Array.from(np.children).find(
            (el) => el.localName === 'content' || el.tagName.toLowerCase() === 'content'
          );
          if (labelEl && contentEl) {
            const src = contentEl.getAttribute('src') || '';
            const full = resolvePath(ncxDir, decodeURIComponent(src));
            const label = labelEl.textContent.trim();
            if (label && !tocMap.has(full)) {
              tocMap.set(full, { label, level });
            }
          }
          walkNavPoints(np, level + 1);
        }
      };

      const navMap = ncxDoc.getElementsByTagName('navMap')[0];
      if (navMap) {
        walkNavPoints(navMap, 0);
      }
    }
  } else if (navHref) {
    const navPath = resolvePath(opfDir, decodeURIComponent(navHref));
    const navFile = zip.file(navPath);
    if (navFile) {
      const navText = await navFile.async('text');
      const navDoc = parser.parseFromString(navText, 'text/html');
      const navDir = navPath.includes('/') ? navPath.slice(0, navPath.lastIndexOf('/')) : '';

      const walkOl = (olEl, level) => {
        if (!olEl) return;
        const items = Array.from(olEl.children).filter((el) => el.tagName.toLowerCase() === 'li');
        for (const li of items) {
          const a = Array.from(li.children).find((el) => el.tagName.toLowerCase() === 'a');
          if (a) {
            const href = a.getAttribute('href') || '';
            const full = resolvePath(navDir, decodeURIComponent(href));
            const label = a.textContent.trim();
            if (label && !tocMap.has(full)) {
              tocMap.set(full, { label, level });
            }
          }
          const subOl = Array.from(li.children).find((el) => el.tagName.toLowerCase() === 'ol');
          if (subOl) walkOl(subOl, level + 1);
        }
      };

      const tocNav =
        navDoc.querySelector('nav[epub\\:type="toc"], nav[role="doc-toc"]') ||
        navDoc.querySelector('nav');
      const rootOl = tocNav ? tocNav.querySelector('ol') : null;
      if (rootOl) {
        walkOl(rootOl, 0);
      } else {
        navDoc.querySelectorAll('nav a[href]').forEach((a) => {
          const href = a.getAttribute('href');
          const full = resolvePath(navDir, decodeURIComponent(href));
          const label = a.textContent.trim();
          if (label && !tocMap.has(full)) {
            tocMap.set(full, { label, level: 0 });
          }
        });
      }
    }
  }

  // Extract spine chapters
  const spineEl = opfDoc.getElementsByTagName('spine')[0];
  const itemrefs = spineEl ? Array.from(spineEl.getElementsByTagName('itemref')) : [];
  const chapters = [];

  for (let i = 0; i < itemrefs.length; i++) {
    const idref = itemrefs[i].getAttribute('idref');
    const item = manifest.get(idref);
    if (!item) continue;

    const fullPath = resolvePath(opfDir, decodeURIComponent(item.href));
    const entry = zip.file(fullPath);
    if (!entry) continue;

    const rawHtml = await entry.async('text');
    const doc = parser.parseFromString(rawHtml, 'text/html');
    const body = doc.body;
    if (!body) continue;

    // Remove unsafe or distracting tags
    body.querySelectorAll('script, style, link, iframe, object').forEach((el) => el.remove());

    // Inline images referenced inside this chapter
    const chapDir = fullPath.includes('/') ? fullPath.slice(0, fullPath.lastIndexOf('/')) : '';
    const imgs = Array.from(body.querySelectorAll('img'));
    for (const img of imgs) {
      const src = img.getAttribute('src');
      if (src && !src.startsWith('data:') && !src.startsWith('http')) {
        const imgPath = resolvePath(chapDir, decodeURIComponent(src));
        const imgFile = zip.file(imgPath);
        if (imgFile) {
          const b64 = await imgFile.async('base64');
          img.setAttribute('src', `data:${guessMime(imgPath)};base64,${b64}`);
        }
      }
    }

    const plainText = body.textContent.replace(/\s+/g, ' ').trim();
    if (!plainText && imgs.length === 0) continue;

    const tocEntry = tocMap.get(fullPath);
    const headingEl = body.querySelector('h1, h2, h3, title');
    const headingTitle = headingEl && headingEl.textContent.trim().slice(0, 60);
    const chapterTitle = tocEntry?.label || headingTitle || `第 ${chapters.length + 1} 节`;

    chapters.push({
      title: chapterTitle,
      html: body.innerHTML,
      tocLevel: typeof tocEntry?.level === 'number' ? tocEntry.level : null,
      inToc: Boolean(tocEntry),
      isFallbackTitle: !tocEntry && !headingTitle,
    });
  }

  if (chapters.length === 0) {
    throw new Error('未能从该 EPUB 中提取到可读章节');
  }

  const palette = pickCoverPalette(title);
  const id = `book-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

  return {
    meta: {
      id,
      title,
      author,
      format: 'EPUB',
      status: 'reading',
      progress: 0,
      currentPosition: 0,
      totalUnits: chapters.length,
      currentChapterTitle: chapters[0].title,
      tag: '本地导入',
      coverDataUrl,
      coverStyle: palette.bg,
      coverTextColor: palette.text,
      addedAt: Date.now(),
      lastReadAt: Date.now(),
    },
    content: {
      format: 'EPUB',
      chapters,
      rawBuffer: arrayBuffer,
      fileName: file.name,
    },
  };
}

async function parsePdfFile(file) {
  if (!window.pdfjsLib) {
    throw new Error('PDF 解析库 (PDF.js) 未加载');
  }
  const arrayBuffer = await file.arrayBuffer();
  // Clone buffer because PDF.js may transfer/detach it to worker
  const storedBuffer = arrayBuffer.slice(0);
  const loadingTask = window.pdfjsLib.getDocument({ data: arrayBuffer });
  const pdf = await loadingTask.promise;

  let title = stripExt(file.name);
  let author = '本地 PDF';
  try {
    const meta = await pdf.getMetadata();
    if (meta?.info?.Title && meta.info.Title.trim()) {
      title = meta.info.Title.trim();
    }
    if (meta?.info?.Author && meta.info.Author.trim()) {
      author = meta.info.Author.trim();
    }
  } catch (_) {
    // ignore metadata errors
  }

  // Render first page as lightweight cover thumbnail
  let coverDataUrl = null;
  try {
    const page1 = await pdf.getPage(1);
    const vp = page1.getViewport({ scale: 0.45 });
    const canvas = document.createElement('canvas');
    canvas.width = vp.width;
    canvas.height = vp.height;
    const ctx = canvas.getContext('2d');
    await page1.render({ canvasContext: ctx, viewport: vp }).promise;
    coverDataUrl = canvas.toDataURL('image/jpeg', 0.8);
  } catch (_) {
    // fallback to typography cover
  }

  const palette = pickCoverPalette(title);
  const id = `book-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

  return {
    meta: {
      id,
      title,
      author,
      format: 'PDF',
      status: 'reading',
      progress: 0,
      currentPosition: 1, // 1-indexed page for PDF
      totalUnits: pdf.numPages,
      currentChapterTitle: `第 1 页 / 共 ${pdf.numPages} 页`,
      tag: '本地导入',
      coverDataUrl,
      coverStyle: palette.bg,
      coverTextColor: palette.text,
      addedAt: Date.now(),
      lastReadAt: Date.now(),
    },
    content: {
      format: 'PDF',
      arrayBuffer: storedBuffer,
      numPages: pdf.numPages,
    },
  };
}

async function decodeTextSmart(file) {
  const buf = await file.arrayBuffer();
  const utf8 = new TextDecoder('utf-8', { fatal: false }).decode(buf);
  // If lots of replacement characters appear, try GBK for Chinese TXT files
  const badChars = (utf8.match(/\uFFFD/g) || []).length;
  if (badChars > 10) {
    try {
      return new TextDecoder('gbk').decode(buf);
    } catch (_) {
      return utf8;
    }
  }
  return utf8;
}

async function parseTextFile(file) {
  const rawBuffer = await file.arrayBuffer();
  const utf8 = new TextDecoder('utf-8', { fatal: false }).decode(rawBuffer);
  let text = utf8;
  const badChars = (utf8.match(/\uFFFD/g) || []).length;
  if (badChars > 10) {
    try {
      text = new TextDecoder('gbk').decode(rawBuffer);
    } catch (_) {
      text = utf8;
    }
  }
  const title = stripExt(file.name);
  const lines = text.replace(/\r\n/g, '\n').split('\n');

  const headingRegex = /^(第[零一二三四五六七八九十百千万0-9]+[章节回卷部篇].*|Chapter\s+\d+.*|#{1,3}\s+.+)$/i;
  const chapters = [];
  let currentTitle = '正文';
  let currentParas = [];

  const flushChapter = () => {
    if (currentParas.length === 0) return;
    const html =
      `<h2>${escapeHtml(currentTitle)}</h2>` +
      currentParas.map((p) => `<p>${escapeHtml(p)}</p>`).join('');
    chapters.push({ title: currentTitle, html });
    currentParas = [];
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    if (headingRegex.test(line) && line.length <= 60) {
      flushChapter();
      currentTitle = line.replace(/^#{1,3}\s+/, '').trim();
    } else {
      currentParas.push(line);
      // Split very long unheaded TXT into readable sections
      if (currentParas.length >= 65) {
        flushChapter();
        currentTitle = `第 ${chapters.length + 1} 节`;
      }
    }
  }
  flushChapter();

  if (chapters.length === 0) {
    chapters.push({ title: '正文', html: `<p>${escapeHtml(text || '（空文件）')}</p>` });
  }

  const palette = pickCoverPalette(title);
  const id = `book-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

  return {
    meta: {
      id,
      title,
      author: '本地文档',
      format: file.name.toLowerCase().endsWith('.md') ? 'MD' : 'TXT',
      status: 'reading',
      progress: 0,
      currentPosition: 0,
      totalUnits: chapters.length,
      currentChapterTitle: chapters[0].title,
      tag: '本地导入',
      coverDataUrl: null,
      coverStyle: palette.bg,
      coverTextColor: palette.text,
      addedAt: Date.now(),
      lastReadAt: Date.now(),
    },
    content: {
      format: 'TEXT',
      chapters,
      rawBuffer,
      fileName: file.name,
    },
  };
}

export async function parseLocalBookFile(file) {
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.epub')) {
    return parseEpubFile(file);
  }
  if (lower.endsWith('.pdf')) {
    return parsePdfFile(file);
  }
  if (lower.endsWith('.txt') || lower.endsWith('.md')) {
    return parseTextFile(file);
  }
  throw new Error(`暂不支持该格式：${file.name}（目前支持 EPUB、PDF、TXT、MD）`);
}
