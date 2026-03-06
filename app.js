/**
 * Gestor de Tareas — v1.1
 * - Lista de pendientes y completadas
 * - Búsqueda y filtros
 * - Cronómetro por tarea (countdown desde tiempo estimado)
 * - Notificaciones locales al llegar a 00:00:00 (opcional)
 * - Subtareas por cada tarea
 * - Etiquetas
 * - Ordenación configurable
 * - Persistencia en localStorage
 */
(function () {
  const $ = (sel, ctx = document) => ctx.querySelector(sel);
  const $$ = (sel, ctx = document) => Array.from(ctx.querySelectorAll(sel));

  const taskForm = $('#taskForm');
  const estH = $('#estH');
  const estM = $('#estM');
  const estS = $('#estS');
  const labelsInput = $('#labels');
  const dueDateInput = $('#dueDate');
  const taskList = $('#tasksUl');
  const emptyState = $('#emptyState');
  const template = $('#taskItemTemplate');
  const filterBtns = $$('.chip[data-filter]');
  const searchInput = $('#searchInput');
  const sortSelect = $('#sortSelect');

  const exportBtn = $('#exportBtn');
  const importInput = $('#importInput');
  const clearAllBtn = $('#clearAllBtn');
  const notifyBtn = $('#notifyBtn');
  const darkToggleBtn = $('#darkToggleBtn');

  // Modal de edición para tareas existentes
  const editModal = $('#editModal');
  const editForm = $('#editForm');
  const editId = $('#editId');
  const editTitle = $('#editTitle');
  const editPriority = $('#editPriority');
  const editEstH = $('#editEstH');
  const editEstM = $('#editEstM');
  const editEstS = $('#editEstS');
  const editLabels = $('#editLabels');
  const editDueDate = $('#editDueDate');
  const editNotes = $('#editNotes');
  const editSubtasksList = $('#editSubtasksList');
  const editSubtaskInput = $('#editSubtaskInput');
  const editSubtaskAddBtn = $('#editSubtaskAddBtn');

  const STORAGE_KEY = 'task_manager_v1';
  const NOTIF_KEY = 'task_manager_notifications';
  const DARK_KEY = 'task_manager_dark_mode';

  /** @typedef {Object} Subtask */
  /** @property {string} id */
  /** @property {string} title */
  /** @property {boolean} done */
  /** @property {number} createdAt */

  /** @typedef {Object} Task */
  /** @property {string} id */
  /** @property {string} title */
  /** @property {string} notes */
  /** @property {"alta"|"media"|"baja"} priority */
  /** @property {number} estimateMs */
  /** @property {number} createdAt */
  /** @property {number|null} completedAt */
  /** @property {number|null} dueDate timestamp de la fecha de vencimiento */
  /** @property {number} elapsedMs acumulado cuando está pausado */
  /** @property {number|null} startedAt timestamp si está corriendo */
  /** @property {boolean} archived */
  /** @property {string[]} labels */
  /** @property {Subtask[]} subtasks */
  /** @property {boolean} notifiedAtZero */

  /** @type {Task[]} */
  let tasks = [];

  let currentFilter = 'todas';
  let currentQuery = '';
  let currentSort = 'recientes';
  let notificationsEnabled = false;

  function uid() { return Math.random().toString(36).slice(2) + Date.now().toString(36); }

  function load() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      const notifRaw = localStorage.getItem(NOTIF_KEY);
      notificationsEnabled = !!JSON.parse(notifRaw || 'false');
      updateNotifyBtnUI();

      if (!raw) return [];
      const data = JSON.parse(raw);
      if (!Array.isArray(data)) return [];
      // normalización v1.1
      return data.map(t => ({
        labels: [],
        subtasks: [],
        notifiedAtZero: false,
        dueDate: null,
        ...t,
        labels: Array.isArray(t.labels) ? t.labels : (typeof t.labels === 'string' ? splitLabels(t.labels) : []),
        subtasks: Array.isArray(t.subtasks) ? t.subtasks : [],
        notifiedAtZero: !!t.notifiedAtZero,
      }));
    } catch { return []; }
  }
  function save() { localStorage.setItem(STORAGE_KEY, JSON.stringify(tasks)); }

  function ms(h = 0, m = 0, s = 0) {
    h = Number(h || 0); m = Number(m || 0); s = Number(s || 0);
    if (h < 0 || m < 0 || s < 0) return 0;
    if (m > 59) m = 59; if (s > 59) s = 59;
    return (h * 3600 + m * 60 + s) * 1000;
  }

  function fmt(ms) {
    const neg = ms < 0; ms = Math.abs(ms);
    const h = Math.floor(ms / 3600000); ms %= 3600000;
    const m = Math.floor(ms / 60000); ms %= 60000;
    const s = Math.floor(ms / 1000);
    const pad = n => String(n).padStart(2, '0');
    return (neg ? '-' : '') + `${pad(h)}:${pad(m)}:${pad(s)}`;
  }

  function now() { return Date.now(); }

  function formatDueDate(timestamp) {
    if (!timestamp) return '';
    const date = new Date(timestamp);
    const today = new Date();
    const tomorrow = new Date(today);
    tomorrow.setDate(tomorrow.getDate() + 1);

    const dt = new Intl.DateTimeFormat('es-DO', { dateStyle: 'medium' });

    if (date.toDateString() === today.toDateString()) return 'Vence hoy';
    if (date.toDateString() === tomorrow.toDateString()) return 'Vence mañana';
    return `Vence: ${dt.format(date)}`;
  }

  function isOverdue(t) {
    if (!t.dueDate || isDone(t)) return false;
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const dueDate = new Date(t.dueDate);
    dueDate.setHours(0, 0, 0, 0);
    return dueDate < today;
  }

  function isUpcoming(t) {
    if (!t.dueDate || isDone(t)) return false;
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const tomorrow = new Date(today);
    tomorrow.setDate(tomorrow.getDate() + 7);
    const dueDate = new Date(t.dueDate);
    dueDate.setHours(0, 0, 0, 0);
    return dueDate >= today && dueDate <= tomorrow;
  }

  function remainingFor(t) {
    const runningDelta = t.startedAt ? (now() - t.startedAt) : 0;
    const used = t.elapsedMs + runningDelta;
    return t.estimateMs - used;
  }

  function isDone(t) { return !!t.completedAt; }

  function splitLabels(str) {
    return (str || '')
      .split(',')
      .map(s => s.trim())
      .filter(Boolean)
      .map(s => s.toLowerCase());
  }

  function addTask(data) {
    const t = {
      id: uid(),
      title: data.title.trim(),
      notes: (data.notes || '').trim(),
      priority: data.priority || 'media',
      estimateMs: data.estimateMs || 0,
      createdAt: now(),
      completedAt: null,
      dueDate: data.dueDate || null,
      elapsedMs: 0,
      startedAt: null,
      archived: false,
      labels: Array.isArray(data.labels) ? data.labels : splitLabels(data.labels || ''),
      subtasks: [],
      notifiedAtZero: false,
    };
    tasks.unshift(t);
    save();
    render();
  }

  function toggleComplete(id, checked) {
    const t = tasks.find(x => x.id === id); if (!t) return;
    if (checked) {
      if (t.startedAt) {
        t.elapsedMs += now() - t.startedAt;
        t.startedAt = null;
      }
      t.completedAt = now();
    } else {
      t.completedAt = null;
    }
    save();
    renderRow(id);
  }

  function startPause(id) {
    const t = tasks.find(x => x.id === id); if (!t) return;
    if (isDone(t)) return;
    if (t.startedAt) {
      t.elapsedMs += now() - t.startedAt;
      t.startedAt = null;
    } else {
      t.startedAt = now();
    }
    save();
    renderRow(id);
  }

  function resetTimer(id) {
    const t = tasks.find(x => x.id === id); if (!t) return;
    t.elapsedMs = 0; t.startedAt = null; t.completedAt = null; t.notifiedAtZero = false;
    save();
    renderRow(id);
  }

  // Renderiza la lista de subtareas dentro del modal (en vivo)
  function renderModalSubtasks(taskId) {
    const t = tasks.find(x => x.id === taskId); if (!t) return;
    editSubtasksList.innerHTML = '';
    for (const s of (t.subtasks || [])) {
      const li = document.createElement('li');
      li.className = 'modal-subtask-item';

      const cb = document.createElement('input');
      cb.type = 'checkbox'; cb.checked = !!s.done;
      cb.addEventListener('change', () => {
        s.done = cb.checked;
        txt.classList.toggle('done', s.done);
        save();
        renderRow(taskId);
      });

      const txt = document.createElement('span');
      txt.className = 'st-txt' + (s.done ? ' done' : '');
      txt.textContent = s.title;

      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'ghost st-del';
      del.title = 'Eliminar subtarea';
      del.textContent = '✖';
      del.addEventListener('click', () => {
        const i = t.subtasks.findIndex(u => u.id === s.id);
        if (i >= 0) t.subtasks.splice(i, 1);
        save();
        renderRow(taskId);
        renderModalSubtasks(taskId);
      });

      li.appendChild(cb); li.appendChild(txt); li.appendChild(del);
      editSubtasksList.appendChild(li);
    }
  }

  function editTask(id) {
    const t = tasks.find(x => x.id === id); if (!t) return;

    // Pre-cargar datos en el modal
    editId.value = t.id;
    editTitle.value = t.title;
    editPriority.value = t.priority || 'media';
    editLabels.value = (t.labels || []).join(', ');
    editNotes.value = t.notes || '';
    editDueDate.value = t.dueDate ? new Date(t.dueDate).toISOString().split('T')[0] : '';

    // Pre-cargar tiempo estimado (H:M:S)
    const estTotalSec = Math.floor((t.estimateMs || 0) / 1000);
    const eH = Math.floor(estTotalSec / 3600);
    const eM = Math.floor((estTotalSec % 3600) / 60);
    const eS = estTotalSec % 60;
    editEstH.value = eH || '';
    editEstM.value = eM || '';
    editEstS.value = eS || '';

    // Pre-cargar subtareas
    editSubtaskInput.value = '';
    renderModalSubtasks(id);

    editModal.showModal();
    editTitle.focus();
  }

  function closeEditModal() {
    editModal.close();
    editForm.reset();
    editSubtasksList.innerHTML = '';
  }

  function deleteTask(id) {
    const idx = tasks.findIndex(x => x.id === id); if (idx < 0) return;
    const ok = confirm('¿Eliminar esta tarea? Esta acción no se puede deshacer.');
    if (!ok) return;
    tasks.splice(idx, 1);
    save();
    render();
  }

  // Subtareas API
  function addSubtask(taskId, title) {
    const t = tasks.find(x => x.id === taskId); if (!t) return;
    const st = { id: uid(), title: title.trim(), done: false, createdAt: now() };
    if (!st.title) return;
    t.subtasks.push(st);
    save();
    renderRow(taskId);
  }
  function toggleSubtask(taskId, subId, done) {
    const t = tasks.find(x => x.id === taskId); if (!t) return;
    const s = t.subtasks.find(u => u.id === subId); if (!s) return;
    s.done = !!done;
    save();
    renderRow(taskId);
  }
  function deleteSubtask(taskId, subId) {
    const t = tasks.find(x => x.id === taskId); if (!t) return;
    const i = t.subtasks.findIndex(u => u.id === subId); if (i < 0) return;
    t.subtasks.splice(i, 1);
    save();
    renderRow(taskId);
  }

  // ===== Plan 3: Estadísticas globales =====
  function updateStats() {
    const total = tasks.length;
    const done = tasks.filter(t => isDone(t)).length;
    const pending = total - done;
    // Tiempo total acumulado en todas las tareas
    const totalMs = tasks.reduce((acc, t) => {
      const running = t.startedAt ? (now() - t.startedAt) : 0;
      return acc + t.elapsedMs + running;
    }, 0);

    const el = id => document.getElementById(id);
    if (el('statTotal')) el('statTotal').textContent = total;
    if (el('statPending')) el('statPending').textContent = pending;
    if (el('statDone')) el('statDone').textContent = done;
    if (el('statTime')) el('statTime').textContent = fmt(totalMs);
  }

  function matchesFilter(t) {
    if (currentFilter === 'pendientes') return !isDone(t);
    if (currentFilter === 'completadas') return isDone(t);
    return true;
  }

  function matchesQuery(t) {
    if (!currentQuery) return true;
    const q = currentQuery.toLowerCase();
    return t.title.toLowerCase().includes(q) || t.notes.toLowerCase().includes(q);
  }

  function sortTasks(list) {
    const priorityRank = { alta: 0, media: 1, baja: 2 };
    if (currentSort === 'recientes') {
      list.sort((a, b) => b.createdAt - a.createdAt);
    } else if (currentSort === 'prioridad') {
      list.sort((a, b) => {
        const pa = priorityRank[a.priority] ?? 9;
        const pb = priorityRank[b.priority] ?? 9;
        if (pa !== pb) return pa - pb; // alta primero
        // pendientes antes que completadas
        if (isDone(a) !== isDone(b)) return isDone(a) ? 1 : -1;
        return b.createdAt - a.createdAt;
      });
    } else if (currentSort === 'estimadoAsc') {
      list.sort((a, b) => (a.estimateMs || 0) - (b.estimateMs || 0));
    } else if (currentSort === 'restanteAsc') {
      list.sort((a, b) => remainingFor(a) - remainingFor(b));
    } else if (currentSort === 'tituloAZ') {
      list.sort((a, b) => a.title.localeCompare(b.title, 'es', { sensitivity: 'base' }));
    }
  }

  function render() {
    const visible = tasks.filter(t => matchesFilter(t) && matchesQuery(t));
    sortTasks(visible);

    taskList.innerHTML = '';
    if (visible.length === 0) { emptyState.style.display = 'block'; }
    else { emptyState.style.display = 'none'; }

    for (const t of visible) {
      const node = renderTaskItem(t);
      taskList.appendChild(node);
    }
    updateStats();
  }

  function renderRow(id) {
    const li = taskList.querySelector(`li[data-id="${id}"]`);
    if (!li) { render(); return; }
    const t = tasks.find(x => x.id === id); if (!t) { li.remove(); return; }
    const node = renderTaskItem(t);
    li.replaceWith(node);
  }

  function renderTaskItem(t) {
    const node = template.content.firstElementChild.cloneNode(true);
    node.dataset.id = t.id;
    const toggle = $('.toggle', node);
    const title = $('.title', node);
    const notes = $('.notes', node);
    const dueDateEl = $('.due-date', node);
    const labelsWrap = $('.labels', node);
    const priority = $('.badge.priority', node);
    const status = $('.status-badge', node);
    const remaining = $('.remaining', node);
    const startBtn = $('.start', node);
    const resetBtn = $('.reset', node);
    const editBtn = $('.edit', node);
    const deleteBtn = $('.delete', node);
    const timestamps = $('.timestamps', node);

    // Subtareas elems
    const subtasksUl = $('.subtasks-ul', node);
    const subInput = $('.subtask-input', node);
    const subAddBtn = $('.add-subtask', node);
    // Progreso subtareas
    const progressWrap = $('.subtask-progress', node);
    const progressFill = $('.subtask-progress-fill', node);
    const progressLabel = $('.subtask-progress-label', node);

    toggle.checked = isDone(t);
    title.textContent = t.title;
    notes.textContent = t.notes || '';

    // Renderizar fecha de vencimiento
    const dueDateText = formatDueDate(t.dueDate);
    if (dueDateText) {
      dueDateEl.textContent = dueDateText;
      dueDateEl.classList.remove('overdue', 'upcoming');
      if (isOverdue(t)) {
        dueDateEl.classList.add('overdue');
      } else if (isUpcoming(t)) {
        dueDateEl.classList.add('upcoming');
      }
    } else {
      dueDateEl.textContent = '';
    }

    labelsWrap.innerHTML = '';
    for (const lb of (t.labels || [])) {
      const span = document.createElement('span');
      span.className = 'label-chip';
      span.textContent = `#${lb}`;
      labelsWrap.appendChild(span);
    }

    priority.textContent = `P: ${t.priority}`;
    priority.dataset.priority = t.priority;

    status.textContent = isDone(t) ? 'Completada' : 'Pendiente';
    status.className = 'status-badge ' + (isDone(t) ? 'done' : 'pending');

    const r = remainingFor(t);
    remaining.textContent = fmt(r);
    remaining.classList.toggle('overdue', r < 0);

    startBtn.textContent = t.startedAt ? '⏸️' : '▶️';

    const created = new Date(t.createdAt);
    const completed = t.completedAt ? new Date(t.completedAt) : null;
    const dt = new Intl.DateTimeFormat('es-DO', { dateStyle: 'medium', timeStyle: 'short' });
    timestamps.textContent = completed
      ? `Creada: ${dt.format(created)} · Finalizada: ${dt.format(completed)}`
      : `Creada: ${dt.format(created)}`;

    // Render subtasks
    subtasksUl.innerHTML = '';
    for (const s of (t.subtasks || [])) {
      const li = document.createElement('li');
      li.className = 'subtask-item';
      const cb = document.createElement('input'); cb.type = 'checkbox'; cb.checked = !!s.done;
      const txt = document.createElement('span'); txt.className = 'txt' + (s.done ? ' done' : ''); txt.textContent = s.title;
      const del = document.createElement('button'); del.className = 'ghost del'; del.title = 'Eliminar subtarea'; del.textContent = '✖';

      cb.addEventListener('change', () => toggleSubtask(t.id, s.id, cb.checked));
      del.addEventListener('click', () => deleteSubtask(t.id, s.id));

      li.appendChild(cb); li.appendChild(txt); li.appendChild(del);
      subtasksUl.appendChild(li);
    }

    // Barra de progreso subtareas
    const stTotal = (t.subtasks || []).length;
    if (stTotal > 0) {
      const stDone = t.subtasks.filter(s => s.done).length;
      const pct = Math.round((stDone / stTotal) * 100);
      progressWrap.style.display = 'flex';
      progressFill.style.width = `${pct}%`;
      progressFill.classList.remove('low', 'medium', 'high');
      if (pct < 33) progressFill.classList.add('low');
      else if (pct < 66) progressFill.classList.add('medium');
      else progressFill.classList.add('high');
      progressLabel.textContent = `${stDone}/${stTotal} ✓`;
    } else {
      progressWrap.style.display = 'none';
    }

    // Eventos
    subAddBtn.addEventListener('click', () => {
      const v = subInput.value.trim(); if (!v) return;
      addSubtask(t.id, v); subInput.value = ''; subInput.focus();
    });
    subInput.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') { ev.preventDefault(); subAddBtn.click(); }
    });

    toggle.addEventListener('change', e => toggleComplete(t.id, e.target.checked));
    startBtn.addEventListener('click', () => startPause(t.id));
    resetBtn.addEventListener('click', () => resetTimer(t.id));
    editBtn.addEventListener('click', () => editTask(t.id));
    deleteBtn.addEventListener('click', () => deleteTask(t.id));

    return node;
  }

  // Notificaciones
  function updateNotifyBtnUI() {
    if (!notifyBtn) return;
    notifyBtn.classList.toggle('active', notificationsEnabled);
    notifyBtn.textContent = notificationsEnabled ? '🔔 Recordatorios (ON)' : '🔕 Recordatorios (OFF)';
  }
  async function requestNotifications() {
    try {
      if (!('Notification' in window)) {
        alert('Este navegador no soporta notificaciones.');
        return false;
      }
      if (Notification.permission === 'granted') return true;
      if (Notification.permission === 'denied') return false;
      const perm = await Notification.requestPermission();
      return perm === 'granted';
    } catch { return false; }
  }
  function notify(title, body) {
    try {
      if (!notificationsEnabled) return;
      if (!('Notification' in window)) return;
      if (Notification.permission !== 'granted') return;
      const n = new Notification(title, { body });
      setTimeout(() => n.close && n.close(), 7000);
    } catch { }
  }

  // Ticker para actualizar el cronómetro y disparar notificaciones
  setInterval(() => {
    $$('#tasksUl > li').forEach(li => {
      const id = li.dataset.id;
      const t = tasks.find(x => x.id === id);
      if (!t) return;
      const remEl = $('.remaining', li);
      const val = remainingFor(t);
      remEl.textContent = fmt(val);
      remEl.classList.toggle('overdue', val < 0);

      // Notificación al cruzar 0
      if (!isDone(t) && !t.notifiedAtZero && t.estimateMs > 0 && val <= 0) {
        notify('Tiempo cumplido', `La tarea "${t.title}" alcanzó su tiempo estimado.`);
        t.notifiedAtZero = true;
        save();
      }
    });
  }, 500);

  // Handlers UI
  taskForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const title = $('#title').value.trim();
    if (!title) { alert('El título es obligatorio.'); return; }
    const priority = $('#priority').value;
    const estimateMs = ms(estH.value, estM.value, estS.value);
    const notes = $('#notes').value;
    const labels = labelsInput.value;
    const dueDateStr = dueDateInput.value;
    let dueDate = null;
    if (dueDateStr) {
      dueDate = new Date(dueDateStr).getTime();
    }

    addTask({ title, notes, priority, estimateMs, labels, dueDate });
    taskForm.reset();
  });

  filterBtns.forEach(btn => {
    btn.addEventListener('click', () => {
      filterBtns.forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      currentFilter = btn.dataset.filter;
      render();
    });
  });

  searchInput.addEventListener('input', () => {
    currentQuery = searchInput.value.trim();
    render();
  });

  sortSelect.addEventListener('change', () => {
    currentSort = sortSelect.value;
    render();
  });

  exportBtn.addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(tasks, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = 'tareas.json';
    document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 0);
  });

  importInput.addEventListener('change', async (e) => {
    const file = e.target.files?.[0]; if (!file) return;
    try {
      const text = await file.text();
      const data = JSON.parse(text);
      if (!Array.isArray(data)) throw new Error('Formato no válido');
      const valid = data.every(o => typeof o.id === 'string' && typeof o.title === 'string');
      if (!valid) throw new Error('Contenido inválido');
      tasks = data.map(t => ({ labels: [], subtasks: [], notifiedAtZero: false, ...t }));
      save();
      render();
      alert('Tareas importadas correctamente.');
    } catch (err) {
      alert('Error al importar: ' + err.message);
    } finally {
      e.target.value = '';
    }
  });

  clearAllBtn.addEventListener('click', () => {
    const ok = confirm('¿Seguro que quieres borrar TODAS las tareas?');
    if (!ok) return;
    tasks = [];
    save();
    render();
  });

  notifyBtn.addEventListener('click', async () => {
    const granted = await requestNotifications();
    notificationsEnabled = granted;
    localStorage.setItem(NOTIF_KEY, JSON.stringify(!!granted));
    updateNotifyBtnUI();
    if (!granted) {
      alert('No se pudo activar. Revisa los permisos del navegador.');
    }
  });

  // === Listeners del Modal de Edición ===
  // Cerrar con botón ✕ y Cancelar
  $('#editModalClose').addEventListener('click', closeEditModal);
  $('#editModalCancel').addEventListener('click', closeEditModal);

  // Agregar subtarea desde el modal en tiempo real
  editSubtaskAddBtn.addEventListener('click', () => {
    const title = editSubtaskInput.value.trim();
    if (!title) { editSubtaskInput.focus(); return; }
    const taskId = editId.value;
    const t = tasks.find(x => x.id === taskId); if (!t) return;
    t.subtasks.push({ id: uid(), title, done: false, createdAt: now() });
    save();
    renderRow(taskId);
    renderModalSubtasks(taskId);
    editSubtaskInput.value = '';
    editSubtaskInput.focus();
  });

  // Enter en el input de nueva subtarea del modal
  editSubtaskInput.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') { ev.preventDefault(); editSubtaskAddBtn.click(); }
  });

  // Cerrar al hacer click en el backdrop (fuera de .modal-card)
  editModal.addEventListener('click', (e) => {
    const card = editModal.querySelector('.modal-card');
    if (!card.contains(e.target)) closeEditModal();
  });

  // Cerrar con ESC (el <dialog> lo hace nativo, pero limpiamos el form)
  editModal.addEventListener('cancel', (e) => {
    e.preventDefault();
    closeEditModal();
  });

  // Guardar cambios al enviar el formulario del modal
  editForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const id = editId.value;
    const t = tasks.find(x => x.id === id); if (!t) return;

    const newTitle = editTitle.value.trim();
    if (!newTitle) { editTitle.focus(); return; }

    t.title = newTitle;
    t.notes = editNotes.value.trim();
    t.priority = editPriority.value;
    t.estimateMs = ms(editEstH.value, editEstM.value, editEstS.value);
    t.labels = splitLabels(editLabels.value);

    const dueDateStr = editDueDate.value;
    t.dueDate = dueDateStr ? new Date(dueDateStr).getTime() : null;

    save();
    renderRow(id);
    closeEditModal();
  });

  // === Modo Oscuro ===
  let darkMode = false;

  function applyDarkMode(enabled) {
    darkMode = enabled;
    document.documentElement.setAttribute('data-theme', enabled ? 'dark' : 'light');
    if (darkToggleBtn) {
      darkToggleBtn.textContent = enabled ? '🌙 Modo oscuro' : '☀️ Modo claro';
      darkToggleBtn.classList.toggle('active', enabled);
    }
    localStorage.setItem(DARK_KEY, JSON.stringify(enabled));
  }

  darkToggleBtn && darkToggleBtn.addEventListener('click', () => applyDarkMode(!darkMode));

  // Restaurar preferencia de tema al cargar
  try {
    const savedDark = JSON.parse(localStorage.getItem(DARK_KEY) || 'false');
    applyDarkMode(!!savedDark);
  } catch { applyDarkMode(false); }

  // Init
  tasks = load();
  render();
})();
