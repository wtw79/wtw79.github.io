(() => {
  'use strict';

  const STORAGE_KEY = 'screenplayStudio.workspace.v1';
  const TYPE_LABEL = {
    scene_heading: '场景标题',
    action: '动作',
    dialogue: '对白',
    narration: '旁白',
    note: '批注'
  };

  const $ = (id) => document.getElementById(id);
  const el = {
    newProjectBtn: $('newProjectBtn'),
    importBtn: $('importBtn'),
    helpBtn: $('helpBtn'),
    projectList: $('projectList'),
    projectTitle: $('projectTitle'),
    saveBadge: $('saveBadge'),
    copyBtn: $('copyBtn'),
    exportTxtBtn: $('exportTxtBtn'),
    exportJsonBtn: $('exportJsonBtn'),
    deleteProjectBtn: $('deleteProjectBtn'),
    blockTypeSelect: $('blockTypeSelect'),
    addBlockBtn: $('addBlockBtn'),
    deleteBlockBtn: $('deleteBlockBtn'),
    undoBtn: $('undoBtn'),
    redoBtn: $('redoBtn'),
    wordCount: $('wordCount'),
    editor: $('editor'),
    agentConfigured: $('agentConfigured'),
    agentChangeBtn: $('agentChangeBtn'),
    agentSetup: $('agentSetup'),
    agentUrlInput: $('agentUrlInput'),
    agentUrlSave: $('agentUrlSave'),
    agentFrame: $('agentFrame'),
    toast: $('toast'),
    newProjectModal: $('newProjectModal'),
    newProjectTitleInput: $('newProjectTitleInput'),
    newProjectCancel: $('newProjectCancel'),
    newProjectCreate: $('newProjectCreate'),
    importModal: $('importModal'),
    importFileInput: $('importFileInput'),
    importFileName: $('importFileName'),
    importTitleInput: $('importTitleInput'),
    importTextInput: $('importTextInput'),
    importReplaceCurrent: $('importReplaceCurrent'),
    importCancel: $('importCancel'),
    importConfirm: $('importConfirm'),
    helpModal: $('helpModal'),
    helpClose: $('helpClose')
  };

  const state = {
    projects: [],
    activeId: null,
    agentUrl: '',
    activeBlockId: null,
    undoStack: [],
    redoStack: [],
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
  function cloneBlocks(blocks) {
    return (Array.isArray(blocks) ? blocks : []).map((b) => ({
      id: String(b.id || newId('b')),
      type: TYPE_LABEL[b.type] ? b.type : 'action',
      speaker: String(b.speaker || ''),
      text: String(b.text || '')
    }));
  }
  function normalizeProject(raw, fallbackTitle) {
    const data = raw && typeof raw === 'object' ? raw : {};
    const title = normalizeTitle(data.title || fallbackTitle || '未命名剧本');
    let blocks = cloneBlocks(data.blocks);
    if (!blocks.length && typeof data.text === 'string' && data.text.trim()) {
      blocks = parseScreenplayText(data.text, title).blocks;
    }
    return {
      id: String(data.id || newId('project')),
      title: title,
      blocks: blocks,
      updated_at: nowIso()
    };
  }
  function currentProject() {
    return state.projects.find((p) => p.id === state.activeId) || null;
  }
  function showToast(message) {
    el.toast.textContent = message;
    el.toast.classList.add('show');
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => el.toast.classList.remove('show'), 2500);
  }
  function timeLabel(date) {
    const d = date || new Date();
    const pad = (n) => String(n).padStart(2, '0');
    return pad(d.getHours()) + ':' + pad(d.getMinutes());
  }

  function persistNow() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        projects: state.projects.map((p) => ({
          id: p.id,
          title: p.title,
          blocks: cloneBlocks(p.blocks),
          updated_at: p.updated_at || nowIso()
        })),
        activeId: state.activeId,
        agentUrl: state.agentUrl || ''
      }));
      el.saveBadge.textContent = '已自动保存 ' + timeLabel(new Date());
      el.saveBadge.classList.remove('saving');
    } catch (_) {
      el.saveBadge.textContent = '本地保存失败';
      el.saveBadge.classList.add('saving');
      showToast('浏览器本地存储写入失败，请导出 JSON 备份');
    }
  }

  function persistSoon() {
    if (state.activeId) {
      const p = currentProject();
      if (p) p.updated_at = nowIso();
    }
    el.saveBadge.textContent = '保存中…';
    el.saveBadge.classList.add('saving');
    clearTimeout(state.saveTimer);
    state.saveTimer = setTimeout(persistNow, 380);
  }

  function safeFileName(name) {
    return normalizeTitle(name).replace(/[\\/:*?"<>|]/g, '_').slice(0, 80);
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

  function scriptToText(project) {
    const lines = [];
    lines.push('# ' + normalizeTitle(project.title));
    lines.push('');
    (project.blocks || []).forEach((block) => {
      const text = String(block.text || '').trim();
      if (!text) return;
      if (block.type === 'scene_heading') lines.push(text);
      else if (block.type === 'dialogue') lines.push((String(block.speaker || '').trim() || '角色') + '：' + text);
      else if (block.type === 'narration') lines.push('旁白：' + text);
      else if (block.type === 'note') lines.push('【批注】' + text);
      else lines.push(text);
      lines.push('');
    });
    return lines.join('\n').trim() + '\n';
  }

  function sceneHeadingMatch(line) {
    const s = String(line || '').trim().replace(/^#{1,3}\s*/, '');
    return /^(?:场景\s*[0-9一二三四五六七八九十百]+|第[0-9一二三四五六七八九十百]+场|(?:内|外)景(?:\s|$)|INT\.?|EXT\.?)/i.test(s);
  }

  function parseScreenplayText(raw, fallbackTitle) {
    const text = String(raw || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
    const lines = text.split('\n');
    const hasScene = lines.some((line) => sceneHeadingMatch(line));
    const metaPrefixes = new Set(['类型', '时长', '人物', '视觉母题', '片名', '主题', '一句话卖点', '导演', '编剧', '出品', '年份', '集数', '题材']);
    const blocks = [];
    let actionBuf = [];
    let title = '';
    let started = !hasScene;

    function add(type, value, speaker) {
      const cleaned = String(value || '').trim();
      if (!cleaned) return;
      blocks.push({
        id: newId('b'),
        type: TYPE_LABEL[type] ? type : 'action',
        speaker: type === 'dialogue' ? String(speaker || '角色').trim() : '',
        text: cleaned
      });
    }
    function flushAction() {
      if (!actionBuf.length) return;
      const joined = actionBuf.join(' ').trim();
      actionBuf = [];
      if (joined) add('action', joined);
    }

    for (let rawLine of lines) {
      const line = rawLine.trim();
      if (!line) { flushAction(); continue; }
      if (/^#\s+/.test(line) && !/^#{2,}/.test(line)) {
        if (!title) title = line.replace(/^#\s+/, '').trim().replace(/^《|》$/g, '');
        continue;
      }
      if (/^#{2,3}\s+/.test(line)) {
        const heading = line.replace(/^#{2,3}\s+/, '').trim();
        if (sceneHeadingMatch(heading)) {
          flushAction();
          started = true;
          add('scene_heading', heading);
          continue;
        }
        if (hasScene && !started) continue;
        if (started) { flushAction(); add('note', heading); }
        continue;
      }
      if (hasScene && !started) {
        if (sceneHeadingMatch(line)) {
          started = true;
          flushAction();
          add('scene_heading', line.replace(/^#{1,3}\s*/, ''));
        }
        continue;
      }
      if (sceneHeadingMatch(line)) {
        flushAction();
        add('scene_heading', line.replace(/^#{1,3}\s*/, ''));
        continue;
      }
      if (/^>\s?/.test(line)) {
        flushAction();
        add('note', line.replace(/^>\s?/, ''));
        continue;
      }
      const noteLabel = line.match(/^【(?:批注|注释|设定|备注)】\s*(.*)$/);
      if (noteLabel) {
        flushAction();
        add('note', noteLabel[1]);
        continue;
      }
      if (/^【.+】$/.test(line)) {
        flushAction();
        add('note', line.replace(/^【|】$/g, ''));
        continue;
      }
      if (/^[-*•]\s+/.test(line)) {
        actionBuf.push(line.replace(/^[-*•]\s+/, ''));
        continue;
      }
      const dialogue = line.match(/^([^\s：:，。！？；、”"'（）()【】]{1,12})[：:]\s*(.*)$/);
      if (dialogue) {
        const prefix = dialogue[1].trim();
        const rest = (dialogue[2] || '').trim();
        if (metaPrefixes.has(prefix)) continue;
        flushAction();
        if (['旁白', '画外音', 'OS', 'VO'].includes(prefix)) add('narration', rest);
        else add('dialogue', rest, prefix);
        continue;
      }
      actionBuf.push(line);
    }
    flushAction();
    if (!title) title = normalizeTitle(fallbackTitle || '导入的剧本');
    if (!blocks.length) add('action', text.trim());
    return { id: newId('project'), title: title, blocks: blocks, updated_at: nowIso() };
  }

  function extractFencedContent(raw) {
    const source = String(raw || '').replace(/^\uFEFF/, '');
    const matches = Array.from(source.matchAll(/```[^\n]*\n([\s\S]*?)```/g))
      .map((m) => String(m[1] || '').trim())
      .filter(Boolean);
    if (!matches.length) return source.trim();
    const withScene = matches.find((t) => /场景|第.+场|内景|外景|^#\s/m.test(t));
    if (withScene) return withScene;
    return matches.sort((a, b) => b.length - a.length)[0];
  }

  function parseImportContent(raw, fallbackTitle) {
    const text = extractFencedContent(raw);
    if (!text) return [];
    if (text[0] === '{' || text[0] === '[') {
      try {
        const data = JSON.parse(text);
        const projects = [];
        if (data && Array.isArray(data.projects)) {
          data.projects.forEach((item) => {
            const p = normalizeProject(item, fallbackTitle);
            if (p.blocks.length) projects.push(p);
          });
        } else if (data && Array.isArray(data.blocks)) {
          projects.push(normalizeProject(data, fallbackTitle));
        } else if (Array.isArray(data)) {
          if (data.length && data.every((item) => item && typeof item === 'object' && typeof item.type === 'string')) {
            projects.push(normalizeProject({ title: fallbackTitle, blocks: data }, fallbackTitle));
          } else {
            data.forEach((item) => {
              if (item && typeof item === 'object' && Array.isArray(item.blocks)) {
                projects.push(normalizeProject(item, fallbackTitle));
              }
            });
          }
        }
        if (projects.length) return projects;
      } catch (_) { /* fall back to text parsing */ }
    }
    return [parseScreenplayText(text, fallbackTitle)];
  }

  function renderProjectList() {
    el.projectList.replaceChildren();
    if (!state.projects.length) {
      const empty = document.createElement('div');
      empty.className = 'history-summary';
      empty.textContent = '还没有剧本，点击上方新建或导入。';
      el.projectList.appendChild(empty);
      return;
    }
    state.projects.forEach((project) => {
      const item = document.createElement('div');
      item.className = 'note-item' + (project.id === state.activeId ? ' active' : '');
      const title = document.createElement('div');
      title.className = 'note-item-title';
      title.textContent = normalizeTitle(project.title);
      const meta = document.createElement('div');
      meta.className = 'note-item-meta';
      meta.textContent = (project.blocks || []).length + ' 块';
      item.appendChild(title);
      item.appendChild(meta);
      item.addEventListener('click', () => loadProject(project.id));
      el.projectList.appendChild(item);
    });
  }

  function updateWordCount() {
    const project = currentProject();
    const text = project ? project.blocks.map((b) => b.text || '').join('') : '';
    el.wordCount.textContent = text.replace(/\s/g, '').length + ' 字';
  }

  function updateControls() {
    const hasProject = Boolean(currentProject());
    el.copyBtn.disabled = !hasProject;
    el.exportTxtBtn.disabled = !hasProject;
    el.exportJsonBtn.disabled = !hasProject;
    el.deleteProjectBtn.disabled = !hasProject;
    el.projectTitle.disabled = !hasProject;
    el.blockTypeSelect.disabled = !hasProject;
    el.addBlockBtn.disabled = !hasProject;
    el.deleteBlockBtn.disabled = !hasProject;
    el.undoBtn.disabled = !hasProject;
    el.redoBtn.disabled = !hasProject;
  }

  function loadProject(projectId) {
    if (!projectId || projectId === state.activeId) return;
    if (state.activeId) persistNow();
    const project = state.projects.find((p) => p.id === projectId);
    if (!project) return;
    state.activeId = projectId;
    state.undoStack = [];
    state.redoStack = [];
    state.activeBlockId = project.blocks.length ? project.blocks[0].id : null;
    el.projectTitle.value = project.title || '';
    renderEditor();
    renderProjectList();
    updateWordCount();
    updateControls();
    persistNow();
  }

  function setActiveBlock(blockId) {
    state.activeBlockId = blockId;
    Array.from(el.editor.querySelectorAll('.block')).forEach((node) => {
      node.classList.toggle('active', node.dataset.id === blockId);
    });
    const project = currentProject();
    const block = project ? project.blocks.find((b) => b.id === blockId) : null;
    if (block) el.blockTypeSelect.value = block.type;
  }

  function renderEditor() {
    el.editor.replaceChildren();
    const project = currentProject();
    if (!project) {
      const paper = document.createElement('div');
      paper.className = 'paper';
      const empty = document.createElement('div');
      empty.className = 'diff-empty';
      empty.style.padding = '48px 0';
      empty.style.textAlign = 'center';
      empty.textContent = '还没有剧本。点击左侧「新建剧本」或「导入剧本」开始。';
      paper.appendChild(empty);
      el.editor.appendChild(paper);
      return;
    }
    const paper = document.createElement('div');
    paper.className = 'paper';
    if (!project.blocks.length) {
      const empty = document.createElement('div');
      empty.className = 'diff-empty';
      empty.style.padding = '48px 0';
      empty.style.textAlign = 'center';
      empty.textContent = '当前剧本暂无内容，点击上方「插入块」开始写作。';
      paper.appendChild(empty);
      el.editor.appendChild(paper);
      return;
    }
    if (!project.blocks.some((b) => b.id === state.activeBlockId)) {
      state.activeBlockId = project.blocks[0].id;
    }
    project.blocks.forEach((block) => {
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
        persistSoon();
        updateWordCount();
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
          persistSoon();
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
    const active = project.blocks.find((b) => b.id === state.activeBlockId);
    if (active) el.blockTypeSelect.value = active.type;
  }

  function pushUndo() {
    const project = currentProject();
    if (!project) return;
    state.undoStack.push({ blocks: cloneBlocks(project.blocks), activeBlockId: state.activeBlockId });
    if (state.undoStack.length > 50) state.undoStack.shift();
    state.redoStack = [];
  }

  function undo() {
    const project = currentProject();
    const previous = state.undoStack.pop();
    if (!project || !previous) return;
    state.redoStack.push({ blocks: cloneBlocks(project.blocks), activeBlockId: state.activeBlockId });
    project.blocks = previous.blocks;
    state.activeBlockId = previous.activeBlockId;
    renderEditor();
    updateWordCount();
    persistSoon();
    renderProjectList();
  }

  function redo() {
    const project = currentProject();
    const next = state.redoStack.pop();
    if (!project || !next) return;
    state.undoStack.push({ blocks: cloneBlocks(project.blocks), activeBlockId: state.activeBlockId });
    project.blocks = next.blocks;
    state.activeBlockId = next.activeBlockId;
    renderEditor();
    updateWordCount();
    persistSoon();
    renderProjectList();
  }

  function addBlockAfterActive() {
    const project = currentProject();
    if (!project) return;
    const type = el.blockTypeSelect.value || 'action';
    const block = { id: newId('b'), type: type, speaker: type === 'dialogue' ? '角色' : '', text: '' };
    pushUndo();
    const index = project.blocks.findIndex((b) => b.id === state.activeBlockId);
    if (index < 0) project.blocks.push(block);
    else project.blocks.splice(index + 1, 0, block);
    state.activeBlockId = block.id;
    renderEditor();
    updateWordCount();
    persistSoon();
    renderProjectList();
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
    const project = currentProject();
    if (!project) return;
    const index = project.blocks.findIndex((b) => b.id === blockId);
    if (index < 0) return;
    pushUndo();
    project.blocks.splice(index, 1);
    state.activeBlockId = project.blocks[Math.max(0, index - 1)] ? project.blocks[Math.max(0, index - 1)].id : null;
    renderEditor();
    updateWordCount();
    persistSoon();
    renderProjectList();
  }

  function changeBlockType() {
    const project = currentProject();
    if (!project) return;
    const block = project.blocks.find((b) => b.id === state.activeBlockId);
    if (!block) return;
    const nextType = el.blockTypeSelect.value;
    if (block.type === nextType) return;
    pushUndo();
    block.type = nextType;
    if (nextType === 'dialogue' && !block.speaker) block.speaker = '角色';
    if (nextType !== 'dialogue') block.speaker = '';
    renderEditor();
    persistSoon();
    renderProjectList();
  }

  function createBlankProject(title) {
    const block = { id: newId('b'), type: 'action', speaker: '', text: '' };
    const project = {
      id: newId('project'),
      title: normalizeTitle(title),
      blocks: [block],
      updated_at: nowIso()
    };
    state.projects.unshift(project);
    state.activeId = project.id;
    state.activeBlockId = block.id;
    state.undoStack = [];
    state.redoStack = [];
    el.projectTitle.value = project.title;
    renderEditor();
    renderProjectList();
    updateWordCount();
    updateControls();
    persistNow();
  }

  function deleteActiveProject() {
    const project = currentProject();
    if (!project) return;
    if (!window.confirm('确定删除本地剧本「' + normalizeTitle(project.title) + '」吗？此操作只影响当前浏览器，无法撤销。')) return;
    const index = state.projects.findIndex((p) => p.id === project.id);
    state.projects.splice(index, 1);
    if (!state.projects.length) {
      state.activeId = null;
      state.activeBlockId = null;
      state.undoStack = [];
      state.redoStack = [];
      el.projectTitle.value = '';
      renderEditor();
      renderProjectList();
      updateWordCount();
      updateControls();
      persistNow();
      showToast('已删除本地剧本');
      return;
    }
    const next = state.projects[Math.min(index, state.projects.length - 1)];
    state.activeId = null;
    loadProject(next.id);
    showToast('已删除本地剧本');
  }

  function openNewProjectModal() {
    el.newProjectTitleInput.value = '';
    el.newProjectModal.classList.remove('hidden');
    setTimeout(() => el.newProjectTitleInput.focus(), 40);
  }
  function closeNewProjectModal() {
    el.newProjectModal.classList.add('hidden');
  }
  function confirmNewProject() {
    const title = el.newProjectTitleInput.value.trim();
    if (!title) {
      showToast('请输入剧本标题');
      return;
    }
    closeNewProjectModal();
    createBlankProject(title);
    showToast('已新建本地剧本');
  }

  function openImportModal() {
    el.importFileInput.value = '';
    el.importFileName.textContent = '未选择文件';
    el.importTitleInput.value = '';
    el.importTextInput.value = '';
    el.importReplaceCurrent.checked = false;
    const hasProject = Boolean(currentProject());
    el.importReplaceCurrent.disabled = !hasProject;
    el.importModal.classList.remove('hidden');
    setTimeout(() => el.importTextInput.focus(), 40);
  }
  function closeImportModal() {
    el.importModal.classList.add('hidden');
  }
  let importFileBase = '';
  function handleImportFile(event) {
    const file = event.target.files && event.target.files[0];
    if (!file) return;
    importFileBase = file.name.replace(/\.[^.]+$/, '');
    el.importFileName.textContent = file.name + '（' + Math.max(1, Math.round(file.size / 1024)) + ' KB）';
    if (!el.importTitleInput.value.trim()) el.importTitleInput.value = importFileBase;
    const reader = new FileReader();
    reader.onload = () => {
      el.importTextInput.value = String(reader.result || '');
      showToast('文件已读入，可检查后点击导入');
    };
    reader.onerror = () => showToast('读取文件失败');
    reader.readAsText(file, 'utf-8');
  }
  function confirmImport() {
    const text = el.importTextInput.value.trim();
    if (!text) {
      showToast('请选择文件或粘贴剧本文本');
      return;
    }
    const fallbackTitle = el.importTitleInput.value.trim() || importFileBase || '导入的剧本';
    let imported = [];
    try {
      imported = parseImportContent(text, fallbackTitle);
    } catch (err) {
      showToast('导入解析失败：' + (err && err.message ? err.message : '格式不支持'));
      return;
    }
    imported = (imported || []).filter((p) => p && p.blocks && p.blocks.length);
    if (!imported.length) {
      showToast('没有解析到可导入的剧本内容');
      return;
    }
    const replaceCurrent = el.importReplaceCurrent.checked && currentProject();
    if (replaceCurrent) {
      const current = currentProject();
      current.title = imported[0].title || fallbackTitle;
      current.blocks = imported[0].blocks;
      current.updated_at = nowIso();
      state.undoStack = [];
      state.redoStack = [];
      state.activeBlockId = current.blocks[0] ? current.blocks[0].id : null;
      el.projectTitle.value = current.title;
      if (imported.length > 1) {
        imported.slice(1).forEach((p) => state.projects.unshift(p));
      }
      renderEditor();
      renderProjectList();
      updateWordCount();
      persistNow();
      closeImportModal();
      showToast('已导入并覆盖当前剧本');
      return;
    }
    imported.forEach((project) => {
      project.id = newId('project');
      project.blocks = project.blocks.map((b) => ({ ...b, id: newId('b') }));
      state.projects.unshift(project);
    });
    const first = imported[0];
    state.activeId = first.id;
    state.activeBlockId = first.blocks[0] ? first.blocks[0].id : null;
    state.undoStack = [];
    state.redoStack = [];
    el.projectTitle.value = first.title;
    renderEditor();
    renderProjectList();
    updateWordCount();
    updateControls();
    persistNow();
    closeImportModal();
    showToast(imported.length > 1 ? '已导入 ' + imported.length + ' 部剧本' : '已导入剧本');
  }

  function openHelpModal() { el.helpModal.classList.remove('hidden'); }
  function closeHelpModal() { el.helpModal.classList.add('hidden'); }

  function copyProjectText() {
    const project = currentProject();
    if (!project) return;
    const text = scriptToText(project);
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(() => showToast('已复制剧本文本')).catch(() => fallbackCopy(text));
    } else {
      fallbackCopy(text);
    }
  }
  function fallbackCopy(text) {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand('copy');
      showToast('已复制剧本文本');
    } catch (_) {
      showToast('复制失败，请手动导出 TXT');
    }
    ta.remove();
  }
  function exportTxt() {
    const project = currentProject();
    if (!project) return;
    downloadFile(safeFileName(project.title) + '.txt', scriptToText(project), 'text/plain;charset=utf-8');
    showToast('已导出 TXT');
  }
  function exportJson() {
    const project = currentProject();
    if (!project) return;
    const data = { title: normalizeTitle(project.title), blocks: cloneBlocks(project.blocks) };
    downloadFile(safeFileName(project.title) + '.json', JSON.stringify(data, null, 2), 'application/json;charset=utf-8');
    showToast('已导出 JSON');
  }

  function applyAgentUI() {
    if (state.agentUrl) {
      el.agentFrame.src = state.agentUrl;
      el.agentFrame.classList.remove('hidden');
      el.agentSetup.classList.add('hidden');
      el.agentConfigured.classList.remove('hidden');
      el.agentUrlInput.value = state.agentUrl;
    } else {
      el.agentFrame.removeAttribute('src');
      el.agentFrame.classList.add('hidden');
      el.agentSetup.classList.remove('hidden');
      el.agentConfigured.classList.add('hidden');
    }
  }
  function saveAgentUrl() {
    const value = el.agentUrlInput.value.trim();
    if (value && !/^https?:\/\//i.test(value)) {
      showToast('请输入以 http:// 或 https:// 开头的 Agent 嵌入地址');
      return;
    }
    state.agentUrl = value;
    persistNow();
    applyAgentUI();
    if (value) showToast('已加载 Agent 对话');
    else showToast('已清除 Agent 地址');
  }

  function bindEvents() {
    el.newProjectBtn.addEventListener('click', openNewProjectModal);
    el.newProjectCancel.addEventListener('click', closeNewProjectModal);
    el.newProjectCreate.addEventListener('click', confirmNewProject);
    el.newProjectTitleInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') { event.preventDefault(); confirmNewProject(); }
      else if (event.key === 'Escape') closeNewProjectModal();
    });
    el.newProjectModal.addEventListener('click', (event) => { if (event.target === el.newProjectModal) closeNewProjectModal(); });

    el.importBtn.addEventListener('click', openImportModal);
    el.importCancel.addEventListener('click', closeImportModal);
    el.importConfirm.addEventListener('click', confirmImport);
    el.importFileInput.addEventListener('change', handleImportFile);
    el.importModal.addEventListener('click', (event) => { if (event.target === el.importModal) closeImportModal(); });

    el.helpBtn.addEventListener('click', openHelpModal);
    el.helpClose.addEventListener('click', closeHelpModal);
    el.helpModal.addEventListener('click', (event) => { if (event.target === el.helpModal) closeHelpModal(); });

    el.projectTitle.addEventListener('input', () => {
      const project = currentProject();
      if (!project) return;
      project.title = el.projectTitle.value;
      persistSoon();
    });
    el.projectTitle.addEventListener('change', () => renderProjectList());

    el.copyBtn.addEventListener('click', copyProjectText);
    el.exportTxtBtn.addEventListener('click', exportTxt);
    el.exportJsonBtn.addEventListener('click', exportJson);
    el.deleteProjectBtn.addEventListener('click', deleteActiveProject);

    el.blockTypeSelect.addEventListener('change', changeBlockType);
    el.addBlockBtn.addEventListener('click', addBlockAfterActive);
    el.deleteBlockBtn.addEventListener('click', () => { if (state.activeBlockId) deleteBlock(state.activeBlockId); });
    el.undoBtn.addEventListener('click', undo);
    el.redoBtn.addEventListener('click', redo);

    el.agentUrlSave.addEventListener('click', saveAgentUrl);
    el.agentUrlInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') { event.preventDefault(); saveAgentUrl(); }
    });
    el.agentChangeBtn.addEventListener('click', () => {
      el.agentConfigured.classList.add('hidden');
      el.agentSetup.classList.remove('hidden');
      el.agentFrame.classList.add('hidden');
      el.agentUrlInput.value = state.agentUrl || '';
      setTimeout(() => el.agentUrlInput.focus(), 40);
    });

    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        if (!el.newProjectModal.classList.contains('hidden')) closeNewProjectModal();
        if (!el.importModal.classList.contains('hidden')) closeImportModal();
        if (!el.helpModal.classList.contains('hidden')) closeHelpModal();
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        event.preventDefault();
        persistNow();
        showToast('已保存到当前浏览器');
      }
    });
  }


  async function init() {
    bindEvents();
    let loaded = false;
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const saved = JSON.parse(raw);
        if (saved && Array.isArray(saved.projects) && saved.projects.length) {
          state.projects = saved.projects.map((p) => normalizeProject(p, p.title));
          state.agentUrl = String(saved.agentUrl || '');
          const aid = saved.activeId && state.projects.some((p) => p.id === saved.activeId) ? saved.activeId : state.projects[0].id;
          state.activeId = aid;
          const project = currentProject();
          state.activeBlockId = project && project.blocks[0] ? project.blocks[0].id : null;
          el.projectTitle.value = project ? (project.title || '') : '';
          loaded = true;
        }
      }
    } catch (_) { loaded = false; }

    if (!loaded) {
      try {
        const res = await fetch('./seed.json', { cache: 'no-store' });
        if (res.ok) {
          const data = await res.json();
          if (data && Array.isArray(data.projects)) {
            state.projects = data.projects.map((p) => normalizeProject(p, p.title));
          }
        }
      } catch (_) { /* offline seed load failure is fine */ }
      if (!state.projects.length) {
        state.projects = [{
          id: newId('project'),
          title: '未命名剧本',
          blocks: [{ id: newId('b'), type: 'action', speaker: '', text: '' }],
          updated_at: nowIso()
        }];
      }
      state.activeId = state.projects[0].id;
      const project = currentProject();
      state.activeBlockId = project && project.blocks[0] ? project.blocks[0].id : null;
      el.projectTitle.value = project ? (project.title || '') : '';
      persistNow();
    }

    el.agentUrlInput.value = state.agentUrl || '';
    applyAgentUI();
    renderProjectList();
    renderEditor();
    updateWordCount();
    updateControls();
    el.saveBadge.textContent = '已自动保存 ' + timeLabel(new Date());
    el.saveBadge.classList.remove('saving');
  }

  init();
})();
