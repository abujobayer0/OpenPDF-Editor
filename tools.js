/* The tool pages: one page per task people search for, such as "sign PDF".
   build.js turns each entry into dist/<slug>/index.html. Every claim here must stay true of the app. */
'use strict';

// The document every picture starts from: a page lying on another one, like the first page's.
const sheet = (title, body) => `<svg class="preview" viewBox="0 0 360 400" aria-hidden="true">
  <rect x="52" y="20" width="270" height="380" rx="3" class="sheet-back"/>
  <rect x="36" y="36" width="270" height="364" rx="3" class="sheet"/>
  <g font-family="Helvetica, Arial, sans-serif" fill="#17211d"><text x="62" y="82" font-size="19" font-weight="700">${title}</text>${body}</g>
</svg>`;
const lines = (y, widths, gap = 14) => `<path d="${widths.map((w, i) => `M62 ${y + i * gap}h${w}`).join('')}" stroke="#d3dbd7" stroke-width="6"/>`;
const signature = (x, y) => `<path class="ink" d="M${x} ${y}c14-6 28-36 19-38s-13 40 0 38 18-18 24-17-2 16 5 16 9-14 15-14 0 13 6 12 10-8 15-9 5 8 11 7 12-9 34-12" pathLength="1" fill="none" stroke="#1a3f9c" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>`;
const field = (y, label, value, d = 1) => `<text x="62" y="${y}" font-size="10.5" fill="#57645e">${label}</text><rect x="62" y="${y + 6}" width="214" height="26" rx="2" fill="#eef2fb" stroke="#9db2dd"/><text class="typed t${d}" x="70" y="${y + 24}" font-size="12.5">${value}</text>`;

