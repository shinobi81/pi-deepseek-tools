# Contributing

Thanks for taking a look. Issues and pull requests are welcome.

## Requirements

- Node.js **22.19.0 or newer** (matches `engines`, and the Pi floor)
- npm (the lockfile is committed)
- [Pi](https://pi.dev) if you want to exercise a change in a real session

## Setup

```bash
git clone https://github.com/shinobi81/pi-deepseek-tools
cd pi-deepseek-tools
npm ci
npm run check
```

`npm run check` runs, in order:

| Script          | What it does                                                      |
| --------------- | ----------------------------------------------------------------- |
| `format:check`  | `oxfmt --check .`                                                 |
| `lint`          | `oxlint .`                                                        |
| `typecheck`     | `tsc -p tsconfig.json` (strict, `noEmit`)                         |
| `test`          | `node --import tsx --test tests/*.test.ts` — offline, no API key  |
| `check:runtime` | imports each extension and asserts it default-exports a function  |
| `pack:dry`      | `npm pack --dry-run` — confirms the tarball holds only what ships |

Fix formatting with `npm run format`, autofixable lint findings with
`npm run lint:fix`.

## Trying a change in Pi

```bash
pi -e ./extensions/deepseek-fetch.ts
```

For a single extension; or `pi -e .` to load the whole package from the
working tree. `DEEPSEEK_SERVER_WEB_DEBUG=1` logs one line to stderr per
server-tool injection, which is the quickest way to see what
`deepseek-server-web` actually sends.

Calls that reach the API cost real money (`deepseek_fetch` is
$0.75/1000 fetches, `deepseek_ocr` is $0.225/1000 pages, server web tools
bill as input tokens). Test the happy path with something small.

## Conventions

- **Formatting** is oxfmt's: tabs, 120-column lines, double quotes. There
  is no style discussion in review — run `npm run format`.
- **Types** must pass `strict` and `noUncheckedIndexedAccess`.
- **Tool descriptions** matter as much as the code: `promptGuidelines`
  bullets are appended to the system prompt with no tool-name prefix, so
  each bullet must name its tool ("Use `deepseek_ocr` when…"). Keep the cost
  and the "prefer the local tool first" guidance in the description.
- **Host packages** (`@earendil-works/pi-ai`,
  `@earendil-works/pi-coding-agent`, `typebox`) stay in `peerDependencies`
  with a `"*"` range and are never listed in `dependencies` — Pi supplies
  them, and a bundled copy causes duplicate registries at runtime. This is
  Pi's rule for packages, not a preference.
- **New runtime dependencies** need a good reason: the package ships three
  self-contained extensions, and every dependency is installed into other
  people's agent setups. Prefer Node built-ins and `fetch`.
- **Validate before spending**: anything that can be rejected (URL shape,
  file extension, file size, output path) is rejected before the request is
  sent. `deepseek_ocr` uploads and bills pages; a guard that runs after the
  upload is a bug.
- **Errors** are returned as `{ isError: true, content, details }` with the
  HTTP status and `retry-after` when present, so the model can tell a
  retryable failure from a permanent one. Throwing is fine for argument
  validation.

## Tests

`tests/` uses `node:test` with a stubbed `fetch`: nothing reaches the
network, no API key is needed, and the suite runs in CI. Tests load an
extension through `tests/helpers.ts` (`loadExtension`), which registers the
tool or handler against a fake Pi API, so behaviour is asserted through the
tool's `execute` — the same path the model takes. Logic that would be awkward
to reach that way belongs in `extensions/lib/`, which is imported directly.

Add a test for anything with a branch: a status that should be retried, a
status that must not be, an input that must be rejected before an upload.

## Commits and changelog

Use a short prefix: `feat:`, `fix:`, `docs:`, `ci:`, `chore:`,
`refactor:`. One logical change per commit; explain the why in the body
when it isn't obvious from the diff.

Every user-visible change gets a line under `## [Unreleased]` in
`CHANGELOG.md`, written the way the existing entries are (what changed and
what it means for the user). Pure CI/tooling changes don't need one.

## Pull requests

- Keep the diff to one concern.
- Run `npm run check`; CI runs the same thing on Node 22 and 24.
- Say how you verified it: a command and its output, or a session with Pi
  using which model and which file. "Should work" is not verification, and
  a paid endpoint you didn't call is untested.
- Behaviour changes to the injection rules, the tool schemas, or error
  handling should say what happens to a user who upgrades.

## Releasing (maintainers)

```bash
npm run check                  # also runs automatically via prepublishOnly
npm publish                    # @shinobi81/pi-deepseek-tools, public
git tag -a v0.4.2 -m "v0.4.2"
git push origin v0.4.2
gh release create v0.4.2 --notes "<the CHANGELOG entry>"
```

Promote the `[Unreleased]` section to a dated version heading and bump
`package.json` in the same commit that you tag. Pi shows a package's
changelog to users after an update, matching entries against the version
field, so a tag without a matching version heading shows nothing.
