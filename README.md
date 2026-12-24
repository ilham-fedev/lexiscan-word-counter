# LexiScan — Word & Character Counter

LexiScan counts words and characters in web pages, whole websites and uploaded documents. It is a static web app made of plain HTML, CSS and JavaScript: no framework, no build step and no server code. Everything runs in the visitor's browser.

---

## Contents

- [Features](#features)
- [Files](#files)
- [Getting started](#getting-started)
- [Input modes](#input-modes)
- [How counting works](#how-counting-works)
- [Duplicate text blocks](#duplicate-text-blocks)
- [History, totals and storage](#history-totals-and-storage)
- [Fetching web pages (CORS and proxies)](#fetching-web-pages-cors-and-proxies)
- [Options](#options)
- [Retry, recount and stop](#retry-recount-and-stop)
- [Exports](#exports)
- [Limitations](#limitations)
- [Points of discussion](#points-of-discussion)
- [Changelog](#changelog)

---

## Features

- **Four input modes:** single URL, multiple URLs, entire website, and document upload.
- **Counts:** words, characters, characters without spaces, sentences, text blocks, duplicate words and reading time (238 words per minute).
- **Duplicate detection:** finds identical text blocks (a repeated menu, footer, heading or paragraph). The "Unique text blocks only" switch decides whether totals include duplicates. Duplicate words are always shown either way.
- **Separate histories:** Web pages, Documents and each scanned website domain keep their own results, totals and duplicate detection. Totals are never mixed between them.
- **Per-domain website history:** each domain gets a card you can expand to see every URL, with its own Summary, Export CSV, Archive and Delete.
- **Stop and resume:** stop any scan, then finish everything that failed or was stopped in one click.
- **Saved in the browser:** all history survives a page refresh.
- **Exports:** a CSV with per-page figures and a TOTAL row, and a plain-text summary copied to the clipboard.
- **Responsive, dark "instrument panel" design** that works at phone width.

## Files

```
lexiscan/
├── index.html   Page structure: totals readout, input tabs, options, result sections
├── style.css    All styling (design tokens, layout, responsive rules)
├── app.js       All logic: extraction, counting, fetching, crawling, history, rendering, export
└── README.md    This file
```

External resources, loaded only when needed:

| Resource | Source | Used for |
|---|---|---|
| Chakra Petch, IBM Plex Sans, JetBrains Mono | Google Fonts | Typography, with system font fallbacks |
| pdf.js 3.11.174 | cdnjs.cloudflare.com | Reading PDF files. Loaded the first time a PDF is uploaded |

## Getting started

**Run locally:** unzip the folder and open `index.html` in a current browser (Chrome, Edge, Firefox or Safari). For the most reliable results, serve the folder over HTTP rather than opening the file directly:

```bash
cd lexiscan
python3 -m http.server 8080
# then open http://localhost:8080
```

**Deploy:** upload the folder to any static host, such as cPanel `public_html`, Netlify, Cloudflare Pages, GitHub Pages or a subfolder of a WordPress site. Nothing needs to be installed on the server.

**If you use a corsproxy.io key**, after deploying register the hosting domain in the corsproxy.io console and switch origin enforcement to "Blocked". See [Security note](#security-note-on-the-corsproxyio-key).

## Input modes

| Tab | What it does | Results go to |
|---|---|---|
| **01 Single URL** | Fetches one page and counts its visible text | Web pages |
| **02 Multiple URLs** | Counts a list of URLs, one per line. Commas and spaces also work as separators. Duplicates and invalid entries are ignored, with a live "N valid URLs" count | Web pages |
| **03 Entire website** | Finds every page of a domain and counts each one | That domain's card under Websites |
| **04 Documents** | Reads uploaded files in the browser. Files never leave the device | Documents |

### Entire website discovery

1. Reads `robots.txt` for `Sitemap:` lines.
2. Tries `sitemap_index.xml`, `sitemap.xml` and WordPress's `wp-sitemap.xml`, skipping these guesses once a real sitemap has answered.
3. Follows sitemap index files into child sitemaps, up to 80 sitemaps.
4. If no sitemap exists, crawls internal links breadth-first instead. Query strings are ignored while crawling, and links to images, media, archives, PDFs and other non-page files are skipped.
5. Stops at the **Max pages** limit (default 200).

`www.example.com` and `example.com` are treated as the same domain.

### Supported documents

| Accepted | Rejected, with a reason shown |
|---|---|
| PDF, DOCX, ODT, PPTX, RTF, TXT, MD/Markdown, HTML/HTM, CSV, TSV | Images, audio and video |
| Up to 50 MB per file | `.doc` and `.ppt` ("Save it as .docx/.pptx first") |
| | `.xls` and `.xlsx` (spreadsheets are not counted) |
| | `.pages` and `.key` ("Export it as .docx/.pptx or .pdf first") |
| | Empty files, files over 50 MB, unknown extensions |

DOCX, ODT and PPTX are unzipped in the browser with the built-in `DecompressionStream` API, so no ZIP library is needed. DOCX includes footnotes and endnotes and skips tracked deletions. PPTX reads the slides in order. RTF is parsed by a small built-in reader that skips font tables, pictures, headers and footers.

## How counting works

### What is counted

Only the **visible text** of a page is counted, never its source code. Before counting, LexiScan removes:

- All HTML tags and attributes (only the text between tags is kept).
- `<script>`, `<style>`, `<noscript>`, `<template>`, `<svg>`, `<iframe>`, `<canvas>`, `<object>`, `<embed>`, `<video>`, `<audio>` and `<map>` blocks, including inline JavaScript, JSON data and CSS.
- Elements hidden in the HTML itself: the `hidden` attribute, `aria-hidden="true"`, and inline `style="display:none"`.
- The page title, meta description and image alt text, unless those options are switched on.

With **Full page** selected, the header, menu, footer, buttons and form labels are counted, because a visitor sees them. **Main content only** counts just `<main>`, `[role="main"]`, `<article>`, `#content`, `.content` or `#main`, whichever is found first.

### Text blocks

The text is split into **text blocks**. Each block-level element (`p`, `li`, `h1`–`h6`, `div`, `td`, `th`, `button`, `label`, `blockquote`, `section` and so on) starts a new block. Inline elements (`span`, `a`, `strong`, `em`) do not split text.

Page figures are the sum of their blocks:

| Figure | Rule |
|---|---|
| Words | Space-separated tokens that contain a letter or digit, the same rule as Microsoft Word. Chinese, Japanese, Thai, Lao, Khmer and Myanmar text is split into real words with the browser's `Intl.Segmenter` |
| Characters | Grapheme clusters, so an emoji or accented letter counts as one character. Line breaks between blocks are not counted, matching Word |
| Characters, no spaces | Characters minus all whitespace |
| Sentences | `Intl.Segmenter` sentence boundaries, with a regular-expression fallback |
| Text blocks | Number of blocks containing a letter or digit |
| Reading time | Words ÷ 238 |

## Duplicate text blocks

### How a block is identified

Each block's text is trimmed and its spaces are collapsed, then the whole text is fingerprinted with a 53-bit hash (cyrb53). Two blocks are duplicates only if their text is **exactly the same, character for character**, including capitalisation, digits and punctuation.

| Block | Result | Why |
|---|---|---|
| `my book on the table` | Unique | First time seen |
| `My book on the table 2` | Unique | Extra "2", so different text |
| `My book on the table` | Unique | Capital "M", so different from the first |
| `my book on the table` (again) | **Duplicate** | Identical to the first block |

Matching is all-or-nothing per block: a block that contains another block's words is not partly subtracted.

### How duplicates are counted

Pages are walked in order. The first time a block appears it is unique, and every later identical copy is a duplicate, whether it is on another page or on the same page. Detection runs **within one set only**: a website domain, the Web pages list, or the Documents list. A paragraph that appears both on a web page and in a document is not a duplicate.

### The "Unique text blocks only" switch

| Switch | Totals | Label |
|---|---|---|
| Off (default) | Everything, duplicates included | "Total words … includes N duplicate words" |
| On | Every figure excludes repeated blocks: words, characters, characters without spaces, sentences, text blocks, reading time and domain cards | "Unique words … N duplicate words excluded" |

Duplicate words are **always shown** whatever the switch setting: in the top readout (with the percentage of all words), on domain cards and list stats lines, in the Duplicates column of each row, in summaries and in CSV exports. Switching only changes how totals are added up; nothing is fetched again. The setting is remembered.

## History, totals and storage

### Three kinds of history

| Section | Contains | Own totals and duplicates | Actions |
|---|---|---|---|
| **Websites** | One card per domain, expandable to all its URLs | Yes, per domain | Retry failed, Summary, Export CSV, Archive/Restore, Delete (with confirmation) |
| **Web pages** | Single URL and Multiple URLs results | Yes | Retry failed, Summary, Export CSV, Clear list (with confirmation) |
| **Documents** | Uploaded files | Yes | Retry failed, Summary, Export CSV, Clear list (with confirmation) |

Scanning a domain again replaces that domain's previous results and moves its card to the top. Archived domains move under "Show archived (N)" and keep their data, summary and export.

### Top readout

The big readout shows **one set at a time**. The "Showing totals for" selector switches between Web pages, Documents and each domain. It also follows the active tab: Single and Multiple URLs show Web pages, Documents shows Documents, and Entire website shows the current domain. The set being shown gets a highlighted border.

### Browser storage

History is saved in the browser's `localStorage`. It is private to that browser and device and is not shared with other visitors.

| Key | Contents |
|---|---|
| `lexiscan:sites` | All website domains and their pages |
| `lexiscan:pages` | Web pages list |
| `lexiscan:docs` | Documents list |
| `lexiscan:opts` | Options |
| `lexiscan:mode` | Last used tab |
| `lexiscan:multi` | Unsent Multiple URLs text |

To keep storage small, each distinct text block is stored **once per set** in a shared dictionary, and each page keeps only its list of block IDs. A footer repeated on 200 pages is stored once. Extracted text and uploaded files themselves are not stored.

`localStorage` holds about 5 MB per site, roughly 20,000–30,000 saved URLs. The app warns when storage is full; export and delete old domains to free space.

**Migration:** an old combined `lexiscan:list` (from the version that had one "Pages & documents" list) is split automatically into Web pages and Documents on first load, then deleted. A saved fetch method that no longer exists, such as CodeTabs, falls back to Auto.

## Fetching web pages (CORS and proxies)

Browsers block a page from reading most other websites (CORS). LexiScan handles this with a fetch chain:

| Fetch method | Behaviour |
|---|---|
| **Auto** (default) | Direct fetch, then corsproxy.io (with your API key, if set), then AllOrigins. Remembers whichever route worked last and tries it first |
| Direct only | Works only for sites that allow CORS |
| corsproxy.io only | `https://corsproxy.io/?key=KEY&url=…` (`key` is omitted when none is set) |
| AllOrigins only | `https://api.allorigins.win/raw?url=…` |
| Custom proxy | Your own proxy URL. Use `{url}` as a placeholder, or the target URL is appended |

Each request times out after 25 seconds. A 404 or 410 stops the chain early, and image, video, audio and font responses are rejected.

### corsproxy.io account

- No API key ships with the app. Enter your own in Options → "corsproxy.io API key"; it is saved in that browser only.
- The **Free** plan allows 10,000 requests and 1 GB of bandwidth per month, browser requests only, which is what LexiScan makes.
- Each page fetched through the proxy uses one request. A website scan uses a few extra for robots.txt and sitemaps. Sites that allow direct fetches use no proxy quota.

### Security note on the corsproxy.io key

Any key in front-end JavaScript can be read by anyone who views the page source, so never hardcode one. To restrict your key to your own site:

1. Open the corsproxy.io console → **Manage origins** and add the hosting domain.
2. Switch **Origin enforcement** from "Monitoring" to **"Blocked"**, so only your domain can use the key.

## Options

| Option | Default | Notes |
|---|---|---|
| Page content | Full page | Or Main content only |
| Fetch method | Auto | See above |
| corsproxy.io API key | Empty | Shown for Auto and corsproxy.io only |
| Custom proxy URL | — | Shown for Custom proxy |
| Max pages (entire website) | 200 | 1–5,000 |
| Parallel requests | 4 | 1–10. Documents are always read 2 at a time |
| Include page title & meta description | Off | |
| Include image alt text | Off | |
| Unique text blocks only | Off | In the top readout, not under Options |

All options are remembered in the browser.

## Retry, recount and stop

- **Stop** cancels the running scan. Pages already counted are kept. Pages that hadn't run yet, or were mid-fetch, are marked **Stopped**.
- For an interrupted link-following crawl, pages that were found but not visited yet are kept as Stopped rows (up to the page limit), so a retry continues from there.
- After a stop, or a run that ends with failures, the progress panel shows **"Retry N failed"** and **Dismiss**. Each section and domain card also shows its own retry button.
- **Retry** reruns every failed and stopped item in one batch, using the parallel setting.
- **Recount duplicates** appears for pages counted before duplicate tracking existed. They show "needs recount" in the Duplicates column. A page whose content is entirely unique has a real value of 0 duplicates and gets no button.
- Failed documents keep their file in memory so they can be retried without uploading again, until the page is refreshed. After a refresh, an unfinished document shows "Upload the file again".
- Each row also has its own Retry/Recount button, and ✕ to remove it.

## Exports

**Export CSV** (UTF-8 with BOM, so Excel opens it correctly) has one row per source:

`Source, Type, Status, Title / note, Words, Duplicate words, Unique words, Characters, Unique characters, Characters (no spaces), Unique characters (no spaces), Sentences, Text blocks, Error`

The final **TOTAL** row has both raw and unique figures and states which totals mode was on. File names show the set and the local time, for example:

- `lexiscan-example.com-2026-11-03-1255.csv`
- `lexiscan-pages-2026-11-03-1255.csv`
- `lexiscan-documents-2026-11-03-1255.csv`

**Summary** copies plain text to the clipboard: the counting mode, sources counted, words, duplicate words with percentage, unique (or all) words, characters, sentences, text blocks, reading time, and a per-source word list.

## Limitations

- **CSS-hidden content is counted.** LexiScan reads raw HTML without applying stylesheets, so a duplicated mobile menu, closed tabs and accordions, and modals are counted.
- **JavaScript-rendered text is missed.** Single-page apps (React or Vue without server rendering) and widgets that load later can show low or zero counts. Most WordPress sites render on the server and count correctly.
- **Bot-protection pages.** If a site returns a Cloudflare or bot-check page, that page's text is counted. Small, identical counts across many URLs usually mean this happened.
- **Scanned PDFs** have no text layer and count as 0 ("needs OCR first"). Password-protected files can't be read.
- **Public proxies** can be slow or rate-limited. AllOrigins is now the only free fallback, so corsproxy.io carries most proxied traffic.
- **Storage** is per browser and about 5 MB. Clearing browser data deletes history. Export anything you want to keep.
- **Duplicate matching is exact.** Capitalisation, punctuation or a single digit makes blocks different.

## Points of discussion

Decisions and questions raised while building the app.

**Does it count the source code?**
No. Tags, scripts, styles and hidden elements are removed first; only visible text is counted. See [What is counted](#what-is-counted) and [Limitations](#limitations).

**Does it count identical text blocks?**
Every occurrence is counted in the raw totals. On a whole-website scan, the header, menu and footer are counted again on every page, which inflates translation estimates. This led to the duplicate detection and the "Unique text blocks only" switch.

**How are near-identical blocks treated?**
They are separate. Matching is exact, so `my book on the table`, `My book on the table` and `My book on the table 2` are three unique blocks. Two looser options were discussed but not built:
1. Ignore capitalisation, so case-only differences become duplicates. This matches how most translation tools treat repeats.
2. Also ignore punctuation and numbers. Riskier, because it could merge blocks that really differ, such as prices or dates.

**Why does Retry also cover "recount"?**
Pages saved before duplicate tracking have no duplicate value. Retry is active only when a value is missing; a fully unique page has a value of 0 and needs nothing.

**Why are Web pages, Documents and each domain kept separate?**
So totals and duplicate detection never mix unrelated sources. A paragraph shared between a document and a web page is not a duplicate.

**Why was CodeTabs removed?**
The CodeTabs service (codetabs.com) shut down on 30 June 2026 and is no longer maintained.

**Why not a server-side proxy?**
The app was required to be HTML, CSS and JS only. For production use, a small proxy you control, such as a Cloudflare Worker, can be set under Options → Custom proxy to avoid depending on public services.

**Why was the Text preview removed?**
It wasn't needed. Removing it also stopped the app keeping a copy of each page's text in memory, which saves memory on large scans.

## Changelog

Version numbers were assigned afterwards to make the history easier to follow. All changes were made on 3 November 2026.

### 1.6.1
- Removed the Text show/hide button, the expandable preview row and the in-memory text preview.

### 1.6.0
- Split "Pages & documents" into two separate sections, **Web pages** and **Documents**, each with its own history, totals, duplicate detection, Retry, Summary, Export CSV and Clear list.
- Duplicate detection now runs within each list only.
- Totals selector now lists Web pages, Documents and each domain. The active set is highlighted.
- Automatic migration of the old combined list.
- Fixed the "Showing totals for" selector being empty and hidden when no website had been scanned.

### 1.5.0
- The Pages & documents list is now saved in the browser and survives a refresh, including duplicate data.
- Unfinished documents ask to be uploaded again after a refresh.

### 1.4.1
- Fixed the Pages & documents table header, which was missing the Duplicates column and so showed values under the wrong headings. All tables now share one header definition.

### 1.4.0
- Added text-block duplicate detection and the **"Unique text blocks only"** switch. Totals follow the switch; duplicate words are always shown.
- New Duplicates column, duplicate figures in the readout and domain cards, and unique columns in CSV exports.
- "Recount duplicates" for pages counted before this version.
- History stores each distinct block once per domain.
- Character counts no longer include line breaks between blocks.

### 1.3.0
- Entire-website scans now get a **history entry per domain**: an expandable list of URLs with their own totals, Summary, Export CSV, Archive/Restore and Delete.
- Totals are never added across domains. Added the "Showing totals for" selector.
- Website history saved in the browser.

### 1.2.1
- Removed the CodeTabs proxy, which shut down on 30 June 2026. Saved settings that used it fall back to Auto.

### 1.2.0
- Added bulk **Retry failed** after stopping or failures, for URL lists, website scans and documents.
- New **Stopped** status. An interrupted crawl keeps its unvisited pages for retry.

### 1.1.0
- Added the corsproxy.io API key. corsproxy.io became the first fallback in Auto mode.
- Added the "corsproxy.io API key" field under Options and a "corsproxy.io only" fetch method.

### 1.0.0
- First release: Single URL, Multiple URLs, Entire website and Documents modes.
- Words, characters, characters without spaces, sentences, paragraphs and reading time.
- Sitemap discovery with link-crawl fallback, document readers for PDF, DOCX, ODT, PPTX, RTF, TXT, MD, HTML and CSV.
- Fetch chain with public proxies, Options panel, CSV export and copy summary.
