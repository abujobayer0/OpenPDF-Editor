/*
 * The page editor: shows pages, and lets people place, move and change objects.
 * It only keeps a list of edits. editing.js applies them when saving.
 */
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const { smoothStroke, arrowHead, isBasicText, LINE_HEIGHT, ASCENT, ALIGN } = PdfEdit;
  pdfjsLib.GlobalWorkerOptions.workerSrc = 'vendor/pdf.worker.min.js';

  const TOOLS = [
    { id: 'select', label: 'Select', key: 'v', hint: 'Click anything you’ve added to move, resize or restyle it.' },
    { id: 'edit', label: 'Edit text', key: 'e', gap: true, hint: 'Click a line of text in the PDF to change or delete it.' },
    { id: 'text', label: 'Add text', key: 't', hint: 'Click where the text should start.' },
    { id: 'highlight', label: 'Highlight', key: 'h', gap: true, hint: 'Drag across the area to highlight.' },
    { id: 'draw', label: 'Draw', key: 'd', hint: 'Draw on the page.' },
    { id: 'rect', label: 'Rectangle', key: 'r', hint: 'Drag to draw a rectangle.' },
    { id: 'ellipse', label: 'Ellipse', key: 'o', hint: 'Drag to draw an ellipse.' },
    { id: 'line', label: 'Line', key: 'l', hint: 'Drag to draw a line.' },
    { id: 'arrow', label: 'Arrow', key: 'a', hint: 'Drag from the tail to the tip.' },
    { id: 'image', label: 'Image', gap: true },
    { id: 'sign', label: 'Sign' },
    { id: 'form', label: 'Fill form', gap: true, passive: true, hint: 'Type in the fields on the page, or click boxes and buttons to select them.' },
    { id: 'numbers', label: 'Page numbers', gap: true, passive: true, hint: 'Adds a number to every page. Numbers follow the page order if you change it.' },
    { id: 'watermark', label: 'Watermark', passive: true, hint: 'Adds the same text across every page.' },
    { id: 'redact', label: 'Redact', key: 'x', gap: true, hint: 'Drag over anything that must be removed. Pages with redactions are saved as pictures, so nothing underneath can be recovered. Their text can no longer be selected or searched.' },
  ];
  const FAMILIES = {
    Helvetica: 'Helvetica, Arial, sans-serif',
    Times: '"Times New Roman", Times, serif',
    Courier: '"Courier New", Courier, monospace',
  };
  const DEFAULT_SETTINGS = {
    numbers: { on: false, place: 'bottom-center', format: 'n', start: 1, size: 10, color: '#111111' },
    watermark: { on: false, text: 'DRAFT', angle: -45, opacity: 0.15, color: '#c62828' },
  };
  const COLORS = ['#111111', '#c62828', '#1a5fb4', '#1b7f4b', '#e08a00', '#ffffff'];
  const MARKER_COLORS = ['#ffe34d', '#a5f2a0', '#9fdcff', '#ffb8d9', '#ffc48a'];
  const NAMES = { text: 'Text', image: 'Image', rect: 'Rectangle', ellipse: 'Ellipse', line: 'Line', arrow: 'Arrow', draw: 'Drawing', highlight: 'Highlight', redact: 'Redaction' };

  const styles = {
    text: { font: 'Helvetica', size: 14, color: '#111111', bold: false, italic: false, opacity: 1 },
    highlight: { fill: '#ffe34d', opacity: 1 },
    draw: { stroke: '#1a5fb4', strokeWidth: 2, opacity: 1 },
    rect: { stroke: '#c62828', strokeWidth: 2, fill: null, opacity: 1 },
    ellipse: { stroke: '#c62828', strokeWidth: 2, fill: null, opacity: 1 },
    line: { stroke: '#c62828', strokeWidth: 2, opacity: 1 },
    arrow: { stroke: '#c62828', strokeWidth: 2, opacity: 1 },
    redact: { fill: '#000000' },
  };

  let onChange = () => {};
  let notify = () => {};
  let onSelect = () => {};
  let sources = []; // { bytes, pdf }
  const picked = new Set(); // pages ticked in the page list; the buttons use the current page if there are none
  let arranging = false;    // the page list fills the window
  let pages = [];   // { id, src, index, rotate, w, h } or { id, blank, ... }; w and h are before `rotate`
  let objects = [];
  let settings = JSON.parse(JSON.stringify(DEFAULT_SETTINGS)); // page numbers and watermark
  let answers = {}; // form field name -> value
  let hasForm = false;
  let assets = {};  // id -> { bytes, type, url }
  let undoStack = [];
  let redoStack = [];
  let tool = 'select';
  let selectedId = null;
  let currentId = null;
  let zoom = 1;
  let fit = true;
  let typing = null; // the open text box, if any
  let busy = null; // set while the assistant works: { before, pictures, touched }
  let nextId = 1;
  const views = new Map(); // page id -> DOM and render state
  const stage = $('stage');
  const uid = (prefix) => prefix + nextId++;
  const icon = (name) => `<svg class="icon" aria-hidden="true"><use href="#i-${name}"/></svg>`;
  const escape = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const pageById = (id) => pages.find((p) => p.id === id);
  const selected = () => objects.find((o) => o.id === selectedId) || null;
  const sizeOf = (p) => (p.rotate % 180 ? [p.h, p.w] : [p.w, p.h]);

  /* ---------- history ---------- */

  const snapshot = () => JSON.stringify({ pages, objects, settings, answers });

  function record(before) {
    if (before === snapshot()) return;
    undoStack.push(before);
    if (undoStack.length > 200) undoStack.shift();
    redoStack = [];
  }

  function change(fn) {
    const before = snapshot();
    fn();
    record(before);
    refresh();
  }

  function travel(from, to) {
    closeTyping();
    if (!from.length) return;
    to.push(snapshot());
    ({ pages, objects, settings, answers } = JSON.parse(from.pop()));
    refresh();
  }

  function refresh() {
    if (!selected()) selectedId = null;
    if (!pageById(currentId)) currentId = pages.length ? pages[0].id : null;
    layoutPages();
    for (const p of pages) { repaint(views.get(p.id)); drawObjects(p.id); syncFields(views.get(p.id)); }
    renderFormat();
    $('undo').disabled = !undoStack.length;
    $('redo').disabled = !redoStack.length;
    onChange();
  }

  /* ---------- opening ---------- */

  async function addSource(bytes) {
    // pdf.js takes ownership of the buffer it's given, so hand it a copy.
    // isEvalSupported: false avoids running code built from font data.
    const pdf = await pdfjsLib.getDocument({ data: bytes.slice(), isEvalSupported: false, verbosity: 0 }).promise;
    const src = sources.push({ bytes, pdf }) - 1;
    const list = [];
    for (let index = 0; index < pdf.numPages; index++) {
      const { width, height } = (await pdf.getPage(index + 1)).getViewport({ scale: 1 });
      list.push({ id: uid('p'), src, index, rotate: 0, w: width, h: height });
    }
    return list;
  }

  async function open(bytes) {
    close();
    pages = await addSource(bytes);
    hasForm = Boolean(await sources[0].pdf.getFieldObjects());
    document.querySelector('[data-tool="form"]').hidden = !hasForm;
    currentId = pages[0].id;
    fit = true;
    setTool('select');
    stage.scrollTop = 0;
    applyFit();
    refresh();
  }

  function close() {
    busy = null;
    closeTyping(true);
    for (const id of [...cleaned.keys()]) forget(id);
    for (const s of sources) s.pdf.destroy();
    for (const a of Object.values(assets)) URL.revokeObjectURL(a.url);
    alphabets.clear();
    sources = []; pages = []; objects = []; assets = {}; answers = {}; hasForm = false; undoStack = [];
    settings = JSON.parse(JSON.stringify(DEFAULT_SETTINGS)); redoStack = [];
    selectedId = currentId = null;
    picked.clear();
    arrange(false);
    for (const v of views.values()) dropView(v);
    views.clear();
  }

  async function insertPdf(bytes) {
    const added = await addSource(bytes);
    change(() => {
      pages.splice(pages.findIndex((p) => p.id === currentId) + 1, 0, ...added);
      currentId = added[0].id;
    });
    goTo(currentId);
    return added.length;
  }

  /* ---------- page views ---------- */

  const mainWatcher = new IntersectionObserver((entries) => entries.forEach((e) => {
    const v = views.get(e.target.dataset.page);
    if (!v) return;
    v.visible = e.isIntersecting;
    if (v.visible) paintPage(v);
    else v.main.reset(); // frees the memory of pages far off screen
  }), { root: stage, rootMargin: '800px 0px' });

  const thumbWatcher = new IntersectionObserver((entries) => entries.forEach((e) => {
    const v = views.get(e.target.dataset.page);
    if (v && e.isIntersecting) paintThumb(v);
  }), { root: $('thumbs'), rootMargin: '400px 0px' });

  function createView(p) {
    const el = document.createElement('div');
    el.className = 'page';
    el.dataset.page = p.id;
    el.innerHTML = '<div class="paper"></div><div class="fields"></div><svg class="marks"></svg><svg class="objects"></svg>';
    const thumb = document.createElement('li');
    thumb.dataset.page = p.id;
    thumb.innerHTML = '<button type="button"><span class="thumb-page"><span class="paper"></span><svg class="marks"></svg><svg class="objects"></svg></span><span class="thumb-number"></span></button><button type="button" class="thumb-tick" tabindex="-1" aria-pressed="false"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></button>';
    const v = {
      id: p.id, el, thumb, visible: false, lines: null, fields: null,
      main: createSurface(el.querySelector('.paper'), () => { drawObjects(p.id); if (typing) placeTyping(); }),
      small: createSurface(thumb.querySelector('.paper'), () => drawObjects(p.id)),
    };
    views.set(p.id, v);
    mainWatcher.observe(el);
    thumbWatcher.observe(thumb);
    return v;
  }

  function dropView(v) {
    mainWatcher.unobserve(v.el);
    thumbWatcher.unobserve(v.thumb);
    v.main.reset();
    v.small.reset();
    v.el.remove();
    v.thumb.remove();
  }

  // Draws one page at one size, ignoring requests that a newer one has replaced.
  // `gone` holds the keys of old lines that the picture on show no longer contains.
  function createSurface(holder, onPaint) {
    let key = '';
    let task = null;
    return {
      gone: new Set(),
      reset() { key = ''; this.gone = new Set(); if (task) task.cancel(); task = null; holder.replaceChildren(); },
      async paint(p, scale) {
        const erased = objects.filter((o) => o.pageId === p.id && o.type === 'erase');
        const want = [p.src, p.index, p.rotate, scale.toFixed(3), ...erased.map((o) => o.line)].join();
        if (p.blank || want === key) return;
        key = want;
        if (task) task.cancel();
        try {
          const { page, gone } = await pageWithout(p, erased);
          if (key !== want) return;
          const viewport = page.getViewport({ scale, rotation: (page.rotate + p.rotate) % 360 });
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(viewport.width));
          canvas.height = Math.max(1, Math.round(viewport.height));
          task = page.render({ canvasContext: canvas.getContext('2d', { willReadFrequently: true }), viewport });
          await task.promise;
          if (key === want) {
            holder.replaceChildren(canvas);
            this.gone = gone;
            onPaint();
          }
        } catch (err) {
          if (err && err.name === 'RenderingCancelledException') return;
          console.error(err);
          if (key === want) notify('Page ' + (pages.indexOf(p) + 1) + ' couldn’t be displayed.', 'error');
        }
      },
    };
  }

  // The page as pdf.js sees it, with edited lines taken out the same way as when saving.
  // Row colors, borders and pictures behind the old text therefore stay as they were.
  const cleaned = new Map(); // newest last
  async function pageWithout(p, erased) {
    const source = sources[p.src];
    const original = async () => ({ page: await source.pdf.getPage(p.index + 1), gone: new Set() });
    if (!erased.length) return original();
    const id = [p.src, p.index, ...erased.map((o) => o.line)].join('|');
    if (!cleaned.has(id)) {
      cleaned.set(id, (async () => {
        const { bytes, index, done } = await PdfEdit.withoutText(source.bytes, p.index, erased.map((o) => o.target));
        const pdf = await pdfjsLib.getDocument({ data: bytes, isEvalSupported: false, verbosity: 0 }).promise;
        return { pdf, page: await pdf.getPage(index + 1), gone: new Set(erased.filter((o, i) => done[i]).map((o) => o.line)) };
      })());
      if (cleaned.size > 12) forget(cleaned.keys().next().value);
    }
    try { return await cleaned.get(id); } catch (err) {
      console.warn(err); // the old text is covered with a patch instead
      return original();
    }
  }
  function forget(id) {
    const entry = cleaned.get(id);
    cleaned.delete(id);
    entry.then(({ pdf }) => setTimeout(() => pdf.destroy(), 5000), () => {});
  }

  function repaint(v) {
    if (v.visible) paintPage(v);
    paintThumb(v);
  }

  function paintPage(v) {
    const p = pageById(v.id);
    if (!p) return;
    const [w, h] = sizeOf(p);
    const scale = Math.min(zoom * (window.devicePixelRatio || 1), Math.sqrt(16e6 / (w * h)));
    v.main.paint(p, scale);
    if (tool === 'edit') loadLines(v);
    if (hasForm) loadFields(v);
  }

  function paintThumb(v) {
    const p = pageById(v.id);
    if (p) v.small.paint(p, 380 / Math.max(...sizeOf(p)));
  }

  function layoutPages() {
    for (const [id, v] of views) if (!pageById(id)) { dropView(v); views.delete(id); }
    pages.forEach((p, i) => {
      const v = views.get(p.id) || createView(p);
      const [w, h] = sizeOf(p);
      const sig = [w, h, p.rotate, zoom].join();
      if (v.sig !== sig) {
        if (v.rotate !== p.rotate) v.lines = v.fields = v.loading = v.loadingFields = null;
        v.sig = sig;
        v.rotate = p.rotate;
        v.el.style.width = w * zoom + 'px';
        v.el.style.height = h * zoom + 'px';
        for (const svg of [...v.el.querySelectorAll('svg.marks, svg.objects'), ...v.thumb.querySelectorAll('svg.marks, svg.objects')]) svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
        if (v.visible) paintPage(v);
        paintThumb(v);
        placeFields(v);
      }
      const box = v.thumb.querySelector('.thumb-page');
      const k = (arranging ? 176 : 140) / Math.max(w, h);
      box.style.width = w * k + 'px';
      box.style.height = h * k + 'px';
      v.el.setAttribute('aria-label', 'Page ' + (i + 1));
      v.thumb.querySelector('.thumb-tick').setAttribute('aria-label', 'Select page ' + (i + 1));
      v.thumb.querySelector('.thumb-number').textContent = i + 1;
      v.thumb.querySelector('button').setAttribute('aria-label', 'Go to page ' + (i + 1));
      if (stage.children[i] !== v.el) stage.insertBefore(v.el, stage.children[i] || null);
      if ($('thumbs').children[i] !== v.thumb) $('thumbs').insertBefore(v.thumb, $('thumbs').children[i] || null);
    });
    markCurrent();
  }

  function markCurrent() {
    for (const v of views.values()) {
      const on = v.id === currentId;
      v.thumb.classList.toggle('current', on);
      const button = v.thumb.querySelector('button');
      if (on) button.setAttribute('aria-current', 'page'); else button.removeAttribute('aria-current');
    }
    for (const id of picked) if (!pageById(id)) picked.delete(id);
    for (const v of views.values()) {
      v.thumb.classList.toggle('picked', picked.has(v.id));
      v.thumb.querySelector('.thumb-tick').setAttribute('aria-pressed', picked.has(v.id));
    }
    $('thumbs').classList.toggle('picking', picked.size > 0);
    const button = (name) => document.querySelector(`.pages button[data-page="${name}"]`);
    button('up').disabled = !stepped(-1);
    button('down').disabled = !stepped(1);
    button('delete').disabled = chosen().length >= pages.length;
    const many = picked.size > 1;
    for (const [name, one, several] of [['up', 'Move page up', 'Move selected pages up'], ['down', 'Move page down', 'Move selected pages down'], ['rotate', 'Rotate page', 'Rotate selected pages'], ['delete', 'Delete page', 'Delete selected pages']]) {
      button(name).title = many ? several : one;
      button(name).setAttribute('aria-label', many ? several : one);
    }
    $('pages').classList.toggle('many', many);
    $('page-count').textContent = many ? `${picked.size} selected` : `${pages.findIndex((p) => p.id === currentId) + 1} of ${pages.length}`;
    $('page-arrange').disabled = pages.length < 2 && !arranging;
    $('page-position').max = pages.length - chosen().length + 1;
  }

  let jumped = 0; // when goTo() last scrolled, so that scroll doesn't choose another page
  function goTo(id) {
    currentId = id;
    jumped = performance.now();
    markCurrent();
    const v = views.get(id);
    stage.scrollTop = v.el.offsetTop - 24;
    v.thumb.scrollIntoView({ block: 'nearest' });
  }

  stage.addEventListener('scroll', () => {
    if (arranging || performance.now() - jumped < 200) return;
    const middle = stage.scrollTop + stage.clientHeight / 2;
    let best = null;
    for (const p of pages) {
      const { el } = views.get(p.id) || {};
      if (el && el.offsetTop <= middle) best = p.id;
    }
    if (best && best !== currentId) {
      currentId = best;
      if (picked.size === 1) picked.clear();
      markCurrent();
      views.get(best).thumb.scrollIntoView({ block: 'nearest' });
    }
  });

  /* ---------- zoom ---------- */

  function setZoom(value, isFit = false) {
    closeTyping();
    fit = isFit;
    const atTop = stage.scrollTop < 4;
    const at = stage.scrollHeight ? (stage.scrollTop + stage.clientHeight / 2) / stage.scrollHeight : 0;
    zoom = Math.min(4, Math.max(0.2, value));
    $('zoom-fit').textContent = Math.round(zoom * 100) + '%';
    layoutPages();
    for (const p of pages) drawObjects(p.id);
    stage.scrollTop = atTop ? 0 : at * stage.scrollHeight - stage.clientHeight / 2;
  }

  function applyFit() {
    if (!pages.length || !stage.clientWidth) return;
    const widest = Math.max(...pages.map((p) => sizeOf(p)[0]));
    const margin = stage.clientWidth < 600 ? 24 : 64;
    setZoom(Math.min((stage.clientWidth - margin) / widest, 1.6), true);
  }

  let lastWidth = 0;
  new ResizeObserver(() => {
    if (fit && stage.clientWidth !== lastWidth && !typing) { lastWidth = stage.clientWidth; applyFit(); }
  }).observe(stage);

  /* ---------- drawing objects ---------- */

  function shapeSvg(o) {
    const { w, h } = o;
    const stroke = o.stroke && o.strokeWidth ? `stroke="${o.stroke}" stroke-width="${o.strokeWidth}"` : 'stroke="none"';
    const fill = `fill="${o.fill || 'none'}"`;
    const at = ([x, y]) => [x * w, y * h];
    switch (o.type) {
      case 'text': {
        const text = layout(o).pieces.map((p) => {
          const chars = p.codes ? p.codes.map((g) => g.char).join('') : p.text;
          const xs = p.codes ? ` x="${p.codes.map((g) => g.at.toFixed(3)).join(' ')}"` : '';
          const look = p.codes ? `font-family="${p.face}"` : `font-family="${escape(FAMILIES[p.font])}"${p.bold ? ' font-weight="700"' : ''}${p.italic ? ' font-style="italic"' : ''}`;
          return `<text transform="translate(${p.x} ${p.y}) scale(${p.sx} 1)"${xs} style="white-space:pre" ${look} font-size="${o.size}" fill="${p.color}">${escape(chars)}</text>`;
        });
        return `<rect width="${w}" height="${h}" fill="transparent"/>${text.join('')}`;
      }
      case 'image': return `<image href="${assets[o.image].url}" width="${w}" height="${h}" preserveAspectRatio="none"/>`;
      case 'ellipse': return `<ellipse cx="${w / 2}" cy="${h / 2}" rx="${w / 2}" ry="${h / 2}" ${fill} ${stroke} pointer-events="all"/>`;
      case 'line':
      case 'arrow': {
        const [a, b] = o.points.map(at);
        let end = b;
        let head = '';
        if (o.type === 'arrow') {
          const t = arrowHead(a, b, o.strokeWidth);
          end = t.base;
          head = `<path d="M${t.tip}L${t.left}L${t.right}Z" fill="${o.stroke}"/>`;
        }
        return `<path d="M${a}L${b}" stroke="transparent" stroke-width="${Math.max(12 / zoom, o.strokeWidth)}"/><path d="M${a}L${end}" ${stroke} stroke-linecap="${o.type === 'arrow' ? 'butt' : 'round'}"/>${head}`;
      }
      case 'draw': {
        const d = o.strokes.map((s) => {
          const { start, curves } = smoothStroke(s.map(at));
          return `M${start}` + curves.map((c) => `C${c}`).join('');
        }).join('');
        return `<path d="${d}" fill="none" stroke="transparent" stroke-width="${Math.max(12 / zoom, o.strokeWidth)}"/><path d="${d}" fill="none" ${stroke} stroke-linecap="round" stroke-linejoin="round"/>`;
      }
      default: return `<rect width="${w}" height="${h}" ${fill} ${stroke} pointer-events="all"/>`;
    }
  }

  const place = (o) => `transform="translate(${o.x} ${o.y}) rotate(${o.rot || 0} ${o.w / 2} ${o.h / 2})"`;

  function selectionSvg(o) {
    const r = 5 / zoom;
    const handle = (x, y, i) => `<circle class="handle" data-handle="${i}" cx="${x}" cy="${y}" r="${r}" stroke-width="${1.5 / zoom}"/><circle data-handle="${i}" cx="${x}" cy="${y}" r="${14 / zoom}" fill="transparent"/>`;
    const { w, h } = o;
    if (o.type === 'line' || o.type === 'arrow') return o.points.map(([x, y], i) => handle(x * w, y * h, i)).join('');
    return `<rect class="outline" width="${w}" height="${h}" stroke-width="${1.5 / zoom}"/>`
      + [[0, 0], [w, 0], [w, h], [0, h]].map(([x, y], i) => handle(x, y, i)).join('');
  }

  function drawObjects(pageId) {
    const v = views.get(pageId);
    if (!v) return;
    const list = objects.filter((o) => o.pageId === pageId);
    const marks = list.filter((o) => o.type === 'highlight').map((o) => `<g ${place(o)} opacity="${o.opacity}">${shapeSvg(o)}</g>`).join('');
    const covers = (surface) => list.filter((o) => o.type === 'erase' && (o.patch || !surface.gone.has(o.line))).map((o) => `<g ${place(o)} pointer-events="none">${shapeSvg(o)}</g>`).join('');
    const rest = list.filter((o) => o.type !== 'erase').map((o) => {
      const body = o.type === 'highlight' ? `<rect width="${o.w}" height="${o.h}" fill="transparent"/>` : shapeSvg(o);
      return `<g data-id="${o.id}" ${place(o)} opacity="${o.opacity === undefined ? 1 : o.opacity}">${body}</g>`;
    }).join('');

    const added = documentObjects(pageById(pageId)).map((o) => `<g ${place(o)} opacity="${o.opacity}" pointer-events="none">${shapeSvg(o)}</g>`).join('');

    let lines = '';
    if (tool === 'edit' && v.lines) {
      const gone = new Set(list.filter((o) => o.type === 'erase').map((o) => o.line));
      lines = v.lines.map((l, i) => (gone.has(l.key) ? '' : `<g ${place(l)}><rect class="line" data-line="${i}" x="-2" width="${l.w + 4}" height="${l.h}" rx="2"/></g>`)).join('');
    }
    const s = selected();
    const selection = s && s.pageId === pageId && !(typing && typing.id === s.id) ? `<g ${place(s)}>${selectionSvg(s)}</g>` : '';
    v.el.querySelector('.marks').innerHTML = marks;
    v.el.querySelector('.objects').innerHTML = covers(v.main) + added + lines + rest + selection;
    v.thumb.querySelector('.marks').innerHTML = marks;
    v.thumb.querySelector('.objects').innerHTML = covers(v.small) + added + rest;
  }

  /* ---------- tools ---------- */

  $('tools').innerHTML = TOOLS.map((t) => `<button type="button" data-tool="${t.id}" class="tool${t.gap ? ' gap' : ''}" title="${t.label}${t.key ? ' (' + t.key.toUpperCase() + ')' : ''}" aria-pressed="false">${icon(t.id)}<span>${t.label}</span></button>`).join('');
  $('tools').addEventListener('click', (e) => {
    const button = e.target.closest('[data-tool]');
    if (button) chooseTool(button.dataset.tool);
  });

  function chooseTool(id) {
    closeTyping();
    if (id === 'image') $('image-file').click();
    else if (id === 'sign') openSignature();
    else { selectedId = null; setTool(id); onSelect(); }
  }

  const isPassive = () => TOOLS.some((t) => t.id === tool && t.passive);

  function setTool(id) {
    arrange(false);
    tool = id;
    stage.dataset.tool = isPassive() ? 'select' : id;
    stage.classList.toggle('filling', id === 'form');
    for (const b of document.querySelectorAll('[data-tool].tool')) b.setAttribute('aria-pressed', b.dataset.tool === id);
    for (const v of views.values()) syncFields(v);
    if (id === 'edit') {
      for (const v of views.values()) if (v.visible) loadLines(v);
      learnPages();
    }
    for (const p of pages) drawObjects(p.id);
    renderFormat();
  }

  function select(id) {
    selectedId = id;
    if (id) onSelect();
    for (const p of pages) drawObjects(p.id);
    renderFormat();
  }

  /* ---------- pointer ---------- */

  const toPage = (e, v) => {
    const r = v.el.getBoundingClientRect();
    return [(e.clientX - r.left) / zoom, (e.clientY - r.top) / zoom];
  };
  const rotate = ([x, y], deg) => {
    const a = deg * Math.PI / 180;
    return [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)];
  };
  // Converts a point inside an object's box to page coordinates.
  const fromBox = (o, [x, y]) => {
    const [dx, dy] = rotate([x - o.w / 2, y - o.h / 2], o.rot || 0);
    return [o.x + o.w / 2 + dx, o.y + o.h / 2 + dy];
  };

  function fitPoints(o, list) {
    const all = list.flat();
    const xs = all.map((p) => p[0]);
    const ys = all.map((p) => p[1]);
    o.x = Math.min(...xs); o.y = Math.min(...ys);
    o.w = Math.max(Math.max(...xs) - o.x, 0.01);
    o.h = Math.max(Math.max(...ys) - o.y, 0.01);
    return list.map((s) => s.map(([x, y]) => [(x - o.x) / o.w, (y - o.y) / o.h]));
  }

  stage.addEventListener('pointerdown', (e) => {
    if (busy || e.button !== 0 || e.target.closest('textarea, input, select')) return;
    const wasTyping = Boolean(typing);
    closeTyping();
    const pageEl = e.target.closest('.page');
    if (!pageEl) { if (selectedId) select(null); return; }
    const v = views.get(pageEl.dataset.page);
    const start = toPage(e, v);
    const before = snapshot();
    const handle = e.target.closest('[data-handle]');
    const hit = e.target.closest('[data-id]');
    const line = e.target.closest('[data-line]');

    if (handle && selected()) return drag(e, v, resizer(selected(), +handle.dataset.handle), before);
    if (line) {
      e.preventDefault();
      return editLine(v, v.lines[+line.dataset.line]);
    }
    const picking = tool === 'select' || isPassive();
    if ((picking || tool === 'edit' || tool === 'text') && hit) {
      const o = objects.find((x) => x.id === hit.dataset.id);
      if (!picking && o.type === 'text') { e.preventDefault(); return openTyping(o, before); }
      select(o.id);
      const from = [o.x, o.y];
      return drag(e, v, ([x, y]) => { o.x = from[0] + x - start[0]; o.y = from[1] + y - start[1]; }, before);
    }
    if (picking || tool === 'edit') { if (selectedId) select(null); return; }
    if (tool === 'text') {
      if (wasTyping) return; // the first click just finishes the open text box
      e.preventDefault();
      const s = styles.text;
      const o = { id: uid('o'), pageId: v.id, type: 'text', text: '', rot: 0, x: start[0], y: start[1] - s.size * LINE_HEIGHT / 2, ...s };
      measure(o);
      objects.push(o);
      return openTyping(o, before);
    }

    const o = { id: uid('o'), pageId: v.id, type: tool, rot: 0, x: start[0], y: start[1], w: 0, h: 0, ...styles[tool] };
    if (tool === 'draw') {
      const points = [start];
      o.strokes = fitPoints(o, [points]);
      objects.push(o);
      return drag(e, v, (p) => { points.push(p); o.strokes = fitPoints(o, [points]); }, before);
    }
    const isLine = tool === 'line' || tool === 'arrow';
    if (isLine) [o.points] = fitPoints(o, [[start, start]]);
    objects.push(o);
    return drag(e, v, (p, event) => {
      if (isLine) {
        let end = p;
        if (event.shiftKey) end = Math.abs(p[0] - start[0]) > Math.abs(p[1] - start[1]) ? [p[0], start[1]] : [start[0], p[1]];
        [o.points] = fitPoints(o, [[start, end]]);
        return;
      }
      let w = p[0] - start[0];
      let h = p[1] - start[1];
      if (event.shiftKey) { const s = Math.max(Math.abs(w), Math.abs(h)); w = Math.sign(w) * s; h = Math.sign(h) * s; }
      Object.assign(o, { x: Math.min(start[0], start[0] + w), y: Math.min(start[1], start[1] + h), w: Math.abs(w), h: Math.abs(h) });
    }, before, () => {
      if (Math.hypot(o.w, o.h) < 4) objects = objects.filter((x) => x !== o); // a click, not a drag
      else if (tool !== 'highlight' && tool !== 'redact') { selectedId = o.id; setTool('select'); onSelect(); }
    });
  });

  function drag(e, v, move, before, done = () => {}) {
    e.preventDefault();
    stage.focus({ preventScroll: true });
    stage.setPointerCapture(e.pointerId);
    const onMove = (event) => { move(toPage(event, v), event); drawObjects(v.id); };
    const onEnd = () => {
      stage.removeEventListener('pointermove', onMove);
      stage.removeEventListener('pointerup', onEnd);
      stage.removeEventListener('pointercancel', onEnd);
      done();
      record(before);
      refresh();
    };
    stage.addEventListener('pointermove', onMove);
    stage.addEventListener('pointerup', onEnd);
    stage.addEventListener('pointercancel', onEnd);
  }

  function resizer(o, index) {
    const origin = { ...o };
    if (o.points) {
      const ends = o.points.map(([x, y]) => fromBox(o, [x * o.w, y * o.h]));
      return (p) => { ends[index] = p; o.rot = 0; [o.points] = fitPoints(o, [ends]); };
    }
    const corners = [[0, 0], [o.w, 0], [o.w, o.h], [0, o.h]];
    const fixed = fromBox(o, corners[(index + 2) % 4]);
    const [sx, sy] = [index === 1 || index === 2 ? 1 : -1, index > 1 ? 1 : -1];
    return (p, event) => {
      const d = rotate([p[0] - fixed[0], p[1] - fixed[1]], -(o.rot || 0));
      let w = Math.max(4, d[0] * sx);
      let h = Math.max(4, d[1] * sy);
      const locked = ['text', 'image', 'draw'].includes(o.type) !== event.shiftKey;
      if (locked || o.type === 'text') {
        const k = Math.max(w / origin.w, h / origin.h);
        w = origin.w * k; h = origin.h * k;
      }
      if (o.type === 'text') {
        o.room = null;
      o.size = Math.min(400, Math.max(4, Math.round(origin.size * h / origin.h * 2) / 2));
        measure(o);
        ({ w, h } = o);
      }
      const c = rotate([w * sx / 2, h * sy / 2], o.rot || 0);
      Object.assign(o, { w, h, x: fixed[0] + c[0] - w / 2, y: fixed[1] + c[1] - h / 2 });
    };
  }

  stage.addEventListener('dblclick', (e) => {
    if (busy) return;
    const hit = e.target.closest('[data-id]') || (selected() && e.target.closest('[data-handle]') ? { dataset: { id: selectedId } } : null);
    const o = hit && objects.find((x) => x.id === hit.dataset.id);
    if (o && o.type === 'text') openTyping(o, snapshot());
  });

  /* ---------- text ---------- */

  const ruler = document.createElement('canvas').getContext('2d');
  const cssFont = (o, size) => `${o.italic ? 'italic ' : ''}${o.bold ? '700 ' : ''}${size}px ${FAMILIES[o.font]}`;

  /* Text taken from the PDF has `looks` (its fonts, colors and spacing) and `marks`,
     which says which look each character has. Text added here has just one look. */

  // Characters seen in each font of the PDF: font name -> Map(character -> { code, char, w }).
  const alphabets = new Map();
  function learn(glyphs) {
    for (const g of glyphs) {
      if (!g.known || !g.char || [...g.text].length !== 1) continue;
      if (!alphabets.has(g.font)) alphabets.set(g.font, new Map());
      const known = alphabets.get(g.font);
      if (!known.has(g.text)) known.set(g.text, { code: g.code, char: g.char, w: g.w });
    }
  }
  // PDFs usually contain only the characters they use, so look through the first pages
  // to find as many as possible. Runs in the background while text is being edited.
  async function learnPages() {
    const source = sources[0];
    if (source.learning) return;
    source.learning = true;
    for (let n = 1; n <= Math.min(source.pdf.numPages, 30); n++) {
      try {
        const { glyphs } = PdfLines.readDrawing(await (await source.pdf.getPage(n)).getOperatorList(), pdfjsLib.OPS);
        if (sources[0] !== source) return;
        learn(glyphs);
      } catch (err) { if (sources[0] !== source) return; }
    }
  }
  // Scripts whose letters change shape or order can't be set one character at a time.
  const SHAPED = /[\u0590-\u08ff\u0900-\u0fff\u1000-\u109f\u1780-\u17ff\u0300-\u036f]/;

  function ownGlyphs(o, look, text) {
    const known = o.own !== false && look.face && !SHAPED.test(text) ? alphabets.get(look.face) : null;
    if (!known) return null;
    const list = [...text].map((c) => known.get(c) || (/\s/.test(c) ? { w: 250, space: true } : null));
    return list.every(Boolean) ? list.map((g, i) => ({ ...g, space: /\s/.test([...text][i]) })) : null;
  }

  // Places each piece of text inside its box. x and y are where its baseline starts.
  function layout(o) {
    const looks = o.looks || [o];
    const rows = [];
    let index = 0;
    for (const line of o.text.split('\n')) {
      const pieces = [];
      let x = 0;
      for (let i = 0; i < line.length;) {
        const mark = o.marks ? o.marks[index + i] : 0;
        let end = i + 1;
        while (end < line.length && (!o.marks || o.marks[index + end] === mark)) end++;
        const text = line.slice(i, end);
        const look = looks[mark] || looks[0];
        const { color, font, bold, italic } = look;
        const piece = { x, text, color, font, bold, italic, along: look.along || 0 };
        const glyphs = ownGlyphs(o, look, text);
        if (glyphs) {
          piece.face = look.face;
          piece.sx = look.stretch;
          piece.codes = [];
          let at = 0;
          for (const g of glyphs) {
            const w = g.w / 1000 * o.size;
            if (g.char) piece.codes.push({ code: g.code, char: g.char, at, w });
            at += w + (look.tracking + (g.space ? look.wordGap : 0)) * o.size;
          }
          piece.width = at * piece.sx;
        } else {
          ruler.font = cssFont(look, 100); // measured large, because small sizes get rounded
          piece.sx = o.own !== false && look.squeeze ? look.squeeze : 1;
          piece.width = ruler.measureText(text).width * o.size / 100 * piece.sx;
        }
        x += piece.width;
        pieces.push(piece);
        i = end;
      }
      rows.push({ pieces, width: x });
      index += line.length + 1;
    }
    const width = Math.max(...rows.map((row) => row.width));
    const pieces = rows.flatMap((row, i) => row.pieces.map((p) => ({
      ...p, x: p.x + (width - row.width) * (ALIGN[o.align] || 0), y: (i * LINE_HEIGHT + ASCENT) * o.size,
    })));
    return { width, rows, pieces };
  }

  function measure(o) {
    // Text from the PDF shrinks a little rather than running into the next cell or word.
    if (o.room) {
      o.size = o.fullSize;
      const { width } = layout(o);
      if (width > o.room) o.size = Math.round(o.fullSize * Math.max(0.5, o.room / width) * 100) / 100;
    }
    o.w = layout(o).width + 1;
    o.h = o.text.split('\n').length * LINE_HEIGHT * o.size;
  }

  // Changes the text. New characters look like the ones before them.
  function retext(o, text) {
    if (o.marks) {
      const old = o.text;
      let a = 0;
      while (a < old.length && a < text.length && old[a] === text[a]) a++;
      let b = 0;
      while (b < old.length - a && b < text.length - a && old[old.length - 1 - b] === text[text.length - 1 - b]) b++;
      const mark = o.marks[a < old.length - b ? a : Math.max(0, a - 1)] || 0;
      o.marks = [...o.marks.slice(0, a), ...Array(text.length - a - b).fill(mark), ...o.marks.slice(old.length - b)];
    }
    o.text = text;
  }

  // Changes an object while keeping its first baseline and aligned edge still, even when rotated.
  function keepCorner(o, fn) {
    const share = ALIGN[o.align] || 0;
    const anchor = () => fromBox(o, [(o.w - 1) * share, o.type === 'text' ? ASCENT * o.size : 0]);
    const corner = anchor();
    fn();
    const now = anchor();
    o.x += corner[0] - now[0];
    o.y += corner[1] - now[1];
  }

  function openTyping(o, before) {
    const v = views.get(o.pageId);
    const box = document.createElement('textarea');
    box.className = 'typing';
    box.value = o.text;
    box.spellcheck = false;
    box.setAttribute('aria-label', 'Text');
    typing = { id: o.id, o, box, before };
    box.addEventListener('input', () => { keepCorner(o, () => { retext(o, box.value); measure(o); }); placeTyping(); drawObjects(o.pageId); });
    box.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') { closeTyping(); stage.focus(); }
    });
    selectedId = o.id;
    onSelect();
    v.el.append(box);
    placeTyping();
    drawObjects(o.pageId);
    renderFormat();
    box.focus();
    if (o.text) box.select();
  }

  function placeTyping() {
    const { o, box } = typing;
    // The text box itself is see-through: the page underneath shows the text as it will be
    // saved. Its letters are spaced to the same width, so the cursor sits in the right place.
    const longest = layout(o).rows.reduce((a, row) => (row.width > a.width ? row : a));
    const chars = longest.pieces.map((p) => p.text).join('');
    ruler.font = cssFont(o, 100);
    const spacing = chars ? (longest.width - ruler.measureText(chars).width * o.size / 100) / [...chars].length * zoom : 0;
    // The box is a little wider than its text. Aligned text gets the extra room on its left.
    const width = Math.max(o.w, o.size * 0.6) * zoom + 4;
    const shift = ALIGN[o.align] ? (width - (o.w - 1) * zoom) * ALIGN[o.align] : 0;
    Object.assign(box.style, {
      left: o.x * zoom - shift + 'px', top: o.y * zoom + 'px', textAlign: o.align || 'left',
      width: width + 'px', height: o.h * zoom + 'px',
      transform: `rotate(${o.rot || 0}deg)`, transformOrigin: `${o.w * zoom / 2 + shift}px ${o.h * zoom / 2}px`,
      font: cssFont(o, o.size * zoom), lineHeight: LINE_HEIGHT, caretColor: o.color,
      letterSpacing: spacing + 'px',
    });
  }

  function closeTyping(discard = false) {
    if (!typing) return;
    const { o, box, before, original } = typing;
    typing = null;
    box.remove();
    if (discard) return;
    if (original !== undefined && o.text === original) {
      ({ pages, objects, settings, answers } = JSON.parse(before)); // nothing was changed
    } else {
      if (!o.text.trim()) objects = objects.filter((x) => x.id !== o.id);
      record(before);
    }
    if (tool === 'text') setTool('select');
    refresh();
  }

  /* ---------- text already in the PDF ---------- */

  function loadLines(v) {
    const turned = (pageById(v.id) || {}).rotate;
    if (!v.loading || v.loading.turned !== turned) {
      v.loading = readLines(v);
      v.loading.turned = turned;
    }
    return v.loading;
  }

  async function readLines(v) {
    const p = pageById(v.id);
    if (!p) return;
    if (p.blank) { v.lines = []; return; }
    const { rotate: turned } = p;
    const page = await sources[p.src].pdf.getPage(p.index + 1);
    const content = await page.getTextContent();
    if (p.rotate !== turned) return; // a newer reading has started
    const { transform: m } = page.getViewport({ scale: 1, rotation: (page.rotate + p.rotate) % 360 });

    let drawing = { edges: [], glyphs: [] };
    try { drawing = PdfLines.readDrawing(await page.getOperatorList(), pdfjsLib.OPS); } catch (err) { console.warn(err); }
    if (p.rotate !== turned) return; // a newer reading has started
    learn(drawing.glyphs);
    ruler.font = '100px Helvetica, Arial, sans-serif';
    const lines = PdfLines.groupLines(content.items, content.styles, drawing.edges, (t) => ruler.measureText(t).width, drawing.glyphs);

    v.lines = lines.map((l) => {
      const text = l.text.replace(/\s+$/, '');
      const at = [m[0] * l.x + m[2] * l.y + m[4], m[1] * l.x + m[3] * l.y + m[5]];
      const dir = [m[0] * l.ux + m[2] * l.uy, m[1] * l.ux + m[3] * l.uy];
      const w = l.length;
      const h = l.size * LINE_HEIGHT;
      const down = h / 2 - ASCENT * l.size;
      const cx = at[0] + dir[0] * w / 2 - dir[1] * down;
      const cy = at[1] + dir[1] * w / 2 + dir[0] * down;
      return {
        key: [l.x, l.y, l.length].map((n) => n.toFixed(2)).join(),
        text, size: l.size, w, h, x: cx - w / 2, y: cy - h / 2,
        rot: Math.round(Math.atan2(dir[1], dir[0]) * 1800 / Math.PI) / 10,
        target: { x: l.x, y: l.y, ux: l.ux, uy: l.uy, length: l.length, size: l.size, count: text.replace(/\s/g, '').length },
        align: l.align, spread: l.spread, before: l.before, after: l.after, length: l.length,
        ...(PdfLines.looksOf({ ...l, text }, drawing.glyphs) || {}), face: l.font, page, family: (content.styles[l.font] || {}).fontFamily || '',
      };
    }).filter((l) => l.text.trim());
    if (tool === 'edit') drawObjects(v.id);
  }

  function fontOf(line, face = line.face) {
    let name = '';
    let embedded = false;
    try {
      const font = line.page.commonObjs.get(face);
      name = font.name || '';
      embedded = !font.missingFile && !font.isType3Font && !font.vertical;
    } catch (err) { /* not loaded yet */ }
    const font = /cour|mono|consol|menlo/i.test(name) || (embedded && line.family === 'monospace') ? 'Courier'
      : /times|roman|serif|georgia|garamond|cambria|minion|palatino|book/i.test(name.replace(/sans.?serif/i, '')) || line.family === 'serif' ? 'Times' : 'Helvetica';
    return { font, bold: /bold|black|heavy|semibold|demi/i.test(name), italic: /italic|oblique/i.test(name), face: embedded ? face : null };
  }

  // Reads the paper and ink colors of a line from the rendered page.
  function colorsOf(v, line, canvas = v.el.querySelector('.paper canvas')) {
    if (!canvas) return { ink: '#111111', paper: '#ffffff' };
    const k = canvas.width / (parseFloat(v.el.style.width) / zoom);
    // Read the area once: asking for pixels one by one takes seconds.
    const corners = [[0, 0], [line.w, 0], [0, line.h], [line.w, line.h]].map((c) => fromBox(line, c).map((n) => n * k));
    const [left, top0] = [0, 1].map((i) => Math.max(0, Math.floor(Math.min(...corners.map((c) => c[i])))));
    const right = Math.min(canvas.width, Math.ceil(Math.max(...corners.map((c) => c[0]))) + 1);
    const bottom0 = Math.min(canvas.height, Math.ceil(Math.max(...corners.map((c) => c[1]))) + 1);
    if (right <= left || bottom0 <= top0) return { ink: '#111111', paper: '#ffffff' };
    const pixels = canvas.getContext('2d').getImageData(left, top0, right - left, bottom0 - top0);
    const sample = (top, bottom) => {
      const seen = new Map();
      for (let i = 0; i <= 200; i++) {
        for (let j = 0; j <= 14; j++) {
          const [x, y] = fromBox(line, [line.w * i / 200, line.size * (top + (bottom - top) * j / 14)]);
          const [px, py] = [Math.floor(x * k), Math.floor(y * k)];
          if (px < left || py < top0 || px >= right || py >= bottom0) continue;
          const [r, g, b] = pixels.data.subarray(((py - top0) * pixels.width + px - left) * 4);
          const key = (r << 16) | (g << 8) | b;
          seen.set(key, (seen.get(key) || 0) + 1);
        }
      }
      return seen;
    };
    const split = (c) => [c >> 16, (c >> 8) & 255, c & 255];
    const hex = (rgb) => '#' + rgb.map((n) => Math.round(n).toString(16).padStart(2, '0')).join('');
    const minus = (a, b) => a.map((n, i) => n - b[i]);
    const size = (a) => Math.hypot(...a);

    const all = sample(0.1, LINE_HEIGHT - 0.1);
    if (!all.size) return { ink: '#111111', paper: '#ffffff' };
    const paper = split([...all].sort((a, b) => b[1] - a[1])[0][0]);
    // Only the letters' own height, so that cell borders aren't taken for ink.
    const band = [...sample(ASCENT - 0.5, ASCENT - 0.02).keys()].map(split);
    const ink = band.sort((a, b) => size(minus(b, paper)) - size(minus(a, paper)))[0] || paper;
    const seen = minus(ink, paper);
    if (size(seen) < 18) return { ink: hex(paper.reduce((a, b) => a + b) < 384 ? [255, 255, 255] : [17, 17, 17]), paper: hex(paper) };
    return { ink: hex(ink), paper: hex(paper) };
  }

  const toHex = (rgb) => '#' + rgb.map((n) => Math.round(n).toString(16).padStart(2, '0')).join('');

  // Turns a line of the PDF into an editable text object, plus the erase that removes the original.
  function makeEdit(v, line, canvas) {
    const { ink, paper } = colorsOf(v, line, canvas);
    const box = { pageId: v.id, x: line.x, y: line.y, w: line.w, h: line.h, rot: line.rot };
    const found = line.looks || [{ font: line.face, color: null, alpha: 1, tracking: 0, stretch: 1, along: 0 }];
    // In a scanned page the real letters are in the picture and this text is invisible,
    // so the picture has to be covered as well.
    const patch = found.every((look) => look.hidden);
    const erase = { ...box, id: uid('o'), type: 'erase', fill: paper, target: line.target, line: line.key, patch };
    const looks = found.map((look) => ({
      ...fontOf(line, look.font), ...(patch ? { face: null } : {}),
      color: look.color && !patch ? toHex(look.color) : ink,
      tracking: look.tracking + line.spread / line.size / look.stretch, stretch: look.stretch, wordGap: 0, along: look.along,
    }));
    const size = Math.round(line.size * 100) / 100;
    const { font, bold, italic, color } = looks[0];
    const o = {
      ...box, w: line.w + 1, id: uid('o'), type: 'text', text: line.text, font, bold, italic, size, color,
      opacity: patch ? 1 : found[0].alpha, align: line.align, looks, marks: line.marks || Array(line.text.length).fill(0), from: erase.id,
    };

    // Match the original width, so the text doesn't shift when it's opened.
    const spaces = line.text.split(/\s/).length - 1;
    let { pieces, width } = layout(o);
    const own = pieces.filter((p) => p.codes).reduce((n, p) => n + p.width, 0);
    const spare = line.length - width;
    if (own) {
      const each = spare / size / (spaces || line.text.length);
      for (const look of looks) {
        if (spaces) look.wordGap = Math.min(0.6, Math.max(-0.15, each));
        else look.tracking += Math.min(0.1, Math.max(-0.1, each));
      }
    }
    for (const look of looks) look.squeeze = 1;
    ({ width } = layout({ ...o, looks: looks.map((look) => ({ ...look, face: null })) }));
    const squeeze = Math.min(1.25, Math.max(0.75, line.length / (width || 1)));
    for (const look of looks) look.squeeze = Math.abs(squeeze - 1) < 0.005 ? 1 : squeeze;

    const p = pageById(v.id);
    const edge = sizeOf(p)[0] - 6;
    const after = Math.min(line.after, line.rot === 0 ? Math.max(edge - line.x, line.length) : Infinity);
    o.room = line.align === 'right' ? line.length - line.before
      : line.align === 'center' ? line.length + 2 * Math.min(-line.before, after - line.length) : after;
    if (!Number.isFinite(o.room)) o.room = null;
    else o.room += 0.5;
    o.fullSize = size;

    keepCorner(o, () => measure(o));
    return { erase, o };
  }

  function editLine(v, line) {
    const before = snapshot();
    const { erase, o } = makeEdit(v, line);
    objects.push(erase, o);
    openTyping(o, before);
    repaint(v); // without the old text
    typing.original = line.text;
  }

  /* ---------- page numbers and watermark ---------- */

  // Built from the settings each time, so they always match the current page order.
  function documentObjects(p) {
    const list = [];
    const i = pages.indexOf(p);
    const [w, h] = sizeOf(p);
    const base = { pageId: p.id, type: 'text', rot: 0, font: 'Helvetica', bold: false, italic: false, opacity: 1 };
    const { numbers, watermark } = settings;
    if (watermark.on && watermark.text.trim()) {
      const o = { ...base, ...watermark, id: 'watermark-' + p.id, bold: true, size: 100, rot: watermark.angle };
      measure(o);
      // Large enough to span most of the page at the chosen angle.
      const a = Math.abs(watermark.angle) * Math.PI / 180;
      const room = Math.min(w / (Math.cos(a) || 1e-6), h / (Math.sin(a) || 1e-6));
      o.size = Math.min(160, 100 * room * 0.72 / o.w);
      measure(o);
      o.x = (w - o.w) / 2; o.y = (h - o.h) / 2;
      list.push(o);
    }
    if (numbers.on) {
      const n = i + numbers.start;
      const total = pages.length + numbers.start - 1;
      const text = { n: `${n}`, page: `Page ${n}`, total: `${n} of ${total}` }[numbers.format];
      const o = { ...base, ...numbers, id: 'number-' + p.id, text };
      measure(o);
      const [edge, side] = numbers.place.split('-');
      o.x = side === 'left' ? 36 : side === 'right' ? w - o.w - 36 : (w - o.w) / 2;
      o.y = edge === 'top' ? 24 : h - o.h - 24;
      list.push(o);
    }
    return list;
  }

  function renderSettings(pane) {
    const s = settings[tool];
    const info = TOOLS.find((t) => t.id === tool);
    const key = tool + s.on;
    if (pane.dataset.key === key) {
      // Same controls: update values in place so focus and clicks aren't lost.
      for (const el of pane.querySelectorAll('[data-opt]')) {
        const { opt, value } = el.dataset;
        if (value !== undefined) el.setAttribute('aria-pressed', s[opt] === value);
        else if (el !== document.activeElement && el.type !== 'checkbox') el.value = s[opt];
        const out = el.parentElement.querySelector('output');
        if (out) out.textContent = Math.round(s[opt] * 100) + '%';
      }
      return;
    }
    const options = (opt, list) => `<select data-opt="${opt}">${list.map(([v, t]) => `<option value="${v}"${String(s[opt]) === String(v) ? ' selected' : ''}>${t}</option>`).join('')}</select>`;
    const colors = `<fieldset class="control"><legend>Color</legend><div class="swatches">${COLORS.slice(0, 5).map((c) => `<button type="button" class="swatch" data-opt="color" data-value="${c}" style="--c:${c}" aria-label="${c}" aria-pressed="${s.color === c}"></button>`).join('')}</div></fieldset>`;
    const body = !s.on ? '' : tool === 'numbers' ? `
      <label class="control"><span>Position</span>${options('place', [['bottom-center', 'Bottom center'], ['bottom-left', 'Bottom left'], ['bottom-right', 'Bottom right'], ['top-center', 'Top center'], ['top-left', 'Top left'], ['top-right', 'Top right']])}</label>
      <label class="control"><span>Style</span>${options('format', [['n', '1'], ['page', 'Page 1'], ['total', '1 of 10']])}</label>
      <div class="control-pair"><label class="control"><span>Start at</span><input type="number" data-opt="start" min="0" max="99999" step="1" value="${s.start}"></label>
      <label class="control"><span>Size</span><input type="number" data-opt="size" min="6" max="48" step="1" value="${s.size}"></label></div>${colors}` : `
      <label class="control"><span>Text</span><input type="text" data-opt="text" maxlength="60" value="${escape(s.text)}"></label>
      <label class="control"><span>Direction</span>${options('angle', [[-45, 'Diagonal'], [0, 'Horizontal']])}</label>
      <label class="control"><span>Opacity<output>${Math.round(s.opacity * 100)}%</output></span><input type="range" data-opt="opacity" min="0.05" max="1" step="0.05" value="${s.opacity}"></label>${colors}`;
    pane.innerHTML = `<h2>${info.label}</h2><p class="note">${info.hint}</p>
      <label class="check"><input type="checkbox" data-opt="on"${s.on ? ' checked' : ''}>${tool === 'numbers' ? 'Show page numbers' : 'Show watermark'}</label>${body}`;
    pane.dataset.key = key;
  }

  let settingStart = null; // history snapshot from before the current setting change

  function setOption(el, finished) {
    const { opt, value: fixed } = el.dataset;
    let value = fixed !== undefined ? fixed : el.type === 'checkbox' ? el.checked : el.value;
    if (['start', 'size', 'opacity', 'angle'].includes(opt)) {
      value = parseFloat(value);
      if (!Number.isFinite(value)) { if (finished) el.value = settings[tool][opt]; return; }
      if (el.min !== undefined && el.min !== '') value = Math.min(+el.max, Math.max(+el.min, value));
      if (opt === 'start') value = Math.round(value);
    }
    if (settingStart === null) settingStart = snapshot();
    settings[tool][opt] = value;
    if (!finished) { for (const p of pages) drawObjects(p.id); renderSettings($('pane-format')); onChange(); return; }
    record(settingStart);
    settingStart = null;
    refresh();
    if (opt === 'on') $('pane-format').querySelector('[data-opt="on"]').focus();
  }

  /* ---------- form fields ---------- */

  const loadFields = (v) => v.loadingFields || (v.loadingFields = readFields(v));
  async function readFields(v) {
    const p = pageById(v.id);
    if (!p || p.blank || p.src !== 0) return;
    const page = await sources[0].pdf.getPage(p.index + 1);
    const list = (await page.getAnnotations()).filter((a) => a.subtype === 'Widget' && a.fieldName && !a.readOnly && !a.hidden
      && (['Tx', 'Ch'].includes(a.fieldType) || a.checkBox || a.radioButton));
    const holder = v.el.querySelector('.fields');
    const viewport = page.getViewport({ scale: 1, rotation: (page.rotate + p.rotate) % 360 });
    v.fields = list.map((a) => {
      const isButton = a.checkBox || a.radioButton;
      const el = document.createElement(a.fieldType === 'Ch' ? 'select' : a.multiLine ? 'textarea' : 'input');
      if (a.fieldType === 'Ch') el.append(new Option('', ''), ...a.options.map((o) => new Option(o.displayValue, o.displayValue)));
      else if (!a.multiLine) el.type = a.checkBox ? 'checkbox' : a.radioButton ? 'radio' : 'text';
      if (a.radioButton) el.name = 'field-' + a.fieldName;
      if (a.maxLen) el.maxLength = a.maxLen;
      el.setAttribute('aria-label', a.alternativeText || a.fieldName);
      const [x1, y1, x2, y2] = viewport.convertToViewportRectangle(a.rect);
      const value = Array.isArray(a.fieldValue) ? a.fieldValue[0] : a.fieldValue;
      const choice = a.fieldType === 'Ch' && a.options.find((o) => o.exportValue === value || o.displayValue === value);
      const field = {
        el, name: a.fieldName, isButton, isRadio: Boolean(a.radioButton), state: a.radioButton ? a.buttonValue : true,
        original: a.checkBox ? value === a.exportValue : choice ? choice.displayValue : value || '',
        x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1),
        boxW: a.rect[2] - a.rect[0], boxH: a.rect[3] - a.rect[1], multiLine: a.multiLine,
        size: (a.defaultAppearanceData && a.defaultAppearanceData.fontSize) || 0,
      };
      if (!field.size) field.size = a.multiLine ? 11 : Math.min(12, field.h * 0.65);
      let before = null;
      el.addEventListener('input', () => {
        if (before === null) before = snapshot();
        answers[field.name] = a.checkBox ? el.checked : a.radioButton ? field.state : el.value;
        for (const other of views.values()) syncFields(other);
        onChange();
      });
      el.addEventListener('change', () => { if (before !== null) record(before); before = null; refresh(); });
      return field;
    });
    holder.replaceChildren(...v.fields.map((f) => f.el));
    placeFields(v);
    syncFields(v);
  }

  function placeFields(v) {
    for (const f of v.fields || []) {
      Object.assign(f.el.style, { left: f.x * zoom + 'px', top: f.y * zoom + 'px', width: f.w * zoom + 'px', height: f.h * zoom + 'px' });
      if (!f.isButton) f.el.style.fontSize = f.size * zoom + 'px';
    }
  }

  function syncFields(v) {
    for (const f of (v && v.fields) || []) {
      const answered = f.name in answers;
      const value = answered ? answers[f.name] : f.original;
      if (f.isButton) f.el.checked = value === f.state;
      else if (f.el.value !== value) f.el.value = value;
      f.el.classList.toggle('answered', answered);
      f.el.tabIndex = tool === 'form' ? 0 : -1;
    }
  }

  // Text the form's font can't show is saved as a picture of the answer.
  async function answerPicture(f, text) {
    const k = 4;
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(f.boxW * k);
    canvas.height = Math.ceil(f.boxH * k);
    const ctx = canvas.getContext('2d');
    ctx.scale(canvas.width / f.boxW, canvas.height / f.boxH);
    ctx.font = `${f.size}px ${FAMILIES.Helvetica}`;
    ctx.textBaseline = 'middle';
    const lines = [];
    for (const paragraph of text.split('\n')) {
      let line = '';
      for (const word of paragraph.split(' ')) {
        const longer = line ? line + ' ' + word : word;
        if (f.multiLine && line && ctx.measureText(longer).width > f.boxW - 4) { lines.push(line); line = word; } else line = longer;
      }
      lines.push(line);
    }
    const step = f.size * LINE_HEIGHT;
    lines.forEach((line, i) => ctx.fillText(line, 2, f.multiLine ? 2 + step * (i + 0.5) : f.boxH / 2, f.multiLine ? undefined : f.boxW - 4));
    const asset = await canvasAsset(canvas, 'png');
    URL.revokeObjectURL(asset.url);
    return asset.bytes;
  }

  async function collectAnswers() {
    const out = {};
    const all = [...views.values()].flatMap((v) => v.fields || []);
    for (const [name, value] of Object.entries(answers)) {
      out[name] = { value };
      const f = all.find((x) => x.name === name);
      if (f && typeof value === 'string' && !f.isButton && f.el.tagName !== 'SELECT' && !isBasicText(value)) out[name].picture = await answerPicture(f, value);
    }
    return out;
  }

  /* ---------- format panel ---------- */

  function renderFormat() {
    const pane = $('pane-format');
    const o = selected();
    if (!o && settings[tool]) { renderSettings(pane); return; }
    pane.dataset.key = '';
    const type = o ? o.type : tool;
    const style = o || styles[type];
    const info = TOOLS.find((t) => t.id === tool);
    const parts = [];
    if (o) parts.push(`<h2>${NAMES[o.type]}</h2>`);
    else parts.push(`<h2>${info.label}</h2><p class="note">${info.hint}</p>`);

    const colorRow = (key, label, colors, none) => {
      const value = style[key];
      return `<fieldset class="control"><legend>${label}</legend><div class="swatches">${none ? `<button type="button" class="swatch none" data-set="${key}" data-value="" aria-label="None" title="None" aria-pressed="${!value}"></button>` : ''}${colors.map((c) => `<button type="button" class="swatch" data-set="${key}" data-value="${c}" style="--c:${c}" aria-label="${c}" aria-pressed="${value === c}"></button>`).join('')}<input type="color" data-set="${key}" value="${value || '#ffffff'}" aria-label="Custom ${label.toLowerCase()}" title="Custom color"></div></fieldset>`;
    };
    const slider = (key, label, min, max, step, format) => `<label class="control"><span>${label}<output>${format(style[key])}</output></span><input type="range" data-set="${key}" min="${min}" max="${max}" step="${step}" value="${style[key]}"></label>`;

    if (type === 'text') {
      parts.push(`<label class="control"><span>Font</span><select data-set="font">${style.looks && style.looks.some((l) => l.face) ? `<option value="original"${style.own !== false ? ' selected' : ''}>Original</option>` : ''}${Object.keys(FAMILIES).map((f) => `<option${f === style.font && !(style.own !== false && style.looks && style.looks.some((l) => l.face)) ? ' selected' : ''}>${f}</option>`).join('')}</select></label>
        <div class="control-pair"><label class="control"><span>Size</span><input type="number" data-set="size" min="4" max="400" step="0.5" value="${style.size}"></label>
        <div class="control"><span>Style</span><div class="segmented"><button type="button" data-toggle="bold" aria-pressed="${!!style.bold}" aria-label="Bold"><b>B</b></button><button type="button" data-toggle="italic" aria-pressed="${!!style.italic}" aria-label="Italic"><i>I</i></button></div></div></div>
        <label class="control"><span>Alignment</span><select data-set="align">${Object.keys(ALIGN).map((a) => `<option value="${a}"${a === (style.align || 'left') ? ' selected' : ''}>${a[0].toUpperCase() + a.slice(1)}</option>`).join('')}</select></label>`,
      colorRow('color', 'Color', COLORS));
      if (o && needsPicture(o)) parts.push('<p class="note">Some of these characters aren’t in the built-in PDF fonts, so this text will be saved as a sharp picture. It will look right but can’t be selected.</p>');
    }
    if (type === 'highlight') parts.push(colorRow('fill', 'Color', MARKER_COLORS));
    if (['draw', 'line', 'arrow', 'rect', 'ellipse'].includes(type)) {
      parts.push(colorRow('stroke', type === 'rect' || type === 'ellipse' ? 'Outline' : 'Color', COLORS),
        slider('strokeWidth', 'Thickness', type === 'rect' || type === 'ellipse' ? 0 : 0.5, 20, 0.5, (n) => n + ' pt'));
    }
    if (type === 'rect' || type === 'ellipse') parts.push(colorRow('fill', 'Fill', COLORS, true));
    if (['text', 'draw', 'line', 'arrow', 'rect', 'ellipse', 'image'].includes(type)) parts.push(slider('opacity', 'Opacity', 0.1, 1, 0.05, (n) => Math.round(n * 100) + '%'));
    if (o) {
      parts.push(`<div class="object-actions"><button type="button" class="quiet" data-do="front">Bring to front</button><button type="button" class="quiet" data-do="back">Send to back</button><button type="button" class="quiet" data-do="duplicate">Duplicate</button><button type="button" class="danger" data-do="delete">Delete</button></div>`);
    }
    pane.innerHTML = parts.join('');
  }

  let sliding = null; // history snapshot taken when a control starts changing

  // Applies a choice from the panel to all of a text's looks.
  function restyle(o, key, value) {
    if (key === 'font' && value === 'original') { o.own = true; return; }
    o[key] = value;
    if (key === 'size') o.room = null;
    if (!o.looks) return;
    for (const look of o.looks) if (key in look) look[key] = value;
    if (['font', 'bold', 'italic'].includes(key)) o.own = false;
  }

  function setStyle(key, value, finished) {
    const o = selected();
    if (styles[o ? o.type : tool] && value !== 'original') styles[o ? o.type : tool][key] = value;
    if (!o) { if (finished) renderFormat(); return; }
    if (typing) {
      // Goes into the same undo step as the typing.
      keepCorner(o, () => { restyle(o, key, value); measure(o); });
      placeTyping();
      drawObjects(o.pageId);
      typing.original = undefined;
      if (finished) { renderFormat(); typing.box.focus(); }
      return;
    }
    if (sliding === null) sliding = snapshot();
    if (o.type === 'text') keepCorner(o, () => { restyle(o, key, value); measure(o); });
    else o[key] = value;
    if (finished) { record(sliding); sliding = null; refresh(); } else drawObjects(o.pageId);
  }

  function readControl(el) {
    const key = el.dataset.set;
    if (['size', 'strokeWidth', 'opacity'].includes(key)) {
      const n = parseFloat(el.value);
      if (!Number.isFinite(n)) return undefined;
      return Math.min(+el.max, Math.max(+el.min, n));
    }
    return el.value;
  }

  $('pane-format').addEventListener('input', (e) => {
    if (e.target.dataset.opt && e.target.type !== 'checkbox') { if (e.target.type !== 'number') setOption(e.target, false); return; }
    if (!e.target.dataset.set || e.target.type === 'number' || e.target.tagName === 'SELECT') return;
    setStyle(e.target.dataset.set, readControl(e.target), false);
    const out = e.target.parentElement.querySelector('output');
    if (out) out.textContent = e.target.dataset.set === 'opacity' ? Math.round(e.target.value * 100) + '%' : e.target.value + ' pt';
  });
  $('pane-format').addEventListener('change', (e) => {
    if (e.target.dataset.opt) { setOption(e.target, true); return; }
    if (!e.target.dataset.set) return;
    const value = readControl(e.target);
    if (value === undefined) renderFormat();
    else setStyle(e.target.dataset.set, value, true);
  });
  $('pane-format').addEventListener('click', (e) => {
    const button = e.target.closest('button');
    if (!button) return;
    if (button.dataset.opt) { setOption(button, true); return; }
    const { set, value, toggle, do: action } = button.dataset;
    if (set) setStyle(set, value || null, true);
    else if (toggle) setStyle(toggle, button.getAttribute('aria-pressed') !== 'true', true);
    else if (action) act(action);
  });

  function act(action) {
    closeTyping();
    const o = selected();
    if (!o) return;
    change(() => {
      const others = objects.filter((x) => x !== o);
      if (action === 'delete') { objects = others; selectedId = null; }
      if (action === 'front') objects = [...others, o];
      if (action === 'back') objects = [o, ...others];
      if (action === 'duplicate') {
        const copy = { ...JSON.parse(JSON.stringify(o)), id: uid('o'), x: o.x + 12, y: o.y + 12 };
        objects.push(copy);
        selectedId = copy.id;
      }
    });
  }

  /* ---------- pages ---------- */

  function rotatePage(p) {
    const [, h] = sizeOf(p);
    for (const o of objects) {
      if (o.pageId !== p.id) continue;
      const cx = o.x + o.w / 2;
      const cy = o.y + o.h / 2;
      o.x = h - cy - o.w / 2;
      o.y = cx - o.h / 2;
      o.rot = ((o.rot || 0) + 90) % 360;
    }
    p.rotate = (p.rotate + 90) % 360;
  }

  const chosen = () => pages.filter((p) => (picked.size ? picked.has(p.id) : p.id === currentId));
  const idsOf = (list) => new Set(list.map((p) => p.id));
  const sameOrder = (list) => list.every((p, i) => p === pages[i]);

  // The order after moving the chosen pages one place, or null if they're already at that end.
  function stepped(step) {
    const ids = idsOf(chosen());
    if (!ids.size) return null;
    const spots = pages.map((p, i) => (ids.has(p.id) ? i : -1)).filter((i) => i >= 0);
    const to = step < 0 ? spots[0] - 1 : spots[spots.length - 1] - spots.length + 2;
    const next = PdfEdit.moveItems(pages, ids, to);
    return sameOrder(next) ? null : next;
  }

  // Puts the pages in this order. The thumbnails slide to their new places.
  function reorder(next) {
    if (!next || sameOrder(next)) return;
    const moved = chosen();
    const at = new Map([...views.values()].map((v) => [v.id, v.thumb.getBoundingClientRect()]));
    const focused = document.activeElement;
    change(() => { pages = next; });
    if (focused && focused !== document.activeElement && $('thumbs').contains(focused)) focused.focus({ preventScroll: true });
    if (moved.length) goTo(moved.some((p) => p.id === currentId) ? currentId : moved[0].id);
    if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      for (const v of views.values()) {
        const [a, b] = [at.get(v.id), v.thumb.getBoundingClientRect()];
        if (a && (a.x !== b.x || a.y !== b.y)) v.thumb.animate([{ translate: `${a.x - b.x}px ${a.y - b.y}px` }, { translate: '0 0' }], { duration: 260, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' });
      }
    }
    const first = pages.indexOf(moved[0]) + 1;
    $('page-status').textContent = moved.length > 1 ? `${moved.length} pages moved to position ${first}.` : `Page moved to position ${first}.`;
  }

  // Shows all pages side by side, with room to drag them.
  function arrange(on) {
    if (on === arranging) return;
    arranging = on;
    document.body.classList.toggle('arranging', on);
    stage.inert = $('assistant').inert = on;
    $('page-arrange').textContent = on ? 'Done' : 'Arrange';
    $('page-move').hidden = !on;
    if (!on) picked.clear();
    if (!pages.length) return;
    closeTyping();
    layoutPages();
    const { thumb } = views.get(currentId);
    thumb.scrollIntoView({ block: on ? 'center' : 'nearest' });
    if (!on) goTo(currentId);
  }
  // On small screens the list is a drawer, which is in the way once a page is chosen.
  function leaveArranging() {
    arrange(false);
    if (document.body.classList.contains('show-pages')) $('toggle-pages').click();
  }

  function pickPage(id, { toggle, range, add }) {
    closeTyping();
    if (range) {
      const [a, b] = [pages.findIndex((p) => p.id === currentId), pages.findIndex((p) => p.id === id)];
      const from = anchor && pageById(anchor) ? pages.findIndex((p) => p.id === anchor) : a;
      anchor = pages[from].id;
      picked.clear();
      for (const p of pages.slice(Math.min(from, b), Math.max(from, b) + 1)) picked.add(p.id);
    } else if (toggle) {
      if (add && !picked.size) picked.add(currentId);
      if (picked.has(id)) picked.delete(id); else picked.add(id);
      anchor = id;
    } else {
      picked.clear();
      anchor = id;
    }
    goTo(id);
  }
  let anchor = null; // where a Shift selection starts

  $('pages').addEventListener('click', (e) => {
    const item = e.target.closest('li[data-page]');
    if (item) {
      const tick = e.target.closest('.thumb-tick');
      pickPage(item.dataset.page, { toggle: tick || e.metaKey || e.ctrlKey, range: e.shiftKey, add: !tick });
      return;
    }
    const button = e.target.closest('button[data-page]');
    if (!button) return;
    closeTyping();
    const i = pages.findIndex((p) => p.id === currentId);
    const p = pages[i];
    const action = button.dataset.page;
    if (action === 'insert') { $('insert-file').click(); return; }
    if (action === 'export') return; // app.js opens the export dialog
    if (action === 'up' || action === 'down') { reorder(stepped(action === 'up' ? -1 : 1)); return; }
    if (action === 'delete') { deletePages(); return; }
    change(() => {
      if (action === 'rotate') chosen().forEach(rotatePage);
      if (action === 'blank') {
        const [w, h] = sizeOf(p);
        const blank = { id: uid('p'), blank: true, rotate: 0, w, h };
        pages.splice(i + 1, 0, blank);
        currentId = blank.id;
      }
    });
    if (fit) applyFit();
    goTo(currentId);
  });

  function deletePages() {
    const ids = idsOf(chosen());
    if (!ids.size || ids.size >= pages.length) return;
    change(() => {
      const i = pages.findIndex((p) => ids.has(p.id));
      pages = pages.filter((p) => !ids.has(p.id));
      objects = objects.filter((o) => !ids.has(o.pageId));
      currentId = pages[Math.min(i, pages.length - 1)].id;
      picked.clear();
    });
    goTo(currentId);
  }

  $('page-arrange').addEventListener('click', () => { if (arranging) leaveArranging(); else arrange(true); });
  $('thumbs').addEventListener('dblclick', (e) => { if (arranging && e.target.closest('li') && !e.target.closest('.thumb-tick')) leaveArranging(); });
  $('page-move').addEventListener('submit', (e) => {
    e.preventDefault();
    const n = Math.round(Number($('page-position').value));
    if (n >= 1) reorder(PdfEdit.moveItems(pages, idsOf(chosen()), n - 1));
    $('page-position').value = '';
  });

  $('thumbs').addEventListener('keydown', (e) => {
    const mod = e.metaKey || e.ctrlKey;
    const key = e.key.toLowerCase();
    const at = pages.findIndex((p) => p.id === currentId);
    const row = arranging ? Math.max(1, [...$('thumbs').children].filter((el) => el.offsetTop === $('thumbs').children[0].offsetTop).length) : 1;
    const step = { arrowup: -row, arrowleft: -1, arrowdown: row, arrowright: 1, home: -Infinity, end: Infinity }[key];
    if (mod && key === 'a') { for (const p of pages) picked.add(p.id); markCurrent(); }
    else if (e.altKey && step) {
      if (Number.isFinite(step)) reorder(stepped(Math.sign(step)));
      else reorder(PdfEdit.moveItems(pages, idsOf(chosen()), step < 0 ? 0 : pages.length));
    } else if (step && !mod) {
      const id = pages[Math.max(0, Math.min(pages.length - 1, at + step))].id;
      pickPage(id, { range: e.shiftKey });
      views.get(id).thumb.querySelector('button').focus({ preventScroll: true });
    } else if ((key === 'delete' || key === 'backspace') && !mod) {
      deletePages();
      views.get(currentId).thumb.querySelector('button').focus({ preventScroll: true });
    } else if (key === 'escape' && picked.size) { picked.clear(); markCurrent(); }
    else return;
    e.preventDefault();
    e.stopPropagation();
  });

  /* Dragging pages: right away with a mouse or pen, after a short hold with a finger so the list still scrolls */

  let carry = null;
  const clearDrop = () => document.querySelectorAll('.drop-before, .drop-after').forEach((el) => el.classList.remove('drop-before', 'drop-after'));

  function lift() {
    const { id } = carry;
    if (picked.size && !picked.has(id)) picked.clear();
    if (!picked.size) currentId = id;
    markCurrent();
    carry.on = true;
    carry.ids = idsOf(chosen());
    for (const p of carry.ids) views.get(p).thumb.classList.add('lifted');
    const sheet = views.get(id).thumb.querySelector('.thumb-page');
    const copy = sheet.cloneNode(true);
    const [from, to] = [sheet.querySelector('canvas'), copy.querySelector('canvas')]; // a cloned canvas is empty
    if (from && from.width) to.getContext('2d').drawImage(from, 0, 0);
    const ghost = document.createElement('div');
    ghost.className = 'page-ghost' + (carry.ids.size > 1 ? ' several' : '');
    ghost.append(copy, document.createElement('span'));
    document.body.append(ghost);
    carry.ghost = ghost;
    document.body.classList.add('carrying');
    $('thumbs').setPointerCapture(carry.pointer);
    const scroll = () => {
      if (!carry || !carry.on) return;
      const r = $('thumbs').getBoundingClientRect();
      const over = carry.y < r.top + 56 ? carry.y - r.top - 56 : carry.y > r.bottom - 56 ? carry.y - r.bottom + 56 : 0;
      if (over) { $('thumbs').scrollTop += Math.max(-18, Math.min(18, over / 4)); aim(); }
      requestAnimationFrame(scroll);
    };
    requestAnimationFrame(scroll);
    aim();
  }

  // Finds the gap nearest to the pointer and marks it.
  function aim() {
    const { x, y, ids, ghost } = carry;
    let best = null;
    pages.forEach((p, i) => {
      const r = views.get(p.id).thumb.getBoundingClientRect();
      const [dx, dy] = [x - (r.left + r.width / 2), y - (r.top + r.height / 2)];
      const far = arranging ? Math.max(0, Math.abs(dy) - r.height / 2) * 1000 + Math.abs(dx) : Math.abs(dy);
      if (!best || far < best.far) best = { far, i, after: (arranging ? dx : dy) > 0, thumb: views.get(p.id).thumb };
    });
    const gap = best.i + (best.after ? 1 : 0);
    carry.next = PdfEdit.moveItems(pages, ids, pages.slice(0, gap).filter((p) => !ids.has(p.id)).length);
    const stays = sameOrder(carry.next);
    clearDrop();
    if (!stays) best.thumb.classList.add(best.after ? 'drop-after' : 'drop-before');
    const first = carry.next.findIndex((p) => ids.has(p.id)) + 1;
    ghost.lastChild.textContent = ids.size > 1 ? `${ids.size} pages to ${first}–${first + ids.size - 1}` : stays ? `Page ${first}` : `Move to ${first}`;
    ghost.style.translate = `${x}px ${y}px`;
  }

  function putDown(keep) {
    if (!carry) return;
    const { on, next, hold, ghost, ids } = carry;
    clearTimeout(hold);
    carry = null;
    if (!on) return;
    clearDrop();
    ghost.remove();
    document.body.classList.remove('carrying');
    for (const id of ids) if (views.has(id)) views.get(id).thumb.classList.remove('lifted');
    swallow = performance.now();
    if (keep) reorder(next);
  }
  let swallow = -1000; // the click that ends a drag doesn't choose a page
  $('thumbs').addEventListener('click', (e) => { if (performance.now() - swallow < 80) { e.stopPropagation(); e.preventDefault(); } }, true);

  $('thumbs').addEventListener('pointerdown', (e) => {
    const item = e.target.closest('li');
    if (!item || e.button || !e.isPrimary || pages.length < 2 || e.target.closest('.thumb-tick')) return;
    closeTyping();
    carry = { id: item.dataset.page, pointer: e.pointerId, x: e.clientX, y: e.clientY, startX: e.clientX, startY: e.clientY, touch: e.pointerType === 'touch' };
    if (carry.touch) carry.hold = setTimeout(() => { if (carry) lift(); }, 320);
  });
  $('thumbs').addEventListener('pointermove', (e) => {
    if (!carry || e.pointerId !== carry.pointer) return;
    carry.x = e.clientX;
    carry.y = e.clientY;
    if (carry.on) { aim(); return; }
    if (Math.hypot(carry.x - carry.startX, carry.y - carry.startY) < (carry.touch ? 10 : 5)) return;
    if (carry.touch) putDown(false); else lift();
  });
  $('thumbs').addEventListener('pointerup', () => putDown(true));
  $('thumbs').addEventListener('pointercancel', () => putDown(false));
  window.addEventListener('pointerup', () => { if (carry && !carry.on) putDown(false); });
  window.addEventListener('blur', () => putDown(false));
  $('thumbs').addEventListener('touchmove', (e) => { if (carry && carry.on) e.preventDefault(); }, { passive: false });
  $('thumbs').addEventListener('contextmenu', (e) => { if (carry && carry.touch) e.preventDefault(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && carry && carry.on) { e.stopPropagation(); e.preventDefault(); putDown(false); } }, true);

  /* ---------- images and signatures ---------- */

  function placeOnPage(o, maxShare) {
    const p = pageById(currentId);
    const [w, h] = sizeOf(p);
    const k = Math.min(1, w * maxShare / o.w, h * maxShare / o.h);
    o.w *= k; o.h *= k;
    // Center it in the part of the page that's on screen.
    const { el } = views.get(p.id);
    const top = Math.max(0, (stage.scrollTop - el.offsetTop) / zoom);
    const bottom = Math.min(h, (stage.scrollTop + stage.clientHeight - el.offsetTop) / zoom);
    o.x = (w - o.w) / 2;
    o.y = Math.max(0, Math.min(h - o.h, (top + bottom) / 2 - o.h / 2));
    change(() => { objects.push({ id: uid('o'), pageId: p.id, rot: 0, opacity: 1, ...o }); selectedId = objects[objects.length - 1].id; });
    setTool('select');
    onSelect();
  }

  async function addImage(file) {
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      // Redrawing drops the photo's own metadata, such as where it was taken.
      const k = Math.min(1, 3000 / Math.max(img.naturalWidth, img.naturalHeight));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(img.naturalWidth * k));
      canvas.height = Math.max(1, Math.round(img.naturalHeight * k));
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      const type = file.type === 'image/jpeg' ? 'jpg' : 'png';
      const id = uid('a');
      assets[id] = await canvasAsset(canvas, type);
      placeOnPage({ type: 'image', image: id, w: img.naturalWidth * 0.75, h: img.naturalHeight * 0.75 }, 0.5);
    } catch (err) {
      console.error(err);
      notify(file.name + ': this image couldn’t be read. Use a PNG or JPEG file.', 'error');
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  async function canvasAsset(canvas, type) {
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, type === 'jpg' ? 'image/jpeg' : 'image/png', 0.92));
    return { bytes: new Uint8Array(await blob.arrayBuffer()), type, url: URL.createObjectURL(blob) };
  }

  $('image-file').addEventListener('change', (e) => {
    const [file] = e.target.files;
    if (file) addImage(file);
    e.target.value = '';
  });

  const pad = $('sign-pad');
  let ink = '#111111';
  let strokes = [];

  function openSignature() {
    strokes = [];
    paintPad();
    $('sign-dialog').showModal();
  }
  function paintPad() {
    const ctx = pad.getContext('2d');
    ctx.clearRect(0, 0, pad.width, pad.height);
    Object.assign(ctx, { strokeStyle: ink, lineWidth: 6, lineCap: 'round', lineJoin: 'round' });
    for (const s of strokes) {
      const { start, curves } = smoothStroke(s);
      ctx.beginPath();
      ctx.moveTo(...start);
      for (const c of curves) ctx.bezierCurveTo(...c);
      ctx.stroke();
    }
    $('sign-place').disabled = !strokes.length;
  }
  const padPoint = (e) => {
    const r = pad.getBoundingClientRect();
    return [(e.clientX - r.left) * pad.width / r.width, (e.clientY - r.top) * pad.height / r.height];
  };
  pad.addEventListener('pointerdown', (e) => { pad.setPointerCapture(e.pointerId); strokes.push([padPoint(e)]); paintPad(); });
  pad.addEventListener('pointermove', (e) => {
    if (!pad.hasPointerCapture(e.pointerId)) return;
    strokes[strokes.length - 1].push(padPoint(e));
    paintPad();
  });
  $('sign-clear').addEventListener('click', () => { strokes = []; paintPad(); });
  $('sign-cancel').addEventListener('click', () => $('sign-dialog').close());
  $('sign-dialog').addEventListener('click', (e) => {
    const button = e.target.closest('[data-ink]');
    if (!button) return;
    ink = button.dataset.ink;
    for (const b of document.querySelectorAll('[data-ink]')) b.setAttribute('aria-pressed', b === button);
    paintPad();
  });
  $('sign-place').addEventListener('click', () => {
    const o = { type: 'draw', stroke: ink, strokeWidth: 1.5 };
    o.strokes = fitPoints(o, strokes);
    const k = 180 / pad.width * 1.6;
    o.w = Math.max(o.w * k, 1); o.h = Math.max(o.h * k, 1);
    $('sign-dialog').close();
    placeOnPage(o, 0.6);
  });

  /* ---------- changes made by the assistant ---------- */

  // ai.js checks every change before it gets here. All changes between begin() and
  // commit() are one undo step, and the page can't be edited by hand in between.

  const pause = (ms) => new Promise((r) => setTimeout(r, ms));
  const fontsOf = (line) => [...new Set((line.looks || [{ font: line.face }]).map((l) => l.font))];
  const fontsReady = (page, faces) => Promise.race([
    Promise.all(faces.map((f) => new Promise((r) => page.commonObjs.get(f, r)))), pause(2000),
  ]);
  const round = (n) => Math.round(n * 10) / 10;

  // Everything on the pages, in the form ai.js describes to the model.
  async function inventory(onlyCurrent, onProgress = () => {}) {
    closeTyping();
    const list = onlyCurrent ? [pageById(currentId)] : pages;
    const out = [];
    for (const [k, p] of list.entries()) {
      onProgress(k + 1, list.length);
      const v = views.get(p.id);
      await loadLines(v);
      if (hasForm) await loadFields(v);
      if (!pageById(p.id)) throw new Error('closed');
      const lines = v.lines || [];
      if (lines.length) await fontsReady(lines[0].page, [...new Set(lines.flatMap(fontsOf))]);
      const gone = new Set(objects.filter((o) => o.pageId === p.id && o.type === 'erase').map((o) => o.line));
      const [w, h] = sizeOf(p);
      out.push({
        id: p.id, number: pages.indexOf(p) + 1, current: p.id === currentId, w: round(w), h: round(h),
        lines: lines.map((l, i) => ({ l, id: p.id + '.' + i })).filter(({ l }) => !gone.has(l.key)).map(({ l, id }) => {
          const look = (l.looks || [])[0] || {};
          const { font, bold, italic } = fontOf(l, look.font);
          return { id, x: round(l.x), y: round(l.y), w: round(l.w), h: round(l.h), rot: l.rot, size: round(l.size), font, bold, italic, color: look.color && !look.hidden ? toHex(look.color) : null, align: l.align, text: l.text };
        }),
        objects: objects.filter((o) => o.pageId === p.id && o.type !== 'erase').map((o) => ({
          id: o.id, type: o.type, x: round(o.x), y: round(o.y), w: round(o.w), h: round(o.h), rot: o.rot || 0,
          ...(o.type === 'text' ? { size: round(o.size), font: o.font, bold: o.bold, italic: o.italic, color: o.color, align: o.align || 'left', text: o.text } : { color: o.stroke, fill: o.fill }),
        })),
        fields: [...new Set((v.fields || []).map((f) => f.name))].map((name) => {
          const same = v.fields.filter((f) => f.name === name); // the buttons of one choice share a name
          const [f] = same;
          return {
            name, type: f.isRadio ? 'choice' : f.isButton ? 'checkbox' : f.el.tagName === 'SELECT' ? 'list' : 'text',
            options: f.isRadio ? same.map((x) => x.state) : f.el.tagName === 'SELECT' ? [...f.el.options].map((x) => x.value).filter(Boolean) : undefined,
            value: name in answers ? answers[name] : f.original,
          };
        }),
      });
    }
    return { pages: out, total: pages.length, settings: JSON.parse(JSON.stringify(settings)) };
  }

  function begin() {
    closeTyping();
    selectedId = null;
    busy = { before: snapshot(), pictures: new Map(), touched: [], made: new Map(), behind: new Map(), about: new Map(), fields: new Map(), review: null };
    setTool('select');
  }

  // A picture of the page to read colors from, also for pages that aren't on screen.
  async function pictureOf(v) {
    const shown = v.el.querySelector('.paper canvas');
    if (shown) return shown;
    if (!busy.pictures.has(v.id)) {
      const p = pageById(v.id);
      const page = await sources[p.src].pdf.getPage(p.index + 1);
      const viewport = page.getViewport({ scale: 1.5, rotation: (page.rotate + p.rotate) % 360 });
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      await page.render({ canvasContext: canvas.getContext('2d', { willReadFrequently: true }), viewport }).promise;
      if (busy.pictures.size > 5) busy.pictures.clear();
      busy.pictures.set(v.id, canvas);
    }
    return busy.pictures.get(v.id);
  }

  const boxOf = (o) => ({ pageId: o.pageId, x: o.x, y: o.y, w: o.w, h: o.h, rot: o.rot || 0 });
  const touch = (o, kind) => busy.touched.push({ ...boxOf(o), kind });

  // The line or object behind an id. Lines that were edited lead to the text that replaced them.
  async function find(id) {
    const o = objects.find((x) => x.id === id && x.type !== 'erase');
    if (o) return { o };
    const [pageId, index] = id.split('.');
    const v = views.get(pageId);
    if (!v || index === undefined || !pageById(pageId)) throw new Error(`there is nothing with the id ${id}`);
    await loadLines(v);
    const line = (v.lines || [])[+index];
    if (!line) throw new Error(`there is no line ${id}`);
    const erase = objects.find((x) => x.type === 'erase' && x.pageId === pageId && x.line === line.key);
    if (!erase) return { v, line };
    const text = objects.find((x) => x.from === erase.id);
    if (!text) throw new Error(`${id} was already deleted`);
    return { o: text };
  }

  async function editOf({ v, line }) {
    await fontsReady(line.page, fontsOf(line));
    const edit = makeEdit(v, line, await pictureOf(v));
    busy.made.set(edit.erase.id, JSON.parse(JSON.stringify(edit.o))); // the text as it was, for the review
    return edit;
  }
  // The object to change. A line from the PDF becomes one first.
  async function editable(found) {
    if (found.o) return found.o;
    const { erase, o } = await editOf(found);
    objects.push(erase, o);
    return o;
  }

  async function findAll(targets) {
    const ids = [];
    for (const t of targets) {
      const some = t === 'all' ? pages : pageById(t) ? [pageById(t)] : null;
      if (!some) { ids.push(t); continue; }
      for (const p of some) {
        const v = views.get(p.id);
        await loadLines(v);
        const erased = new Set(objects.filter((o) => o.type === 'erase' && o.pageId === p.id).map((o) => o.line));
        (v.lines || []).forEach((l, i) => { if (!erased.has(l.key)) ids.push(p.id + '.' + i); });
        ids.push(...objects.filter((o) => o.pageId === p.id && o.type === 'text').map((o) => o.id));
      }
    }
    const list = [];
    for (const id of new Set(ids)) list.push(await find(id));
    return list;
  }

  function matches(text, find, { match_case: exact, whole_word: whole } = {}) {
    const source = find.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
    const pattern = new RegExp(whole ? `(?<![\\p{L}\\p{N}_])${source}(?![\\p{L}\\p{N}_])` : source, exact ? 'gu' : 'giu');
    return [...text.matchAll(pattern)].map((m) => [m.index, m.index + m[0].length]);
  }

  // Where some characters of a text are, inside its box.
  function spanBox(o, start, end) {
    const row = o.text.slice(0, start).split('\n').length - 1;
    const first = o.text.lastIndexOf('\n', start - 1) + 1;
    const stop = o.text.indexOf('\n', first) < 0 ? o.text.length : o.text.indexOf('\n', first);
    const width = (to) => layout({ ...o, text: o.text.slice(first, to), marks: o.marks && o.marks.slice(first, to) }).width;
    const shift = (o.w - 1 - width(stop)) * (ALIGN[o.align] || 0);
    const [a, b] = [start > first ? width(start) : 0, width(Math.min(end, stop))];
    return { x: a + shift, w: b - a, baseline: (row * LINE_HEIGHT + ASCENT) * o.size };
  }

  // Breaks text into rows that fit a width.
  function wrap(o, text, width) {
    const fits = (row) => layout({ ...o, text: row }).width <= width;
    return text.split('\n').map((paragraph) => {
      const rows = [];
      let row = '';
      for (const word of paragraph.split(' ')) {
        const longer = row ? row + ' ' + word : word;
        if (row && !fits(longer)) { rows.push(row); row = word; } else row = longer;
      }
      return [...rows, row].join('\n');
    }).join('\n');
  }

  function remove(o) {
    touch(o, 'gone');
    objects = objects.filter((x) => x !== o);
  }

  const LOOK_KEYS = ['color', 'font', 'bold', 'italic'];
  const ACTIONS = {
    async set_text({ target, text }) {
      const found = await find(target);
      if (found.o && found.o.type !== 'text') throw new Error(`${target} isn’t text`);
      if (!text.trim()) return ACTIONS.delete({ targets: [target] });
      const o = await editable(found);
      keepCorner(o, () => { retext(o, text); measure(o); });
      touch(o);
      return { count: 1, note: o.room && o.size < o.fullSize * 0.7 ? `${target} had to shrink from ${o.fullSize} to ${o.size} pt to fit` : '' };
    },
    async replace({ find: what, replace, targets, match_case, whole_word }) {
      let count = 0;
      for (const [n, found] of (await findAll(targets || ['all'])).entries()) {
        if (n % 200 === 199) await pause(0);
        const text = found.o ? found.o.text : found.line.text;
        if (!text) continue;
        const spans = matches(text, what, { match_case, whole_word });
        if (!spans.length) continue;
        const o = await editable(found);
        keepCorner(o, () => {
          for (const [a, b] of spans.reverse()) retext(o, o.text.slice(0, a) + replace + o.text.slice(b));
          if (o.text.trim()) measure(o);
        });
        if (o.text.trim()) touch(o); else remove(o);
        count += spans.length;
      }
      if (!count) throw new Error(`“${what}” wasn’t found inside any single line`);
      return { count };
    },
    async delete({ targets }) {
      const list = await findAll(targets);
      for (const found of list) {
        if (found.o) { remove(found.o); continue; }
        const { erase } = await editOf(found);
        objects.push(erase);
        touch(erase, 'gone');
      }
      return { count: list.length };
    },
    async style({ targets, match, ...set }) {
      const list = await findAll(targets);
      let count = 0;
      for (const [n, found] of list.entries()) {
        if (n % 50 === 49) await pause(0);
        if (match && !matches(found.o ? found.o.text || '' : found.line.text, match).length) continue;
        const o = await editable(found);
        count++;
        if (o.type !== 'text') {
          const { color, fill, stroke_width: strokeWidth, opacity } = set;
          const hasLine = 'stroke' in o;
          if (color) o[hasLine ? 'stroke' : 'fill'] = color;
          if (fill !== undefined && o.type !== 'line' && o.type !== 'arrow' && o.type !== 'draw') o.fill = fill;
          if (strokeWidth !== undefined && hasLine) o.strokeWidth = strokeWidth;
          if (opacity !== undefined) o.opacity = opacity;
        } else if (match) {
          if (!o.looks) { o.looks = [{ font: o.font, bold: o.bold, italic: o.italic, color: o.color }]; o.marks = Array(o.text.length).fill(0); }
          for (const [a, b] of matches(o.text, match)) {
            const made = new Map();
            for (let i = a; i < b; i++) {
              const old = o.marks[i];
              if (!made.has(old)) {
                const look = { ...o.looks[old] };
                for (const key of LOOK_KEYS) if (set[key] !== undefined) look[key] = set[key];
                if (set.font || set.bold !== undefined || set.italic !== undefined) look.face = null;
                made.set(old, o.looks.push(look) - 1);
              }
              o.marks[i] = made.get(old);
            }
          }
          keepCorner(o, () => measure(o));
        } else {
          keepCorner(o, () => {
            for (const key of [...LOOK_KEYS, 'size', 'align', 'opacity']) if (set[key] !== undefined) restyle(o, key, set[key]);
            measure(o);
          });
        }
        touch(o);
      }
      if (!count) throw new Error(match ? `“${match}” isn’t in those lines` : 'nothing matched');
      return { count };
    },
    async move({ targets, dx = 0, dy = 0, x, y, width, height }) {
      const list = [];
      for (const found of await findAll(targets)) list.push(await editable(found));
      if (list.length) {
        // Several things move together, keeping their distances.
        if (x !== undefined) dx = x - Math.min(...list.map((o) => o.x));
        if (y !== undefined) dy = y - Math.min(...list.map((o) => o.y));
      }
      for (const o of list) {
        if (o.type === 'text') o.room = null;
        else { if (width) o.w = width; if (height) o.h = height; }
        o.x += dx;
        o.y += dy;
        touch(o);
      }
      return { count: list.length };
    },
    async mark({ targets, kind, match, color }) {
      let count = 0;
      for (const found of await findAll(targets)) {
        const o = found.o || (await editOf(found)).o;
        if (o.type !== 'text') throw new Error('only text can be marked');
        const spans = match ? matches(o.text, match) : [...o.text.matchAll(/[^\n]+/g)].map((m) => [m.index, m.index + m[0].length]);
        for (const [a, b] of spans) {
          const s = spanBox(o, a, b);
          const id = uid('o');
          let made;
          if (kind === 'underline' || kind === 'strikeout') {
            const y = s.baseline + o.size * (kind === 'underline' ? 0.12 : -0.28);
            made = { id, pageId: o.pageId, type: 'line', rot: 0, stroke: color || o.color, strokeWidth: Math.max(0.5, round(o.size * 0.06)), opacity: 1 };
            [made.points] = fitPoints(made, [[fromBox(o, [s.x, y]), fromBox(o, [s.x + s.w, y])]]);
          } else {
            const [cx, cy] = fromBox(o, [s.x + s.w / 2, s.baseline - o.size * 0.3]);
            const [w, h] = [s.w + 2, o.size * 1.2];
            made = { id, pageId: o.pageId, type: kind, rot: o.rot || 0, x: cx - w / 2, y: cy - h / 2, w, h, fill: kind === 'redact' ? '#000000' : color || '#ffe34d', opacity: 1 };
          }
          objects.push(made);
          busy.about.set(made.id, { title: { underline: 'Underline', strikeout: 'Strike out', highlight: 'Highlight', redact: 'Redact' }[kind], text: o.text.slice(a, b) });
          touch(made);
          count++;
        }
      }
      if (!count) throw new Error(`“${match}” isn’t in those lines`);
      return { count };
    },
    add_text({ page, x, y, text, width, size = 12, font = 'Helvetica', bold = false, italic = false, color = '#111111', align = 'left', opacity = 1, rotation = 0 }) {
      const o = { id: uid('o'), pageId: page, type: 'text', text, rot: rotation, x, y, size, font, bold, italic, color, align, opacity };
      if (width) o.text = wrap(o, text, width);
      measure(o);
      if (width) o.x += (width - o.w) * (ALIGN[align] || 0);
      objects.push(o);
      touch(o);
      return { count: 1, id: o.id };
    },
    async add_shape({ page, shape, x, y, width = 0, height = 0, x2, y2, color, fill, stroke_width: strokeWidth, opacity = 1, behind_text: behind }) {
      const o = { id: uid('o'), pageId: page, type: shape, rot: 0, x, y, w: width, h: height, opacity };
      if (shape === 'line' || shape === 'arrow') {
        [o.points] = fitPoints(o, [[[x, y], [x2 === undefined ? x + width : x2, y2 === undefined ? y + height : y2]]]);
        Object.assign(o, { stroke: color || '#111111', strokeWidth: strokeWidth || 1.5 });
      } else if (shape === 'highlight' || shape === 'redact') o.fill = shape === 'redact' ? '#000000' : fill || color || '#ffe34d';
      else Object.assign(o, { fill: fill || null, stroke: color || (fill ? null : '#111111'), strokeWidth: color || !fill ? strokeWidth || 1.5 : 0 });
      if (behind) {
        // What's drawn later lies on top, so the text in this area has to be drawn again.
        const v = views.get(page);
        await loadLines(v);
        const redrawn = [];
        busy.behind.set(o.id, redrawn);
        for (const [i, l] of (v.lines || []).entries()) {
          const [cx, cy] = [l.x + l.w / 2, l.y + l.h / 2];
          if (cx < x || cx > x + width || cy < y || cy > y + height) continue;
          const found = await find(page + '.' + i).catch(() => null);
          if (!found) continue;
          const text = await editable(found);
          if (busy.made.has(text.from)) redrawn.push(text.from);
        }
        objects.unshift(o);
      } else objects.push(o);
      touch(o);
      return { count: 1, id: o.id };
    },
    rotate_pages({ pages: ids, degrees }) {
      for (const id of ids) {
        for (let k = ((degrees / 90) % 4 + 4) % 4; k > 0; k--) rotatePage(pageById(id));
        busy.touched.push({ pageId: id, kind: 'page' });
      }
      layoutPages();
      return { count: ids.length, stale: true };
    },
    delete_pages({ pages: ids }) {
      if (pages.every((p) => ids.includes(p.id))) throw new Error('a PDF needs at least one page, so they can’t all be deleted');
      pages = pages.filter((p) => !ids.includes(p.id));
      objects = objects.filter((o) => !ids.includes(o.pageId));
      if (!pageById(currentId)) currentId = pages[0].id;
      layoutPages();
      return { count: ids.length };
    },
    move_page({ page, to }) {
      const p = pageById(page);
      pages = pages.filter((x) => x !== p);
      pages.splice(Math.min(pages.length, to - 1), 0, p);
      busy.touched.push({ pageId: page, kind: 'page' });
      return { count: 1 };
    },
    add_page({ after }) {
      const i = after ? pages.findIndex((p) => p.id === after) : -1;
      const [w, h] = sizeOf(pages[Math.max(0, i)]);
      const blank = { id: uid('p'), blank: true, rotate: 0, w, h };
      pages.splice(i + 1, 0, blank);
      layoutPages();
      busy.touched.push({ pageId: blank.id, kind: 'page' });
      return { count: 1, id: blank.id };
    },
    duplicate_page({ page }) {
      const copy = { ...JSON.parse(JSON.stringify(pageById(page))), id: uid('p') };
      pages.splice(pages.findIndex((p) => p.id === page) + 1, 0, copy);
      const ids = new Map();
      const own = objects.filter((o) => o.pageId === page);
      for (const o of own) ids.set(o.id, uid('o'));
      objects.push(...own.map((o) => ({ ...JSON.parse(JSON.stringify(o)), id: ids.get(o.id), pageId: copy.id, ...(o.from ? { from: ids.get(o.from) } : {}) })));
      layoutPages();
      return { count: 1, id: copy.id };
    },
    page_numbers({ on = true, ...set }) { Object.assign(settings.numbers, set, { on }); return { count: 1 }; },
    watermark({ on = true, ...set }) { Object.assign(settings.watermark, set, { on }); return { count: 1 }; },
    async fill_field({ name, value }) {
      for (const v of views.values()) await loadFields(v);
      const same = [...views.values()].flatMap((v) => (v.fields || []).filter((f) => f.name === name).map((f) => ({ ...f, v })));
      if (!same.length) throw new Error(`there is no form field called ${name}`);
      const [f] = same;
      let answer = String(value);
      if (f.isRadio) {
        if (!same.some((x) => x.state === answer)) throw new Error(`${name} can only be ${same.map((x) => x.state).join(', ')}`);
      } else if (f.isButton) answer = value === true || /^(true|yes|on|x|checked)$/i.test(answer);
      else if (f.el.tagName === 'SELECT' && ![...f.el.options].some((x) => x.value === answer)) throw new Error(`${name} can only be ${[...f.el.options].map((x) => x.value).filter(Boolean).join(', ')}`);
      busy.fields.set(name, { pageId: f.v.id, x: f.x, y: f.y, w: f.w, h: f.h, was: f.original });
      answers[name] = answer;
      touch({ pageId: f.v.id, x: f.x, y: f.y, w: f.w, h: f.h });
      return { count: 1 };
    },
  };

  async function perform({ action, ...rest }) {
    for (const id of [rest.page, rest.after, ...(rest.pages || [])]) if (id && !pageById(id)) throw new Error(`there is no page ${id}`);
    const before = snapshot();
    try {
      const result = await ACTIONS[action](rest);
      if (!busy) throw new Error('closed');
      return result;
    } catch (err) {
      // A change that fails halfway leaves nothing behind.
      if (busy) { ({ pages, objects, settings, answers } = JSON.parse(before)); layoutPages(); }
      throw err;
    }
  }

  function finish(keep) {
    if (!busy) return [];
    const { before, review: r } = busy;
    const touched = r ? r.units.filter((u) => r.accepted.has(u.id)).flatMap((u) => u.boxes.map((b) => ({ ...b, kind: b.page ? 'page' : u.kind === 'delete' ? 'gone' : undefined }))) : busy.touched;
    busy = null;
    clearProposals();
    if (keep) record(before);
    else ({ pages, objects, settings, answers } = JSON.parse(before));
    refresh();
    return keep ? touched : [];
  }

  /* Reviewing: the pages show the result with only the accepted changes, and nothing is
     recorded until finish(). */

  function clearProposals() {
    for (const el of stage.querySelectorAll('.proposal')) {
      el.classList.add('leaving');
      setTimeout(() => el.remove(), 220);
    }
  }

  function review() {
    const [before, after] = [JSON.parse(busy.before), JSON.parse(snapshot())];
    const found = PdfReview.changes(before, after, busy);
    busy.review = { ...found, marks: new Map(), before, after, accepted: new Set(found.units.map((u) => u.id)) };
    choose(busy.review.accepted);
    return found.units;
  }

  // Shows the document with these changes accepted, or as it was if `original` is true.
  function choose(accepted, original = false) {
    const r = busy.review;
    const next = PdfReview.compose(r.before, r.after, r, original ? new Set() : accepted); // throws if no page is left
    if (!original) r.accepted = new Set(accepted);
    ({ pages, objects, settings, answers } = next);
    refresh();
    let n = 0;
    for (const u of r.units) {
      for (const [k, b] of u.boxes.entries()) {
        if (!pageById(b.pageId)) continue;
        const off = !r.accepted.has(u.id) || original;
        const page = views.get(b.pageId).el;
        // Marks that are already there stay, so their change of state can be animated.
        const there = r.marks.get(u.id + k);
        if (there && there.parentNode === page) { there.classList.toggle('off', off); continue; }
        const [pw, ph] = sizeOf(pageById(b.pageId));
        // Thin lines get a taller box, so the mark doesn't cover them.
        const pad = !b.page && b.h < 6 ? 5 : 0;
        const { x, y, w, h } = b.page ? { x: 0, y: 0, w: pw, h: ph } : { ...b, y: b.y - pad, h: b.h + pad * 2 };
        const el = document.createElement('div');
        el.className = `proposal ${u.kind}${b.page ? ' page-mark' : ''}${off ? ' off' : ''}`;
        el.style.animationDelay = Math.min(n++ * 30, 400) + 'ms';
        r.marks.set(u.id + k, el);
        el.dataset.change = u.id;
        // In percent, so it stays in place when zooming.
        Object.assign(el.style, { left: x / pw * 100 + '%', top: y / ph * 100 + '%', width: w / pw * 100 + '%', height: h / ph * 100 + '%', rotate: (b.rot || 0) + 'deg' });
        page.append(el);
      }
    }
  }

  // Points out one change, and scrolls to it if asked.
  function point(id, scroll) {
    for (const el of stage.querySelectorAll('.proposal')) el.classList.toggle('active', el.dataset.change === id);
    const b = scroll && busy && busy.review && (busy.review.units.find((u) => u.id === id) || { boxes: [] }).boxes[0];
    if (!b || !pageById(b.pageId)) return;
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const top = views.get(b.pageId).el.offsetTop + (b.page ? 0 : b.y) * zoom;
    stage.scrollTo({ top: top - stage.clientHeight * 0.2, behavior: calm ? 'auto' : 'smooth' });
  }

  // Shows on the pages what has just been changed.
  function reveal(touched) {
    const list = touched.filter((t) => pageById(t.pageId));
    if (!list.length) return;
    const first = list.find((t) => t.pageId === currentId) || list[0];
    const top = views.get(first.pageId).el.offsetTop + (first.y || 0) * zoom;
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (top < stage.scrollTop + 20 || top > stage.scrollTop + stage.clientHeight - 200) stage.scrollTo({ top: top - stage.clientHeight / 3, behavior: calm ? 'auto' : 'smooth' });
    list.slice(0, 300).forEach((t, i) => {
      const [pw, ph] = sizeOf(pageById(t.pageId));
      const { x, y, w, h } = t.kind === 'page' ? { x: 0, y: 0, w: pw, h: ph } : t;
      const el = document.createElement('div');
      el.className = 'reveal ' + (t.kind || 'changed');
      Object.assign(el.style, {
        left: x * zoom - 3 + 'px', top: y * zoom - 1 + 'px', width: w * zoom + 6 + 'px', height: h * zoom + 2 + 'px',
        rotate: (t.rot || 0) + 'deg', animationDelay: Math.min(i * 45, 900) + 'ms',
      });
      views.get(t.pageId).el.append(el);
      setTimeout(() => el.remove(), 3200);
    });
  }

  const assistant = {
    inventory, begin, perform, reveal, review, choose, point,
    commit: () => finish(true),
    rollback: () => finish(false),
    // Identifies the newest undo step, to know whether an Undo button still applies to it.
    latest: () => undoStack[undoStack.length - 1],
    undo: () => travel(undoStack, redoStack),
  };

  /* ---------- keyboard and buttons ---------- */

  document.addEventListener('keydown', (e) => {
    if (busy || document.body.dataset.view !== 'editor' || document.querySelector('dialog[open]')) return;
    if (e.target.closest('input:not([type=range]):not([type=color]), textarea, select')) return;
    const mod = e.metaKey || e.ctrlKey;
    const key = e.key.toLowerCase();
    if (mod && key === 'z') { e.preventDefault(); if (e.shiftKey) travel(redoStack, undoStack); else travel(undoStack, redoStack); return; }
    if (mod && key === 'y') { e.preventDefault(); travel(redoStack, undoStack); return; }
    if (mod && key === 'd' && selected()) { e.preventDefault(); act('duplicate'); return; }
    if (mod || e.altKey) return;
    const o = selected();
    if (o && (key === 'delete' || key === 'backspace')) { e.preventDefault(); act('delete'); return; }
    if (o && key === 'enter' && o.type === 'text' && !e.target.closest('button')) { e.preventDefault(); openTyping(o, snapshot()); return; }
    const step = { arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, -1], arrowdown: [0, 1] }[key];
    if (o && step && e.target.type !== 'range') {
      e.preventDefault();
      const k = e.shiftKey ? 10 : 1;
      change(() => { o.x += step[0] * k; o.y += step[1] * k; });
      return;
    }
    if (key === 'escape') { selectedId = null; setTool('select'); return; }
    const t = TOOLS.find((x) => x.key === key);
    if (t) chooseTool(t.id);
  });

  $('undo').addEventListener('click', () => travel(undoStack, redoStack));
  $('redo').addEventListener('click', () => travel(redoStack, undoStack));
  $('zoom-in').addEventListener('click', () => setZoom(zoom * 1.25));
  $('zoom-out').addEventListener('click', () => setZoom(zoom / 1.25));
  $('zoom-fit').addEventListener('click', applyFit);

  /* ---------- saving ---------- */

  const isEdited = () => objects.length > 0 || settings.numbers.on || (settings.watermark.on && settings.watermark.text.trim() !== '')
    || Object.keys(answers).length > 0 || pages.length !== (sources[0] ? sources[0].pdf.numPages : 0)
    || pages.some((p, i) => p.src !== 0 || p.index !== i || p.rotate);

  // Text outside the built-in PDF fonts is drawn by the browser, which knows how to
  // shape every script, and saved as a high-resolution picture.
  const needsPicture = (o) => layout(o).pieces.some((p) => !p.codes && !isBasicText(p.text));

  async function textPicture(o) {
    const margin = o.size * 0.4;
    const w = o.w + margin * 2;
    const h = o.h + margin * 2;
    const k = Math.min(6, Math.sqrt(16e6 / (w * h)));
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(w * k);
    canvas.height = Math.ceil(h * k);
    const ctx = canvas.getContext('2d');
    ctx.scale(canvas.width / w, canvas.height / h);
    for (const p of layout(o).pieces) {
      ctx.save();
      ctx.translate(margin + p.x, margin + p.y);
      ctx.scale(p.sx, 1);
      ctx.fillStyle = p.color;
      ctx.font = p.codes ? `${o.size}px "${p.face}"` : cssFont(p, o.size);
      if (p.codes) for (const g of p.codes) ctx.fillText(g.char, g.at, 0);
      else ctx.fillText(p.text, 0, 0);
      ctx.restore();
    }
    const asset = await canvasAsset(canvas, 'png');
    URL.revokeObjectURL(asset.url);
    return { object: { ...o, x: o.x - margin, y: o.y - margin, w, h }, asset };
  }

  /** clean(bytes) removes comments and attachments; it runs before pages become pictures. */
  async function save(clean) {
    closeTyping();
    if (!isEdited()) return { bytes: await clean(sources[0].bytes), covered: 0 };
    const files = { ...assets };
    const list = [];
    for (const o of [...pages.flatMap(documentObjects), ...objects]) {
      if (o.type === 'text' && needsPicture(o)) {
        const { object, asset } = await textPicture(o);
        files['text-' + o.id] = asset;
        list.push({ ...object, image: 'text-' + o.id });
      } else list.push(o.type === 'text' ? { ...o, pieces: layout(o).pieces } : o);
    }
    const result = await PdfEdit.apply({ sources: sources.map((s) => s.bytes), pages, objects: list, assets: files, answers: await collectAnswers() });
    let bytes = await clean(result.bytes);

    const redacted = pages.map((p, i) => (objects.some((o) => o.type === 'redact' && o.pageId === p.id) ? i : -1)).filter((i) => i >= 0);
    if (redacted.length) {
      const pdf = await pdfjsLib.getDocument({ data: bytes.slice(), isEvalSupported: false, verbosity: 0 }).promise;
      const images = {};
      for (const i of redacted) {
        const page = await pdf.getPage(i + 1);
        const { width: w, height: h } = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: Math.min(200 / 72, Math.sqrt(25e6 / (w * h))) });
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(viewport.width);
        canvas.height = Math.round(viewport.height);
        await page.render({ canvasContext: canvas.getContext('2d'), viewport, intent: 'print' }).promise;
        const asset = await canvasAsset(canvas, 'jpg');
        URL.revokeObjectURL(asset.url);
        images[i] = { bytes: asset.bytes, w, h };
      }
      pdf.destroy();
      bytes = await PdfEdit.flatten(bytes, images);
    }
    return { bytes, covered: result.covered };
  }

  // Turns pages of a finished PDF into PNG files.
  async function toImages(bytes, indexes, onProgress) {
    const pdf = await pdfjsLib.getDocument({ data: bytes.slice(), isEvalSupported: false, verbosity: 0 }).promise;
    const out = [];
    try {
      for (const [n, i] of indexes.entries()) {
        onProgress(n + 1);
        const page = await pdf.getPage(i + 1);
        const { width: w, height: h } = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: Math.min(200 / 72, Math.sqrt(25e6 / (w * h))) });
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(viewport.width);
        canvas.height = Math.round(viewport.height);
        await page.render({ canvasContext: canvas.getContext('2d'), viewport, intent: 'print' }).promise;
        const asset = await canvasAsset(canvas, 'png');
        URL.revokeObjectURL(asset.url);
        out.push({ page: i + 1, bytes: asset.bytes });
      }
    } finally {
      pdf.destroy();
    }
    return out;
  }

  window.PdfEditor = {
    toImages, assistant,
    hasForm: () => hasForm,
    pageCount: () => pages.length,
    pageNumber: (id) => pages.findIndex((p) => p.id === id) + 1,
    currentPage: () => pages.findIndex((p) => p.id === currentId) + 1,
    open, close, save, chooseTool, arrange, insertPdf, addImage, isEdited, finishTyping: () => closeTyping(), applyFit,
    init(options) { ({ onChange, onSelect, notify } = options); },
  };
})();
