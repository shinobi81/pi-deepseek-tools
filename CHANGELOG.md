# Changelog

## [0.2.0] - 2026-12-27

- Renamed package/repo from pi-deepseek-web-tools to pi-deepseek-tools: OCR is not a web tool, the old name was misleading.

## [0.1.0] - 2026-12-27

- Initial release.
- `extensions/deepseek-server-web.ts`: injects DeepSeek's server-side `deepseek_web_search` and `deepseek_read_url` tools into DeepSeek requests (toggle with `DEEPSEEK_SERVER_WEB=0`).
- `extensions/deepseek-fetch.ts`: `deepseek_fetch` tool (DeepSeek Fetch API → title + Markdown, fallback for `web_fetch`).
- `extensions/deepseek-ocr.ts`: `deepseek_ocr` tool (DeepSeek OCR API, `text_recognition` / `rich_layout_recognition`, spill full text to file when long).
