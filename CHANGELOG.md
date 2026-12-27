# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and this project
adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.5.1] - 2026-12-27

### Fixed

- README "From GitHub" install line now points at the current release tag
  instead of `v0.4.2`.

## [0.5.0] - 2026-12-27

### Added

- `npm test`: 29 offline tests (`node:test` + a stubbed `fetch`) covering the
  server-tool injection rules, URL validation, retry behaviour, error mapping,
  and the OCR input guards. Wired into `npm run check` and CI.
- `deepseek_fetch` retries transient failures (408, 429, 500, 502, 503, 504; up to
  3 attempts with backoff, honouring `retry-after`, capped at 5 s, stopping on
  cancellation) — the failures DeepSeek's docs say to retry, and which are not
  billed.
- Tool errors now carry a one-line next step for the model ("safe to retry" vs
  "do not retry"), per status.
- `deepseek_ocr`: the header reports how many pages were truncated
  (`finish_reason=length`), and `details.id` keeps the recognition ID.

### Changed

- Shared helpers moved to `extensions/lib/` (credential resolution, URL
  validation, retry loop, error formatting, OCR validation/formatting), removing
  the duplicated code between `deepseek_fetch` and `deepseek_ocr`.
- `deepseek-server-web` skips `pro` models by token (`deepseek-v4-pro`,
  `deepseek-pro`) instead of any id containing "pro" — `deepseek-flash-preview`
  and `deepseek-coder-prod` now get the tools.

## [0.4.2] - 2026-12-27

Packaging, tooling and documentation, plus two small input-handling fixes in `deepseek-ocr`.

- Release hygiene: annotated git tags for every published version, CI on Node 22
  and 24, `npm run check` (format, lint, typecheck, runtime import, pack check)
  and `prepublishOnly`, so a release can no longer ship an unchecked tree.
- Added `SECURITY.md`, `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, issue and PR
  templates, and Dependabot.
- `deepseek-ocr`: the `purpose` parameter is narrowed to the two documented values, `maxChars` is floored to an integer, and an `output` path that points at the input file is now rejected _before_ the file is uploaded (it was rejected after the paid OCR call).
- README: documented two limitations that come from Pi's message handling —
  citations are not surfaced in the transcript, and a page read by
  `deepseek_read_url` is not restored on the following turn.

## [0.4.1] - 2026-12-27

- Published on npm as `@shinobi81/pi-deepseek-tools` (the unscoped name `pi-deepseek-tools` is taken).

## [0.4.0] - 2026-12-27

- deepseek-server-web: removed the DEEPSEEK_SERVER_WEB toggle (off/force); the server tools are now always injected for matching DeepSeek requests. DEEPSEEK_SERVER_WEB_DEBUG=1 remains for diagnostics.

## [0.3.0] - 2026-12-27

Review fixes:

- deepseek-ocr: safe full-text write (mkdir -p, error no longer discards the paid OCR result; inline result preserved with `details.writeError`), file extension allowlist before upload, clearer stat errors, `output` cannot overwrite the input file, timeout message notes the recognition may still be billed, `maxChars: 0` documented, `new Blob([buffer])` without extra copy.
- deepseek-fetch: 60 s request timeout, `error` field handled on HTTP 200, normalized URL sent, `retry-after` in error messages, `maxChars` minimum 0.
- both tools: DeepSeek credential also resolved from Pi (`ctx.modelRegistry.getApiKeyForProvider("deepseek")`) when `DEEPSEEK_API_KEY` is not in the environment.
- deepseek-server-web: `DEEPSEEK_SERVER_WEB=force`, injection also matches custom providers pointing at `*.deepseek.com`; README documents env vars and the Messages-API branch.
- README: credential resolution, web_fetch/document_parse wording (not built-in Pi tools), OCR allowlist and output semantics.

## [0.2.0] - 2026-12-27

- Renamed package/repo from pi-deepseek-web-tools to pi-deepseek-tools: OCR is not a web tool, the old name was misleading.

## [0.1.0] - 2026-12-27

- Initial release.
- `extensions/deepseek-server-web.ts`: injects DeepSeek's server-side `deepseek_web_search` and `deepseek_read_url` tools into DeepSeek requests (toggle with `DEEPSEEK_SERVER_WEB=0`).
- `extensions/deepseek-fetch.ts`: `deepseek_fetch` tool (DeepSeek Fetch API → title + Markdown, fallback for `web_fetch`).
- `extensions/deepseek-ocr.ts`: `deepseek_ocr` tool (DeepSeek OCR API, `text_recognition` / `rich_layout_recognition`, spill full text to file when long).

[Unreleased]: https://github.com/shinobi81/pi-deepseek-tools/compare/v0.5.1...HEAD
[0.5.1]: https://github.com/shinobi81/pi-deepseek-tools/compare/v0.5.0...v0.5.1
[0.5.0]: https://github.com/shinobi81/pi-deepseek-tools/compare/v0.4.2...v0.5.0
[0.4.2]: https://github.com/shinobi81/pi-deepseek-tools/compare/v0.4.1...v0.4.2
[0.4.1]: https://github.com/shinobi81/pi-deepseek-tools/compare/v0.4.0...v0.4.1
[0.4.0]: https://github.com/shinobi81/pi-deepseek-tools/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/shinobi81/pi-deepseek-tools/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/shinobi81/pi-deepseek-tools/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/shinobi81/pi-deepseek-tools/releases/tag/v0.1.0
