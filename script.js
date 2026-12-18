(() => {
  'use strict';

  const CONFIG = window.APP_CONFIG || {};
  document.title = `${CONFIG.appName || 'Bucket Storage'} — ${CONFIG.institutionName || 'Universitas Pamulang'}`;

  const ACCEPTED = new Set((CONFIG.allowedExtensions || ['pdf', 'docx', 'xlsx', 'jpg', 'jpeg']).map((ext) => String(ext).toLowerCase()));
  const INITIAL_BUCKETS = Array.isArray(CONFIG.defaultBuckets) ? CONFIG.defaultBuckets : [];
  const MAX_FILE_SIZE = CONFIG.maxFileSizeBytes || 100 * 1024 * 1024;
  const BUCKET_META_FILE = '.bucket-meta.json';
  const FOLDER_MARKER = '.keep';
  const EXTRA_BUCKETS_KEY = 'bucket-storage-extra-buckets';

  const el = (id) => document.getElementById(id);
  const ui = {
    buckets: el('bucketList'),
    crumbs: el('breadcrumbs'),
    title: el('pageTitle'),
    subtitle: el('pageSubtitle'),
    bucketLabel: el('currentBucketLabel'),
    status: el('bucketStatus'),
    dropPath: el('dropPath'),
    area: el('fileArea'),
    count: el('itemCount'),
    listTitle: el('listTitle'),
    search: el('searchInput'),
    modal: el('modalRoot'),
    toast: el('toastRegion'),
    total: el('storageTotal'),
    caption: el('storageCaption'),
    bar: el('storageBar')
  };

  const sb = (window.supabase && CONFIG.supabaseUrl && CONFIG.supabaseKey)
    ? window.supabase.createClient(CONFIG.supabaseUrl, CONFIG.supabaseKey)
    : null;

  let buckets = INITIAL_BUCKETS.map((item, index) => ({ id: item.name, name: item.name, public: true, createdAt: Date.now() + index }));
  let entries = [];
  let activeBucket = INITIAL_BUCKETS[0]?.name || null;
  let currentFolder = null;

  function readExtraBuckets() {
    try {
      const saved = JSON.parse(localStorage.getItem(EXTRA_BUCKETS_KEY) || '[]');
      return Array.isArray(saved) ? saved.filter((name) => typeof name === 'string') : [];
    } catch {
      return [];
    }
  }

  function saveExtraBuckets(names) {
    localStorage.setItem(EXTRA_BUCKETS_KEY, JSON.stringify(names));
  }

  function currentBucket() {
    return buckets.find((bucket) => bucket.id === activeBucket) || null;
  }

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
    let cursor = entries.find((entry) => entry.id === folderId && entry.type === 'folder');
    const visited = new Set();
    while (cursor) {
      if (visited.has(cursor.id)) break;
      visited.add(cursor.id);
      parts.unshift(cursor.name);
      cursor = cursor.parentId
        ? entries.find((entry) => entry.id === cursor.parentId && entry.bucketId === cursor.bucketId && entry.type === 'folder')
        : null;
    }
    return parts;
  }

  function buildStoragePath(folderId, itemName) {
    const parentPath = folderPath(folderId).join('/');
    const cleanName = String(itemName || '').replace(/^\/+|\/+$/g, '');
    return [parentPath, cleanName].filter(Boolean).join('/');
  }

  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, (char) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;'
    }[char]));
  }

  function formatBytes(bytes) {
    if (!bytes) return '0 B';
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
    return `${(bytes / (1024 ** index)).toLocaleString('id-ID', { maximumFractionDigits: index ? 1 : 0 })} ${units[index]}`;
  }

  function formatDate(timestamp) {
    if (!timestamp) return '—';
    const date = new Date(timestamp);
    return Number.isNaN(date.getTime()) ? '—' : new Intl.DateTimeFormat('id-ID', { day: '2-digit', month: 'short', year: 'numeric' }).format(date);
  }

  function extension(name) {
    return name.includes('.') ? name.split('.').pop().toLowerCase() : '';
  }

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

  async function listAllObjectsRecursive(bucketName, prefix = '') {
    const collected = [];
    const pageSize = 1000;
    const listedItems = [];

    // Storage API memaginasi hasil list; baca semua halaman di setiap level folder.
    for (let offset = 0; ; offset += pageSize) {
      const { data, error } = await sb.storage.from(bucketName).list(prefix, {
        limit: pageSize,
        offset,
        sortBy: { column: 'name', order: 'asc' }
      });
      if (error) {
        console.error('[EduCloud] Storage list failed', { bucket: bucketName, prefix, offset, error });
        throw error;
      }
      const page = data || [];
      console.log('[EduCloud] Storage list page', {
        bucket: bucketName,
        prefix: prefix || '(root)',
        offset,
        count: page.length,
        items: page.map((item) => ({ name: item.name, isFolder: item.id == null && item.metadata == null }))
      });
      listedItems.push(...page);
      if (page.length < pageSize) break;
    }

    const seenPaths = new Set();
    for (const item of listedItems) {
      if (!item?.name) continue;
      const fullPath = prefix ? `${prefix}/${item.name}` : item.name;
      if (seenPaths.has(fullPath)) continue;
      seenPaths.add(fullPath);

      // Supabase represents directories with a null id and null metadata. Use loose
      // null checks because SDK/API responses can omit either field on folder rows.
      if (item.id == null && item.metadata == null) {
        collected.push({ name: item.name, path: fullPath, type: 'folder', size: 0 });
        collected.push(...await listAllObjectsRecursive(bucketName, fullPath));
      } else if (item.name !== FOLDER_MARKER && item.name !== BUCKET_META_FILE) {
        collected.push({
          name: item.name,
          path: fullPath,
          type: 'file',
          size: Number(item.metadata?.size) || 0,
          mimeType: item.metadata?.mimetype || '',
          createdAt: item.created_at || item.updated_at || Date.now()
        });
      }
    }
    return collected;
  }

  async function refreshData() {
    if (!sb) throw new Error('Supabase belum terkonfigurasi dengan lengkap.');
    const defaultNames = new Set(INITIAL_BUCKETS.map((item) => item.name));
    const extraNames = readExtraBuckets().filter((name) => !defaultNames.has(name));
    const loadedBuckets = [
      ...INITIAL_BUCKETS.map((item, index) => ({ id: item.name, name: item.name, public: true, createdAt: Date.now() + index })),
      ...extraNames.map((name, index) => ({ id: name, name, public: true, createdAt: Date.now() + INITIAL_BUCKETS.length + index }))
    ];
    const loadedEntries = [];

    buckets = loadedBuckets.sort((a, b) => a.createdAt - b.createdAt);
    if (!buckets.some((bucket) => bucket.id === activeBucket)) activeBucket = buckets[0]?.id ?? null;

    for (const bucket of buckets) {
      try {
        const items = await listAllObjectsRecursive(bucket.id, '');
        const folderMap = new Map();

        for (const item of items) {
          const parts = item.path.split('/').filter(Boolean);
          if (!parts.length) continue;
          let parentId = null;

          // Buat semua induk lebih dahulu agar file dan folder bertingkat memiliki parentId valid.
          for (let i = 0; i < parts.length - 1; i++) {
            const folderName = parts[i];
            const folderKey = `${bucket.id}::${parentId || 'root'}::${folderName}`;
            let folderNode = folderMap.get(folderKey);
            if (!folderNode) {
              folderNode = {
                id: folderKey,
                bucketId: bucket.id,
                parentId,
                type: 'folder',
                name: folderName,
                createdAt: Date.now()
              };
              folderMap.set(folderKey, folderNode);
              loadedEntries.push(folderNode);
            }
            parentId = folderNode.id;
          }

          if (item.type === 'folder') {
            const folderName = parts[parts.length - 1];
            const folderKey = `${bucket.id}::${parentId || 'root'}::${folderName}`;
            if (!folderMap.has(folderKey)) {
              const folderNode = {
                id: folderKey,
                bucketId: bucket.id,
                parentId,
                type: 'folder',
                name: folderName,
                createdAt: Date.now()
              };
              folderMap.set(folderKey, folderNode);
              loadedEntries.push(folderNode);
            }
          } else if (item.type === 'file') {
            const fileName = parts[parts.length - 1];
            const { data: pub } = sb.storage.from(bucket.name).getPublicUrl(item.path);
            loadedEntries.push({
              id: `${bucket.id}::${item.path}`,
              bucketId: bucket.id,
              parentId,
              type: 'file',
              name: fileName,
              storagePath: item.path,
              publicUrl: pub?.publicUrl || '',
              size: item.size,
              mimeType: item.mimeType,
              createdAt: new Date(item.createdAt).getTime() || Date.now()
            });
          }
        }
      } catch (error) {
        toast(`Gagal memuat bucket ${bucket.name}: ${error.message || 'akses ditolak.'}`, 'error');
      }
    }

    // Tetapkan hasil hanya setelah semua bucket selesai dibaca.
    const uniqueEntries = new Map();
    for (const entry of loadedEntries) {
      const key = entry.type === 'folder'
        ? `${entry.bucketId}::${entry.parentId || 'root'}::${entry.name}`
        : `${entry.bucketId}::${entry.storagePath}`;
      if (!uniqueEntries.has(key)) uniqueEntries.set(key, entry);
    }
    entries = [...uniqueEntries.values()];
    console.log('[EduCloud] refreshData complete', {
      activeBucket,
      activeRootFolders: entries.filter((entry) => entry.bucketId === activeBucket && entry.type === 'folder' && !entry.parentId).map((entry) => entry.name),
      entryCount: entries.length
    });
    if (currentFolder && !entries.some((entry) => entry.id === currentFolder && entry.bucketId === activeBucket)) currentFolder = null;
  }

  async function seedIfEmpty() {
    if (!sb) return;
    for (const bucket of INITIAL_BUCKETS) {
      try {
        const existing = await listAllObjectsRecursive(bucket.name);
        for (const folderName of bucket.folders || []) {
          if (existing.some((item) => item.type === 'folder' && item.path === folderName)) continue;
          const { error } = await sb.storage.from(bucket.name).upload(`${folderName}/${FOLDER_MARKER}`, new Blob([''], { type: 'text/plain' }), { upsert: true });
          if (error) throw error;
        }
      } catch (error) {
        toast(`Gagal menyiapkan folder ${bucket.name}: ${error.message || 'akses ditolak.'}`, 'error');
      }
    }
    // Bucket dibuat dan disediakan di Supabase; daftar awal berasal dari konfigurasi.
  }

  function render() {
    const bucket = currentBucket();
    renderSidebar();
    renderBreadcrumbs();
    const path = folderPath(currentFolder);

    if (!bucket) {
      if (ui.title) ui.title.textContent = 'Belum ada bucket';
      if (ui.bucketLabel) ui.bucketLabel.textContent = 'BUCKET';
      if (ui.status) ui.status.textContent = sb ? 'Tidak ada bucket' : 'Perlu konfigurasi Supabase';
      if (ui.dropPath) ui.dropPath.textContent = 'Buat bucket untuk mulai menyimpan file';
      if (ui.listTitle) ui.listTitle.textContent = 'Isi bucket';
      if (ui.count) ui.count.textContent = '0 item';
      if (ui.area) ui.area.innerHTML = emptyMarkup('Belum ada bucket', 'Klik "Buat bucket" untuk mulai menyimpan dokumen.');
      setActionState(true);
      return;
    }

    setActionState(false);
    if (ui.title) ui.title.textContent = bucket.name;
    if (ui.bucketLabel) ui.bucketLabel.textContent = bucket.name.toUpperCase();
    if (ui.status) ui.status.textContent = bucket.public ? 'Bucket publik aktif' : 'Bucket aktif';
    if (ui.subtitle) ui.subtitle.textContent = currentFolder ? `Folder ${path.join(' / ')} — kelola dokumen Anda.` : 'Kelola file dan folder akademik Anda dengan mudah.';
    if (ui.dropPath) ui.dropPath.textContent = `Unggah ke ${bucket.name}/${path.length ? `${path.join('/')}/` : ''}`;

    const query = (ui.search?.value || '').trim().toLocaleLowerCase('id');
    const searching = query.length > 0;
    const visible = searching
      ? entries.filter((entry) => entry.bucketId === activeBucket && entry.name.toLocaleLowerCase('id').includes(query))
      : directChildren(currentFolder);
    console.log('[EduCloud] render', {
      bucket: activeBucket,
      folder: currentFolder ? folderPath(currentFolder).join('/') : '(root)',
      visible: visible.map((entry) => ({ name: entry.name, type: entry.type, parentId: entry.parentId }))
    });
    const ordered = visible.slice().sort((a, b) => a.type === b.type ? a.name.localeCompare(b.name, 'id') : a.type === 'folder' ? -1 : 1);

    if (ui.listTitle) ui.listTitle.textContent = searching ? 'Hasil pencarian' : currentFolder ? path[path.length - 1] : 'Isi bucket';
    if (ui.count) ui.count.textContent = `${ordered.length} item`;

    if (ui.area) {
      if (!ordered.length) {
        const message = searching ? 'Tidak ada file atau folder yang cocok' : currentFolder ? 'Folder ini kosong' : 'Bucket ini belum memiliki file';
        const detail = searching ? `Coba kata kunci lain untuk “${ui.search.value.trim()}”.` : currentFolder ? 'Unggah file atau buat folder baru untuk mulai mengisi.' : 'Unggah file atau buat folder baru untuk mulai menyimpan dokumen.';
        ui.area.innerHTML = emptyMarkup(message, detail);
      } else {
        ui.area.innerHTML = renderTable(ordered, searching);
      }
    }
    renderStorage();
  }

  function setActionState(disabled) {
    for (const id of ['newFolderBtn', 'uploadBtn', 'browseBtn', 'deleteBucketBtn']) {
      const node = el(id);
      if (!node) continue;
      node.disabled = disabled;
      node.style.opacity = disabled ? '.5' : '';
    }
  }

  function renderSidebar() {
    if (!ui.buckets) return;
    ui.buckets.innerHTML = buckets.map((bucket) => {
      const count = entries.filter((entry) => entry.bucketId === bucket.id && entry.type === 'file').length;
      return `<button type="button" class="bucket-link ${bucket.id === activeBucket ? 'active' : ''}" data-bucket="${escapeHtml(bucket.id)}"><span class="bucket-symbol"><svg viewBox="0 0 24 24"><path d="M4 7.5 12 4l8 3.5v9L12 20l-8-3.5z"/><path d="m4.5 7.7 7.5 3.6 7.5-3.6M12 11.3V20"/></svg></span><span class="bucket-name">${escapeHtml(bucket.name)}</span><span class="bucket-count">${count}</span></button>`;
    }).join('');

    ui.buckets.querySelectorAll('[data-bucket]').forEach((button) => {
      button.addEventListener('click', () => {
        activeBucket = button.dataset.bucket;
        currentFolder = null;
        if (ui.search) ui.search.value = '';
        render();
      });
    });
    renderStorage();
  }

  function renderStorage() {
    const used = entries.reduce((sum, entry) => sum + (entry.type === 'file' ? entry.size || 0 : 0), 0);
    if (ui.total) ui.total.textContent = formatBytes(used);
    if (ui.caption) ui.caption.textContent = `terpakai di ${buckets.length} bucket`;
    if (ui.bar) ui.bar.style.width = `${Math.min(100, (used / (100 * 1024 * 1024)) * 100)}%`;
  }

  function renderBreadcrumbs() {
    if (!ui.crumbs) return;
    const bucket = currentBucket();
    if (!bucket) {
      ui.crumbs.innerHTML = '<span class="crumb current">Bucket Storage</span>';
      return;
    }
    const path = folderPath(currentFolder);
    let html = `<button type="button" class="crumb ${path.length ? '' : 'current'}" data-crumb="root">${escapeHtml(bucket.name)}</button>`;
    let parent = null;
    for (let i = 0; i < path.length; i++) {
      const folder = entries.find((entry) => entry.bucketId === activeBucket && entry.parentId === parent && entry.name === path[i]);
      html += `<span class="crumb-separator">/</span><button type="button" class="crumb ${i === path.length - 1 ? 'current' : ''}" data-crumb="${escapeHtml(folder?.id || '')}">${escapeHtml(path[i])}</button>`;
      parent = folder?.id || null;
    }
    ui.crumbs.innerHTML = html;
    ui.crumbs.querySelectorAll('[data-crumb]').forEach((button) => {
      button.addEventListener('click', () => {
        currentFolder = button.dataset.crumb === 'root' ? null : button.dataset.crumb;
        render();
      });
    });
  }

  function emptyMarkup(title, detail) {
    return `<div class="empty-state"><div class="empty-graphic"><svg viewBox="0 0 24 24"><path d="M4 7.5 12 4l8 3.5v9L12 20l-8-3.5z"/><path d="m4.5 7.7 7.5 3.6 7.5-3.6M12 11.3V20"/></svg></div><strong>${escapeHtml(title)}</strong><p>${escapeHtml(detail)}</p></div>`;
  }

  function renderTable(items, searching) {
    const rows = items.map((entry) => {
      const kind = fileKind(entry);
      const location = searching ? folderPath(entry.parentId).join(' / ') || currentBucket().name : '';
      const name = `<span class="entry-name">${escapeHtml(entry.name)}</span>${location ? `<span class="search-location">${escapeHtml(location)}</span>` : ''}`;
      const detail = entry.type === 'folder' ? `${descendants(entry.id).filter((d) => d.type === 'file').length} file` : formatBytes(entry.size || 0);
      return `<tr class="file-row ${entry.type === 'folder' ? 'folder-row' : ''}" data-entry="${escapeHtml(entry.id)}" data-type="${entry.type}">
        <td><div class="name-cell"><span class="entry-icon ${kind.className}">${iconSvg(kind.className)}</span><span>${name}${entry.type === 'folder' ? '' : `<span class="entry-sub">${formatBytes(entry.size || 0)}</span>`}</span></div></td>
        <td><span class="type-pill">${kind.label}</span></td>
        <td>${detail}</td>
        <td>${entry.type === 'folder' ? '—' : formatDate(entry.createdAt)}</td>
        <td><div class="row-actions">${entry.type === 'file' ? `<button type="button" class="icon-btn" data-action="download" title="Unduh ${escapeHtml(entry.name)}" aria-label="Unduh">${actionIcon('download')}</button>${['pdf', 'jpg', 'jpeg'].includes(extension(entry.name)) ? `<button type="button" class="icon-btn" data-action="preview" title="Pratinjau ${escapeHtml(entry.name)}" aria-label="Pratinjau">${actionIcon('eye')}</button>` : ''}` : ''}<button type="button" class="icon-btn danger" data-action="delete" title="Hapus ${escapeHtml(entry.name)}" aria-label="Hapus">${actionIcon('trash')}</button></div></td>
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
    if (!ui.modal) return () => {};
    ui.modal.innerHTML = `<div class="modal-backdrop" data-dismiss><section class="modal ${wide ? 'wide' : ''}" role="dialog" aria-modal="true" aria-labelledby="modalTitle"><div class="modal-top"><div><h3 id="modalTitle">${escapeHtml(title)}</h3><p class="modal-desc">${escapeHtml(description)}</p></div><button type="button" class="modal-close" aria-label="Tutup" data-cancel>×</button></div>${body || ''}<div class="modal-actions"><button type="button" class="cancel-btn" data-cancel>Batal</button>${confirm ? `<button type="button" class="confirm-btn ${danger ? 'danger' : ''}" data-confirm>${escapeHtml(confirm)}</button>` : ''}</div></section></div>`;
    const close = () => { ui.modal.innerHTML = ''; };
    ui.modal.querySelectorAll('[data-cancel], [data-dismiss]').forEach((node) => node.addEventListener('click', (event) => { if (event.target === node) close(); }));
    ui.modal.querySelector('[data-confirm]')?.addEventListener('click', async () => { await onConfirm?.(close); });
    ui.modal.querySelector('input')?.focus();
    return close;
  }

  function openCreateBucket() {
    showModal({
      title: 'Buat bucket baru',
      description: 'Gunakan nama unik dengan huruf kecil dan tanda hubung.',
      confirm: 'Buat bucket',
      body: '<label class="form-label" for="bucketName">Nama bucket</label><input class="form-input" id="bucketName" maxlength="50" placeholder="contoh: bucket-akademik" autocomplete="off"><p class="form-hint">Huruf kecil, angka, dan tanda hubung.</p><p class="form-error" id="modalError"></p>',
      onConfirm: async (close) => {
        const input = el('bucketName');
        const name = (input?.value || '').trim();
        const error = el('modalError');
        if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)) {
          if (error) error.textContent = 'Nama hanya boleh berisi huruf kecil, angka, dan tanda hubung.';
          input?.focus();
          return;
        }
        try {
          if (buckets.some((bucket) => bucket.name === name)) throw new Error('Bucket sudah tersedia.');
          saveExtraBuckets([...readExtraBuckets(), name]);
          await refreshData();
          activeBucket = name;
          currentFolder = null;
          close();
          render();
          toast(`Bucket “${name}” berhasil dibuat.`);
        } catch (errorValue) {
          if (error) error.textContent = errorValue.message;
        }
      }
    });
    el('bucketName')?.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') ui.modal.querySelector('[data-confirm]')?.click();
    });
  }

  function openNewFolder() {
    const bucket = currentBucket();
    if (!bucket || !sb) return;
    const parentFolderId = currentFolder;
    const parentPath = folderPath(parentFolderId).join('/');
    showModal({
      title: 'Buat folder baru',
      description: `Folder akan dibuat di ${bucket.name}/${parentPath}${parentPath ? '/' : ''}`,
      confirm: 'Buat folder',
      body: '<label class="form-label" for="folderName">Nama folder</label><input class="form-input" id="folderName" maxlength="80" placeholder="contoh: Data_Mahasiswa" autocomplete="off"><p class="form-hint">Folder dibuat di lokasi yang sedang dibuka.</p><p class="form-error" id="modalError"></p>',
      onConfirm: async (close) => {
        const input = el('folderName');
        const name = (input?.value || '').trim();
        const error = el('modalError');
        if (!name || /[\\/]/.test(name) || name === '.' || name === '..') {
          if (error) error.textContent = 'Masukkan nama folder yang valid.';
          input?.focus();
          return;
        }
        try {
          const targetFolderPath = buildStoragePath(parentFolderId, name);
          const targetMarkerPath = `${targetFolderPath}/${FOLDER_MARKER}`;
          console.log('[EduCloud] Creating folder marker', {
            bucket: bucket.id,
            parentFolderId,
            parentPath,
            folderPath: targetFolderPath,
            markerPath: targetMarkerPath
          });
          const markerBlob = new Blob([''], { type: 'text/plain' });
          const { data: uploadData, error: uploadError } = await sb.storage.from(bucket.id).upload(targetMarkerPath, markerBlob, { upsert: true });
          console.log('[EduCloud] Folder marker upload result', { bucket: bucket.id, path: targetMarkerPath, data: uploadData, error: uploadError });
          if (uploadError) throw uploadError;

          const verifyItems = await listAllObjectsRecursive(bucket.id, parentPath);
          const verified = verifyItems.some((item) => item.type === 'folder' && item.path === targetFolderPath);
          console.log('[EduCloud] Folder verification result', {
            bucket: bucket.id,
            path: targetFolderPath,
            verified,
            items: verifyItems.map((item) => ({ name: item.name, path: item.path, type: item.type }))
          });
          if (!verified) throw new Error(`Folder tersimpan tetapi belum ditemukan di Storage: ${bucket.id}/${targetFolderPath}`);

          await refreshData();
          const expectedFolderId = `${bucket.id}::${parentFolderId || 'root'}::${name}`;
          if (!entries.some((entry) => entry.id === expectedFolderId && entry.bucketId === bucket.id && entry.type === 'folder')) {
            throw new Error(`Folder tersimpan di Supabase tetapi tidak masuk ke daftar aplikasi. Periksa log [EduCloud] untuk ${bucket.id}/${targetFolderPath}.`);
          }
          close();
          render();
          toast(`Folder “${name}” berhasil dibuat.`);
        } catch (errorValue) {
          if (error) error.textContent = errorValue.message;
        }
      }
    });
    el('folderName')?.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') ui.modal.querySelector('[data-confirm]')?.click();
    });
  }

  function confirmDeleteBucket() {
    const bucket = currentBucket();
    if (!bucket || !sb) return;
    showModal({
      title: 'Hapus bucket?',
      description: `Bucket “${bucket.name}” dan seluruh isinya akan dihapus permanen.`,
      confirm: 'Hapus bucket',
      danger: true,
      onConfirm: async (close) => {
        try {
          const paths = entries.filter((entry) => entry.bucketId === bucket.id && entry.type === 'file').map((entry) => entry.storagePath);
          paths.push(...entries.filter((entry) => entry.bucketId === bucket.id && entry.type === 'folder').map((entry) => buildStoragePath(entry.id, FOLDER_MARKER)));
          if (paths.length) {
            const { error } = await sb.storage.from(bucket.name).remove(paths);
            if (error) throw error;
          }
          if (!INITIAL_BUCKETS.some((item) => item.name === bucket.name)) {
            saveExtraBuckets(readExtraBuckets().filter((name) => name !== bucket.name));
            activeBucket = INITIAL_BUCKETS[0]?.name || null;
          }
          currentFolder = null;
          if (ui.search) ui.search.value = '';
          await refreshData();
          close();
          render();
          toast(`Bucket “${bucket.name}” telah dihapus.`);
        } catch (error) {
          close();
          toast(error.message, 'error');
        }
      }
    });
  }

  function confirmDeleteEntry(entry) {
    const bucket = currentBucket();
    if (!entry || !bucket || !sb) return;
    const nested = entry.type === 'folder' ? descendants(entry.id) : [];
    showModal({
      title: entry.type === 'folder' ? 'Hapus folder?' : 'Hapus file?',
      description: `“${entry.name}” akan dihapus permanen.`,
      confirm: 'Hapus',
      danger: true,
      onConfirm: async (close) => {
        try {
          const pathsToRemove = [];
          if (entry.type === 'file' && entry.storagePath) {
            pathsToRemove.push(entry.storagePath);
          } else if (entry.type === 'folder') {
            pathsToRemove.push(buildStoragePath(entry.id, FOLDER_MARKER));
            for (const child of nested) {
              if (child.type === 'file' && child.storagePath) pathsToRemove.push(child.storagePath);
              if (child.type === 'folder') pathsToRemove.push(buildStoragePath(child.id, FOLDER_MARKER));
            }
          }
          if (pathsToRemove.length) {
            const { error } = await sb.storage.from(bucket.name).remove(pathsToRemove);
            if (error) throw error;
          }
          await refreshData();
          close();
          render();
          toast(`${entry.type === 'folder' ? 'Folder' : 'File'} “${entry.name}” dihapus.`);
        } catch (error) {
          close();
          toast(error.message, 'error');
        }
      }
    });
  }

  async function uploadFiles(fileList) {
    const files = Array.from(fileList || []);
    const bucket = currentBucket();
    if (!files.length || !bucket || !sb) return;

    const accepted = [];
    let unsupported = 0;
    let tooLarge = 0;

    for (const file of files) {
      if (!ACCEPTED.has(extension(file.name))) unsupported++;
      else if (file.size > MAX_FILE_SIZE) tooLarge++;
      else accepted.push(file);
    }

    if (unsupported) toast(`${unsupported} file dilewati. Format didukung: ${(CONFIG.allowedExtensions || ['pdf', 'docx', 'xlsx', 'jpg', 'jpeg']).map((item) => `.${item}`).join(', ')}.`, 'error');
    if (tooLarge) toast(`${tooLarge} file melebihi batas ${formatBytes(MAX_FILE_SIZE)}.`, 'error');
    if (!accepted.length) return;

    try {
      for (const file of accepted) {
        const storagePath = buildStoragePath(currentFolder, file.name);
        const { error } = await sb.storage.from(bucket.name).upload(storagePath, file, {
          contentType: file.type || undefined,
          upsert: true
        });
        if (error) throw error;
      }
      await refreshData();
      render();
      toast(`${accepted.length} file berhasil diunggah.`);
    } catch (error) {
      toast(`Gagal mengunggah file: ${error.message}`, 'error');
    }
  }

  function downloadEntry(entry) {
    if (!entry?.storagePath || !entry.bucketId) return toast('Tautan file tidak ditemukan.', 'error');
    const { data } = sb.storage.from(entry.bucketId).getPublicUrl(entry.storagePath);
    if (!data?.publicUrl) return toast('Tautan file tidak ditemukan.', 'error');
    const anchor = document.createElement('a');
    anchor.href = data.publicUrl;
    anchor.download = entry.name;
    anchor.target = '_blank';
    anchor.rel = 'noopener noreferrer';
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
  }

  function previewEntry(entry) {
    if (!entry?.storagePath || !entry.bucketId) return toast('Tautan file tidak ditemukan.', 'error');
    const { data } = sb.storage.from(entry.bucketId).getPublicUrl(entry.storagePath);
    if (!data?.publicUrl) return toast('Tautan file tidak ditemukan.', 'error');
    let body;
    if (['jpg', 'jpeg'].includes(extension(entry.name))) {
      body = `<div class="preview-body"><img class="preview-image" src="${escapeHtml(data.publicUrl)}" alt="${escapeHtml(entry.name)}"></div>`;
    } else if (extension(entry.name) === 'pdf') {
      body = `<iframe class="preview-frame" src="${escapeHtml(data.publicUrl)}" title="Pratinjau ${escapeHtml(entry.name)}"></iframe>`;
    }
    showModal({
      title: entry.name,
      description: `${formatBytes(entry.size)} · ${formatDate(entry.createdAt)}`,
      confirm: null,
      wide: true,
      body: body || '<p class="modal-desc">Pratinjau tidak tersedia.</p>'
    });
  }

  function toast(message, kind = 'success') {
    if (!ui.toast) return;
    const node = document.createElement('div');
    node.className = `toast ${kind}`;
    node.textContent = message;
    ui.toast.append(node);
    setTimeout(() => {
      node.classList.add('out');
      setTimeout(() => node.remove(), 220);
    }, 3600);
  }

  el('createBucketBtn')?.addEventListener('click', openCreateBucket);
  el('newFolderBtn')?.addEventListener('click', openNewFolder);
  el('deleteBucketBtn')?.addEventListener('click', confirmDeleteBucket);
  el('uploadBtn')?.addEventListener('click', () => el('fileInput')?.click());
  el('browseBtn')?.addEventListener('click', (e) => {
    e.stopPropagation();
    el('fileInput')?.click();
  });
  el('fileInput')?.addEventListener('change', async (event) => {
    await uploadFiles(event.target.files);
    event.target.value = '';
  });
  ui.search?.addEventListener('input', render);

  ui.area?.addEventListener('click', (event) => {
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
    if (entry.type === 'folder') {
      currentFolder = entry.id;
      if (ui.search) ui.search.value = '';
      render();
    }
  });

  const drop = el('dropZone');
  if (drop) {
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
    drop.addEventListener('click', (event) => {
      if (event.target.closest('button')) return;
      el('fileInput')?.click();
    });
  }

  document.addEventListener('keydown', (event) => {
    if (event.key === '/' && ui.search && !['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName)) {
      event.preventDefault();
      ui.search.focus();
    }
    if (event.key === 'Escape' && ui.modal?.firstChild) ui.modal.innerHTML = '';
  });

  (async function start() {
    render();
    if (!sb) {
      toast('Supabase belum terkonfigurasi dengan lengkap.', 'error');
      return;
    }
    try {
      await refreshData();
      await seedIfEmpty();
      await refreshData();
      render();
    } catch (error) {
      toast(error.message || 'Gagal memuat data dari Supabase.', 'error');
    }
  })();
})();
