/**
 * store.js — Local file storage (e:\gemini\read\resources via server.py) with localStorage/IndexedDB fallback
 */

const STORAGE_KEY = 'reading_workbench_state_v1';
const DB_NAME = 'ReadingWorkbenchDB';
const DB_VERSION = 1;
const STORE_FILES = 'book_files';
const API_BASE = '/api/storage';

const DEFAULT_BOOK_TAGS = ['小说', '英文', '非虚构', '教材'];

function formatDateKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getWeekDateKeys() {
  const now = new Date();
  const day = now.getDay(); // 0=Sun, 1=Mon...
  const diffToMon = day === 0 ? -6 : 1 - day;
  const monday = new Date(now);
  monday.setDate(now.getDate() + diffToMon);
  const labels = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];
  const keys = [];
  for (let i = 0; i < 7; i++) {
    const d = new Date(monday);
    d.setDate(monday.getDate() + i);
    keys.push({
      key: formatDateKey(d),
      label: labels[i],
      isToday: formatDateKey(d) === formatDateKey(now),
    });
  }
  return keys;
}

function buildDefaultState() {
  return {
    books: [
      {
        id: 'demo-atomic-habits',
        title: '原子习惯',
        author: '詹姆斯·克利尔',
        format: 'DEMO',
        status: 'reading',
        progress: 65,
        currentPosition: 0,
        totalUnits: 3,
        currentChapterTitle: '第1章 · 微小习惯的惊人力量',
        tags: ['非虚构'],
        coverStyle: 'linear-gradient(155deg, #f7f1e3 0%, #eadac0 65%, #d6b687 100%)',
        coverTextColor: '#3a2d1e',
        addedAt: Date.now() - 86400000 * 14,
        lastReadAt: Date.now() - 3600000 * 5,
        demoChapters: [
          {
            title: '第1章 · 微小习惯的惊人力量',
            html: `<h2>第1章 · 微小习惯的惊人力量</h2>
            <p>好习惯的力量不在于一时的改变，而在于每天微小的积累。人们常常高估一个决定性时刻的重要性，却低估了每天做微小改进的价值。</p>
            <p>如果你每天都能进步百分之一，持续一年之后，你最终会比开始时优秀三十七倍；相反，如果你每天退步百分之一，一年后你几乎会降到零点。最初的小胜利或小挫折，日积月累便会演化成巨大的差距。</p>
            <p>习惯是自我提高的复利。就像金钱通过复利成倍增长一样，你的习惯效果也会随着你的重复而成倍增加。在某一天看来，它们似乎并没有产生什么变化，但几个月甚至几年后产生的影响可能是巨大的。</p>
            <p>只有当你回顾两年前、五年前甚至十年前时，好习惯的价值和坏习惯的代价才会变得显而易见。</p>`,
          },
          {
            title: '第2章 · 身份认同如何塑造习惯',
            html: `<h2>第2章 · 身份认同如何塑造习惯</h2>
            <p>改变习惯最有效的方法，不是关注你想要达到的目标，而是关注你想成为什么样的人。真正的行为改变是身份的改变。</p>
            <p>目标不是读一本书，而是成为一名阅读者；目标不是跑一次马拉松，而是成为一名跑者。当你对自己的身份感到自豪时，你就会尽全力维持与这一身份相符的习惯。</p>
            <p>你的每一次行动，都是在为你想成为的那种人投票。没有哪一次单独的行动能够彻底改变你的信念，但随着选票的积累，你新身份的证据也会随之积累。</p>`,
          },
          {
            title: '第3章 · 建立好习惯的四个简单步骤',
            html: `<h2>第3章 · 建立好习惯的四个简单步骤</h2>
            <p>建立习惯的过程可以分为四个简单的步骤：提示、渴求、反应和奖励。这个四步模式是所有习惯的支柱，你的大脑每次都会按照同样的顺序执行这些步骤。</p>
            <p>第一定律（提示）：让它显而易见。第二定律（渴求）：让它有吸引力。第三定律（反应）：让它简便易行。第四定律（奖励）：让它令人愉悦。</p>
            <p>当你把一本书放在枕边而不是收进书柜，把阅读台灯摆在触手可及的位置，环境设计就会悄然替你完成最难的启动动作。</p>`,
          },
        ],
      },
      {
        id: 'demo-deep-work',
        title: '深度工作',
        author: '卡尔·纽波特',
        format: 'DEMO',
        status: 'reading',
        progress: 42,
        currentPosition: 0,
        totalUnits: 3,
        currentChapterTitle: '第四章 · 专注的力量',
        tags: ['非虚构'],
        coverStyle: 'linear-gradient(155deg, #273c32 0%, #17251f 65%, #0f1914 100%)',
        coverTextColor: '#efe6d5',
        addedAt: Date.now() - 86400000 * 10,
        lastReadAt: Date.now() - 1800000,
        demoChapters: [
          {
            title: '第四章 · 专注的力量',
            html: `<h2>第四章 · 专注的力量</h2>
            <p>真正的深度工作，是为重要的事留出不被打扰的时间。在无干扰的状态下专注进行职业活动，可以使个人的认知能力达到极限。</p>
            <p>这种努力能够创造新价值，提升技能，而且难以复制。与之相对的是浮浅工作：对认知要求不高的事务性任务，往往在受到干扰的情况下开展。</p>
            <p>现代知识工作者的大部分时间都在收件箱、即时消息和碎片化切换中流失。每一次注意力转移都会留下“注意力残留”，使你在回到重要任务时依然难以发挥全部实力。</p>
            <p>要培养深度工作的习惯，不能仅仅依赖意志力，而需要在日常工作和生活中建立固定的仪式与节奏，为思考筑起一道安静的围墙。</p>`,
          },
          {
            title: '第五章 · 拥抱无聊',
            html: `<h2>第五章 · 拥抱无聊</h2>
            <p>高度集中注意力的能力是一种需要训练的技能。如果你在排队、等电梯或散步的每一秒钟都下意识地掏出手机，你的大脑就会逐渐丧失忍受无聊的能力。</p>
            <p>不要不断从分心中休息，而要不断从专注中休息。提前安排好你可以使用网络和社交媒体的时间段，在其余时间里保持离线，让思绪重新学会沉静。</p>`,
          },
          {
            title: '第六章 · 远离浮浅',
            html: `<h2>第六章 · 远离浮浅</h2>
            <p>规划好你一天中的每一分钟，并不是为了把自己变成机械的奴隶，而是为了让你对时间的去向保持清醒的觉察。</p>
            <p>当你设定了明确的“收工时间”仪式，在工作结束后彻底关闭工作思绪，大脑的潜意识反而会在休息中为你孕育出更清澈的洞见。</p>`,
          },
        ],
      },
      {
        id: 'demo-cognitive-awakening',
        title: '认知觉醒',
        author: '周岭',
        format: 'DEMO',
        status: 'reading',
        progress: 80,
        currentPosition: 0,
        totalUnits: 2,
        currentChapterTitle: '第4章 · 认知的重塑',
        tags: ['非虚构'],
        coverStyle: 'linear-gradient(160deg, #f3e6cf 0%, #d2c8b0 48%, #5e7862 100%)',
        coverTextColor: '#2c2721',
        addedAt: Date.now() - 86400000 * 22,
        lastReadAt: Date.now() - 86400000,
        demoChapters: [
          {
            title: '第4章 · 认知的重塑',
            html: `<h2>第4章 · 认知的重塑</h2>
            <p>人与人之间的根本差异，是认知能力上的差异，因为认知影响选择，而选择改变命运。成长的本质，就是让理智脑逐步赢得与本能脑、情绪脑的对话。</p>
            <p>焦虑的根源，往往是想同时做很多事，又想立即看到效果。真正有效的学习，是进入拉伸区，保持适度难度，并给予自己及时而温和的反馈。</p>
            <p>阅读之后如果不思考、不输出、不行动，知识就只是从眼前流过的水；只有把触动自己的句子摘录下来、写下联想并付诸实践，书里的智慧才真正属于你。</p>`,
          },
          {
            title: '第5章 · 专注与行动力',
            html: `<h2>第5章 · 专注与行动力</h2>
            <p>清晰力，也就是把目标细化、把路径具体化的能力。行动力不足的背后，常常不是懒惰，而是目标过于模糊导致大脑产生本能的逃避。</p>
            <p>每天早上写下今天最重要的一件事，用最小的起步动作开始执行，你会发现拖延在行动开始后的五分钟内就会自然消散。</p>`,
          },
        ],
      },
      {
        id: 'demo-maybe-talk',
        title: '也许你该找个人聊聊',
        author: '洛莉·戈特利布',
        format: 'DEMO',
        status: 'finished',
        progress: 100,
        currentPosition: 0,
        totalUnits: 2,
        currentChapterTitle: '第1章 · 倾听与被看见',
        tags: ['非虚构'],
        coverStyle: 'linear-gradient(155deg, #efe7da 0%, #dfd0b8 55%, #b58e66 100%)',
        coverTextColor: '#2d251d',
        addedAt: Date.now() - 86400000 * 35,
        lastReadAt: Date.now() - 86400000 * 4,
        finishedAt: Date.now() - 86400000 * 4,
        demoChapters: [
          {
            title: '第1章 · 倾听与被看见',
            html: `<h2>第1章 · 倾听与被看见</h2>
            <p>在刺激与回应之间，有一段空间。在这段空间里，我们拥有选择如何回应的自由；而在我们的回应中，蕴含着我们的成长与自由。</p>
            <p>我们都渴望被真正地听见。很多时候，疗愈并不是来自于一个完美的答案，而是来自于在安全的陪伴中，诚实地面对自己内心的脆弱与渴望。</p>`,
          },
          {
            title: '第2章 · 与不完美和解',
            html: `<h2>第2章 · 与不完美和解</h2>
            <p>改变并不是要抹去过去的痕迹，而是学会带着那些经历继续向前走。当你不再把精力耗费在责怪自己上，真正的转变才刚刚开始。</p>`,
          },
        ],
      },
    ],
    excerpts: [
      {
        id: 'ex-1',
        bookId: 'demo-atomic-habits',
        bookTitle: '原子习惯',
        chapter: '第1章 · 微小习惯的惊人力量',
        text: '好习惯的力量不在于一时的改变，而在于每天微小的积累。',
        note: '每天 1% 的微小复利，比一时兴起的大计划更持久。',
        createdAt: Date.now() - 86400000 * 3,
      },
      {
        id: 'ex-2',
        bookId: 'demo-deep-work',
        bookTitle: '深度工作',
        chapter: '第四章 · 专注的力量',
        text: '真正的深度工作，是为重要的事留出不被打扰的时间。',
        note: '上午 9:00-11:00 设定为无打扰深度阅读与工作时段。',
        createdAt: Date.now() - 86400000 * 1,
      },
    ],
    notes: [
      {
        id: 'note-1',
        bookId: 'demo-atomic-habits',
        bookTitle: '原子习惯',
        title: '第1章 · 习惯的本质',
        content: '习惯的形成依赖提示、渴求、反应、奖励四步闭环。环境改造往往比纯靠意志力更有效。',
        createdAt: Date.now() - 86400000 * 5,
      },
      {
        id: 'note-2',
        bookId: 'demo-deep-work',
        bookTitle: '深度工作',
        title: '第3章 · 深度工作的规则',
        content: '用固定时间块安排深度任务，减少任务切换带来的注意力残留。',
        createdAt: Date.now() - 86400000 * 2,
      },
      {
        id: 'note-3',
        bookId: 'demo-cognitive-awakening',
        bookTitle: '认知觉醒',
        title: '第4章 · 认知的重塑',
        content: '阅读要结合摘录与输出，在拉伸区练习才能真正把书本知识转化为能力。',
        createdAt: Date.now() - 86400000 * 1,
      },
    ],
    actions: [],
    readingPlans: [],
    dailyMinutes: {},
    checkinDates: [],
    baseReadingMinutes: 0,
    yearlyFinishedBase: 0,
    yearlyFinishedResetAt: 0,
    readingDurationResetV1: true,
    yearlyFinishedStrictV1: true,
    bookTags: [...DEFAULT_BOOK_TAGS],
    customFonts: [],
    readerSettings: {
      fontId: 'preset-serif',
      fontSize: 18,
      theme: 'paper',
    },
  };
}

