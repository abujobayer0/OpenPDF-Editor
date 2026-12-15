/*
 * Applies edits to a PDF: page order and rotation, pages from other files, and
 * objects placed on pages. No UI code in here.
 *
 * Objects use "display space": points, measured from the top-left corner of the
 * page as it appears on screen. Each has a box (x, y, w, h) and a clockwise
 * rotation in degrees around the middle of that box.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('pdf-lib'), require('./text-removal.js'));
  else root.PdfEdit = factory(root.PDFLib, root.PdfTextRemoval);
})(typeof self !== 'undefined' ? self : this, function (PDFLib, PdfTextRemoval) {
  'use strict';

  const { PDFDocument, PDFName, PDFDict, PDFArray, PDFRef, PDFPageTree, StandardFonts, degrees } = PDFLib;
  const P = PDFLib;
  const N = (name) => PDFName.of(name);

  const LINE_HEIGHT = 1.2;
  const ASCENT = 0.93; // where the baseline sits in the first line, as a share of the font size

  const FONTS = {
    Helvetica: ['Helvetica', 'HelveticaBold', 'HelveticaOblique', 'HelveticaBoldOblique'],
    Times: ['TimesRoman', 'TimesRomanBold', 'TimesRomanItalic', 'TimesRomanBoldItalic'],
    Courier: ['Courier', 'CourierBold', 'CourierOblique', 'CourierBoldOblique'],
  };

  // The built-in PDF fonts only cover Western European characters.
  const isBasicText = (text) => /^[\n\x20-\x7e\xa0-\xff€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ]*$/.test(text);

  /* ---------- geometry shared with the on-screen preview ---------- */

  // Smooth curve through freehand points, as [x1, y1, x2, y2, x, y] curve segments.
  function smoothStroke(points) {
    const [first] = points;
    if (points.length < 3) {
      const last = points[points.length - 1];
      return { start: first, curves: [[...first, ...last, ...last]] };
    }
    const curves = [];
    let from = first;
    for (let i = 1; i < points.length - 1; i++) {
      const c = points[i];
      const isLast = i === points.length - 2;
      const to = isLast ? points[i + 1] : [(c[0] + points[i + 1][0]) / 2, (c[1] + points[i + 1][1]) / 2];
      curves.push([
        from[0] + (c[0] - from[0]) * 2 / 3, from[1] + (c[1] - from[1]) * 2 / 3,
        to[0] + (c[0] - to[0]) * 2 / 3, to[1] + (c[1] - to[1]) * 2 / 3, ...to,
      ]);
      from = to;
    }
    return { start: first, curves };
  }

  function arrowHead([x1, y1], [x2, y2], width) {
    const length = Math.hypot(x2 - x1, y2 - y1) || 1;
    const size = Math.min(6 + width * 3, length);
    const ux = (x2 - x1) / length;
    const uy = (y2 - y1) / length;
    const bx = x2 - ux * size;
    const by = y2 - uy * size;
    const half = size * 0.45;
    return { tip: [x2, y2], left: [bx - uy * half, by + ux * half], right: [bx + uy * half, by - ux * half], base: [bx, by] };
  }

  /* ---------- pages ---------- */

  function pageBox(page) {
    const norm = ({ x, y, width, height }) => [Math.min(x, x + width), Math.min(y, y + height), Math.max(x, x + width), Math.max(y, y + height)];
    const m = norm(page.getMediaBox());
    const c = norm(page.getCropBox());
    const box = [Math.max(m[0], c[0]), Math.max(m[1], c[1]), Math.min(m[2], c[2]), Math.min(m[3], c[3])];
    return box[2] > box[0] && box[3] > box[1] ? box : m;
  }

  const turn = (angle) => ((Math.round(angle / 90) * 90) % 360 + 360) % 360;

  // Matrix from display space to PDF user space.
  function displayMatrix([x0, y0, x1, y1], rotation) {
    return {
      0: [1, 0, 0, -1, x0, y1],
      90: [0, 1, 1, 0, x0, y0],
      180: [-1, 0, 0, 1, x1, y0],
      270: [0, -1, -1, 0, x1, y1],
    }[rotation];
  }

  // Cuts links from a page to the rest of its document. Without this, copying one
  // page can silently bring along the content of other pages.
  function isolatePage(leaf) {
    leaf.delete(N('B'));
    const annots = leaf.lookup(N('Annots'));
    if (!(annots instanceof PDFArray)) return;
    for (let i = annots.size() - 1; i >= 0; i--) {
      const a = annots.lookup(i);
      if (!(a instanceof PDFDict)) continue;
      a.delete(N('Parent'));
      const action = a.lookup(N('A'));
      const isGoTo = action instanceof PDFDict && action.lookup(N('S')) === N('GoTo');
      if (a.has(N('Dest')) || isGoTo) annots.remove(i);
    }
  }

  function setPages(doc, pages) {
    const { context } = doc;
    const refs = new Set(pages.map((p) => p.ref));
    const dropped = doc.getPages().filter((p) => !refs.has(p.ref));
    const root = PDFPageTree.withContext(context);
    const rootRef = context.register(root);
    for (const page of pages) {
      // Pages can inherit these from the old tree, so pin them before moving.
      for (const key of ['Resources', 'MediaBox', 'CropBox', 'Rotate']) {
        const value = page.node.getInheritableAttribute(N(key));
        if (value) page.node.set(N(key), value);
      }
    }
    for (const page of pages) {
      page.node.set(N('Parent'), rootRef);
      root.Kids().push(page.ref);
    }
    root.set(N('Count'), context.obj(pages.length));
    doc.catalog.set(N('Pages'), rootRef);
    for (const page of dropped) erasePage(doc, page);
  }

  // Bookmarks and form data can still point at a removed page, so delete it outright.
  function erasePage(doc, page) {
    const annots = page.node.lookup(N('Annots'));
    const form = doc.catalog.lookup(N('AcroForm'));
    const unlist = (dict, key, ref) => {
      const list = dict instanceof PDFDict ? dict.lookup(N(key)) : null;
      if (!(list instanceof PDFArray)) return;
      for (let i = list.size() - 1; i >= 0; i--) if (list.get(i) === ref) list.remove(i);
    };
    if (annots instanceof PDFArray) {
      for (const ref of annots.asArray()) {
        if (!(ref instanceof PDFRef)) continue;
        const dict = doc.context.lookup(ref);
        if (dict instanceof PDFDict) {
          const parentRef = dict.get(N('Parent'));
          const parent = dict.lookup(N('Parent'));
          unlist(parent, 'Kids', ref);
          const kids = parent instanceof PDFDict ? parent.lookup(N('Kids')) : null;
          if (kids instanceof PDFArray && kids.size() === 0) {
            unlist(form, 'Fields', parentRef);
            unlist(parent.lookup(N('Parent')), 'Kids', parentRef);
            doc.context.delete(parentRef);
          }
        }
        unlist(form, 'Fields', ref);
        doc.context.delete(ref);
      }
    }
    doc.context.delete(page.ref);
  }

  /* ---------- apply ---------- */

  /**
   * sources: [Uint8Array], the first being the document itself
   * pages:   [{ id, src, index, rotate } | { id, blank: true, w, h, rotate }]
   * objects: [{ pageId, type, x, y, w, h, rot, ... }] in drawing order
   * assets:  { id: { bytes, type: 'png' | 'jpg' } }
   * answers: { fieldName: { value, picture } } form answers. value is text, a button's
   *          state name, or true/false. picture (PNG bytes) is how to show text the
   *          built-in fonts can't.
   * Returns { bytes, covered }. covered counts text edits where the old text could
   * only be painted over, not removed.
   */
  async function apply({ sources, pages, objects = [], assets = {}, answers = {} }) {
    const load = (bytes) => PDFDocument.load(bytes, { updateMetadata: false });
    const doc = await load(sources[0]);
    await fillForm(doc, answers);
    const originals = doc.getPages();
    const result = new Array(pages.length);
    const rounds = []; // rounds[n]: copies to make, with no page twice in one round
    const used = new Set();

    pages.forEach((p, i) => {
      if (p.blank) return;
      const key = p.src + ':' + p.index;
      if (p.src === 0 && !used.has(key)) result[i] = originals[p.index];
      else {
        let n = 0;
        while (rounds[n] && rounds[n].some((r) => r.key === key)) n++;
        (rounds[n] = rounds[n] || []).push({ key, i, p });
      }
      used.add(key);
    });

    const loaded = new Map();
    for (const round of rounds) {
      for (const src of new Set(round.map((r) => r.p.src))) {
        if (!loaded.has(src)) {
          const other = await load(sources[src]);
          other.getPages().forEach((page) => isolatePage(page.node));
          loaded.set(src, other);
        }
        const group = round.filter((r) => r.p.src === src);
        const copies = await doc.copyPages(loaded.get(src), group.map((r) => r.p.index));
        group.forEach((r, k) => { result[r.i] = copies[k]; });
      }
    }
    pages.forEach((p, i) => {
      if (!p.blank) return;
      result[i] = doc.addPage([p.w, p.h]);
    });

    const unchanged = result.length === originals.length && result.every((p, i) => p === originals[i]);
    if (!unchanged) setPages(doc, result);

    const fonts = new Map(); // id of an erased line -> the fonts it was drawn with
    const draw = createPainter(doc, assets, fonts);
    let covered = 0;
    for (let i = 0; i < pages.length; i++) {
      const page = result[i];
      const list = objects.filter((o) => o.pageId === pages[i].id);

      const erases = list.filter((o) => o.type === 'erase');
      if (erases.length) {
        const used = [];
        const done = await PdfTextRemoval.removeText(doc, page.node, erases.map((o) => o.target), used);
        erases.forEach((o, k) => fonts.set(o.id, used[k]));
        erases.forEach((o, k) => { if (!done[k] || o.patch) covered++; }); // a patch hides words that are part of a picture
        for (let k = erases.length - 1; k >= 0; k--) if (done[k] && !erases[k].patch) list.splice(list.indexOf(erases[k]), 1);
      }

      const rotation = turn(page.getRotation().angle + (pages[i].rotate || 0));
      if (pages[i].rotate) page.setRotation(degrees(rotation));
      if (list.length) await draw(page, displayMatrix(pageBox(page), rotation), list);
    }

    return { bytes: await save(doc), covered };
  }

  /**
   * A copy of one page without some of its text, for showing an edit on screen exactly
   * as it will be saved. Returns { bytes, index, done } with one done flag per target.
   */
  async function withoutText(source, index, targets) {
    let doc = await PDFDocument.load(source, { updateMetadata: false });
    // Optional layers are set up outside the page, so a page that may use them can't be taken out alone.
    if (!doc.catalog.has(N('OCProperties'))) {
      const single = await PDFDocument.create({ updateMetadata: false });
      isolatePage(doc.getPage(index).node);
      const [page] = await single.copyPages(doc, [index]);
      single.addPage(page);
      doc = single;
      index = 0;
    }
    const done = await PdfTextRemoval.removeText(doc, doc.getPage(index).node, targets);
    return { bytes: await save(doc), index, done };
  }

  // How far along its box each line of text starts. Boxes are 1 pt wider than their text.
  const ALIGN = { left: 0, center: 0.5, right: 1 };

  async function fillForm(doc, answers) {
    const names = Object.keys(answers);
    if (!names.length) return;
    const form = doc.getForm();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    for (const name of names) {
      const field = form.getFieldMaybe(name);
      if (!field) continue;
      const { value, picture } = answers[name];
      if (field instanceof P.PDFCheckBox) {
        if (value) field.check(); else field.uncheck();
      } else if (field instanceof P.PDFRadioGroup) {
        field.acroField.setValue(N(value || 'Off'));
      } else if (field instanceof P.PDFDropdown || field instanceof P.PDFOptionList) {
        if (value) field.select(value); else field.clear();
        if (isBasicText(value || '')) field.defaultUpdateAppearances(font);
      } else if (field instanceof P.PDFTextField) {
        if (field.isRichFormatted()) field.disableRichFormatting();
        if (!picture) {
          field.setText(value || undefined);
          field.defaultUpdateAppearances(font);
          continue;
        }
        field.acroField.setValue(P.PDFHexString.fromText(value));
        const image = await doc.embedPng(picture);
        for (const widget of field.acroField.getWidgets()) {
          const { width, height } = widget.getRectangle();
          // Redraw the field's own background and border behind the picture.
          const style = widget.getAppearanceCharacteristics();
          const color = (list, op) => (list && [1, 3, 4].includes(list.length) ? `${list.join(' ')} ${{ 1: 'g', 3: 'rg', 4: 'k' }[list.length][op]()} ` : '');
          const fill = color(style && style.getBackgroundColor(), 'toLowerCase');
          const line = color(style && style.getBorderColor(), 'toUpperCase');
          const frame = (fill && `${fill}0 0 ${width} ${height} re f `) + (line && `${line}1 w .5 .5 ${width - 1} ${height - 1} re S `);
          const look = doc.context.stream(`q ${frame}Q q ${width} 0 0 ${height} 0 0 cm /Im Do Q`, {
            Type: 'XObject', Subtype: 'Form', BBox: [0, 0, width, height], Resources: { XObject: { Im: image.ref } },
          });
          widget.setNormalAppearance(doc.context.register(look));
        }
      }
    }
  }

  // Turns "1-3, 5" into [0, 1, 2, 4]. Returns null if it isn't valid.
  function parsePages(text, total) {
    const found = new Set();
    for (const part of text.split(',')) {
      if (!part.trim()) continue;
      const m = /^\s*(\d+)\s*(?:[-–]\s*(\d+)\s*)?$/.exec(part);
      if (!m) return null;
      const from = +m[1];
      const to = m[2] ? +m[2] : from;
      if (from < 1 || to > total || from > to) return null;
      for (let n = from; n <= to; n++) found.add(n - 1);
    }
    return found.size ? [...found].sort((a, b) => a - b) : null;
  }

  const save = (doc) => doc.save({ addDefaultPage: false, updateFieldAppearances: false });

  /**
   * Replaces whole pages with pictures of themselves, which is what makes redaction
   * permanent. images: { pageIndex: { bytes (JPEG), w, h } }
   */
  async function flatten(bytes, images) {
    const doc = await PDFDocument.load(bytes, { updateMetadata: false });
    const pages = doc.getPages().slice();
    for (const [index, { bytes: jpg, w, h }] of Object.entries(images)) {
      const page = doc.addPage([w, h]);
      page.drawImage(await doc.embedJpg(jpg), { x: 0, y: 0, width: w, height: h });
      pages[index] = page;
    }
    setPages(doc, pages);
    // The accessibility tree can repeat the text that was just redacted.
    for (const key of ['StructTreeRoot', 'MarkInfo']) doc.catalog.delete(N(key));
    return save(doc);
  }

  /* ---------- drawing ---------- */

  const raw = (op, arg) => P.PDFOperator.of(op, [arg]);
  const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.substr(i, 2), 16) / 255);

  function createPainter(doc, assets, originals = new Map()) {
    const fonts = new Map();
    const images = new Map();
    const states = new Map();
    let counter = 0;

    const cached = async (map, key, make) => {
      if (!map.has(key)) map.set(key, await make());
      return map.get(key);
    };

    const getFont = (o) => {
      const name = (FONTS[o.font] || FONTS.Helvetica)[(o.bold ? 1 : 0) + (o.italic ? 2 : 0)];
      return cached(fonts, name, () => doc.embedFont(StandardFonts[name]));
    };
    const getImage = (id) => cached(images, id, () => {
      const { bytes, type } = assets[id];
      return type === 'jpg' ? doc.embedJpg(bytes) : doc.embedPng(bytes);
    });

    return async function draw(page, matrix, objects) {
      const { node } = page;
      const ops = [P.pushGraphicsState(), P.concatTransformationMatrix(...matrix)];
      const tag = () => N('PdfEd' + doc.context.largestObjectNumber + 'x' + counter++);

      for (const o of objects) {
        const a = (o.rot || 0) * Math.PI / 180;
        const [cos, sin] = [Math.cos(a), Math.sin(a)];
        const { w, h } = o;
        ops.push(P.pushGraphicsState(),
          P.concatTransformationMatrix(cos, sin, -sin, cos,
            o.x + w / 2 - (cos * w / 2 - sin * h / 2), o.y + h / 2 - (sin * w / 2 + cos * h / 2)));

        const opacity = o.opacity === undefined ? 1 : o.opacity;
        const blend = o.type === 'highlight' ? 'Multiply' : 'Normal';
        if (opacity < 1 || blend !== 'Normal') {
          const ref = await cached(states, opacity + blend, () => doc.context.register(
            doc.context.obj({ Type: 'ExtGState', ca: opacity, CA: opacity, BM: blend })));
          const name = tag();
          node.setExtGState(name, ref);
          ops.push(P.setGraphicsState(name));
        }

        if (o.type === 'text' && !o.image && o.pieces) {
          ops.push(P.beginText(), ...[['Tc', '0'], ['Tw', '0'], ['Tz', '100'], ['Tr', '0'], ['Ts', '0']].map(([op, arg]) => raw(op, arg)));
          const placed = new Map(); // one name per font
          const nameOf = (ref) => {
            if (!placed.has(ref)) { placed.set(ref, tag()); node.setFontDictionary(placed.get(ref), ref); }
            return placed.get(ref);
          };
          for (const p of o.pieces) {
            const used = p.codes && originals.get(o.from);
            const original = used && used.reduce((best, u) => (Math.abs(u.along - p.along) < Math.abs(best.along - p.along) ? u : best));
            ops.push(P.setFillingRgbColor(...rgb(p.color)));
            if (original && original.ref) {
              // The PDF's own font, with each character placed exactly.
              ops.push(P.setFontAndSize(nameOf(original.ref), o.size), P.setTextMatrix(p.sx, 0, 0, -1, p.x, p.y));
              const hex = (code) => `<${code.toString(16).padStart(original.size * 2, '0')}>`;
              const parts = p.codes.map(({ code, at, w: wide }, i) => {
                const next = p.codes[i + 1];
                const gap = next ? (at + wide - next.at) / o.size * 1000 : 0;
                return hex(code) + (Math.abs(gap) > 0.01 ? ' ' + gap.toFixed(3) : '');
              });
              ops.push(raw('TJ', `[${parts.join(' ')}]`));
            } else {
              const font = await getFont(p);
              const sx = p.codes ? p.width / (font.widthOfTextAtSize(p.text, o.size) || 1) : p.sx;
              ops.push(P.setFontAndSize(nameOf(font.ref), o.size), P.setTextMatrix(sx, 0, 0, -1, p.x, p.y), P.showText(font.encodeText(p.text)));
            }
          }
          ops.push(P.endText());
        } else if (o.type === 'text' && !o.image) {
          const font = await getFont(o);
          const name = tag();
          node.setFontDictionary(name, font.ref);
          ops.push(P.beginText(), P.setFillingRgbColor(...rgb(o.color)), P.setFontAndSize(name, o.size));
          const indent = (line) => (ALIGN[o.align] ? (w - 1 - font.widthOfTextAtSize(line, o.size)) * ALIGN[o.align] : 0);
          o.text.split('\n').forEach((line, i) => {
            if (!line) return;
            ops.push(P.setTextMatrix(1, 0, 0, -1, indent(line), (i * LINE_HEIGHT + ASCENT) * o.size), P.showText(font.encodeText(line)));
          });
          ops.push(P.endText());
        } else if (o.type === 'image' || o.type === 'text') {
          const image = await getImage(o.image);
          const name = tag();
          node.setXObject(name, image.ref);
          ops.push(P.concatTransformationMatrix(w, 0, 0, -h, 0, h), P.drawObject(name));
        } else shape(ops, o);

        ops.push(P.popGraphicsState());
      }
      ops.push(P.popGraphicsState());
      page.pushOperators(...ops);
    };
  }

  function shape(ops, o) {
    const { w, h } = o;
    const paint = () => {
      if (o.fill) ops.push(P.setFillingRgbColor(...rgb(o.fill)));
      if (o.stroke && o.strokeWidth) ops.push(P.setStrokingRgbColor(...rgb(o.stroke)), P.setLineWidth(o.strokeWidth));
    };
    const finish = () => {
      const stroked = o.stroke && o.strokeWidth;
      if (o.fill && stroked) ops.push(P.fillAndStroke());
      else if (o.fill) ops.push(P.fill());
      else if (stroked) ops.push(P.stroke());
      else ops.push(P.endPath());
    };
    const at = ([x, y]) => [x * w, y * h]; // points are stored as shares of the box

    paint();
    if (o.type === 'ellipse') {
      const k = 0.5523;
      const [rx, ry] = [w / 2, h / 2];
      ops.push(P.moveTo(w, ry),
        P.appendBezierCurve(w, ry + ry * k, rx + rx * k, h, rx, h),
        P.appendBezierCurve(rx - rx * k, h, 0, ry + ry * k, 0, ry),
        P.appendBezierCurve(0, ry - ry * k, rx - rx * k, 0, rx, 0),
        P.appendBezierCurve(rx + rx * k, 0, w, ry - ry * k, w, ry), P.closePath());
      finish();
    } else if (o.type === 'line' || o.type === 'arrow') {
      const [from, to] = o.points.map(at);
      let end = to;
      let head = null;
      if (o.type === 'arrow') { head = arrowHead(from, to, o.strokeWidth); end = head.base; }
      ops.push(P.setLineCap(o.type === 'arrow' ? 0 : 1), P.moveTo(...from), P.lineTo(...end), P.stroke());
      if (head) {
        ops.push(P.setFillingRgbColor(...rgb(o.stroke)), P.moveTo(...head.tip), P.lineTo(...head.left),
          P.lineTo(...head.right), P.closePath(), P.fill());
      }
    } else if (o.type === 'draw') {
      ops.push(P.setLineCap(1), P.setLineJoin(1));
      for (const stroke of o.strokes) {
        const { start, curves } = smoothStroke(stroke.map(at));
        ops.push(P.moveTo(...start), ...curves.map((c) => P.appendBezierCurve(...c)));
      }
      ops.push(P.stroke());
    } else { // rect, highlight, redact, erase
      ops.push(P.moveTo(0, 0), P.lineTo(w, 0), P.lineTo(w, h), P.lineTo(0, h), P.closePath());
      finish();
    }
  }

  // Takes the items with these ids out and puts them back together, in their order,
  // with `to` of the other items before them.
  function moveItems(list, ids, to) {
    const rest = list.filter((x) => !ids.has(x.id));
    rest.splice(Math.max(0, Math.min(rest.length, to)), 0, ...list.filter((x) => ids.has(x.id)));
    return rest;
  }

  return { apply, withoutText, moveItems, ALIGN, flatten, parsePages, smoothStroke, arrowHead, isBasicText, displayMatrix, LINE_HEIGHT, ASCENT };
});
