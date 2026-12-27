# pi-deepseek-tools

[![CI](https://github.com/shinobi81/pi-deepseek-tools/actions/workflows/ci.yml/badge.svg)](https://github.com/shinobi81/pi-deepseek-tools/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/@shinobi81/pi-deepseek-tools)](https://www.npmjs.com/package/@shinobi81/pi-deepseek-tools)
[![node](https://img.shields.io/node/v/@shinobi81/pi-deepseek-tools)](https://github.com/shinobi81/pi-deepseek-tools/blob/main/package.json)
[![license](https://img.shields.io/badge/license-MIT-blue.svg)](https://github.com/shinobi81/pi-deepseek-tools/blob/main/LICENSE)

Three independent [Pi](https://pi.dev) extensions that expose DeepSeek's APIs as native agent capabilities:

| Extension                           | What it does                                                                                                                                                                                                                                         | How it's billed                                                                                                    |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `extensions/deepseek-server-web.ts` | Adds DeepSeek's **server-side** web tools (`deepseek_web_search`, `deepseek_read_url`) to every DeepSeek request: the model decides when to search / read links, and answers with citations. Runs on DeepSeek's servers — no client-side tool calls. | **Only model tokens** (search/fetch operations are not billed, but results count as input tokens on that request). |
| `extensions/deepseek-fetch.ts`      | New tool `deepseek_fetch`: fetch a URL server-side and return **title + Markdown** (fallback when a local fetch tool fails).                                                                                                                         | `$0.75 / 1000` successful fetches (`$0.00075` each); failures, timeouts and empty pages are free.                  |
| `extensions/deepseek-ocr.ts`        | New tool `deepseek_ocr`: OCR for local PDF, DOC/DOCX, PPT/PPTX and images, page by page; optional layout boxes with coordinates (`rich_layout_recognition`).                                                                                         | `$0.225 / 1000` pages (`$0.000225`/page), only on success.                                                         |

Requires a DeepSeek credential: `DEEPSEEK_API_KEY` in the environment, or the credential configured in Pi (e.g. via `/login`, stored in `auth.json`).

## Install

From npm (recommended):

```bash
pi install npm:@shinobi81/pi-deepseek-tools
```

From GitHub:

```bash
pi install git:github.com/shinobi81/pi-deepseek-tools@v0.4.2
```

From a local clone:

```bash
pi install ./pi-deepseek-tools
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
      "source": "npm:@shinobi81/pi-deepseek-tools",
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

- `deepseek_web_search` — web search; with thinking enabled it becomes _deep thinking search_ (several search / open-page / find-in-page steps, up to ~20 tool calls, then an answer with citations);
- `deepseek_read_url` — reads the URLs found in the user's last message.

They work on Chat Completions, Responses and Messages APIs with the `deepseek-flash` model (the `*pro` models are skipped by this extension; the Messages `{type, name}` shape is used for `anthropic-messages` custom providers). The client never executes them; the response carries the search result blocks and citations, and `usage.server_tool_use` reports `tool_search` / `tool_fetch`.

The tools are injected when the active model has `provider: "deepseek"` or a `baseUrl` whose host is `*.deepseek.com`.

The injection is always on — there is no toggle. To stop it, remove this extension from the package (or don't install it). For troubleshooting:

```bash
DEEPSEEK_SERVER_WEB_DEBUG=1    # log one line to stderr per injection
```

Also skipped when the request uses `tool_choice: "none"`.

**Costs**: search and page-fetch operations are not billed; only tokens are billed. Search results and page text are inserted into the context, so they count as input tokens for that request (one question with 2 searches ≈ 10k input tokens).

## 2. `deepseek-fetch.ts` — `deepseek_fetch` tool

```
deepseek_fetch { "url": "https://example.com/", "maxChars": 40000 }
```

- returns `# <title>` + the page content as Markdown;
- `maxChars` (default 40000, `0` = no limit) truncates the text returned to the model;
- request timeout: 60 s (a timeout or cancellation is reported as a tool error);
- transient failures (HTTP 408, 429, 500, 502, 503, 504 — the statuses the Fetch API docs say to retry, and which are not billed) are retried up to 3 attempts (2 retries) with backoff, honouring `retry-after` and stopping if the request is cancelled; a `retry-after` longer than 5 s is reported back instead of waited out;
- use it as a **fallback** when a local fetch tool (e.g. `web_fetch` from rpiv-web-tools, when installed) fails or returns empty/broken content (anti-bot, JS-heavy, blocked pages: the fetch happens from DeepSeek's servers);
- URL validation: http/https only, no credentials, max 8192 characters; errors report the HTTP status, `retry-after` when present, and a one-line next step ("safe to retry" vs "do not retry");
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
- **file allowlist**: only the documented extensions are accepted (`.pdf .doc .docx .ppt .pptx .png .jpg .jpeg .webp .gif .bmp .tif .tiff`) — anything else is rejected before reading/uploading the file;
- the header reports how many pages hit the model's output limit (`finish_reason=length`) so the model can decide to split the file;
- long results: the text is returned inline up to `maxChars` (default 30000; `0` = never spill to a file, return everything inline). When `output` is provided the full text is always written there (parent directories are created); otherwise, above `maxChars`, it is written to `<input path>.ocr.md` and the model gets a preview + path. If the write fails, the inline result is still returned with a warning (`details.writeError`);
- `output` must not point to the input file;
- client timeout 200 s (API cap 180 s): on timeout/cancel the tool warns that the recognition may still be running and billed — do not retry blindly; it never retries by itself (a recognition that already started is billed); errors report the HTTP status, `retry-after` when present, and a one-line next step;
- [OCR API docs](https://api-docs.deepseek.com/guides/ocr/): `$0.225 / 1000` pages, billed only on success; a disconnect does not cancel a recognition once the file was received.

⚠️ The file is uploaded to DeepSeek's servers. Use the local `document_parse`/OCR tooling (e.g. pi-docparser, when installed) for documents that must stay on your machine.

## Notes

- Extensions run inside Pi with your user permissions; review the source before installing from anywhere.
- `deepseek_web_search` / `deepseek_read_url` are documented for `deepseek-flash`. Other models may ignore or reject them; this extension only injects them for DeepSeek provider / `*.deepseek.com` baseUrl and skips models whose id has `pro` as a `-`, `_` or `.` delimited token (`deepseek-v4-pro`, `deepseek-pro`).
- `web_fetch` and `document_parse` are not built-in Pi tools: they come from other packages (rpiv-web-tools, pi-docparser); the hints in the tool descriptions stay valid when those packages are installed.
- Prices and limits are from the DeepSeek docs as of December 2026; check the links above for changes.

## Limitations

- **Citations are not shown.** DeepSeek returns citations beside the answer text (in `annotations` for Chat Completions, `citations` on Messages/Responses blocks), and Pi normalises the reply down to text, thinking and tool calls. The model sees the sources and cites them in prose; Pi's transcript shows no clickable links. This is a Pi limitation, not something this package can fix from an extension.
- **A page read by `deepseek_read_url` does not survive into the next turn.** DeepSeek restores it from a `signature` carried in the previous reply, which Pi drops when it rebuilds the history. A follow-up question about that page asks DeepSeek to read it again (only URLs in the last user message are considered).
- **Server web tools are documented for conversations.** DeepSeek's docs recommend the Search and Fetch APIs for agents; `deepseek-server-web` injects the conversational tools anyway. It works, but the docs' agent guidance is not what you get.
- **`deepseek_ocr` uploads your file.** The result is written to `<input>.ocr.md` only when it exceeds `maxChars` (or to `output` when you name one); use local OCR tooling for documents that must stay on your machine.

## Contributing

Issues and pull requests are welcome. See [CONTRIBUTING.md](https://github.com/shinobi81/pi-deepseek-tools/blob/main/CONTRIBUTING.md) for setup, the checks CI runs, and the conventions this package follows. [SECURITY.md](https://github.com/shinobi81/pi-deepseek-tools/blob/main/SECURITY.md) covers private reporting and what the extensions do with your credentials and files. [CODE_OF_CONDUCT.md](https://github.com/shinobi81/pi-deepseek-tools/blob/main/CODE_OF_CONDUCT.md) applies to participation.

## Development

```bash
npm ci
npm run check   # format:check → lint → typecheck → test → check:runtime → pack:dry
```

`npm run check` also runs on `publish` via `prepublishOnly`, so a release cannot ship a state that fails typecheck or packs the wrong files. `pi -e ./extensions/deepseek-fetch.ts` loads a single extension from the working tree for manual testing.

## License

MIT