const ART = {
  edit: sheet('Invoice 2041', `<g font-size="11.5"><text x="62" y="112">Prepared for Northwind Studio, 4 May.</text><text x="62" y="130">Design work for the spring campaign.</text></g>
    ${lines(160, [200, 170, 190])}
    <g class="edit-box"><rect x="58" y="210" width="172" height="34"/><text x="66" y="233" font-size="18">Total: </text><text class="typed" x="117" y="233" font-size="18">5,900 EUR</text><g class="caret-move"><path class="caret" d="M211 217v20" stroke="#0b6448" stroke-width="1.5"/></g>
      <circle cx="58" cy="210" r="4"/><circle cx="230" cy="210" r="4"/><circle cx="58" cy="244" r="4"/><circle cx="230" cy="244" r="4"/></g>
    ${lines(280, [206, 150])}<text x="62" y="346" font-size="11.5" fill="#57645e">Payment within thirty days.</text>`),
  sign: sheet('Lease agreement', `${lines(110, [206, 180, 206, 120])}<g font-size="11.5"><text x="62" y="186">Signed by both parties on 12 March.</text></g>
    ${lines(212, [196, 160])}
    <g class="pop"><path d="M246 300h40l10 10-10 10h-40z" fill="#ffe34d"/><text x="250" y="314" font-size="10.5" font-weight="700">Sign</text></g>
    ${signature(70, 318)}<path d="M62 334h170" stroke="#84918b"/><text x="62" y="350" font-size="10" fill="#57645e">Signature</text><text x="62" y="372" font-size="10" fill="#57645e">Date: 12 March</text>`),
  form: sheet('Membership form', `${field(110, 'Full name', 'Sam Okoro', 1)}${field(162, 'Email', 'sam@example.com', 2)}
    <rect x="62" y="218" width="16" height="16" rx="2" fill="#fff" stroke="#84918b"/><path class="ink" d="M65.5 226l4 4 6-7.5" pathLength="1" fill="none" stroke="#0b6448" stroke-width="2.2"/><text x="86" y="231" font-size="12">Send me the newsletter</text>
    <rect x="62" y="246" width="16" height="16" rx="8" fill="#fff" stroke="#84918b"/><circle class="pop" cx="70" cy="254" r="4.5" fill="#0b6448"/><text x="86" y="259" font-size="12">Yearly plan</text>
    ${lines(296, [190, 140])}${signature(70, 360)}<path d="M62 372h150" stroke="#84918b"/>`),
  redact: sheet('Patient report', `<g font-size="11.5"><text x="62" y="112">Name:</text><text x="100" y="112">Robin Ellis</text><text x="62" y="132">Date of birth:</text><text x="140" y="132">2 June 1984</text><text x="62" y="152">ID:</text><text x="84" y="152">4471 0093 2210</text></g>
    <rect class="sweep a1" x="98" y="101" width="74" height="15" fill="#111"/><rect class="sweep a2" x="138" y="121" width="70" height="15" fill="#111"/><rect class="sweep a3" x="82" y="141" width="96" height="15" fill="#111"/>
    ${lines(186, [206, 190, 206, 150])}<g font-size="11.5"><text x="62" y="262">Contact the clinic at</text><text x="62" y="280">0171 555 0199</text></g><rect class="sweep a4" x="60" y="269" width="88" height="15" fill="#111"/>
    ${lines(310, [200, 170])}`),
  pages: `<svg class="preview" viewBox="0 0 360 400" aria-hidden="true"><g font-family="Helvetica, Arial, sans-serif" font-size="20" font-weight="700" fill="#0b6448" text-anchor="middle">
    ${[[40, 40, 1], [196, 40, 3], [40, 224, 4]].map(([x, y, n]) => `<rect x="${x}" y="${y}" width="124" height="160" rx="3" class="sheet"/><path d="M${x + 18} ${y + 34}h70M${x + 18} ${y + 50}h88M${x + 18} ${y + 64}h80" stroke="#d3dbd7" stroke-width="5"/><text x="${x + 62}" y="${y + 140}">${n}</text>`).join('')}
    <rect x="196" y="224" width="124" height="160" rx="3" fill="none" stroke="#0b6448" stroke-width="2" stroke-dasharray="6 5"/>
    <g class="glide"><rect x="196" y="224" width="124" height="160" rx="3" class="sheet lifted"/><path d="M214 258h70M214 274h88M214 288h80" stroke="#d3dbd7" stroke-width="5"/><text x="258" y="364">2</text></g>
    <path class="ink" d="M118 210c20 14 56 30 88 26" pathLength="1" fill="none" stroke="#0b6448" stroke-width="2.4" stroke-linecap="round"/></g></svg>`,
  merge: `<svg class="preview" viewBox="0 0 360 400" aria-hidden="true"><g font-family="Helvetica, Arial, sans-serif" font-weight="700" fill="#17211d">
    <g class="slide-l"><rect x="20" y="40" width="130" height="170" rx="3" class="sheet"/><text x="36" y="72" font-size="14">Report</text><path d="M36 92h90M36 106h76M36 120h90" stroke="#d3dbd7" stroke-width="5"/><rect x="36" y="140" width="90" height="44" fill="#e4f1eb"/></g>
    <g class="slide-r"><rect x="210" y="40" width="130" height="170" rx="3" class="sheet"/><text x="226" y="72" font-size="14">Appendix</text><path d="M226 92h90M226 106h76M226 120h90" stroke="#d3dbd7" stroke-width="5"/><rect x="226" y="140" width="90" height="44" fill="#e6ebf8"/></g>
    <path class="ink" d="M150 230l30 34 30-34" pathLength="1" fill="none" stroke="#0b6448" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
    <g class="pop"><rect x="122" y="284" width="130" height="104" rx="3" class="sheet-back"/><rect x="110" y="276" width="130" height="112" rx="3" class="sheet"/><text x="126" y="304" font-size="14">Report</text><path d="M126 322h90M126 336h70" stroke="#d3dbd7" stroke-width="5"/><text x="232" y="380" font-size="11" fill="#0b6448" text-anchor="end">8 pages</text></g></g></svg>`,
  document: sheet('Quarterly plan', `${lines(110, [206, 180, 206, 160, 196, 120])}
    <g class="pop"><path d="M150 196h196v150H150l-22-22V218z" fill="#fffaf0" stroke="#a89a6a"/><circle cx="148" cy="271" r="6" fill="none" stroke="#a89a6a" stroke-width="2"/>
      <text x="170" y="226" font-size="10.5" fill="#57645e">Author</text><text x="170" y="243" font-size="14">Robin Ellis</text><path class="ink" d="M167 238h80" stroke="#a32a1c" stroke-width="2" pathLength="1"/>
      <text x="170" y="270" font-size="10.5" fill="#57645e">Made with</text><text x="170" y="287" font-size="14">Office on Robin’s laptop</text><path class="ink" d="M167 282h164" stroke="#a32a1c" stroke-width="2" pathLength="1"/>
      <text x="170" y="314" font-size="10.5" fill="#57645e">Created</text><text x="170" y="331" font-size="14">3 Jan, 23:41</text><path class="ink" d="M167 326h84" stroke="#a32a1c" stroke-width="2" pathLength="1"/></g>`),
  numbers: sheet('Annual report', `${lines(110, [206, 180, 206, 160, 196, 206, 120, 190, 170, 206, 150])}
    <text class="stamp" x="171" y="252" text-anchor="middle" font-size="64" font-weight="700" fill="#0b6448" transform="rotate(-38 171 232)">DRAFT</text>
    <g class="pop"><text x="171" y="384" font-size="12" text-anchor="middle" font-weight="700">Page 1 of 12</text></g>`),
  export: `<svg class="preview" viewBox="0 0 360 400" aria-hidden="true"><g font-family="Helvetica, Arial, sans-serif" font-weight="700">
    <rect x="96" y="20" width="168" height="200" rx="3" class="sheet-back"/><rect x="84" y="32" width="168" height="200" rx="3" class="sheet"/><text x="102" y="66" font-size="15" fill="#17211d">Brochure</text><path d="M102 86h116M102 100h96M102 114h116" stroke="#d3dbd7" stroke-width="5"/><rect x="102" y="132" width="116" height="70" fill="#e4f1eb"/>
    <g transform="translate(0 -28)"><path class="ink" d="M168 246v40m-13-13 13 14 13-14" pathLength="1" fill="none" stroke="#0b6448" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>
    <g class="pop"><path d="M70 304h96l20 20v52H70z" fill="#0b6448"/><text x="128" y="355" font-size="20" text-anchor="middle" fill="#fff">PDF</text></g>
    <g class="pop late"><path d="M196 304h96l20 20v52H196z" fill="#1f4e79"/><text x="254" y="355" font-size="20" text-anchor="middle" fill="#fff">PNG</text></g></g></g></svg>`,
  ai: sheet('Price list', `<g font-size="12"><text x="62" y="114">Valid from 1 January <tspan class="swap">2025</tspan></text><text x="62" y="136">Prices for the <tspan class="swap">2025</tspan> season.</text></g>${lines(162, [206, 180, 196])}
    <g class="rise"><rect x="20" y="224" width="300" height="160" rx="10" fill="#fff" stroke="#c3cdc8"/><rect x="34" y="238" width="272" height="34" rx="6" fill="#e4f1eb"/><text x="46" y="260" font-size="12.5">Change every 2024 to 2025</text>
      ${[0, 1, 2].map((i) => `<rect x="38" y="${286 + i * 30}" width="15" height="15" rx="2" fill="#0b6448"/><path d="M41.5 ${294 + i * 30}l3 3 5-6" fill="none" stroke="#fff" stroke-width="2"/><text x="62" y="${298 + i * 30}" font-size="12"><tspan fill="#a32a1c" text-decoration="line-through">2024</tspan> → <tspan fill="#0b6448" font-weight="700">2025</tspan></text>`).join('')}
      <rect x="238" y="346" width="68" height="28" rx="4" fill="#0b6448"/><text x="272" y="365" font-size="12" font-weight="700" fill="#fff" text-anchor="middle">Apply</text></g>`),
};

