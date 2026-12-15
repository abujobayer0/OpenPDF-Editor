/*
 * Shows the simple formatting AI replies use: bold, italics, code, headings and lists.
 * Elements are built one by one and never from HTML, because a reply can quote the PDF.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.RichText = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const MARKS = /\*\*(?=\S)(.+?)(?<=\S)\*\*|__(?=\S)(.+?)(?<=\S)__|`([^`]+)`|(?<![\w*])\*(?=[^\s*])([^*]*[^\s*])\*(?![\w*])|\[([^\]]+)\]\((https?:[^\s)]+)\)/g;

  // "a **b**" → [{ text: 'a ' }, { text: 'b', tag: 'strong' }]
  function inline(text) {
    const out = [];
    let at = 0;
    for (const m of text.matchAll(MARKS)) {
      if (m.index > at) out.push({ text: text.slice(at, m.index) });
      if (m[1] || m[2]) out.push({ text: m[1] || m[2], tag: 'strong' });
      else if (m[3]) out.push({ text: m[3], tag: 'code' });
      else if (m[4]) out.push({ text: m[4], tag: 'em' });
      else out.push({ text: m[5] === m[6] ? m[5] : `${m[5]} (${m[6]})` });
      at = m.index + m[0].length;
    }
    if (at < text.length) out.push({ text: text.slice(at) });
    return out;
  }

  // Splits a reply into paragraphs, headings and lists.
  function parse(text) {
    const blocks = [];
    let open = null; // the block the next line may continue
    for (const line of String(text).split(/\r?\n/)) {
      const item = /^(\s*)(?:[-*•]|(\d+)[.)])\s+(.+)$/.exec(line);
      const heading = /^#{1,6}\s+(.+?)\s*#*$/.exec(line);
      if (!line.trim()) {
        if (open && open.type === 'p') open = null;
        else if (open) open.gap = true;
      } else if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) open = null; // a divider
      else if (heading) { blocks.push({ type: 'h', lines: [heading[1]] }); open = null; }
      else if (item) {
        const type = item[2] ? 'ol' : 'ul', nested = item[1].length > 1;
        if (!open || !open.items || (open.type !== type && !nested)) blocks.push(open = { type, start: Number(item[2]) || 1, items: [] });
        open.items.push({ lines: [item[3]], nested: nested && open.items.length > 0 });
        open.gap = false;
      } else if (open && open.items && (!open.gap || /^\s{2,}/.test(line))) open.items[open.items.length - 1].lines.push(line.trim());
      else if (open && open.type === 'p') open.lines.push(line.trim());
      else blocks.push(open = { type: 'p', lines: [line.trim()] });
    }
    return blocks;
  }

  function render(el, text) {
    const doc = el.ownerDocument;
    const fill = (node, lines) => {
      lines.forEach((line, i) => {
        if (i) node.append(doc.createElement('br'));
        for (const part of inline(line)) {
          if (!part.tag) { node.append(part.text); continue; }
          const mark = doc.createElement(part.tag);
          mark.textContent = part.text;
          node.append(mark);
        }
      });
      return node;
    };
    el.replaceChildren(...parse(text).map((block) => {
      if (!block.items) {
        const p = doc.createElement('p');
        if (block.type === 'h') p.className = 'heading';
        return fill(p, block.lines);
      }
      const list = doc.createElement(block.type);
      if (block.type === 'ol') list.start = block.start;
      for (const item of block.items) {
        const li = fill(doc.createElement('li'), item.lines);
        if (item.nested) li.className = 'nested';
        list.append(li);
      }
      return list;
    }));
  }

  return { render, parse, inline };
});
