# LexiScan Word Counter

A browser-based word counter for web pages, whole websites and documents. Plain HTML, CSS and JavaScript, with no build step and no dependencies to install.

## Features

- Count a single URL, a list of URLs, or an entire website (reads the sitemap, otherwise follows internal links).
- Count documents: PDF, DOCX, ODT, PPTX, RTF, TXT, Markdown, HTML, CSV and TSV.
- Optionally count each repeated text block only once, or include page title, meta description and image alt text.
- Export results to CSV.

## Run it

Serve the folder with any static server, then open <http://localhost:8000>:

```sh
python3 -m http.server 8000
```

## Fetching web pages

Browsers block most cross-site requests, so pages may be fetched through a proxy. In the default **Auto** mode, LexiScan tries a direct request, then [corsproxy.io](https://corsproxy.io), then [AllOrigins](https://allorigins.win). You can also pick one route or set a custom proxy under **Options**.

If corsproxy.io asks for an API key, enter your own under **Options**. It is saved in your browser's local storage. Do not commit keys to this repository.

**Privacy:** when a proxy is used, the address of each page you scan is sent to that third-party service.
