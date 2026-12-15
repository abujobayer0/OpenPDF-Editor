/*
 * Works out which pieces of text on a page belong together as one editable line.
 * In tables every cell is its own line, found from column gaps and the drawn borders.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PdfLines = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const clean = (s) => s.replace(/[\u0000-\u0008\u000e-\u001f\u007f]/g, ''); // unmapped characters
  const mul = (m, n) => [
    m[0] * n[0] + m[1] * n[2], m[0] * n[1] + m[1] * n[3],
    m[2] * n[0] + m[3] * n[2], m[2] * n[1] + m[3] * n[3],
    m[4] * n[0] + m[5] * n[2] + n[4], m[4] * n[1] + m[5] * n[3] + n[5],
  ];

  /**
   * Reads a pdf.js operator list. Returns the straight edges drawn on the page, as
   * [x1, y1, x2, y2] in PDF units, and every visible character with its position,
   * color, font and spacing.
   */
  function readDrawing({ fnArray, argsArray }, OPS) {
    const edges = [];
    const glyphs = [];
    const painted = new Set([OPS.stroke, OPS.closeStroke, OPS.fill, OPS.eoFill, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke]);
    let state = { m: [1, 0, 0, 1, 0, 0], fill: [0, 0, 0], alpha: 1, group: 1, font: '', size: 0, tc: 0, tw: 0, th: 1, lead: 0, rise: 0, mode: 0 };
    let tm = [1, 0, 0, 1, 0, 0];
    let tlm = tm;
    const move = (x, y) => { tm = tlm = mul([1, 0, 0, 1, x, y], tlm); };
    const show = (list) => {
      const { size, tc, tw, th } = state;
      for (const g of list) {
        if (typeof g === 'number') { tm = mul([1, 0, 0, 1, -g / 1000 * size * th, 0], tm); continue; }
        if (!g) continue;
        const at = mul([1, 0, 0, 1, 0, state.rise], mul(tm, state.m));
        glyphs.push({
          x: at[4], y: at[5], text: clean(g.unicode || '').normalize('NFKC'), code: g.originalCharCode, char: g.fontChar, w: g.width, known: g.isInFont !== false,
          color: state.fill, alpha: state.alpha * state.group, font: state.font, hidden: state.mode === 3 || state.mode === 7,
          tracking: size ? tc / Math.abs(size) : 0, stretch: th,
        });
        tm = mul([1, 0, 0, 1, (g.width / 1000 * size + tc + (g.isSpace ? tw : 0)) * th, 0], tm);
        const next = mul(tm, state.m);
        glyphs[glyphs.length - 1].advance = Math.hypot(next[4] - at[4], next[5] - at[5]);
      }
    };
    const stack = [];
    let path = [];
    const add = (x1, y1, x2, y2) => {
      const at = (x, y) => [x * state.m[0] + y * state.m[2] + state.m[4], x * state.m[1] + y * state.m[3] + state.m[5]];
      path.push([...at(x1, y1), ...at(x2, y2)]);
    };
    fnArray.forEach((fn, i) => {
      const args = argsArray[i];
      if (fn === OPS.save) stack.push({ ...state });
      else if (fn === OPS.restore) state = stack.pop() || state;
      else if (fn === OPS.transform) state.m = mul(args, state.m);
      else if (fn === OPS.paintFormXObjectBegin) {
        stack.push({ ...state });
        if (args && args[0]) state.m = mul(args[0], state.m);
      } else if (fn === OPS.paintFormXObjectEnd) state = stack.pop() || state;
      else if (fn === OPS.beginGroup) { // a see-through group: its opacity applies to everything in it
        stack.push({ ...state });
        state = { ...state, group: state.group * state.alpha, alpha: 1 };
      } else if (fn === OPS.endGroup) state = stack.pop() || state;
      else if (fn === OPS.setFillRGBColor) state.fill = Array.from(args);
      else if (fn === OPS.setFillColorN) state.fill = null; // a pattern or gradient
      else if (fn === OPS.setGState) { for (const [key, value] of args[0]) if (key === 'ca') state.alpha = value; else if (key === 'Font') [state.font, state.size] = value; }
      else if (fn === OPS.beginText) tm = tlm = [1, 0, 0, 1, 0, 0];
      else if (fn === OPS.setFont) [state.font, state.size] = args;
      else if (fn === OPS.setCharSpacing) state.tc = args[0];
      else if (fn === OPS.setWordSpacing) state.tw = args[0];
      else if (fn === OPS.setHScale) state.th = args[0] / 100;
      else if (fn === OPS.setLeading) state.lead = -args[0];
      else if (fn === OPS.setTextRise) state.rise = args[0];
      else if (fn === OPS.setTextRenderingMode) state.mode = args[0];
      else if (fn === OPS.setTextMatrix) tm = tlm = Array.from(args);
      else if (fn === OPS.moveText) move(args[0], args[1]);
      else if (fn === OPS.setLeadingMoveText) { state.lead = args[1]; move(args[0], args[1]); }
      else if (fn === OPS.nextLine) move(0, state.lead);
      else if (fn === OPS.showText) show(args[0]);
      else if (fn === OPS.constructPath) {
        const [ops, c] = args;
        let k = 0;
        let start = [0, 0];
        let at = [0, 0];
        const line = (to) => { add(...at, ...to); at = to; };
        for (const op of ops) {
          if (op === OPS.rectangle) {
            const [x, y, w, h] = [c[k], c[k + 1], c[k + 2], c[k + 3]];
            k += 4;
            start = at = [x, y];
            line([x + w, y]); line([x + w, y + h]); line([x, y + h]); line([x, y]);
          } else if (op === OPS.moveTo) { start = at = [c[k], c[k + 1]]; k += 2; }
          else if (op === OPS.lineTo) { line([c[k], c[k + 1]]); k += 2; }
          else if (op === OPS.curveTo) { at = [c[k + 4], c[k + 5]]; k += 6; }
          else if (op === OPS.curveTo2 || op === OPS.curveTo3) { at = [c[k + 2], c[k + 3]]; k += 4; }
          else if (op === OPS.closePath) line(start);
        }
      } else if (painted.has(fn)) { edges.push(...path); path = []; }
      else if (fn === OPS.endPath) path = [];
    });
    return { edges, glyphs };
  }

  /**
   * items and styles come from pdf.js getTextContent(). widthOf(text) gives a text's
   * width in any unit, and is used to place splits inside one item. glyphs, from
   * readDrawing(), shows where real spaces were typed.
   * Returns [{ x, y, ux, uy, length, size, text, font, align }], where (x, y) is the
   * start of the baseline and (ux, uy) its direction.
   */
  function groupLines(items, styles = {}, edges = [], widthOf = (s) => s.length, glyphs = []) {
    const typed = glyphs.filter((g) => g.advance && !g.text.trim());
    // True if the gap after a run is a single typed space, however wide the font makes it.
    // Several spaces in a row are how reports line up their columns.
    const isSpace = (r, gap) => {
      const found = typed.map((g) => ({ advance: g.advance, along: (g.x - r.x) * r.ux + (g.y - r.y) * r.uy - r.length, across: Math.abs((g.x - r.x) * -r.uy + (g.y - r.y) * r.ux) }))
        .filter((g) => g.across < r.size * 0.2 && g.along > -r.size * 0.3 && g.along < gap);
      return found.length === 1 && found[0].along + found[0].advance > gap - r.size * 0.15;
    };
    // Where borders cross this baseline, as distances along it. Short marks, such as
    // the sides of an underline or a highlighter stripe, aren't cell borders.
    const crossings = (r) => {
      const found = [];
      for (const [x1, y1, x2, y2] of edges) {
        const along = (x, y) => (x - r.x) * r.ux + (y - r.y) * r.uy;
        const up = (x, y) => (x - r.x) * -r.uy + (y - r.y) * r.ux;
        const [a, b] = [along(x1, y1), along(x2, y2)];
        const [c, d] = [up(x1, y1), up(x2, y2)];
        if (Math.abs(a - b) > 0.5 || Math.abs(c - d) < r.size * 1.25) continue;
        if (Math.min(c, d) <= r.size * 0.1 && Math.max(c, d) >= r.size * 0.5) found.push((a + b) / 2);
      }
      return found.sort((a, b) => a - b);
    };

    const runs = [];
    for (const raw of items) {
      const item = { ...raw, str: clean(raw.str || '') };
      // pdf.js reports the empty space between columns as a very wide space. It's not text.
      if (!item.str || !item.str.trim()) { if (runs.length) runs[runs.length - 1].spaced = true; continue; }
      const t = item.transform;
      const size = Math.hypot(t[2], t[3]);
      const reach = Math.hypot(t[0], t[1]);
      if (!size || !reach || (styles[item.fontName] || {}).vertical) { runs.push(null); continue; }
      const run = { x: t[4], y: t[5], ux: t[0] / reach, uy: t[1] / reach, length: item.width, size, text: item.str, font: item.fontName };
      run.walls = crossings(run);

      // One item can hold several narrow cells: split it at spaces that a border passes through.
      const inside = run.walls.filter((w) => w > size * 0.2 && w < run.length - size * 0.2);
      const total = widthOf(run.text) || 1;
      const spaces = [...run.text.matchAll(/\s+/g)].map((s) => ({
        from: widthOf(run.text.slice(0, s.index)) / total * run.length,
        to: widthOf(run.text.slice(0, s.index + s[0].length)) / total * run.length,
        start: s.index, end: s.index + s[0].length,
      }));
      let from = 0;
      let x = 0;
      const piece = (end, stop) => {
        if (run.text.slice(from, end).trim()) {
          runs.push({ ...run, x: run.x + run.ux * x, y: run.y + run.uy * x, length: stop - x, text: run.text.slice(from, end), walls: run.walls.map((w) => w - x) });
        }
      };
      for (const wall of inside) {
        const s = spaces.find((g) => g.start >= from && wall > g.from - size * 0.3 && wall < g.to + size * 0.3);
        if (!s) continue;
        piece(s.start, s.from);
        runs[runs.length - 1].split = true;
        from = s.end;
        x = s.to;
      }
      piece(run.text.length, run.length);
    }

    // Some PDFs space letters out by placing each one. This is the usual extra gap.
    const spreadOf = (r) => {
      const drawn = drawnIn(r, glyphs).filter((g) => g.text.trim());
      const gaps = drawn.slice(1).map((g, i) => g.along - drawn[i].along - drawn[i].advance).sort((a, b) => a - b);
      const usual = gaps.length > 1 ? gaps[Math.floor((gaps.length - 1) / 2)] : 0;
      return usual > r.size * 0.05 && usual < r.size * 1.5 ? usual : 0;
    };
    const join = (list) => {
      for (const r of list) if (r) r.spread = spreadOf(r);
      const lines = [];
      let last = null;
      for (const r of list) {
        if (!r) { last = null; continue; }
        if (last && !last.split) {
          const dx = r.x - last.x;
          const dy = r.y - last.y;
          const gap = dx * r.ux + dy * r.uy - last.length;
          const across = Math.abs(dx * -r.uy + dy * r.ux);
          const same = Math.abs(r.ux - last.ux) < 0.01 && Math.abs(r.uy - last.uy) < 0.01 && Math.abs(r.size - last.size) < r.size * 0.1;
          const end = last.length;
          const wall = last.walls.some((w) => w > end - r.size * 0.1 && w < end + gap + r.size * 0.1);
          if (same && across < r.size * 0.2 && gap > -r.size * 0.4 && (gap < r.size * 0.6 + Math.min(last.spread, r.spread) * 2 || (gap < r.size * 2 && isSpace(last, gap))) && !(wall && gap > r.size * 0.1)) {
            if (gap > r.size * 0.15 && !/\s$/.test(last.text) && !/^\s/.test(r.text)) last.text += ' ';
            last.text += r.text;
            last.length += gap + r.length;
            last.split = r.split;
            continue;
          }
        }
        last = r;
        lines.push(r);
      }
      return lines;
    };
    // The second pass joins words whose letters were placed one at a time: only whole
    // words show how far apart the letters are.
    // Shadows and fake bold draw the same words twice. Keep the copy on top.
    const lines = join(join(runs)).filter((l, i, all) => !all.some((o, k) => k > i && o.text.trim() === l.text.trim()
      && Math.hypot(o.x - l.x, o.y - l.y) < l.size * 0.25 && Math.abs(o.length - l.length) < l.size * 0.25));
    for (const l of lines) l.spread = spreadOf(l);
    for (const l of lines) { l.text = spacedText(l, glyphs); l.align = alignmentOf(l, lines); }
    return lines.map((l) => {
      const { x, y, ux, uy, length, size, text, font, align, spread } = l;
      // How far the text may reach before it runs into a border or its neighbors.
      let before = Math.max(...l.walls.filter((w) => w <= size * 0.1).map((w) => w + size * 0.1), -Infinity);
      let after = Math.min(...l.walls.filter((w) => w >= length - size * 0.1).map((w) => w - size * 0.1), Infinity);
      for (const o of lines) {
        if (o === l || Math.abs(o.ux - ux) > 0.01 || Math.abs(o.uy - uy) > 0.01) continue;
        if (Math.abs((o.x - x) * -uy + (o.y - y) * ux) > size * 0.6) continue;
        const start = (o.x - x) * ux + (o.y - y) * uy;
        if (start > length * 0.5) after = Math.min(after, start - size * 0.3);
        else if (start + o.length < length * 0.5) before = Math.max(before, start + o.length + size * 0.3);
      }
      return { x, y, ux, uy, length, size, text, font, align, spread, before: Math.min(before, 0), after: Math.max(after, length) };
    });
  }

  // The characters drawn along a line, in order.
  function drawnIn(line, glyphs) {
    const found = [];
    for (const g of glyphs) {
      const along = (g.x - line.x) * line.ux + (g.y - line.y) * line.uy;
      const across = Math.abs((g.x - line.x) * -line.uy + (g.y - line.y) * line.ux);
      if (across < line.size * 0.25 && along > -line.size * 0.1 && along < line.length - line.size * 0.05) found.push({ ...g, along });
    }
    return found.sort((a, b) => a.along - b.along);
  }

  // pdf.js takes the gaps in letter-spaced text for spaces. This puts spaces only where
  // one was typed, or where there's a gap beyond the normal letter spacing.
  function spacedText(line, glyphs) {
    let text = '';
    let end = null;
    let space = false;
    for (const g of drawnIn(line, glyphs)) {
      if (!g.text.trim()) { space = true; end = g.along + g.advance; continue; }
      if (text && (space || g.along - end > line.size * 0.15 + (line.spread || 0))) text += ' ';
      text += g.text;
      end = g.along + g.advance;
      space = false;
    }
    const letters = (s) => s.normalize('NFKC').replace(/\s/g, '');
    return text && letters(text) === letters(line.text) ? text : line.text;
  }

  /**
   * Matches a line's text with the characters drawn there. Returns the looks used in
   * it and, for each character of the text, which look it has. Null if they don't match.
   */
  function looksOf(line, glyphs) {
    const found = drawnIn(line, glyphs).filter((g) => g.text.trim());
    if (!found.length) return null;
    const looks = [];
    const keys = new Map();
    const lookOf = (g) => {
      const key = [g.font, g.color, g.alpha, g.hidden, g.tracking.toFixed(4), g.stretch.toFixed(3)].join();
      if (!keys.has(key)) {
        keys.set(key, looks.length);
        looks.push({ font: g.font, color: g.color, alpha: g.alpha, hidden: g.hidden, tracking: g.tracking, stretch: g.stretch, along: g.along });
      }
      return keys.get(key);
    };
    const drawn = found.flatMap((g) => [...g.text.replace(/\s/g, '')].map((c) => ({ c, g })));
    const marks = [];
    let i = 0;
    let exact = true;
    for (const c of line.text.normalize('NFKC') === line.text ? line.text : '') {
      let mark = marks.length ? marks[marks.length - 1] : 0;
      if (c.trim()) {
        if (!drawn[i] || drawn[i].c !== c) { exact = false; break; }
        mark = lookOf(drawn[i++].g);
      }
      for (let k = 0; k < c.length; k++) marks.push(mark);
    }
    if (exact && i === drawn.length && marks.length === line.text.length) return { looks, marks };
    looks.length = 0;
    keys.clear();
    lookOf(found[0]);
    return { looks, marks: Array(line.text.length).fill(0) };
  }

  // Numbers usually line up on the right, so look at how the rest of the column lines up.
  function alignmentOf(l, lines) {
    let left = 0;
    let center = 0;
    let right = 0;
    for (const o of lines) {
      if (o === l || Math.abs(o.ux - l.ux) > 0.01 || Math.abs(o.uy - l.uy) > 0.01) continue;
      const start = (o.x - l.x) * l.ux + (o.y - l.y) * l.uy;
      const apart = Math.abs((o.x - l.x) * -l.uy + (o.y - l.y) * l.ux);
      if (apart < l.size * 0.5 || apart > l.size * 12 || Math.abs(o.length - l.length) < l.size * 0.25) continue;
      const near = (d) => Math.abs(d) < Math.max(0.6, l.size * 0.06);
      if (near(start)) left++;
      else if (near(start + o.length - l.length)) right++;
      else if (near(start + o.length / 2 - l.length / 2)) center++;
    }
    if (left || right || center) return right > left && right >= center ? 'right' : center > left ? 'center' : 'left';
    // Nothing to compare with, so use the space inside the cell.
    const before = Math.max(...l.walls.filter((w) => w <= l.size * 0.1), -Infinity);
    const after = Math.min(...l.walls.filter((w) => w >= l.length - l.size * 0.1), Infinity);
    if (!Number.isFinite(before) && !Number.isFinite(after)) {
      // Not in a table: compare with the margins that the rest of the page keeps to.
      const level = lines.filter((o) => Math.abs(o.ux - l.ux) < 0.01 && Math.abs(o.uy - l.uy) < 0.01);
      const starts = level.map((o) => (o.x - l.x) * l.ux + (o.y - l.y) * l.uy);
      const a = -Math.min(...starts);
      const b = Math.max(...starts.map((s, i) => s + level[i].length)) - l.length;
      if (a > l.size * 2 && b > l.size * 2 && Math.abs(a - b) < l.size * 0.3) return 'center';
      return a > (a + l.length + b) / 2 && b < l.size * 0.06 ? 'right' : 'left';
    }
    if (!Number.isFinite(before) || !Number.isFinite(after)) return 'left';
    const [a, b] = [-before, after - l.length];
    if (a > l.size * 0.8 && Math.abs(a - b) < l.size * 0.15) return 'center';
    return b < l.size * 1.2 && a > b + l.size * 0.8 ? 'right' : 'left';
  }

  return { readDrawing, groupLines, looksOf };
});
