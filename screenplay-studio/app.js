(() => {
  'use strict';

  const STORAGE_KEY = 'screenplayStudio.kb.v1';
  const POLL_MS = 10000;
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
    submitWebhookUrl: '',
    agentUrl: '',
    endUserId: '',
    agentConversationId: ''
  }, window.SCREENPLAY_CONFIG || {});

  const $ = (id) => document.getElementById(id);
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
    agentConfigured: $('agentConfigured'),
    agentChangeBtn: $('agentChangeBtn'),
    agentSetup: $('agentSetup'),
    agentUrlInput: $('agentUrlInput'),
    agentUrlSave: $('agentUrlSave'),
    agentFrame: $('agentFrame'),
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
    settingWebhook: $('settingWebhook'),
    settingAgentUrl: $('settingAgentUrl'),
    settingsCancel: $('settingsCancel'),
    settingsSave: $('settingsSave'),
    helpModal: $('helpModal'),
    helpClose: $('helpClose')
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
    undoStack: [],
    redoStack: [],
    pollTimer: null,
    pollBusy: false,
    backoffUntil: 0,
    kbState: 'idle',
    kbMessage: '',
    lastPollAt: null,
    saveTimer: null,
    toastTimer: null
  };

  function newId(prefix) {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') {
      return prefix + '-' + window.crypto.randomUUID().slice(0, 12);
    }
    return prefix + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
  }
  function nowIso() { return new Date().toISOString(); }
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
    let lines = text.replace(/\r\n?/g, '\n').split('\n');
    let title = '';
    const titlePageKeys = /^(Title|Credit|Authors?|Source|Draft date|Date|Contact|Notes?)\s*[:：]/i;
    const kept = [];
    let seenBody = false;
    for (let i = 0; i < lines.length; i++) {
      const s = lines[i].trim();
      if (!seenBody) {
        const tm = s.match(/^Title\s*[:：]\s*(.+)$/i);
        if (tm) { title = tm[1].trim().replace(/^《|》$/g, ''); continue; }
        if (titlePageKeys.test(s)) continue;
        if (/^#\s+/.test(s) && !/^#{2,}/.test(s) && !title) {
          title = s.replace(/^#\s+/, '').trim().replace(/^《|》$/g, '');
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
    if (!title) title = normalizeTitle(fallbackTitle || '未命名剧本');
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
    if (state.backoffUntil && now < state.backoffUntil && (state.kbState === 'rate' || state.kbState === 'error')) {
      const sec = Math.max(1, Math.ceil((state.backoffUntil - now) / 1000));
      el.kbStatus.classList.add('pending');
      el.kbStatus.textContent = '知识库限流，' + sec + 's 后重试';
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
    el.kbStatus.textContent = '知识库读取中…';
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
      if (meta && (!cache || (state.docs.find((d) => d.id === docId) || {}).signature !== cache.signature)) {
        pollKnowledgeBase(false, false);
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
    if (!state.activeKey) {
      text = '还没有选中剧本。请等待知识库读取，或点击左侧「新建本地草稿」。';
    } else if (!isKbActive()) {
      if (state.localSubmitted && state.agentRunning) {
        text = '已提交给 Agent，Agent 对话已启动并正在处理；请在右侧查看对话并继续。';
      } else if (state.localSubmitted) {
        text = '已提交给 Agent，等待处理；请在右侧对话中查看自动启动的会话，处理完成后知识库会出现新文档。';
      } else {
        text = '当前是本地草稿，只保存在当前浏览器，不会写回知识库。编辑后可点击「提交给 Agent」，由 Agent 与你交互并决定是否写入知识库。';
      }
    } else {
      const draft = state.drafts[state.activeKey];
      if (state.remoteUpdateAvailable) {
        text = '知识库已有新版本，但你有未提交的本地修改，本页没有覆盖你的内容。可点击「载入知识库最新」放弃本地修改，或先提交给 Agent。';
      } else if (draft && draft.submitted) {
        text = state.agentRunning
          ? '已提交给 Agent，Agent 对话已自动启动并正在处理；请在右侧查看对话，处理完成后本页会轮询刷新知识库新版本。'
          : '已提交给 Agent，等待你在右侧对话中继续；Agent 更新知识库后，本页下一次轮询会自动刷新。';
      } else if (draft && draft.dirty) {
        text = '本地修改只保存在当前浏览器，未写回知识库。点击「提交给 Agent」把当前 Fountain 稿与指令写入提交箱，本页不会直接修改知识库。';
      } else {
        text = '当前显示知识库「剧本库」最新 .fountain 剧本' + (state.lastPollAt ? ' · 上次同步 ' + timeLabel(state.lastPollAt) : '') + '。本页修改不会自动写回知识库。';
      }
    }
    span.textContent = text + ' ';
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
      empty.textContent = state.kbState === 'polling' || state.kbState === 'idle' ? '正在读取知识库剧本…' : '还没有选中剧本。请等待知识库读取，或点击左侧「新建本地草稿」。';
      paper.appendChild(empty);
      el.editor.appendChild(paper);
      return;
    }
    if (!state.activeBlocks.length) {
      const empty = document.createElement('div');
      empty.className = 'diff-empty';
      empty.style.padding = '48px 0';
      empty.style.textAlign = 'center';
      empty.textContent = isKbActive() ? '正在从知识库载入剧本，或该文档暂无内容…' : '当前草稿暂无内容，点击上方「插入块」开始写作。';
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
    const webhook = String(state.settings.submitWebhookUrl || '').trim();
    if (!webhook) {
      showToast('请先在「连接设置」中填写提交给 Agent 的 Webhook 地址（agent_inbox）');
      closeSubmitModal();
      openSettingsModal();
      return;
    }
    const target = currentSubmitTarget();
    const fountain = blocksToFountain(state.activeTitle, state.activeBlocks);
    const instruction = el.submitInstruction.value.trim();
    const submissionId = newId('sub');
    const payload = {
      submission_id: submissionId,
      submitted_at: nowIso(),
      doc_id: target.doc_id || '',
      doc_title: target.doc_title || '',
      title: state.activeTitle,
      instruction: instruction,
      fountain: fountain,
      source: 'screenplay-studio'
    };
    el.submitConfirm.disabled = true;
    try {
      await fetch(webhook, {
        method: 'POST',
        mode: 'no-cors',
        headers: { 'Content-Type': 'text/plain' },
        body: JSON.stringify(payload)
      });
      if (isKbActive()) {
        const key = state.activeKey;
        let draft = state.drafts[key];
        if (!draft) {
          draft = { key: key, docId: keyDocId(key), baseSignature: (state.remote[keyDocId(key)] || {}).signature || '' };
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
      if (!state.settings.agentUrl) {
        showToast('已写入提交箱；请先在连接设置填写 Agent iframe 地址，再在右侧对话中说「处理我刚提交的稿子」');
        return;
      }
      state.agentRunning = true;
      updateBadges();
      showToast('已写入提交箱，正在通知 Agent 启动对话…');
      startAgentForSubmission(submissionId, target).then((result) => {
        if (!result.ok) {
          state.agentRunning = false;
          updateBadges();
          showToast('已写入提交箱，但自动启动 Agent 对话失败：' + result.message + '；请在右侧手动继续。');
        } else {
          showToast('Agent 对话已启动，请在右侧查看并继续。');
        }
      }).catch((err) => {
        state.agentRunning = false;
        updateBadges();
        showToast('已写入提交箱，但自动启动 Agent 对话失败：' + (err && err.message ? err.message : String(err)) + '；请在右侧手动继续。');
      });
    } catch (err) {
      showToast('提交失败：' + (err && err.message ? err.message : String(err)));
    } finally {
      el.submitConfirm.disabled = false;
    }
  }

  function parseAgentApp(raw) {
    try {
      const u = new URL(String(raw || '').trim());
      const parts = u.pathname.split('/').filter(Boolean);
      if (!parts.length) return null;
      const appCode = parts[parts.length - 1];
      if (!appCode) return null;
      return { origin: u.origin, apiBase: u.origin + '/api', appCode: appCode };
    } catch (_) {
      return null;
    }
  }

  async function encodeSysVar(value) {
    if (typeof CompressionStream === 'undefined') return '';
    const cs = new CompressionStream('gzip');
    const writer = cs.writable.getWriter();
    writer.write(new TextEncoder().encode(String(value)));
    writer.close();
    const compressed = new Uint8Array(await new Response(cs.readable).arrayBuffer());
    let binary = '';
    for (let i = 0; i < compressed.length; i++) binary += String.fromCharCode(compressed[i]);
    return btoa(binary);
  }

  async function buildAgentFrameUrl(raw) {
    const u = new URL(String(raw || '').trim());
    u.searchParams.delete('sys.user_id');
    u.searchParams.delete('sys.conversation_id');
    if (state.settings.endUserId) {
      const encodedUser = await encodeSysVar(state.settings.endUserId);
      if (encodedUser) u.searchParams.set('sys.user_id', encodedUser);
    }
    if (state.settings.agentConversationId) {
      const encodedConv = await encodeSysVar(state.settings.agentConversationId);
      if (encodedConv) u.searchParams.set('sys.conversation_id', encodedConv);
    }
    return u.toString();
  }

  async function consumeAgentStream(res) {
    let conversationId = '';
    let errorMessage = '';
    try {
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
            const data = line.slice(5).trim();
            if (!data || data === '[DONE]') continue;
            try {
              const event = JSON.parse(data);
              if (!conversationId && event && event.conversation_id) {
                conversationId = event.conversation_id;
                state.settings.agentConversationId = conversationId;
                persistNow();
                showToast('Agent 对话已启动，正在处理提交…');
              }
              if (event && event.event === 'error') {
                errorMessage = event.message || 'Agent 执行出错';
              }
            } catch (_) { /* ignore malformed chunk */ }
          }
        }
      }
    } catch (err) {
      errorMessage = err && err.message ? err.message : String(err);
    }
    state.agentRunning = false;
    updateBadges();
    if (conversationId) {
      try { await applyAgentUI(); } catch (_) {}
    }
    if (errorMessage) showToast('Agent 自动处理提示：' + errorMessage);
    else if (conversationId) showToast('Agent 已完成本轮处理，可在右侧对话继续。');
  }

  async function startAgentForSubmission(submissionId, target) {
    const app = parseAgentApp(state.settings.agentUrl);
    if (!app) return { ok: false, message: '未配置或无法解析 Agent WebApp 地址' };
    if (!state.settings.endUserId) state.settings.endUserId = newId('web');
    const endUserId = state.settings.endUserId;
    try {
      const passRes = await fetch(app.apiBase + '/passport?user_id=' + encodeURIComponent(endUserId), {
        headers: { 'X-App-Code': app.appCode },
        cache: 'no-store'
      });
      if (!passRes.ok) {
        let detail = '';
        try { detail = (await passRes.json()).message || ''; } catch (_) {}
        return { ok: false, message: '获取 Agent 访问凭证失败 HTTP ' + passRes.status + (detail ? '：' + detail : '') };
      }
      const passData = await passRes.json();
      const passport = passData && passData.access_token;
      if (!passport) return { ok: false, message: 'Agent WebApp 未返回访问凭证' };
      const targetLabel = target && (target.doc_title || target.title) ? (target.doc_title || target.title) : '未指定目标';
      const query = '我刚在静态剧本页提交了一版剧本文稿（提交编号：' + submissionId + '，目标：' + targetLabel + '）。请先读取知识库文档 __提交给Agent__，按其中的 instruction 与 FOUNTAIN 内容开始处理；需要我确认时直接在对话里问我，确认后再用 kb_write 更新目标剧本。';
      const res = await fetch(app.apiBase + '/chat-messages', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-App-Code': app.appCode,
          'X-App-Passport': passport
        },
        body: JSON.stringify({
          inputs: {},
          query: query,
          response_mode: 'streaming',
          conversation_id: '',
          user: endUserId
        })
      });
      if (!res.ok) {
        let detail = '';
        try { detail = (await res.json()).message || ''; } catch (_) {}
        return { ok: false, message: '启动 Agent 对话失败 HTTP ' + res.status + (detail ? '：' + detail : '') };
      }
      state.agentRunning = true;
      updateBadges();
      consumeAgentStream(res);
      return { ok: true };
    } catch (err) {
      return { ok: false, message: err && err.message ? err.message : String(err) };
    }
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
      if (isKbActive()) pollKnowledgeBase(false, false);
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

  function openSettingsModal() {
    el.settingApiBase.value = state.settings.apiBase || '';
    el.settingDatasetId.value = state.settings.datasetId || '';
    el.settingApiKey.value = state.settings.apiKey || '';
    el.settingWebhook.value = state.settings.submitWebhookUrl || '';
    el.settingAgentUrl.value = state.settings.agentUrl || '';
    el.settingsModal.classList.remove('hidden');
    setTimeout(() => el.settingApiBase.focus(), 40);
  }
  function closeSettingsModal() { el.settingsModal.classList.add('hidden'); }
  async function saveSettingsModal() {
    const apiBase = el.settingApiBase.value.trim().replace(/\/+$/, '');
    const datasetId = el.settingDatasetId.value.trim();
    const apiKey = el.settingApiKey.value.trim();
    const webhook = el.settingWebhook.value.trim();
    const agent = el.settingAgentUrl.value.trim();
    if (!apiBase || !/^https?:\/\//i.test(apiBase)) { showToast('Dify API Base 必须以 http(s):// 开头'); return; }
    if (!datasetId) { showToast('请填写 Dataset ID'); return; }
    if (!apiKey) { showToast('请填写 Knowledge API Key'); return; }
    if (webhook && !/^https?:\/\//i.test(webhook)) { showToast('Webhook 地址必须以 http(s):// 开头'); return; }
    if (agent && !/^https?:\/\//i.test(agent)) { showToast('Agent iframe 地址必须以 http(s):// 开头'); return; }
    const changedKb = apiBase !== state.settings.apiBase || datasetId !== state.settings.datasetId || apiKey !== state.settings.apiKey;
    const changedAgent = agent !== state.settings.agentUrl;
    state.settings.apiBase = apiBase;
    state.settings.datasetId = datasetId;
    state.settings.apiKey = apiKey;
    state.settings.submitWebhookUrl = webhook;
    state.settings.agentUrl = agent;
    if (changedAgent) state.settings.agentConversationId = '';
    if (!state.settings.endUserId) state.settings.endUserId = newId('web');
    if (changedKb) {
      state.docs = [];
      state.remote = {};
      state.backoffUntil = 0;
      state.kbState = 'idle';
      state.activeKey = null;
    }
    persistNow();
    await applyAgentUI();
    closeSettingsModal();
    showToast('设置已保存');
    pollKnowledgeBase(true, true);
  }

  function setLocalSubmitted(flag) {
    state.localSubmitted = Boolean(flag);
    updateBadges();
  }

  async function applyAgentUI() {
    const url = String(state.settings.agentUrl || '').trim();
    if (url) {
      let frameUrl = url;
      try { frameUrl = await buildAgentFrameUrl(url); } catch (_) { frameUrl = url; }
      if (el.agentFrame.src !== frameUrl) el.agentFrame.src = frameUrl;
      el.agentFrame.classList.remove('hidden');
      el.agentSetup.classList.add('hidden');
      el.agentConfigured.classList.remove('hidden');
      el.agentUrlInput.value = url;
    } else {
      el.agentFrame.removeAttribute('src');
      el.agentFrame.classList.add('hidden');
      el.agentSetup.classList.remove('hidden');
      el.agentConfigured.classList.add('hidden');
    }
  }
  async function saveAgentInline() {
    const url = el.agentUrlInput.value.trim();
    if (url && !/^https?:\/\//i.test(url)) { showToast('请输入以 http(s):// 开头的 Agent 地址'); return; }
    if (url !== state.settings.agentUrl) {
      state.settings.agentConversationId = '';
    }
    state.settings.agentUrl = url;
    if (!state.settings.endUserId) state.settings.endUserId = newId('web');
    persistNow();
    await applyAgentUI();
    showToast(url ? '已加载 Agent 对话' : '已清除 Agent 地址');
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

    el.agentUrlSave.addEventListener('click', saveAgentInline);
    el.agentUrlInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') { event.preventDefault(); saveAgentInline(); }
    });
    el.agentChangeBtn.addEventListener('click', () => {
      el.agentConfigured.classList.add('hidden');
      el.agentSetup.classList.remove('hidden');
      el.agentFrame.classList.add('hidden');
      el.agentUrlInput.value = state.settings.agentUrl || '';
      setTimeout(() => el.agentUrlInput.focus(), 40);
    });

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
      else pollKnowledgeBase(false, false);
    });
    window.addEventListener('beforeunload', () => persistNow());
  }

  async function init() {
    loadWorkspace();
    if (!state.settings.endUserId) state.settings.endUserId = newId('web');
    if (!state.settings.agentConversationId) state.settings.agentConversationId = '';
    persistNow();
    await applyAgentUI();
    initialStateForActive();
    bindEvents();
    renderEditor();
    renderProjectList();
    updateWordCount();
    updateBadges();
    renderKbStatus();
    await pollKnowledgeBase(false, false);
    clearInterval(state.pollTimer);
    state.pollTimer = setInterval(() => {
      if (document.visibilityState === 'visible') pollKnowledgeBase(false, false);
    }, POLL_MS);
  }

  init();
})();
