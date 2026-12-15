/* Builds the sample PDF that visitors can try the editor on. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('pdf-lib'));
  else root.SamplePdf = factory(root.PDFLib);
})(typeof self !== 'undefined' ? self : this, function (PDFLib) {
  'use strict';
  const { PDFDocument, StandardFonts, rgb } = PDFLib;
  const INK = rgb(0.09, 0.13, 0.11), GRAY = rgb(0.36, 0.41, 0.39), BLUE = rgb(0.12, 0.31, 0.47);
  const ROWS = [['Desk lamp', '4', '32.00', '128.00'], ['Office chair', '2', '145.00', '290.00'], ['Monitor', '3', '325.00', '975.00'], ['Keyboard', '3', '59.00', '177.00']];

  async function create() {
    const doc = await PDFDocument.create();
    const regular = await doc.embedFont(StandardFonts.Helvetica);
    const bold = await doc.embedFont(StandardFonts.HelveticaBold);
    doc.setTitle('Sample order');
    doc.setAuthor('Robin Ellis');
    doc.setKeywords(['sample', 'draft']);

    const page = doc.addPage([595, 842]);
    const put = (text, x, y, size = 11, font = regular, color = INK) => page.drawText(text, { x, y, size, font, color });
    const right = (text, x, y, font = regular, color = INK) => put(text, x - font.widthOfTextAtSize(text, 11), y, 11, font, color);
    put('Order 1042', 56, 762, 26, bold);
    put('12 March', 56, 740, 11, regular, GRAY);
    put('Prepared for Robin Ellis, 14 Garden Street', 56, 700);
    put('Payment is due within thirty days of delivery.', 56, 682);
    put('Account number: 0042 1187', 56, 664);

    const cells = (row, y, font, color) => {
      put(row[0], 68, y, 11, font, color);
      right(row[1], 330, y, font, color);
      right(row[2], 430, y, font, color);
      right(row[3], 527, y, font, color);
    };
    page.drawRectangle({ x: 56, y: 606, width: 483, height: 28, color: BLUE });
    cells(['Item', 'Quantity', 'Price', 'Total'], 616, bold, rgb(1, 1, 1));
    ROWS.forEach((row, i) => {
      const y = 578 - i * 28;
      if (i % 2 === 0) page.drawRectangle({ x: 56, y, width: 483, height: 28, color: rgb(0.9, 0.93, 0.96) });
      cells(row, y + 10, regular, INK);
    });
    put('Amount due', 330, 462, 13, bold);
    put('1,570.00', 474, 462, 13, bold);

    const form = doc.getForm();
    put('Deliver to', 56, 400, 11, bold);
    const address = form.createTextField('Deliver to');
    address.addToPage(page, { x: 56, y: 366, width: 300, height: 26, borderWidth: 1, borderColor: rgb(0.6, 0.68, 0.82), backgroundColor: rgb(0.95, 0.96, 1) });
    address.setFontSize(11);
    const call = form.createCheckBox('Call before delivery');
    call.addToPage(page, { x: 56, y: 332, width: 16, height: 16, borderWidth: 1 });
    put('Call before delivery', 80, 336);

    page.drawLine({ start: { x: 56, y: 236 }, end: { x: 276, y: 236 }, thickness: 1, color: GRAY });
    put('Signature', 56, 220, 10, regular, GRAY);

    const terms = doc.addPage([595, 842]);
    terms.drawText('Delivery notes', { x: 56, y: 762, size: 26, font: bold, color: INK });
    ['Orders arrive within five working days.', 'Please check every item before you sign.', 'Returns are accepted for thirty days.']
      .forEach((text, i) => terms.drawText(text, { x: 56, y: 716 - i * 20, size: 11, font: regular, color: INK }));
    return doc.save();
  }

  return { create };
});
