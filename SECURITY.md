# Security Policy

## Supported versions

Only the latest published minor version receives security fixes.

| Version | Supported |
| ------- | --------- |
| 0.4.x   | ✅        |
| < 0.4   | ❌        |

## Reporting a vulnerability

Report privately through GitHub's [private vulnerability reporting][report].
Do not open a public issue for a suspected vulnerability.

Please include the affected extension, your Pi and Node versions, and the
steps to reproduce. You can expect an acknowledgement within 7 days and a
best-effort fix timeline after triage. This is a volunteer project; there is
no bug bounty.

[report]: https://github.com/shinobi81/pi-deepseek-tools/security/advisories/new

## What this package does with your data

Useful when deciding whether a report is in scope:

- It reads `DEEPSEEK_API_KEY`, or the DeepSeek credential configured in Pi,
  and sends it as a `Bearer` header to `https://api.deepseek.com` only.
- `deepseek_ocr` uploads the file you name to DeepSeek's OCR API. Nothing is
  uploaded until a tool call names that file.
- `deepseek_fetch` sends the URL you name to DeepSeek's Fetch API.
- `deepseek-server-web` only adds two tool declarations to the outgoing
  request payload; the request itself still goes wherever Pi sends it.
- There is no telemetry, no analytics, and no other network endpoint.

## In scope

- Leaking the API key, the credential store, or file contents anywhere other
  than the `api.deepseek.com` request described above.
- Writing files outside the path given to `deepseek_ocr` (`output`, or
  `<input>.ocr.md` when the result is long).
- Injecting the server tools into a request for a provider or model that
  should not receive them.
- Bypassing the URL, file-extension, or file-size validation.

## Out of scope

- The behaviour of the DeepSeek API itself (billing, content policy, model
  output) — report that to DeepSeek.
- The Pi host, its tool execution model, and its permission handling —
  report that to the Pi project.
- Prompt-injection consequences of running an agent with file and network
  access; that is the host's model, not this package's.
