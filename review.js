/* Splits what the assistant did into separate changes, and rebuilds the document with only
   the accepted ones. Works on plain data: { pages, objects, settings, answers }. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PdfReview = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const byId = (list) => new Map(list.map((x) => [x.id, x]));
  const boxOf = (o) => ({ pageId: o.pageId, x: o.x, y: o.y, w: o.w, h: o.h, rot: o.rot || 0 });
  const NAMES = { text: 'Text', image: 'Picture', rect: 'Rectangle', ellipse: 'Ellipse', line: 'Line', arrow: 'Arrow', draw: 'Drawing', highlight: 'Highlight', redact: 'Redaction' };
  const PLACES = { 'top-left': 'top left', 'top-center': 'top center', 'top-right': 'top right', 'bottom-left': 'bottom left', 'bottom-center': 'bottom center', 'bottom-right': 'bottom right' };
  const num = (n) => String(Math.round(n * 10) / 10);

  // Puts the items of `extra` that are missing from `main` next to the neighbors they had.
  function merge(main, extra) {
    const out = [...main];
    const has = new Set(main.map((x) => x.id));
    extra.forEach((item, i) => {
      if (has.has(item.id)) return;
      let at = 0;
      for (let k = i - 1; k >= 0; k--) if (has.has(extra[k].id)) { at = out.findIndex((x) => x.id === extra[k].id) + 1; break; }
      out.splice(at, 0, item);
      has.add(item.id);
    });
    return out;
  }

  // What changed about the look of a text or shape, in words.
  function details(a, b) {
    const out = [];
    const flag = (key, on, off) => { if (Boolean(a[key]) !== Boolean(b[key])) out.push(b[key] ? on : off); };
    if (b.size && a.size !== b.size) out.push(`${num(a.size)} → ${num(b.size)} pt`);
    if (b.font && a.font !== b.font) out.push(b.font);
    flag('bold', 'Bold', 'Not bold');
    flag('italic', 'Italic', 'Not italic');
    if ((a.align || 'left') !== (b.align || 'left')) out.push(`Aligned ${b.align}`);
    if (a.opacity !== b.opacity) out.push(`${Math.round(b.opacity * 100)}% opacity`);
    if (b.type !== 'text' && a.strokeWidth !== b.strokeWidth) out.push('Line width');
    if (b.type !== 'text' && (num(a.w) !== num(b.w) || num(a.h) !== num(b.h))) out.push('Resized');
    return out;
  }
  const colorOf = (o) => (o.type === 'text' ? o.color : o.fill || o.stroke) || null;

  const editTitle = (a, b) => (b.type !== 'text' ? 'Change ' + (NAMES[b.type] || 'item').toLowerCase() : a.text !== b.text ? 'Change text' : 'Change style');

  function compareObjects(a, b) {
    const out = { before: '', after: '', details: details(a, b) };
    if (colorOf(a) !== colorOf(b)) out.colors = [colorOf(a), colorOf(b)];
    if (b.type === 'text') {
      if (a.text !== b.text) Object.assign(out, { before: a.text, after: b.text });
      else out.text = b.text;
    }
    if (!out.details.length && !out.colors && a.text === b.text) {
      out.details.push(b.type === 'text' && (!same(a.looks, b.looks) || !same(a.marks, b.marks)) ? 'Style of some words' : 'Moved');
    }
    return out;
  }

  /** The changes between two states, each one something a person can accept or reject.
      made:   erase id -> the text as it was in the PDF, for lines that were turned into objects
      behind: shape id -> erase ids of the lines redrawn on top of it
      about:  object id -> { title, text } for things with a better name than their type
      fields: form field name -> its box */
  function changes(before, after, { made = new Map(), behind = new Map(), about = new Map(), fields = new Map() } = {}) {
    const units = [];
    const owner = new Map(); // object id -> unit id
    const add = (unit) => { units.push({ before: '', after: '', details: [], boxes: [], pageId: null, ...unit }); return unit.id; };
    const [oldPages, newPages] = [byId(before.pages), byId(after.pages)];
    const [oldObjects, newObjects] = [byId(before.objects), byId(after.objects)];

    // A page that was added, deleted or turned is one change, with everything on it.
    const whole = new Map();
    for (const p of [...before.pages, ...after.pages]) {
      const [a, b] = [oldPages.get(p.id), newPages.get(p.id)];
      if (whole.has(p.id) || (a && b && a.rotate === b.rotate)) continue;
      const kind = !a ? 'page-added' : !b ? 'page-deleted' : 'page-rotated';
      const copied = !a && !b.blank && before.pages.find((x) => !x.blank && x.src === b.src && x.index === b.index);
      const changed = b ? after.objects.filter((o) => o.pageId === p.id && o.type !== 'erase' && (!a || made.has(o.from) || !oldObjects.has(o.id))).length : 0;
      whole.set(p.id, add({
        id: 'page:' + p.id, kind, pageId: p.id,
        title: !a ? (copied ? `Copy of page ${before.pages.indexOf(copied) + 1}` : 'Add a page') : !b ? `Delete page ${before.pages.indexOf(p) + 1}` : `Rotate page ${((b.rotate - a.rotate + 360) % 360)}°`,
        details: changed ? [`With ${changed} other ${changed === 1 ? 'change' : 'changes'} on it`] : [],
        boxes: b ? [{ pageId: p.id, page: true }] : [],
      }));
    }

    const textOf = new Map();
    for (const o of after.objects) if (o.from) textOf.set(o.from, o);

    for (const o of after.objects) {
      const old = oldObjects.get(o.id);
      if (whole.has(o.pageId)) { if (!old || !same(old, o)) owner.set(o.id, whole.get(o.pageId)); continue; }
      if (old) {
        if (!same(old, o)) owner.set(o.id, add({ id: o.id, kind: 'edit', pageId: o.pageId, title: editTitle(old, o), ...compareObjects(old, o), boxes: [boxOf(o)] }));
      } else if (o.type === 'erase') {
        const was = made.get(o.id);
        const now = textOf.get(o.id);
        if (!was || (now && same(was, now))) continue; // only drawn again, see compose()
        const unit = now ? { kind: 'edit', ...compareObjects(was, now), boxes: [boxOf(now)] } : { kind: 'delete', before: was.text, boxes: [boxOf(o)] };
        owner.set(o.id, add({ id: o.id, pageId: o.pageId, title: now ? editTitle(was, now) : 'Delete text', ...unit }));
        if (now) owner.set(now.id, o.id);
      } else if (!o.from || !made.has(o.from)) {
        const { title, text } = about.get(o.id) || {};
        const color = colorOf(o);
        owner.set(o.id, add({
          id: o.id, kind: 'add', pageId: o.pageId, boxes: [boxOf(o)],
          title: title || (behind.has(o.id) ? 'Background color' : o.type === 'text' ? 'Add text' : NAMES[o.type] || 'Add'),
          ...(o.type === 'text' ? { after: o.text } : { text, colors: color ? [null, color] : undefined }),
        }));
      }
    }
    for (const o of before.objects) {
      if (newObjects.has(o.id)) continue;
      if (whole.has(o.pageId)) { owner.set(o.id, whole.get(o.pageId)); continue; }
      owner.set(o.id, add({ id: o.id, kind: 'delete', pageId: o.pageId, title: 'Delete ' + (NAMES[o.type] || 'item').toLowerCase(), before: o.text || '', boxes: [boxOf(o)] }));
    }

    const order = (list, other) => list.filter((p) => other.has(p.id)).map((p) => p.id);
    if (!same(order(before.pages, newPages), order(after.pages, oldPages))) {
      const names = (list) => list.filter((p) => oldPages.has(p.id) && newPages.has(p.id)).map((p) => before.pages.findIndex((x) => x.id === p.id) + 1);
      const list = names(after.pages);
      add({ id: 'order', kind: 'order', title: 'Page order', after: list.slice(0, 12).join(', ') + (list.length > 12 ? '…' : '') });
    }

    const numbers = (s) => (s.on ? `${{ n: '1', page: 'Page 1', total: `1 of ${after.pages.length}` }[s.format] || 'On'}, ${PLACES[s.place] || s.place}` : 'None');
    const mark = (s) => (s.on && s.text.trim() ? s.text : 'None');
    for (const [key, title, say] of [['numbers', 'Page numbers', numbers], ['watermark', 'Watermark', mark]]) {
      const [a, b] = [before.settings[key], after.settings[key]];
      if (same(a, b) || (!a.on && !b.on)) continue;
      add({ id: key, kind: 'setting', title, ...(say(a) === say(b) ? { text: say(b), details: ['New look'] } : { before: say(a), after: say(b) }) });
    }
    const say = (v) => (v === true ? 'Checked' : v === false ? 'Not checked' : v === undefined || v === '' ? 'Empty' : String(v));
    for (const name of Object.keys(after.answers)) {
      if (same(before.answers[name], after.answers[name])) continue;
      const { was, ...box } = fields.get(name) || {};
      add({ id: 'field:' + name, kind: 'field', pageId: box.pageId || null, title: `Form: ${name}`, before: say(name in before.answers ? before.answers[name] : was), after: say(after.answers[name]), boxes: box.pageId ? [box] : [] });
    }

    // In reading order, with what concerns the whole document at the end.
    const at = (u) => {
      const i = after.pages.findIndex((p) => p.id === u.pageId);
      return u.pageId === null ? Infinity : i >= 0 ? i : before.pages.findIndex((p) => p.id === u.pageId);
    };
    const top = (u) => (u.boxes[0] && !u.boxes[0].page ? u.boxes[0].y : -1);
    const left = (u) => (u.boxes[0] && u.boxes[0].x) || 0;
    const rank = new Map(units.map((u) => [u, [at(u), top(u), left(u)]]));
    units.sort((a, b) => {
      const [x, y] = [rank.get(a), rank.get(b)];
      if (x[0] !== y[0]) return x[0] < y[0] ? -1 : 1;
      return Math.abs(x[1] - y[1]) > 3 ? x[1] - y[1] : x[2] - y[2];
    });
    return { units, owner, made, behind };
  }

  /** The document with only the accepted changes. `accepted` is a Set of change ids. */
  function compose(before, after, { owner, made, behind }, accepted) {
    const [oldPages, newPages] = [byId(before.pages), byId(after.pages)];
    const on = (id) => accepted.has('page:' + id);
    const allowed = (p) => (oldPages.has(p.id) && newPages.has(p.id)) || (oldPages.has(p.id) ? !on(p.id) : on(p.id));
    const version = (p) => {
      const [a, b] = [oldPages.get(p.id), newPages.get(p.id)];
      return a && b ? (a.rotate !== b.rotate && !on(p.id) ? a : b) : p;
    };
    const lists = [before.pages, after.pages].map((list) => list.filter(allowed).map(version));
    const pages = accepted.has('order') ? merge(lists[1], lists[0]) : merge(lists[0], lists[1]);
    if (!pages.length) throw new Error('A PDF needs at least one page.');

    const ok = (id) => !owner.has(id) || accepted.has(owner.get(id));
    // Lines under an accepted background stay drawn on top of it, even if their own change is rejected.
    const needed = new Set();
    for (const [shape, lines] of behind) if (ok(shape) && after.objects.some((o) => o.id === shape)) for (const id of lines) needed.add(id);
    const old = byId(before.objects);
    const changed = (id) => owner.has(id) && accepted.has(owner.get(id));
    const objects = [];
    for (const o of after.objects) {
      const line = o.type === 'erase' ? o.id : made.has(o.from) ? o.from : null;
      if (line && made.has(line) && !old.has(line)) {
        if (changed(line)) objects.push(o);
        else if (o.type === 'erase' && needed.has(line)) objects.push(o, made.get(line));
      } else if (ok(o.id)) objects.push(o);
      else if (old.has(o.id)) objects.push(old.get(o.id));
    }
    const now = byId(after.objects);
    const restored = before.objects.filter((o) => now.has(o.id) || !ok(o.id));
    const there = new Set(pages.map((p) => p.id));

    const answers = { ...after.answers };
    for (const name of Object.keys(answers)) {
      if (same(before.answers[name], answers[name]) || accepted.has('field:' + name)) continue;
      if (name in before.answers) answers[name] = before.answers[name]; else delete answers[name];
    }
    const settings = { ...after.settings };
    for (const key of ['numbers', 'watermark']) if (!accepted.has(key)) settings[key] = before.settings[key];
    return JSON.parse(JSON.stringify({ pages, objects: merge(objects, restored).filter((o) => there.has(o.pageId)), settings, answers }));
  }

  /** The words that differ between two texts: [{ text, kind: 'same' | 'del' | 'ins' }]. */
  function diff(before, after) {
    const [a, b] = [before, after].map((t) => t.match(/\s+|[^\s]+/g) || []);
    const replaced = [{ text: before, kind: 'del' }, { text: after, kind: 'ins' }].filter((p) => p.text);
    if (a.length * b.length > 40000) return replaced;
    const len = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1));
    for (let i = a.length - 1; i >= 0; i--) for (let k = b.length - 1; k >= 0; k--) len[i][k] = a[i] === b[k] ? len[i + 1][k + 1] + 1 : Math.max(len[i + 1][k], len[i][k + 1]);
    const out = [];
    const add = (text, kind) => { const last = out[out.length - 1]; if (last && last.kind === kind) last.text += text; else out.push({ text, kind }); };
    let [i, k] = [0, 0];
    while (i < a.length || k < b.length) {
      if (i < a.length && k < b.length && a[i] === b[k]) { add(a[i], 'same'); i++; k++; }
      else if (i < a.length && (k >= b.length || len[i + 1][k] >= len[i][k + 1])) add(a[i++], 'del');
      else add(b[k++], 'ins');
    }
    // When little is left of the old text, old and new side by side are easier to read.
    const kept = out.filter((p) => p.kind === 'same').reduce((n, p) => n + p.text.trim().length, 0);
    return kept * 3 < Math.max(before.length, after.length) || out.length > 12 ? replaced : out;
  }

  return { changes, compose, merge, diff };
});
