# Open PDF Editor

**Edit a PDF without uploading it.** Fix text, sign, redact, fill in forms and reorder pages, all inside your browser. It's free and open source, needs no account, and adds no watermark.

![The first page of Open PDF Editor, with buttons to choose a PDF or try a sample](docs/home.png)

**On this page:** [About](#about) · [What it can do](#what-it-can-do) · [Get started](#get-started) · [Guide](#guide) · [Edit with AI](#edit-with-ai) · [How the API key is protected](#how-the-api-key-is-protected) · [Put it online](#put-it-online) · [Limits](#limits-and-good-to-know) · [For developers](#for-developers) · [Author](#author) · [License](#license)

## About

Many online PDF tools ask you to send them your file first. That's a problem when the file is a contract, an invoice or a medical form. Open PDF Editor is a web page that does the work on your own computer, so the file never leaves it. The optional AI assistant sends text from the PDF to Anthropic, but only when you give it an instruction.

- **Private:** there's no server behind it. Your PDF is opened, changed and saved by your browser.
- **Works offline:** download the folder and double-click one file. There's nothing to install.
- **Edits the real text:** it removes the old characters from the PDF and writes the new ones in the same font, size and color wherever it can, including inside tables.
- **AI if you want it:** describe a change in your own words, then approve each edit before it's made. This is the only part that goes online, and it uses your own Anthropic API key.

## What it can do

| | |
|---|---|
| **Text** | Change or delete existing text, add new text, set the font, size, color and alignment |
| **Mark up** | Highlight, draw, and add rectangles, ellipses, lines, arrows and pictures |
| **Sign and fill in** | Draw a signature and complete PDF forms |
| **Redact** | Permanently remove anything that must not be seen |
| **Pages** | Reorder, rotate, delete, add blank pages, insert another PDF, export pages as PDF or PNG |
| **Number and stamp** | Add page numbers or a watermark to every page |
| **Metadata and privacy** | Edit or clear the title, author, dates and other details, comments and attached files |
| **Several files** | Change the metadata and names of many PDFs at once |
| **AI assistant** | Change text, pages, form answers and metadata by describing what you want |

It also works on phones, and follows your light or dark setting.

<img src="docs/phone.png" alt="Open PDF Editor on a phone: the first page in light mode and the AI assistant's list of changes in dark mode" width="520">

## Get started

1. [Download this project](https://github.com/abujobayer0/OpenPDF-Editor/archive/refs/heads/main.zip), unzip it and keep its files together.
2. Double-click `index.html`. It opens in your default browser.
3. Choose a PDF, drop one on the page, or click **Try a sample**.

With very large PDFs, a local server keeps the page more responsive. Run this in the project folder, then open <http://localhost:8000>:

```bash
python3 -m http.server 8000 --bind 127.0.0.1
```

## Guide

Your original file is never changed. **Download** saves a new copy under the name at the top left, which you can edit.

### Change text

![Changing the name of an item in a table, with the text settings on the right](docs/edit.png)

1. Choose **Edit text**. Everything you can change gets a thin outline.
2. Click a line or a table cell and type. Clear the text to delete it.
3. Use the panel on the right to change the font, size, color or alignment.

### All tools

| Tool | Key | What it does |
|---|---|---|
| Select | V | Move, resize, restyle or delete anything you added |
| Edit text | E | Change or delete a line of text, or a table cell, already in the PDF |
| Add text | T | Type new text |
| Highlight, Draw | H, D | Mark up the page |
| Rectangle, Ellipse, Line, Arrow | R, O, L, A | Shapes. Hold Shift for squares, circles and straight lines |
| Image, Sign | | Place a picture or a drawn signature |
| Fill form | | Complete the fields in a PDF form. Shown only when the PDF has fields |
| Page numbers, Watermark | | Add a number or the same text to every page |
| Redact | X | Permanently remove an area |

**Shortcuts:** Cmd/Ctrl+Z undoes, Shift+Cmd/Ctrl+Z redoes, Cmd/Ctrl+D duplicates, the arrow keys nudge, and Delete removes what you selected. The arrow at the top left returns to the first page, and asks first if you have changes you haven't downloaded.

### Arrange pages

![Dragging two ticked pages to a new place among all pages](docs/pages.png)

- **Drag** a thumbnail to move the page. On a touch screen, hold it briefly first.
- **Arrange** shows all pages side by side. There you can also type the position a page should move to.
- **Tick several pages** to move, rotate or delete them together. Shift-click and Cmd/Ctrl-click work too.
- **From the keyboard,** Alt with the arrow keys moves pages.
- **Blank page**, **Insert PDF** and **Export pages** are below the thumbnails.

### Check what the PDF says about you

![The Metadata and privacy tab with the title, author, keywords and other details](docs/metadata.png)

Open the **Metadata and privacy** tab to see and edit the title, author, keywords, dates and other details. You can clear them all, and remove comments, the names on comments, or attached files.

### Change several PDFs at once

Drop or choose several PDFs. Fill in only what should change in every file, or click **Clear All Metadata**. Then click **Download ZIP**.

## Edit with AI

![Five suggested changes, each with a checkbox and its old and new text, also marked on the page](docs/ai.png)

1. Open a PDF and click **Edit with AI**, or press Cmd/Ctrl+K.
2. The first time, paste your own Anthropic API key. You can create one in the [Claude Console](https://platform.claude.com/settings/keys).
3. Describe the change and press Enter. For example:
   - "Change every 2024 to 2025"
   - "Make the overdue row yellow"
   - "Rotate page 3 and delete page 5"
4. Check the list. Untick what you don't want, and switch between **Original** and **Changes** to compare.
5. Choose **Apply** or **Discard**. After applying, **Undo** takes back the whole instruction at once.

If the PDF has more than one page, you can limit the instruction to **This page**. To apply changes without checking them first, turn off **Preview** at the top of the panel.

It can change, replace, restyle, move and delete text; add text and shapes; color rows; highlight, underline, strike out and redact; rotate, move, copy, add and delete pages; set page numbers, a watermark and form answers. It can also rename the file, change every metadata field including the dates, clear all metadata, and remove comments, their authors' names, or attached files. It can't change pictures that are part of the original page, or place new pictures.

- **What is sent:** your instruction, your last few instructions, the date and time, the file name, the metadata, the names of comment authors and attached files, and the text, positions, styles and form answers on the chosen pages. The PDF file and its pictures are not sent. Nothing is sent until you give an instruction.
- **Your key** is only ever sent to Anthropic. See [How the API key is protected](#how-the-api-key-is-protected).
- **Putting the app online:** each visitor uses their own key. Never put a key in these files, because everyone who opens the page could read it.
- **Cost:** Anthropic bills your account per instruction, and longer documents cost more. The model is Claude Opus 5.5, set by `MODEL` in `ai.js`.
- **Check the result.** AI can misread an instruction. Claude can also decline some requests; the app then says so and leaves the PDF as it was.

## How the API key is protected

- **By default it's never stored.** The key stays in the page's memory and is gone when you close or reload the page.
- **Remember on this device** stores an encrypted copy in this browser (AES-256-GCM). The encryption key is made from your password with PBKDF2-SHA-256, 600,000 rounds and a random salt. The password needs at least 12 characters, isn't stored, and can't be recovered. You enter it once per visit.
- **Locking:** an unlocked key locks itself after 30 minutes without an instruction, or right away with **Lock now**. **Forget key** deletes the stored copy.
- **There is no server.** The key goes from your browser straight to `api.anthropic.com`. The version made by `node build.js` has a strict security policy: it runs only its own scripts and connects only to its own site and Anthropic. Publish that version, not the source folder.

No web page can protect a key completely. While the key is unlocked, a harmful browser extension, malware on the computer, or a changed copy of this app could read it. So:

- Use a copy of the app you trust, or run it yourself.
- Create a separate key for this app in the Claude Console and set a spending limit, so a leaked key can do little harm and is easy to delete.

## Put it online

You need [Node.js](https://nodejs.org) and any static host, such as Netlify, Cloudflare Pages or Vercel.

1. Build the site with your own web address and the email address you want shown on the privacy page:

   ```bash
   node build.js https://your-site.example you@your-site.example
   ```

2. Read `privacy.html`. It describes what the app does today, so update it if you add analytics or anything else that handles visitors' data.
3. Upload the contents of `dist/` to the root of your domain.

### Get found on Google and by AI assistants

The build adds what search engines and AI assistants look for, once you give it your web address:

- `sitemap.xml` lists the pages, and `robots.txt` points to it. Search engines and AI search tools are allowed to read the site.
- Structured data tells Google the page is a free web app, who made it, and the answers to the questions on the page.
- `llms.txt` is a short plain-text summary that AI assistants can read instead of the whole page.

To add the site to Google Search Console:

1. In [Google Search Console](https://search.google.com/search-console), add your site as a URL-prefix property and choose the HTML tag method.
2. Copy only the code from the `content="…"` part of the tag, and build with it:

   ```bash
   node build.js https://your-site.example you@your-site.example --google=YOUR_CODE
   ```

3. Upload `dist/`, then click **Verify**.
4. Under **Sitemaps**, submit `sitemap.xml`.

For Bing Webmaster Tools, which also feeds some AI assistants, add `--bing=YOUR_CODE` the same way. If you verify with a DNS record instead, you don't need either option.

The build also makes a page for each task people search for, such as `/sign-pdf/` and `/remove-pdf-metadata/`. Their text and pictures live in `tools.js`; keep every claim there true of the app.

**On Vercel,** connect the GitHub repository and change the address in `vercel.json` to your own. Vercel then runs the build and publishes `dist/` on every push, so there's nothing to upload by hand.

Run the build again after every change. `_headers` (Netlify, Cloudflare Pages) and `vercel.json` (Vercel) add security headers. Other hosts ignore them; the page's own security policy still applies.

## Limits and good to know

- **Edit text** removes the old characters from the file and draws the new ones with the PDF's own font, color, spacing and alignment. Row colors, borders and pictures behind the text stay as they were.
  - PDFs usually contain only the letters they use. If you type one that's missing, that part of the text switches to the closest of three built-in fonts (Helvetica, Times, Courier).
  - Each table cell and each line is edited separately. Paragraphs don't reflow. Text that gets too long for its cell shrinks, down to half size; press Enter to start a second line instead.
  - If the old text can't be removed, it is covered instead and the app tells you.
- **Redact** saves the whole page as a picture, so nothing underneath can be recovered. Text on that page can no longer be selected or searched. Bookmarks, metadata and the file name aren't redacted, so check those too.
- **Text in other scripts**, such as Bengali or Chinese, is saved as a sharp picture. It looks right but can't be selected. Form answers keep the real text too, but may look different if someone edits that field in another app.
- **Sign** adds a drawing of your signature. It isn't a certificate-based digital signature.
- **Clear All Metadata** also removes custom properties, XMP metadata and leftovers from earlier saves. It doesn't touch comments, attachments or the file name; those have their own controls.
- **Protected PDFs** can't be opened. Save an unprotected copy first.
- **Digitally signed PDFs** can be edited, but any change makes the signature invalid.
- **Scanned PDFs** are pictures. If the scan has a text layer, Edit text covers the old words with a patch in the background color and the app warns you that they're still in the picture. Without a text layer, Edit text finds nothing to click, but you can still add, draw and redact.
- **Some patterned backgrounds** appear as a flat pink area on screen. The saved PDF keeps the real pattern.
- **Inserted PDFs** lose links between their own pages, and their form fields may stop being fillable.

## For developers

The app is plain HTML, CSS and JavaScript, with no framework and no build step while you work on it. Edit a file and reload the page.

| File | Purpose |
|---|---|
| `index.html`, `styles.css` | The page |
| `app.js` | Opening, saving, metadata form, batch mode |
| `editor.js` | The page editor |
| `editing.js` | Applies page and object edits to the PDF |
| `ai.js` | What the assistant is told, and the checks on every edit it asks for |
| `review.js` | Splits the assistant's work into changes you can accept or reject |
| `assistant.js` | The assistant's panel |
| `vault.js` | Encrypts a remembered API key |
| `rich.js` | Shows bold text and lists in the assistant's replies |
| `sample.js` | Builds the sample PDF |
| `build.js` | Collects the files to upload in `dist/` |
| `lines.js` | Works out which text belongs together as a line or table cell |
| `text-removal.js` | Removes existing text from a page |
| `metadata.js` | Metadata, comments and attachments |
| `vendor/` | pdf-lib 1.17.1 (MIT), pdf.js 3.11.174 (Apache 2.0), fflate 0.8.2 (MIT), Anthropic SDK 1.21.0 (Apache 2.0, bundled for browsers with esbuild) |
| `test/` | Automated tests |

pdf.js stays on version 3 because later versions can't run from a double-clicked file. Its known security issue in font handling (CVE-2024-4367) is avoided by the `isEvalSupported: false` setting; keep that setting if you change the code.

### Run the tests

This needs Node.js 22 or later.

```bash
npm install --omit=optional
```

```bash
npm test
```

### Contribute

Bug reports and pull requests are welcome. Before you send one:

- Run the tests, and add one for what you changed if you can.
- Check that the app still works when you double-click `index.html`.
- Don't attach private PDFs or API keys to a report. The sample PDF in the app is a good way to show a problem.

## Author

<a href="https://github.com/abujobayer0"><img src="icons/author.png" alt="Abu Jobayer" width="96"></a>

**Abu Jobayer**, [@abujobayer0](https://github.com/abujobayer0) on GitHub

## License

MIT, see [LICENSE](LICENSE). Copyright (c) 2026 Abu Jobayer. The libraries in `vendor/` keep their own licenses, which are in that folder.