const TOOLS = [
  {
    slug: 'edit-pdf-text', task: 'edit', icon: 'i-edit', name: 'Edit PDF text',
    title: 'Edit Text in PDF Free, Online and Without Upload: Open PDF Editor',
    description: 'Change or delete the text already in a PDF, even in tables, in the same font. Free, no upload, no sign-up and no watermark.',
    h1: 'Edit text in a PDF, free', blurb: 'Change or delete words already in the PDF',
    lede: 'Fix a typo, update a price or change a date in the PDF itself. The new words use the PDF’s own font, size and color.',
    steps: [['Open your PDF', 'Choose a PDF or drop it on the page. It opens in your browser and isn’t uploaded.'], ['Click the text', 'Choose Edit text, click a line or a table cell, and type. Clear it to delete it.'], ['Download', 'Download saves a new copy. Your original file stays as it was.']],
    points: ['Edit lines and table cells, even on colored rows', 'Keeps the original font, size, color and alignment', 'Change the font, size, color or alignment yourself', 'Add new text anywhere on the page'],
    note: 'Paragraphs don’t reflow: each line and table cell is edited on its own. If a letter isn’t in the PDF’s font, that part switches to the closest built-in font.',
    faq: [['Can I edit a scanned PDF?', 'Only if the scan has recognized text. Otherwise there are no words to change, but you can still add text, sign and redact.'], ['Will the new text match the old?', 'Yes, as closely as the PDF allows. The editor reuses the PDF’s own font, size, color and spacing.'], ['Is the old text really removed?', 'Yes. The old characters are removed from the file, not just covered. If that isn’t possible, the editor covers them and tells you.']],
  },
  {
    slug: 'sign-pdf', task: 'sign', icon: 'i-sign', name: 'Sign a PDF',
    title: 'Sign PDF Free: Add a Signature to a PDF Online, No Upload',
    description: 'Add your signature to a PDF for free: draw it and place it on the page in your browser. No account, no upload and no watermark.',
    h1: 'Add your signature to a PDF', blurb: 'Draw your signature and place it',
    lede: 'Draw your signature once, place it where it belongs and download the signed PDF. Nothing is uploaded and nothing is added to your file.',
    steps: [['Open your PDF', 'Choose the PDF you need to sign. It stays on your device.'], ['Draw and place', 'Choose Sign, draw your signature with a mouse, trackpad or finger, and place it on the page.'], ['Download', 'Move or resize the signature, then download the signed copy.']],
    points: ['Draw with a mouse, trackpad or finger', 'Place, move and resize the signature', 'Add the date or your name with Add text', 'Or place a picture of your signature with Image'],
    note: 'This adds a drawing of your signature, not a certificate-based digital signature. If the PDF already has a digital signature, saving a change makes it invalid.',
    faq: [['Is a drawn signature legally valid?', 'In many places a drawn signature is accepted for everyday agreements, but the rules depend on the country and the document. Check if you’re unsure.'], ['Can I sign on my phone?', 'Yes. Draw the signature with your finger in any recent mobile browser.'], ['Does anyone else see my document?', 'No. The PDF is opened and signed in your browser and never uploaded.']],
  },
  {
    slug: 'fill-pdf-form', task: 'form', icon: 'i-form', name: 'Fill in a PDF form',
    title: 'Fill Out a PDF Form Free, Online: Open PDF Editor',
    description: 'Type into the fields of a PDF form, tick the boxes and download it. Free, in your browser, with no upload and no sign-up.',
    h1: 'Fill in a PDF form', blurb: 'Complete the fields in a PDF form',
    lede: 'Type your answers straight into the form’s fields, tick the boxes and pick the options, then download the finished form.',
    steps: [['Open the form', 'Choose the PDF form. Its fields are found automatically.'], ['Fill it in', 'Type in the fields, and click boxes and buttons to select them.'], ['Sign and download', 'Add your signature if the form asks for one, then download.']],
    points: ['Text fields, checkboxes, radio buttons and lists', 'Answers stay editable in other PDF apps', 'Sign the form in the same place', 'Add text to forms that have no fields'],
    note: 'Fill form appears only when the PDF has real form fields. For a form without them, use Add text to type on the page.',
    faq: [['My form has no fields. What can I do?', 'Use Add text to type anywhere on the page, and Sign for the signature.'], ['Can someone else still edit my answers?', 'Yes. Answers are saved as real form values, so they stay editable in other PDF apps.'], ['Is my information sent anywhere?', 'No. Your answers stay in your browser unless you use the optional AI assistant.']],
  },
  {
    slug: 'redact-pdf', task: 'redact', icon: 'i-redact', name: 'Redact a PDF',
    title: 'Redact a PDF Free, Permanently: Open PDF Editor',
    description: 'Permanently remove names, numbers and other sensitive details from a PDF in your browser. Free, no upload, no account.',
    h1: 'Redact a PDF for real', blurb: 'Permanently remove sensitive parts',
    lede: 'Black boxes alone can be removed again. Here, everything under a redaction is deleted for good before you share the file.',
    steps: [['Open your PDF', 'Choose the PDF. Sensitive files never leave your device.'], ['Mark what to remove', 'Choose Redact and drag over every name, number or picture that must go.'], ['Download', 'The redacted pages are saved with the hidden parts removed.']],
    points: ['Removes text and pictures under each box', 'Works on any part of the page', 'Check the result before sharing', 'Clear the metadata and comments too'],
    note: 'Pages with a redaction are saved as pictures, so their text can no longer be selected or searched. Bookmarks, metadata and the file name aren’t redacted, so check those as well.',
    faq: [['Can the redacted text be recovered?', 'No. Each page with a redaction is saved as a picture with the hidden part removed, so nothing remains underneath.'], ['Why is it safer than a black rectangle?', 'A drawn rectangle only covers the text, which can still be copied. Redact removes it.'], ['Is the file uploaded to redact it?', 'No. Redaction happens in your browser, which matters most for sensitive files.']],
  },
  {
    slug: 'rearrange-pdf-pages', task: 'pages', icon: 'i-pages', name: 'Rearrange PDF pages',
    title: 'Rearrange, Rotate and Delete PDF Pages Free: Open PDF Editor',
    description: 'Drag PDF pages into order, rotate or delete them, and add blank pages in your browser. Free, no upload, no watermark.',
    h1: 'Rearrange the pages of a PDF', blurb: 'Reorder, rotate, delete or insert pages',
    lede: 'See every page side by side, drag them into order, and rotate or delete the ones you don’t need.',
    steps: [['Open your PDF', 'Choose the PDF. Thumbnails of every page appear.'], ['Arrange the pages', 'Drag pages into order, or choose Arrange to see them all. Tick several to move, rotate or delete them together.'], ['Download', 'Save the PDF in its new order.']],
    points: ['Drag and drop, also on touch screens', 'Move several pages at once', 'Rotate and delete pages', 'Add blank pages or insert another PDF'],
    note: 'Page numbers you add with Page numbers follow the new order automatically.',
    faq: [['Can I move several pages at once?', 'Yes. Tick them, or Shift-click and Cmd or Ctrl-click, then drag or type their new position.'], ['Can I use the keyboard?', 'Yes. Alt with the arrow keys moves the selected pages.'], ['Does rotating lower the quality?', 'No. Rotating only changes how the page is shown, not its content.']],
  },
  {
    slug: 'merge-pdf', task: 'pages', icon: 'i-plus', name: 'Merge PDFs',
    title: 'Merge PDF Files Free, Without Uploading: Open PDF Editor',
    description: 'Insert the pages of one PDF into another and put them in order, in your browser. Free, no upload, no sign-up.',
    h1: 'Merge PDFs into one', blurb: 'Insert another PDF and put the pages in order',
    lede: 'Open one PDF, insert the others, then drag the pages into the order you want and download one file.',
    steps: [['Open the first PDF', 'Choose the PDF that should come first.'], ['Insert the others', 'Click Insert PDF below the pages and choose the files to add.'], ['Order and download', 'Drag the pages into order, then download the merged PDF.']],
    points: ['Insert as many PDFs as you need', 'Reorder pages from every file', 'Delete the pages you don’t want', 'Edit, sign or number the merged result'],
    note: 'Everything happens in your browser, so how large the files can be depends on your device’s memory.',
    faq: [['Is there a limit on files or pages?', 'There’s no set limit. Very large files depend on your device’s memory.'], ['Can I merge on my phone?', 'Yes, in any recent mobile browser.'], ['Are my files uploaded to merge them?', 'No. Merging happens in your browser.']],
  },
  {
    slug: 'remove-pdf-metadata', task: 'document', icon: 'i-panel', name: 'Remove PDF metadata',
    title: 'Remove Metadata from PDF Free, Online: Open PDF Editor',
    description: 'See and remove the author, dates, software and other hidden details in a PDF, plus comments and attachments. Free, no upload.',
    h1: 'Remove metadata from a PDF', blurb: 'Remove author, dates and other hidden details',
    lede: 'PDFs often carry your name, your software and the exact time you made them. See what’s inside and clear it before you share.',
    steps: [['Open your PDF', 'Choose the PDF. It isn’t uploaded.'], ['Check the details', 'Open the Metadata and privacy tab to see the title, author, dates and more.'], ['Clear and download', 'Edit any field or clear them all, then download a clean copy.']],
    points: ['Title, author, subject, keywords and dates', 'Custom properties and XMP metadata', 'Comments and the names on comments', 'Attached files'],
    note: 'Clearing metadata doesn’t change the pages themselves. To clean many PDFs at once, drop them all on the first page.',
    faq: [['What is PDF metadata?', 'Hidden details stored in the file, such as who made it, with which app and when.'], ['Does it remove everything?', 'Clear All Metadata removes the standard fields, custom properties and XMP metadata. Comments and attached files have their own Remove buttons.'], ['Can I clean several PDFs?', 'Yes. Drop several PDFs at once and download them as a ZIP.']],
  },
  {
    slug: 'add-page-numbers-to-pdf', task: 'numbers', icon: 'i-numbers', name: 'Add page numbers',
    title: 'Add Page Numbers or a Watermark to a PDF Free: Open PDF Editor',
    description: 'Number every page of a PDF or stamp a watermark across it, in your browser. Free, with no upload and no sign-up.',
    h1: 'Number your PDF pages', blurb: 'Add page numbers or a watermark',
    lede: 'Add page numbers to every page in one step, or stamp a watermark such as DRAFT or CONFIDENTIAL across them.',
    steps: [['Open your PDF', 'Choose the PDF. It stays on your device.'], ['Add numbers or a watermark', 'Choose Page numbers or Watermark and pick the style.'], ['Download', 'Download the PDF with every page numbered or marked.']],
    points: ['Numbers on every page in one step', 'Numbers follow the page order', 'Your own watermark text', 'Change the look before you download'],
    note: 'Numbers and watermarks are added on top of the page. They don’t replace numbers the PDF already has.',
    faq: [['Do the numbers update if I move pages?', 'Yes. They follow the page order, even after you rearrange pages.'], ['Can I write my own watermark?', 'Yes. Type any text, such as DRAFT or your company name.'], ['Is a watermark added to my file by the app?', 'Only one you add yourself. The editor never adds its own.']],
  },
  {
    slug: 'extract-pdf-pages', task: 'export', icon: 'i-export', name: 'Extract PDF pages',
    title: 'Extract PDF Pages or Save Them as PNG Free: Open PDF Editor',
    description: 'Save some pages of a PDF as a new PDF, or as PNG images, in your browser. Free, no upload and no sign-up.',
    h1: 'Save some pages as a new PDF or images', blurb: 'Save some pages as a PDF or images',
    lede: 'Pick the pages you need and save them as their own PDF, or as PNG images for slides, chats and websites.',
    steps: [['Open your PDF', 'Choose the PDF. It isn’t uploaded.'], ['Choose the pages', 'Choose Export pages and type the pages, such as 1-3, 5.'], ['Pick the format', 'Save them as one PDF or as PNG images.']],
    points: ['Any pages, in any combination', 'One PDF or one PNG per page', 'Includes your edits and signatures', 'Leaves the original PDF as it was'],
    note: 'PNG images are pictures of the pages, so their text can’t be selected.',
    faq: [['How do I choose the pages?', 'Type page numbers and ranges, such as 1-3, 5, 8.'], ['Are my edits included?', 'Yes. Exported pages include the changes you made.'], ['Is the file uploaded to convert it?', 'No. Pages are exported in your browser.']],
  },
  {
    slug: 'ai-pdf-editor', task: 'ai', icon: 'i-ask', name: 'AI PDF editor', how: 'How to use the AI PDF editor',
    title: 'AI PDF Editor: Edit a PDF by Describing the Change',
    description: 'Describe a change, such as "change every 2024 to 2025", and approve each edit before it’s made. Uses your own Anthropic API key.',
    h1: 'Edit a PDF by describing the change', blurb: 'Describe the change, then approve it',
    lede: 'Type what should change, in your own words. Every change is listed and marked on the page, so you approve it before anything happens.',
    steps: [['Open your PDF', 'Choose the PDF and click Edit with AI.'], ['Describe the change', 'For example "change every 2024 to 2025" or "rotate page 3 and delete page 5".'], ['Approve it', 'Untick what you don’t want, compare before and after, then apply.']],
    points: ['Change, restyle, move and delete text', 'Color rows, highlight and redact', 'Rotate, move, add and delete pages', 'Rename the file and edit the metadata'],
    note: 'The assistant uses your own Anthropic API key, and Anthropic bills you per instruction. It sends the text and details of the chosen pages, not the PDF file or its pictures.',
    faq: [['Do I need an API key?', 'Yes. Create one in the Claude Console and paste it into the panel. By default it’s kept in memory only.'], ['What does it cost?', 'The editor is free. Anthropic charges your account for each instruction, and longer documents cost more.'], ['Can it make mistakes?', 'Yes, which is why every change is listed and marked for approval first. Untick anything that’s wrong before you apply.']],
  },
];

