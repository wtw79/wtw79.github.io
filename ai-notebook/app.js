(() => {
  'use strict';

  const CONFIG = {
    dataUrl: './notebook.json',
    pollMs: 5000,
    maxHistory: 20,
    maxSyncResults: 20,
    maxActivity: 60
  };

  const STORAGE = {
    setup: 'ainotebook.setup.v1',
    drafts: 'ainotebook.drafts.v1',
    localHistory: 'ainotebook.localHistory.v1',
    activeNote: 'ainotebook.activeNote.v1'
  };

  const TYPE_LABEL = {
    scene_heading: '场景标题',
    action: '动作',
    dialogue: '对白',
    narration: '旁白',
    note: '批注'
  };

  const $ = (id) => document.getElementById(id);
  const el = {
    noteList: $('noteList'),
    newNoteBtn: $('newNoteBtn'),
    setupBtn: $('setupBtn'),
    syncBadge: $('syncBadge'),
    noteTitle: $('noteTitle'),
    revBadge: $('revBadge'),
    draftBadge: $('draftBadge'),
    conflictBadge: $('conflictBadge'),
    saveDraftBtn: $('saveDraftBtn'),
    syncBtn: $('syncBtn'),
    deleteNoteBtn: $('deleteNoteBtn'),
    blockTypeSelect: $('blockTypeSelect'),
    addBlockBtn: $('addBlockBtn'),
    deleteBlockBtn: $('deleteBlockBtn'),
    undoBtn: $('undoBtn'),
    redoBtn: $('redoBtn'),
    wordCount: $('wordCount'),
    editor: $('editor'),
    scopeChip: $('scopeChip'),
    pendingChip: $('pendingChip'),
    commandInput: $('commandInput'),
    sendCommandBtn: $('sendCommandBtn'),
    quickRow: document.querySelector('.quick-row'),
    tabs: Array.from(document.querySelectorAll('.tab')),
    panes: {
      chat: $('pane-chat'),
      activity: $('pane-activity'),
      history: $('pane-history')
    },
    chatSetup: $('chatSetup'),
    chatUrlInput: $('chatUrlInput'),
    chatUrlSave: $('chatUrlSave'),
    chatFrame: $('chatFrame'),
    activityList: $('activityList'),
    historyList: $('historyList'),
    historyDiff: $('historyDiff'),
    historyDetailTitle: $('historyDetailTitle'),
    restoreRevBtn: $('restoreRevBtn'),
    toast: $('toast'),
    setupModal: $('setupModal'),
    webhookUrlInput: $('webhookUrlInput'),
    setupChatInput: $('setupChatInput'),
    setupCancel: $('setupCancel'),
    setupSave: $('setupSave'),
    newNoteModal: $('newNoteModal'),
    newNoteTitleInput: $('newNoteTitleInput'),
    newNoteCancel: $('newNoteCancel'),
    newNoteCreate: $('newNoteCreate'),
    conflictModal: $('conflictModal'),
    conflictText: $('conflictText'),
    conflictLocalDiff: $('conflictLocalDiff'),
    conflictRemoteDiff: $('conflictRemoteDiff'),
    conflictMergedDiff: $('conflictMergedDiff'),
    conflictClose: $('conflictClose'),
    conflictAdoptRemote: $('conflictAdoptRemote'),
    conflictOverwrite: $('conflictOverwrite')
  };

  const state = {
    remote: null,
    remoteRevision: 0,
    notes: {},
    activeNoteId: null,
    title: '',
    baseTitle: '',
    blocks: [],
    baseBlocks: [],
    baseRev: 0,
    dirty: false,
    activeBlockId: null,
    drafts: {},
    localHistory: {},
    webhookUrl: '',
    chatEmbedUrl: '',
    undoStack: [],
    redoStack: [],
    pollTimer: null,
    draftTimer: null,
    busy: false,
    processing: new Set(),
    remoteError: '',
    setupOpen: false,
    historySelection: null,
    conflictContext: null,
    activeTab: 'chat',
    lastRemoteFetchAt: null
  };

  function readJsonStorage(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return fallback;
      const parsed = JSON.parse(raw);
      return parsed === null || parsed === undefined ? fallback : parsed;
    } catch (_) {
      return fallback;
    }
  }
  function writeJsonStorage(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (_) {}
  }
  function cloneBlocks(blocks) {
    return (Array.isArray(blocks) ? blocks : []).map((b) => ({
      id: String(b.id || ''),
      type: String(b.type || 'action'),
      speaker: String(b.speaker || ''),
      text: String(b.text || '')
    }));
  }
  function newId(prefix) {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') {
      return prefix + '-' + window.crypto.randomUUID().slice(0, 12);
    }
    return prefix + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
  }
  function nowIso() {
    return new Date().toISOString();
  }
  function formatTime(value) {
    if (!value) return '';
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return '';
    const pad = (n) => String(n).padStart(2, '0');
    return (d.getMonth() + 1) + '/' + d.getDate() + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }
  function toast(message) {
    el.toast.textContent = message;
    el.toast.classList.add('show');
    clearTimeout(toast._timer);
    toast._timer = setTimeout(() => el.toast.classList.remove('show'), 2400);
  }
  function blocksEqual(a, b) {
    return JSON.stringify(cloneBlocks(a)) === JSON.stringify(cloneBlocks(b));
  }
  function normalizeTitle(value) {
    return String(value || '').trim() || '未命名笔记';
  }

  function blockLines(blocks) {
    const lines = [];
    (blocks || []).forEach((block) => {
      const type = TYPE_LABEL[block.type] || block.type || '动作';
      const speaker = block.type === 'dialogue' && block.speaker ? '·' + block.speaker : '';
      const prefix = '[' + type + speaker + '] ';
      const parts = String(block.text || '').split('\n');
      if (!parts.length) {
        lines.push(prefix);
        return;
      }
      parts.forEach((part, index) => {
        lines.push((index === 0 ? prefix : '  ') + part);
      });
    });
    return lines;
  }

  function lineDiff(oldLines, newLines) {
    const a = oldLines || [];
    const b = newLines || [];
    const n = a.length;
    const m = b.length;
    if (n * m > 4000000) {
      return [{ type: 'unchanged', text: '（内容过长，省略逐行 diff）' }];
    }
    const dp = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
    const out = [];
    let i = 0, j = 0;
    while (i < n && j < m) {
      if (a[i] === b[j]) {
        out.push({ type: 'unchanged', text: a[i] });
        i++; j++;
      } else if (dp[i + 1][j] >= dp[i][j + 1]) {
        out.push({ type: 'removed', text: a[i] });
        i++;
      } else {
        out.push({ type: 'added', text: b[j] });
        j++;
      }
    }
    while (i < n) { out.push({ type: 'removed', text: a[i++] }); }
    while (j < m) { out.push({ type: 'added', text: b[j++] }); }
    return out;
  }

  function renderDiff(container, oldBlocks, newBlocks, emptyText) {
    container.replaceChildren();
    const diff = lineDiff(blockLines(oldBlocks), blockLines(newBlocks));
    const meaningful = diff.some((d) => d.type !== 'unchanged');
    if (!meaningful) {
      const div = document.createElement('div');
      div.className = 'diff-empty';
      div.textContent = emptyText || '（无差异）';
      container.appendChild(div);
      return;
    }
    diff.forEach((row) => {
      const div = document.createElement('div');
      div.className = 'diff-line ' + row.type;
      const sign = row.type === 'added' ? '+ ' : row.type === 'removed' ? '- ' : '  ';
      div.textContent = sign + row.text;
      container.appendChild(div);
    });
  }

  async function readRemote() {
    const res = await fetch(CONFIG.dataUrl + '?t=' + Date.now(), { cache: 'no-store' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const data = await res.json();
    if (!data || typeof data !== 'object' || !data.notes) throw new Error('notebook.json 格式无效');
    return data;
  }

  async function sendWebhook(payload) {
    if (!state.webhookUrl) {
      const err = new Error('尚未配置 Dify Webhook 地址');
      err.code = 'NO_WEBHOOK';
      throw err;
    }
    await fetch(state.webhookUrl, {
      method: 'POST',
      mode: 'no-cors',
      headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
      body: JSON.stringify(payload)
    });
  }

  function getRemoteNote(noteId) {
    return noteId && state.notes ? state.notes[noteId] || null : null;
  }

  function getActiveDraft() {
    return state.activeNoteId ? state.drafts[state.activeNoteId] || null : null;
  }

  function persistDraftNow() {
    if (!state.activeNoteId) return;
    const previous = state.drafts[state.activeNoteId] || {};
    state.drafts[state.activeNoteId] = {
      note_id: state.activeNoteId,
      title: normalizeTitle(state.title),
      base_title: state.baseTitle || '',
      base_rev: state.baseRev || 0,
      base_blocks: cloneBlocks(state.baseBlocks),
      blocks: cloneBlocks(state.blocks),
      dirty: Boolean(state.dirty),
      pending: previous.pending || null,
      conflict: previous.conflict || null,
      updated_at: nowIso()
    };
    writeJsonStorage(STORAGE.drafts, state.drafts);
    updateBadges();
    renderNoteList();
  }

  function persistDraftSoon() {
    clearTimeout(state.draftTimer);
    state.draftTimer = setTimeout(() => {
      persistDraftNow();
    }, 450);
  }

  function clearLocalDraft(noteId) {
    if (!noteId) return;
    delete state.drafts[noteId];
    delete state.localHistory[noteId];
    writeJsonStorage(STORAGE.drafts, state.drafts);
    writeJsonStorage(STORAGE.localHistory, state.localHistory);
  }

  function addLocalHistory(summary) {
    if (!state.activeNoteId) return;
    const list = Array.isArray(state.localHistory[state.activeNoteId]) ? state.localHistory[state.activeNoteId] : [];
    const blocks = cloneBlocks(state.blocks);
    const last = list[0];
    if (last && blocksEqual(last.blocks, blocks) && last.title === normalizeTitle(state.title)) return;
    list.unshift({
      rev: 0,
      local_rev: newId('local'),
      source: 'local',
      summary: summary || '本地草稿',
      created_at: nowIso(),
      title: normalizeTitle(state.title),
      blocks: blocks
    });
    state.localHistory[state.activeNoteId] = list.slice(0, CONFIG.maxHistory);
    writeJsonStorage(STORAGE.localHistory, state.localHistory);
  }

  function saveDraftNow(summary) {
    if (!state.activeNoteId) return;
    persistDraftNow();
    addLocalHistory(summary || '保存本地草稿');
    renderNoteList();
    renderHistory();
    updateBadges();
    toast('已保存本地草稿');
  }

  function updateWordCount() {
    const text = state.blocks.map((b) => (b.text || '')).join('');
    el.wordCount.textContent = text.replace(/\s/g, '').length + ' 字';
  }

  function updateScopeChip() {
    const block = state.blocks.find((b) => b.id === state.activeBlockId);
    if (!block) {
      el.scopeChip.textContent = '作用范围：无';
      return;
    }
    const speaker = block.type === 'dialogue' && block.speaker ? '·' + block.speaker : '';
    el.scopeChip.textContent = '作用范围：' + (TYPE_LABEL[block.type] || block.type) + speaker + ' · ' + block.id;
  }

  function updateBadges() {
    const note = getRemoteNote(state.activeNoteId);
    const draft = getActiveDraft();
    const hasConflict = Boolean(note && draft && draft.dirty && Number(draft.base_rev) !== Number(note.rev));
    el.revBadge.textContent = note ? 'rev ' + note.rev : (draft ? '本地新建' : 'rev -');
    el.draftBadge.classList.toggle('hidden', !state.dirty);
    el.conflictBadge.classList.toggle('hidden', !hasConflict);
    const pending = draft && draft.pending ? draft.pending : null;
    el.pendingChip.classList.toggle('hidden', !pending);
    if (pending) el.pendingChip.textContent = pending.type === 'command' ? '智能体正在修改' : '等待工作流发布';

    el.saveDraftBtn.disabled = !state.activeNoteId;
    el.syncBtn.disabled = !state.activeNoteId;
    el.deleteNoteBtn.disabled = !state.activeNoteId;
    const canCommand = Boolean(state.activeNoteId && note && !pending && state.webhookUrl);
    el.sendCommandBtn.disabled = !canCommand;
    el.sendCommandBtn.title = !state.webhookUrl ? '请先在连接设置中配置 Webhook' : (!note ? '请先同步新建笔记' : '');

    if (state.remoteError) {
      el.syncBadge.className = 'sync-badge error';
      el.syncBadge.textContent = '无法读取 notebook.json';
    } else if (pending) {
      el.syncBadge.className = 'sync-badge pending';
      el.syncBadge.textContent = '等待工作流发布';
    } else if (!state.webhookUrl) {
      el.syncBadge.className = 'sync-badge wait';
      el.syncBadge.textContent = '仅本地草稿';
    } else if (state.dirty) {
      el.syncBadge.className = 'sync-badge wait';
      el.syncBadge.textContent = '有本地修改';
    } else if (state.activeNoteId) {
      el.syncBadge.className = 'sync-badge ok';
      el.syncBadge.textContent = '已同步';
    } else {
      el.syncBadge.className = 'sync-badge wait';
      el.syncBadge.textContent = '连接中';
    }
  }

  function renderNoteList() {
    el.noteList.replaceChildren();
    const remoteIds = Object.keys(state.notes || {});
    const localOnly = Object.keys(state.drafts || {}).filter((id) => !remoteIds.includes(id));
    const ids = localOnly.concat(remoteIds);
    if (!ids.length) {
      const empty = document.createElement('div');
      empty.className = 'history-summary';
      empty.textContent = '还没有笔记，点击上方新建。';
      el.noteList.appendChild(empty);
      return;
    }
    ids.forEach((noteId) => {
      const remote = getRemoteNote(noteId);
      const draft = state.drafts[noteId];
      const title = draft && draft.title ? draft.title : (remote && remote.title) || '未命名笔记';
      const item = document.createElement('div');
      item.className = 'note-item' + (noteId === state.activeNoteId ? ' active' : '');
      item.dataset.id = noteId;
      const titleDiv = document.createElement('div');
      titleDiv.className = 'note-item-title';
      titleDiv.textContent = title;
      const meta = document.createElement('div');
      meta.className = 'note-item-meta';
      const revText = document.createElement('span');
      revText.textContent = remote ? 'rev ' + remote.rev : '本地新建';
      meta.appendChild(revText);
      if (draft && draft.pending) {
        const p = document.createElement('span');
        p.textContent = draft.pending.type === 'command' ? 'AI 修改中' : '同步中';
        meta.appendChild(p);
      } else if (draft && draft.dirty) {
        const d = document.createElement('span');
        d.textContent = '草稿';
        meta.appendChild(d);
      }
      item.appendChild(titleDiv);
      item.appendChild(meta);
      if (draft && draft.dirty) {
        const dot = document.createElement('span');
        dot.className = 'note-dot' + (remote && Number(draft.base_rev) !== Number(remote.rev) ? ' conflict' : '');
        item.appendChild(dot);
      }
      item.addEventListener('click', () => loadNote(noteId));
      el.noteList.appendChild(item);
    });
  }

  function setActiveBlock(blockId, scroll) {
    state.activeBlockId = blockId;
    Array.from(el.editor.querySelectorAll('.block')).forEach((node) => {
      node.classList.toggle('active', node.dataset.id === blockId);
    });
    const block = state.blocks.find((b) => b.id === blockId);
    if (block && el.blockTypeSelect) el.blockTypeSelect.value = block.type;
    updateScopeChip();
    if (scroll) {
      const node = el.editor.querySelector('.block[data-id="' + blockId + '"]');
      if (node && node.scrollIntoView) node.scrollIntoView({ block: 'nearest' });
    }
  }

  function renderEditor() {
    el.editor.replaceChildren();
    const paper = document.createElement('div');
    paper.className = 'paper';
    if (!state.blocks.length) {
      const empty = document.createElement('div');
      empty.className = 'diff-empty';
      empty.style.padding = '40px 0';
      empty.style.textAlign = 'center';
      empty.textContent = '还没有内容，点击上方「插入块」开始写作。';
      paper.appendChild(empty);
      el.editor.appendChild(paper);
      updateWordCount();
      updateScopeChip();
      return;
    }
    if (!state.blocks.some((b) => b.id === state.activeBlockId)) {
      state.activeBlockId = state.blocks[0].id;
    }
    state.blocks.forEach((block) => {
      const node = document.createElement('div');
      node.className = 'block ' + block.type + (block.id === state.activeBlockId ? ' active' : '');
      node.dataset.id = block.id;
      const tools = document.createElement('div');
      tools.className = 'block-tools';
      const idTag = document.createElement('span');
      idTag.className = 'block-id';
      idTag.textContent = block.id;
      const typeTag = document.createElement('span');
      typeTag.className = 'block-type-tag';
      typeTag.textContent = TYPE_LABEL[block.type] || block.type;
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'block-del';
      del.textContent = '删除';
      del.title = '删除当前块';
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
        block.text = body.textContent || '';
        onBlockEdited();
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
          onBlockEdited();
          updateScopeChip();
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
    updateWordCount();
    updateScopeChip();
    const active = state.blocks.find((b) => b.id === state.activeBlockId);
    if (active) el.blockTypeSelect.value = active.type;
  }

  function pushUndo() {
    state.undoStack.push({ blocks: cloneBlocks(state.blocks), activeBlockId: state.activeBlockId });
    if (state.undoStack.length > 40) state.undoStack.shift();
    state.redoStack = [];
  }

  function onBlockEdited() {
    state.dirty = true;
    updateWordCount();
    updateBadges();
    persistDraftSoon();
  }

  function deleteBlock(blockId) {
    const index = state.blocks.findIndex((b) => b.id === blockId);
    if (index < 0) return;
    pushUndo();
    state.blocks.splice(index, 1);
    state.activeBlockId = state.blocks[Math.max(0, index - 1)] ? state.blocks[Math.max(0, index - 1)].id : null;
    renderEditor();
    state.dirty = true;
    updateBadges();
    persistDraftNow();
  }

  function addBlockAfterActive() {
    const type = el.blockTypeSelect.value || 'action';
    const id = newId('b');
    const block = { id: id, type: type, speaker: type === 'dialogue' ? '角色' : '', text: '' };
    pushUndo();
    const index = state.blocks.findIndex((b) => b.id === state.activeBlockId);
    if (index < 0) state.blocks.push(block);
    else state.blocks.splice(index + 1, 0, block);
    state.activeBlockId = id;
    renderEditor();
    state.dirty = true;
    updateBadges();
    persistDraftNow();
    const body = el.editor.querySelector('.block[data-id="' + id + '"] .block-body');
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

  function changeActiveBlockType() {
    const block = state.blocks.find((b) => b.id === state.activeBlockId);
    if (!block) return;
    const nextType = el.blockTypeSelect.value;
    if (block.type === nextType) return;
    pushUndo();
    block.type = nextType;
    if (nextType === 'dialogue' && !block.speaker) block.speaker = '角色';
    if (nextType !== 'dialogue') block.speaker = '';
    renderEditor();
    state.dirty = true;
    updateBadges();
    persistDraftNow();
  }

  function undo() {
    const previous = state.undoStack.pop();
    if (!previous) return;
    state.redoStack.push({ blocks: cloneBlocks(state.blocks), activeBlockId: state.activeBlockId });
    state.blocks = previous.blocks;
    state.activeBlockId = previous.activeBlockId;
    state.dirty = true;
    renderEditor();
    updateBadges();
    persistDraftNow();
  }

  function redo() {
    const next = state.redoStack.pop();
    if (!next) return;
    state.undoStack.push({ blocks: cloneBlocks(state.blocks), activeBlockId: state.activeBlockId });
    state.blocks = next.blocks;
    state.activeBlockId = next.activeBlockId;
    state.dirty = true;
    renderEditor();
    updateBadges();
    persistDraftNow();
  }

  function loadNote(noteId) {
    if (!noteId) return;
    if (state.activeNoteId && state.activeNoteId !== noteId) persistDraftNow();
    state.activeNoteId = noteId;
    try { localStorage.setItem(STORAGE.activeNote, noteId); } catch (_) {}
    const draft = state.drafts[noteId];
    const remote = getRemoteNote(noteId);
    if (draft) {
      state.title = draft.title || (remote && remote.title) || '未命名笔记';
      state.baseTitle = draft.base_title !== undefined ? draft.base_title : ((remote && remote.title) || '');
      state.blocks = cloneBlocks(draft.blocks);
      state.baseBlocks = cloneBlocks(draft.base_blocks || (remote ? remote.blocks : []));
      state.baseRev = Number(draft.base_rev || 0);
      state.dirty = Boolean(draft.dirty);
    } else if (remote) {
      state.title = remote.title || '未命名笔记';
      state.baseTitle = remote.title || '';
      state.blocks = cloneBlocks(remote.blocks);
      state.baseBlocks = cloneBlocks(remote.blocks);
      state.baseRev = Number(remote.rev || 0);
      state.dirty = false;
    } else {
      state.title = '未命名笔记';
      state.baseTitle = '';
      state.blocks = [];
      state.baseBlocks = [];
      state.baseRev = 0;
      state.dirty = false;
    }
    state.activeBlockId = state.blocks.length ? state.blocks[0].id : null;
    state.undoStack = [];
    state.redoStack = [];
    state.historySelection = null;
    el.noteTitle.value = state.title;
    renderEditor();
    renderNoteList();
    renderHistory();
    renderActivity();
    updateBadges();
  }

  function selectInitialNote(preferredId) {
    const remoteIds = Object.keys(state.notes || {});
    const draftIds = Object.keys(state.drafts || {});
    const allIds = Array.from(new Set(remoteIds.concat(draftIds)));
    if (!allIds.length) {
      state.activeNoteId = null;
      state.title = '';
      state.blocks = [];
      state.baseBlocks = [];
      state.baseRev = 0;
      state.dirty = false;
      el.noteTitle.value = '';
      renderEditor();
      renderNoteList();
      renderHistory();
      renderActivity();
      updateBadges();
      return;
    }
    let saved = '';
    try { saved = localStorage.getItem(STORAGE.activeNote) || ''; } catch (_) {}
    const candidates = [preferredId, saved, state.remote && state.remote.current_note_id].filter(Boolean);
    let chosen = candidates.find((id) => allIds.includes(id));
    if (!chosen) chosen = draftIds.find((id) => !remoteIds.includes(id)) || remoteIds[0] || draftIds[0];
    loadNote(chosen);
  }

  function findDraftByPending(requestId) {
    return Object.values(state.drafts || {}).find((d) => d && d.pending && d.pending.request_id === requestId) || null;
  }

  function processSyncResults(results) {
    (results || []).forEach((result) => {
      if (!result || !result.request_id || state.processing.has(result.request_id)) return;
      const draft = findDraftByPending(result.request_id);
      state.processing.add(result.request_id);
      if (!draft) return;
      const noteId = result.note_id || draft.note_id;
      const pending = draft.pending || {};
      draft.pending = null;

      if (result.conflict) {
        draft.conflict = { remote_rev: result.current_rev, at: nowIso(), message: result.message || '版本冲突' };
        draft.dirty = true;
        state.drafts[noteId] = draft;
        writeJsonStorage(STORAGE.drafts, state.drafts);
        updateBadges();
        renderNoteList();
        const remoteNow = getRemoteNote(noteId);
        if (noteId === state.activeNoteId && remoteNow) openConflictModal(noteId, remoteNow);
        else toast('笔记同步冲突：' + (result.message || '请处理'));
        return;
      }

      if (!result.ok) {
        delete draft.pending;
        draft.conflict = null;
        draft.dirty = true;
        state.drafts[noteId] = draft;
        writeJsonStorage(STORAGE.drafts, state.drafts);
        renderNoteList();
        updateBadges();
        toast('同步失败：' + (result.message || '工作流返回错误'));
        return;
      }

      if (pending.type === 'delete') {
        clearLocalDraft(noteId);
        if (state.activeNoteId === noteId) selectInitialNote();
        else { renderNoteList(); renderHistory(); updateBadges(); }
        toast('笔记已删除');
        return;
      }

      const remoteNow = getRemoteNote(noteId);
      if (!remoteNow) {
        delete draft.pending;
        draft.dirty = true;
        state.drafts[noteId] = draft;
        writeJsonStorage(STORAGE.drafts, state.drafts);
        renderNoteList();
        updateBadges();
        toast('同步完成，但还未读到远端版本，请稍后刷新');
        return;
      }

      draft.base_rev = remoteNow.rev;
      draft.base_title = remoteNow.title;
      draft.base_blocks = cloneBlocks(remoteNow.blocks);
      draft.conflict = null;
      const submittedJson = pending.submitted_blocks_json || '';
      const currentJson = JSON.stringify(cloneBlocks(state.blocks));
      if (noteId === state.activeNoteId) {
        if (!submittedJson || currentJson === submittedJson) {
          state.blocks = cloneBlocks(remoteNow.blocks);
          state.title = remoteNow.title || '未命名笔记';
          state.baseBlocks = cloneBlocks(remoteNow.blocks);
          state.baseTitle = remoteNow.title || '';
          state.baseRev = remoteNow.rev;
          state.dirty = false;
          state.activeBlockId = state.blocks.length ? state.blocks[0].id : null;
          el.noteTitle.value = state.title;
          clearLocalDraft(noteId);
          renderEditor();
          renderNoteList();
          renderHistory();
          updateBadges();
          toast(pending.type === 'command' ? '智能体修改已应用，rev ' + remoteNow.rev : '已同步到记事本，rev ' + remoteNow.rev);
        } else {
          draft.dirty = true;
          state.drafts[noteId] = draft;
          writeJsonStorage(STORAGE.drafts, state.drafts);
          state.baseRev = remoteNow.rev;
          state.baseBlocks = cloneBlocks(remoteNow.blocks);
          state.baseTitle = remoteNow.title || '';
          state.dirty = true;
          updateBadges();
          renderNoteList();
          toast('远端已更新到 rev ' + remoteNow.rev + '，你还有未同步的本地修改');
        }
      } else {
        if (submittedJson && JSON.stringify(cloneBlocks(draft.blocks)) === submittedJson) {
          clearLocalDraft(noteId);
        } else {
          draft.dirty = true;
          state.drafts[noteId] = draft;
          writeJsonStorage(STORAGE.drafts, state.drafts);
        }
        renderNoteList();
        updateBadges();
      }
    });
  }

  async function loadRemote(silent) {
    try {
      const data = await readRemote();
      const oldRevision = state.remoteRevision;
      state.remote = data;
      state.remoteRevision = Number(data.revision || 0);
      state.notes = data.notes || {};
      state.remoteError = '';
      state.lastRemoteFetchAt = new Date();
      processSyncResults(data.sync_results || []);

      if (!state.activeNoteId) {
        selectInitialNote();
      } else {
        const remote = getRemoteNote(state.activeNoteId);
        const draft = state.drafts[state.activeNoteId];
        if (remote && !draft && !state.dirty) {
          if (blocksEqual(state.blocks, remote.blocks) === false || remote.rev !== state.baseRev) {
            state.blocks = cloneBlocks(remote.blocks);
            state.title = remote.title || '未命名笔记';
            state.baseBlocks = cloneBlocks(remote.blocks);
            state.baseTitle = remote.title || '';
            state.baseRev = remote.rev;
            state.dirty = false;
            state.activeBlockId = state.blocks.length ? state.blocks[0].id : null;
            el.noteTitle.value = state.title;
            renderEditor();
            if (!silent && oldRevision !== state.remoteRevision) toast('记事本已更新，rev ' + remote.rev);
          }
        }
        if (!remote && !draft) {
          selectInitialNote();
          return;
        }
      }
      renderNoteList();
      renderActivity();
      renderHistory();
      updateBadges();
    } catch (err) {
      state.remoteError = err && err.message ? err.message : String(err);
      updateBadges();
      if (!silent) toast('读取 notebook.json 失败：' + state.remoteError);
    }
  }

  function setPending(noteId, pending) {
    let draft = state.drafts[noteId];
    if (!draft) {
      draft = {
        note_id: noteId,
        title: normalizeTitle(state.title),
        base_title: state.baseTitle || '',
        base_rev: state.baseRev || 0,
        base_blocks: cloneBlocks(state.baseBlocks),
        blocks: cloneBlocks(state.blocks),
        dirty: true,
        pending: null,
        conflict: null,
        updated_at: nowIso()
      };
    }
    draft.pending = pending;
    state.drafts[noteId] = draft;
    writeJsonStorage(STORAGE.drafts, state.drafts);
    updateBadges();
    renderNoteList();
  }

  async function syncActiveNote() {
    if (!state.activeNoteId) return;
    persistDraftNow();
    if (!state.webhookUrl) {
      saveDraftNow('保存本地草稿');
      toast('请先在左下角「连接设置」中配置 Dify Webhook 地址');
      return;
    }
    const remote = getRemoteNote(state.activeNoteId);
    if (remote && Number(remote.rev) !== Number(state.baseRev)) {
      openConflictModal(state.activeNoteId, remote);
      return;
    }
    const requestId = newId('req');
    const isNew = !remote;
    const payload = isNew ? {
      request_id: requestId,
      action: 'create_note',
      note_id: state.activeNoteId,
      title: normalizeTitle(state.title),
      blocks: cloneBlocks(state.blocks),
      summary: '页面新建笔记'
    } : {
      request_id: requestId,
      action: 'save_blocks',
      note_id: state.activeNoteId,
      base_rev: Number(state.baseRev),
      title: normalizeTitle(state.title),
      blocks: cloneBlocks(state.blocks),
      summary: '页面保存'
    };
    setPending(state.activeNoteId, {
      request_id: requestId,
      type: isNew ? 'create' : 'save',
      submitted_blocks_json: JSON.stringify(cloneBlocks(state.blocks)),
      started_at: nowIso()
    });
    try {
      await sendWebhook(payload);
      toast('已提交工作流，等待发布结果');
    } catch (err) {
      const draft = state.drafts[state.activeNoteId];
      if (draft) draft.pending = null;
      writeJsonStorage(STORAGE.drafts, state.drafts);
      updateBadges();
      renderNoteList();
      toast('提交失败：' + (err && err.message ? err.message : String(err)));
    }
  }

  async function sendCommand() {
    if (!state.activeNoteId) return;
    const instruction = (el.commandInput.value || '').trim();
    if (!instruction) {
      toast('请输入要交给智能体的指令');
      return;
    }
    if (!state.webhookUrl) {
      toast('请先在「连接设置」中配置 Dify Webhook 地址');
      return;
    }
    const remote = getRemoteNote(state.activeNoteId);
    if (!remote) {
      toast('请先同步新建笔记，再发布智能体命令');
      return;
    }
    if (Number(remote.rev) !== Number(state.baseRev)) {
      openConflictModal(state.activeNoteId, remote);
      return;
    }
    persistDraftNow();
    const targetBlock = state.blocks.find((b) => b.id === state.activeBlockId) || state.blocks[0];
    if (!targetBlock) {
      toast('当前笔记还没有可修改的块');
      return;
    }
    const requestId = newId('req');
    const payload = {
      request_id: requestId,
      action: 'command',
      note_id: state.activeNoteId,
      base_rev: Number(state.baseRev),
      title: normalizeTitle(state.title),
      selection_block_ids: [targetBlock.id],
      instruction: instruction,
      summary: 'Copilot 命令'
    };
    setPending(state.activeNoteId, {
      request_id: requestId,
      type: 'command',
      submitted_blocks_json: JSON.stringify(cloneBlocks(state.blocks)),
      started_at: nowIso()
    });
    el.commandInput.value = '';
    try {
      await sendWebhook(payload);
      toast('命令已提交，等待 Dify 工作流发布修改');
    } catch (err) {
      const draft = state.drafts[state.activeNoteId];
      if (draft) draft.pending = null;
      writeJsonStorage(STORAGE.drafts, state.drafts);
      updateBadges();
      renderNoteList();
      toast('命令提交失败：' + (err && err.message ? err.message : String(err)));
    }
  }

  function openConflictModal(noteId, remoteNote) {
    const draft = state.drafts[noteId];
    if (!draft || !remoteNote) return;
    const baseBlocks = draft.base_blocks || [];
    const localBlocks = state.activeNoteId === noteId ? cloneBlocks(state.blocks) : cloneBlocks(draft.blocks);
    const remoteBlocks = cloneBlocks(remoteNote.blocks);
    state.conflictContext = {
      noteId: noteId,
      baseBlocks: cloneBlocks(baseBlocks),
      localBlocks: localBlocks,
      remoteBlocks: remoteBlocks,
      remoteRev: remoteNote.rev,
      baseRev: draft.base_rev || 0,
      localTitle: draft.title || (state.activeNoteId === noteId ? state.title : ''),
      remoteTitle: remoteNote.title || ''
    };
    el.conflictText.textContent = '笔记《' + (remoteNote.title || '未命名笔记') + '》远端已到 rev ' + remoteNote.rev + '，你的本地草稿基于 rev ' + (draft.base_rev || 0) + '。请对比后选择处理方式。';
    renderDiff(el.conflictLocalDiff, baseBlocks, localBlocks, '（本地相对基线无差异）');
    renderDiff(el.conflictRemoteDiff, baseBlocks, remoteBlocks, '（远端相对基线无差异）');
    renderDiff(el.conflictMergedDiff, remoteBlocks, localBlocks, '（本地与远端一致）');
    el.conflictModal.classList.remove('hidden');
  }

  function closeConflictModal() {
    el.conflictModal.classList.add('hidden');
    state.conflictContext = null;
  }

  function conflictAdoptRemote() {
    const context = state.conflictContext;
    if (!context) return;
    const noteId = context.noteId;
    const remoteNow = getRemoteNote(noteId);
    clearLocalDraft(noteId);
    closeConflictModal();
    if (state.activeNoteId === noteId) {
      if (remoteNow) loadNote(noteId);
      else selectInitialNote();
    } else {
      renderNoteList();
      updateBadges();
    }
    toast(remoteNow ? '已采用远端版本' : '远端已删除该笔记，已清除本地草稿');
  }

  async function conflictOverwriteLocal() {
    const context = state.conflictContext;
    if (!context) return;
    if (!state.webhookUrl) {
      toast('请先在连接设置中配置 Webhook，才能覆盖远端');
      return;
    }
    const noteId = context.noteId;
    const remoteNow = getRemoteNote(noteId);
    const localBlocks = cloneBlocks(context.localBlocks);
    const localTitle = normalizeTitle(context.localTitle || context.remoteTitle);
    const requestId = newId('req');
    const payload = remoteNow ? {
      request_id: requestId,
      action: 'save_blocks',
      note_id: noteId,
      base_rev: remoteNow.rev,
      title: localTitle,
      blocks: localBlocks,
      summary: '冲突解决：本地覆盖'
    } : {
      request_id: requestId,
      action: 'create_note',
      note_id: noteId,
      title: localTitle,
      blocks: localBlocks,
      summary: '冲突解决：重新创建'
    };
    if (state.activeNoteId === noteId) {
      state.blocks = cloneBlocks(localBlocks);
      state.title = localTitle;
      state.baseRev = remoteNow ? remoteNow.rev : 0;
      state.baseBlocks = remoteNow ? cloneBlocks(remoteNow.blocks) : [];
      state.baseTitle = remoteNow ? (remoteNow.title || '') : '';
      state.dirty = true;
      state.activeBlockId = state.blocks.length ? state.blocks[0].id : null;
      el.noteTitle.value = state.title;
      renderEditor();
    }
    setPending(noteId, {
      request_id: requestId,
      type: remoteNow ? 'save' : 'create',
      submitted_blocks_json: JSON.stringify(localBlocks),
      started_at: nowIso()
    });
    const draft = state.drafts[noteId];
    if (draft) draft.conflict = null;
    writeJsonStorage(STORAGE.drafts, state.drafts);
    closeConflictModal();
    try {
      await sendWebhook(payload);
      toast('已提交覆盖请求，等待工作流发布');
    } catch (err) {
      const d = state.drafts[noteId];
      if (d) d.pending = null;
      writeJsonStorage(STORAGE.drafts, state.drafts);
      updateBadges();
      toast('提交失败：' + (err && err.message ? err.message : String(err)));
    }
  }

  async function deleteActiveNote() {
    if (!state.activeNoteId) return;
    const noteId = state.activeNoteId;
    const draft = state.drafts[noteId];
    if (draft && draft.pending) {
      toast('当前有等待中的同步请求，请稍后再删除');
      return;
    }
    const remote = getRemoteNote(noteId);
    const title = state.title || (remote && remote.title) || '未命名笔记';
    if (!window.confirm('确定删除「' + title + '」吗？')) return;
    if (!remote) {
      clearLocalDraft(noteId);
      selectInitialNote();
      toast('已删除本地草稿');
      return;
    }
    if (!state.webhookUrl) {
      toast('需要先配置 Webhook 才能删除记事本中的笔记');
      return;
    }
    const requestId = newId('req');
    const payload = {
      request_id: requestId,
      action: 'delete_note',
      note_id: noteId,
      base_rev: remote.rev,
      summary: '删除笔记'
    };
    setPending(noteId, {
      request_id: requestId,
      type: 'delete',
      submitted_blocks_json: JSON.stringify(cloneBlocks(state.blocks)),
      started_at: nowIso()
    });
    try {
      await sendWebhook(payload);
      toast('删除请求已提交，等待工作流发布');
    } catch (err) {
      const d = state.drafts[noteId];
      if (d) d.pending = null;
      writeJsonStorage(STORAGE.drafts, state.drafts);
      updateBadges();
      renderNoteList();
      toast('删除提交失败：' + (err && err.message ? err.message : String(err)));
    }
  }

  function openNewNoteModal() {
    el.newNoteTitleInput.value = '';
    el.newNoteModal.classList.remove('hidden');
    setTimeout(() => el.newNoteTitleInput.focus(), 40);
  }
  function closeNewNoteModal() {
    el.newNoteModal.classList.add('hidden');
  }
  function createNewNote() {
    const title = normalizeTitle(el.newNoteTitleInput.value);
    if (!String(el.newNoteTitleInput.value || '').trim()) {
      toast('请输入笔记标题');
      return;
    }
    const noteId = newId('note');
    const block = { id: newId('b'), type: 'action', speaker: '', text: '' };
    const draft = {
      note_id: noteId,
      title: title,
      base_title: '',
      base_rev: 0,
      base_blocks: [],
      blocks: [block],
      dirty: true,
      pending: null,
      conflict: null,
      updated_at: nowIso()
    };
    state.drafts[noteId] = draft;
    writeJsonStorage(STORAGE.drafts, state.drafts);
    closeNewNoteModal();
    loadNote(noteId);
    persistDraftNow();
    toast('已创建本地笔记，编辑后点击「同步到记事本」');
  }

  function renderActivity() {
    el.activityList.replaceChildren();
    const activity = (state.remote && Array.isArray(state.remote.activity)) ? state.remote.activity : [];
    if (!activity.length) {
      const empty = document.createElement('div');
      empty.className = 'diff-empty';
      empty.textContent = '暂无操作记录';
      el.activityList.appendChild(empty);
      return;
    }
    activity.forEach((item) => {
      const row = document.createElement('div');
      row.className = 'activity-item';
      const top = document.createElement('div');
      top.className = 'activity-top';
      const actor = document.createElement('span');
      const role = String(item.actor || 'system');
      actor.className = 'activity-actor ' + (role === 'agent' ? 'agent' : role === 'user' ? 'user' : '');
      actor.textContent = role === 'agent' ? 'AGENT' : role === 'user' ? 'USER' : role.toUpperCase();
      const time = document.createElement('span');
      time.className = 'activity-time';
      time.textContent = formatTime(item.time);
      top.appendChild(actor);
      top.appendChild(time);
      const title = document.createElement('div');
      title.className = 'activity-title';
      title.textContent = item.action || '操作';
      const summary = document.createElement('div');
      summary.className = 'activity-summary';
      summary.textContent = (item.note_title ? '《' + String(item.note_title).replace(/^《|》$/g, '') + '》 · ' : '') + (item.summary || '');
      row.appendChild(top);
      row.appendChild(title);
      row.appendChild(summary);
      el.activityList.appendChild(row);
    });
  }

  function historySourceLabel(source) {
    const s = String(source || '');
    if (s === 'agent') return '智能体';
    if (s === 'user') return '用户';
    if (s === 'local') return '本地草稿';
    if (s === 'seed') return '初始';
    if (s === 'workflow') return '工作流';
    return s || '系统';
  }

  function renderHistory() {
    el.historyList.replaceChildren();
    if (!state.activeNoteId) {
      el.historyDiff.replaceChildren();
      el.restoreRevBtn.classList.add('hidden');
      return;
    }
    const remote = getRemoteNote(state.activeNoteId);
    const remoteHistory = remote && Array.isArray(remote.history) ? remote.history : [];
    const localHistory = Array.isArray(state.localHistory[state.activeNoteId]) ? state.localHistory[state.activeNoteId] : [];
    const items = [];
    remoteHistory.forEach((h) => {
      items.push({
        kind: 'remote',
        rev: h.rev,
        source: h.source || 'workflow',
        sourceLabel: historySourceLabel(h.source),
        summary: h.summary || '',
        created_at: h.created_at || '',
        title: h.title || (remote && remote.title) || '',
        blocks: cloneBlocks(h.blocks)
      });
    });
    localHistory.forEach((h) => {
      items.push({
        kind: 'local',
        rev: h.local_rev || '',
        source: 'local',
        sourceLabel: '本地草稿',
        summary: h.summary || '本地草稿',
        created_at: h.created_at || '',
        title: h.title || state.title,
        blocks: cloneBlocks(h.blocks)
      });
    });
    items.sort((a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime());
    state.historyItems = items;
    if (!items.length) {
      const empty = document.createElement('div');
      empty.className = 'diff-empty';
      empty.textContent = '暂无版本记录';
      el.historyList.appendChild(empty);
      el.historyDiff.replaceChildren();
      el.restoreRevBtn.classList.add('hidden');
      return;
    }
    items.forEach((item, index) => {
      const row = document.createElement('div');
      row.className = 'history-item' + (state.historySelection === index ? ' active' : '');
      const line = document.createElement('div');
      line.className = 'history-line';
      const rev = document.createElement('span');
      rev.className = 'history-rev';
      rev.textContent = item.kind === 'remote' ? 'r' + item.rev : item.rev.slice(0, 12);
      const src = document.createElement('span');
      src.className = 'history-source ' + (item.source === 'agent' ? 'agent' : item.source === 'user' || item.source === 'local' ? 'user' : '');
      src.textContent = item.sourceLabel;
      const time = document.createElement('span');
      time.className = 'history-time';
      time.textContent = formatTime(item.created_at);
      line.appendChild(rev);
      line.appendChild(src);
      line.appendChild(time);
      const summary = document.createElement('div');
      summary.className = 'history-summary';
      summary.textContent = item.summary || '（无说明）';
      row.appendChild(line);
      row.appendChild(summary);
      row.addEventListener('click', () => {
        state.historySelection = index;
        renderHistorySelection();
        renderHistory();
      });
      el.historyList.appendChild(row);
    });
    if (state.historySelection !== null && !items[state.historySelection]) state.historySelection = null;
    renderHistorySelection();
  }

  function renderHistorySelection() {
    const item = state.historyItems && state.historySelection !== null ? state.historyItems[state.historySelection] : null;
    if (!item) {
      el.historyDetailTitle.textContent = '选择一个版本查看 diff';
      el.historyDiff.replaceChildren();
      const hint = document.createElement('div');
      hint.className = 'diff-empty';
      hint.textContent = '点击上方任意版本，与当前编辑内容对比。';
      el.historyDiff.appendChild(hint);
      el.restoreRevBtn.classList.add('hidden');
      return;
    }
    const label = item.kind === 'remote' ? 'r' + item.rev : '本地草稿';
    el.historyDetailTitle.textContent = label + ' · ' + item.sourceLabel + ' → 当前编辑内容';
    renderDiff(el.historyDiff, item.blocks, state.blocks, '（与当前内容一致）');
    el.restoreRevBtn.classList.remove('hidden');
    el.restoreRevBtn.textContent = '把此版本载入为本地草稿';
  }

  function restoreSelectedHistory() {
    const item = state.historyItems && state.historySelection !== null ? state.historyItems[state.historySelection] : null;
    if (!item) return;
    const remote = getRemoteNote(state.activeNoteId);
    if (!remote) {
      toast('请先同步当前笔记，再恢复历史版本');
      return;
    }
    state.blocks = cloneBlocks(item.blocks);
    state.title = item.title || remote.title || state.title;
    state.baseRev = remote.rev;
    state.baseBlocks = cloneBlocks(remote.blocks);
    state.baseTitle = remote.title || '';
    state.dirty = true;
    state.activeBlockId = state.blocks.length ? state.blocks[0].id : null;
    el.noteTitle.value = state.title;
    renderEditor();
    persistDraftNow();
    addLocalHistory('恢复历史版本 ' + (item.kind === 'remote' ? 'r' + item.rev : '本地草稿'));
    renderHistory();
    updateBadges();
    toast('已把历史版本载入为本地草稿；点击「同步到记事本」生成新版本');
  }

  function loadSetup() {
    const saved = readJsonStorage(STORAGE.setup, {});
    state.webhookUrl = String(saved.webhookUrl || '').trim();
    state.chatEmbedUrl = String(saved.chatEmbedUrl || '').trim();
  }

  function writeSetup() {
    writeJsonStorage(STORAGE.setup, { webhookUrl: state.webhookUrl, chatEmbedUrl: state.chatEmbedUrl });
  }

  function applyChat() {
    if (state.chatEmbedUrl) {
      el.chatFrame.src = state.chatEmbedUrl;
      el.chatFrame.classList.remove('hidden');
      el.chatSetup.classList.add('hidden');
      el.chatUrlInput.value = state.chatEmbedUrl;
    } else {
      el.chatFrame.removeAttribute('src');
      el.chatFrame.classList.add('hidden');
      el.chatSetup.classList.remove('hidden');
    }
  }

  function openSetupModal() {
    el.webhookUrlInput.value = state.webhookUrl || '';
    el.setupChatInput.value = state.chatEmbedUrl || '';
    el.setupModal.classList.remove('hidden');
    setTimeout(() => el.webhookUrlInput.focus(), 40);
  }
  function closeSetupModal() {
    el.setupModal.classList.add('hidden');
  }
  function saveSetupModal() {
    const webhook = el.webhookUrlInput.value.trim();
    const chat = el.setupChatInput.value.trim();
    if (webhook && !/^https?:\/\//i.test(webhook)) {
      toast('Webhook 地址必须以 http:// 或 https:// 开头');
      return;
    }
    if (chat && !/^https?:\/\//i.test(chat)) {
      toast('Agent 地址必须以 http:// 或 https:// 开头');
      return;
    }
    state.webhookUrl = webhook;
    state.chatEmbedUrl = chat;
    writeSetup();
    applyChat();
    closeSetupModal();
    updateBadges();
    toast('连接设置已保存');
  }
  function saveChatInline() {
    const chat = el.chatUrlInput.value.trim();
    if (chat && !/^https?:\/\//i.test(chat)) {
      toast('请输入以 http:// 或 https:// 开头的地址');
      return;
    }
    state.chatEmbedUrl = chat;
    writeSetup();
    applyChat();
    toast('Agent 嵌入地址已保存');
  }

  function switchTab(tabName) {
    state.activeTab = tabName;
    el.tabs.forEach((tab) => tab.classList.toggle('active', tab.dataset.tab === tabName));
    Object.keys(el.panes).forEach((key) => {
      el.panes[key].classList.toggle('hidden', key !== tabName);
    });
    if (tabName === 'history') renderHistory();
    if (tabName === 'activity') renderActivity();
  }

  function bindEvents() {
    el.newNoteBtn.addEventListener('click', openNewNoteModal);
    el.newNoteCancel.addEventListener('click', closeNewNoteModal);
    el.newNoteCreate.addEventListener('click', createNewNote);
    el.newNoteTitleInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') { event.preventDefault(); createNewNote(); }
      else if (event.key === 'Escape') closeNewNoteModal();
    });
    el.newNoteModal.addEventListener('click', (event) => { if (event.target === el.newNoteModal) closeNewNoteModal(); });

    el.syncBadge.title = '点击立即刷新 notebook.json';
    el.syncBadge.style.cursor = 'pointer';
    el.syncBadge.addEventListener('click', () => { loadRemote(false); });
    el.setupBtn.addEventListener('click', openSetupModal);
    el.setupCancel.addEventListener('click', closeSetupModal);
    el.setupSave.addEventListener('click', saveSetupModal);
    el.setupModal.addEventListener('click', (event) => { if (event.target === el.setupModal) closeSetupModal(); });

    el.chatUrlSave.addEventListener('click', saveChatInline);
    el.chatUrlInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') { event.preventDefault(); saveChatInline(); }
    });

    el.noteTitle.addEventListener('input', () => {
      state.title = el.noteTitle.value;
      state.dirty = true;
      updateBadges();
      persistDraftSoon();
    });
    el.noteTitle.addEventListener('change', () => renderNoteList());
    el.saveDraftBtn.addEventListener('click', () => saveDraftNow('手动保存本地草稿'));
    el.syncBtn.addEventListener('click', syncActiveNote);
    el.deleteNoteBtn.addEventListener('click', deleteActiveNote);
    el.blockTypeSelect.addEventListener('change', changeActiveBlockType);
    el.addBlockBtn.addEventListener('click', addBlockAfterActive);
    el.deleteBlockBtn.addEventListener('click', () => { if (state.activeBlockId) deleteBlock(state.activeBlockId); });
    el.undoBtn.addEventListener('click', undo);
    el.redoBtn.addEventListener('click', redo);
    el.sendCommandBtn.addEventListener('click', sendCommand);
    el.commandInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') { event.preventDefault(); sendCommand(); }
    });
    el.quickRow.addEventListener('click', (event) => {
      const btn = event.target.closest('button[data-command]');
      if (!btn) return;
      el.commandInput.value = btn.dataset.command || '';
      sendCommand();
    });
    el.pendingChip.addEventListener('click', () => {
      const draft = getActiveDraft();
      if (!draft || !draft.pending) return;
      if (!window.confirm('当前仍在等待 Dify 工作流发布结果，确定清除等待状态吗？')) return;
      draft.pending = null;
      writeJsonStorage(STORAGE.drafts, state.drafts);
      updateBadges();
      renderNoteList();
      toast('已清除等待状态；可刷新查看远端版本');
    });
    el.tabs.forEach((tab) => tab.addEventListener('click', () => switchTab(tab.dataset.tab)));
    el.restoreRevBtn.addEventListener('click', restoreSelectedHistory);
    el.conflictClose.addEventListener('click', closeConflictModal);
    el.conflictAdoptRemote.addEventListener('click', conflictAdoptRemote);
    el.conflictOverwrite.addEventListener('click', conflictOverwriteLocal);
    el.conflictModal.addEventListener('click', (event) => { if (event.target === el.conflictModal) closeConflictModal(); });
    document.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      if (!el.setupModal.classList.contains('hidden')) closeSetupModal();
      if (!el.newNoteModal.classList.contains('hidden')) closeNewNoteModal();
      if (!el.conflictModal.classList.contains('hidden')) closeConflictModal();
    });
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) loadRemote(true);
    });
  }

  function startPolling() {
    clearInterval(state.pollTimer);
    state.pollTimer = setInterval(() => {
      if (document.visibilityState === 'visible') loadRemote(true);
    }, CONFIG.pollMs);
  }

  async function init() {
    loadSetup();
    state.drafts = readJsonStorage(STORAGE.drafts, {});
    state.localHistory = readJsonStorage(STORAGE.localHistory, {});
    bindEvents();
    applyChat();
    await loadRemote(false);
    if (!state.activeNoteId) selectInitialNote();
    renderActivity();
    renderHistory();
    updateBadges();
    startPolling();
  }

  init();
})();
