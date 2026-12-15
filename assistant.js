/* The AI assistant's panel: the key, the instruction box, and what it shows in each state. */
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const editor = PdfEditor.assistant;
  const root = $('assistant');
  const input = $('ai-input');
  const WORKING = ['reading', 'thinking', 'writing', 'applying'];
  const pause = (ms) => new Promise((r) => setTimeout(r, ms));

  let pending = null;   // the changes being reviewed
  let state = 'idle';   // idle, key, reading, thinking, writing, applying, review, done, answer, error, stopped
  let key = '';
  let job = null;       // the AbortController of the instruction being carried out
  let earlier = [];     // instructions already carried out in this PDF
  let undoStep = null;  // the undo step of the last instruction, and its file name and metadata changes
  let host = { finishTyping() {}, properties: null }; // properties: the file name and metadata, see app.js

  /* ---------- the key ---------- */

  // The key lives in this variable only and is gone when the page closes. If the person
  // asks to remember it, an encrypted copy is stored, which needs their password on each visit.
  const VAULT = 'pdf-editor-key-vault';
  const IDLE = 30 * 60 * 1000; // a remembered key locks itself after this long without use
  const sealed = () => { try { return window.localStorage.getItem(VAULT) || ''; } catch { return ''; } };
  const removeSealed = () => { try { window.localStorage.removeItem(VAULT); } catch { /* nothing was stored */ } };
  let idle = 0;
  let turning = 0; // counts key form submissions, so that a slow one can't overwrite a newer choice

  // Earlier versions stored the key unencrypted. It works for this visit, and the stored copy goes.
  for (const name of ['sessionStorage', 'localStorage']) {
    try {
      key = key || window[name].getItem('pdf-editor-anthropic-key') || '';
      window[name].removeItem('pdf-editor-anthropic-key');
    } catch { /* storage is unavailable */ }
  }

  function keepAwake() {
    clearTimeout(idle);
    if (key && sealed()) idle = setTimeout(() => { if (job) keepAwake(); else lock(); }, IDLE);
  }
  function lock() {
    key = '';
    turning++;
    clearTimeout(idle);
    if (state === 'key') openKey();
  }

  function clearSecrets() { for (const id of ['ai-key', 'ai-password', 'ai-unlock']) $(id).value = ''; }
  function keyError(text, field) {
    $('ai-key-error').textContent = text;
    shake();
    field.focus();
  }
  function showPassword() { $('ai-password-row').hidden = !$('ai-remember').checked; }

  function openKey(text = '') {
    const locked = Boolean(sealed()) && !key;
    turning++;
    clearSecrets();
    keyBusy(false);
    $('ai-unlock-form').hidden = !locked;
    $('ai-key-form').hidden = locked;
    $('ai-remember').checked = Boolean(sealed());
    $('ai-remember').parentElement.hidden = !KeyVault.available();
    showPassword();
    $('ai-key').placeholder = key ? 'Leave empty to keep the current key' : 'sk-ant-…';
    $('ai-forget').hidden = !key && !locked;
    $('ai-lock').hidden = !key || !sealed();
    $('ai-key-cancel').textContent = key ? 'Keep current key' : 'Not now';
    $('ai-key-error').textContent = text;
    show('key');
    $(locked ? 'ai-unlock' : 'ai-key').focus();
  }
  function keyBusy(on) {
    for (const button of root.querySelectorAll('.ai-setup button[type="submit"]')) button.disabled = on;
  }
  function keyReady(value) {
    key = value;
    clearSecrets();
    keepAwake();
    show('idle');
    input.focus();
    if (input.value.trim()) submit(); // it was waiting for the key
  }

  $('ai-remember').addEventListener('change', () => { showPassword(); if ($('ai-remember').checked) $('ai-password').focus(); });
  $('ai-key-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const value = $('ai-key').value.trim() || key;
    if (!/^sk-ant-\S{20,}$/.test(value)) {
      keyError(value ? 'That doesn’t look like a complete Anthropic key. Keys start with sk-ant-.' : 'Paste your key first.', $('ai-key'));
      return;
    }
    if (!$('ai-remember').checked) { removeSealed(); keyReady(value); return; }
    const password = $('ai-password').value;
    if (password.length < KeyVault.MIN_PASSWORD) { keyError(`Use a password of at least ${KeyVault.MIN_PASSWORD} characters. A short sentence works well.`, $('ai-password')); return; }
    const turn = ++turning;
    keyBusy(true);
    try {
      const box = await KeyVault.seal(value, password);
      if (turn !== turning) return;
      window.localStorage.setItem(VAULT, box);
    } catch {
      if (turn !== turning) return;
      keyBusy(false);
      keyError('This browser couldn’t store the key. Untick “Remember” to use it for this visit.', $('ai-password'));
      return;
    }
    keyBusy(false);
    keyReady(value);
  });
  $('ai-unlock-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const turn = ++turning;
    keyBusy(true);
    const value = await KeyVault.open(sealed(), $('ai-unlock').value);
    if (turn !== turning) return;
    keyBusy(false);
    if (value) { keyReady(value); return; }
    $('ai-unlock').value = '';
    keyError('That password doesn’t unlock the key. If you’ve forgotten it, choose “Forget key” and paste your key again.', $('ai-unlock'));
  });
  $('ai-lock').addEventListener('click', lock);
  $('ai-forget').addEventListener('click', () => {
    key = '';
    removeSealed();
    clearTimeout(idle);
    openKey();
  });
  // Forgetting the key in one tab forgets it in the others.
  window.addEventListener('storage', (e) => { if ((e.key === VAULT || e.key === null) && !e.newValue) lock(); });
  $('ai-key-cancel').addEventListener('click', () => { if (!key) { shut(); return; } turning++; clearSecrets(); show('idle'); input.focus(); });
  $('ai-settings').addEventListener('click', () => openKey());

  /* ---------- states ---------- */

  function show(next, text = '') {
    state = next;
    const working = WORKING.includes(next);
    root.dataset.state = next;
    root.classList.toggle('working', working);
    const locked = working || next === 'review';
    document.body.classList.toggle('ai-working', locked);
    document.body.dataset.ai = locked ? next : '';
    // Nothing can be edited by hand while the assistant works or its changes are reviewed.
    for (const el of document.querySelectorAll('.topbar .group, #open-other, #save, #output-name, #tools, #pages, #panel')) el.inert = locked;
    $('ai-send').setAttribute('aria-label', working ? 'Stop' : 'Send');
    $('ai-send').title = working ? 'Stop (Esc)' : 'Send (Enter)';
    $('ai-send').disabled = !working && !input.value.trim();
    input.readOnly = working;
    $('ai-settings').disabled = working;
    $('ai-scope').disabled = working;
    if (text || next === 'idle' || next === 'key') say(text);
    $('ai-undo').hidden = next !== 'done' || !undoStep;
    $('ai-retry').hidden = next !== 'error' && next !== 'stopped';
    const open = { ideas: next === 'idle' && !input.value.trim(), result: Boolean(text) || working || ['done', 'answer', 'error', 'stopped'].includes(next), setup: next === 'key', review: next === 'review' };
    for (const [name, on] of Object.entries(open)) {
      const el = root.querySelector('.ai-' + name);
      el.classList.toggle('open', on);
      el.inert = !on;
    }
    if (!working) $('ai-bar').style.removeProperty('--done');
  }

  // Swaps the message with a short cross-fade instead of a jump.
  let spoken = '';
  function say(text) {
    if (text === spoken) return;
    spoken = text;
    if (!text) return; // the area is closing, so leave the old words until it's gone
    const el = $('ai-text');
    const counting = el.textContent.replace(/\d+/g, '') === text.replace(/\d+/g, '');
    RichText.render(el, text);
    if (!counting) { el.classList.remove('in'); void el.offsetWidth; el.classList.add('in'); }
  }

  function shake() {
    root.classList.remove('shake');
    void root.offsetWidth;
    root.classList.add('shake');
  }

  /* ---------- opening and closing ---------- */

  function open() {
    PdfEditor.arrange(false);
    root.classList.add('open');
    $('ai-open').setAttribute('aria-expanded', 'true');
    $('ai-open').inert = true;
    $('ai-bar').inert = false;
    $('ai-scope').hidden = PdfEditor.pageCount() < 2;
    if (!key) openKey(); else input.focus({ preventScroll: true });
  }
  function shut() {
    if (job || pending) return;
    root.classList.remove('open');
    $('ai-open').setAttribute('aria-expanded', 'false');
    $('ai-open').inert = false;
    $('ai-bar').inert = true;
    turning++;
    clearSecrets();
    show('idle');
    $('ai-open').focus({ preventScroll: true });
  }
  $('ai-open').addEventListener('click', open);
  $('ai-close').addEventListener('click', () => { if (job) stop(); else shut(); });

  document.addEventListener('keydown', (e) => {
    if (document.body.dataset.view !== 'editor' || document.querySelector('dialog[open]')) return;
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); if (pending) $('ai-review').focus(); else if (root.classList.contains('open')) input.focus(); else open(); return; }
    if (e.key === 'Escape' && job) { e.preventDefault(); stop(); }
  });
  root.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !job && !pending) { e.stopPropagation(); if (state === 'key' && key) { turning++; clearSecrets(); show('idle'); input.focus(); } else shut(); }
  });

  /* ---------- the instruction ---------- */

  const grow = () => { input.style.height = 'auto'; input.style.height = Math.min(Math.max(input.scrollHeight, 40), 132) + 'px'; };
  input.addEventListener('input', () => { grow(); if (!job) show('idle'); });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); if (!job) submit(); }
    if (e.key === 'ArrowUp' && !input.value && earlier.length) { e.preventDefault(); input.value = earlier[earlier.length - 1].instruction; grow(); show('idle'); }
  });
  root.querySelector('.ai-ideas').addEventListener('click', (e) => {
    const idea = e.target.closest('[data-idea]');
    if (!idea) return;
    input.value = idea.dataset.idea;
    grow();
    show('idle');
    input.focus();
    // Ideas with a blank to fill in select it.
    const blank = input.value.indexOf('…');
    if (blank >= 0) input.setSelectionRange(blank, blank + 1);
  });
  $('ai-form').addEventListener('submit', (e) => { e.preventDefault(); if (job) stop(); else submit(); });
  $('ai-retry').addEventListener('click', () => submit());
  $('ai-undo').addEventListener('click', () => {
    if (!undoStep) return;
    const { step, meta } = undoStep;
    undoStep = null; // undoing changes the document, which would clear it halfway
    if (step && editor.latest() === step) editor.undo();
    // Only what the assistant changed goes back, not what was typed since.
    if (meta) { const { properties: p } = host; p.restore(p.merge(p.state(), meta.before, meta.ids)); }
    earlier.pop();
    show('idle', 'Undone.');
    input.focus();
  });

  function stop() { if (job) job.abort(); }

  let lastInstruction = '';
  async function submit() {
    const instruction = input.value.trim() || lastInstruction;
    if (!instruction || job || pending) return;
    if (!key) { input.value = instruction; openKey(); return; }
    keepAwake();
    lastInstruction = instruction;
    const own = job = new AbortController();
    const { signal } = own;
    const current = () => job === own;
    undoStep = null;
    let meta = null;
    let applied = 0;
    let began = false;
    show('reading', 'Reading the pages');
    try {
      host.finishTyping();
      const document = await editor.inventory($('ai-scope').value === 'page' && PdfEditor.pageCount() > 1, (n, total) => {
        if (signal.aborted) throw new PdfAi.AiError('stopped', 'Stopped.');
        if (total > 3) say(`Reading page ${n} of ${total}`);
      });
      if (signal.aborted) throw new PdfAi.AiError('stopped', 'Stopped.');
      document.properties = host.properties.info();
      editor.begin();
      began = true;
      const client = new AnthropicSDK.default({ apiKey: key, dangerouslyAllowBrowser: true, maxRetries: 2 });
      const result = await PdfAi.run({
        client, instruction, document, earlier, signal,
        async perform(edit) {
          if (PdfAi.PROPERTY_ACTIONS.includes(edit.action)) {
            meta = meta || host.properties.state();
            host.properties.perform(edit);
            applied++;
            return { count: 1 };
          }
          const done = await editor.perform(edit);
          applied++;
          return done;
        },
        onState(name, n, total) {
          if (!current()) return;
          if (name === 'thinking') show('thinking', n ? 'Checking the result' : 'Working out the changes');
          if (name === 'writing' && n) show('writing', n === 1 ? 'Writing 1 change' : `Writing ${n} changes`);
          if (name === 'applying') { show('applying', `Applying ${n} of ${total}`); $('ai-bar').style.setProperty('--done', n / total); }
        },
      });
      if (!current()) return;
      await pause(160); // lets the last count be seen
      if (!current()) return;
      const failed = !result.failed.length ? '' : result.failed.length === 1 ? ' 1 change couldn’t be made.' : ` ${result.failed.length} changes couldn’t be made.`;
      const after = meta && host.properties.state();
      const about = meta ? host.properties.compare(meta, after) : [];
      const outcome = { instruction, failed, meta: about.length ? { before: meta, after, ids: new Set(about.map((u) => u.id)) } : null, summary: result.text || (result.count === 1 ? 'Made 1 change.' : `Made ${result.count} changes.`) };
      if (preview && result.kind === 'done') {
        const units = editor.review();
        units.push(...about.map((u) => ({ kind: 'setting', details: [], boxes: [], pageId: null, ...u })));
        if (units.length) {
          job = null;
          startReview({ ...outcome, units });
          return;
        }
      }
      job = null;
      keep(outcome, result.kind === 'done' ? '' : result.text);
      input.focus({ preventScroll: true });
    } catch (err) {
      if (!current()) return;
      job = null;
      const { kind, text } = signal.aborted ? { kind: 'stopped' } : PdfAi.explain(err, AnthropicSDK.default);
      if (began) editor.rollback();
      if (meta) host.properties.restore(meta);
      if (kind === 'key') { openKey(text); shake(); return; }
      if (kind === 'stopped') show('stopped', 'Stopped. Nothing was changed.');
      else {
        // The error itself can hold the request, so only its type is logged.
        console.warn('Assistant: ' + (err && err.name), err && err.status ? err.status : '');
        show('error', applied ? `${text} The PDF was left as it was.` : text);
        shake();
      }
      input.focus({ preventScroll: true });
    }
  }

  // Makes the assistant's changes one undo step and says what was done.
  function keep({ instruction, meta, failed, summary }, answer) {
    const before = editor.latest();
    const touched = editor.commit();
    const step = editor.latest() !== before ? editor.latest() : null;
    if (!step && !meta) { show('answer', answer || 'Nothing needed changing.' + failed); return; }
    undoStep = { step, meta };
    earlier.push({ instruction, summary });
    input.value = '';
    grow();
    show('done', summary + failed);
    editor.reveal(touched);
  }

  /* ---------- reviewing ---------- */

  const PREVIEW = 'pdf-editor-preview-changes';
  let preview = true;
  try { preview = window.localStorage.getItem(PREVIEW) !== 'off'; } catch { /* stays on */ }
  function setPreview(on) {
    preview = on;
    $('ai-preview').setAttribute('aria-pressed', String(on));
    $('ai-preview').title = on ? 'Preview is on: you approve changes first' : 'Preview is off: changes apply right away';
  }
  setPreview(preview);
  $('ai-preview').addEventListener('click', () => {
    setPreview(!preview);
    try { window.localStorage.setItem(PREVIEW, preview ? 'on' : 'off'); } catch { /* for this visit only */ }
  });

  const make = (tag, className, text) => {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined) el.textContent = text; // never HTML: this is text from the PDF
    return el;
  };
  const short = (text) => (text.length > 220 ? text.slice(0, 220) + '…' : text);

  const rows = () => [...$('ai-changes').querySelectorAll('.ai-change')];
  const isCalm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

  // One change: a checkbox, and a button that shows the place on the page.
  function rowOf(u, i) {
    const row = make('li', 'ai-change ' + u.kind);
    row.dataset.change = u.id;
    row.style.setProperty('--i', Math.min(i, 8));
    const box = make('input');
    box.type = 'checkbox';
    box.checked = true;
    box.setAttribute('aria-label', [u.title, u.before && u.after ? `${short(u.before)} to ${short(u.after)}` : short(u.before || u.after || u.text || '')].filter(Boolean).join(': '));
    const body = make(u.boxes.length ? 'button' : 'div', 'ai-change-body');
    if (u.boxes.length) { body.type = 'button'; body.dataset.find = ''; body.title = 'Show on the page'; }
    const main = make('span', 'ai-change-main');
    const notes = [];
    const isSetting = u.kind === 'setting' || u.kind === 'field' || u.kind === 'order';
    if (u.before || u.after) {
      const parts = u.before && u.after ? PdfReview.diff(short(u.before), short(u.after)) : [{ text: short(u.before || u.after), kind: u.before ? 'del' : 'ins' }];
      parts.forEach((p, k) => {
        // Old and new as a whole are set apart by an arrow.
        if (parts.length === 2 && k === 1 && parts[0].kind === 'del' && p.kind === 'ins') main.append(make('span', 'ai-arrow', ' → '));
        main.append(make({ del: 'del', ins: 'ins', same: 'span' }[p.kind], '', p.text));
      });
      if ((isSetting || u.kind === 'add') && u.title !== 'Add text') notes.push(u.title);
    } else {
      main.textContent = short(u.text || u.title);
      if (u.text && u.title !== 'Change style') notes.push(u.title);
    }
    body.append(main);
    const caption = [...notes, ...u.details].join(', ');
    if (caption || u.colors) {
      const more = make('span', 'ai-change-details');
      if (u.colors) {
        const colors = make('span', 'ai-colors');
        for (const c of u.colors) if (c) { const dot = make('i'); dot.style.background = c; colors.append(dot); }
        colors.append(make('span', 'visually-hidden', u.colors[0] ? `Color ${u.colors[0]} to ${u.colors[1] || 'none'}` : `Color ${u.colors[1]}`));
        more.append(colors);
      }
      more.append(caption);
      body.append(more);
    }
    row.append(box, body);
    return row;
  }

  function startReview(details) {
    pending = { ...details, accepted: new Set(details.units.map((u) => u.id)), original: false };
    const many = new Set(details.units.map((u) => u.pageId)).size > 1 && PdfEditor.pageCount() > 1;
    let page;
    $('ai-changes').replaceChildren(...details.units.flatMap((u, i) => {
      const row = rowOf(u, i);
      if (!many || u.pageId === page) return [row];
      page = u.pageId;
      const number = PdfEditor.pageNumber(page);
      const head = make('li', 'ai-change-page', page === null ? 'Whole document' : number ? `Page ${number}` : 'Deleted pages');
      return [head, row];
    }));
    $('ai-count').textContent = '';
    note(details.failed.trim());
    show('review');
    count();
    $('ai-changes').scrollTop = 0;
    edges();
    const first = details.units.find((u) => u.boxes.length);
    if (first) point(first.id, true);
    $('ai-review').setAttribute('aria-label', details.units.length === 1 ? '1 change to review' : `${details.units.length} changes to review`);
    $('ai-review').focus({ preventScroll: true });
  }

  function note(text) { $('ai-note').textContent = text; }
  // Fades the list where more of it is hidden.
  function edges() {
    const list = $('ai-changes');
    list.classList.toggle('more-above', list.scrollTop > 2);
    list.classList.toggle('more-below', list.scrollTop + list.clientHeight < list.scrollHeight - 2);
  }
  $('ai-changes').addEventListener('scroll', edges, { passive: true });
  new ResizeObserver(edges).observe($('ai-changes'));

  // Changes a label, sliding the new one in if the words are different.
  function swap(el, text) {
    if (el.textContent === text) return;
    const first = !el.textContent;
    el.textContent = text;
    if (first) return;
    el.classList.remove('in');
    void el.offsetWidth;
    el.classList.add('in');
  }

  function count() {
    const { units, accepted, original } = pending;
    const [n, total] = [accepted.size, units.length];
    $('ai-all').checked = n === total;
    $('ai-all').indeterminate = n > 0 && n < total;
    $('ai-all').setAttribute('aria-label', 'Accept all changes');
    swap($('ai-count'), n < total ? `${n} of ${total} changes` : total === 1 ? '1 change' : `${total} changes`);
    $('ai-apply').textContent = n === total ? 'Apply' : `Apply ${n}`;
    $('ai-apply').disabled = !n;
    $('ai-original').setAttribute('aria-pressed', String(original));
    $('ai-changed').setAttribute('aria-pressed', String(!original));
    root.classList.toggle('original', original);
    for (const row of rows()) {
      const on = accepted.has(row.dataset.change);
      row.classList.toggle('off', !on);
      row.querySelector('input').checked = on;
    }
  }

  // Updates the pages to a new choice. A choice that can't work is not taken.
  function choose(accepted, original = false) {
    try {
      editor.choose(accepted, original);
      if (pending.meta) host.properties.restore(host.properties.merge(pending.meta.before, pending.meta.after, original ? new Set() : accepted));
      Object.assign(pending, { accepted, original });
      note('');
    } catch (err) {
      note(err.message + ' That choice would leave none, so it wasn’t made.');
      shake();
    }
    count();
  }
  function toggle(id) {
    const next = new Set(pending.accepted);
    if (!next.delete(id)) next.add(id);
    choose(next);
  }
  function point(id, scroll) {
    editor.point(id, scroll);
    for (const row of rows()) row.classList.toggle('active', row.dataset.change === id);
  }

  // Switches between the original and the changes, with a sweep across the page
  // in browsers that support it.
  function compare(original) {
    if (!pending || pending.original === original) return;
    const turn = () => { if (pending) choose(pending.accepted, original); };
    if (!document.startViewTransition || isCalm()) { turn(); return; }
    const html = document.documentElement;
    html.dataset.compare = original ? 'back' : 'forward';
    const move = document.startViewTransition(turn);
    const own = pending.move = move;
    move.ready.catch(() => {}); // skipped, for example by a second click
    move.finished.catch(() => {}).then(() => { if (!pending || pending.move === own) delete html.dataset.compare; });
  }

  $('ai-changes').addEventListener('change', (e) => {
    const { change } = e.target.closest('li').dataset;
    toggle(change);
    point(change);
  });
  $('ai-changes').addEventListener('click', (e) => { if (e.target.closest('[data-find]')) point(e.target.closest('li').dataset.change, true); });
  for (const type of ['pointerover', 'focusin']) $('ai-changes').addEventListener(type, (e) => { const row = e.target.closest('.ai-change'); if (row && pending) point(row.dataset.change); });
  $('ai-all').addEventListener('change', () => choose(new Set($('ai-all').checked ? pending.units.map((u) => u.id) : [])));
  $('ai-original').addEventListener('click', () => compare(true));
  $('ai-changed').addEventListener('click', () => compare(false));

  // A click on a marked place on the page accepts or rejects it.
  $('stage').addEventListener('click', (e) => {
    const mark = pending && e.target.closest('.proposal');
    if (!mark) return;
    const id = mark.dataset.change;
    toggle(id);
    point(id);
    const row = rows().find((x) => x.dataset.change === id);
    if (row) row.scrollIntoView({ block: 'nearest', behavior: isCalm() ? 'auto' : 'smooth' });
  });

  $('ai-apply').addEventListener('click', () => {
    if (!pending) return;
    if (pending.original) choose(pending.accepted);
    const { units, accepted, meta, summary, ...rest } = pending;
    pending = null;
    const all = accepted.size === units.length;
    const ids = new Set(meta ? [...meta.ids].filter((id) => accepted.has(id)) : []);
    keep({
      ...rest, meta: ids.size ? { ...meta, ids } : null,
      summary: all ? summary : `Applied ${accepted.size} of ${units.length} changes.`,
    });
    if (!all && earlier.length) earlier[earlier.length - 1].summary = `${summary} The user kept only ${accepted.size} of these ${units.length} changes.`;
    input.focus({ preventScroll: true });
  });
  $('ai-discard').addEventListener('click', () => {
    if (!pending) return;
    const { meta } = pending;
    pending = null;
    editor.rollback();
    if (meta) host.properties.restore(meta.before);
    show('stopped', 'Discarded. Nothing was changed.');
    input.focus({ preventScroll: true });
  });

  window.Assistant = {
    open,
    init(options) { host = { ...host, ...options }; },
    // Called when a PDF is opened or closed.
    reset() {
      if (job) { job.abort(); job = null; }
      pending = null;
      earlier = [];
      undoStep = null;
      lastInstruction = '';
      input.value = '';
      grow();
      root.classList.remove('open', 'shake');
      $('ai-open').inert = false;
      $('ai-bar').inert = true;
      $('ai-open').setAttribute('aria-expanded', 'false');
      $('ai-scope').value = 'all';
      show('idle');
    },
    // The Undo button only fits while the assistant's change is the newest one.
    changed() {
      if (state === 'done' && undoStep && undoStep.step && editor.latest() !== undoStep.step) { undoStep = null; show('idle'); }
    },
  };
  $('ai-bar').inert = true;
  show('idle');
})();