// Each page's colors follow the first page's task previews.
const TONE = { edit: 'mint', sign: 'blue', form: 'blue', redact: 'sand', pages: 'mint', document: 'rose', numbers: 'sand', export: 'blue', ai: 'mint' };
const esc = (t) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function structuredFor(tool, url) {
  const page = url + tool.slug + '/';
  return {
    '@context': 'https://schema.org',
    '@graph': [
      { '@type': 'WebPage', '@id': page, url: page, name: tool.title, description: tool.description, isPartOf: { '@id': url + '#website' }, about: { '@id': url + '#app' }, inLanguage: 'en' },
      { '@type': 'BreadcrumbList', itemListElement: [{ '@type': 'ListItem', position: 1, name: 'Open PDF Editor', item: url }, { '@type': 'ListItem', position: 2, name: tool.name, item: page }] },
      { '@type': 'HowTo', name: tool.h1, step: tool.steps.map(([name, text], i) => ({ '@type': 'HowToStep', position: i + 1, name, text })) },
      { '@type': 'FAQPage', mainEntity: tool.faq.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })) },
    ],
  };
}

// The page for one task. sprite is the icon set from index.html; url is the site's address or ''.
function render(tool, { sprite, footer, url }) {
  const start = `/?task=${tool.task}`;
  const head = url ? `  <link rel="canonical" href="${url}${tool.slug}/">
  <meta property="og:type" content="website">
  <meta property="og:site_name" content="Open PDF Editor">
  <meta property="og:url" content="${url}${tool.slug}/">
  <meta property="og:title" content="${esc(tool.h1)}">
  <meta property="og:description" content="${esc(tool.description)}">
  <meta property="og:image" content="${url}icons/share.png">
  <meta name="twitter:card" content="summary_large_image">
  <script type="application/ld+json">${JSON.stringify(structuredFor(tool, url)).replace(/</g, '\\u003c')}</script>
` : '';
  const others = TOOLS.filter((t) => t !== tool);
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'">
  <meta name="color-scheme" content="light dark">
  <title>${esc(tool.title)}</title>
  <meta name="description" content="${esc(tool.description)}">
  <meta name="theme-color" content="#f3f5f4" media="(prefers-color-scheme: light)">
  <meta name="theme-color" content="#121816" media="(prefers-color-scheme: dark)">
  <link rel="icon" href="/icons/icon.svg" type="image/svg+xml">
  <link rel="icon" href="/icons/icon-48.png" sizes="48x48">
  <link rel="apple-touch-icon" href="/icons/icon-180.png">
  <link rel="stylesheet" href="/styles.css">
${head}</head>
<body class="tool-page">
${sprite}
  <div class="start">
    <header class="site-top"><a class="brand" href="/">${BRAND}Open PDF Editor</a><nav aria-label="Main"><a href="#how">How it works</a><a href="#tools">All tools</a><a href="#questions">Questions</a></nav><a class="quiet" href="${start}">Choose a PDF</a></header>
    <main>
      <div class="hero" data-tone="${TONE[tool.task]}">
        <svg class="line-work" aria-hidden="true"><use href="#line-work"/></svg>
        <div class="hero-text">
          <p class="eyebrow"><svg class="icon" aria-hidden="true"><use href="#${tool.icon}"/></svg>${esc(tool.name)}, free</p>
          <h1>${esc(tool.h1)}</h1>
          <p>${esc(tool.lede)}</p>
          <div class="hero-actions"><a class="primary" href="${start}">Choose a PDF</a>${tool.task === 'ai' ? '' : `<a class="try" href="${start}&amp;sample">Try a sample</a>`}</div>
          <ul class="ticks"><li>Free</li><li>No upload</li><li>No watermark added</li></ul>
        </div>
        ${ART[tool.task === 'pages' && tool.slug === 'merge-pdf' ? 'merge' : tool.task]}
      </div>

      <section id="how" class="steps" aria-labelledby="how-title">
        <h2 id="how-title">${esc(tool.how || 'How to ' + tool.name[0].toLowerCase() + tool.name.slice(1))}</h2>
        <ol>${tool.steps.map(([title, text]) => `
          <li><h3>${esc(title)}</h3><p>${esc(text)}</p></li>`).join('')}
        </ol>
      </section>

      <section class="can" aria-labelledby="can-title">
        <div><h2 id="can-title">What you can do</h2>
        <ul class="points">${tool.points.map((p) => `<li>${esc(p)}</li>`).join('')}</ul></div>
        <aside class="note-card"><h3>Good to know</h3><p>${esc(tool.note)}</p><p><a href="/privacy.html">How your files are handled</a></p></aside>
      </section>

      <section id="questions" class="questions" aria-labelledby="questions-title">
        <h2 id="questions-title">Questions</h2>
        ${tool.faq.map(([q, a]) => `<details><summary>${esc(q)}</summary><p>${esc(a)}</p></details>`).join('\n        ')}
      </section>

      <section id="tools" class="more" aria-labelledby="tools-title">
        <h2 id="tools-title">More free PDF tools</h2>
        <ul class="tool-list">${others.map((t) => `
          <li><a href="/${t.slug}/"><svg class="icon" aria-hidden="true"><use href="#${t.icon}"/></svg><span><strong>${esc(t.name)}</strong>${esc(t.blurb)}</span></a></li>`).join('')}
          <li><a href="/"><svg class="icon" aria-hidden="true"><use href="#i-batch"/></svg><span><strong>Everything else</strong>See every feature on the first page</span></a></li>
        </ul>
      </section>

      <section class="close" aria-labelledby="close-title">
        <svg class="line-work" aria-hidden="true"><use href="#line-work"/></svg>
        <div><h2 id="close-title">${tool.task === 'ai' ? 'Describe your first change' : esc(tool.name) + ' now'}</h2><p>Free, with no account and nothing to install.</p><div class="hero-actions"><a class="primary" href="${start}">Choose a PDF</a></div></div>
      </section>
    </main>
${footer}
  </div>
</body>
</html>
`;
}

const BRAND = '<svg class="brand-mark" viewBox="0 0 32 32" aria-hidden="true"><path d="M7 1.5h13.5L28 9v19.5a2 2 0 01-2 2H7a2 2 0 01-2-2v-25a2 2 0 012-2z" fill="var(--accent)"/><path d="M20.5 1.5V7a2 2 0 002 2H28z" fill="var(--accent-soft)"/><path d="M10 13.5h12M10 21.5h5" stroke="var(--on-accent)" stroke-width="2.6" stroke-linecap="round"/><path d="M19.5 18v7" stroke="var(--accent-soft)" stroke-width="2.4" stroke-linecap="round"/></svg>';

module.exports = { TOOLS, ART, render, structuredFor };
