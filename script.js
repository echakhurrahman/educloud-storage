(() => {
  'use strict';

  const CONFIG = window.APP_CONFIG;
  document.title = `${CONFIG.appName} — ${CONFIG.institutionName}`;
  const DB_NAME = CONFIG.databaseName;
  const DB_VERSION = CONFIG.databaseVersion;
  const ACCEPTED = new Set(CONFIG.allowedExtensions.map((extension) => extension.toLowerCase()));
  const INITIAL_BUCKETS = CONFIG.defaultBuckets;

  const el = (id) => document.getElementById(id);
  const ui = {
    buckets: el('bucketList'), crumbs: el('breadcrumbs'), title: el('pageTitle'), subtitle: el('pageSubtitle'),
    bucketLabel: el('currentBucketLabel'), status: el('bucketStatus'), dropPath: el('dropPath'), area: el('fileArea'),
    count: el('itemCount'), listTitle: el('listTitle'), search: el('searchInput'), modal: el('modalRoot'), toast: el('toastRegion'),
    total: el('storageTotal'), caption: el('storageCaption'), bar: el('storageBar')
  };
  let db;
  let buckets = [];
  let entries = [];
  let activeBucket = null;
  let currentFolder = null;
  let activeObjectUrl = null;

  function openDatabase() {
    return new Promise((resolve, reject) => {
      if (!('indexedDB' in window)) return reject(new Error('Browser ini tidak mendukung IndexedDB.'));
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const database = request.result;
        if (!database.objectStoreNames.contains('buckets')) database.createObjectStore('buckets', { keyPath: 'id' });
        if (!database.objectStoreNames.contains('entries')) {
          const store = database.createObjectStore('entries', { keyPath: 'id' });
          store.createIndex('bucketId', 'bucketId', { unique: false });
          store.createIndex('parentId', 'parentId', { unique: false });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error('Database tidak dapat dibuka.'));
      request.onblocked = () => reject(new Error('Tutup tab aplikasi lain untuk memperbarui database.'));
    });
  }

  function requestResult(request) {
    return new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error('Operasi penyimpanan gagal.'));
    });
  }

  function transactionDone(tx) {
    return new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Transaksi penyimpanan gagal.'));
      tx.onabort = () => reject(tx.error || new Error('Transaksi penyimpanan dibatalkan.'));
    });
  }

  async function refreshData() {
    const tx = db.transaction(['buckets', 'entries'], 'readonly');
    const [bucketRows, entryRows] = await Promise.all([
      requestResult(tx.objectStore('buckets').getAll()), requestResult(tx.objectStore('entries').getAll())
    ]);
    await transactionDone(tx);
    buckets = bucketRows.sort((a, b) => a.createdAt - b.createdAt);
    entries = entryRows;
    if (!buckets.some((b) => b.id === activeBucket)) activeBucket = buckets[0]?.id ?? null;
    if (currentFolder && !entries.some((entry) => entry.id === currentFolder && entry.bucketId === activeBucket)) currentFolder = null;
  }

  async function seedIfEmpty() {
    if (buckets.length) return;
    const tx = db.transaction(['buckets', 'entries'], 'readwrite');
    const bucketStore = tx.objectStore('buckets');
    const entryStore = tx.objectStore('entries');
    for (const item of INITIAL_BUCKETS) {
      const bucket = { id: makeId(), name: item.name, createdAt: Date.now() + INITIAL_BUCKETS.indexOf(item) };
      bucketStore.add(bucket);
      for (const name of item.folders) entryStore.add({ id: makeId(), bucketId: bucket.id, parentId: null, type: 'folder', name, createdAt: Date.now() });
    }
    await transactionDone(tx);
    await refreshData();
  }

  function makeId() {
    return crypto.randomUUID ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  }
  function currentBucket() { return buckets.find((bucket) => bucket.id === activeBucket) || null; }
  function directChildren(parentId, bucketId = activeBucket) {
    return entries.filter((entry) => entry.bucketId === bucketId && (entry.parentId || null) === (parentId || null));
  }
  function descendants(parentId, bucketId = activeBucket) {
    const output = [];
    for (const child of directChildren(parentId, bucketId)) {
      output.push(child);
      if (child.type === 'folder') output.push(...descendants(child.id, bucketId));
    }
    return output;
  }
  function folderPath(folderId) {
    const parts = [];
    let cursor = entries.find((entry) => entry.id === folderId);
    while (cursor) {
      parts.unshift(cursor.name);
      cursor = cursor.parentId ? entries.find((entry) => entry.id === cursor.parentId) : null;
    }
    return parts;
  }
  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
  }
  function formatBytes(bytes) {
    if (!bytes) return '0 B';
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
    return `${(bytes / (1024 ** index)).toLocaleString('id-ID', { maximumFractionDigits: index ? 1 : 0 })} ${units[index]}`;
  }
  function formatDate(timestamp) {
    return new Intl.DateTimeFormat('id-ID', { day: '2-digit', month: 'short', year: 'numeric' }).format(new Date(timestamp));
  }
  function extension(name) { return name.includes('.') ? name.split('.').pop().toLowerCase() : ''; }
  function fileKind(entry) {
    const ext = extension(entry.name);
    if (entry.type === 'folder') return { label: 'Folder', className: 'folder' };
    if (ext === 'pdf') return { label: 'PDF', className: 'pdf' };
    if (ext === 'docx') return { label: 'DOCX', className: 'docx' };
    if (ext === 'xlsx') return { label: 'XLSX', className: 'xlsx' };
    return { label: ext === 'jpeg' ? 'JPEG' : 'JPG', className: 'image' };
  }
  function iconSvg(kind) {
    if (kind === 'folder') return '<svg viewBox="0 0 24 24"><path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/><path d="M3.8 10h16"/></svg>';
    if (kind === 'image') return '<svg viewBox="0 0 24 24"><rect x="3.5" y="4" width="17" height="16" rx="2"/><circle cx="9" cy="9" r="1.5"/><path d="m4 17 5-5 3 3 3-4 5 6"/></svg>';
    return '<svg viewBox="0 0 24 24"><path d="M6 3.5h8l4 4V20a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4.5a1 1 0 0 1 1-1Z"/><path d="M14 3.5v5h5M8 13h8M8 16h8"/></svg>';
  }
  function render() {
    const bucket = currentBucket();
    renderSidebar();
    renderBreadcrumbs();
    const path = folderPath(currentFolder);
    if (!bucket) {
      ui.title.textContent = 'Belum ada bucket';
      ui.bucketLabel.textContent = 'BUCKET';
      ui.status.textContent = 'Tidak ada bucket';
      ui.dropPath.textContent = 'Buat bucket untuk mulai menyimpan file';
      ui.listTitle.textContent = 'Isi bucket';
      ui.count.textContent = '0 item';
      ui.area.innerHTML = emptyMarkup('Belum ada bucket', 'Buat bucket baru untuk mulai menyimpan dokumen.');
      setActionState(true);
      return;
    }
    setActionState(false);
    ui.title.textContent = bucket.name;
    ui.bucketLabel.textContent = bucket.name.toUpperCase();
    ui.status.textContent = 'Bucket aktif';
    ui.subtitle.textContent = currentFolder ? `Folder ${path.join(' / ')} — kelola dokumen Anda.` : 'Kelola file dan folder akademik Anda dengan mudah.';
    ui.dropPath.textContent = `Unggah ke ${bucket.name}/${path.length ? `${path.join('/')}/` : ''}`;
    const query = ui.search.value.trim().toLocaleLowerCase('id');
    const searching = query.length > 0;
    const visible = searching
      ? entries.filter((entry) => entry.bucketId === activeBucket && entry.name.toLocaleLowerCase('id').includes(query))
      : directChildren(currentFolder);
    const ordered = visible.slice().sort((a, b) => a.type === b.type ? a.name.localeCompare(b.name, 'id') : a.type === 'folder' ? -1 : 1);
    ui.listTitle.textContent = searching ? 'Hasil pencarian' : currentFolder ? path[path.length - 1] : 'Isi bucket';
    ui.count.textContent = `${ordered.length} item${ordered.length === 1 ? '' : ''}`;
    if (!ordered.length) {
      const message = searching ? 'Tidak ada file atau folder yang cocok' : currentFolder ? 'Folder ini kosong' : 'Bucket ini belum memiliki file';
      const detail = searching ? `Coba kata kunci lain untuk “${ui.search.value.trim()}”.` : currentFolder ? 'Unggah file atau buat folder baru untuk mulai mengisi.' : 'Unggah file atau buat folder baru untuk mulai menyimpan dokumen.';
      ui.area.innerHTML = emptyMarkup(message, detail);
    } else {
      ui.area.innerHTML = renderTable(ordered, searching);
    }
    renderStorage();
  }
  function setActionState(disabled) {
    for (const id of ['newFolderBtn', 'uploadBtn', 'browseBtn', 'deleteBucketBtn']) el(id).disabled = disabled;
    el('newFolderBtn').style.opacity = disabled ? '.5' : '';
    el('uploadBtn').style.opacity = disabled ? '.5' : '';
    el('deleteBucketBtn').style.opacity = disabled ? '.5' : '';
  }
  function renderSidebar() {
    ui.buckets.innerHTML = buckets.map((bucket) => {
      const count = entries.filter((entry) => entry.bucketId === bucket.id).length;
      return `<button class="bucket-link ${bucket.id === activeBucket ? 'active' : ''}" data-bucket="${escapeHtml(bucket.id)}"><span class="bucket-symbol"><svg viewBox="0 0 24 24"><path d="M4 7.5 12 4l8 3.5v9L12 20l-8-3.5z"/><path d="m4.5 7.7 7.5 3.6 7.5-3.6M12 11.3V20"/></svg></span><span class="bucket-name">${escapeHtml(bucket.name)}</span><span class="bucket-count">${count}</span></button>`;
    }).join('');
    ui.buckets.querySelectorAll('[data-bucket]').forEach((button) => button.addEventListener('click', () => {
      activeBucket = button.dataset.bucket; currentFolder = null; ui.search.value = ''; render();
    }));
    renderStorage();
  }
  function renderStorage() {
    const used = entries.reduce((sum, entry) => sum + (entry.type === 'file' ? entry.size || 0 : 0), 0);
    ui.total.textContent = formatBytes(used);
    ui.caption.textContent = `terpakai di ${buckets.length} bucket`;
    ui.bar.style.width = `${Math.min(100, used / (100 * 1024 * 1024) * 100)}%`;
  }
  function renderBreadcrumbs() {
    const bucket = currentBucket();
    if (!bucket) { ui.crumbs.innerHTML = '<span class="crumb current">Bucket Storage</span>'; return; }
    const path = folderPath(currentFolder);
    let html = `<button class="crumb ${path.length ? '' : 'current'}" data-crumb="root">${escapeHtml(bucket.name)}</button>`;
    let parent = null;
    for (let i = 0; i < path.length; i++) {
      const folder = entries.find((entry) => entry.bucketId === activeBucket && entry.parentId === parent && entry.name === path[i]);
      html += `<span class="crumb-separator">/</span><button class="crumb ${i === path.length - 1 ? 'current' : ''}" data-crumb="${escapeHtml(folder?.id || '')}">${escapeHtml(path[i])}</button>`;
      parent = folder?.id || null;
    }
    ui.crumbs.innerHTML = html;
    ui.crumbs.querySelectorAll('[data-crumb]').forEach((button) => button.addEventListener('click', () => { currentFolder = button.dataset.crumb === 'root' ? null : button.dataset.crumb; render(); }));
  }
  function emptyMarkup(title, detail) {
    return `<div class="empty-state"><div class="empty-graphic"><svg viewBox="0 0 24 24"><path d="M4 7.5 12 4l8 3.5v9L12 20l-8-3.5z"/><path d="m4.5 7.7 7.5 3.6 7.5-3.6M12 11.3V20"/></svg></div><strong>${escapeHtml(title)}</strong><p>${escapeHtml(detail)}</p></div>`;
  }
  function renderTable(items, searching) {
    const rows = items.map((entry) => {
      const kind = fileKind(entry);
      const location = searching ? folderPath(entry.parentId).join(' / ') || currentBucket().name : '';
      const name = `<span class="entry-name">${escapeHtml(entry.name)}</span>${location ? `<span class="search-location">${escapeHtml(location)}</span>` : ''}`;
      const detail = entry.type === 'folder' ? `${descendants(entry.id).length} item` : formatBytes(entry.size || 0);
      return `<tr class="file-row ${entry.type === 'folder' ? 'folder-row' : ''}" data-entry="${escapeHtml(entry.id)}" data-type="${entry.type}">
        <td><div class="name-cell"><span class="entry-icon ${kind.className}">${iconSvg(kind.className)}</span><span>${name}${entry.type === 'folder' ? '' : `<span class="entry-sub">${formatBytes(entry.size || 0)}</span>`}</span></div></td>
        <td><span class="type-pill">${kind.label}</span></td><td>${detail}</td><td>${entry.type === 'folder' ? '—' : formatDate(entry.createdAt)}</td>
        <td><div class="row-actions">${entry.type === 'file' ? `<button class="icon-btn" data-action="download" title="Unduh ${escapeHtml(entry.name)}" aria-label="Unduh">${actionIcon('download')}</button>${['pdf', 'jpg', 'jpeg'].includes(extension(entry.name)) ? `<button class="icon-btn" data-action="preview" title="Pratinjau ${escapeHtml(entry.name)}" aria-label="Pratinjau">${actionIcon('eye')}</button>` : ''}` : ''}<button class="icon-btn danger" data-action="delete" title="Hapus ${escapeHtml(entry.name)}" aria-label="Hapus">${actionIcon('trash')}</button></div></td>
      </tr>`;
    }).join('');
    return `<table class="file-table"><thead><tr><th>NAMA</th><th>TIPE</th><th>UKURAN</th><th>DIUNGGAH</th><th style="text-align:right">AKSI</th></tr></thead><tbody>${rows}</tbody></table>`;
  }
  function actionIcon(name) {
    if (name === 'download') return '<svg viewBox="0 0 24 24"><path d="M12 3v12m0 0 4-4m-4 4-4-4M5 17v3h14v-3"/></svg>';
    if (name === 'eye') return '<svg viewBox="0 0 24 24"><path d="M2.5 12s3.4-6 9.5-6 9.5 6 9.5 6-3.4 6-9.5 6-9.5-6-9.5-6Z"/><circle cx="12" cy="12" r="2.5"/></svg>';
    return '<svg viewBox="0 0 24 24"><path d="M4 7h16M9 7V4h6v3m3 0-1 13H7L6 7m4 4v5m4-5v5"/></svg>';
  }

  function showModal({ title, description = '', body, confirm = 'Simpan', danger = false, onConfirm, wide = false }) {
    ui.modal.innerHTML = `<div class="modal-backdrop" data-dismiss><section class="modal ${wide ? 'wide' : ''}" role="dialog" aria-modal="true" aria-labelledby="modalTitle"><div class="modal-top"><div><h3 id="modalTitle">${escapeHtml(title)}</h3><p class="modal-desc">${escapeHtml(description)}</p></div><button class="modal-close" aria-label="Tutup" data-cancel>×</button></div>${body || ''}<div class="modal-actions"><button class="cancel-btn" data-cancel>Batal</button>${confirm ? `<button class="confirm-btn ${danger ? 'danger' : ''}" data-confirm>${escapeHtml(confirm)}</button>` : ''}</div></section></div>`;
    const close = () => { ui.modal.innerHTML = ''; };
    ui.modal.querySelectorAll('[data-cancel], [data-dismiss]').forEach((node) => node.addEventListener('click', (event) => { if (event.target === node) close(); }));
    ui.modal.querySelector('[data-confirm]')?.addEventListener('click', async () => { await onConfirm?.(close); });
    ui.modal.querySelector('.modal-backdrop').addEventListener('click', (event) => { if (event.target.classList.contains('modal-backdrop')) close(); });
    ui.modal.querySelector('input')?.focus();
    return close;
  }
  function openCreateBucket() {
    showModal({ title: 'Buat bucket baru', description: 'Gunakan nama unik dengan huruf kecil dan tanda hubung.', confirm: 'Buat bucket', body: '<label class="form-label" for="bucketName">Nama bucket</label><input class="form-input" id="bucketName" maxlength="50" placeholder="contoh: bucket-perpustakaan" autocomplete="off"><p class="form-hint">Huruf kecil, angka, dan tanda hubung. Contoh: bucket-akademik</p><p class="form-error" id="modalError"></p>', onConfirm: async (close) => {
      const input = el('bucketName'); const name = input.value.trim(); const error = el('modalError');
      if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)) { error.textContent = 'Nama hanya boleh berisi huruf kecil, angka, dan tanda hubung.'; input.focus(); return; }
      if (buckets.some((bucket) => bucket.name.toLowerCase() === name.toLowerCase())) { error.textContent = 'Nama bucket sudah digunakan.'; input.focus(); return; }
      try {
        const bucket = { id: makeId(), name, createdAt: Date.now() };
        const tx = db.transaction('buckets', 'readwrite'); tx.objectStore('buckets').add(bucket); await transactionDone(tx);
        await refreshData(); activeBucket = bucket.id; currentFolder = null; close(); render(); toast(`Bucket “${name}” berhasil dibuat.`);
      } catch (errorValue) { error.textContent = errorValue.message; }
    }});
    el('bucketName').addEventListener('keydown', (event) => { if (event.key === 'Enter') ui.modal.querySelector('[data-confirm]').click(); });
  }
  function openNewFolder() {
    const bucket = currentBucket(); if (!bucket) return;
    showModal({ title: 'Buat folder baru', description: `Folder akan dibuat di ${bucket.name}/${folderPath(currentFolder).join('/')}${currentFolder ? '/' : ''}`, confirm: 'Buat folder', body: '<label class="form-label" for="folderName">Nama folder</label><input class="form-input" id="folderName" maxlength="80" placeholder="contoh: Dokumen_Semester_1" autocomplete="off"><p class="form-hint">Folder dibuat di lokasi yang sedang dibuka.</p><p class="form-error" id="modalError"></p>', onConfirm: async (close) => {
      const input = el('folderName'); const name = input.value.trim(); const error = el('modalError');
      if (!name || /[\\/]/.test(name) || name === '.' || name === '..') { error.textContent = 'Masukkan nama folder yang valid.'; input.focus(); return; }
      if (directChildren(currentFolder).some((entry) => entry.name.toLowerCase() === name.toLowerCase())) { error.textContent = 'Nama tersebut sudah ada di folder ini.'; input.focus(); return; }
      try {
        const tx = db.transaction('entries', 'readwrite'); tx.objectStore('entries').add({ id: makeId(), bucketId: activeBucket, parentId: currentFolder, type: 'folder', name, createdAt: Date.now() }); await transactionDone(tx);
        await refreshData(); close(); render(); toast(`Folder “${name}” berhasil dibuat.`);
      } catch (errorValue) { error.textContent = errorValue.message; }
    }});
    el('folderName').addEventListener('keydown', (event) => { if (event.key === 'Enter') ui.modal.querySelector('[data-confirm]').click(); });
  }
  function confirmDeleteBucket() {
    const bucket = currentBucket(); if (!bucket) return;
    const count = entries.filter((entry) => entry.bucketId === bucket.id).length;
    showModal({ title: 'Hapus bucket?', description: `Bucket “${bucket.name}” dan seluruh isinya akan dihapus permanen.`, confirm: 'Hapus bucket', danger: true, body: `<p class="modal-desc">${count} item akan ikut terhapus. Tindakan ini tidak dapat dibatalkan.</p>`, onConfirm: async (close) => {
      try { const tx = db.transaction(['buckets', 'entries'], 'readwrite'); tx.objectStore('buckets').delete(bucket.id); for (const entry of entries.filter((item) => item.bucketId === bucket.id)) tx.objectStore('entries').delete(entry.id); await transactionDone(tx); activeBucket = null; currentFolder = null; ui.search.value = ''; await refreshData(); close(); render(); toast(`Bucket “${bucket.name}” telah dihapus.`); }
      catch (error) { close(); toast(error.message, 'error'); }
    }});
  }
  function confirmDeleteEntry(entry) {
    if (!entry) return;
    const nested = entry.type === 'folder' ? descendants(entry.id) : [];
    showModal({ title: entry.type === 'folder' ? 'Hapus folder?' : 'Hapus file?', description: `“${entry.name}” akan dihapus permanen.`, confirm: 'Hapus', danger: true, body: nested.length ? `<p class="modal-desc">Folder ini berisi ${nested.length} item yang juga akan dihapus.</p>` : '', onConfirm: async (close) => {
      try { const tx = db.transaction('entries', 'readwrite'); const store = tx.objectStore('entries'); store.delete(entry.id); nested.forEach((child) => store.delete(child.id)); await transactionDone(tx); await refreshData(); close(); render(); toast(`${entry.type === 'folder' ? 'Folder' : 'File'} “${entry.name}” dihapus.`); }
      catch (error) { close(); toast(error.message, 'error'); }
    }});
  }
  async function uploadFiles(fileList) {
    const files = Array.from(fileList || []); if (!files.length || !currentBucket()) return;
    const accepted = []; let unsupported = 0; let tooLarge = 0;
    for (const file of files) {
      if (!ACCEPTED.has(extension(file.name))) unsupported++;
      else if (file.size > CONFIG.maxFileSizeBytes) tooLarge++;
      else accepted.push(file);
    }
    if (unsupported) toast(`${unsupported} file dilewati. Format yang didukung: ${CONFIG.allowedExtensions.map((item) => `.${item}`).join(', ')}.`, 'error');
    if (tooLarge) toast(`${tooLarge} file melebihi batas ${formatBytes(CONFIG.maxFileSizeBytes)} per file.`, 'error');
    if (!accepted.length) return;
    try {
      const tx = db.transaction('entries', 'readwrite'); const store = tx.objectStore('entries');
      accepted.forEach((file) => store.add({ id: makeId(), bucketId: activeBucket, parentId: currentFolder, type: 'file', name: file.name, size: file.size, mimeType: file.type, createdAt: Date.now(), blob: file }));
      await transactionDone(tx); await refreshData(); render(); toast(`${accepted.length} file berhasil diunggah.`);
    } catch (error) { toast(`Gagal menyimpan file: ${error.message}`, 'error'); }
  }
  function downloadEntry(entry) {
    if (!entry?.blob) return toast('Konten file tidak ditemukan.', 'error');
    const url = URL.createObjectURL(entry.blob); const anchor = document.createElement('a'); anchor.href = url; anchor.download = entry.name; document.body.append(anchor); anchor.click(); anchor.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  function previewEntry(entry) {
    if (!entry?.blob) return toast('Konten file tidak ditemukan.', 'error');
    if (activeObjectUrl) URL.revokeObjectURL(activeObjectUrl);
    activeObjectUrl = URL.createObjectURL(entry.blob);
    let body;
    if (['jpg', 'jpeg'].includes(extension(entry.name))) body = `<div class="preview-body"><img class="preview-image" src="${activeObjectUrl}" alt="${escapeHtml(entry.name)}"></div>`;
    else if (extension(entry.name) === 'pdf') body = `<iframe class="preview-frame" src="${activeObjectUrl}" title="Pratinjau ${escapeHtml(entry.name)}"></iframe>`;
    showModal({ title: entry.name, description: `${formatBytes(entry.size)} · ${formatDate(entry.createdAt)}`, confirm: null, wide: true, body: body || '<p class="modal-desc">Pratinjau tidak tersedia.</p>' });
    const previousClose = ui.modal.querySelector('[data-cancel]');
    previousClose?.addEventListener('click', () => { URL.revokeObjectURL(activeObjectUrl); activeObjectUrl = null; }, { once: true });
    ui.modal.querySelector('.modal-backdrop').addEventListener('click', (event) => { if (event.target.classList.contains('modal-backdrop') && activeObjectUrl) { URL.revokeObjectURL(activeObjectUrl); activeObjectUrl = null; } });
  }
  function toast(message, kind = 'success') {
    const node = document.createElement('div'); node.className = `toast ${kind}`; node.textContent = message; ui.toast.append(node);
    setTimeout(() => { node.classList.add('out'); setTimeout(() => node.remove(), 220); }, 3600);
  }

  el('createBucketBtn').addEventListener('click', openCreateBucket);
  el('newFolderBtn').addEventListener('click', openNewFolder);
  el('deleteBucketBtn').addEventListener('click', confirmDeleteBucket);
  el('uploadBtn').addEventListener('click', () => el('fileInput').click());
  el('browseBtn').addEventListener('click', () => el('fileInput').click());
  el('fileInput').addEventListener('change', async (event) => { await uploadFiles(event.target.files); event.target.value = ''; });
  ui.search.addEventListener('input', render);
  ui.area.addEventListener('click', (event) => {
    const row = event.target.closest('.file-row');
    if (!row) return;
    const entry = entries.find((item) => item.id === row.dataset.entry);
    if (!entry) return;
    const action = event.target.closest('[data-action]')?.dataset.action;
    if (action) {
      event.stopPropagation();
      if (action === 'download') downloadEntry(entry);
      else if (action === 'preview') previewEntry(entry);
      else if (action === 'delete') confirmDeleteEntry(entry);
      return;
    }
    if (entry.type === 'folder') { currentFolder = entry.id; if (ui.search.value.trim()) ui.search.value = ''; render(); }
  });
  const drop = el('dropZone');
  let dragDepth = 0;
  drop.addEventListener('dragenter', (event) => {
    event.preventDefault();
    event.stopPropagation();
    dragDepth++;
    if (currentBucket() && event.dataTransfer?.types.includes('Files')) drop.classList.add('dragging');
  });
  drop.addEventListener('dragover', (event) => {
    event.preventDefault();
    event.stopPropagation();
    if (currentBucket() && event.dataTransfer?.types.includes('Files')) drop.classList.add('dragging');
  });
  drop.addEventListener('dragleave', (event) => {
    event.stopPropagation();
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0 || !drop.contains(event.relatedTarget)) drop.classList.remove('dragging');
  });
  drop.addEventListener('drop', async (event) => {
    event.preventDefault();
    event.stopPropagation();
    dragDepth = 0;
    drop.classList.remove('dragging');
    await uploadFiles(event.dataTransfer?.files);
  });
  drop.addEventListener('keydown', (event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); el('fileInput').click(); } });
  document.addEventListener('keydown', (event) => {
    if (event.key === '/' && !['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName)) { event.preventDefault(); ui.search.focus(); }
    if (event.key === 'Escape' && ui.modal.firstChild) ui.modal.innerHTML = '';
  });

  (async function start() {
    try { db = await openDatabase(); await refreshData(); await seedIfEmpty(); activeBucket ||= buckets[0]?.id ?? null; render(); }
    catch (error) { ui.area.innerHTML = emptyMarkup('Penyimpanan tidak tersedia', error.message || 'Aktifkan IndexedDB dan muat ulang halaman.'); toast(error.message, 'error'); }
  })();
})();
