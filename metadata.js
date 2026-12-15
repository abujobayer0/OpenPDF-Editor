/*
 * Reads and writes PDF metadata. No UI code in here.
 *
 * A PDF can hold its metadata in two places: the "Info" dictionary and an XMP
 * (XML) packet. pdf-lib's setTitle() and friends only touch the first, so this
 * module works on both. It also drops unreachable objects on save, because
 * otherwise metadata from earlier revisions can survive inside the file.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    const xml = require('@xmldom/xmldom');
    module.exports = factory(require('pdf-lib'), xml.DOMParser, xml.XMLSerializer);
  } else {
    root.PdfMeta = factory(root.PDFLib, root.DOMParser, root.XMLSerializer);
  }
})(typeof self !== 'undefined' ? self : this, function (PDFLib, DOMParser, XMLSerializer) {
  'use strict';

  const { PDFDocument, PDFName, PDFDict, PDFArray, PDFRef, PDFStream, PDFRawStream,
    PDFString, PDFHexString, decodePDFRawStream } = PDFLib;

  const TEXT_FIELDS = ['Title', 'Author', 'Subject', 'Keywords', 'Creator', 'Producer'];
  const DATE_FIELDS = ['CreationDate', 'ModDate'];
  const FIELDS = [...TEXT_FIELDS, ...DATE_FIELDS];

  const NS = {
    rdf: 'http://www.w3.org/1999/02/22-rdf-syntax-ns#',
    dc: 'http://purl.org/dc/elements/1.1/',
    pdf: 'http://ns.adobe.com/pdf/1.3/',
    xmp: 'http://ns.adobe.com/xap/1.0/',
  };

  // Info field -> matching XMP properties: [prefix, name, container type]
  const XMP_MAP = {
    Title: [['dc', 'title', 'Alt']],
    Author: [['dc', 'creator', 'Seq']],
    Subject: [['dc', 'description', 'Alt']],
    Keywords: [['pdf', 'Keywords'], ['dc', 'subject', 'Bag']],
    Creator: [['xmp', 'CreatorTool']],
    Producer: [['pdf', 'Producer']],
    CreationDate: [['xmp', 'CreateDate']],
    ModDate: [['xmp', 'ModifyDate'], ['xmp', 'MetadataDate']],
  };

  // Annotations people add while reviewing. Links and form fields are not in this list.
  const COMMENT_TYPES = new Set(['Text', 'FreeText', 'Line', 'Square', 'Circle', 'Polygon', 'PolyLine',
    'Highlight', 'Underline', 'Squiggly', 'StrikeOut', 'Stamp', 'Caret', 'Ink', 'Popup', 'Sound', 'Redact']);

  class PdfMetaError extends Error {
    constructor(code, message) {
      super(message);
      this.name = 'PdfMetaError';
      this.code = code;
    }
  }

  /* ---------- opening ---------- */

  async function open(bytes) {
    if (!bytes.length) throw new PdfMetaError('empty', 'This file is empty.');

    // The header may be preceded by a little junk, so search the first 1 KB.
    const head = String.fromCharCode(...bytes.subarray(0, 1024));
    if (!head.includes('%PDF-')) {
      throw new PdfMetaError('not-pdf', 'This isn’t a PDF. Choose a file that ends in .pdf.');
    }

    let doc;
    try {
      doc = await PDFDocument.load(bytes, { updateMetadata: false });
    } catch (err) {
      if (/encrypted/i.test(err && err.message)) {
        throw new PdfMetaError('encrypted',
          'This PDF is password-protected or has editing restrictions. Save an unprotected copy first, then open that copy here.');
      }
      throw new PdfMetaError('damaged', 'This PDF is damaged and can’t be read. Try downloading or exporting it again.');
    }
    try {
      if (doc.getPageCount() < 1) throw new Error('no pages');
    } catch (err) {
      throw new PdfMetaError('damaged', 'This PDF is damaged: no pages could be found in it.');
    }
    return doc;
  }

  /* ---------- reading ---------- */

  async function read(bytes) {
    const doc = await open(bytes);
    const info = getInfo(doc);
    const xmpText = getXmpText(doc);
    const xmp = xmpText ? parseXmp(xmpText) : null;

    const fields = {};
    const unreadable = {};
    for (const name of FIELDS) {
      const isDate = DATE_FIELDS.includes(name);
      const text = infoText(info, name) || (xmp ? xmpValue(xmp, name) : '');
      if (isDate) {
        fields[name] = parseDate(text);
        if (text && !fields[name]) unreadable[name] = text;
      } else {
        fields[name] = text;
      }
    }

    return {
      fields,
      unreadable,
      // Non-standard Info entries, e.g. "Company" from Microsoft Word.
      extras: info
        ? info.keys().map((k) => k.decodeText()).filter((k) => !FIELDS.includes(k) && k !== 'Trapped')
        : [],
      hasXmp: xmpText !== null,
      pageCount: doc.getPageCount(),
      signed: isSigned(doc),
      comments: findComments(doc),
      attachments: findFileSpecs(doc).map(({ dict }) => fileSpecName(dict)),
    };
  }

  function stringValue(value) {
    return value instanceof PDFString || value instanceof PDFHexString ? value.decodeText().trim() : '';
  }

  function annotations(doc) {
    const found = [];
    for (const page of doc.getPages()) {
      const list = page.node.lookup(PDFName.of('Annots'));
      if (!(list instanceof PDFArray)) continue;
      for (const item of list.asArray()) {
        const dict = doc.context.lookup(item);
        if (!(dict instanceof PDFDict)) continue;
        const subtype = dict.lookup(PDFName.of('Subtype'));
        found.push({ page, item, dict, type: subtype instanceof PDFName ? subtype.decodeText() : '' });
      }
    }
    return found;
  }

  function findComments(doc) {
    const list = annotations(doc).filter((a) => COMMENT_TYPES.has(a.type) && a.type !== 'Popup');
    const names = list.map((a) => stringValue(a.dict.lookup(PDFName.of('T')))).filter(Boolean);
    return { count: list.length, names: [...new Set(names)] };
  }

  // Attached files are listed in the document's name tree, in "associated files"
  // (AF) lists on any object, and in paperclip annotations.
  function findFileSpecs(doc) {
    const found = new Map(); // dict -> { dict, ref }
    const add = (item) => {
      const dict = doc.context.lookup(item);
      if (dict instanceof PDFDict && dict.has(PDFName.of('EF')) && !found.has(dict)) {
        found.set(dict, { dict, ref: item instanceof PDFRef ? item : null });
      }
    };

    const names = doc.catalog.lookup(PDFName.of('Names'));
    const stack = names instanceof PDFDict ? [names.lookup(PDFName.of('EmbeddedFiles'))] : [];
    const seen = new Set();
    while (stack.length) {
      const node = stack.pop();
      if (!(node instanceof PDFDict) || seen.has(node)) continue;
      seen.add(node);
      const pairs = node.lookup(PDFName.of('Names'));
      if (pairs instanceof PDFArray) pairs.asArray().forEach((item, i) => { if (i % 2) add(item); });
      const kids = node.lookup(PDFName.of('Kids'));
      if (kids instanceof PDFArray) for (const kid of kids.asArray()) stack.push(doc.context.lookup(kid));
    }

    for (const dict of allDicts(doc)) {
      const files = dict.lookup(PDFName.of('AF'));
      if (files instanceof PDFArray) files.asArray().forEach(add);
      else if (files instanceof PDFDict) add(dict.get(PDFName.of('AF')));
    }
    for (const a of annotations(doc)) {
      if (a.type === 'FileAttachment') add(a.dict.get(PDFName.of('FS')));
    }
    return [...found.values()];
  }

  function fileSpecName(dict) {
    return stringValue(dict.lookup(PDFName.of('UF'))) || stringValue(dict.lookup(PDFName.of('F'))) || 'unnamed file';
  }

  function allDicts(doc) {
    return doc.context.enumerateIndirectObjects()
      .map(([, obj]) => (obj instanceof PDFStream ? obj.dict : obj))
      .filter((dict) => dict instanceof PDFDict);
  }

  function getInfo(doc) {
    const info = doc.context.lookup(doc.context.trailerInfo.Info);
    return info instanceof PDFDict ? info : null;
  }

  function infoText(info, name) {
    const value = info && info.lookup(PDFName.of(name));
    if (!(value instanceof PDFString || value instanceof PDFHexString)) return '';
    const bytes = value.asBytes();
    const isUtf8 = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf; // PDF 2.0
    const text = isUtf8 ? new TextDecoder().decode(bytes) : value.decodeText();
    return text.replace(/\0/g, '').trim();
  }

  // Accepts PDF dates (D:20240131120000+06'00') and XMP dates (2024-01-31T12:00:00+06:00).
  function parseDate(text) {
    const m = /^(?:D:)?(\d{4})-?(\d\d)?-?(\d\d)?T?(\d\d)?:?(\d\d)?:?(\d\d)?(?:\.\d+)?\s*(Z|[+-])?(\d\d)?[':]?(\d\d)?/
      .exec((text || '').trim());
    if (!m) return null;
    const [, y, mo = '01', d = '01', h = '00', mi = '00', s = '00', sign, oh = '00', om = '00'] = m;
    if (+mo < 1 || +mo > 12 || +d < 1 || +d > 31 || +h > 23 || +mi > 59 || +s > 59) return null;
    const offset = sign === '+' || sign === '-' ? (sign === '+' ? 1 : -1) * (+oh * 60 + +om) : 0;
    const date = new Date(0);
    date.setUTCFullYear(+y, +mo - 1, +d);
    date.setUTCHours(+h, +mi - offset, +s);
    return date;
  }

  function isSigned(doc) {
    return doc.context.enumerateIndirectObjects().some(([, obj]) =>
      obj instanceof PDFDict && obj.has(PDFName.of('ByteRange')) && obj.has(PDFName.of('Contents')));
  }

  /* ---------- writing ---------- */

  /**
   * Returns new PDF bytes with the changes applied.
   * changes: only the fields to change. '' or null removes a field.
   * wipe:        remove every piece of metadata first, then apply changes.
   * comments:    'keep', 'names' (remove who wrote them and when) or 'remove'.
   * attachments: 'keep' or 'remove'.
   */
  async function write(bytes, changes, { wipe = false, comments = 'keep', attachments = 'keep' } = {}) {
    const doc = await open(bytes);
    const { context } = doc;

    if (wipe) {
      context.trailerInfo.Info = undefined;
      removeAllXmp(doc);
    }

    const names = FIELDS.filter((name) => name in changes);
    const hasValue = names.some((name) => changes[name]);
    let info = getInfo(doc);
    if (!info && hasValue) {
      info = context.obj({});
      context.trailerInfo.Info = context.register(info);
    }
    if (info) {
      for (const name of names) {
        const value = changes[name];
        if (!value) info.delete(PDFName.of(name));
        else info.set(PDFName.of(name), value instanceof Date ? PDFString.fromDate(value) : PDFHexString.fromText(value));
      }
    }

    if (!wipe && names.length) updateXmp(doc, changes, names);

    if (attachments === 'remove') removeAttachments(doc);
    if (comments === 'names') removeCommentNames(doc);
    if (comments === 'remove') removeAnnotations(doc, (a) => COMMENT_TYPES.has(a.type));

    removeUnreachable(context);
    return doc.save({ addDefaultPage: false, updateFieldAppearances: false });
  }

  // Images and fonts can carry their own XMP, so check every object.
  function removeAllXmp(doc) {
    const key = PDFName.of('Metadata');
    for (const dict of allDicts(doc)) {
      if (dict.lookup(key) instanceof PDFStream) dict.delete(key);
    }
  }

  function removeCommentNames(doc) {
    for (const { dict, type } of annotations(doc)) {
      if (!COMMENT_TYPES.has(type)) continue;
      for (const key of ['T', 'M', 'CreationDate']) dict.delete(PDFName.of(key));
    }
  }

  // Objects are deleted outright, not just unlinked: the accessibility tree can
  // also point at them, which would keep them in the file.
  function removeAnnotations(doc, shouldRemove) {
    const key = PDFName.of('Annots');
    const removed = annotations(doc).filter(shouldRemove);
    for (const page of new Set(removed.map((a) => a.page))) {
      const gone = new Set(removed.filter((a) => a.page === page).map((a) => a.item));
      const kept = page.node.lookup(key).asArray().filter((item) => !gone.has(item));
      if (kept.length) page.node.set(key, doc.context.obj(kept));
      else page.node.delete(key);
    }
    for (const { item } of removed) if (item instanceof PDFRef) doc.context.delete(item);
  }

  function removeAttachments(doc) {
    const specs = findFileSpecs(doc);
    removeAnnotations(doc, (a) => a.type === 'FileAttachment');
    for (const { dict, ref } of specs) {
      const files = dict.lookup(PDFName.of('EF'));
      if (files instanceof PDFDict) {
        for (const [, stream] of files.entries()) if (stream instanceof PDFRef) doc.context.delete(stream);
      }
      if (ref) doc.context.delete(ref);
    }
    for (const dict of allDicts(doc)) dict.delete(PDFName.of('AF'));
    const names = doc.catalog.lookup(PDFName.of('Names'));
    if (names instanceof PDFDict) names.delete(PDFName.of('EmbeddedFiles'));
    doc.catalog.delete(PDFName.of('Collection')); // the PDF portfolio view
  }

  function removeUnreachable(context) {
    const { Root, Info, ID } = context.trailerInfo;
    const seen = new Set();
    const stack = [Root, Info, ID];
    while (stack.length) {
      const item = stack.pop();
      if (item instanceof PDFRef) {
        if (seen.has(item)) continue; // PDFRef instances are shared, so identity works
        seen.add(item);
        stack.push(context.lookup(item));
      } else if (item instanceof PDFStream) {
        stack.push(item.dict);
      } else if (item instanceof PDFDict) {
        for (const [, value] of item.entries()) stack.push(value);
      } else if (item instanceof PDFArray) {
        for (const value of item.asArray()) stack.push(value);
      }
    }
    for (const [ref] of context.enumerateIndirectObjects()) {
      if (!seen.has(ref)) context.delete(ref);
    }
  }

  /* ---------- XMP ---------- */

  function getXmpStream(doc) {
    const stream = doc.catalog.lookup(PDFName.of('Metadata'));
    return stream instanceof PDFRawStream ? stream : null;
  }

  function getXmpText(doc) {
    const stream = getXmpStream(doc);
    if (!stream) return null;
    try {
      const bytes = decodePDFRawStream(stream).decode();
      const encoding = bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be'
        : bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' : 'utf-8';
      return new TextDecoder(encoding).decode(bytes);
    } catch (err) {
      return '';
    }
  }

  function parseXmp(text) {
    try {
      const body = text.replace(/<\?[\s\S]*?\?>/g, '').replace(/\0/g, '').trim();
      const xml = new DOMParser({ onError() {} }).parseFromString(body, 'text/xml');
      if (xml.getElementsByTagName('parsererror').length) return null;
      return xml.getElementsByTagNameNS(NS.rdf, 'RDF').length ? xml : null;
    } catch (err) {
      return null;
    }
  }

  // Top-level descriptions only. Nested ones describe other things, like edit history.
  function descriptions(xml) {
    const rdf = xml.getElementsByTagNameNS(NS.rdf, 'RDF')[0];
    return Array.from(rdf.childNodes)
      .filter((n) => n.nodeType === 1 && n.namespaceURI === NS.rdf && n.localName === 'Description');
  }

  function childElements(node, ns, name) {
    return Array.from(node.childNodes)
      .filter((n) => n.nodeType === 1 && n.namespaceURI === ns && n.localName === name);
  }

  function xmpValue(xml, field) {
    for (const [prefix, name] of XMP_MAP[field]) {
      for (const desc of descriptions(xml)) {
        const attr = desc.getAttributeNS(NS[prefix], name);
        if (attr) return attr.trim();
        for (const el of childElements(desc, NS[prefix], name)) {
          const items = Array.from(el.getElementsByTagNameNS(NS.rdf, 'li')).map((li) => li.textContent.trim());
          // Alt lists translations of one value, so use the first.
          const isAlt = el.getElementsByTagNameNS(NS.rdf, 'Alt').length > 0;
          const text = items.length ? (isAlt ? items[0] : items.join(', ')) : el.textContent.trim();
          if (text) return text;
        }
      }
    }
    return '';
  }

  function updateXmp(doc, changes, names) {
    const text = getXmpText(doc);
    if (text === null) return;
    const key = PDFName.of('Metadata');
    const xml = parseXmp(text);
    if (!xml) {
      // Unreadable XMP can't be updated, and keeping it would leave old values behind.
      doc.catalog.delete(key);
      return;
    }

    for (const field of names) {
      for (const [prefix, name] of XMP_MAP[field]) {
        for (const desc of descriptions(xml)) {
          desc.removeAttributeNS(NS[prefix], name);
          for (const el of childElements(desc, NS[prefix], name)) desc.removeChild(el);
        }
      }
    }

    const filled = names.filter((name) => changes[name]);
    if (filled.length) {
      const desc = xml.createElementNS(NS.rdf, 'rdf:Description');
      desc.setAttributeNS(NS.rdf, 'rdf:about', '');
      for (const field of filled) {
        for (const prop of XMP_MAP[field]) desc.appendChild(xmpProperty(xml, prop, changes[field]));
      }
      xml.getElementsByTagNameNS(NS.rdf, 'RDF')[0].appendChild(desc);
    }

    const packet = '<?xpacket begin="﻿" id="W5M0MpCehiHzreSzNTczkc9d"?>\n'
      + new XMLSerializer().serializeToString(xml.documentElement)
      + '\n<?xpacket end="w"?>';
    const stream = doc.context.stream(new TextEncoder().encode(packet), { Type: 'Metadata', Subtype: 'XML' });
    doc.catalog.set(key, doc.context.register(stream));
  }

  function xmpProperty(xml, [prefix, name, container], value) {
    const el = xml.createElementNS(NS[prefix], prefix + ':' + name);
    // XML 1.0 can't hold most control characters.
    const text = value instanceof Date
      ? value.toISOString().replace(/\.\d+Z$/, 'Z')
      : value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
    if (!container) {
      el.appendChild(xml.createTextNode(text));
      return el;
    }
    const list = xml.createElementNS(NS.rdf, 'rdf:' + container);
    const items = container === 'Bag' ? text.split(/[,;]/).map((s) => s.trim()).filter(Boolean) : [text];
    for (const item of items) {
      const li = xml.createElementNS(NS.rdf, 'rdf:li');
      if (container === 'Alt') li.setAttributeNS('http://www.w3.org/XML/1998/namespace', 'xml:lang', 'x-default');
      li.appendChild(xml.createTextNode(item));
      list.appendChild(li);
    }
    el.appendChild(list);
    return el;
  }

  return { read, write, parseDate, PdfMetaError, TEXT_FIELDS, DATE_FIELDS, FIELDS };
});