export function compressCoverDataUrl(dataUrl, maxWidth = 280, quality = 0.78) {
  return new Promise((resolve) => {
    if (!dataUrl || typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) {
      resolve(dataUrl);
      return;
    }
    const img = new Image();
    img.onload = () => {
      try {
        const w = img.naturalWidth || img.width;
        const h = img.naturalHeight || img.height;
        if (!w || !h) {
          resolve(dataUrl);
          return;
        }
        const scale = w > maxWidth ? maxWidth / w : 1;
        const targetW = Math.max(1, Math.round(w * scale));
        const targetH = Math.max(1, Math.round(h * scale));
        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, targetW, targetH);
        ctx.drawImage(img, 0, 0, targetW, targetH);
        const compressed = canvas.toDataURL('image/jpeg', quality);
        resolve(compressed && compressed.length < dataUrl.length ? compressed : dataUrl);
      } catch (_) {
        resolve(dataUrl);
      }
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

class Store {
  constructor() {
    this._diskEnabled = false;
    this._localStorageQuotaExceeded = false;
    this._diskWriteQueue = Promise.resolve();
    this.state = this.load();
    this.dbPromise = null;
    this.ready = this.initDiskStorage();

    if (typeof window !== 'undefined') {
      window.addEventListener('storage', (e) => {
        if (e.key === STORAGE_KEY && e.newValue) {
          this.syncFromStorage();
          window.dispatchEvent(new CustomEvent('store-synced'));
        }
      });
      // Automatically shrink oversized covers already stored in localStorage to prevent 5MB quota errors
      this.ready.then(() => this.compressOversizedCovers());
    }
  }

  _normalizeState(parsed) {
    if (!parsed || !Array.isArray(parsed.books)) return null;
    if (!parsed.readingDurationResetV1) {
      parsed.dailyMinutes = {};
      parsed.baseReadingMinutes = 0;
      parsed.readingDurationResetV1 = true;
    }
    if (!parsed.yearlyFinishedStrictV1) {
      parsed.yearlyFinishedBase = 0;
      parsed.yearlyFinishedResetAt = 0;
      parsed.books.forEach((b) => {
        if (b.status === 'finished' && !b.finishedAt) {
          b.finishedAt = b.lastReadAt || Date.now();
        }
      });
      parsed.yearlyFinishedStrictV1 = true;
    }
    if (!Array.isArray(parsed.bookTags) || !parsed.bookTags.length) {
      parsed.bookTags = [...DEFAULT_BOOK_TAGS];
    }
    return parsed;
  }

  async initDiskStorage() {
    if (typeof window === 'undefined' || typeof fetch !== 'function') return false;
    try {
      const resp = await fetch(`${API_BASE}/state`, { cache: 'no-store' });
      if (!resp.ok) return false;
      const data = await resp.json();

      if (data && data.exists && data.state && Array.isArray(data.state.books)) {
        const normalized = this._normalizeState(data.state);
        if (normalized) {
          this.state = normalized;
          this._diskEnabled = true;
          this._writeLocalStorageCache(this.state);
          window.dispatchEvent(new CustomEvent('store-synced'));
          // Safely verify and clean up any leftover IndexedDB copies on C: drive
          this._cleanupMigratedIdbCache();
          return true;
        }
      }

      // First run with local resources folder: migrate existing browser state + IndexedDB files to disk
      this._diskEnabled = true;
      await this._writeStateToDisk(this.state);
      const migratedCount = await this._migrateIndexedDbToDisk(true);
      window.dispatchEvent(
        new CustomEvent('store-migrated', { detail: { migratedFiles: migratedCount } })
      );
      return true;
    } catch (err) {
      console.warn('Local disk storage API unavailable, using browser storage:', err);
      this._diskEnabled = false;
      return false;
    }
  }

  async _migrateIndexedDbToDisk(cleanupAfter = true) {
    try {
      const records = await this._getAllIdbRecords();
      let count = 0;
      for (const rec of records) {
        if (!rec || !rec.id) continue;
        const { id, ...payload } = rec;
        await this._saveContentToDisk(id, payload);
        count += 1;
      }
      if (cleanupAfter && records.length > 0) {
        await this._deleteEntireIdb();
      }
      return count;
    } catch (err) {
      console.warn('IndexedDB migration to disk had warnings:', err);
      return 0;
    }
  }

  async _cleanupMigratedIdbCache() {
    if (typeof window === 'undefined' || !window.indexedDB) return;
    try {
      // Check if ReadingWorkbenchDB even exists (when supported) to avoid creating an empty DB
      if (typeof window.indexedDB.databases === 'function') {
        const dbs = await window.indexedDB.databases();
        if (!dbs.some((d) => d && d.name === DB_NAME)) return;
      }
      const records = await this._getAllIdbRecords();
      if (!records.length) {
        await this._deleteEntireIdb();
        return;
      }
      for (const rec of records) {
        if (!rec || !rec.id) continue;
        const metaResp = await fetch(`${API_BASE}/content/${encodeURIComponent(rec.id)}/meta`, {
          cache: 'no-store',
        });
        if (!metaResp.ok) {
          const { id, ...payload } = rec;
          await this._saveContentToDisk(id, payload);
        }
      }
      await this._deleteEntireIdb();
      window.dispatchEvent(
        new CustomEvent('store-cache-cleaned', { detail: { cleanedFiles: records.length } })
      );
    } catch (err) {
      console.warn('Cleanup of old IndexedDB cache skipped:', err);
    }
  }

  async _deleteEntireIdb() {
    if (typeof window === 'undefined' || !window.indexedDB) return;
    if (this.dbPromise) {
      try {
        const db = await this.dbPromise;
        if (db) db.close();
      } catch (_) {
        // ignore close error
      }
      this.dbPromise = null;
    }
    await new Promise((resolve) => {
      const req = window.indexedDB.deleteDatabase(DB_NAME);
      req.onsuccess = () => resolve();
      req.onerror = () => resolve();
      req.onblocked = () => resolve();
    });
  }

  _ensureDb() {
    if (!this.dbPromise) {
      this.dbPromise = this.openDB();
    }
    return this.dbPromise;
  }

  async _getAllIdbRecords() {
    const db = await this._ensureDb();
    if (!db) return [];
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_FILES, 'readonly');
      const req = tx.objectStore(STORE_FILES).getAll();
      req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
      req.onerror = () => reject(req.error);
    });
  }

  _writeLocalStorageCache(stateObj) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(stateObj));
      this._localStorageQuotaExceeded = false;
      return true;
    } catch (err) {
      this._localStorageQuotaExceeded = true;
      return false;
    }
  }

  _writeStateToDisk(stateObj) {
    const payloadStr = JSON.stringify(stateObj);
    this._diskWriteQueue = this._diskWriteQueue
      .catch(() => {})
      .then(async () => {
        const resp = await fetch(`${API_BASE}/state`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: payloadStr,
        });
        if (!resp.ok) {
          throw new Error(`HTTP ${resp.status}`);
        }
      })
      .catch((err) => {
        console.error('Failed to persist state to local resources folder:', err);
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('store-save-error', { detail: { error: err } }));
        }
      });
    return this._diskWriteQueue;
  }

  async _saveContentToDisk(id, payload) {
    const meta = { ...payload };
    let binaryField = null;
    let binaryData = null;

    if (meta.arrayBuffer instanceof ArrayBuffer || ArrayBuffer.isView(meta.arrayBuffer)) {
      binaryField = 'arrayBuffer';
      binaryData = meta.arrayBuffer;
      delete meta.arrayBuffer;
    } else if (meta.rawBuffer instanceof ArrayBuffer || ArrayBuffer.isView(meta.rawBuffer)) {
      binaryField = 'rawBuffer';
      binaryData = meta.rawBuffer;
      delete meta.rawBuffer;
    }

    if (binaryField) {
      meta._binaryField = binaryField;
      const binResp = await fetch(`${API_BASE}/content/${encodeURIComponent(id)}/bin`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: binaryData,
      });
      if (!binResp.ok) {
        throw new Error(`Failed to write binary for ${id}: HTTP ${binResp.status}`);
      }
    }

    const metaResp = await fetch(`${API_BASE}/content/${encodeURIComponent(id)}/meta`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(meta),
    });
    if (!metaResp.ok) {
      throw new Error(`Failed to write metadata for ${id}: HTTP ${metaResp.status}`);
    }
  }

  async _getContentFromDisk(id) {
    const metaResp = await fetch(`${API_BASE}/content/${encodeURIComponent(id)}/meta`, {
      cache: 'no-store',
    });
    if (metaResp.status === 404) return null;
    if (!metaResp.ok) {
      throw new Error(`Failed to read metadata for ${id}: HTTP ${metaResp.status}`);
    }
    const meta = await metaResp.json();
    const binaryField = meta._binaryField;
    delete meta._binaryField;

    if (binaryField) {
      const binResp = await fetch(`${API_BASE}/content/${encodeURIComponent(id)}/bin`, {
        cache: 'no-store',
      });
      if (binResp.ok) {
        meta[binaryField] = await binResp.arrayBuffer();
      }
    }
    return { id, ...meta };
  }

  async _deleteContentFromDisk(id) {
    await fetch(`${API_BASE}/content/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  }

  async compressOversizedCovers() {
    const oversized = (this.state.books || []).filter(
      (b) => typeof b.coverDataUrl === 'string' && b.coverDataUrl.length > 80000
    );
    if (!oversized.length) return;
    let changed = false;
    for (const b of oversized) {
      const smaller = await compressCoverDataUrl(b.coverDataUrl);
      if (smaller && smaller.length < b.coverDataUrl.length) {
        this.syncFromStorage();
        const target = this.state.books.find((x) => x.id === b.id);
        if (target) {
          target.coverDataUrl = smaller;
          changed = true;
        }
      }
    }
    if (changed) {
      this.save();
    }
  }

  syncFromStorage() {
    if (this._localStorageQuotaExceeded) return;
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.books)) {
        this.state = parsed;
      }
    } catch (_) {
      // ignore storage sync errors
    }
  }

  load() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = this._normalizeState(JSON.parse(raw));
        if (parsed) {
          this._writeLocalStorageCache(parsed);
          return parsed;
        }
      }
    } catch (err) {
      console.warn('Failed to load state from localStorage, resetting:', err);
    }
    const initial = buildDefaultState();
    this._writeLocalStorageCache(initial);
    return initial;
  }

  save(nextState = this.state) {
    this.state = nextState;
    const localOk = this._writeLocalStorageCache(this.state);
    if (this._diskEnabled) {
      this._writeStateToDisk(this.state);
      return true;
    }
    if (!localOk) {
      console.error('Failed to persist state to localStorage');
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('store-save-error', { detail: { error: new Error('localStorage quota exceeded') } }));
      }
      return false;
    }
    return true;
  }

  openDB() {
    return new Promise((resolve, reject) => {
      if (!window.indexedDB) {
        resolve(null);
        return;
      }
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = (e) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains(STORE_FILES)) {
          db.createObjectStore(STORE_FILES, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async _getIdbContent(id) {
    const db = await this._ensureDb();
    if (!db) return null;
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_FILES, 'readonly');
      const req = tx.objectStore(STORE_FILES).get(id);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  }

  async _saveIdbContent(id, payload) {
    const db = await this._ensureDb();
    if (!db) return;
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_FILES, 'readwrite');
      tx.objectStore(STORE_FILES).put({ id, ...payload });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async _deleteIdbContent(id) {
    if (!this.dbPromise) return;
    const db = await this.dbPromise;
    if (!db) return;
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_FILES, 'readwrite');
      tx.objectStore(STORE_FILES).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async saveBookContent(id, payload) {
    await this.ready;
    if (this._diskEnabled) {
      await this._saveContentToDisk(id, payload);
      return;
    }
    await this._saveIdbContent(id, payload);
  }

  async getBookContent(id) {
    await this.ready;
    if (this._diskEnabled) {
      try {
        const fromDisk = await this._getContentFromDisk(id);
        if (fromDisk) return fromDisk;
      } catch (err) {
        console.warn(`Disk read failed for ${id}, trying IndexedDB fallback:`, err);
      }
      // Fallback to IndexedDB and transparently backfill to disk
      const fromIdb = await this._getIdbContent(id);
      if (fromIdb) {
        const { id: _recId, ...payload } = fromIdb;
        this._saveContentToDisk(id, payload).catch(() => {});
        return fromIdb;
      }
      return null;
    }
    return this._getIdbContent(id);
  }

  async deleteBookContent(id) {
    await this.ready;
    if (this._diskEnabled) {
      await this._deleteContentFromDisk(id).catch(() => {});
    }
    await this._deleteIdbContent(id).catch(() => {});
  }

  async addCustomFont(name, arrayBuffer) {
    const id = `font-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const family = `CustomFont_${id.replace(/[^a-zA-Z0-9]/g, '_')}`;
    await this.saveBookContent(id, { type: 'font', name, family, arrayBuffer });
    this.syncFromStorage();
    if (!Array.isArray(this.state.customFonts)) this.state.customFonts = [];
    const meta = { id, name, family };
    this.state.customFonts.push(meta);
    this.save();
    return meta;
  }

  updateReaderSettings(patch) {
    this.syncFromStorage();
    this.state.readerSettings = {
      fontId: 'preset-serif',
      fontSize: 18,
      theme: 'paper',
      ...(this.state.readerSettings || {}),
      ...patch,
    };
    this.save();
  }

  addBook(bookMeta) {
    this.syncFromStorage();
    this.state.books.unshift(bookMeta);
    this.save();
  }

  updateBook(bookId, patch) {
    this.syncFromStorage();
    const book = this.state.books.find((b) => b.id === bookId);
    if (!book) return null;
    Object.assign(book, patch);
    this.save();
    return book;
  }

  getAllTags() {
    const base = Array.isArray(this.state.bookTags) && this.state.bookTags.length
      ? this.state.bookTags
      : [...DEFAULT_BOOK_TAGS];
    const set = new Set(base);
    for (const b of this.state.books || []) {
      if (Array.isArray(b.tags)) {
        b.tags.forEach((t) => t && set.add(t));
      }
    }
    return Array.from(set);
  }

  addBookTagOption(tagName) {
    const clean = (tagName || '').trim();
    if (!clean) return null;
    this.syncFromStorage();
    if (!Array.isArray(this.state.bookTags)) {
      this.state.bookTags = [...DEFAULT_BOOK_TAGS];
    }
    if (!this.state.bookTags.includes(clean)) {
      this.state.bookTags.push(clean);
      this.save();
    }
    return clean;
  }

  setBookTags(bookId, tags) {
    this.syncFromStorage();
    const book = this.state.books.find((b) => b.id === bookId);
    if (!book) return null;
    const cleanTags = Array.from(new Set((tags || []).map((t) => String(t).trim()).filter(Boolean)));
    book.tags = cleanTags;
    delete book.tag;
    if (!Array.isArray(this.state.bookTags)) {
      this.state.bookTags = [...DEFAULT_BOOK_TAGS];
    }
    cleanTags.forEach((t) => {
      if (!this.state.bookTags.includes(t)) this.state.bookTags.push(t);
    });
    this.save();
    return book;
  }

  setBookStatus(bookId, status) {
    this.syncFromStorage();
    const book = this.state.books.find((b) => b.id === bookId);
    if (!book) return null;
    book.status = status;
    if (status === 'finished') {
      book.finishedAt = Date.now();
    } else {
      book.finishedAt = null;
    }
    this.save();
    return book;
  }

  resetYearlyFinished() {
    this.syncFromStorage();
    this.state.yearlyFinishedBase = 0;
    this.state.yearlyFinishedResetAt = Date.now();
    this.save();
  }

  async removeBook(bookId) {
    this.syncFromStorage();
    this.state.books = this.state.books.filter((b) => b.id !== bookId);
    this.save();
    await this.deleteBookContent(bookId);
  }

  addExcerpt({ bookId, bookTitle, chapter, text, note = '' }) {
    this.syncFromStorage();
    const item = {
      id: `ex-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      bookId,
      bookTitle,
      chapter,
      text: text.trim(),
      note: note.trim(),
      createdAt: Date.now(),
    };
    this.state.excerpts.unshift(item);
    this.save();
    return item;
  }

  deleteExcerpt(id) {
    this.syncFromStorage();
    this.state.excerpts = this.state.excerpts.filter((e) => e.id !== id);
    this.save();
  }

  addNote({ bookId, bookTitle, title, content }) {
    this.syncFromStorage();
    const item = {
      id: `note-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      bookId: bookId || '',
      bookTitle: bookTitle || '通用笔记',
      title: title.trim(),
      content: content.trim(),
      createdAt: Date.now(),
    };
    this.state.notes.unshift(item);
    this.save();
    return item;
  }

  updateNote(id, { title, content, bookTitle } = {}) {
    this.syncFromStorage();
    const note = this.state.notes.find((n) => n.id === id);
    if (!note) return null;
    if (title !== undefined) note.title = String(title).trim();
    if (content !== undefined) note.content = String(content).trim();
    if (bookTitle !== undefined && String(bookTitle).trim()) {
      note.bookTitle = String(bookTitle).trim();
    }
    note.updatedAt = Date.now();
    this.save();
    return note;
  }

  deleteNote(id) {
    this.syncFromStorage();
    this.state.notes = this.state.notes.filter((n) => n.id !== id);
    this.save();
  }

  addAction({ bookTitle, text }) {
    this.syncFromStorage();
    const item = {
      id: `act-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      bookTitle: bookTitle || '阅读行动',
      text: text.trim(),
      done: false,
      createdAt: Date.now(),
    };
    this.state.actions.unshift(item);
    this.save();
    return item;
  }

  toggleAction(id) {
    this.syncFromStorage();
    const item = this.state.actions.find((a) => a.id === id);
    if (item) {
      item.done = !item.done;
      this.save();
    }
  }

  deleteAction(id) {
    this.syncFromStorage();
    this.state.actions = this.state.actions.filter((a) => a.id !== id);
    this.save();
  }

  getReadingPlans() {
    if (!Array.isArray(this.state.readingPlans)) {
      this.state.readingPlans = [];
    }
    return this.state.readingPlans;
  }

  addReadingPlan({ theme, bookTitles = [] }) {
    this.syncFromStorage();
    if (!Array.isArray(this.state.readingPlans)) {
      this.state.readingPlans = [];
    }
    const cleanBooks = (bookTitles || [])
      .map((t) => String(t).trim())
      .filter(Boolean)
      .map((title, i) => ({
        id: `pb-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 5)}`,
        title,
        done: false,
      }));
    const plan = {
      id: `plan-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      theme: (theme || '').trim() || '未命名主题书单',
      books: cleanBooks,
      createdAt: Date.now(),
    };
    this.state.readingPlans.unshift(plan);
    this.save();
    return plan;
  }

  addBookToPlan(planId, title) {
    const clean = String(title || '').trim();
    if (!clean) return null;
    this.syncFromStorage();
    const plans = this.getReadingPlans();
    const plan = plans.find((p) => p.id === planId);
    if (!plan) return null;
    const item = {
      id: `pb-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      title: clean,
      done: false,
    };
    plan.books.push(item);
    this.save();
    return item;
  }

  addBookToDefaultPlan(title, themeName = '待读书单') {
    const clean = String(title || '').trim();
    if (!clean) return null;
    this.syncFromStorage();
    const plans = this.getReadingPlans();
    let plan = plans.find((p) => p.theme === themeName);
    if (!plan) {
      plan = {
        id: `plan-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        theme: themeName,
        books: [],
        createdAt: Date.now(),
      };
      plans.unshift(plan);
    }
    const item = {
      id: `pb-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      title: clean,
      done: false,
    };
    plan.books.push(item);
    this.save();
    return item;
  }

  togglePlanBook(planId, bookItemId) {
    this.syncFromStorage();
    const plan = this.getReadingPlans().find((p) => p.id === planId);
    if (!plan) return;
    const item = (plan.books || []).find((b) => b.id === bookItemId);
    if (item) {
      item.done = !item.done;
      this.save();
    }
  }

  removeBookFromPlan(planId, bookItemId) {
    this.syncFromStorage();
    const plan = this.getReadingPlans().find((p) => p.id === planId);
    if (!plan) return;
    plan.books = (plan.books || []).filter((b) => b.id !== bookItemId);
    this.save();
  }

  deleteReadingPlan(planId) {
    this.syncFromStorage();
    this.state.readingPlans = this.getReadingPlans().filter((p) => p.id !== planId);
    this.save();
  }

  addReadingSeconds(seconds) {
    if (!seconds || seconds <= 0) return;
    this.syncFromStorage();
    const today = formatDateKey();
    const prev = this.state.dailyMinutes[today] || 0;
    this.state.dailyMinutes[today] = Number((prev + seconds / 60).toFixed(2));
    this.save();
  }

  checkInToday(extraMinutes = 0) {
    this.syncFromStorage();
    const today = formatDateKey();
    if (!this.state.checkinDates.includes(today)) {
      this.state.checkinDates.push(today);
    }
    if (extraMinutes > 0) {
      const prev = this.state.dailyMinutes[today] || 0;
      this.state.dailyMinutes[today] = Number((prev + extraMinutes).toFixed(2));
    }
    this.save();
    return today;
  }

  isCheckedInToday() {
    return this.state.checkinDates.includes(formatDateKey());
  }

  getStats() {
    const readingCount = this.state.books.filter((b) => b.status === 'reading').length;
    const currentYear = new Date().getFullYear();
    const resetAt = Number(this.state.yearlyFinishedResetAt || 0);
    const finishedCount = this.state.books.filter((b) => {
      if (b.status !== 'finished') return false;
      const ts = Number(b.finishedAt || 0);
      if (!ts || ts < resetAt) return false;
      return new Date(ts).getFullYear() === currentYear;
    }).length;
    const excerptCount = this.state.excerpts.length;

    const currentYearPrefix = `${new Date().getFullYear()}-`;
    const yearTotalMinutes = Object.entries(this.state.dailyMinutes || {}).reduce(
      (sum, [dateKey, m]) => (dateKey.startsWith(currentYearPrefix) ? sum + (Number(m) || 0) : sum),
      0
    );

    const weekDays = getWeekDateKeys().map((d) => {
      const mins = Number(this.state.dailyMinutes[d.key] || 0);
      return {
        ...d,
        minutes: mins,
        hours: Number((mins / 60).toFixed(1)),
      };
    });
    const weekTotalMinutes = weekDays.reduce((s, d) => s + d.minutes, 0);
    const weekTotalHours = Number((weekTotalMinutes / 60).toFixed(1));

    return {
      readingCount,
      finishedCount,
      excerptCount,
      weekTotalMinutes,
      weekTotalHours,
      yearTotalMinutes,
      weekDays,
      checkinCount: (this.state.checkinDates || []).length,
    };
  }
}

export const store = new Store();
export { formatDateKey, getWeekDateKeys };
