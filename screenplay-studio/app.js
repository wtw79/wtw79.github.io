(() => {
  'use strict';

  const STORAGE_KEY = 'screenplayStudio.kb.v1';
  const BACKOFF_MS = 60000;
  const TYPE_LABEL = {
    scene_heading: '场景标题',
    action: '动作',
    dialogue: '对白',
    narration: '旁白',
    note: '批注'
  };
  const DEFAULTS = Object.assign({
    apiBase: 'https://api.dify.ai/v1',
    datasetId: '4d690acb-7e2e-4c35-8f16-4a6b8b4bb256',
    apiKey: 'dataset-VZ94mX8X4tJ4EmWDJE2pUpup',
    endUserId: '',
    agentConversationId: ''
  }, window.SCREENPLAY_CONFIG || {});

  const $ = (id) => document.getElementById(id);
  const AGENT_WIN_KEY = 'screenplayStudio.agentWindow.v1';
  const el = {
    newLocalBtn: $('newLocalBtn'),
    settingsBtn: $('settingsBtn'),
    helpBtn: $('helpBtn'),
    projectList: $('projectList'),
    kbStatus: $('kbStatus'),
    projectTitle: $('projectTitle'),
    docBadge: $('docBadge'),
    submitBtn: $('submitBtn'),
    refreshBtn: $('refreshBtn'),
    loadRemoteBtn: $('loadRemoteBtn'),
    fountainBtn: $('fountainBtn'),
    exportBtn: $('exportBtn'),
    blockTypeSelect: $('blockTypeSelect'),
    addBlockBtn: $('addBlockBtn'),
    deleteBlockBtn: $('deleteBlockBtn'),
    undoBtn: $('undoBtn'),
    redoBtn: $('redoBtn'),
    wordCount: $('wordCount'),
    editor: $('editor'),
    localNote: $('localNote'),
    toast: $('toast'),
    newLocalModal: $('newLocalModal'),
    newLocalTitleInput: $('newLocalTitleInput'),
    newLocalCancel: $('newLocalCancel'),
    newLocalCreate: $('newLocalCreate'),
    submitModal: $('submitModal'),
    submitTarget: $('submitTarget'),
    submitInstruction: $('submitInstruction'),
    submitPreview: $('submitPreview'),
    submitCancel: $('submitCancel'),
    submitConfirm: $('submitConfirm'),
    fountainModal: $('fountainModal'),
    fountainText: $('fountainText'),
    fountainCancel: $('fountainCancel'),
    fountainApply: $('fountainApply'),
    settingsModal: $('settingsModal'),
    settingApiBase: $('settingApiBase'),
    settingDatasetId: $('settingDatasetId'),
    settingApiKey: $('settingApiKey'),
    settingsCancel: $('settingsCancel'),
    settingsReset: $('settingsReset'),
    settingsResetNote: $('settingsResetNote'),
    settingsSave: $('settingsSave'),
    helpModal: $('helpModal'),
    helpClose: $('helpClose'),
    agentBubble: $('agentBubble'),
    agentBubbleDot: $('agentBubbleDot'),
    agentWindow: $('agentWindow'),
    agentWindowHeader: $('agentWindowHeader'),
    agentWindowStatus: $('agentWindowStatus'),
    agentMinBtn: $('agentMinBtn'),
    agentMaxBtn: $('agentMaxBtn'),
    agentCloseBtn: $('agentCloseBtn'),
    agentChat: $('agentChat'),
    agentMessages: $('agentMessages'),
    agentForm: $('agentForm'),
    agentInput: $('agentInput'),
    agentSendBtn: $('agentSendBtn'),
    agentResizeHandles: Array.from(document.querySelectorAll('.agent-resize-edge, .agent-resize-corner'))
  };

  const state = {
    settings: Object.assign({}, DEFAULTS),
    docs: [],
    remote: {},
    drafts: {},
    localProjects: [],
    activeKey: null,
    activeBlocks: [],
    activeTitle: '',
    activeBlockId: null,
    localDirty: false,
    localSubmitted: false,
    remoteUpdateAvailable: false,
    agentRunning: false,
    agentError: '',
    agentWin: { left: 0, top: 0, width: 420, height: 620, maximized: false },
    agentPassport: '',
    agentHistoryLoaded: false,
    settingsResetArmed: false,
    settingsResetTimer: null,
    undoStack: [],
    redoStack: [],
    pollBusy: false,
    backoffUntil: 0,
    kbState: 'idle',
    kbMessage: '',
    lastPollAt: null,
    saveTimer: null,
    toastTimer: null
  };
  let agentDragState = null;
  let agentResizeState = null;

  function newId(prefix) {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') {
      return prefix + '-' + window.crypto.randomUUID().slice(0, 12);
    }
    return prefix + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
  }
  function nowIso() { return new Date().toISOString(); }
  function cleanTitleValue(value) {
    let s = String(value || '').trim();
    const wrapped = s.match(/^《([\s\S]+)》$/);
    if (wrapped) s = wrapped[1].trim();
    return s;
  }
  function normalizeTitle(value) { return String(value || '').trim() || '未命名剧本'; }
  function safeFileName(name) { return normalizeTitle(name).replace(/[\\/:*?"<>|]/g, '_').slice(0, 80); }
  function timeLabel(date) {
    const d = date || new Date();
    const pad = (n) => String(n).padStart(2, '0');
    return pad(d.getHours()) + ':' + pad(d.getMinutes());
  }
  function cloneBlocks(blocks) {
    return (Array.isArray(blocks) ? blocks : []).map((b) => ({
      id: String(b.id || newId('b')),
      type: TYPE_LABEL[b.type] ? b.type : 'action',
      speaker: String(b.speaker || ''),
      text: String(b.text || '')
    }));
  }
  function showToast(message) {
    el.toast.textContent = message;
    el.toast.classList.add('show');
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => el.toast.classList.remove('show'), 2800);
  }
  function downloadFile(filename, content, mime) {
    const blob = new Blob([content], { type: mime || 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  function kbKey(docId) { return 'kb:' + docId; }
  function localKey(id) { return 'local:' + id; }
  function isKbKey(key) { return String(key || '').startsWith('kb:'); }
  function keyDocId(key) { return String(key || '').replace(/^kb:/, ''); }
  function keyLocalId(key) { return String(key || '').replace(/^local:/, ''); }

  function extractFencedContent(raw) {
    const source = String(raw || '').replace(/^\uFEFF/, '');
    const matches = Array.from(source.matchAll(/```[^\n]*\n([\s\S]*?)```/g))
      .map((m) => String(m[1] || '').trim())
      .filter(Boolean);
    if (!matches.length) return source.trim();
    const withScene = matches.find((t) => /\.内景|\.外景|场景|第.+场|内景|外景|^#\s/m.test(t));
    if (withScene) return withScene;
    return matches.sort((a, b) => b.length - a.length)[0];
  }

  function sceneHeadingText(line) {
    let s = String(line || '').trim();
    if (!s) return null;
    if (s.startsWith('.')) return s.slice(1).trim();
    s = s.replace(/^#{1,3}\s*/, '');
    if (/^(?:内景|外景|内\/外景|内外景|INT\.?|EXT\.?|EST\.?|I\/E\.?)(?:\s|$)/i.test(s)) return s;
    if (/^(?:场景\s*[0-9一二三四五六七八九十百]+|第[0-9一二三四五六七八九十百]+场)/.test(s)) return s;
    return null;
  }

  function parseFountain(raw, fallbackTitle) {
    let text = extractFencedContent(raw);
    // Fountain boneyard（/* ... */）按标准忽略；元数据头不进入编辑区。
    text = String(text || '').replace(/\/\*[\s\S]*?\*\//g, '');
    let lines = text.replace(/\r\n?/g, '\n').split('\n');
    let title = '';
    const titlePageKeys = /^(Title|Credit|Authors?|Source|Draft date|Date|Contact|Notes?)\s*[:：]/i;
    const kept = [];
    let seenBody = false;
    for (let i = 0; i < lines.length; i++) {
      const s = lines[i].trim();
      if (!seenBody) {
        const tm = s.match(/^Title\s*[:：]\s*(.+)$/i);
        if (tm) { title = cleanTitleValue(tm[1]); continue; }
        if (titlePageKeys.test(s)) continue;
        if (/^#\s+/.test(s) && !/^#{2,}/.test(s) && !title) {
          title = cleanTitleValue(s.replace(/^#\s+/, ''));
          continue;
        }
        if (s === '') { kept.push(''); continue; }
        seenBody = true;
      }
      kept.push(lines[i]);
    }
    lines = kept;
    const hasScene = lines.some((line) => Boolean(sceneHeadingText(line)));
    const metaPrefixes = new Set(['类型', '时长', '人物', '视觉母题', '片名', '主题', '一句话卖点', '导演', '编剧', '出品', '年份', '集数', '题材', 'Author', 'Credit', 'Source', 'Date', 'Contact']);
    const blocks = [];
    let actionBuf = [];
    let started = !hasScene;
    let inDialogue = false;
    let dialogueSpeaker = '';
    let dialogueLines = [];

    function add(type, value, speaker) {
      const cleaned = String(value || '').trim();
      if (!cleaned && type !== 'dialogue') return;
      blocks.push({
        id: newId('b'),
        type: TYPE_LABEL[type] ? type : 'action',
        speaker: type === 'dialogue' ? String(speaker || '角色').trim() : '',
        text: cleaned
      });
    }
    function flushAction() {
      if (!actionBuf.length) return;
      const joined = actionBuf.join('\n').trim();
      actionBuf = [];
      if (joined) add('action', joined);
    }
    function flushDialogue() {
      if (!inDialogue) return;
      const textOut = dialogueLines.join('\n').trim();
      const speaker = dialogueSpeaker;
      inDialogue = false; dialogueSpeaker = ''; dialogueLines = [];
      if (!textOut) return;
      if (['旁白', '画外音', 'OS', 'VO', 'NARRATOR'].includes(speaker.toUpperCase ? speaker.toUpperCase() : speaker)) {
        if (speaker === '旁白' || speaker === '画外音' || speaker === 'OS' || speaker === 'VO' || speaker.toUpperCase() === 'NARRATOR') add('narration', textOut);
        else add('dialogue', textOut, speaker);
      } else {
        add('dialogue', textOut, speaker);
      }
    }

    for (let rawLine of lines) {
      const line = rawLine.trim();
      if (!line) { flushDialogue(); flushAction(); continue; }
      if (/^[-=*_]{3,}$/.test(line)) { flushDialogue(); flushAction(); continue; }
      const noteBracket = line.match(/^\[\[(.*)\]\]$/);
      if (noteBracket) {
        flushDialogue(); flushAction();
        add('note', noteBracket[1].replace(/^批注\s*[:：]\s*/, ''));
        continue;
      }
      const noteFlag = line.match(/^【(?:批注|注释|设定|备注)】\s*(.*)$/);
      if (noteFlag) { flushDialogue(); flushAction(); add('note', noteFlag[1]); continue; }
      if (/^【.+】$/.test(line)) { flushDialogue(); flushAction(); add('note', line.replace(/^【|】$/g, '')); continue; }
      const scene = sceneHeadingText(line);
      if (scene) {
        flushDialogue(); flushAction();
        started = true;
        add('scene_heading', scene);
        continue;
      }
      if (/^#{1,3}\s+/.test(line)) {
        flushDialogue(); flushAction();
        if (!started) continue;
        add('note', line.replace(/^#{1,3}\s+/, ''));
        continue;
      }
      if (hasScene && !started) continue;
      if (line.startsWith('@')) {
        flushDialogue(); flushAction();
        inDialogue = true;
        dialogueSpeaker = line.slice(1).trim() || '角色';
        dialogueLines = [];
        continue;
      }
      if (inDialogue) {
        dialogueLines.push(line);
        continue;
      }
      const legacy = line.match(/^([^\s：:，。！？；、”"'（）()【】]{1,12})[：:]\s*(.*)$/);
      if (legacy) {
        const prefix = legacy[1].trim();
        const rest = (legacy[2] || '').trim();
        if (metaPrefixes.has(prefix)) continue;
        flushAction();
        if (['旁白', '画外音', 'OS', 'VO'].includes(prefix)) add('narration', rest);
        else add('dialogue', rest, prefix);
        continue;
      }
      let actionLine = line;
      if (/^[-*•]\s+/.test(actionLine)) actionLine = actionLine.replace(/^[-*•]\s+/, '');
      actionBuf.push(actionLine);
    }
    flushDialogue();
    flushAction();
    if (!title) title = cleanTitleValue(fallbackTitle) || '未命名剧本';
    if (!blocks.length && text.trim()) add('action', text.trim());
    return { title: title, blocks: blocks };
  }

  function blocksToFountain(title, blocks) {
    const parts = ['Title: ' + normalizeTitle(title)];
    (blocks || []).forEach((block) => {
      const text = String(block.text || '').trim();
      if (!text && block.type !== 'dialogue') return;
      if (block.type === 'scene_heading') {
        parts.push('.' + text.replace(/^\./, ''));
      } else if (block.type === 'dialogue') {
        const speaker = String(block.speaker || '角色').trim() || '角色';
        parts.push('@' + speaker + '\n' + (text || ''));
      } else if (block.type === 'narration') {
        parts.push('@旁白\n' + text);
      } else if (block.type === 'note') {
        parts.push('[[批注：' + text.replace(/^批注\s*[:：]\s*/, '') + ']]');
      } else {
        parts.push(text);
      }
    });
    return parts.join('\n\n').trim() + '\n';
  }

  function persistNow() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        settings: state.settings,
        drafts: state.drafts,
        localProjects: state.localProjects,
        activeKey: state.activeKey
      }));
    } catch (_) {
      showToast('浏览器本地存储写入失败，请及时导出 .fountain 备份');
    }
  }
  function persistSoon() {
    clearTimeout(state.saveTimer);
    state.saveTimer = setTimeout(persistNow, 380);
  }
  function loadWorkspace() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const saved = JSON.parse(raw);
      if (saved && typeof saved === 'object') {
        state.settings = Object.assign({}, DEFAULTS, saved.settings || {});
        // config.js 中配置了非空默认值时，防止旧 localStorage 的空值覆盖默认配置
        ['apiBase', 'datasetId', 'apiKey'].forEach((key) => {
          if (!state.settings[key] && DEFAULTS[key]) state.settings[key] = DEFAULTS[key];
        });
        state.drafts = saved.drafts && typeof saved.drafts === 'object' ? saved.drafts : {};
        state.localProjects = Array.isArray(saved.localProjects) ? saved.localProjects : [];
        state.activeKey = saved.activeKey || null;
      }
    } catch (_) { /* use defaults */ }
  }

  function kbBase() {
    return String(state.settings.apiBase || '').trim().replace(/\/+$/, '');
  }
  function kbHeaders() {
    return { Authorization: 'Bearer ' + String(state.settings.apiKey || '').trim() };
  }
  function httpError(status, detail) {
    const err = new Error('HTTP ' + status + (detail ? '：' + detail : ''));
    err.status = status;
    return err;
  }
  async function fetchDocsList() {
    const base = kbBase();
    const datasetId = String(state.settings.datasetId || '').trim();
    const key = String(state.settings.apiKey || '').trim();
    if (!base || !datasetId || !key) {
      const err = new Error('未配置知识库连接');
      err.code = 'CONFIG';
      throw err;
    }
    const url = base + '/datasets/' + encodeURIComponent(datasetId) + '/documents?page=1&limit=100';
    const res = await fetch(url, { headers: kbHeaders(), cache: 'no-store' });
    if (!res.ok) {
      let detail = '';
      try { detail = (await res.json()).message || ''; } catch (_) {}
      const err = httpError(res.status, detail);
      throw err;
    }
    const data = await res.json();
    const list = Array.isArray(data.data) ? data.data : [];
    return list
      .filter((d) => d && d.id && !String(d.name || '').startsWith('__'))
      .map((d) => {
        const name = String(d.name || '未命名剧本');
        return {
          id: String(d.id),
          name: name,
          title: name,
          word_count: Number(d.word_count || 0),
          indexing_status: String(d.indexing_status || ''),
          signature: [name, d.word_count, d.indexing_status].join('|')
        };
      });
  }
  function mergeOverlap(base, next) {
    const a = String(base || '');
    const b = String(next || '');
    if (!a) return b;
    if (!b) return a;
    const max = Math.min(a.length, b.length);
    for (let len = max; len >= 12; len--) {
      if (a.endsWith(b.slice(0, len))) return a + b.slice(len);
    }
    return a + '\n\n' + b;
  }

  function buildUnifiedDiff(baseText, nextText) {
    const a = String(baseText || '').replace(/\r\n?/g, '\n').split('\n');
    const b = String(nextText || '').replace(/\r\n?/g, '\n').split('\n');
    const n = a.length;
    const m = b.length;
    const dp = [];
    for (let i = 0; i <= n; i++) dp.push(new Uint16Array(m + 1));
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
    const ops = [];
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (a[i] === b[j]) { ops.push({ t: ' ', s: a[i] }); i++; j++; }
      else if (dp[i + 1][j] >= dp[i][j + 1]) { ops.push({ t: '-', s: a[i] }); i++; }
      else { ops.push({ t: '+', s: b[j] }); j++; }
    }
    while (i < n) ops.push({ t: '-', s: a[i++] });
    while (j < m) ops.push({ t: '+', s: b[j++] });
    const changed = [];
    for (let k = 0; k < ops.length; k++) if (ops[k].t !== ' ') changed.push(k);
    if (!changed.length) return '';
    const ctx = 3;
    const hunks = [];
    let start = Math.max(0, changed[0] - ctx);
    let end = Math.min(ops.length - 1, changed[0] + ctx);
    for (let ci = 1; ci < changed.length; ci++) {
      const c = changed[ci];
      if (c - ctx <= end + 1) end = Math.min(ops.length - 1, c + ctx);
      else { hunks.push([start, end]); start = Math.max(0, c - ctx); end = Math.min(ops.length - 1, c + ctx); }
    }
    hunks.push([start, end]);
    const out = ['--- 知识库基准稿', '+++ 本地修改稿'];
    for (const h of hunks) {
      const hs = h[0];
      const he = h[1];
      let oldStart = 1;
      let newStart = 1;
      for (let k = 0; k < hs; k++) {
        if (ops[k].t !== '+') oldStart++;
        if (ops[k].t !== '-') newStart++;
      }
      let oldCount = 0;
      let newCount = 0;
      for (let k = hs; k <= he; k++) {
        if (ops[k].t !== '+') oldCount++;
        if (ops[k].t !== '-') newCount++;
      }
      out.push('@@ -' + oldStart + ',' + oldCount + ' +' + newStart + ',' + newCount + ' @@');
      for (let k = hs; k <= he; k++) out.push(ops[k].t + ops[k].s);
    }
    return out.join('\n');
  }

  async function fetchDocumentText(meta) {
    const base = kbBase();
    const datasetId = String(state.settings.datasetId || '').trim();
    let page = 1;
    let hasMore = true;
    let guard = 0;
    const segments = [];
    while (hasMore && guard < 20) {
      const url = base + '/datasets/' + encodeURIComponent(datasetId) + '/documents/' + encodeURIComponent(meta.id)
        + '/segments?page=' + page + '&limit=100';
      const res = await fetch(url, { headers: kbHeaders(), cache: 'no-store' });
      if (!res.ok) {
        let detail = '';
        try { detail = (await res.json()).message || ''; } catch (_) {}
        throw httpError(res.status, detail);
      }
      const data = await res.json();
      if (Array.isArray(data.data)) segments.push.apply(segments, data.data);
      hasMore = Boolean(data.has_more);
      page += 1;
      guard += 1;
    }
    segments.sort((a, b) => Number(a.position || 0) - Number(b.position || 0));
    let text = '';
    segments.forEach((seg) => {
      const content = String(seg.content || '');
      if (content) text = mergeOverlap(text, content);
    });
    if (!text.trim()) {
      const err = new Error('知识库文档暂无可用分段，可能正在索引，请稍后刷新');
      err.code = 'INDEXING';
      throw err;
    }
    return text;
  }

  async function downloadDocFountain(meta) {
    const raw = await fetchDocumentText(meta);
    const parsed = parseFountain(raw, meta.name);
    const title = parsed.title || meta.name;
    return {
      id: meta.id,
      name: meta.name,
      title: title,
      blocks: parsed.blocks,
      fountain: blocksToFountain(title, parsed.blocks),
      signature: meta.signature,
      word_count: meta.word_count,
      indexing_status: meta.indexing_status,
      loadedAt: nowIso()
    };
  }

  function renderKbStatus() {
    el.kbStatus.className = 'sync-badge';
    const now = Date.now();
    if (state.kbState === 'config') {
      el.kbStatus.classList.add('wait');
      el.kbStatus.textContent = '未配置知识库';
      return;
    }
    if (state.kbState === 'idle') {
      el.kbStatus.classList.add('wait');
      el.kbStatus.textContent = '未加载 · 点击「刷新知识库」';
      return;
    }
    if (state.backoffUntil && now < state.backoffUntil && (state.kbState === 'rate' || state.kbState === 'error')) {
      const sec = Math.max(1, Math.ceil((state.backoffUntil - now) / 1000));
      el.kbStatus.classList.add('pending');
      el.kbStatus.textContent = '知识库限流，' + sec + 's 后可手动刷新';
      return;
    }
    if (state.kbState === 'error') {
      el.kbStatus.classList.add('error');
      el.kbStatus.textContent = '知识库读取失败';
      el.kbStatus.title = state.kbMessage || '';
      return;
    }
    if (state.kbState === 'ok') {
      el.kbStatus.classList.add('ok');
      el.kbStatus.textContent = '知识库已同步 ' + (state.lastPollAt ? timeLabel(state.lastPollAt) : '');
      return;
    }
    el.kbStatus.classList.add('wait');
    el.kbStatus.textContent = '正在刷新知识库…';
  }

  function renderProjectList() {
    el.projectList.replaceChildren();
    const kbDocs = state.docs || [];
    if (kbDocs.length) {
      kbDocs.forEach((meta) => {
        const key = kbKey(meta.id);
        const draft = state.drafts[key];
        const cache = state.remote[meta.id];
        const item = document.createElement('div');
        item.className = 'note-item' + (state.activeKey === key ? ' active' : '');
        const title = document.createElement('div');
        title.className = 'note-item-title';
        title.textContent = draft && draft.title ? draft.title : meta.name;
        const metaLine = document.createElement('div');
        metaLine.className = 'note-item-meta';
        metaLine.textContent = '知识库 · ' + meta.word_count + ' 字';
        item.appendChild(title);
        item.appendChild(metaLine);
        const flags = [];
        if (draft && draft.dirty && !draft.submitted) flags.push(['dirty', '本地修改未提交']);
        if (draft && draft.submitted) flags.push(['submitted', '已提交 Agent']);
        if (draft && draft.dirty && !draft.submitted && cache && draft.baseSignature && cache.signature !== draft.baseSignature) flags.push(['update', '知识库有更新']);
        if (flags.length) {
          const flagRow = document.createElement('div');
          flagRow.className = 'note-item-flags';
          flags.forEach(([cls, text]) => {
            const f = document.createElement('span');
            f.className = 'note-flag ' + cls;
            f.textContent = text;
            flagRow.appendChild(f);
          });
          item.appendChild(flagRow);
        }
        item.addEventListener('click', () => selectKey(key));
        el.projectList.appendChild(item);
      });
    } else {
      const empty = document.createElement('div');
      empty.className = 'history-summary';
      empty.textContent = state.kbState === 'ok' ? '知识库里还没有剧本文档。' : '等待读取知识库…';
      el.projectList.appendChild(empty);
    }
    if (state.localProjects.length) {
      const label = document.createElement('div');
      label.className = 'side-label';
      label.style.marginTop = '12px';
      label.textContent = '本地草稿';
      el.projectList.appendChild(label);
      state.localProjects.forEach((project) => {
        const key = localKey(project.id);
        const item = document.createElement('div');
        item.className = 'note-item' + (state.activeKey === key ? ' active' : '');
        const title = document.createElement('div');
        title.className = 'note-item-title';
        title.textContent = normalizeTitle(project.title);
        const metaLine = document.createElement('div');
        metaLine.className = 'note-item-meta';
        metaLine.textContent = (project.blocks || []).length + ' 块 · 仅本地';
        item.appendChild(title);
        item.appendChild(metaLine);
        const flagRow = document.createElement('div');
        flagRow.className = 'note-item-flags';
        const f = document.createElement('span');
        f.className = 'note-flag local';
        f.textContent = project.submitted ? '已提交 Agent' : '本地草稿';
        flagRow.appendChild(f);
        item.appendChild(flagRow);
        item.addEventListener('click', () => selectKey(key));
        el.projectList.appendChild(item);
      });
    }
  }

  function applyRemoteCache(docId, cache, opts) {
    const key = kbKey(docId);
    state.remote[docId] = cache;
    if (state.activeKey !== key) {
      renderProjectList();
      return 'cached';
    }
    const draft = state.drafts[key];
    if (draft && draft.dirty && !draft.submitted) {
      if (draft.baseSignature && cache.signature !== draft.baseSignature) {
        state.remoteUpdateAvailable = true;
      }
      renderAll();
      return 'kept-dirty';
    }
    if (draft && draft.submitted) {
      if (draft.baseSignature && cache.signature === draft.baseSignature) {
        state.remoteUpdateAvailable = false;
        renderAll();
        return 'submitted-waiting';
      }
      delete state.drafts[key];
      loadCacheIntoEditor(cache);
      state.localDirty = false;
      state.localSubmitted = false;
      state.remoteUpdateAvailable = false;
      persistNow();
      renderAll();
      showToast('Agent 已更新知识库，本页已刷新为最新版本');
      return 'agent-updated';
    }
    if (draft && !draft.dirty) delete state.drafts[key];
    loadCacheIntoEditor(cache);
    state.localDirty = false;
    state.localSubmitted = false;
    state.remoteUpdateAvailable = false;
    persistNow();
    renderAll();
    if (opts && opts.manual) showToast('已载入知识库最新版本');
    return 'loaded';
  }

  function loadCacheIntoEditor(cache) {
    state.activeBlocks = cloneBlocks(cache.blocks);
    state.activeTitle = cache.title || cache.name || '未命名剧本';
    state.activeBlockId = state.activeBlocks[0] ? state.activeBlocks[0].id : null;
    el.projectTitle.value = state.activeTitle;
  }

  async function loadRemoteForDoc(meta, force, opts) {
    if (!force) {
      const existing = state.remote[meta.id];
      if (existing && existing.signature === meta.signature) {
        if (state.activeKey === kbKey(meta.id)) applyRemoteCache(meta.id, existing, opts);
        return existing;
      }
    }
    const cache = await downloadDocFountain(meta);
    applyRemoteCache(meta.id, cache, opts);
    return cache;
  }

  function initialStateForActive() {
    if (!state.activeKey) {
      state.activeBlocks = [];
      state.activeTitle = '';
      state.activeBlockId = null;
      state.localDirty = false;
      state.localSubmitted = false;
      state.remoteUpdateAvailable = false;
      el.projectTitle.value = '';
      return;
    }
    if (isKbKey(state.activeKey)) {
      const docId = keyDocId(state.activeKey);
      const meta = state.docs.find((d) => d.id === docId);
      const draft = state.drafts[state.activeKey];
      const cache = state.remote[docId];
      if (draft) {
        state.activeBlocks = cloneBlocks(draft.blocks);
        state.activeTitle = draft.title || (meta ? meta.name : '未命名剧本');
        state.localDirty = Boolean(draft.dirty);
        state.localSubmitted = Boolean(draft.submitted);
        state.remoteUpdateAvailable = Boolean(draft.dirty && !draft.submitted && cache && draft.baseSignature && cache.signature !== draft.baseSignature);
      } else if (cache) {
        state.activeBlocks = cloneBlocks(cache.blocks);
        state.activeTitle = cache.title;
        state.localDirty = false;
        state.localSubmitted = false;
        state.remoteUpdateAvailable = false;
      } else {
        state.activeBlocks = [];
        state.activeTitle = meta ? meta.name : '载入中…';
        state.localDirty = false;
        state.localSubmitted = false;
        state.remoteUpdateAvailable = false;
      }
      const first = state.activeBlocks[0];
      state.activeBlockId = first ? first.id : null;
      el.projectTitle.value = state.activeTitle;
      return;
    }
    const project = state.localProjects.find((p) => p.id === keyLocalId(state.activeKey));
    if (project) {
      state.activeBlocks = cloneBlocks(project.blocks);
      state.activeTitle = project.title || '未命名剧本';
      state.localDirty = true;
      state.localSubmitted = Boolean(project.submitted);
      state.remoteUpdateAvailable = false;
      state.activeBlockId = state.activeBlocks[0] ? state.activeBlocks[0].id : null;
      el.projectTitle.value = state.activeTitle;
    }
  }

  async function selectKey(key) {
    if (!key) return;
    state.activeKey = key;
    state.undoStack = [];
    state.redoStack = [];
    state.remoteUpdateAvailable = false;
    initialStateForActive();
    renderEditor();
    renderProjectList();
    updateWordCount();
    updateBadges();
    persistSoon();
    if (isKbKey(key)) {
      const docId = keyDocId(key);
      const meta = state.docs.find((d) => d.id === docId);
      const draft = state.drafts[key];
      const cache = state.remote[docId];
      if (meta && !cache && !draft) {
        try {
          state.kbState = 'polling';
          renderKbStatus();
          await loadRemoteForDoc(meta, false, { manual: false });
          state.kbState = 'ok';
          state.lastPollAt = new Date();
        } catch (err) {
          state.kbState = (err.status === 403 || err.status === 429) ? 'rate' : 'error';
          state.kbMessage = err.message || '读取知识库失败';
          if (err.status === 403 || err.status === 429) state.backoffUntil = Date.now() + BACKOFF_MS;
          renderKbStatus();
          showToast('读取知识库文档失败：' + state.kbMessage);
        }
      } else if (meta && cache && !draft) {
        state.remoteUpdateAvailable = false;
        updateBadges();
      }
    }
  }

  async function pollKnowledgeBase(force, manual) {
    if (state.pollBusy) return;
    if (!String(state.settings.apiKey || '').trim() || !String(state.settings.datasetId || '').trim() || !kbBase()) {
      state.kbState = 'config';
      renderKbStatus();
      renderProjectList();
      return;
    }
    if (Date.now() < state.backoffUntil) {
      renderKbStatus();
      if (manual) showToast('知识库限流中，请稍后再试');
      return;
    }
    state.pollBusy = true;
    if (manual || !state.lastPollAt) {
      state.kbState = 'polling';
      renderKbStatus();
    }
    try {
      const docs = await fetchDocsList();
      state.docs = docs;
      state.lastPollAt = new Date();
      state.kbState = 'ok';
      state.kbMessage = '';
      if (!state.activeKey) {
        if (docs.length) {
          state.activeKey = kbKey(docs[0].id);
          initialStateForActive();
        } else if (state.localProjects.length) {
          state.activeKey = localKey(state.localProjects[0].id);
          initialStateForActive();
        }
      }
      if (isKbKey(state.activeKey)) {
        const docId = keyDocId(state.activeKey);
        const meta = docs.find((d) => d.id === docId);
        if (meta) {
          const cache = state.remote[docId];
          if (force || !cache || cache.signature !== meta.signature) {
            await loadRemoteForDoc(meta, true, { manual: Boolean(manual) });
          }
        } else {
          state.kbState = 'error';
          state.kbMessage = '当前文档不在知识库列表中（可能已被删除）';
        }
      }
      renderProjectList();
      renderKbStatus();
      updateBadges();
      updateWordCount();
      if (manual && state.kbState === 'ok') showToast('已检查知识库');
    } catch (err) {
      const status = err && err.status;
      if (status === 403 || status === 429) {
        state.kbState = 'rate';
        state.kbMessage = err.message || '知识库请求限流';
        state.backoffUntil = Date.now() + BACKOFF_MS;
      } else {
        state.kbState = 'error';
        state.kbMessage = err && err.message ? err.message : String(err);
      }
      renderKbStatus();
      renderProjectList();
      if (manual) showToast('刷新知识库失败：' + state.kbMessage);
    } finally {
      state.pollBusy = false;
    }
  }

  function isKbActive() { return isKbKey(state.activeKey); }
  function activeKbMeta() {
    if (!isKbActive()) return null;
    const docId = keyDocId(state.activeKey);
    return state.docs.find((d) => d.id === docId) || null;
  }
  function activeLocalProject() {
    if (!state.activeKey || isKbActive()) return null;
    const id = keyLocalId(state.activeKey);
    return state.localProjects.find((p) => p.id === id) || null;
  }

  function markActiveEdited() {
    if (!state.activeKey) return;
    if (isKbActive()) {
      const key = state.activeKey;
      const docId = keyDocId(key);
      const cache = state.remote[docId];
      let draft = state.drafts[key];
      if (!draft) {
        draft = {
          key: key,
          docId: docId,
          title: state.activeTitle,
          blocks: cloneBlocks(state.activeBlocks),
          dirty: false,
          submitted: false,
          baseSignature: cache ? cache.signature : '',
          baseFountain: cache ? blocksToFountain(cache.title, cache.blocks) : '',
          updated_at: nowIso()
        };
        state.drafts[key] = draft;
      }
      draft.title = state.activeTitle;
      draft.blocks = cloneBlocks(state.activeBlocks);
      draft.dirty = true;
      draft.submitted = false;
      draft.updated_at = nowIso();
      if (!draft.baseSignature && cache) draft.baseSignature = cache.signature;
      if (!draft.baseFountain && cache) draft.baseFountain = blocksToFountain(cache.title, cache.blocks);
      state.localDirty = true;
      state.localSubmitted = false;
      state.remoteUpdateAvailable = Boolean(cache && draft.baseSignature && cache.signature !== draft.baseSignature);
    } else {
      const project = activeLocalProject();
      if (!project) return;
      project.title = state.activeTitle;
      project.blocks = cloneBlocks(state.activeBlocks);
      project.updated_at = nowIso();
      project.submitted = false;
      state.localDirty = true;
      state.localSubmitted = false;
    }
    persistSoon();
    updateWordCount();
    updateBadges();
    renderProjectList();
  }

  function updateWordCount() {
    const text = (state.activeBlocks || []).map((b) => b.text || '').join('');
    el.wordCount.textContent = text.replace(/\s/g, '').length + ' 字';
  }

  function renderLocalNote() {
    el.localNote.replaceChildren();
    const span = document.createElement('span');
    let text = '';
    if (state.agentError) {
      text = 'Agent 自动处理失败：' + String(state.agentError).slice(0, 160);
    } else if (!state.activeKey) {
      text = '未选择剧本';
    } else if (!isKbActive()) {
      text = state.localSubmitted ? '已提交给 Agent' : '本地草稿';
    } else {
      const draft = state.drafts[state.activeKey];
      if (state.remoteUpdateAvailable) text = '知识库有更新，本地有未提交修改';
      else if (draft && draft.submitted) text = state.agentRunning ? 'Agent 正在处理提交' : '已提交给 Agent';
      else if (draft && draft.dirty) text = '本地修改未提交';
      else text = '已同步自知识库';
    }
    span.textContent = text + ' · ';
    el.localNote.appendChild(span);
    const link = document.createElement('a');
    link.className = 'link-btn';
    const dsId = String(state.settings.datasetId || '').trim();
    link.href = dsId ? ('https://cloud.dify.ai/datasets/' + encodeURIComponent(dsId) + '/documents') : 'https://cloud.dify.ai/datasets';
    link.target = '_blank';
    link.rel = 'noopener';
    link.textContent = '打开 Dify 剧本库';
    el.localNote.appendChild(link);
  }

  function updateBadges() {
    if (el.agentBubble) {
      el.agentBubble.classList.toggle('running', !!state.agentRunning);
      el.agentBubble.classList.toggle('error', !!state.agentError);
      el.agentBubble.title = state.agentError
        ? ('剧本智能体：' + state.agentError)
        : (state.agentRunning ? '剧本智能体：正在处理…' : '打开剧本智能体');
    }
    let badge = '未载入';
    if (state.activeKey) {
      if (!isKbActive()) {
        badge = state.localSubmitted ? '已提交 Agent' : '本地草稿';
      } else {
        const draft = state.drafts[state.activeKey];
        if (draft && draft.submitted) badge = '已提交 Agent';
        else if (state.remoteUpdateAvailable) badge = '知识库有更新';
        else if (draft && draft.dirty) badge = '本地修改未提交';
        else badge = '已载入知识库';
      }
    }
    el.docBadge.textContent = badge;
    el.docBadge.classList.toggle('saving', badge === '本地修改未提交' || badge === '知识库有更新');
    const kbDraft = isKbActive() ? state.drafts[state.activeKey] : null;
    const localProject = !isKbActive() ? activeLocalProject() : null;
    if (localProject) {
      el.loadRemoteBtn.classList.remove('hidden');
      el.loadRemoteBtn.textContent = '删除本地草稿';
    } else if (isKbActive() && (state.remoteUpdateAvailable || (kbDraft && kbDraft.dirty && !kbDraft.submitted))) {
      el.loadRemoteBtn.classList.remove('hidden');
      el.loadRemoteBtn.textContent = state.remoteUpdateAvailable ? '载入知识库最新' : '放弃本地修改';
    } else {
      el.loadRemoteBtn.classList.add('hidden');
    }
    el.submitBtn.disabled = !state.activeKey;
    el.refreshBtn.disabled = false;
    el.fountainBtn.disabled = !state.activeKey;
    el.exportBtn.disabled = !state.activeKey;
    el.projectTitle.disabled = !state.activeKey;
    renderLocalNote();
    renderKbStatus();
  }

  function setActiveBlock(blockId) {
    state.activeBlockId = blockId;
    Array.from(el.editor.querySelectorAll('.block')).forEach((node) => {
      node.classList.toggle('active', node.dataset.id === blockId);
    });
    const block = state.activeBlocks.find((b) => b.id === blockId);
    if (block) el.blockTypeSelect.value = block.type;
  }

  function renderEditor() {
    el.editor.replaceChildren();
    const paper = document.createElement('div');
    paper.className = 'paper';
    if (!state.activeKey) {
      const empty = document.createElement('div');
      empty.className = 'diff-empty';
      empty.style.padding = '48px 0';
      empty.style.textAlign = 'center';
      empty.textContent = state.kbState === 'polling' ? '正在读取知识库剧本…' : '尚未加载知识库。请点击右上角「刷新知识库」，或点击左侧「新建本地草稿」。';
      paper.appendChild(empty);
      el.editor.appendChild(paper);
      return;
    }
    if (!state.activeBlocks.length) {
      const empty = document.createElement('div');
      empty.className = 'diff-empty';
      empty.style.padding = '48px 0';
      empty.style.textAlign = 'center';
      empty.textContent = isKbActive() ? (state.kbState === 'polling' ? '正在从知识库载入剧本…' : '该文档暂无内容，或请点击右上角「刷新知识库」重新加载。') : '当前草稿暂无内容，点击上方「插入块」开始写作。';
      paper.appendChild(empty);
      el.editor.appendChild(paper);
      updateWordCount();
      return;
    }
    if (!state.activeBlocks.some((b) => b.id === state.activeBlockId)) {
      state.activeBlockId = state.activeBlocks[0].id;
    }
    state.activeBlocks.forEach((block) => {
      const node = document.createElement('div');
      node.className = 'block ' + block.type + (block.id === state.activeBlockId ? ' active' : '');
      node.dataset.id = block.id;

      const tools = document.createElement('div');
      tools.className = 'block-tools';
      const idTag = document.createElement('span');
      idTag.className = 'block-id';
      idTag.textContent = block.id.slice(0, 16);
      const typeTag = document.createElement('span');
      typeTag.className = 'block-type-tag';
      typeTag.textContent = TYPE_LABEL[block.type] || block.type;
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'block-del';
      del.textContent = '删除';
      del.addEventListener('click', (event) => {
        event.stopPropagation();
        deleteBlock(block.id);
      });
      tools.appendChild(idTag);
      tools.appendChild(typeTag);
      tools.appendChild(del);
      node.appendChild(tools);

      const body = document.createElement('div');
      body.className = 'block-body';
      body.contentEditable = 'true';
      body.spellcheck = false;
      body.textContent = block.text || '';
      body.addEventListener('focus', () => setActiveBlock(block.id));
      body.addEventListener('input', () => {
        block.text = (body.innerText || body.textContent || '').replace(/\u00a0/g, ' ');
        markActiveEdited();
      });

      if (block.type === 'dialogue') {
        const row = document.createElement('div');
        row.className = 'dialogue-row';
        const speaker = document.createElement('input');
        speaker.className = 'speaker-input';
        speaker.type = 'text';
        speaker.placeholder = '角色名';
        speaker.value = block.speaker || '';
        speaker.addEventListener('focus', () => setActiveBlock(block.id));
        speaker.addEventListener('input', () => {
          block.speaker = speaker.value;
          markActiveEdited();
        });
        const colon = document.createElement('span');
        colon.className = 'speech-prefix';
        colon.textContent = '：';
        row.appendChild(speaker);
        row.appendChild(colon);
        row.appendChild(body);
        node.appendChild(row);
      } else {
        node.appendChild(body);
      }
      node.addEventListener('click', () => setActiveBlock(block.id));
      paper.appendChild(node);
    });
    el.editor.appendChild(paper);
    const active = state.activeBlocks.find((b) => b.id === state.activeBlockId);
    if (active) el.blockTypeSelect.value = active.type;
  }

  function pushUndo() {
    state.undoStack.push({ blocks: cloneBlocks(state.activeBlocks), activeBlockId: state.activeBlockId });
    if (state.undoStack.length > 50) state.undoStack.shift();
    state.redoStack = [];
  }
  function undo() {
    const prev = state.undoStack.pop();
    if (!prev) return;
    state.redoStack.push({ blocks: cloneBlocks(state.activeBlocks), activeBlockId: state.activeBlockId });
    state.activeBlocks = prev.blocks;
    state.activeBlockId = prev.activeBlockId;
    renderEditor();
    markActiveEdited();
  }
  function redo() {
    const next = state.redoStack.pop();
    if (!next) return;
    state.undoStack.push({ blocks: cloneBlocks(state.activeBlocks), activeBlockId: state.activeBlockId });
    state.activeBlocks = next.blocks;
    state.activeBlockId = next.activeBlockId;
    renderEditor();
    markActiveEdited();
  }
  function addBlockAfterActive() {
    if (!state.activeKey) return;
    const type = el.blockTypeSelect.value || 'action';
    const block = { id: newId('b'), type: type, speaker: type === 'dialogue' ? '角色' : '', text: '' };
    pushUndo();
    const index = state.activeBlocks.findIndex((b) => b.id === state.activeBlockId);
    if (index < 0) state.activeBlocks.push(block);
    else state.activeBlocks.splice(index + 1, 0, block);
    state.activeBlockId = block.id;
    renderEditor();
    markActiveEdited();
    const body = el.editor.querySelector('.block[data-id="' + block.id + '"] .block-body');
    if (body) {
      body.focus();
      const range = document.createRange();
      range.selectNodeContents(body);
      range.collapse(false);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
    }
  }
  function deleteBlock(blockId) {
    const index = state.activeBlocks.findIndex((b) => b.id === blockId);
    if (index < 0) return;
    pushUndo();
    state.activeBlocks.splice(index, 1);
    state.activeBlockId = state.activeBlocks[Math.max(0, index - 1)] ? state.activeBlocks[Math.max(0, index - 1)].id : null;
    renderEditor();
    markActiveEdited();
  }
  function changeBlockType() {
    const block = state.activeBlocks.find((b) => b.id === state.activeBlockId);
    if (!block) return;
    const nextType = el.blockTypeSelect.value;
    if (block.type === nextType) return;
    pushUndo();
    block.type = nextType;
    if (nextType === 'dialogue' && !block.speaker) block.speaker = '角色';
    if (nextType !== 'dialogue') block.speaker = '';
    renderEditor();
    markActiveEdited();
  }

  function renderAll() {
    initialStateForActive();
    renderEditor();
    renderProjectList();
    updateWordCount();
    updateBadges();
  }

  function openNewLocalModal() {
    el.newLocalTitleInput.value = '';
    el.newLocalModal.classList.remove('hidden');
    setTimeout(() => el.newLocalTitleInput.focus(), 40);
  }
  function closeNewLocalModal() { el.newLocalModal.classList.add('hidden'); }
  function confirmNewLocal() {
    const title = el.newLocalTitleInput.value.trim();
    if (!title) { showToast('请输入剧本标题'); return; }
    const project = {
      id: newId('local'),
      title: title,
      blocks: [{ id: newId('b'), type: 'action', speaker: '', text: '' }],
      submitted: false,
      updated_at: nowIso()
    };
    state.localProjects.unshift(project);
    closeNewLocalModal();
    state.activeKey = localKey(project.id);
    state.undoStack = [];
    state.redoStack = [];
    initialStateForActive();
    renderEditor();
    renderProjectList();
    updateWordCount();
    updateBadges();
    persistNow();
    showToast('已创建本地草稿，修改不会自动写回知识库');
  }

  function currentSubmitTarget() {
    if (!state.activeKey) return null;
    if (isKbActive()) {
      const meta = activeKbMeta();
      return {
        doc_id: keyDocId(state.activeKey),
        doc_title: meta ? meta.name : state.activeTitle,
        title: state.activeTitle
      };
    }
    return { doc_id: '', doc_title: '', title: state.activeTitle };
  }

  function openSubmitModal() {
    if (!state.activeKey) { showToast('请先选择或新建剧本'); return; }
    const target = currentSubmitTarget();
    el.submitTarget.replaceChildren();
    const strong = document.createElement('strong');
    strong.textContent = '提交目标：';
    el.submitTarget.appendChild(strong);
    const span = document.createElement('span');
    span.textContent = target.doc_title || target.title;
    el.submitTarget.appendChild(span);
    const idInfo = document.createElement('span');
    idInfo.textContent = target.doc_id ? '（知识库文档 ID：' + target.doc_id + '）' : '（本地草稿，尚未关联知识库文档）';
    el.submitTarget.appendChild(idInfo);
    el.submitInstruction.value = '';
    el.submitPreview.value = blocksToFountain(state.activeTitle, state.activeBlocks);
    el.submitModal.classList.remove('hidden');
    setTimeout(() => el.submitInstruction.focus(), 40);
  }
  function closeSubmitModal() { el.submitModal.classList.add('hidden'); }

  async function confirmSubmit() {
    if (!state.activeKey) return;
    const target = currentSubmitTarget();
    const fountain = blocksToFountain(state.activeTitle, state.activeBlocks);
    const instruction = el.submitInstruction.value.trim();
    const targetDocTitle = target && target.doc_title ? String(target.doc_title).trim() : '';
    const fallbackTitle = normalizeTitle(state.activeTitle || '未命名剧本');
    const displayTarget = targetDocTitle
      ? (targetDocTitle.includes('《') ? targetDocTitle : '《' + targetDocTitle + '》')
      : '《' + fallbackTitle + '》';
    const userInstruction = instruction || '请先通读当前稿，按你的专业判断处理，并告诉我需要确认的地方。';
    const kbDocId = isKbActive() ? keyDocId(state.activeKey) : '';
    const kbDraft = isKbActive() ? state.drafts[state.activeKey] : null;
    const kbCache = isKbActive() ? state.remote[kbDocId] : null;
    const baseFountain = isKbActive()
      ? ((kbDraft && kbDraft.baseFountain) || (kbCache ? blocksToFountain(kbCache.title, kbCache.blocks) : ''))
      : '';
    const diffText = isKbActive() && baseFountain ? buildUnifiedDiff(baseFountain, fountain) : '';
    const queryLines = [
      (diffText ? '我刚在静态剧本页修改了一版' : '我刚在静态剧本页提交了一版') + displayTarget + '的稿子，请按我写的说明处理；有需要确认的地方直接问我。',
      '',
      '我的说明：' + userInstruction
    ];
    if (diffText) {
      queryLines.push('', '本次修改对比（--- 知识库基准稿，+++ 本地修改稿）：', '```diff', diffText, '```', '', '请先读取知识库当前稿核对基准；若基准一致，请按上述修改处理；若基准不一致，请先告诉我再决定如何合并。');
    } else if (!isKbActive()) {
      queryLines.push('', '当前提交稿（本地新建草稿）：', fountain.trim());
    } else {
      queryLines.push('', '当前稿与知识库里的最新版本一致，请直接读取知识库中的当前稿处理。');
    }
    const naturalQuery = queryLines.join('\n');
    el.submitConfirm.disabled = true;
    try {
      if (isKbActive()) {
        const key = state.activeKey;
        let draft = state.drafts[key];
        if (!draft) {
          draft = {
            key: key,
            docId: kbDocId,
            baseSignature: (state.remote[kbDocId] || {}).signature || '',
            baseFountain: kbCache ? blocksToFountain(kbCache.title, kbCache.blocks) : ''
          };
          state.drafts[key] = draft;
        }
        draft.title = state.activeTitle;
        draft.blocks = cloneBlocks(state.activeBlocks);
        draft.dirty = false;
        draft.submitted = true;
        draft.submitted_at = nowIso();
        state.localDirty = false;
        state.localSubmitted = true;
        state.remoteUpdateAvailable = false;
      } else {
        const project = activeLocalProject();
        if (project) {
          project.title = state.activeTitle;
          project.blocks = cloneBlocks(state.activeBlocks);
          project.submitted = true;
          project.submitted_at = nowIso();
          project.updated_at = nowIso();
        }
        state.localSubmitted = true;
      }
      persistNow();
      updateBadges();
      renderProjectList();
      closeSubmitModal();
      state.agentError = '';
      updateBadges();
      showToast('正在把提交内容发送给 Agent…');
      setAgentWindowStatus('正在启动对话…');
      sendAgentMessage(naturalQuery, { newConversation: true }).then((ok) => {
        if (ok) showToast('Agent 已收到提交并回复。');
      }).catch(() => {});
    } catch (err) {
      showToast('提交失败：' + (err && err.message ? err.message : String(err)));
    } finally {
      el.submitConfirm.disabled = false;
    }
  }

  function getEmbedApiConfig() {
    const cfg = window.difyChatbotConfig || {};
    const token = String(cfg.token || '').trim();
    const baseUrl = String(cfg.baseUrl || 'https://udify.app').trim();
    if (!token || !/^https?:\/\//i.test(baseUrl)) return null;
    try {
      return { token: token, apiBase: new URL(baseUrl).origin + '/api' };
    } catch (_) {
      return null;
    }
  }

  function defaultAgentWinSize() {
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 800;
    const width = Math.max(320, Math.min(430, vw - 24));
    const height = Math.max(460, Math.min(640, vh - 120));
    return {
      left: Math.max(10, vw - width - 20),
      top: Math.max(10, vh - height - 92),
      width: width,
      height: height,
      maximized: false
    };
  }

  function loadAgentWindowPrefs() {
    const fallback = defaultAgentWinSize();
    try {
      const raw = localStorage.getItem(AGENT_WIN_KEY);
      if (raw) {
        const saved = JSON.parse(raw);
        if (saved && typeof saved === 'object') {
          state.agentWin = {
            left: Number.isFinite(Number(saved.left)) ? Number(saved.left) : fallback.left,
            top: Number.isFinite(Number(saved.top)) ? Number(saved.top) : fallback.top,
            width: Number.isFinite(Number(saved.width)) ? Number(saved.width) : fallback.width,
            height: Number.isFinite(Number(saved.height)) ? Number(saved.height) : fallback.height,
            maximized: !!saved.maximized
          };
          return;
        }
      }
    } catch (_) {}
    state.agentWin = fallback;
  }

  function saveAgentWindowPrefs() {
    try { localStorage.setItem(AGENT_WIN_KEY, JSON.stringify(state.agentWin)); } catch (_) {}
  }

  function clampAgentWindowGeometry() {
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 800;
    const margin = 8;
    const maxW = Math.max(320, vw - margin * 2);
    const maxH = Math.max(420, vh - margin * 2);
    const w = Math.min(Math.max(320, Number(state.agentWin.width) || 420), maxW);
    const h = Math.min(Math.max(420, Number(state.agentWin.height) || 620), maxH);
    const left = Math.min(Math.max(margin, Number(state.agentWin.left) || margin), Math.max(margin, vw - w - margin));
    const top = Math.min(Math.max(margin, Number(state.agentWin.top) || margin), Math.max(margin, vh - h - margin));
    state.agentWin.width = Math.round(w);
    state.agentWin.height = Math.round(h);
    state.agentWin.left = Math.round(left);
    state.agentWin.top = Math.round(top);
  }

  function applyAgentWindowGeometry() {
    if (!el.agentWindow) return;
    const mobile = (window.innerWidth || 1280) <= 640;
    const maximized = !!state.agentWin.maximized;
    el.agentWindow.classList.toggle('maximized', maximized);
    if (mobile || maximized) {
      el.agentWindow.style.left = '';
      el.agentWindow.style.top = '';
      el.agentWindow.style.width = '';
      el.agentWindow.style.height = '';
    } else {
      clampAgentWindowGeometry();
      el.agentWindow.style.left = state.agentWin.left + 'px';
      el.agentWindow.style.top = state.agentWin.top + 'px';
      el.agentWindow.style.width = state.agentWin.width + 'px';
      el.agentWindow.style.height = state.agentWin.height + 'px';
    }
    if (el.agentMaxBtn) {
      el.agentMaxBtn.textContent = maximized ? '❐' : '□';
      el.agentMaxBtn.title = maximized ? '还原窗口' : '最大化（铺满整个浏览器窗口）';
    }
  }

  function setAgentWindowStatus(text, isError) {
    if (!el.agentWindowStatus) return;
    const msg = String(text || '就绪');
    el.agentWindowStatus.textContent = msg;
    el.agentWindowStatus.title = msg;
    el.agentWindowStatus.classList.toggle('error', !!isError);
  }

  function showAgentWindow() {
    if (!el.agentWindow) return;
    applyAgentWindowGeometry();
    el.agentWindow.classList.remove('hidden');
    if (el.agentBubble) el.agentBubble.classList.add('open');
    if (el.agentWindowStatus && !el.agentWindowStatus.textContent) setAgentWindowStatus('正在连接…');
  }

  function hideAgentWindow() {
    if (!el.agentWindow) return;
    el.agentWindow.classList.add('hidden');
    if (el.agentBubble) el.agentBubble.classList.remove('open');
  }

  function toggleAgentMaximize() {
    state.agentWin.maximized = !state.agentWin.maximized;
    applyAgentWindowGeometry();
    saveAgentWindowPrefs();
  }

  function agentScrollToBottom() {
    if (!el.agentMessages) return;
    requestAnimationFrame(() => { el.agentMessages.scrollTop = el.agentMessages.scrollHeight; });
  }

  function agentShowEmpty(subText) {
    if (!el.agentMessages) return;
    el.agentMessages.replaceChildren();
    const empty = document.createElement('div');
    empty.className = 'agent-chat-empty';
    const icon = document.createElement('div');
    icon.className = 'agent-chat-empty-icon';
    icon.textContent = '🎬';
    const title = document.createElement('div');
    title.className = 'agent-chat-empty-title';
    title.textContent = '剧本智能体';
    const sub = document.createElement('div');
    sub.className = 'agent-chat-empty-sub';
    sub.textContent = subText || '可以直接发消息，或在静态页点击「提交给 Agent」自动启动对话。';
    empty.appendChild(icon);
    empty.appendChild(title);
    empty.appendChild(sub);
    el.agentMessages.appendChild(empty);
  }

  function agentLeaveEmpty() {
    if (!el.agentMessages) return;
    const empty = el.agentMessages.querySelector('.agent-chat-empty');
    if (empty) empty.remove();
  }

  function agentAppendMessage(role, text) {
    if (!el.agentMessages) return { wrap: document.createElement('div'), bubble: document.createElement('div') };
    agentLeaveEmpty();
    const wrap = document.createElement('div');
    wrap.className = 'agent-msg ' + role;
    const bubble = document.createElement('div');
    bubble.className = 'agent-msg-bubble';
    if (role === 'assistant') bubble.innerHTML = renderMarkdown(text || '');
    else bubble.textContent = text || '';
    wrap.appendChild(bubble);
    el.agentMessages.appendChild(wrap);
    agentScrollToBottom();
    return { wrap: wrap, bubble: bubble };
  }

  function escMarkdownHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }
  function mdSafeUrl(value) {
    const raw = String(value || '').trim().replace(/&amp;/g, '&');
    return /^(https?:\/\/|mailto:)/i.test(raw) ? raw : '#';
  }
  function mdInline(value) {
    const Q = String.fromCharCode(39);
    const stash = [];
    const hold = (html) => { stash.push(html); return '@@M' + (stash.length - 1) + '@@'; };
    let s = escMarkdownHtml(value);
    s = s.replace(/`([^`\n]+)`/g, (m, code) => hold('<code>' + code + '</code>'));
    s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (m, alt, url) => {
      const safe = mdSafeUrl(url);
      return safe === '#' ? alt : hold('<img src=' + Q + escMarkdownHtml(safe) + Q + ' alt=' + Q + escMarkdownHtml(alt) + Q + ' loading=' + Q + 'lazy' + Q + '>');
    });
    s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (m, label, url) => {
      const safe = mdSafeUrl(url);
      return safe === '#' ? label : hold('<a href=' + Q + escMarkdownHtml(safe) + Q + ' target=' + Q + '_blank' + Q + ' rel=' + Q + 'noopener noreferrer' + Q + '>' + label + '</a>');
    });
    s = s.replace(/\*\*([^*\n]+)\*\*/g, (m, t) => '<strong>' + t + '</strong>');
    s = s.replace(/__([^_\n]+)__/g, (m, t) => '<strong>' + t + '</strong>');
    s = s.replace(/~~([^~\n]+)~~/g, (m, t) => '<del>' + t + '</del>');
    s = s.replace(/\*([^*\n]+)\*/g, (m, t) => '<em>' + t + '</em>');
    s = s.replace(/(^|[^\w])_([^_\n]+)_(?=[^\w]|$)/g, (m, pre, t) => pre + '<em>' + t + '</em>');
    s = s.replace(/@@M(\d+)@@/g, (m, idx) => stash[Number(idx)] || '');
    return s;
  }

  function renderMarkdown(raw) {
    const Q = String.fromCharCode(39);
    const text = String(raw == null ? '' : raw).replace(/\r\n?/g, '\n');
    const lines = text.split('\n');
    const out = [];
    let i = 0;
    const splitRow = (row) => row.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((cell) => cell.trim());
    while (i < lines.length) {
      const line = lines[i];
      const fence = line.match(/^\s*(```|~~~)\s*([\w+-]*)\s*$/);
      if (fence) {
        const marker = fence[1];
        const lang = fence[2] || '';
        const code = [];
        i++;
        while (i < lines.length && lines[i].trim().indexOf(marker) !== 0) { code.push(lines[i]); i++; }
        if (i < lines.length) i++;
        out.push('<pre><code' + (lang ? ' class=' + Q + 'language-' + escMarkdownHtml(lang) + Q : '') + '>' + escMarkdownHtml(code.join('\n')) + '</code></pre>');
        continue;
      }
      if (!line.trim()) { i++; continue; }
      const heading = line.match(/^(#{1,6})\s+(.*)$/);
      if (heading) {
        const level = heading[1].length;
        out.push('<h' + level + '>' + mdInline(heading[2]) + '</h' + level + '>');
        i++;
        continue;
      }
      if (/^\s*(?:---+|\*\*\*+|___+)\s*$/.test(line)) { out.push('<hr>'); i++; continue; }
      if (line.indexOf('|') >= 0 && i + 1 < lines.length && /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(lines[i + 1])) {
        const header = splitRow(line);
        i += 2;
        const rows = [];
        while (i < lines.length && lines[i].indexOf('|') >= 0 && lines[i].trim()) { rows.push(splitRow(lines[i])); i++; }
        let table = '<table><thead><tr>' + header.map((cell) => '<th>' + mdInline(cell) + '</th>').join('') + '</tr></thead><tbody>';
        rows.forEach((row) => {
          table += '<tr>' + header.map((_, idx) => '<td>' + mdInline(row[idx] || '') + '</td>').join('') + '</tr>';
        });
        table += '</tbody></table>';
        out.push(table);
        continue;
      }
      if (/^\s*>\s?/.test(line)) {
        const bq = [];
        while (i < lines.length && /^\s*>\s?/.test(lines[i])) { bq.push(lines[i].replace(/^\s*>\s?/, '')); i++; }
        out.push('<blockquote>' + renderMarkdown(bq.join('\n')) + '</blockquote>');
        continue;
      }
      if (/^\s*([-*+]|\d+\.)\s+/.test(line)) {
        const ordered = /^\s*\d+\./.test(line);
        const items = [];
        while (i < lines.length) {
          const lm = lines[i].match(/^\s*([-*+]|\d+\.)\s+(.*)$/);
          if (!lm || /^\s*\d+\./.test(lines[i]) !== ordered) break;
          let item = lm[2];
          i++;
          while (i < lines.length && lines[i].trim() && !/^\s*([-*+]|\d+\.)\s+/.test(lines[i]) && !/^(#{1,6})\s+/.test(lines[i]) && !/^\s*>/.test(lines[i])) {
            item += '<br>' + lines[i].trim();
            i++;
          }
          const task = item.match(/^\[( |x|X)\]\s+(.*)$/);
          if (task) item = '<input type=' + Q + 'checkbox' + Q + ' disabled' + (task[1].toLowerCase() === 'x' ? ' checked' : '') + '> ' + mdInline(task[2]);
          else item = mdInline(item);
          items.push('<li>' + item + '</li>');
        }
        out.push((ordered ? '<ol>' : '<ul>') + items.join('') + (ordered ? '</ol>' : '</ul>'));
        continue;
      }
      const para = [];
      while (i < lines.length && lines[i].trim() && !/^\s*(```|~~~)/.test(lines[i]) && !/^(#{1,6})\s+/.test(lines[i]) && !/^\s*>/.test(lines[i]) && !/^\s*([-*+]|\d+\.)\s+/.test(lines[i]) && !/^\s*(?:---+|\*\*\*+|___+)\s*$/.test(lines[i])) {
        para.push(lines[i]);
        i++;
      }
      if (para.length) out.push('<p>' + para.map((part) => mdInline(part)).join('<br>') + '</p>');
      else { out.push('<p>' + mdInline(line) + '</p>'); i++; }
    }
    return out.join('');
  }

  function resizeAgentInput() {
    if (!el.agentInput) return;
    el.agentInput.style.height = 'auto';
    el.agentInput.style.height = Math.min(120, Math.max(38, el.agentInput.scrollHeight)) + 'px';
  }

  async function ensureAgentPassport(force) {
    const app = getEmbedApiConfig();
    if (!app) throw new Error('未找到 Dify Agent 配置');
    if (!force && state.agentPassport) return { app: app, passport: state.agentPassport };
    const endUserId = state.settings.endUserId || window.__SCREENPLAY_END_USER_ID__ || newId('web');
    state.settings.endUserId = endUserId;
    const res = await fetch(app.apiBase + '/passport?user_id=' + encodeURIComponent(endUserId), {
      headers: { 'X-App-Code': app.token },
      cache: 'no-store'
    });
    if (!res.ok) {
      let detail = '';
      try { detail = (await res.json()).message || ''; } catch (_) {}
      throw new Error('获取 Agent 访问凭证失败 HTTP ' + res.status + (detail ? '：' + detail : ''));
    }
    const data = await res.json();
    if (!data || !data.access_token) throw new Error('Agent WebApp 未返回访问凭证');
    state.agentPassport = data.access_token;
    return { app: app, passport: state.agentPassport };
  }

  async function loadAgentHistory() {
    const conversationId = String(state.settings.agentConversationId || '').trim();
    if (!conversationId) {
      agentShowEmpty();
      return;
    }
    agentShowEmpty('正在加载历史对话…');
    try {
      const session = await ensureAgentPassport();
      const res = await fetch(
        session.app.apiBase + '/messages?conversation_id=' + encodeURIComponent(conversationId) + '&limit=50',
        {
          headers: { 'X-App-Code': session.app.token, 'X-App-Passport': session.passport },
          cache: 'no-store'
        }
      );
      if (res.status === 404 && state.settings.agentConversationId) {
        state.settings.agentConversationId = '';
        persistNow();
        agentShowEmpty();
        return;
      }
      if (!res.ok) {
        agentShowEmpty('历史对话加载失败（HTTP ' + res.status + '），仍可直接发消息。');
        return;
      }
      const data = await res.json();
      const items = data && Array.isArray(data.data) ? data.data : [];
      if (!items.length) {
        agentShowEmpty();
        return;
      }
      el.agentMessages.replaceChildren();
      items.forEach((item) => {
        const query = String(item.query || '').trim();
        const answer = String(item.answer || '').trim();
        const error = String(item.error || '').trim();
        if (query) agentAppendMessage('user', query);
        if (answer) agentAppendMessage('assistant', answer);
        else if (error) agentAppendMessage('error', '上次处理出错：' + error);
      });
      if (!el.agentMessages.children.length) agentShowEmpty();
      agentScrollToBottom();
    } catch (err) {
      agentShowEmpty('历史对话加载失败：' + (err && err.message ? err.message : String(err)));
    }
  }

  async function ensureAgentChatInitialized() {
    if (state.agentHistoryLoaded) return;
    state.agentHistoryLoaded = true;
    if (state.settings.agentConversationId) await loadAgentHistory();
    else agentShowEmpty();
  }

  async function sendAgentMessage(text, options) {
    const raw = String(text || '').trim();
    if (!raw || state.agentRunning) return false;
    const opts = options || {};
    showAgentWindow();
    if (opts.newConversation) {
      state.settings.agentConversationId = '';
      persistNow();
      agentShowEmpty();
      state.agentHistoryLoaded = true;
    } else if (!state.agentHistoryLoaded) {
      state.agentHistoryLoaded = true;
    }
    state.agentError = '';
    state.agentRunning = true;
    updateBadges();
    setAgentWindowStatus('正在回复…');
    if (el.agentSendBtn) {
      el.agentSendBtn.disabled = true;
      el.agentSendBtn.textContent = '回复中';
    }
    agentAppendMessage('user', raw);
    const assistantMsg = agentAppendMessage('assistant', '正在思考…');
    assistantMsg.wrap.classList.add('pending');
    let answerText = '';
    let toolText = '';
    let errorMessage = '';
    let usedAgentMessageEvent = false;
    const appendAnswer = (chunk) => {
      if (!chunk) return;
      if (answerText && chunk.startsWith(answerText) && chunk.length > answerText.length) answerText = chunk;
      else answerText += chunk;
      updateAssistantText();
    };
    const updateAssistantText = () => {
      if (answerText) assistantMsg.bubble.innerHTML = renderMarkdown(answerText);
      else if (toolText) assistantMsg.bubble.textContent = '正在调用工具：' + toolText + '…';
      else assistantMsg.bubble.textContent = '正在思考…';
      agentScrollToBottom();
    };
    try {
      const session = await ensureAgentPassport();
      const endUserId = state.settings.endUserId || window.__SCREENPLAY_END_USER_ID__ || '';
      const requestAgentReply = (conversationId) => fetch(session.app.apiBase + '/chat-messages', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-App-Code': session.app.token,
          'X-App-Passport': session.passport
        },
        body: JSON.stringify({
          inputs: {},
          query: raw,
          response_mode: 'streaming',
          conversation_id: conversationId || '',
          user: endUserId
        })
      });
      let res = await requestAgentReply(state.settings.agentConversationId || '');
      if (res.status === 404 && state.settings.agentConversationId) {
        state.settings.agentConversationId = '';
        persistNow();
        res = await requestAgentReply('');
      }
      if (!res.ok) {
        let detail = '';
        try { detail = (await res.json()).message || ''; } catch (_) {}
        throw new Error('启动 Agent 对话失败 HTTP ' + res.status + (detail ? '：' + detail : ''));
      }
      if (!res.body || typeof res.body.getReader !== 'function') throw new Error('Agent 响应不支持流式读取');
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let index;
        while ((index = buffer.indexOf('\n\n')) >= 0) {
          const chunk = buffer.slice(0, index);
          buffer = buffer.slice(index + 2);
          const lines = chunk.split('\n');
          for (let i = 0; i < lines.length; i++) {
            const line = lines[i];
            if (!line.startsWith('data:')) continue;
            const dataText = line.slice(5).trim();
            if (!dataText || dataText === '[DONE]') continue;
            let event;
            try { event = JSON.parse(dataText); } catch (_) { continue; }
            if (event.conversation_id && !state.settings.agentConversationId) {
              state.settings.agentConversationId = event.conversation_id;
              persistNow();
            }
            if (event.event === 'agent_thought' && event.tool) {
              const labels = event.tool_labels || {};
              const info = labels[event.tool];
              toolText = String((info && (info.label || info.name)) || event.tool);
              updateAssistantText();
            }
            if (event.event === 'agent_message' && typeof event.answer === 'string') {
              usedAgentMessageEvent = true;
              appendAnswer(event.answer);
            }
            if (event.event === 'message' && !usedAgentMessageEvent && typeof event.answer === 'string') {
              appendAnswer(event.answer);
            }
            if (event.event === 'message_end' && !answerText && typeof event.answer === 'string') {
              answerText = event.answer;
              updateAssistantText();
            }
            if (event.event === 'error') {
              errorMessage = event.message || 'Agent 执行出错';
            }
          }
        }
      }
    } catch (err) {
      errorMessage = err && err.message ? err.message : String(err);
    }
    assistantMsg.wrap.classList.remove('pending');
    if (errorMessage) {
      state.agentError = errorMessage;
      assistantMsg.wrap.classList.add('error');
      assistantMsg.bubble.textContent = answerText
        ? answerText + '\n\n[出错] ' + errorMessage
        : '连接失败：' + errorMessage;
      setAgentWindowStatus('对话失败', true);
      if (el.agentWindowStatus) el.agentWindowStatus.title = errorMessage;
      showToast('Agent 对话失败：' + errorMessage);
    } else if (!answerText) {
      state.agentError = 'Agent 未返回内容';
      assistantMsg.wrap.classList.add('error');
      assistantMsg.bubble.textContent = 'Agent 未返回内容';
      setAgentWindowStatus('未返回内容', true);
    } else {
      state.agentError = '';
      assistantMsg.bubble.innerHTML = renderMarkdown(answerText);
      setAgentWindowStatus('已就绪');
    }
    state.agentRunning = false;
    updateBadges();
    if (el.agentSendBtn) {
      el.agentSendBtn.disabled = false;
      el.agentSendBtn.textContent = '发送';
    }
    agentScrollToBottom();
    if (el.agentInput && !el.agentWindow.classList.contains('hidden')) el.agentInput.focus();
    return !errorMessage;
  }

  function bindAgentWindowUI() {
    if (!el.agentBubble || !el.agentWindow) return;
    el.agentBubble.addEventListener('click', async () => {
      if (el.agentWindow.classList.contains('hidden')) {
        showAgentWindow();
        try { await ensureAgentChatInitialized(); } catch (_) {}
        setTimeout(() => { if (el.agentInput) el.agentInput.focus(); }, 60);
      } else {
        hideAgentWindow();
      }
    });
    if (el.agentMinBtn) el.agentMinBtn.addEventListener('click', hideAgentWindow);
    if (el.agentCloseBtn) el.agentCloseBtn.addEventListener('click', hideAgentWindow);
    if (el.agentMaxBtn) el.agentMaxBtn.addEventListener('click', toggleAgentMaximize);

    if (el.agentWindowHeader) {
      el.agentWindowHeader.addEventListener('pointerdown', (event) => {
        if (event.button !== 0 || event.target.closest('button')) return;
        if (state.agentWin.maximized || window.innerWidth <= 640) return;
        const rect = el.agentWindow.getBoundingClientRect();
        agentDragState = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, left: rect.left, top: rect.top };
        try { el.agentWindowHeader.setPointerCapture(event.pointerId); } catch (_) {}
        el.agentWindow.classList.add('dragging');
        event.preventDefault();
      });
      el.agentWindowHeader.addEventListener('pointermove', (event) => {
        if (!agentDragState || event.pointerId !== agentDragState.pointerId) return;
        const vw = window.innerWidth;
        const vh = window.innerHeight;
        const w = el.agentWindow.offsetWidth;
        const h = el.agentWindow.offsetHeight;
        const left = Math.max(0, Math.min(vw - w, agentDragState.left + (event.clientX - agentDragState.startX)));
        const top = Math.max(0, Math.min(vh - h, agentDragState.top + (event.clientY - agentDragState.startY)));
        el.agentWindow.style.left = left + 'px';
        el.agentWindow.style.top = top + 'px';
        state.agentWin.left = Math.round(left);
        state.agentWin.top = Math.round(top);
      });
      const endDrag = () => {
        if (!agentDragState) return;
        try { el.agentWindowHeader.releasePointerCapture(agentDragState.pointerId); } catch (_) {}
        agentDragState = null;
        el.agentWindow.classList.remove('dragging');
        saveAgentWindowPrefs();
      };
      el.agentWindowHeader.addEventListener('pointerup', endDrag);
      el.agentWindowHeader.addEventListener('pointercancel', endDrag);
      el.agentWindowHeader.addEventListener('dblclick', (event) => {
        if (event.target.closest('button') || window.innerWidth <= 640) return;
        toggleAgentMaximize();
      });
    }

    (el.agentResizeHandles || []).forEach((handle) => {
      handle.addEventListener('pointerdown', (event) => {
        if (event.button !== 0 || state.agentWin.maximized || window.innerWidth <= 640) return;
        const rect = el.agentWindow.getBoundingClientRect();
        agentResizeState = {
          pointerId: event.pointerId,
          dir: handle.dataset.resize || 'se',
          startX: event.clientX,
          startY: event.clientY,
          left: rect.left,
          top: rect.top,
          right: rect.right,
          bottom: rect.bottom
        };
        try { handle.setPointerCapture(event.pointerId); } catch (_) {}
        el.agentWindow.classList.add('resizing');
        event.preventDefault();
        event.stopPropagation();
      });
      handle.addEventListener('pointermove', (event) => {
        if (!agentResizeState || event.pointerId !== agentResizeState.pointerId) return;
        const dir = agentResizeState.dir;
        const vw = window.innerWidth;
        const vh = window.innerHeight;
        const minW = 320;
        const minH = 420;
        let left = agentResizeState.left;
        let top = agentResizeState.top;
        let right = agentResizeState.right;
        let bottom = agentResizeState.bottom;
        const dx = event.clientX - agentResizeState.startX;
        const dy = event.clientY - agentResizeState.startY;
        if (dir.includes('e')) right = Math.min(vw, Math.max(left + minW, agentResizeState.right + dx));
        if (dir.includes('s')) bottom = Math.min(vh, Math.max(top + minH, agentResizeState.bottom + dy));
        if (dir.includes('w')) left = Math.max(0, Math.min(right - minW, agentResizeState.left + dx));
        if (dir.includes('n')) top = Math.max(0, Math.min(bottom - minH, agentResizeState.top + dy));
        if (right - left < minW) {
          if (dir.includes('w')) left = Math.max(0, right - minW); else right = Math.min(vw, left + minW);
        }
        if (bottom - top < minH) {
          if (dir.includes('n')) top = Math.max(0, bottom - minH); else bottom = Math.min(vh, top + minH);
        }
        el.agentWindow.style.left = left + 'px';
        el.agentWindow.style.top = top + 'px';
        el.agentWindow.style.width = (right - left) + 'px';
        el.agentWindow.style.height = (bottom - top) + 'px';
        state.agentWin.left = Math.round(left);
        state.agentWin.top = Math.round(top);
        state.agentWin.width = Math.round(right - left);
        state.agentWin.height = Math.round(bottom - top);
      });
      const endResize = () => {
        if (!agentResizeState) return;
        try { handle.releasePointerCapture(agentResizeState.pointerId); } catch (_) {}
        agentResizeState = null;
        el.agentWindow.classList.remove('resizing');
        saveAgentWindowPrefs();
      };
      handle.addEventListener('pointerup', endResize);
      handle.addEventListener('pointercancel', endResize);
    });

    window.addEventListener('resize', () => applyAgentWindowGeometry());
    if (el.agentForm) {
      el.agentForm.addEventListener('submit', (event) => {
        event.preventDefault();
        if (state.agentRunning) return;
        const text = el.agentInput ? el.agentInput.value.trim() : '';
        if (!text) return;
        if (el.agentInput) { el.agentInput.value = ''; resizeAgentInput(); }
        sendAgentMessage(text, { newConversation: false }).catch(() => {});
      });
    }
    if (el.agentInput) {
      el.agentInput.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' && !event.shiftKey) {
          event.preventDefault();
          if (state.agentRunning) return;
          if (el.agentForm && typeof el.agentForm.requestSubmit === 'function') el.agentForm.requestSubmit();
          else if (el.agentForm) el.agentForm.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        }
      });
      el.agentInput.addEventListener('input', resizeAgentInput);
    }
    applyAgentWindowGeometry();
  }

  function openFountainModal() {
    if (!state.activeKey) return;
    el.fountainText.value = blocksToFountain(state.activeTitle, state.activeBlocks);
    el.fountainModal.classList.remove('hidden');
  }
  function closeFountainModal() { el.fountainModal.classList.add('hidden'); }
  function applyFountainModal() {
    const text = el.fountainText.value.trim();
    if (!text) { showToast('Fountain 内容不能为空'); return; }
    const parsed = parseFountain(text, state.activeTitle);
    state.activeBlocks = cloneBlocks(parsed.blocks);
    state.activeTitle = parsed.title || state.activeTitle;
    state.activeBlockId = state.activeBlocks[0] ? state.activeBlocks[0].id : null;
    state.undoStack = [];
    state.redoStack = [];
    el.projectTitle.value = state.activeTitle;
    closeFountainModal();
    renderEditor();
    markActiveEdited();
    showToast('已应用 Fountain 源码，修改仍只保存在本地');
  }

  function exportFountain() {
    if (!state.activeKey) return;
    const fountain = blocksToFountain(state.activeTitle, state.activeBlocks);
    downloadFile(safeFileName(state.activeTitle) + '.fountain', fountain, 'text/plain;charset=utf-8');
    showToast('已导出 .fountain 文件');
  }

  async function loadRemoteLatest() {
    if (!isKbActive()) {
      const project = activeLocalProject();
      if (!project) return;
      if (!window.confirm('确定删除本地草稿「' + normalizeTitle(project.title) + '」吗？此操作不可撤销。')) return;
      state.localProjects = state.localProjects.filter((p) => p.id !== project.id);
      if (state.docs.length) {
        state.activeKey = kbKey(state.docs[0].id);
      } else if (state.localProjects.length) {
        state.activeKey = localKey(state.localProjects[0].id);
      } else {
        state.activeKey = null;
      }
      initialStateForActive();
      renderAll();
      persistNow();
      showToast('已删除本地草稿');
      return;
    }
    const docId = keyDocId(state.activeKey);
    const meta = state.docs.find((d) => d.id === docId);
    if (!meta) { showToast('知识库中未找到当前文档'); return; }
    if (!window.confirm('放弃本地未提交的修改，并载入知识库最新版本？')) return;
    delete state.drafts[state.activeKey];
    state.remoteUpdateAvailable = false;
    state.localDirty = false;
    state.localSubmitted = false;
    try {
      state.kbState = 'polling';
      renderKbStatus();
      await loadRemoteForDoc(meta, true, { manual: true });
      state.kbState = 'ok';
      state.lastPollAt = new Date();
      renderAll();
    } catch (err) {
      state.kbState = (err.status === 403 || err.status === 429) ? 'rate' : 'error';
      state.kbMessage = err.message || '读取失败';
      if (err.status === 403 || err.status === 429) state.backoffUntil = Date.now() + BACKOFF_MS;
      renderKbStatus();
      showToast('载入失败：' + state.kbMessage);
    }
  }

  function getConnectionDefaults() {
    return {
      apiBase: String(DEFAULTS.apiBase || 'https://api.dify.ai/v1').trim(),
      datasetId: String(DEFAULTS.datasetId || '').trim(),
      apiKey: String(DEFAULTS.apiKey || '').trim()
    };
  }

  function disarmSettingsReset() {
    state.settingsResetArmed = false;
    if (state.settingsResetTimer) {
      clearTimeout(state.settingsResetTimer);
      state.settingsResetTimer = null;
    }
    if (el.settingsReset) {
      el.settingsReset.textContent = '恢复默认';
      el.settingsReset.classList.remove('armed');
    }
    if (el.settingsResetNote) el.settingsResetNote.classList.add('hidden');
  }

  function armSettingsReset() {
    state.settingsResetArmed = true;
    if (el.settingsReset) {
      el.settingsReset.textContent = '再点一次确认恢复';
      el.settingsReset.classList.add('armed');
    }
    if (el.settingsResetNote) el.settingsResetNote.classList.remove('hidden');
    if (state.settingsResetTimer) clearTimeout(state.settingsResetTimer);
    state.settingsResetTimer = setTimeout(disarmSettingsReset, 5000);
  }

  function handleSettingsReset() {
    if (!state.settingsResetArmed) {
      armSettingsReset();
      return;
    }
    const defs = getConnectionDefaults();
    el.settingApiBase.value = defs.apiBase;
    el.settingDatasetId.value = defs.datasetId;
    el.settingApiKey.value = defs.apiKey;
    disarmSettingsReset();
    showToast('已填入默认连接配置，点击「保存并刷新」生效');
  }

  function openSettingsModal() {
    disarmSettingsReset();
    el.settingApiBase.value = state.settings.apiBase || '';
    el.settingDatasetId.value = state.settings.datasetId || '';
    el.settingApiKey.value = state.settings.apiKey || '';
    el.settingsModal.classList.remove('hidden');
    setTimeout(() => el.settingApiBase.focus(), 40);
  }

  function closeSettingsModal() {
    disarmSettingsReset();
    el.settingsModal.classList.add('hidden');
  }
  async function saveSettingsModal() {
    const apiBase = el.settingApiBase.value.trim().replace(/\/+$/, '');
    const datasetId = el.settingDatasetId.value.trim();
    const apiKey = el.settingApiKey.value.trim();
    if (!apiBase || !/^https?:\/\//i.test(apiBase)) { showToast('Dify API Base 必须以 http(s):// 开头'); return; }
    if (!datasetId) { showToast('请填写 Dataset ID'); return; }
    if (!apiKey) { showToast('请填写 Knowledge API Key'); return; }
    const changedKb = apiBase !== state.settings.apiBase || datasetId !== state.settings.datasetId || apiKey !== state.settings.apiKey;
    state.settings.apiBase = apiBase;
    state.settings.datasetId = datasetId;
    state.settings.apiKey = apiKey;
    if (!state.settings.endUserId) state.settings.endUserId = window.__SCREENPLAY_END_USER_ID__ || newId('web');
    if (changedKb) {
      state.docs = [];
      state.remote = {};
      state.backoffUntil = 0;
      state.kbState = 'idle';
      state.activeKey = null;
    }
    persistNow();
    closeSettingsModal();
    showToast('设置已保存；点击「刷新知识库」手动加载');
  }

  function setLocalSubmitted(flag) {
    state.localSubmitted = Boolean(flag);
    updateBadges();
  }

  function openHelpModal() { el.helpModal.classList.remove('hidden'); }
  function closeHelpModal() { el.helpModal.classList.add('hidden'); }

  function bindEvents() {
    el.newLocalBtn.addEventListener('click', openNewLocalModal);
    el.newLocalCancel.addEventListener('click', closeNewLocalModal);
    el.newLocalCreate.addEventListener('click', confirmNewLocal);
    el.newLocalTitleInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') { event.preventDefault(); confirmNewLocal(); }
      else if (event.key === 'Escape') closeNewLocalModal();
    });
    el.newLocalModal.addEventListener('click', (event) => { if (event.target === el.newLocalModal) closeNewLocalModal(); });

    el.settingsBtn.addEventListener('click', openSettingsModal);
    el.settingsCancel.addEventListener('click', closeSettingsModal);
    el.settingsSave.addEventListener('click', saveSettingsModal);
    if (el.settingsReset) el.settingsReset.addEventListener('click', handleSettingsReset);
    [el.settingApiBase, el.settingDatasetId, el.settingApiKey].forEach((input) => {
      if (input) input.addEventListener('input', () => { if (state.settingsResetArmed) disarmSettingsReset(); });
    });
    el.settingsModal.addEventListener('click', (event) => { if (event.target === el.settingsModal) closeSettingsModal(); });

    el.helpBtn.addEventListener('click', openHelpModal);
    el.helpClose.addEventListener('click', closeHelpModal);
    el.helpModal.addEventListener('click', (event) => { if (event.target === el.helpModal) closeHelpModal(); });

    el.submitBtn.addEventListener('click', openSubmitModal);
    el.submitCancel.addEventListener('click', closeSubmitModal);
    el.submitConfirm.addEventListener('click', confirmSubmit);
    el.submitModal.addEventListener('click', (event) => { if (event.target === el.submitModal) closeSubmitModal(); });

    el.fountainBtn.addEventListener('click', openFountainModal);
    el.fountainCancel.addEventListener('click', closeFountainModal);
    el.fountainApply.addEventListener('click', applyFountainModal);
    el.fountainModal.addEventListener('click', (event) => { if (event.target === el.fountainModal) closeFountainModal(); });

    el.refreshBtn.addEventListener('click', () => pollKnowledgeBase(true, true));
    el.loadRemoteBtn.addEventListener('click', loadRemoteLatest);
    el.exportBtn.addEventListener('click', exportFountain);

    el.projectTitle.addEventListener('input', () => {
      if (!state.activeKey) return;
      state.activeTitle = el.projectTitle.value;
      markActiveEdited();
    });
    el.projectTitle.addEventListener('change', () => renderProjectList());

    el.blockTypeSelect.addEventListener('change', changeBlockType);
    el.addBlockBtn.addEventListener('click', addBlockAfterActive);
    el.deleteBlockBtn.addEventListener('click', () => { if (state.activeBlockId) deleteBlock(state.activeBlockId); });
    el.undoBtn.addEventListener('click', undo);
    el.redoBtn.addEventListener('click', redo);

    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        if (!el.newLocalModal.classList.contains('hidden')) closeNewLocalModal();
        if (!el.settingsModal.classList.contains('hidden')) closeSettingsModal();
        if (!el.helpModal.classList.contains('hidden')) closeHelpModal();
        if (!el.submitModal.classList.contains('hidden')) closeSubmitModal();
        if (!el.fountainModal.classList.contains('hidden')) closeFountainModal();
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        event.preventDefault();
        persistNow();
        showToast('已保存本地工作区');
      }
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) persistNow();
      // 不自动刷新知识库：仅在用户点击「刷新知识库」时读取，避免占用知识库流量/限流额度。
    });
    window.addEventListener('beforeunload', () => persistNow());
  }

  async function init() {
    loadWorkspace();
    if (window.__SCREENPLAY_END_USER_ID__) {
      state.settings.endUserId = window.__SCREENPLAY_END_USER_ID__;
    } else if (!state.settings.endUserId) {
      state.settings.endUserId = newId('web');
      try { localStorage.setItem('screenplayStudio.endUserId.v2', state.settings.endUserId); } catch (_) {}
    }
    if (!state.settings.agentConversationId) state.settings.agentConversationId = '';
    loadAgentWindowPrefs();
    persistNow();
    initialStateForActive();
    bindEvents();
    bindAgentWindowUI();
    renderEditor();
    renderProjectList();
    updateWordCount();
    updateBadges();
    state.kbState = 'idle';
    renderKbStatus();
    // 不在页面加载时自动请求知识库；用户点击「刷新知识库」后才读取。
  }

  init();
})();
