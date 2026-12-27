# pi-deepseek-web-tools

Three independent [Pi](https://pi.dev) extensions that expose DeepSeek's web APIs as native agent capabilities:

| Extension | What it does | How it's billed |
|---|---|---|
| `extensions/deepseek-server-web.ts` | Adds DeepSeek's **server-side** web tools (`deepseek_web_search`, `deepseek_read_url`) to every DeepSeek request: the model decides when to search / read links, and answers with citations. Runs on DeepSeek's servers — no client-side tool calls. | **Only model tokens** (search/fetch operations are not billed, but results count as input tokens on that request). |
| `extensions/deepseek-fetch.ts` | New tool `deepseek_fetch`: fetch a URL server-side and return **title + Markdown** (fallback for `web_fetch`). | `$0.75 / 1000` successful fetches (`$0.00075` each); failures, timeouts and empty pages are free. |
| `extensions/deepseek-ocr.ts` | New tool `deepseek_ocr`: OCR for local PDF, DOC/DOCX, PPT/PPTX and images, page by page; optional layout boxes with coordinates (`rich_layout_recognition`). | `$0.225 / 1000` pages (`$0.000225`/page), only on success. |

Requires `DEEPSEEK_API_KEY` in the environment (or in Pi's configured credential).

## Install

From GitHub (recommended):

```bash
pi install git:github.com/shinobi81/pi-deepseek-web-tools
```

From a local clone:

```bash
pi install ./pi-deepseek-web-tools
```

Try without installing:

```bash
pi -e ./extensions/deepseek-server-web.ts
```

All three extensions are declared in the package manifest (`pi.extensions`), so installing the package enables the three of them. To load only some, narrow the package in `~/.pi/agent/settings.json`:

```json
{
  "packages": [
    {
      "source": "git:github.com/shinobi81/pi-deepseek-web-tools",
      "extensions": [
        "+extensions/deepseek-server-web.ts",
        "+extensions/deepseek-fetch.ts"
      ]
    }
  ]
}
```

Or run `pi config` to toggle resources interactively.

## 1. `deepseek-server-web.ts` — server-side web tools

No configuration needed: on every DeepSeek request, the extension appends to the request `tools`:

```json
{ "type": "deepseek_web_search" }
{ "type": "deepseek_read_url" }
```

These are DeepSeek's **server tools** (see [Web Tools](https://api-docs.deepseek.com/guides/web_tools/)):

- `deepseek_web_search` — web search; with thinking enabled it becomes *deep thinking search* (several search / open-page / find-in-page steps, up to ~20 tool calls, then an answer with citations);
- `deepseek_read_url` — reads the URLs found in the user's last message.

They work on Chat Completions, Responses and Messages APIs with the `deepseek-flash` model (the `*pro` models are skipped by this extension). The client never executes them; the response carries the search result blocks and citations, and `usage.server_tool_use` reports `tool_search` / `tool_fetch`.

**Disable** with an env var:

```bash
DEEPSEEK_SERVER_WEB=0
```

Also skipped when the request uses `tool_choice: "none"`.

**Costs**: search and page-fetch operations are not billed; only tokens are billed. Search results and page text are inserted into the context, so they count as input tokens for that request (one question with 2 searches ≈ 10k input tokens).

## 2. `deepseek-fetch.ts` — `deepseek_fetch` tool

```
deepseek_fetch { "url": "https://example.com/", "maxChars": 40000 }
```

- returns `# <title>` + the page content as Markdown;
- `maxChars` (default 40000, `0` = no limit) truncates the text returned to the model;
- use it as a **fallback** when `web_fetch` fails or returns empty/broken content (anti-bot, JS-heavy, blocked pages: the fetch happens from DeepSeek's servers);
- [Fetch API docs](https://api-docs.deepseek.com/guides/fetch/): `$0.75 / 1000` successful requests, 25 QPS (+ a per-domain limit).

## 3. `deepseek-ocr.ts` — `deepseek_ocr` tool

```
deepseek_ocr { "path": "scan.pdf", "purpose": "text_recognition" }
```

- supported inputs: PDF, DOC, DOCX, PPT, PPTX, PNG, JPEG, WebP, GIF, BMP, TIFF;
- `purpose`:
  - `text_recognition` (default) — text per page (table-like blocks come back as HTML `<table>`); Word/PowerPoint files without images are extracted directly without OCR;
  - `rich_layout_recognition` — adds layout labels and boxes with normalized coordinates (0–1000): `<|ref|>title<|/ref|><|box|>[[x1,y1,x2,y2]]<|/box|>`;
- **limits**: 100 MiB, 1000 pages, 180 s per request, 15 concurrent recognitions per account; larger files must be split first (rejected with an error before upload);
- long results: the text is returned inline up to `maxChars` (default 30000); above that the full text is written to `<input path>.ocr.md` (or to `output`) and the model gets a preview + path;
- [OCR API docs](https://api-docs.deepseek.com/guides/ocr/): `$0.225 / 1000` pages, billed only on success; a disconnect does not cancel a recognition once the file was received.

⚠️ The file is uploaded to DeepSeek's servers. Use the local `document_parse`/OCR pipeline for documents that must stay on your machine.

## Notes

- Extensions run inside Pi with your user permissions; review the source before installing from anywhere.
- `deepseek_web_search` / `deepseek_read_url` are documented for `deepseek-flash`. Other models may ignore or reject them; this extension only injects them on the DeepSeek provider for models whose id does not contain `pro`.
- Prices and limits are from the DeepSeek docs as of December 2026; check the links above for changes.

## License

MIT
