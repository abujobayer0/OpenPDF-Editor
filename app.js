/* Screens, opening files, the metadata form, and downloads. */
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const FIELDS = [
    { name: 'Title', label: 'Title' },
    { name: 'Author', label: 'Author' },
    { name: 'Subject', label: 'Subject', multiline: true },
    { name: 'Keywords', label: 'Keywords', multiline: true },
    { name: 'Creator', label: 'Creator app' },
    { name: 'Producer', label: 'Producer' },
    { name: 'CreationDate', label: 'Created', date: true },
    { name: 'ModDate', label: 'Modified', date: true },
  ];
  const plural = (n, word, many = word + 's') => `${n} ${n === 1 ? word : many}`;

  let current = null; // the PDF open in the editor: { name, meta }
  let batch = [];     // the PDFs on the batch screen: { file, meta } or { file, error }
  let saving = false;
  let downloaded = true; // false while there are edits that haven't been downloaded

  /* ---------- messages ---------- */

  let statusTimer;
  function notify(text, kind) {
    if (kind === 'error') {
      $('message-text').textContent = text;
      $('message').hidden = !text;
      if (text) $('status').textContent = '';
      return;
    }
    $('status').textContent = text;
    clearTimeout(statusTimer);
    statusTimer = setTimeout(() => { $('status').textContent = ''; }, 5000);
  }
  const clearError = () => notify('', 'error');
  $('message-close').addEventListener('click', clearError);

  /* ---------- metadata form ---------- */

  function element(tag, props = {}, ...children) {
    const el = Object.assign(document.createElement(tag), props);
    el.append(...children);
    return el;
  }

  function toLocalInput(date) {
    if (!date) return '';
    const pad = (n, len = 2) => String(n).padStart(len, '0');
    return `${pad(date.getFullYear(), 4)}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
      + `T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
  }

  // The same form serves one file (showing its values) and many (starting empty).
  function createMetaForm(container, prefix, onChange) {
    const isMany = prefix === 'batch';
    let meta = null;
    let wipe = false;

    const rows = FIELDS.map((field) => {
      const input = element(field.multiline ? 'textarea' : 'input', { id: `${prefix}-${field.name}`, autocomplete: 'off' });
      if (field.multiline) input.rows = 2;
      else input.type = field.date ? 'datetime-local' : 'text';
      if (field.date) input.step = 1;
      const hintText = element('span');
      const undo = element('button', { type: 'button', textContent: 'Undo' });
      undo.setAttribute('aria-label', 'Undo change to ' + field.label);
      const hint = element('div', { className: 'hint', id: input.id + '-hint' }, hintText, undo);
      input.setAttribute('aria-describedby', hint.id);
      const row = element('div', { className: 'row' },
        element('label', { htmlFor: input.id, textContent: field.label }), element('div', {}, input, hint));
      container.append(row);
      const item = { ...field, row, input, hint, hintText, undo, original: '' };
      input.addEventListener('input', refresh);
      undo.addEventListener('click', () => { input.value = item.original; refresh(); input.focus(); });
      return item;
    });

    const clear = element('button', { type: 'button', className: 'danger', textContent: 'Clear All Metadata' });
    const reset = element('button', { type: 'button', className: 'quiet', textContent: 'Undo all' });
    const extras = element('p', { className: 'extras' });
    container.append(element('div', { className: 'meta-actions' }, clear, reset), extras);

    const choice = (key, label, options) => {
      const select = element('select', { id: `${prefix}-${key}` },
        ...options.map(([value, text]) => element('option', { value, textContent: text })));
      const note = element('p', { className: 'note' });
      const box = element('div', { className: 'found' }, element('label', { htmlFor: select.id, textContent: label }), select, note);
      select.addEventListener('change', refresh);
      container.append(box);
      return { box, select, note };
    };
    const comments = choice('comments', 'Comments', [['keep', 'Keep'], ['names', 'Remove names and dates only'], ['remove', 'Remove all comments and markup']]);
    const attachments = choice('attachments', 'Attached files', [['keep', 'Keep'], ['remove', 'Remove']]);

    function wipeAll() {
      wipe = true;
      for (const r of rows) r.input.value = '';
      refresh();
    }
    clear.addEventListener('click', () => {
      wipeAll();
      notify(isMany ? 'All metadata will be cleared when you download.' : 'Metadata cleared. Download to save.');
    });
    reset.addEventListener('click', () => { load(meta); clear.focus(); });

    const isChanged = (r) => r.input.value !== r.original;
    // A half-typed date reads as '' but isn't the same as an empty one.
    const isIncomplete = (r) => r.input.validity.badInput;
    const isDirty = () => wipe || rows.some((r) => isChanged(r) || isIncomplete(r))
      || comments.select.value !== 'keep' || attachments.select.value !== 'keep';

    function load(next) {
      meta = next;
      wipe = false;
      for (const r of rows) {
        const value = meta.fields[r.name];
        r.input.value = r.date ? toLocalInput(value) : value || '';
        r.original = r.input.value; // browsers normalise values, and that isn't an edit
      }
      comments.select.value = attachments.select.value = 'keep';
      refresh();
    }

    // Updates what was found in the files without touching what was typed.
    function describe(next) { meta = next; refresh(); }

    function refresh() {
      for (const r of rows) {
        const changed = isChanged(r);
        const unreadable = meta.unreadable[r.name];
        if (!r.date) r.input.placeholder = isMany && !wipe ? 'Keep each file’s own' : 'Empty';
        r.row.classList.toggle('changed', changed);
        r.undo.hidden = !changed;
        let hint = '';
        if (isIncomplete(r)) hint = 'Enter a full date and time.';
        else if (changed && isMany) hint = 'Will be set in every file.';
        else if (changed) {
          const was = r.date && r.original ? new Date(r.original).toLocaleString() : r.original;
          hint = was ? 'Was: ' + (was.length > 120 ? was.slice(0, 120) + '…' : was) : 'Was empty';
        } else if (unreadable && !wipe) hint = 'The stored date can’t be read: ' + unreadable;
        r.hintText.textContent = hint;
        r.hint.hidden = !hint;
      }
      reset.hidden = !isDirty();

      const parts = [...meta.extras];
      if (meta.hasXmp) parts.push('extra metadata (XMP)');
      extras.hidden = !parts.length;
      extras.textContent = wipe ? `Will also be removed: ${parts.join(', ')}.`
        : `Also stored: ${parts.join(', ')}. “Clear All Metadata” removes this too.`;

      const { count, names } = meta.comments;
      comments.box.hidden = !count;
      comments.note.textContent = plural(count, 'comment or mark', 'comments and marks') + (names.length ? ', by ' + names.join(', ') : '')
        + (comments.select.value === 'remove' ? '. This includes highlights, drawings and stamps already in the file.' : '');
      attachments.box.hidden = !meta.attachments.length;
      attachments.note.textContent = meta.attachments.join(', ');
      onChange();
    }

    // Used by the AI assistant.
    const state = () => ({ wipe, values: rows.map((r) => r.input.value), kept: [comments.select.value, attachments.select.value] });
    function restore(saved) {
      wipe = saved.wipe;
      rows.forEach((r, i) => { r.input.value = saved.values[i]; });
      [comments.select.value, attachments.select.value] = saved.kept;
      refresh();
    }
    // The differences between two states, each with an id for merge().
    function compare(a, b) {
      const out = [];
      const read = (r, v) => (r.date && v ? new Date(v).toLocaleString() : v);
      rows.forEach((r, i) => { if (a.values[i] !== b.values[i]) out.push({ id: 'meta:' + i, title: r.label, before: read(r, a.values[i]), after: read(r, b.values[i]) }); });
      [['Comments', comments], ['Attached files', attachments]].forEach(([title, { select }], i) => {
        const say = (v) => [...select.options].find((o) => o.value === v).textContent;
        if (a.kept[i] !== b.kept[i]) out.push({ id: 'kept:' + i, title, before: say(a.kept[i]), after: say(b.kept[i]) });
      });
      if (b.wipe && !a.wipe) out.push({ id: 'meta:wipe', title: 'Remove all hidden metadata', before: '', after: '' });
      return out;
    }
    // State `a` with only these of the differences to `b`.
    const merge = (a, b, ids) => ({
      wipe: ids.has('meta:wipe') ? b.wipe : a.wipe,
      values: a.values.map((v, i) => (ids.has('meta:' + i) ? b.values[i] : v)),
      kept: a.kept.map((v, i) => (ids.has('kept:' + i) ? b.kept[i] : v)),
    });
    // Takes the names used in ai.js. Sets everything or, if a value doesn't fit, nothing.
    const KEYS = { creationdate: 'created', moddate: 'modified' };
    const keyOf = (r) => KEYS[r.name.toLowerCase()] || r.name.toLowerCase();
    function set(values) {
      const before = state();
      try {
        for (const r of rows) {
          const value = values[keyOf(r)];
          if (value === undefined) continue;
          r.input.value = r.date && /^\d{4}-\d\d-\d\d$/.test(value) ? value + 'T00:00' : value;
          if (value && !r.input.value) throw new Error(`${keyOf(r)} must be a real date such as 2025-01-31T14:30`);
        }
        if (values.comments) {
          if (!meta.comments.count) throw new Error('this PDF has no comments');
          comments.select.value = values.comments;
        }
        if (values.attachments) {
          if (!meta.attachments.length) throw new Error('this PDF has no attached files');
          attachments.select.value = values.attachments;
        }
      } catch (err) { restore(before); throw err; }
      refresh();
    }
    const info = () => ({
      metadata: Object.fromEntries(rows.map((r) => [keyOf(r), r.input.value])),
      other: wipe ? [] : [...meta.extras, ...(meta.hasXmp ? ['XMP'] : [])],
      comments: meta.comments.count ? { count: meta.comments.count, by: meta.comments.names, choice: comments.select.value } : null,
      attachments: meta.attachments.length ? { names: meta.attachments, choice: attachments.select.value } : null,
    });

    return {
      load, describe, isDirty, state, restore, set, wipe: wipeAll, compare, merge, info,
      focusIncomplete() {
        const bad = rows.find(isIncomplete);
        if (bad) { refresh(); bad.input.focus(); }
        return Boolean(bad);
      },
      // What to pass to PdfMeta.write().
      edits() {
        // After a wipe nothing is left, so write every filled field. Otherwise only
        // write what changed, which keeps untouched values exactly as they were.
        const changes = {};
        for (const r of rows) {
          const { value } = r.input;
          if (wipe ? !value : !isChanged(r)) continue;
          if (!r.date) changes[r.name] = value.trim();
          else if (!isChanged(r)) changes[r.name] = meta.fields[r.name];
          else changes[r.name] = value ? new Date(value) : null;
        }
        return { changes, wipe, comments: comments.select.value, attachments: attachments.select.value };
      },
    };
  }

  const singleForm = createMetaForm($('single-meta'), 'single', () => { downloaded = false; updateSave(); });
  const batchForm = createMetaForm($('batch-meta'), 'batch', () => { downloaded = false; updateSave(); });

  /* ---------- screens ---------- */

  function show(view) {
    // One history entry while working, so the browser's Back button returns here.
    if (view !== 'start' && !(history.state && history.state.working)) history.pushState({ working: true }, '');
    document.body.dataset.view = view;
    document.body.classList.remove('show-pages', 'show-panel');
    syncDrawers();
    window.scrollTo(0, 0);
  }

  function hasEdits() {
    const view = document.body.dataset.view;
    if (view === 'editor') return Boolean(current) && (PdfEditor.isEdited() || singleForm.isDirty() || $('output-name').value !== current.outputName);
    return view === 'batch' && (batchForm.isDirty() || $('batch-rename').value !== 'keep');
  }

  function updateSave() {
    const dirty = hasEdits();
    $('save').disabled = saving || !dirty;
    $('save').textContent = saving ? 'Saving…' : 'Download';
    $('batch-save').disabled = saving || !dirty || !batch.some((b) => b.meta);
    $('batch-save').textContent = saving ? 'Saving…' : 'Download ZIP';
  }

  const mayDiscard = () => !hasEdits() || downloaded || window.confirm('Discard the changes you haven’t downloaded?');
  window.addEventListener('beforeunload', (e) => { if (hasEdits() && !downloaded) e.preventDefault(); });

  function goToStart() {
    loadId++; // abandons any file still loading
    Assistant.reset();
    PdfEditor.close();
    current = null;
    batch = [];
    clearError();
    $('status').textContent = '';
    show('start');
    $('choose').focus({ preventScroll: true });
  }
  window.addEventListener('popstate', () => {
    const working = Boolean(history.state && history.state.working);
    if (document.body.dataset.view === 'start') {
      if (working) history.back(); // Forward has nothing to return to
    } else if (!working) {
      if (!saving && mayDiscard()) goToStart();
      else history.pushState({ working: true }, '');
    }
  });
  for (const id of ['back', 'batch-close']) {
    $(id).addEventListener('click', () => { PdfEditor.finishTyping(); history.back(); });
  }

  function syncDrawers() {
    $('toggle-pages').setAttribute('aria-expanded', document.body.classList.contains('show-pages'));
    $('toggle-panel').setAttribute('aria-expanded', document.body.classList.contains('show-panel'));
  }
  for (const [id, own, other] of [['toggle-pages', 'show-pages', 'show-panel'], ['toggle-panel', 'show-panel', 'show-pages']]) {
    $(id).addEventListener('click', () => {
      document.body.classList.remove(other);
      document.body.classList.toggle(own);
      syncDrawers();
    });
  }

  const tabs = ['format', 'document'];
  function showTab(name, focus) {
    for (const t of tabs) {
      $('tab-' + t).setAttribute('aria-selected', t === name);
      $('tab-' + t).tabIndex = t === name ? 0 : -1;
      $('pane-' + t).hidden = t !== name;
    }
    if (focus) $('tab-' + name).focus();
  }
  for (const t of tabs) {
    $('tab-' + t).addEventListener('click', () => showTab(t));
    $('tab-' + t).addEventListener('keydown', (e) => {
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') showTab(tabs[1 - tabs.indexOf(t)], true);
    });
  }
  $('tools').addEventListener('click', () => showTab('format'));

  /* ---------- opening ---------- */

  let startTask = null; // the shortcut chosen on the first page, if any

  function beginTask(task) {
    showTab(task === 'document' ? 'document' : 'format');
    if (task === 'document') document.body.classList.add('show-panel'); // only matters on small screens
    if (task === 'pages') {
      document.body.classList.add('show-pages');
      if (PdfEditor.pageCount() > 1) PdfEditor.arrange(true);
    }
    syncDrawers();
    if (['edit', 'sign', 'redact', 'numbers'].includes(task)) PdfEditor.chooseTool(task);
    if (task === 'numbers') document.body.classList.add('show-panel');
    if (task === 'export') openExport();
    if (task === 'ai') Assistant.open();
    if (task === 'form') {
      PdfEditor.chooseTool(PdfEditor.hasForm() ? 'form' : 'text');
      if (!PdfEditor.hasForm()) notify('This PDF has no fillable fields, so use Add text to type on it.');
    }
    syncDrawers();
  }

  let loadId = 0; // ignores slow loads that a newer one has replaced

  const reasonFor = (err) => {
    if (err instanceof PdfMeta.PdfMetaError) return err.message;
    console.error(err);
    return 'This file couldn’t be opened. Check that it still exists and try again.';
  };
  const bytesOf = async (file) => new Uint8Array(await file.arrayBuffer());
  const formatSize = (n) => (n < 1024 ? n + ' bytes' : n < 1048576 ? Math.round(n / 1024) + ' KB' : (n / 1048576).toFixed(1) + ' MB');
  const baseName = (name) => name.replace(/\.pdf$/i, '');

  async function openFiles(files) {
    if (saving) return;
    if (document.body.dataset.view === 'batch') { await addToBatch(files); return; }
    if (!mayDiscard()) return;
    if (files.length > 1) {
      PdfEditor.close();
      current = null;
      batch = [];
      $('batch-rename').value = 'keep';
      batchForm.load(combined());
      show('batch');
      await addToBatch(files);
    } else await openOne(files[0]);
  }

  async function openOne(file) {
    const id = ++loadId;
    clearError();
    const task = startTask;
    startTask = null;
    $('drop').classList.add('busy');
    $('drop-title').textContent = 'Reading ' + file.name + '…';
    try {
      const bytes = await bytesOf(file);
      const meta = await PdfMeta.read(bytes);
      if (id !== loadId) return;
      Assistant.reset();
      show('editor');
      await PdfEditor.open(bytes);
      if (id !== loadId) return;
      current = { name: file.name, meta, outputName: baseName(file.name) + '-edited' };
      $('output-name').value = current.outputName;
      $('file-info').textContent = `${file.name}: ${plural(meta.pageCount, 'page')}, ${formatSize(bytes.length)}`;
      $('signed').hidden = !meta.signed;
      singleForm.load(meta);
      if (meta.signed) notify('This PDF is digitally signed. Saving a change will make the signature invalid.');
      downloaded = true;
      updateSave();
      $('stage').focus({ preventScroll: true });
      beginTask(task);
    } catch (err) {
      if (id !== loadId) return;
      if (document.body.dataset.view === 'editor' && !(err instanceof PdfMeta.PdfMetaError)) {
        PdfEditor.close();
        current = null;
        show('start');
        history.back();
      }
      notify(`${file.name}: ${reasonFor(err)}`, 'error');
    } finally {
      if (id === loadId) {
        $('drop-title').textContent = 'or drop one here';
        $('drop').classList.remove('busy');
      }
    }
  }

  async function insertFiles(files) {
    clearError();
    for (const file of files) {
      try {
        const bytes = await bytesOf(file);
        await PdfMeta.read(bytes); // gives a clear message for protected or damaged files
        notify(`Inserted ${plural(await PdfEditor.insertPdf(bytes), 'page')} from ${file.name}`);
      } catch (err) {
        notify(`${file.name}: ${reasonFor(err)}`, 'error');
      }
    }
  }

  const onPick = (id, fn) => $(id).addEventListener('change', (e) => {
    const files = [...e.target.files];
    e.target.value = ''; // lets the same file be chosen again
    if (files.length) fn(files);
  });
  onPick('file', openFiles);
  onPick('insert-file', insertFiles);
  // A tool page links here with ?task=sign and so on: that tool opens with the PDF.
  const linked = new URLSearchParams(location.search);
  const known = [...document.querySelectorAll('[data-start]')].map((b) => b.dataset.start).filter(Boolean);
  const preset = known.includes(linked.get('task')) ? linked.get('task') : null;
  const pickFile = (task = null) => { startTask = task || preset; $('file').click(); };
  for (const id of ['drop', 'open-other', 'batch-add']) $(id).addEventListener('click', () => pickFile());
  // Lets visitors try the editor without finding a file first.
  async function openSample() {
    startTask = preset && preset !== 'batch' ? preset : 'edit';
    await openFiles([new File([await SamplePdf.create()], 'sample-order.pdf', { type: 'application/pdf' })]);
    if (current) notify('This is a sample. Click any text to change it.');
  }
  for (const button of document.querySelectorAll('[data-sample]')) button.addEventListener('click', (e) => {
    e.stopPropagation(); // the panel around it opens the file picker
    openSample();
  });
  // The button in the header stands out only once the main one has scrolled away.
  if ('IntersectionObserver' in window) new IntersectionObserver(([e]) => {
    document.querySelector('.site-top').classList.toggle('past', !e.isIntersecting && e.boundingClientRect.top < 0);
  }).observe($('choose'));

  $('start').addEventListener('click', (e) => {
    const button = e.target.closest('[data-start]');
    if (button) pickFile(button.dataset.start);
  });

  // Dropping works anywhere on the page.
  let dragDepth = 0;
  const hasFiles = (e) => e.dataTransfer && e.dataTransfer.types.includes('Files');
  const setDragging = (on) => document.body.classList.toggle('dragging', on);
  window.addEventListener('dragenter', (e) => { if (hasFiles(e)) { dragDepth++; setDragging(true); } });
  window.addEventListener('dragleave', (e) => { if (hasFiles(e) && --dragDepth <= 0) { dragDepth = 0; setDragging(false); } });
  window.addEventListener('dragover', (e) => { if (hasFiles(e)) e.preventDefault(); });
  window.addEventListener('drop', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth = 0;
    startTask = preset;
    setDragging(false);
    const files = [...e.dataTransfer.files];
    if (!files.length) return;
    if (document.body.dataset.view === 'editor') {
      if (files[0].type.startsWith('image/')) { PdfEditor.addImage(files[0]); return; }
      if (e.target.closest('#pages')) { insertFiles(files); return; }
    }
    openFiles(files);
  });

  /* ---------- saving one file ---------- */

  const cleanName = (name) => baseName(name.trim()).replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-').trim() || 'document';

  function download(bytes, name, type) {
    const url = URL.createObjectURL(new Blob([bytes], { type }));
    element('a', { href: url, download: name }).click();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  $('output-name').addEventListener('input', () => { downloaded = false; updateSave(); });

  // The finished PDF, with every page edit and metadata change applied.
  async function produce() {
    const { changes, wipe, comments, attachments } = singleForm.edits();
    // Comments go first: highlights and shapes added here are part of the page, and
    // redacted pages become pictures that comments could no longer be removed from.
    const { bytes, covered } = await PdfEditor.save((b) => (
      comments === 'keep' && attachments === 'keep' ? b : PdfMeta.write(b, {}, { comments, attachments })));
    return { bytes: await PdfMeta.write(bytes, changes, { wipe }), covered };
  }

  const coveredWarning = (n) => `Downloaded, but ${plural(n, 'line')} of original text could only be covered, not removed. If it’s sensitive, use Redact on it instead.`;

  $('save').addEventListener('click', async () => {
    PdfEditor.finishTyping();
    if (singleForm.focusIncomplete()) { showTab('document'); singleForm.focusIncomplete(); return; }
    const name = cleanName($('output-name').value) + '.pdf';
    clearError();
    saving = true;
    updateSave();
    try {
      const { bytes, covered } = await produce();
      download(bytes, name, 'application/pdf');
      downloaded = true;
      if (covered) {
        notify(coveredWarning(covered), 'error');
      } else notify('Downloaded ' + name);
    } catch (err) {
      console.error(err);
      notify('The PDF couldn’t be saved. Your original file hasn’t been changed, and your edits are still here.', 'error');
    } finally {
      saving = false;
      updateSave();
    }
  });

  /* ---------- exporting some pages ---------- */

  function exportHint(bad) {
    const total = PdfEditor.pageCount();
    $('export-hint').textContent = bad ? `Enter page numbers from 1 to ${total}, such as 1-3, 5.` : `For example 1-3, 5. This PDF has ${plural(total, 'page')}.`;
    $('export-hint').classList.toggle('bad', Boolean(bad));
  }

  function openExport() {
    PdfEditor.finishTyping();
    $('export-pages').value = PdfEditor.currentPage();
    exportHint();
    $('export-dialog').showModal();
    $('export-pages').select();
  }
  document.querySelector('[data-page="export"]').addEventListener('click', openExport);
  $('export-cancel').addEventListener('click', () => $('export-dialog').close());

  $('export-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const list = PdfEdit.parsePages($('export-pages').value, PdfEditor.pageCount());
    if (!list) { exportHint(true); $('export-pages').focus(); return; }
    $('export-dialog').close();
    if (singleForm.focusIncomplete()) { showTab('document'); singleForm.focusIncomplete(); return; }
    const base = cleanName($('output-name').value);
    const label = $('export-pages').value.replace(/\s/g, '').replace(/,/g, '_').replace(/^_+|_+$/g, '');
    clearError();
    saving = true;
    updateSave();
    notify('Exporting…');
    try {
      const { bytes, covered } = await produce();
      let name;
      if ($('export-format').value === 'pdf') {
        const pages = list.map((index) => ({ id: 'p' + index, src: 0, index, rotate: 0 }));
        const part = await PdfEdit.apply({ sources: [bytes], pages });
        name = `${base}-pages-${label}.pdf`;
        download(await PdfMeta.write(part.bytes, {}), name, 'application/pdf'); // drops the other pages' data
      } else {
        const images = await PdfEditor.toImages(bytes, list, (n) => notify(`Exporting image ${n} of ${list.length}…`));
        if (images.length === 1) {
          name = `${base}-page-${images[0].page}.png`;
          download(images[0].bytes, name, 'image/png');
        } else {
          name = `${base}-pages.zip`;
          download(fflate.zipSync(Object.fromEntries(images.map((i) => [`${base}-page-${i.page}.png`, i.bytes])), { level: 0 }), name, 'application/zip');
        }
      }
      notify('Downloaded ' + name);
      if (covered) notify(coveredWarning(covered), 'error');
    } catch (err) {
      console.error(err);
      notify('These pages couldn’t be exported. Your edits are still here.', 'error');
    } finally {
      saving = false;
      updateSave();
    }
  });

  /* ---------- several files ---------- */

  // One summary of everything found across the files.
  function combined() {
    const metas = batch.filter((b) => b.meta).map((b) => b.meta);
    const union = (pick) => [...new Set(metas.flatMap(pick))];
    return {
      fields: {},
      unreadable: {},
      extras: union((m) => m.extras),
      hasXmp: metas.some((m) => m.hasXmp),
      comments: { count: metas.reduce((n, m) => n + m.comments.count, 0), names: union((m) => m.comments.names) },
      attachments: union((m) => m.attachments),
    };
  }

  async function addToBatch(files) {
    clearError();
    const list = batch;
    for (const file of files) {
      if (list.some((b) => b.file.name === file.name && b.file.size === file.size && b.file.lastModified === file.lastModified)) continue;
      const item = { file };
      list.push(item);
      renderBatch();
      try { item.meta = await PdfMeta.read(await bytesOf(file)); } catch (err) { item.error = reasonFor(err); }
      if (list !== batch) return; // started over in the meantime
    }
    renderBatch();
  }

  function renderBatch() {
    $('batch-title').textContent = plural(batch.length, 'PDF');
    $('batch-list').replaceChildren(...batch.map((item) => {
      const { file, meta, error } = item;
      let detail = 'Reading…';
      if (error) detail = 'Will be skipped. ' + error;
      else if (meta) {
        const { Title, Author } = meta.fields;
        detail = [plural(meta.pageCount, 'page') + ', ' + formatSize(file.size), Title && 'Title: ' + Title, Author && 'Author: ' + Author, meta.signed && 'Signed (changes will break the signature)'].filter(Boolean).join(' · ');
      }
      const remove = element('button', { type: 'button', className: 'icon-button', innerHTML: '<svg class="icon"><use href="#i-close"/></svg>' });
      remove.setAttribute('aria-label', 'Remove ' + file.name);
      remove.addEventListener('click', () => { batch.splice(batch.indexOf(item), 1); renderBatch(); });
      return element('li', { className: error ? 'bad' : '' },
        element('div', {}, element('strong', { textContent: file.name }), element('span', { textContent: detail })), remove);
    }));
    batchForm.describe(combined());
    updateSave();
  }

  $('batch-rename').addEventListener('change', () => { downloaded = false; updateSave(); });

  $('batch-save').addEventListener('click', async () => {
    if (batchForm.focusIncomplete()) return;
    const { changes, ...options } = batchForm.edits();
    const items = batch.filter((b) => b.meta);
    const numbered = $('batch-rename').value === 'number';
    clearError();
    saving = true;
    updateSave();
    const output = {};
    const failed = [];
    try {
      for (const [i, { file }] of items.entries()) {
        $('batch-save').textContent = `Saving ${i + 1} of ${items.length}…`;
        try {
          const bytes = await PdfMeta.write(await bytesOf(file), changes, options);
          const base = numbered ? 'document-' + (i + 1) : cleanName(file.name);
          let name = base + '.pdf';
          for (let n = 2; output[name]; n++) name = `${base} (${n}).pdf`;
          output[name] = bytes;
        } catch (err) {
          console.error(err);
          failed.push(file.name);
        }
      }
      const count = Object.keys(output).length;
      if (count) {
        // PDFs are already compressed, so store them as they are.
        download(fflate.zipSync(output, { level: 0 }), 'edited-pdfs.zip', 'application/zip');
        downloaded = !failed.length;
        notify(`Downloaded ${plural(count, 'PDF')} in edited-pdfs.zip`);
      }
      if (failed.length) notify('These files couldn’t be saved: ' + failed.join(', '), 'error');
    } catch (err) {
      console.error(err);
      notify('The ZIP couldn’t be created. Try fewer files at a time.', 'error');
    } finally {
      saving = false;
      updateSave();
    }
  });

  // The document beside the task list acts out the task pointed at. Until someone
  // points, it goes through them once while it is in view.
  const desk = document.querySelector('.desk');
  const tasks = [...desk.querySelectorAll('[data-start]')];
  let shown = 0, tour = null;
  const showTask = (i) => {
    shown = i;
    desk.dataset.task = tasks[i].dataset.start;
    tasks.forEach((b, n) => b.classList.toggle('on', n === i));
  };
  const endTour = () => { clearInterval(tour); tour = null; };
  showTask(Math.max(0, tasks.findIndex((b) => b.dataset.start === preset)));
  for (const type of ['pointerover', 'focusin']) desk.addEventListener(type, (e) => {
    const button = e.target.closest('[data-start]');
    if (!button) return;
    endTour();
    deskSeen?.disconnect();
    if (tasks[shown] !== button) showTask(tasks.indexOf(button));
  });
  const deskSeen = 'IntersectionObserver' in window && !matchMedia('(prefers-reduced-motion: reduce)').matches
    ? new IntersectionObserver(([e]) => {
      endTour();
      if (e.isIntersecting) tour = setInterval(() => {
        showTask((shown + 1) % tasks.length);
        if (shown === 0) { endTour(); deskSeen.disconnect(); }
      }, 2400);
    }, { threshold: 0.5 }) : null;
  deskSeen?.observe(desk.querySelector('.desk-stage'));

  // The drawings on the first page play once, when most of one is in view.
  const art = [...document.querySelectorAll('#start .art, #start .ask-art, #start .close svg:not(.line-work)')];
  if ('IntersectionObserver' in window && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    const seen = new IntersectionObserver((entries) => {
      for (const e of entries) if (e.isIntersecting) { e.target.classList.remove('waiting'); seen.unobserve(e.target); }
    }, { threshold: 0.45 });
    for (const el of art) { el.classList.add('waiting'); seen.observe(el); }
  }

  PdfEditor.init({ notify, onSelect: () => showTab('format'), onChange: () => { downloaded = false; updateSave(); Assistant.changed(); } });
  Assistant.init({
    finishTyping: () => PdfEditor.finishTyping(),
    // What the assistant can change besides the pages: the file name and the metadata form.
    properties: {
      info: () => ({ file_name: $('output-name').value, ...singleForm.info() }),
      state: () => ({ name: $('output-name').value, form: singleForm.state() }),
      restore({ name, form }) { $('output-name').value = name; singleForm.restore(form); },
      perform({ action, ...values }) {
        if (action === 'file_name') { $('output-name').value = cleanName(values.name); downloaded = false; updateSave(); }
        else if (action === 'clear_metadata') singleForm.wipe();
        else singleForm.set(values);
      },
      compare: (a, b) => [...(a.name !== b.name ? [{ id: 'name', title: 'File name', before: a.name + '.pdf', after: b.name + '.pdf' }] : []), ...singleForm.compare(a.form, b.form)],
      merge: (a, b, ids) => ({ name: ids.has('name') ? b.name : a.name, form: singleForm.merge(a.form, b.form, ids) }),
    },
  });
  show('start');
  if (preset && linked.has('sample')) openSample();
})();
