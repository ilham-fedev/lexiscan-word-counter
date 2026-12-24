/* LexiScan — word & character counter for URLs, whole websites and documents.
   Plain JavaScript, no build step. PDF support loads pdf.js on demand. */
(() => {
  'use strict';

  /* ---------- helpers ---------- */
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const nf = new Intl.NumberFormat();
  const fmt = n => nf.format(n);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const READ_WPM = 238;

  const store = {
    get(k, d) { try { const v = localStorage.getItem('lexiscan:' + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
    set(k, v) { try { localStorage.setItem('lexiscan:' + k, JSON.stringify(v)); } catch { /* storage unavailable */ } }
  };

  /* ---------- counting ---------- */
  const hasSeg = typeof Intl !== 'undefined' && 'Segmenter' in Intl;
  const segWord = hasSeg ? new Intl.Segmenter(undefined, { granularity: 'word' }) : null;
  const segGraph = hasSeg ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;
  const segSent = hasSeg ? new Intl.Segmenter(undefined, { granularity: 'sentence' }) : null;
  // Scripts written without spaces between words
  const NO_SPACE_SCRIPT = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
  const HAS_WORDCHAR = /[\p{L}\p{N}]/u;

  function countGraphemes(s) {
    if (!segGraph) return [...s].length;
    let n = 0;
    for (const _ of segGraph.segment(s)) n++;
    return n;
  }

  function countWords(text) {
    // Whitespace-separated tokens that contain a letter or digit (matches word processors),
    // with CJK/Thai-style tokens split into real words by the browser's segmenter.
    let words = 0;
    for (const tok of text.split(/\s+/)) {
      if (!tok || !HAS_WORDCHAR.test(tok)) continue;
      if (segWord && NO_SPACE_SCRIPT.test(tok)) {
        for (const s of segWord.segment(tok)) if (s.isWordLike) words++;
      } else words++;
    }
    return words;
  }

  function countSentences(text) {
    if (segSent) {
      let n = 0;
      for (const s of segSent.segment(text)) if (HAS_WORDCHAR.test(s.segment)) n++;
      return n;
    }
    return (text.match(/[^.!?。！？]+[.!?。！？]+|[^.!?。！？]+$/g) || []).filter(x => HAS_WORDCHAR.test(x)).length;
  }

  // 53-bit string hash (cyrb53), used to recognise identical text blocks
  function hashText(str) {
    let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
    for (let i = 0; i < str.length; i++) {
      const ch = str.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
  }

  // A page is measured as a list of text blocks: each heading, paragraph, list item, cell, button…
  // Page totals are the sum of its blocks, so repeated blocks can be found and subtracted exactly.
  function countText(raw) {
    const text = normalize(raw);
    const blocks = [];
    const sum = { words: 0, chars: 0, charsNoSpace: 0, sentences: 0, paragraphs: 0 };
    for (const line of text.split('\n')) {
      const block = line.trim();
      if (!HAS_WORDCHAR.test(block)) continue;
      const b = {
        h: hashText(block),
        w: countWords(block),
        c: countGraphemes(block),
        n: countGraphemes(block.replace(/\s+/g, '')),
        s: countSentences(block)
      };
      blocks.push(b);
      sum.words += b.w; sum.chars += b.c; sum.charsNoSpace += b.n; sum.sentences += b.s; sum.paragraphs++;
    }
    return { ...sum, blocks, text };
  }

  function normalize(t) {
    return String(t || '')
      .replace(/\r\n?/g, '\n')
      .replace(/ /g, ' ')
      .replace(/[ \t\f\v]+/g, ' ')
      .replace(/ *\n */g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  /* ---------- HTML extraction ---------- */
  const BLOCK_TAGS = 'address,article,aside,blockquote,br,dd,div,dl,dt,fieldset,figcaption,figure,footer,form,h1,h2,h3,h4,h5,h6,header,hr,li,main,nav,ol,p,pre,section,table,tbody,thead,tfoot,tr,td,th,ul,option,button,label,caption,summary,details';
  const SKIP_LINK_EXT = /\.(jpe?g|png|gif|webp|avif|svg|ico|bmp|tiff?|mp4|webm|mov|avi|mp3|wav|ogg|m4a|zip|rar|7z|gz|tar|exe|dmg|apk|pdf|docx?|xlsx?|pptx?|csv|json|xml|txt|css|js|woff2?|ttf|eot)$/i;

  function extractFromHTML(html, baseUrl, opts) {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const title = (doc.querySelector('title')?.textContent || '').trim();
    const metaDesc = (doc.querySelector('meta[name="description" i]')?.getAttribute('content') || '').trim();

    // Collect internal links before stripping anything (used by the website crawler)
    const links = [];
    if (baseUrl) {
      for (const a of doc.querySelectorAll('a[href]')) {
        const href = a.getAttribute('href');
        if (!href || /^(mailto|tel|javascript|data|sms):/i.test(href) || href.startsWith('#')) continue;
        try {
          const u = new URL(href, baseUrl);
          u.hash = '';
          links.push(u.href);
        } catch { /* bad href */ }
      }
    }

    doc.querySelectorAll('script,style,noscript,template,svg,iframe,canvas,object,embed,link,meta,video,audio,map,[hidden],[aria-hidden="true"],[style*="display:none"],[style*="display: none"]').forEach(n => n.remove());

    let root = doc.body || doc.documentElement;
    if (opts.scope === 'main') {
      root = doc.querySelector('main, [role="main"], article, #content, .content, #main') || root;
    }

    const alts = opts.includeAlt
      ? [...root.querySelectorAll('img[alt]')].map(i => i.getAttribute('alt').trim()).filter(Boolean)
      : [];

    root.querySelectorAll(BLOCK_TAGS).forEach(el => { el.before('\n'); el.after('\n'); });
    const parts = [];
    if (opts.includeMeta) { if (title) parts.push(title); if (metaDesc) parts.push(metaDesc); }
    parts.push(root.textContent || '');
    if (alts.length) parts.push(alts.join('\n'));
    return { text: parts.join('\n\n'), title, links };
  }

  /* ---------- fetching ---------- */
  // corsproxy.io key: entered under Options and remembered on each device. Never hardcode one here.
  const corsKey = () => ($('#optCorsKey')?.value || '').trim();

  const PROXIES = {
    corsproxy: u => {
      const k = corsKey();
      return `https://corsproxy.io/?${k ? `key=${encodeURIComponent(k)}&` : ''}url=${encodeURIComponent(u)}`;
    },
    allorigins: u => `https://api.allorigins.win/raw?url=${encodeURIComponent(u)}`
  };
  let preferredRoute = null;
  let runController = null;

  async function fetchWithTimeout(url, ms) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(new DOMException('Timed out', 'TimeoutError')), ms);
    const outer = runController?.signal;
    const onOuter = () => ctl.abort(new DOMException('Stopped', 'AbortError'));
    outer?.addEventListener('abort', onOuter);
    try {
      return await fetch(url, { signal: ctl.signal, redirect: 'follow', credentials: 'omit' });
    } finally {
      clearTimeout(timer);
      outer?.removeEventListener('abort', onOuter);
    }
  }

  function routeChain() {
    const mode = opts().proxy;
    if (mode === 'direct') return [['direct', u => u]];
    if (mode === 'custom') {
      const tpl = opts().customProxy.trim();
      if (!tpl) throw new Error('Add a custom proxy URL under Options.');
      return [['custom', u => tpl.includes('{url}') ? tpl.replace('{url}', encodeURIComponent(u)) : tpl + encodeURIComponent(u)]];
    }
    if (PROXIES[mode]) return [[mode, PROXIES[mode]]];
    const chain = [['direct', u => u], ...Object.entries(PROXIES)];
    if (preferredRoute) chain.sort((a, b) => (b[0] === preferredRoute) - (a[0] === preferredRoute));
    return chain;
  }

  async function fetchText(url) {
    let lastErr = null;
    for (const [name, build] of routeChain()) {
      if (runController?.signal.aborted) throw new Error('Stopped');
      try {
        const res = await fetchWithTimeout(build(url), 25000);
        if (!res.ok) { lastErr = new Error(`HTTP ${res.status}`); if (res.status === 404 || res.status === 410) break; continue; }
        const ct = res.headers.get('content-type') || '';
        if (/^(image|video|audio|font)\//i.test(ct)) throw new Error('Not a text page (' + ct.split(';')[0] + ')');
        const text = await res.text();
        if (opts().proxy === 'auto') preferredRoute = name;
        return text;
      } catch (e) {
        if (runController?.signal.aborted) throw new Error('Stopped');
        lastErr = e;
      }
    }
    const msg = lastErr?.name === 'TimeoutError' ? 'Timed out'
      : /Failed to fetch|NetworkError|Load failed/i.test(lastErr?.message || '') ? 'Blocked or unreachable (try another fetch method in Options)'
      : (lastErr?.message || 'Could not fetch');
    throw new Error(msg);
  }

  /* ---------- documents ---------- */
  const DOC_TYPES = {
    txt: 'text', md: 'text', markdown: 'text', csv: 'text', tsv: 'text',
    rtf: 'rtf', html: 'html', htm: 'html',
    docx: 'docx', odt: 'odt', pptx: 'pptx', pdf: 'pdf'
  };
  const LEGACY = { doc: 'Save it as .docx first', ppt: 'Save it as .pptx first', xls: 'Spreadsheets are not counted', xlsx: 'Spreadsheets are not counted', pages: 'Export it as .docx or .pdf first', key: 'Export it as .pptx or .pdf first' };
  const MAX_FILE = 50 * 1024 * 1024;

  function extOf(name) { const m = /\.([a-z0-9]+)$/i.exec(name || ''); return m ? m[1].toLowerCase() : ''; }

  async function unzip(buffer, wanted) {
    const u8 = new Uint8Array(buffer);
    const dv = new DataView(buffer);
    let eocd = -1;
    for (let i = u8.length - 22; i >= Math.max(0, u8.length - 65558); i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('File is damaged or not a real Office document');
    const total = dv.getUint16(eocd + 10, true);
    let p = dv.getUint32(eocd + 16, true);
    const dec = new TextDecoder('utf-8');
    const out = {};
    for (let n = 0; n < total; n++) {
      if (dv.getUint32(p, true) !== 0x02014b50) break;
      const method = dv.getUint16(p + 10, true);
      const csize = dv.getUint32(p + 20, true);
      const nlen = dv.getUint16(p + 28, true), xlen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true);
      const lho = dv.getUint32(p + 42, true);
      const name = dec.decode(u8.subarray(p + 46, p + 46 + nlen));
      p += 46 + nlen + xlen + clen;
      if (!wanted(name)) continue;
      const start = lho + 30 + dv.getUint16(lho + 26, true) + dv.getUint16(lho + 28, true);
      const data = u8.subarray(start, start + csize);
      let bytes;
      if (method === 0) bytes = data;
      else if (method === 8) {
        if (typeof DecompressionStream === 'undefined') throw new Error('This browser cannot read Office files. Use a current Chrome, Edge, Firefox or Safari.');
        const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
        bytes = new Uint8Array(await new Response(stream).arrayBuffer());
      } else continue;
      out[name] = dec.decode(bytes);
    }
    return out;
  }

  const parseXML = s => new DOMParser().parseFromString(s, 'application/xml');

  function wordXmlText(xml) {
    const doc = parseXML(xml);
    const paras = [];
    for (const p of doc.getElementsByTagName('w:p')) {
      let line = '';
      const walk = node => {
        for (const c of node.childNodes) {
          if (c.nodeType !== 1) continue;
          const tag = c.nodeName;
          if (tag === 'w:t') line += c.textContent;
          else if (tag === 'w:tab') line += '\t';
          else if (tag === 'w:br' || tag === 'w:cr') line += '\n';
          else if (tag === 'w:p') continue; // nested paragraphs are handled on their own
          else if (tag === 'w:del' || tag === 'w:instrText') continue;
          else walk(c);
        }
      };
      walk(p);
      paras.push(line);
    }
    return paras.join('\n');
  }

  async function docxText(buf) {
    const files = await unzip(buf, n => /^word\/(document|footnotes|endnotes)\.xml$/.test(n));
    if (!files['word/document.xml']) throw new Error('No document body found in this .docx');
    return ['word/document.xml', 'word/footnotes.xml', 'word/endnotes.xml'].filter(k => files[k]).map(k => wordXmlText(files[k])).join('\n\n');
  }

  async function odtText(buf) {
    const files = await unzip(buf, n => n === 'content.xml');
    if (!files['content.xml']) throw new Error('No content found in this .odt');
    const doc = parseXML(files['content.xml']);
    const out = [];
    const nodes = [...doc.getElementsByTagName('text:p'), ...doc.getElementsByTagName('text:h')];
    // keep document order
    nodes.sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) ? -1 : 1);
    for (const n of nodes) {
      let s = '';
      const walk = node => {
        for (const c of node.childNodes) {
          if (c.nodeType === 3) s += c.nodeValue;
          else if (c.nodeType === 1) {
            if (c.nodeName === 'text:s') s += ' '.repeat(+c.getAttribute('text:c') || 1);
            else if (c.nodeName === 'text:tab') s += '\t';
            else if (c.nodeName === 'text:line-break') s += '\n';
            else if (c.nodeName === 'text:p' || c.nodeName === 'text:h') continue;
            else walk(c);
          }
        }
      };
      walk(n);
      out.push(s);
    }
    return out.join('\n');
  }

  async function pptxText(buf) {
    const files = await unzip(buf, n => /^ppt\/slides\/slide\d+\.xml$/.test(n));
    const names = Object.keys(files).sort((a, b) => +a.match(/(\d+)\.xml$/)[1] - +b.match(/(\d+)\.xml$/)[1]);
    if (!names.length) throw new Error('No slides found in this .pptx');
    return names.map(name => {
      const doc = parseXML(files[name]);
      return [...doc.getElementsByTagName('a:p')].map(p => [...p.getElementsByTagName('a:t')].map(t => t.textContent).join('')).join('\n');
    }).join('\n\n');
  }

  function rtfText(rtf) {
    const IGNORE = new Set(['fonttbl', 'colortbl', 'stylesheet', 'info', 'pict', 'header', 'footer', 'headerl', 'headerr', 'footerl', 'footerr', 'themedata', 'colorschememapping', 'latentstyles', 'datastore', 'xmlnstbl', 'listtable', 'listoverridetable', 'rsidtbl', 'generator', 'filetbl', 'object', 'fldinst', 'mmathPr', 'pgdsctbl']);
    const SYM = { par: '\n', line: '\n', sect: '\n', page: '\n', row: '\n', tab: '\t', cell: ' ', emdash: '—', endash: '–', lquote: '‘', rquote: '’', ldblquote: '“', rdblquote: '”', bullet: '•', emspace: ' ', enspace: ' ' };
    let out = '', ignore = false, uc = 1, skip = 0, i = 0;
    const stack = [];
    const n = rtf.length;
    const emit = ch => { if (ignore) return; if (skip > 0) { skip--; return; } out += ch; };
    while (i < n) {
      const c = rtf[i];
      if (c === '{') { stack.push([ignore, uc]); i++; continue; }
      if (c === '}') { const s = stack.pop(); if (s) [ignore, uc] = s; i++; continue; }
      if (c === '\\') {
        const nx = rtf[i + 1];
        if (nx === '\\' || nx === '{' || nx === '}') { emit(nx); i += 2; continue; }
        if (nx === '*') { ignore = true; i += 2; continue; }
        if (nx === "'") { emit(String.fromCharCode(parseInt(rtf.substr(i + 2, 2), 16) || 32)); i += 4; continue; }
        if (nx === '~') { emit(' '); i += 2; continue; }
        if (nx === '\n' || nx === '\r') { emit('\n'); i += 2; continue; }
        const m = /^\\([a-zA-Z]+)(-?\d+)? ?/.exec(rtf.slice(i, i + 48));
        if (!m) { i += 2; continue; }
        i += m[0].length;
        const word = m[1], arg = m[2];
        if (IGNORE.has(word)) { ignore = true; continue; }
        if (ignore) continue;
        if (word === 'uc') uc = parseInt(arg ?? '1', 10);
        else if (word === 'u') { let code = parseInt(arg, 10); if (code < 0) code += 65536; out += String.fromCharCode(code); skip = uc; }
        else if (SYM[word]) { skip = 0; out += SYM[word]; }
        continue;
      }
      if (c === '\r' || c === '\n') { i++; continue; }
      emit(c);
      i++;
    }
    return out;
  }

  let pdfjsPromise = null;
  function loadPdfJs() {
    if (window.pdfjsLib) return Promise.resolve(window.pdfjsLib);
    if (pdfjsPromise) return pdfjsPromise;
    const base = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/';
    pdfjsPromise = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = base + 'pdf.min.js';
      s.onload = () => {
        if (!window.pdfjsLib) return reject(new Error('PDF reader failed to load'));
        window.pdfjsLib.GlobalWorkerOptions.workerSrc = base + 'pdf.worker.min.js';
        resolve(window.pdfjsLib);
      };
      s.onerror = () => { pdfjsPromise = null; reject(new Error('Could not load the PDF reader. Check your connection.')); };
      document.head.appendChild(s);
    });
    return pdfjsPromise;
  }

  async function pdfText(buf, onPage) {
    const pdfjs = await loadPdfJs();
    const pdf = await pdfjs.getDocument({ data: new Uint8Array(buf), isEvalSupported: false }).promise;
    const pages = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const tc = await page.getTextContent();
      let s = '';
      for (const it of tc.items) { s += it.str; if (it.hasEOL) s += '\n'; else if (it.str && !/\s$/.test(it.str)) s += ''; }
      pages.push(s);
      onPage?.(i, pdf.numPages);
    }
    return { text: pages.join('\n\n'), pages: pdf.numPages };
  }

  async function readDocument(file, row) {
    const type = DOC_TYPES[extOf(file.name)];
    switch (type) {
      case 'text': return { text: await file.text() };
      case 'html': return { text: extractFromHTML(await file.text(), null, opts()).text };
      case 'rtf': return { text: rtfText(await file.text()) };
      case 'docx': return { text: await docxText(await file.arrayBuffer()) };
      case 'odt': return { text: await odtText(await file.arrayBuffer()) };
      case 'pptx': return { text: await pptxText(await file.arrayBuffer()) };
      case 'pdf': {
        const r = await pdfText(await file.arrayBuffer(), (i, t) => { row.note = `page ${i} of ${t}`; scheduleRender(); });
        return { text: r.text, extra: `${r.pages} page${r.pages === 1 ? '' : 's'}` };
      }
      default: throw new Error('Unsupported file type');
    }
  }


  /* ---------- state ---------- */
  // Two independent lists, each with its own totals, duplicates and history
  const lists = { pages: [], docs: [] };   // pages: single URL + URL lists · docs: uploaded documents
  const LISTS = {
    pages: { title: 'Web pages', unit: 'page', file: 'pages', summary: 'web pages' },
    docs: { title: 'Documents', unit: 'document', file: 'documents', summary: 'documents' }
  };
  const LIST_KEYS = Object.keys(LISTS);
  let sites = [];           // entire-website scans: one entry per domain, saved on this device
  let seq = 0;
  let busy = false;
  let view = { type: 'pages' };         // what the totals readout shows: 'pages', 'docs', or one domain ('site')
  let lastRunRows = () => lists.pages;  // rows the progress panel's "Retry failed" acts on
  let showArchived = false;
  let dataVersion = 0;                  // bumps whenever counted text changes, so duplicate totals recompute
  const uniqueMode = () => $('#optUnique').checked;

  function opts() {
    return {
      scope: $('#optScope').value,
      proxy: $('#optProxy').value,
      customProxy: $('#optCustomProxy').value,
      maxPages: Math.max(1, Math.min(5000, parseInt($('#optMax').value, 10) || 200)),
      concurrency: Math.max(1, Math.min(10, parseInt($('#optConc').value, 10) || 4)),
      includeMeta: $('#optMeta').checked,
      includeAlt: $('#optAlt').checked
    };
  }

  function newRow(source, kind, extra = {}) {
    return { id: ++seq, source, kind, status: 'queued', words: 0, chars: 0, charsNoSpace: 0, sentences: 0, paragraphs: 0, title: '', note: '', error: '', ...extra };
  }
  function addRow(source, kind, extra = {}, target = lists.pages) {
    const row = newRow(source, kind, extra);
    target.push(row);
    scheduleRender();
    return row;
  }

  function applyCount(row, text) {
    const c = countText(text);
    Object.assign(row, { words: c.words, chars: c.chars, charsNoSpace: c.charsNoSpace, sentences: c.sentences, paragraphs: c.paragraphs, blocks: c.blocks });
    dataVersion++;
    row.status = c.words === 0 ? 'empty' : 'done';
    if (c.words === 0 && !row.error) row.error = row.kind === 'pdf' ? 'No text layer found. Scanned PDFs need OCR first.' : 'No readable text found';
  }

  const normUrl = u => { try { const x = new URL(u); x.hash = ''; return x.href; } catch { return null; } };
  function toUrl(input) {
    let s = (input || '').trim();
    if (!s) return null;
    if (!/^https?:\/\//i.test(s)) s = 'https://' + s;
    try {
      const u = new URL(s);
      if (!/^https?:$/.test(u.protocol) || !u.hostname.includes('.')) return null;
      u.hash = '';
      return u.href;
    } catch { return null; }
  }

  async function processUrl(row) {
    row.status = 'running'; row.error = ''; scheduleRender();
    try {
      const html = await fetchText(row.source);
      const looksHtml = /<\s*(html|body|head|p|div)\b/i.test(html.slice(0, 5000));
      const ex = looksHtml ? extractFromHTML(html, row.source, opts()) : { text: html, title: '', links: [] };
      row.title = ex.title;
      applyCount(row, ex.text);
      return ex.links;
    } catch (e) {
      if (runController?.signal.aborted) { row.status = 'stopped'; row.error = ''; }
      else { row.status = 'error'; row.error = e.message || 'Failed'; }
      return [];
    } finally {
      scheduleRender();
    }
  }

  async function runPool(items, limit, worker) {
    let i = 0;
    const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (i < items.length && !runController?.signal.aborted) {
        const item = items[i++];
        await worker(item);
      }
    });
    await Promise.all(runners);
  }

  /* ---------- website history (saved in this browser) ---------- */
  const bareHost = h => h.replace(/^www\./i, '').toLowerCase();
  const getSite = domain => sites.find(s => s.domain === domain);
  const allRows = () => [...lists.pages, ...lists.docs, ...sites.flatMap(s => s.rows)];
  const findRow = id => allRows().find(r => r.id === id);
  const siteIsBusy = s => s.rows.some(r => r.status === 'running' || r.status === 'queued') || (busy && s.scanning);

  // Start (or restart) the history entry for a domain. Scanning a domain again replaces its old results.
  function prepareSite(startUrl) {
    const domain = bareHost(new URL(startUrl).hostname);
    let site = getSite(domain);
    if (!site) {
      site = { domain, startUrl, createdAt: Date.now(), scannedAt: Date.now(), archived: false, open: true, rows: [] };
      sites.unshift(site);
    } else {
      sites = [site, ...sites.filter(s => s !== site)];
      Object.assign(site, { startUrl, scannedAt: Date.now(), archived: false, open: true, rows: [] });
    }
    return site;
  }

  let saveTimer = null;
  let storageWarned = false;
  // Pack a set of rows for storage. Each distinct text block is stored once in `dict`;
  // rows keep only their block ids. Uploaded files are not stored.
  function packRows(list) {
    const dict = {};
    const out = list.map(r => {
      const o = { source: r.source, kind: r.kind, status: r.status, words: r.words, chars: r.chars, charsNoSpace: r.charsNoSpace, sentences: r.sentences, paragraphs: r.paragraphs, title: r.title, note: r.note, size: r.size, error: r.error };
      if (r.blocks) o.b = r.blocks.map(b => { if (!dict[b.h]) dict[b.h] = [b.w, b.c, b.n, b.s]; return b.h; });
      return o;
    });
    return { dict, rows: out };
  }

  function unpackRows(rowsIn, dict = {}) {
    return (rowsIn || []).filter(r => r && r.source).map(({ b, ...r }) => {
      // Rows saved before duplicate tracking have no block list: their duplicates are unknown until recounted
      let blocks;
      if (Array.isArray(b) && b.every(h => dict[h])) blocks = b.map(h => { const [w, c, n, sn] = dict[h]; return { h, w, c, n, s: sn }; });
      const kind = r.kind || 'url';
      let status = r.status === 'running' || r.status === 'queued' ? 'stopped' : r.status;
      let error = r.error || '';
      // An uploaded file is gone after a reload, so an unfinished document can only be fixed by uploading it again
      if (kind !== 'url' && (status === 'stopped' || status === 'error')) {
        status = 'error';
        if (!error || error === 'Stopped') error = 'Not finished before the page was reloaded. Upload the file again.';
      }
      return newRow(r.source, kind, { ...r, kind, status, error, blocks });
    });
  }

  function saveSites() {
    if (saveTimer) return; // throttle: at most once a second while scanning
    saveTimer = setTimeout(() => {
      saveTimer = null;
      const siteData = sites.map(s => {
        const { dict, rows: packed } = packRows(s.rows);
        return { domain: s.domain, startUrl: s.startUrl, createdAt: s.createdAt, scannedAt: s.scannedAt, archived: s.archived, dict, rows: packed };
      });
      try {
        localStorage.setItem('lexiscan:sites', JSON.stringify(siteData));
        for (const k of LIST_KEYS) localStorage.setItem('lexiscan:' + k, JSON.stringify(packRows(lists[k])));
        storageWarned = false;
      } catch {
        if (!storageWarned) { toast('Browser storage is full. Export and delete old domains or clear the list so new results are kept.'); storageWarned = true; }
      }
    }, 1000);
  }

  function loadSites() {
    const data = store.get('sites', []);
    if (Array.isArray(data)) {
      sites = data.filter(s => s && s.domain && Array.isArray(s.rows)).map(s => ({
        domain: s.domain, startUrl: s.startUrl, createdAt: s.createdAt, scannedAt: s.scannedAt, archived: !!s.archived, open: false,
        rows: unpackRows(s.rows, s.dict || {})
      }));
    }
    for (const k of LIST_KEYS) {
      const saved = store.get(k, null);
      if (saved && Array.isArray(saved.rows)) lists[k] = unpackRows(saved.rows, saved.dict || {});
    }
    // One-time move from the earlier combined "pages & documents" list
    const old = store.get('list', null);
    if (old && Array.isArray(old.rows)) {
      const moved = unpackRows(old.rows, old.dict || {});
      lists.pages.push(...moved.filter(r => r.kind === 'url'));
      lists.docs.push(...moved.filter(r => r.kind !== 'url'));
      try { localStorage.removeItem('lexiscan:list'); } catch { /* storage unavailable */ }
    }
    dataVersion++;
  }

  /* ---------- run lifecycle ---------- */
  function startRun(label) {
    busy = true;
    runController = new AbortController();
    $('#progress').hidden = false;
    $('#stopBtn').hidden = false;
    $('#progRetryBtn').hidden = true;
    $('#progCloseBtn').hidden = true;
    $('#sysDot').classList.add('busy');
    $('#sysStatus').textContent = 'Scanning';
    setProgress(label, null);
    $$('form .btn.primary').forEach(b => b.disabled = true);
    scheduleRender();
  }
  function endRun(msg) {
    busy = false;
    const stopped = runController?.signal.aborted;
    runController = null;
    sites.forEach(s => { s.scanning = false; });
    $('#sysDot').classList.remove('busy');
    $('#sysStatus').textContent = 'Ready';
    $$('form .btn.primary').forEach(b => b.disabled = false);
    allRows().filter(r => r.status === 'queued' || r.status === 'running').forEach(r => { r.status = 'stopped'; r.error = ''; });
    const left = lastRunRows().filter(isRetryable).length;
    $('#stopBtn').hidden = true;
    if (stopped) {
      setProgress(`Stopped. Counted sources are kept${left ? ` · ${fmt(left)} left to retry` : ''}.`, 1);
    } else {
      setProgress(left ? `${msg} ${fmt(left)} could not be counted.` : msg, 1);
    }
    if (left) {
      // Keep the panel open with a one-click way to continue
      const rb = $('#progRetryBtn');
      rb.textContent = retryLabel(lastRunRows());
      rb.hidden = false;
      $('#progCloseBtn').hidden = false;
    } else {
      setTimeout(() => { if (!busy) $('#progress').hidden = true; }, 2600);
    }
    saveSites();
    scheduleRender();
  }

  // A counted page has no duplicate value when it was counted before duplicate tracking existed.
  // (A page whose content is entirely unique has a value: 0 duplicates.)
  const needsRecount = r => r.status === 'done' && !r.blocks && (r.kind === 'url' || !!r.file);
  const isFailed = r => (r.status === 'error' || r.status === 'stopped') && (r.kind === 'url' || !!r.file);
  // Retry covers failed/stopped sources and pages that are missing their duplicate value
  const isRetryable = r => isFailed(r) || needsRecount(r);

  function retryLabel(list) {
    const f = list.filter(isFailed).length, rc = list.filter(needsRecount).length;
    if (f && rc) return `Retry ${fmt(f)} failed + recount ${fmt(rc)}`;
    if (rc) return `Recount duplicates (${fmt(rc)})`;
    return `Retry failed (${fmt(f)})`;
  }

  async function retryFailed(list) {
    const targets = (list || lastRunRows()).filter(isRetryable);
    if (!targets.length || busy) return;
    lastRunRows = () => targets;
    targets.forEach(r => { r.status = 'queued'; r.error = ''; });
    dataVersion++;
    let done = 0;
    startRun(`Retrying 0 of ${fmt(targets.length)}`);
    const urls = targets.filter(r => r.kind === 'url');
    const docs = targets.filter(r => r.kind !== 'url');
    const tick = () => { done++; setProgress(`Retrying ${fmt(done)} of ${fmt(targets.length)}`, done / targets.length); };
    await Promise.all([
      runPool(urls, opts().concurrency, async r => { await processUrl(r); tick(); }),
      runPool(docs, 2, async r => { await processDoc(r); tick(); })
    ]);
    const ok = targets.filter(r => r.status === 'done').length;
    endRun(`Retry finished. ${fmt(ok)} of ${fmt(targets.length)} counted.`);
  }

  function setProgress(text, frac) {
    $('#progText').textContent = text;
    const bar = $('#progress .bar');
    bar.classList.toggle('indeterminate', frac === null);
    if (frac !== null) $('#progBar').style.width = Math.round(frac * 100) + '%';
  }

  async function countUrls(urls) {
    view = { type: 'pages' };
    const fresh = urls.map(u => addRow(u, 'url', {}, lists.pages));
    lastRunRows = () => fresh;
    let done = 0;
    startRun(`Counting 0 of ${fresh.length}`);
    await runPool(fresh, opts().concurrency, async row => {
      await processUrl(row);
      done++;
      setProgress(`Counting ${done} of ${fresh.length}`, done / fresh.length);
    });
    endRun(`Done. ${fresh.length} page${fresh.length === 1 ? '' : 's'} processed.`);
  }

  /* ---------- whole website ---------- */
  async function discoverSitemap(start, limit) {
    const origin = new URL(start).origin;
    const host = bareHost(new URL(start).hostname);
    const sameSite = u => { try { const x = new URL(u); return bareHost(x.hostname) === host && /^https?:$/.test(x.protocol); } catch { return false; } };
    const found = new Set();
    let maps = [];
    try {
      const robots = await fetchText(origin + '/robots.txt');
      maps = [...robots.matchAll(/^\s*sitemap:\s*(\S+)/gim)].map(m => m[1].trim());
    } catch { /* no robots.txt */ }
    const guessed = new Set([origin + '/sitemap_index.xml', origin + '/sitemap.xml', origin + '/wp-sitemap.xml'].filter(u => !maps.includes(u)));
    const queue = [...new Set([...maps, ...guessed])];
    const seen = new Set();
    let gotOne = false;
    while (queue.length && found.size < limit && seen.size < 80) {
      if (runController?.signal.aborted) break;
      const sm = queue.shift();
      if (seen.has(sm)) continue;
      seen.add(sm);
      // Once a real sitemap has answered, skip the guessed fallback locations
      if (gotOne && guessed.has(sm)) continue;
      setProgress(`${host} · reading sitemap ${sm.replace(origin, '') || sm} · ${found.size} pages found`, null);
      let xml;
      try { xml = await fetchText(sm); } catch { continue; }
      if (!/<\s*(urlset|sitemapindex)\b/i.test(xml)) continue;
      gotOne = true;
      const doc = parseXML(xml);
      const locs = [...doc.getElementsByTagNameNS('*', 'loc')].map(l => l.textContent.trim()).filter(Boolean);
      if (doc.getElementsByTagNameNS('*', 'sitemapindex').length) {
        for (const l of locs) if (!seen.has(l)) queue.push(l);
      } else {
        for (const l of locs) {
          if (found.size >= limit) break;
          const u = normUrl(l);
          if (u && sameSite(u) && !SKIP_LINK_EXT.test(new URL(u).pathname)) found.add(u);
        }
      }
    }
    return [...found];
  }

  async function scanSite(start) {
    const { maxPages, concurrency } = opts();
    const site = prepareSite(start);
    site.scanning = true;
    view = { type: 'site', domain: site.domain };
    lastRunRows = () => site.rows;
    const add = (u, extra) => addRow(u, 'url', extra, site.rows);
    startRun(`${site.domain} · looking for a sitemap…`);
    const urls = await discoverSitemap(start, maxPages);
    if (runController?.signal.aborted) return endRun('Stopped');

    if (urls.length) {
      const fresh = urls.map(u => add(u));
      let done = 0;
      setProgress(`${site.domain} · sitemap found: ${fresh.length} pages. Counting…`, 0);
      await runPool(fresh, concurrency, async row => {
        await processUrl(row);
        done++;
        setProgress(`${site.domain} · counting ${done} of ${fresh.length} (from sitemap)`, done / fresh.length);
      });
      return endRun(`Done. ${site.domain}: ${fresh.length} pages from the sitemap.`);
    }

    // No sitemap: crawl internal links breadth-first
    const host = site.domain;
    const queue = [start];
    const seen = new Set([start]);
    let done = 0, active = 0;
    setProgress(`${host} · no sitemap found. Following internal links…`, null);
    await new Promise(resolve => {
      const pump = () => {
        if (runController?.signal.aborted || (done >= maxPages) || (!queue.length && active === 0)) {
          if (active === 0) resolve();
          return;
        }
        while (active < concurrency && queue.length && done + active < maxPages) {
          const url = queue.shift();
          const row = add(url);
          active++;
          processUrl(row).then(links => {
            for (const l of links) {
              let u; try { u = new URL(l); } catch { continue; }
              if (bareHost(u.hostname) !== host || !/^https?:$/.test(u.protocol) || SKIP_LINK_EXT.test(u.pathname)) continue;
              u.search = ''; // ignore query-string variants while crawling
              const href = u.href;
              if (!seen.has(href)) { seen.add(href); queue.push(href); }
            }
          }).finally(() => {
            active--; done++;
            setProgress(`${host} · crawled ${done} page${done === 1 ? '' : 's'} · ${queue.length} queued · limit ${maxPages}`, Math.min(1, done / maxPages));
            pump();
          });
        }
        if (active === 0) resolve();
      };
      pump();
    });
    if (runController?.signal.aborted && queue.length) {
      // Keep the pages that were found but not visited yet, so "Retry failed" can finish the job
      queue.slice(0, Math.max(0, maxPages - done)).forEach(u => add(u, { status: 'stopped' }));
    }
    endRun(`Done. ${host}: ${done} page${done === 1 ? '' : 's'} crawled.`);
  }

  /* ---------- documents ---------- */
  async function handleFiles(fileList) {
    const files = [...fileList];
    const rejected = [];
    const accepted = [];
    for (const f of files) {
      const ext = extOf(f.name);
      if (/^(image|video|audio|font)\//.test(f.type)) rejected.push([f.name, 'Images, audio and video are not counted']);
      else if (LEGACY[ext]) rejected.push([f.name, LEGACY[ext]]);
      else if (!DOC_TYPES[ext]) rejected.push([f.name, ext ? `.${ext} is not a supported document type` : 'File has no extension']);
      else if (f.size > MAX_FILE) rejected.push([f.name, 'Larger than 50 MB']);
      else if (f.size === 0) rejected.push([f.name, 'File is empty']);
      else accepted.push(f);
    }
    const msg = $('#rejectMsg');
    if (rejected.length) {
      msg.innerHTML = `<strong>${rejected.length} file${rejected.length === 1 ? '' : 's'} skipped.</strong> Only documents can be counted.<ul>${rejected.map(([n, r]) => `<li>${esc(n)} — ${esc(r)}</li>`).join('')}</ul>`;
      msg.hidden = false;
    } else msg.hidden = true;
    if (!accepted.length) return;

    view = { type: 'docs' };
    const fresh = accepted.map(f => addRow(f.name, extOf(f.name), { file: f, size: f.size }, lists.docs));
    lastRunRows = () => fresh;
    let done = 0;
    startRun(`Reading 0 of ${fresh.length} documents`);
    await runPool(fresh, 2, async row => {
      await processDoc(row);
      done++;
      setProgress(`Reading ${done} of ${fresh.length} documents`, done / fresh.length);
    });
    endRun(`Done. ${fresh.length} document${fresh.length === 1 ? '' : 's'} read.`);
  }

  async function processDoc(row) {
    if (!row.file) { row.status = 'error'; row.error = 'File is no longer available. Upload it again.'; scheduleRender(); return; }
    row.status = 'running'; row.error = ''; scheduleRender();
    try {
      const r = await readDocument(row.file, row);
      row.note = r.extra || formatBytes(row.size);
      applyCount(row, r.text);
      row.file = null; // read successfully, release the file
    } catch (e) {
      row.status = 'error';
      row.note = formatBytes(row.size);
      row.error = /password/i.test(e.message || '') ? 'Password-protected file' : (e.message || 'Could not read file');
    }
    scheduleRender();
  }

  function formatBytes(b) {
    if (!b) return '';
    const u = ['B', 'KB', 'MB']; let i = 0;
    while (b >= 1024 && i < u.length - 1) { b /= 1024; i++; }
    return `${b.toFixed(i ? 1 : 0)} ${u[i]}`;
  }

  /* ---------- rendering ---------- */
  let renderQueued = false;
  function scheduleRender() {
    if (renderQueued) return;
    renderQueued = true;
    requestAnimationFrame(() => { renderQueued = false; render(); });
  }

  const STATUS_LABEL = { queued: 'Queued', running: 'Scanning', done: 'Counted', error: 'Failed', empty: 'No text', stopped: 'Stopped' };
  const dateFmt = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

  /* ---------- duplicate text blocks ---------- */
  // Walks a set of pages in order. The first time a block appears it is unique; every later
  // appearance (on the same page or another page in the set) is a duplicate.
  // Each page gets r.dup = { w, c, n, s, p }, or null when its duplicates are unknown.
  const dupCache = new WeakMap();
  function ensureDup(list) {
    const c = dupCache.get(list);
    if (c && c.v === dataVersion && c.len === list.length) return;
    const seen = new Set();
    for (const r of list) {
      if (r.status !== 'done' || !r.blocks) { r.dup = null; continue; }
      const d = { w: 0, c: 0, n: 0, s: 0, p: 0 };
      for (const b of r.blocks) {
        if (seen.has(b.h)) { d.w += b.w; d.c += b.c; d.n += b.n; d.s += b.s; d.p++; }
        else seen.add(b.h);
      }
      r.dup = d;
    }
    dupCache.set(list, { v: dataVersion, len: list.length });
  }
  const pct = (part, whole) => whole ? `${Math.round((part / whole) * 100)}%` : '0%';
  // Words for one page under the current mode
  const rowWords = r => uniqueMode() && r.dup ? r.words - r.dup.w : r.words;

  function rowHtml(r) {
    const isUrl = r.kind === 'url';
    const label = isUrl ? r.source.replace(/^https?:\/\//, '') : r.source;
    const srcHtml = isUrl
      ? `<a href="${esc(r.source)}" target="_blank" rel="noopener noreferrer" title="${esc(r.source)}">${esc(label)}</a>`
      : `<span title="${esc(r.source)}">${esc(label)}</span>`;
    const sub = r.title || r.note;
    const counted = r.status === 'done';
    let dupCell = '—';
    if (counted) {
      dupCell = r.dup
        ? (r.dup.w ? `<span class="dup" title="${pct(r.dup.w, r.words)} of this page repeats text counted earlier">${fmt(r.dup.w)}</span>` : '<span class="dup-none">0</span>')
        : '<span class="dup-unknown" title="Counted before duplicate tracking. Recount to get this value.">needs recount</span>';
    }
    return `<tr class="row" data-id="${r.id}">
      <td class="src"><span class="src-main">${srcHtml}</span>${sub ? `<span class="src-title">${esc(sub)}</span>` : ''}</td>
      <td><span class="type">${isUrl ? 'Web page' : esc(r.kind)}</span></td>
      <td><span class="pill ${r.status}">${STATUS_LABEL[r.status]}</span>${r.error && r.status !== 'running' ? `<span class="err-text">${esc(r.error)}</span>` : ''}</td>
      <td class="r">${counted ? fmt(r.words) : '—'}</td>
      <td class="r">${dupCell}</td>
      <td class="r">${counted ? fmt(r.chars) : '—'}</td>
      <td class="r">${counted ? fmt(r.charsNoSpace) : '—'}</td>
      <td><div class="row-actions">
        ${isRetryable(r) && !busy ? `<button class="linkish" data-act="retry">${needsRecount(r) ? 'Recount' : 'Retry'}</button>` : ''}
        ${r.status !== 'running' && r.status !== 'queued' ? `<button class="linkish x" data-act="remove" aria-label="Remove ${esc(label)}">✕</button>` : ''}
      </div></td>
    </tr>`;
  }

  // One header shared by the website tables and the pages & documents table, so columns always line up
  const HEAD_ROW = `<tr>
    <th scope="col">Source</th><th scope="col">Type</th><th scope="col">Status</th>
    <th scope="col" class="r">Words</th><th scope="col" class="r">Duplicates</th><th scope="col" class="r">Characters</th><th scope="col" class="r">No spaces</th>
    <th scope="col"><span class="sr-only">Actions</span></th></tr>`;
  const TABLE_HEAD = `<thead>${HEAD_ROW}</thead>`;

  function siteHtml(s) {
    const t = totals(s.rows);
    const scanning = siteIsBusy(s);
    const active = view.type === 'site' && view.domain === s.domain;
    const retry = s.rows.filter(isRetryable).length;
    const anyDone = t.sources > 0;
    const lockMsg = scanning ? ' disabled title="Wait for the scan to finish"' : '';
    const del = s.confirmDelete
      ? `<button class="btn small danger-solid" data-sact="delete"${lockMsg}>Confirm delete</button>`
      : `<button class="btn ghost small danger" data-sact="delete"${lockMsg}>Delete</button>`;
    return `<article class="site${active ? ' active' : ''}${s.archived ? ' archived' : ''}" data-domain="${esc(s.domain)}">
      <div class="site-head">
        <button class="site-toggle" data-sact="toggle" aria-expanded="${!!s.open}">
          <span class="chev" aria-hidden="true"></span>
          <span class="site-id">
            <span class="site-name">${esc(s.domain)}</span>
            <span class="site-meta">${scanning ? '<span class="pill running">Scanning</span>' : ''}${s.archived ? '<span class="tag">Archived</span>' : ''}
              <span>Scanned ${esc(dateFmt.format(s.scannedAt || Date.now()))}</span>
              <span>${fmt(s.rows.length)} URL${s.rows.length === 1 ? '' : 's'}</span>
              ${t.failed ? `<span class="warn-text">${fmt(t.failed)} not counted</span>` : ''}
              ${t.unknown ? `<span class="warn-text">${fmt(t.unknown)} need recount for duplicates</span>` : ''}
            </span>
          </span>
        </button>
        <dl class="site-stats">
          <div><dt>${t.unique ? 'Unique words' : 'Words'}</dt><dd class="num">${fmt(t.words)}</dd></div>
          <div><dt>Duplicate words</dt><dd class="num dup">${fmt(t.dupWords)}<small>${pct(t.dupWords, t.rawWords)}</small></dd></div>
          <div><dt>Characters</dt><dd class="num">${fmt(t.chars)}</dd></div>
          <div><dt>No spaces</dt><dd class="num">${fmt(t.charsNoSpace)}</dd></div>
          <div><dt>Pages counted</dt><dd class="num">${fmt(t.sources)}</dd></div>
        </dl>
        <div class="site-actions">
          ${retry && !busy && !s.archived ? `<button class="btn primary small" data-sact="retry">${retryLabel(s.rows)}</button>` : ''}
          <button class="btn ghost small" data-sact="summary"${anyDone ? '' : ' disabled'}>Summary</button>
          <button class="btn ghost small" data-sact="csv"${anyDone ? '' : ' disabled'}>Export CSV</button>
          <button class="btn ghost small" data-sact="${s.archived ? 'restore' : 'archive'}"${lockMsg}>${s.archived ? 'Restore' : 'Archive'}</button>
          ${del}
        </div>
      </div>
      ${s.open ? `<div class="table-wrap site-table">${s.rows.length
        ? `<table class="grid">${TABLE_HEAD}<tbody>${s.rows.map(rowHtml).join('')}</tbody></table>`
        : '<p class="site-empty">No pages yet.</p>'}</div>` : ''}
    </article>`;
  }

  function render() {
    // Websites
    const live = sites.filter(s => !s.archived);
    const archived = sites.filter(s => s.archived);
    $('#sitesSection').hidden = sites.length === 0;
    $('#siteCount').textContent = fmt(live.length);
    $('#siteList').innerHTML = live.length ? live.map(siteHtml).join('') : '<p class="site-empty">No active websites. Archived ones are below.</p>';
    const archBtn = $('#archToggle');
    archBtn.hidden = archived.length === 0;
    archBtn.textContent = `${showArchived ? 'Hide' : 'Show'} archived (${fmt(archived.length)})`;
    archBtn.setAttribute('aria-expanded', showArchived);
    $('#archList').hidden = !showArchived || archived.length === 0;
    $('#archList').innerHTML = showArchived ? archived.map(siteHtml).join('') : '';

    // Web pages and Documents: separate lists, each with its own totals
    for (const k of LIST_KEYS) {
      const list = lists[k];
      const sec = $(`.list-section[data-list="${k}"]`);
      const has = list.length > 0;
      sec.hidden = !has;
      sec.classList.toggle('active', view.type === k);
      const t = totals(list);
      $('[data-el="count"]', sec).textContent = fmt(list.length);
      $('[data-el="rows"]', sec).innerHTML = list.map(rowHtml).join('');
      $('[data-el="stats"]', sec).innerHTML = has ? `
        <span><b class="num">${fmt(t.words)}</b> ${t.unique ? 'unique words' : 'words'}</span>
        <span class="dup"><b class="num">${fmt(t.dupWords)}</b> duplicate (${pct(t.dupWords, t.rawWords)})</span>
        <span><b class="num">${fmt(t.chars)}</b> characters</span>
        <span><b class="num">${fmt(t.sources)}</b> ${LISTS[k].unit}${t.sources === 1 ? '' : 's'} counted</span>` : '';
      const anyDone = t.sources > 0;
      $('[data-lact="summary"]', sec).disabled = !anyDone;
      $('[data-lact="csv"]', sec).disabled = !anyDone;
      $('[data-lact="clear"]', sec).disabled = !has || list.some(r => r.status === 'running' || r.status === 'queued');
      const retryBtn = $('[data-lact="retry"]', sec);
      retryBtn.hidden = list.filter(isRetryable).length === 0;
      retryBtn.disabled = busy;
      retryBtn.textContent = retryLabel(list);
    }
    $('#empty').hidden = sites.length > 0 || LIST_KEYS.some(k => lists[k].length > 0);

    if (!busy && !$('#progRetryBtn').hidden && lastRunRows().filter(isRetryable).length === 0) {
      $('#progRetryBtn').hidden = true;
      $('#progress').hidden = true;
    }
    renderScope();
    renderTotals();
    saveSites();
  }

  /* ---------- totals (never mixed across domains) ---------- */
  function viewRows() {
    if (view.type === 'site') { const s = getSite(view.domain); if (s) return s.rows; view = { type: 'pages' }; }
    return lists[view.type] || lists.pages;
  }

  // Totals for one set of pages. With "Unique text blocks only" on, every figure
  // excludes repeated blocks; duplicate figures are always reported.
  function totals(list) {
    ensureDup(list);
    const done = list.filter(r => r.status === 'done');
    const raw = { words: 0, chars: 0, charsNoSpace: 0, sentences: 0, paragraphs: 0 };
    const dup = { words: 0, chars: 0, charsNoSpace: 0, sentences: 0, paragraphs: 0 };
    let unknown = 0;
    for (const r of done) {
      raw.words += r.words; raw.chars += r.chars; raw.charsNoSpace += r.charsNoSpace; raw.sentences += r.sentences; raw.paragraphs += r.paragraphs;
      if (r.dup) { dup.words += r.dup.w; dup.chars += r.dup.c; dup.charsNoSpace += r.dup.n; dup.sentences += r.dup.s; dup.paragraphs += r.dup.p; }
      else unknown++;
    }
    const unique = uniqueMode();
    const pick = k => unique ? raw[k] - dup[k] : raw[k];
    return {
      unique,
      words: pick('words'), chars: pick('chars'), charsNoSpace: pick('charsNoSpace'), sentences: pick('sentences'), paragraphs: pick('paragraphs'),
      rawWords: raw.words, raw, dup, dupWords: dup.words,
      uniqueWords: raw.words - dup.words,
      unknown,
      sources: done.length,
      failed: list.filter(r => r.status === 'error' || r.status === 'empty' || r.status === 'stopped').length
    };
  }

  function readTime(words) {
    const m = words / READ_WPM;
    if (m < 1) return words ? '< 1 min' : '0 min';
    if (m < 60) return `${Math.round(m)} min`;
    return `${Math.floor(m / 60)} h ${Math.round(m % 60)} min`;
  }

  let scopeKey = null; // null forces the first build, even when there are no websites yet
  function renderScope() {
    const sel = $('#scopeSelect');
    const key = sites.map(s => s.domain + (s.archived ? ':a' : '')).join('|');
    if (key !== scopeKey) {
      scopeKey = key;
      sel.innerHTML = LIST_KEYS.map(k => `<option value="${k}">${LISTS[k].title}</option>`).join('') +
        (sites.length ? `<optgroup label="Websites">${sites.map(s => `<option value="site:${esc(s.domain)}">${esc(s.domain)}${s.archived ? ' (archived)' : ''}</option>`).join('')}</optgroup>` : '');
    }
    sel.value = view.type === 'site' ? `site:${view.domain}` : view.type;
  }

  function renderTotals() {
    const list = viewRows();
    const t = totals(list);
    $('#tWordsLabel').textContent = t.unique ? 'Unique words' : 'Total words';
    animateTo($('#tWords'), t.words);
    animateTo($('#tChars'), t.chars);
    animateTo($('#tCharsNs'), t.charsNoSpace);
    animateTo($('#tSent'), t.sentences);
    animateTo($('#tPara'), t.paragraphs);
    animateTo($('#tDup'), t.dupWords);
    $('#tDupPct').textContent = `${pct(t.dupWords, t.rawWords)} of all words`;
    $('#tRead').textContent = readTime(t.words);
    const unit = view.type === 'site' ? 'page' : LISTS[view.type].unit;
    const where = view.type === 'site' ? ` of ${view.domain}` : view.type === 'pages' ? ' (web pages list)' : '';
    const parts = [];
    if (t.sources) parts.push(`Across ${fmt(t.sources)} ${unit}${t.sources === 1 ? '' : 's'}${where}`);
    else parts.push(t.failed ? `${fmt(t.failed)} ${unit}${t.failed === 1 ? '' : 's'}${where} could not be counted` : `No ${unit}s counted yet${where}`);
    if (t.sources && t.dupWords) parts.push(t.unique ? `${fmt(t.dupWords)} duplicate words excluded` : `includes ${fmt(t.dupWords)} duplicate words`);
    if (t.sources && t.failed) parts.push(`${fmt(t.failed)} not counted`);
    if (t.unknown) parts.push(`${fmt(t.unknown)} need recount for duplicates`);
    $('#tSources').textContent = parts.join(' · ');
  }

  function animateTo(el, to) {
    const from = +el.dataset.v || 0;
    el.dataset.v = to;
    cancelAnimationFrame(el._raf);
    if (reducedMotion || from === to) { el.textContent = fmt(to); return; }
    const t0 = performance.now(), dur = 650;
    const step = now => {
      const p = Math.min(1, (now - t0) / dur);
      const e = 1 - Math.pow(1 - p, 3);
      el.textContent = fmt(Math.round(from + (to - from) * e));
      if (p < 1) el._raf = requestAnimationFrame(step);
    };
    el._raf = requestAnimationFrame(step);
  }

  /* ---------- export ---------- */
  function toCSV(list) {
    const t = totals(list);
    const head = ['Source', 'Type', 'Status', 'Title / note', 'Words', 'Duplicate words', 'Unique words', 'Characters', 'Unique characters', 'Characters (no spaces)', 'Unique characters (no spaces)', 'Sentences', 'Text blocks', 'Error'];
    const q = v => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const lines = [head.join(',')];
    for (const r of list) {
      const ok = r.status === 'done';
      const d = ok ? r.dup : null;
      lines.push([
        r.source, r.kind === 'url' ? 'Web page' : r.kind, STATUS_LABEL[r.status], r.title || r.note,
        ok ? r.words : '', d ? d.w : '', d ? r.words - d.w : '',
        ok ? r.chars : '', d ? r.chars - d.c : '',
        ok ? r.charsNoSpace : '', d ? r.charsNoSpace - d.n : '',
        ok ? r.sentences : '', ok ? r.paragraphs : '',
        r.error || (ok && !d ? 'Duplicates unknown: recount this page' : '')
      ].map(q).join(','));
    }
    const R = t.raw, D = t.dup;
    lines.push(['TOTAL', '', `${t.sources} counted`, t.unique ? 'Totals mode: unique text blocks only' : 'Totals mode: all text',
      R.words, D.words, R.words - D.words, R.chars, R.chars - D.chars, R.charsNoSpace, R.charsNoSpace - D.charsNoSpace, R.sentences, R.paragraphs,
      t.unknown ? `${t.unknown} page(s) need recount for duplicates` : ''].map(q).join(','));
    return '﻿' + lines.join('\r\n');
  }

  function download(name, text, type) {
    const blob = new Blob([text], { type });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  const stamp = () => {
    const d = new Date(), p = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
  };
  const safeName = s => s.replace(/[^a-z0-9.-]+/gi, '-');

  function summaryText(list, heading, scannedAt) {
    const t = totals(list);
    const out = [
      heading,
      scannedAt ? `Scanned: ${dateFmt.format(scannedAt)}` : `Generated: ${dateFmt.format(Date.now())}`,
      `Counting: ${t.unique ? 'unique text blocks only (repeated blocks counted once)' : 'all text (duplicates included)'}`,
      `Sources counted: ${fmt(t.sources)}${t.failed ? ` (${fmt(t.failed)} not counted)` : ''}`,
      '',
      `${t.unique ? 'Unique words' : 'Words'}: ${fmt(t.words)}`,
      `Duplicate words: ${fmt(t.dupWords)} (${pct(t.dupWords, t.rawWords)} of all words)`,
      t.unique ? `All words incl. duplicates: ${fmt(t.rawWords)}` : `Unique words: ${fmt(t.uniqueWords)}`,
      `Characters: ${fmt(t.chars)}`,
      `Characters (no spaces): ${fmt(t.charsNoSpace)}`,
      `Sentences: ${fmt(t.sentences)}`,
      `Text blocks: ${fmt(t.paragraphs)}`,
      `Reading time: ${readTime(t.words)}`,
      ...(t.unknown ? [`Note: ${fmt(t.unknown)} page(s) were counted before duplicate tracking and need a recount.`] : []),
      '',
      ...list.filter(r => r.status === 'done').map(r => {
        const dupNote = r.dup ? (r.dup.w ? `  (${fmt(r.dup.w)} duplicate)` : '') : '  (duplicates unknown)';
        return `${fmt(rowWords(r)).padStart(9)} words  ${r.source}${t.unique ? '' : dupNote}`;
      })
    ];
    return out.join('\n');
  }

  async function copyText(text, okMsg) {
    try { await navigator.clipboard.writeText(text); toast(okMsg); }
    catch {
      const ta = document.createElement('textarea');
      ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); toast(okMsg); } catch { toast('Copy failed. Use Export CSV instead.'); }
      ta.remove();
    }
  }

  let toastTimer;
  function toast(msg) {
    const el = $('#toast');
    el.textContent = msg; el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, 2400);
  }

  /* ---------- wiring ---------- */
  function selectTab(btn) {
    $$('.tab').forEach(t => {
      const on = t === btn;
      t.setAttribute('aria-selected', on);
      t.tabIndex = on ? 0 : -1;
      $('#' + t.getAttribute('aria-controls')).hidden = !on;
    });
    store.set('mode', btn.dataset.mode);
    // The readout follows the mode: websites show one domain, other modes show the list
    if (btn.dataset.mode === 'site') {
      const s = (view.type === 'site' && getSite(view.domain)) || sites.find(x => !x.archived);
      if (s) view = { type: 'site', domain: s.domain };
    } else view = { type: btn.dataset.mode === 'docs' ? 'docs' : 'pages' };
    scheduleRender();
  }
  $$('.tab').forEach((t, i, all) => {
    t.addEventListener('click', () => selectTab(t));
    t.addEventListener('keydown', e => {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
      const next = all[(i + (e.key === 'ArrowRight' ? 1 : all.length - 1)) % all.length];
      selectTab(next); next.focus();
    });
  });

  $('#scopeSelect').addEventListener('change', e => {
    const v = e.target.value;
    view = v.startsWith('site:') ? { type: 'site', domain: v.slice(5) } : { type: LISTS[v] ? v : 'pages' };
    scheduleRender();
  });

  function flagInvalid(el, bad) {
    el.classList.toggle('invalid', bad);
    if (bad) { el.focus(); toast('Enter a valid web address, like https://example.com'); }
  }

  $('#formSingle').addEventListener('submit', e => {
    e.preventDefault();
    if (busy) return;
    const input = $('#singleUrl');
    const u = toUrl(input.value);
    flagInvalid(input, !u);
    if (u) { input.value = u; countUrls([u]); }
  });

  function parseUrlList(text) {
    const out = [], bad = [];
    for (const line of text.split(/[\n,\s]+/)) {
      if (!line.trim()) continue;
      const u = toUrl(line);
      if (u) { if (!out.includes(u)) out.push(u); } else bad.push(line);
    }
    return { urls: out, bad };
  }
  $('#multiUrls').addEventListener('input', e => {
    const { urls, bad } = parseUrlList(e.target.value);
    $('#multiCount').textContent = `${urls.length} valid URL${urls.length === 1 ? '' : 's'}${bad.length ? ` · ${bad.length} ignored` : ''}`;
    e.target.classList.remove('invalid');
    store.set('multi', e.target.value);
  });
  $('#formMulti').addEventListener('submit', e => {
    e.preventDefault();
    if (busy) return;
    const area = $('#multiUrls');
    const { urls } = parseUrlList(area.value);
    flagInvalid(area, !urls.length);
    if (urls.length) countUrls(urls);
  });

  $('#formSite').addEventListener('submit', e => {
    e.preventDefault();
    if (busy) return;
    const input = $('#siteUrl');
    const u = toUrl(input.value);
    flagInvalid(input, !u);
    if (u) { input.value = u; scanSite(u); }
  });

  const fileInput = $('#fileInput');
  fileInput.addEventListener('change', () => { if (busy) return toast('Wait for the current scan to finish'); handleFiles(fileInput.files); fileInput.value = ''; });
  const drop = $('#drop');
  ['dragenter', 'dragover'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.remove('over'); }));
  drop.addEventListener('drop', e => { if (busy) return toast('Wait for the current scan to finish'); if (e.dataTransfer?.files?.length) handleFiles(e.dataTransfer.files); });
  // Stop the browser from opening files dropped outside the zone
  window.addEventListener('dragover', e => e.preventDefault());
  window.addEventListener('drop', e => e.preventDefault());

  $('#stopBtn').addEventListener('click', () => { runController?.abort(); setProgress('Stopping…', null); });

  // Row actions (list and website tables)
  $('#resultsArea').addEventListener('click', e => {
    const btn = e.target.closest('button[data-act]');
    if (!btn) return;
    const id = +btn.closest('tr').dataset.id;
    const r = findRow(id);
    if (!r) return;
    if (btn.dataset.act === 'remove') {
      for (const k of LIST_KEYS) lists[k] = lists[k].filter(x => x !== r);
      sites.forEach(s => { s.rows = s.rows.filter(x => x !== r); });
    }
    if (btn.dataset.act === 'retry') { retryFailed([r]); return; }
    scheduleRender();
  });

  // Website card actions
  $('#sitesSection').addEventListener('click', e => {
    const btn = e.target.closest('button[data-sact]');
    if (!btn || btn.disabled) return;
    const s = getSite(btn.closest('.site').dataset.domain);
    if (!s) return;
    const act = btn.dataset.sact;
    if (act !== 'delete' && s.confirmDelete) { s.confirmDelete = false; }
    switch (act) {
      case 'toggle':
        s.open = !s.open;
        view = { type: 'site', domain: s.domain };
        break;
      case 'retry':
        view = { type: 'site', domain: s.domain };
        retryFailed(s.rows);
        return;
      case 'summary':
        copyText(summaryText(s.rows, `LexiScan summary — ${s.domain}`, s.scannedAt), `Summary for ${s.domain} copied`);
        break;
      case 'csv':
        download(`lexiscan-${safeName(s.domain)}-${stamp()}.csv`, toCSV(s.rows), 'text/csv;charset=utf-8');
        toast(`CSV for ${s.domain} exported`);
        break;
      case 'archive':
        s.archived = true; s.open = false;
        if (view.type === 'site' && view.domain === s.domain) {
          const next = sites.find(x => !x.archived);
          view = next ? { type: 'site', domain: next.domain } : { type: 'pages' };
        }
        toast(`${s.domain} archived`);
        break;
      case 'restore':
        s.archived = false;
        view = { type: 'site', domain: s.domain };
        toast(`${s.domain} restored`);
        break;
      case 'delete':
        if (!s.confirmDelete) {
          s.confirmDelete = true;
          setTimeout(() => { if (s.confirmDelete) { s.confirmDelete = false; scheduleRender(); } }, 4000);
          break;
        }
        sites = sites.filter(x => x !== s);
        if (view.type === 'site' && view.domain === s.domain) {
          const next = sites.find(x => !x.archived);
          view = next ? { type: 'site', domain: next.domain } : { type: 'pages' };
        }
        toast(`${s.domain} deleted`);
        break;
    }
    saveSites();
    scheduleRender();
  });

  $('#archToggle').addEventListener('click', () => { showArchived = !showArchived; scheduleRender(); });

  $('#progRetryBtn').addEventListener('click', () => retryFailed());
  $('#progCloseBtn').addEventListener('click', () => { if (!busy) $('#progress').hidden = true; });

  // Web pages / Documents section buttons
  $$('.list-section').forEach(sec => {
    const k = sec.dataset.list;
    sec.addEventListener('click', e => {
      const btn = e.target.closest('button[data-lact]');
      if (!btn || btn.disabled) return;
      const list = lists[k];
      switch (btn.dataset.lact) {
        case 'retry':
          view = { type: k };
          retryFailed(list);
          return;
        case 'summary':
          copyText(summaryText(list, `LexiScan summary — ${LISTS[k].summary}`), `Summary for ${LISTS[k].summary} copied`);
          break;
        case 'csv':
          download(`lexiscan-${LISTS[k].file}-${stamp()}.csv`, toCSV(list), 'text/csv;charset=utf-8');
          toast(`CSV for ${LISTS[k].summary} exported`);
          break;
        case 'clear':
          if (btn.dataset.armed) {
            lists[k] = [];
            delete btn.dataset.armed; btn.textContent = 'Clear list';
            toast(`${LISTS[k].title} cleared`);
            break;
          }
          btn.dataset.armed = '1'; btn.textContent = 'Click again to clear';
          setTimeout(() => { delete btn.dataset.armed; btn.textContent = 'Clear list'; }, 3000);
          return;
      }
      scheduleRender();
    });
  });

  // Options: remember choices on this device
  const OPT_IDS = ['optScope', 'optProxy', 'optCustomProxy', 'optCorsKey', 'optMax', 'optConc', 'optMeta', 'optAlt', 'optUnique'];
  // Switching the counting mode only changes how totals are added up; nothing is re-fetched
  $('#optUnique').addEventListener('change', () => {
    toast($('#optUnique').checked ? 'Totals now count each repeated text block once' : 'Totals now include duplicate text');
    scheduleRender();
  });
  const saved = store.get('opts', {});
  const syncProxyFields = () => {
    const mode = $('#optProxy').value;
    $('#customProxyWrap').hidden = mode !== 'custom';
    $('#corsKeyWrap').hidden = !(mode === 'auto' || mode === 'corsproxy');
  };
  OPT_IDS.forEach(id => {
    const el = $('#' + id);
    if (saved[id] !== undefined) {
      if (el.type === 'checkbox') el.checked = saved[id];
      else {
        el.value = saved[id];
        // A saved choice that no longer exists (e.g. a retired proxy) falls back to the first option
        if (el.tagName === 'SELECT' && el.selectedIndex === -1) el.selectedIndex = 0;
      }
    }
    el.addEventListener('change', () => {
      const o = {};
      OPT_IDS.forEach(k => { const x = $('#' + k); o[k] = x.type === 'checkbox' ? x.checked : x.value; });
      store.set('opts', o);
      syncProxyFields();
      preferredRoute = null;
    });
  });
  syncProxyFields();

  $$('[data-el="head"]').forEach(h => { h.innerHTML = HEAD_ROW; });
  loadSites();
  const savedMode = store.get('mode', 'single');
  const modeTab = $(`.tab[data-mode="${savedMode}"]`);
  if (modeTab) selectTab(modeTab);
  const savedMulti = store.get('multi', '');
  if (savedMulti) { $('#multiUrls').value = savedMulti; $('#multiUrls').dispatchEvent(new Event('input')); }

  render();

  // Expose the counter for quick testing in the console
  window.LexiScan = { countText };
})();
