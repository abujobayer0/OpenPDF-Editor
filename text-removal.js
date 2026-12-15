/*
 * Removes existing text from a PDF page by editing its drawing instructions.
 *
 * It walks the page's content stream, works out where every character lands, and
 * takes out the ones inside the target areas. Each removed character is replaced
 * by an equal gap, so the rest of the page stays exactly where it was.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('pdf-lib'));
  else root.PdfTextRemoval = factory(root.PDFLib);
})(typeof self !== 'undefined' ? self : this, function (PDFLib) {
  'use strict';

  const { PDFDocument, PDFName, PDFDict, PDFArray, PDFNumber, PDFRawStream, PDFStream, StandardFonts, decodePDFRawStream } = PDFLib;
  const N = (name) => PDFName.of(name);

  /* ---------- tokenizer ---------- */

  const WS = new Set([0, 9, 10, 12, 13, 32]);
  const DELIM = new Set([...'()<>[]{}/%'].map((c) => c.charCodeAt(0)));
  const isRegular = (c) => !WS.has(c) && !DELIM.has(c);

  // Yields { op, args, start, end }. Byte offsets let untouched parts be copied verbatim.
  function* operations(b) {
    let i = 0;
    let args = [];
    let start = -1;

    function skip() {
      while (i < b.length) {
        if (WS.has(b[i])) i++;
        else if (b[i] === 37) while (i < b.length && b[i] !== 10 && b[i] !== 13) i++;
        else break;
      }
    }

    function literal() {
      const out = [];
      let depth = 1;
      i++;
      while (i < b.length) {
        let c = b[i++];
        if (c === 92) {
          c = b[i++];
          const simple = { 110: 10, 114: 13, 116: 9, 98: 8, 102: 12 }[c];
          if (simple !== undefined) out.push(simple);
          else if (c >= 48 && c <= 55) {
            let v = c - 48;
            for (let k = 0; k < 2 && b[i] >= 48 && b[i] <= 55; k++) v = v * 8 + b[i++] - 48;
            out.push(v & 255);
          } else if (c === 13) { if (b[i] === 10) i++; } else if (c !== 10) out.push(c);
        } else if (c === 40) { depth++; out.push(c); } else if (c === 41) {
          if (--depth === 0) break;
          out.push(c);
        } else out.push(c);
      }
      return { str: out };
    }

    function hex() {
      let digits = '';
      i++;
      while (i < b.length && b[i] !== 62) {
        const c = String.fromCharCode(b[i++]);
        if (/[0-9a-f]/i.test(c)) digits += c;
      }
      i++;
      if (digits.length % 2) digits += '0';
      const out = [];
      for (let k = 0; k < digits.length; k += 2) out.push(parseInt(digits.substr(k, 2), 16));
      return { str: out };
    }

    function value() {
      skip();
      const c = b[i];
      if (c === 40) return literal();
      if (c === 60 && b[i + 1] !== 60) return hex();
      if (c === 60 || c === 91) {
        const isDict = c === 60;
        const items = [];
        i += isDict ? 2 : 1;
        for (;;) {
          skip();
          if (i >= b.length) break;
          if (isDict ? b[i] === 62 : b[i] === 93) { i += isDict ? 2 : 1; break; }
          const before = i;
          items.push(value());
          if (i === before) i++;
        }
        return isDict ? { dict: items } : { arr: items };
      }
      if (c === 47) {
        const s = ++i;
        while (i < b.length && isRegular(b[i])) i++;
        const raw = String.fromCharCode(...b.subarray(s, i));
        return { name: raw };
      }
      const s = i;
      while (i < b.length && isRegular(b[i])) i++;
      if (s === i) { i++; return { word: '' }; }
      const word = String.fromCharCode(...b.subarray(s, i));
      return /^[+-]*\d*\.?\d*(-\d*)?$/.test(word) && /\d/.test(word) ? { num: parseFloat(word.replace(/^[+-]*-/, '-')) || 0 } : { word };
    }

    while (i < b.length) {
      skip();
      if (i >= b.length) break;
      if (start < 0) start = i;
      const v = value();
      if (v.word === undefined || /^(true|false|null)$/.test(v.word)) { args.push(v); continue; }
      if (v.word === 'BI') {
        // Inline image: binary data runs until a standalone EI.
        while (i < b.length && !(b[i] === 73 && b[i + 1] === 68 && WS.has(b[i + 2]) && WS.has(b[i - 1]))) i++;
        i += 3;
        while (i < b.length && !(b[i] === 69 && b[i + 1] === 73 && WS.has(b[i - 1]) && (i + 2 >= b.length || WS.has(b[i + 2])))) i++;
        i += 2;
      }
      yield { op: v.word, args, start, end: i };
      args = [];
      start = -1;
    }
  }

  /* ---------- fonts ---------- */

  const num = (v, fallback = 0) => (v instanceof PDFNumber ? v.asNumber() : fallback);

  function standardFontName(base) {
    const n = base.replace(/^[A-Z]{6}\+/, '');
    const bold = /bold/i.test(n);
    const italic = /italic|oblique/i.test(n);
    if (/symbol/i.test(n)) return StandardFonts.Symbol;
    if (/dingbats/i.test(n)) return StandardFonts.ZapfDingbats;
    if (/courier/i.test(n)) return StandardFonts['Courier' + (bold ? 'Bold' : '') + (italic ? 'Oblique' : '')];
    if (/times/i.test(n)) return StandardFonts['TimesRoman' + (bold ? 'Bold' : '') + (italic ? 'Italic' : '')];
    return StandardFonts['Helvetica' + (bold ? 'Bold' : '') + (italic ? 'Oblique' : '')];
  }

  // Returns { bytes per code, width(code) } with widths in text-space units, or null if unsupported.
  async function loadFont(dict) {
    const subtype = dict.lookup(N('Subtype'));
    const type = subtype instanceof PDFName ? subtype.decodeText() : '';

    if (type === 'Type0') {
      const encoding = dict.lookup(N('Encoding'));
      if (!(encoding instanceof PDFName) || encoding.decodeText() !== 'Identity-H') return null;
      const kids = dict.lookup(N('DescendantFonts'));
      const cid = kids instanceof PDFArray ? kids.lookup(0) : null;
      if (!(cid instanceof PDFDict)) return null;
      const fallback = num(cid.lookup(N('DW')), 1000);
      const widths = new Map();
      const w = cid.lookup(N('W'));
      if (w instanceof PDFArray) {
        for (let i = 0; i < w.size();) {
          const first = num(w.lookup(i));
          const next = w.lookup(i + 1);
          if (next instanceof PDFArray) {
            for (let k = 0; k < next.size(); k++) widths.set(first + k, num(next.lookup(k)));
            i += 2;
          } else {
            const last = Math.min(num(next), 65535);
            for (let k = first; k <= last; k++) widths.set(k, num(w.lookup(i + 2)));
            i += 3;
          }
        }
      }
      return { size: 2, width: (code) => (widths.has(code) ? widths.get(code) : fallback) / 1000 };
    }

    const list = dict.lookup(N('Widths'));
    if (list instanceof PDFArray) {
      const first = num(dict.lookup(N('FirstChar')));
      const descriptor = dict.lookup(N('FontDescriptor'));
      const missing = descriptor instanceof PDFDict ? num(descriptor.lookup(N('MissingWidth'))) : 0;
      let unit = 1 / 1000;
      if (type === 'Type3') {
        const matrix = dict.lookup(N('FontMatrix'));
        if (matrix instanceof PDFArray) unit = num(matrix.lookup(0), unit);
      }
      return {
        size: 1,
        width: (code) => (code >= first && code - first < list.size() ? num(list.lookup(code - first)) : missing) * unit,
      };
    }

    const base = dict.lookup(N('BaseFont'));
    const scratch = await PDFDocument.create();
    const font = await scratch.embedFont(standardFontName(base instanceof PDFName ? base.decodeText() : ''));
    const decoder = new TextDecoder('windows-1252');
    const cache = new Map();
    return {
      size: 1,
      width(code) {
        if (!cache.has(code)) {
          let w = 0.5;
          try { w = font.widthOfTextAtSize(decoder.decode(new Uint8Array([code])), 1); } catch (err) { /* not in font */ }
          cache.set(code, w);
        }
        return cache.get(code);
      },
    };
  }

  /* ---------- removal ---------- */

  const mul = (m, n) => [
    m[0] * n[0] + m[1] * n[2], m[0] * n[1] + m[1] * n[3],
    m[2] * n[0] + m[3] * n[2], m[2] * n[1] + m[3] * n[3],
    m[4] * n[0] + m[5] * n[2] + n[4], m[4] * n[1] + m[5] * n[3] + n[5],
  ];

  function pageBytes(leaf) {
    const contents = leaf.lookup(N('Contents'));
    const streams = contents instanceof PDFArray
      ? contents.asArray().map((_, i) => contents.lookup(i)) : [contents];
    const parts = [];
    for (const s of streams) {
      if (s instanceof PDFRawStream) parts.push(decodePDFRawStream(s).decode());
      else if (s instanceof PDFStream) parts.push(s.getUnencodedContents ? s.getUnencodedContents() : s.getContents());
    }
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length + 1, 0));
    let at = 0;
    for (const p of parts) { out.set(p, at); at += p.length; out[at++] = 10; }
    return out;
  }

  /**
   * targets: [{ x, y, ux, uy, length, size, count }] in PDF user space. (x, y) is where
   * the baseline starts, (ux, uy) its direction, count the number of visible characters.
   * Returns one boolean per target: true if its text was removed. If `used` is given,
   * used[t] becomes [{ along, ref, size }]: the font of each removed character.
   */
  async function removeText(doc, leaf, targets, used) {
    const loadedFonts = new Map();
    const keyOf = (name) => N(name.replace(/#([0-9a-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))));
    const find = (resources, kind, name) => {
      const dict = resources instanceof PDFDict ? resources.lookup(N(kind)) : null;
      return dict instanceof PDFDict ? dict.lookup(keyOf(name)) : null;
    };
    const getFont = async (resources, name) => {
      const dict = find(resources, 'Font', name);
      if (!(dict instanceof PDFDict)) return null;
      if (!loadedFonts.has(dict)) {
        const font = await loadFont(dict);
        loadedFonts.set(dict, font && { ...font, ref: resources.lookup(N('Font')).get(keyOf(name)) });
      }
      return loadedFonts.get(dict);
    };

    const removed = targets.map(() => 0);
    const hit = (x, y) => {
      for (let t = 0; t < targets.length; t++) {
        const g = targets[t];
        const dx = x - g.x;
        const dy = y - g.y;
        const along = dx * g.ux + dy * g.uy;
        const across = Math.abs(dx * -g.uy + dy * g.ux);
        if (across < g.size * 0.25 && along > -g.size * 0.1 && along < g.length - g.size * 0.05) return t;
      }
      return -1;
    };

    // Edits one content stream, and any groups (form XObjects) it draws. Groups can be
    // shared between pages, so a changed one is saved as a copy under a new name.
    // Returns { bytes, resources }, or null if nothing matched.
    async function walk(bytes, resources, initial, depth) {
      let gs = { ...initial };
      const groups = [];
      const stack = [];
      let tm = [1, 0, 0, 1, 0, 0];
      let tlm = tm;
      const move = (x, y) => { tlm = mul([1, 0, 0, 1, x, y], tlm); tm = tlm; };
      const advance = (d) => { tm = mul([1, 0, 0, 1, d, 0], tm); };
      const edits = []; // { start, end, text }

      // Walks one show operator and returns replacement TJ code, or null if nothing matched.
      function show(items) {
        const out = [];
        let changed = false;
        const { font, size, tc, tw, th } = gs;
        for (const item of items) {
          if (item.num !== undefined) {
            advance(-item.num / 1000 * size * th);
            out.push(item.num);
            continue;
          }
          if (!item.str) continue;
          if (!font) { out.push(item.str); continue; }
          let keep = [];
          for (let i = 0; i + font.size <= item.str.length; i += font.size) {
            const codes = item.str.slice(i, i + font.size);
            const code = font.size === 2 ? codes[0] * 256 + codes[1] : codes[0];
            const extra = tc + (font.size === 1 && code === 32 ? tw : 0);
            const width = font.width(code);
            const at = mul([1, 0, 0, 1, 0, gs.rise], mul(tm, gs.ctm));
            const t = size ? hit(at[4], at[5]) : -1;
            if (t >= 0) {
              removed[t]++;
              if (used) (used[t] = used[t] || []).push({ along: (at[4] - targets[t].x) * targets[t].ux + (at[5] - targets[t].y) * targets[t].uy, ref: font.ref, size: font.size });
              changed = true;
              if (keep.length) out.push(keep);
              keep = [];
              out.push(-(width + extra / size) * 1000);
            } else keep.push(...codes);
            advance((width * size + extra) * th);
          }
          if (keep.length) out.push(keep);
        }
        if (!changed) return null;
        const merged = [];
        for (const part of out) {
          const last = merged.length - 1;
          if (typeof part === 'number' && typeof merged[last] === 'number') merged[last] += part;
          else merged.push(part);
        }
        return '[' + merged.map((p) => (typeof p === 'number'
          ? String(+p.toFixed(3))
          : '<' + p.map((c) => c.toString(16).padStart(2, '0')).join('') + '>')).join(' ') + '] TJ';
      }

      for (const { op, args, start, end } of operations(bytes)) {
        const n = (i) => (args[i] && args[i].num) || 0;
        let before = '';
        let items = null;
        switch (op) {
          case 'q': stack.push({ ...gs }); break;
          case 'Q': if (stack.length) gs = stack.pop(); break;
          case 'cm': gs.ctm = mul([n(0), n(1), n(2), n(3), n(4), n(5)], gs.ctm); break;
          case 'BT': tm = tlm = [1, 0, 0, 1, 0, 0]; break;
          case 'Tf': gs.font = args[0] && args[0].name ? await getFont(resources, args[0].name) : null; gs.size = n(1); break;
          case 'Tc': gs.tc = n(0); break;
          case 'Tw': gs.tw = n(0); break;
          case 'Tz': gs.th = n(0) / 100; break;
          case 'TL': gs.tl = n(0); break;
          case 'Ts': gs.rise = n(0); break;
          case 'Td': move(n(0), n(1)); break;
          case 'TD': gs.tl = -n(1); move(n(0), n(1)); break;
          case 'Tm': tm = tlm = [n(0), n(1), n(2), n(3), n(4), n(5)]; break;
          case 'T*': move(0, -gs.tl); break;
          case 'Tj': items = args.slice(-1); break;
          case 'TJ': items = args[0] && args[0].arr ? args[0].arr : []; break;
          case "'": move(0, -gs.tl); before = 'T* '; items = args.slice(-1); break;
          case '"':
            gs.tw = n(0); gs.tc = n(1); move(0, -gs.tl);
            before = `${n(0)} Tw ${n(1)} Tc T* `;
            items = args.slice(-1);
            break;
          case 'Do': {
            const form = args[0] && args[0].name && depth < 12 ? find(resources, 'XObject', args[0].name) : null;
            if (!(form instanceof PDFRawStream) || form.dict.lookup(N('Subtype')) !== N('Form')) break;
            const matrix = form.dict.lookup(N('Matrix'));
            const own = form.dict.lookup(N('Resources'));
            const ctm = matrix instanceof PDFArray ? mul([0, 1, 2, 3, 4, 5].map((i) => num(matrix.lookup(i))), gs.ctm) : gs.ctm;
            const result = await walk(decodePDFRawStream(form).decode(), own instanceof PDFDict ? own : resources, { ...gs, ctm }, depth + 1);
            if (!result) break;
            const copy = doc.context.flateStream(result.bytes);
            for (const [key, value] of form.dict.entries()) {
              if (!['Length', 'Filter', 'DecodeParms', 'Resources'].includes(key.decodeText())) copy.dict.set(key, value);
            }
            copy.dict.set(N('Resources'), result.resources);
            const name = `PdfEdGroup${doc.context.largestObjectNumber}`;
            groups.push([name, doc.context.register(copy)]);
            edits.push({ start, end, text: `/${name} Do` });
            break;
          }
          default:
        }
        if (items) {
          const text = show(items);
          if (text !== null) edits.push({ start, end, text: before + text });
        }
      }

      if (!edits.length) return null;
      const encoder = new TextEncoder();
      const parts = [];
      let at = 0;
      for (const e of edits) {
        parts.push(bytes.subarray(at, e.start), encoder.encode(e.text));
        at = e.end;
      }
      parts.push(bytes.subarray(at));
      const out = new Uint8Array(parts.reduce((sum, p) => sum + p.length, 0));
      let pos = 0;
      for (const p of parts) { out.set(p, pos); pos += p.length; }
      let changed = resources;
      if (groups.length) {
        changed = resources.clone();
        const list = resources.lookup(N('XObject')).clone();
        for (const [name, ref] of groups) list.set(N(name), ref);
        changed.set(N('XObject'), list);
      }
      return { bytes: out, resources: changed };
    }

    const own = leaf.Resources ? leaf.Resources() : leaf.lookup(N('Resources'));
    const result = await walk(pageBytes(leaf), own, { ctm: [1, 0, 0, 1, 0, 0], font: null, size: 0, tc: 0, tw: 0, th: 1, tl: 0, rise: 0 }, 0);
    if (result) {
      leaf.set(N('Contents'), doc.context.register(doc.context.flateStream(result.bytes)));
      if (result.resources !== own) leaf.set(N('Resources'), result.resources);
    }
    // Ligatures draw several letters as one character, so don't expect an exact count.
    return targets.map((t, i) => removed[i] > 0 && removed[i] >= t.count * 0.5);
  }

  return { removeText, operations };
});
