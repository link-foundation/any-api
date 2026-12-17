# Any API

Turn an HTTP(S) response or saved capture into a [Links Notation](https://github.com/link-foundation/links-notation) document with its source, structured content, questions and available operations. Use the same views in the JavaScript library, CLI, HTTP service and Docker image. JSON, YAML and XML are available for each view.

## Quick Start

With Node.js 24 in this checkout, install dependencies and try five offline examples. The package and executable retain their existing template names for compatibility.

```bash
npm ci
node examples/pages.js
node bin/example-package-name.js convert examples/capture.json
node bin/example-package-name.js page https://en.wikipedia.org/wiki/JavaScript
node bin/example-package-name.js page https://example.com/ --json
```

The CLI prints a Links Notation document by default. With `--json` it prints the full API result. Errors go to stderr with exit code 1.

```js
import { convertPage, fetchPage } from './src/api.js';

const article = await fetchPage('https://en.wikipedia.org/wiki/JavaScript');
if (article.structured.kind === 'article') {
  console.log(article.structured.lead);
}

const note = convertPage('Hello world', {
  url: 'https://example.com/note',
  contentType: 'text/plain',
});
console.log(note.notation);
```

```lino
page:
  source (url 'https://example.com/note') (requestedUrl 'https://example.com/note') (contentType text/plain) (encoding text)
  structured (kind text) (text 'Hello world')
  raw 'Hello world'
  document (operations) (questions)
```

### Page API

Both functions return `{ source, structured, raw, document, notation }`. See the [type definitions](src/api.d.ts) and [runnable examples](examples/pages.js). Use the same named imports from the installed package root.

| Input                                        | Structured result                                                                                                                                                  |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Wikipedia HTML                               | `article` with title, language, lead paragraphs and ordered sections with heading levels and paragraphs                                                            |
| Stack Overflow HTML or a Schema.org question | `question` with the question post, tags and ordered answers, including acceptance, code blocks, scores, authors and IDs where present                              |
| Other HTML                                   | `page` with headings and whitespace-normalized text. All HTML kinds include title, language, description and resolved HTTP(S) links from the selected content.     |
| JSON, YAML and LINO object responses         | `json`, `yaml` or `lino` with typed members and values. Unsafe integers, nonfinite numbers, over 20 nested levels or over 50,000 nodes give `text` with a warning. |
| XML, WSDL and SOAP                           | `xml` or `soap` with namespaces, attributes and ordered mixed content. No DTDs. Limit of 24 levels and 50,000 elements.                                            |
| Plain text or invalid structured input       | `text` with the original decoded string and a warning on parse failure                                                                                             |
| Other or undecodable HTTP bodies             | `binary` with byte count and base64 in `raw`                                                                                                                       |

`convertPage(raw, { url, contentType, requestedUrl })` takes Unicode text and performs no network access or script execution. Supply the final URL for relative links and site recognition. The request URL defaults to it. The default content type is HTML. For [web-capture](https://github.com/link-assistant/web-capture) output, pass the captured HTML, text, Markdown or JSON string with its media type. Shared-dialog JSON and the `shared_dialog_capture` and `demo_memory` Links Notation exports retain source evidence and pair user turns with adjacent replies. The reader recognizes the two indented profiles in `text/plain` and `text/lino` captures. It preserves the original media type and raw transcript, including diagnostics for unsupported captures. Malformed or unrelated plain text stays text.

`fetchPage(url, options)` defaults to 15 seconds and 4 MiB per response. Direct requests omit credentials, follow redirects and record both URLs. Text uses the HTTP charset or UTF-8. Missing content type defaults to HTML. Use `signal`, `timeoutMs`, `maxBytes` and an optional `trace(stage)` callback for cancellation, limits and diagnostics. An injected `fetch` must honor the abort signal and defaults to direct access unless you also supply `render`.

The `page:` definition scopes the source, structured fields, raw value and document. Lists use ordered `item` links. Use the Links Notation parser for quoted and encoded values. Treat raw captures as sensitive, untrusted data. They include scripts, comments and whitespace.

### Rendering JavaScript pages

Install Chromium for browser access with `npx playwright install --with-deps --only-shell chromium` or set `ANY_API_CHROMIUM` to a compatible executable. Run `node examples/browser.js` to test against a local site.

By default, selected connection failures, HTTP 403 or 503, recognizable challenge pages and empty JavaScript shells trigger a single [Browser Commander](https://github.com/link-foundation/browser-commander) attempt in a new Playwright context. Set `browser: 'never'` (`--direct`) to prevent script execution or `browser: 'always'` (`--browser`) for pages with partial initial content. With rendering, `source.captureMethod` is `browser` and `raw` is the rendered DOM. A successfully read initial shell remains in `document.initial`. Persistent refusals and recognized challenges raise errors. Use a permitted saved capture if access is unavailable.

### From pages to operations

`pageView(page, view)` selects `page`, `api`, `questions`, `schema` or `openapi`. Run the same view as a CLI command with a URL and optional `--lino`, `--json`, `--yaml` or `--xml`. For example, run `node bin/example-package-name.js api https://example.com/ --yaml`.

```js
import { convertPage, formatView, pageView } from './src/api.js';

const page = convertPage('<pre>GET /books/{id}</pre>', {
  url: 'https://example.com/manual',
});
console.log(formatView(pageView(page, 'api')));
console.log(formatView(pageView(page, 'openapi'), 'json'));
```

- `document` includes HTML tables and images, question and answer evidence, and operations found in forms, service links, HTTP examples and embedded descriptions. Standalone and embedded JSON-LD share the same Schema.org FAQ reader. It resolves local graph references with a limit of 4,194,304 characters of referenced answer text. Discovery also recognizes OpenAPI, Swagger, WSDL 1.1, SOAP 1.1/1.2, GraphQL introspection and LINO service responses. Linked descriptions can be read with another `fetchPage` call. Empty results mean no supported evidence was found. Discovery cannot infer arbitrary server behavior.
- `describeApi(page)` includes the service routes, operations, questions and schema. `generateSchema(page)` infers JSON Schema 2020-12 for the observed page record. The default schema representation uses the Links Notation object codec. The upstream `lino-schema` grammar and validator are [still unavailable](https://github.com/link-foundation/lino-schema/issues/1). `generateOpenApi(page)` describes the service in OpenAPI 3.1 with invocation examples, `x-operations` and `x-questions`.
- Inspect each operation before calling `invokeApi({ ...operation, params: { id: '7' } })` or `invoke request.json`. Values fill path placeholders, then query parameters or URL-encoded POST fields. For SOAP supply the XML envelope as a string in `body` along with the discovered `contentType` and `action`. For GraphQL supply a JSON request string. Invocation returns `{ status, method, page }`, including upstream error responses. Discovery never submits a request on your behalf.

### HTTP service and Docker

```bash
ANY_API_ORIGINS=https://example.com node bin/example-package-name.js serve 8080
# Alternatively, build and run the same service with Chromium
docker build -t any-api .
docker run --rm -p 127.0.0.1:8080:8080 -e ANY_API_ORIGINS=https://example.com any-api
```

```bash
curl http://127.0.0.1:8080/.well-known/lino-api
curl http://127.0.0.1:8080/.well-known/openapi.json
curl -G --data-urlencode 'url=https://example.com/' http://127.0.0.1:8080/api
curl -H 'Content-Type: application/json' -H 'Accept: application/json' \
  --data-binary @examples/capture.json http://127.0.0.1:8080/convert
```

GET `/page`, `/api`, `/questions`, `/schema` or `/openapi` with a URL-encoded `url` parameter. POST `/convert` with `{ url, raw, contentType?, view? }` for offline conversion or `/invoke` with an invocation object. Both accept `text/lino` and `application/json` up to 1 MiB. The [lino-rest-api](https://github.com/link-foundation/lino-rest-api) client decodes the complete page record including its canonical `notation`. The library and CLI print that notation directly for the page view. Set `Accept` to `text/lino` (default), `application/json`, `application/yaml` or `application/xml`. XML uses typed elements with base64 for strings containing disallowed characters. Errors use LINO or JSON problem details.

The server binds to loopback by default (`ANY_API_HOST`, all interfaces inside Docker). `createService({ allowedOrigins: [] })` denies outbound requests by default. Allow only trusted origins via a list in code or comma-separated `ANY_API_ORIGINS`. Direct redirects are checked at each hop. Restricted rendering blocks redirects, off-list resources and WebSockets. The standalone library and CLI URL commands can reach any host available to the caller. Use authentication, network isolation and resource limits before exposing the service. Callers can submit writes to allowed sites, and the page byte limit does not bound browser memory or subresources.

Read the [case study and verification plan](dev/log/issues/7/pulls/8/README.md) for site evidence, adapter limits and the planned Formal AI handoff.

## Development pipeline

This repository retains the original calculator examples and JavaScript release infrastructure.

- **Multi-runtime support**: Works with Bun, Node.js, and Deno
- **Universal testing**: Uses [test-anywhere](https://github.com/link-foundation/test-anywhere) for cross-runtime tests
- **Automated releases**: Changesets-based versioning with GitHub Actions
- **Optional Docker Hub publishing**: Docker images can be published after the matching npm version is visible
- **Universal app example**: React UI for the package API with GitHub Pages, Electron, and Capacitor build paths
- **Code quality**: ESLint + Prettier with pre-commit hooks via Husky
- **Package manager agnostic**: Works with bun, npm, yarn, pnpm, and deno
- **Broken link checks**: Automated link validation with [lychee](https://github.com/lycheeverse/lychee-action) and Web Archive fallback suggestions

### Development

```bash
# Install dependencies
bun install

# Run tests
bun test --timeout 30000

# Or with other runtimes:
npm test
deno test -A --parallel

# Lint code
bun run lint

# Format code
bun run format

# Check all (lint + format + file size)
bun run check

# Build the universal React example app
npm install --prefix examples/universal-app
npm run example:web:build
npm run example:desktop:package

# Try the CLI locally
node bin/example-package-name.js add 2 3
```

## Project Structure

```
.
├── .changeset/           # Changeset configuration
├── .github/workflows/    # GitHub Actions CI/CD
├── .husky/               # Git hooks (pre-commit)
├── examples/             # Usage examples
│   └── universal-app/    # React + GitHub Pages + Electron + Capacitor app
├── scripts/              # Build and release scripts
├── src/                  # Source code
│   ├── api.js            # Public entry point
│   ├── pages.js          # HTTP, content conversion and notation
│   ├── html.js           # HTML extraction
│   ├── browser.js        # Browser Commander rendering
│   ├── dialog.js         # web-capture transcript profiles
│   ├── discovery.js      # Document evidence and API protocols
│   ├── views.js          # Representations, schemas and descriptions
│   ├── service.js        # HTTP endpoints
│   └── api.d.ts          # TypeScript definitions
├── tests/                # Test files
├── .eslintrc.js          # ESLint configuration
├── .prettierrc           # Prettier configuration
├── bunfig.toml           # Bun configuration
├── deno.json             # Deno configuration
└── package.json          # Node.js package manifest
```

## Design Choices

### Multi-Runtime Support

This template is designed to work seamlessly with all major JavaScript runtimes:

- **Bun**: Primary runtime with highest performance, uses native test support (`bun test`)
- **Node.js**: Alternative runtime, uses built-in test runner (`node --test`)
- **Deno**: Secure runtime with built-in TypeScript support (`deno test`)

The [test-anywhere](https://github.com/link-foundation/test-anywhere) framework provides a unified testing API that works identically across all runtimes.

### Package Manager Agnostic

While `package.json` is the source of truth for dependencies, the template supports:

- **bun**: Primary choice, uses `bun.lockb`
- **npm**: Uses `package-lock.json`
- **yarn**: Uses `yarn.lock`
- **pnpm**: Uses `pnpm-lock.yaml`
- **deno**: Uses `deno.json` for configuration

The repository tracks `package-lock.json` and `deno.lock` for repeatable installs.

### Universal App Example

The template includes `examples/universal-app`, a Vite React app that imports
`add` and `multiply` from `src/index.js` and renders a visual calculator UI.
The same static build is used by:

- GitHub Pages (`npm run example:web:build`)
- Electron desktop packaging (`npm run example:desktop:package`)
- Capacitor Android/iOS sync (`npm run example:mobile:sync`)

The example app has its own `package.json` and lockfile so template users can
opt into the frontend stack without adding React, Electron, or Capacitor to the
library package itself.

See [examples/universal-app/README.md](examples/universal-app/README.md) for
local web, desktop, Android, and iOS testing instructions.

### Code Quality

- **ESLint**: Configured with recommended rules + Prettier integration
- **Prettier**: Consistent code formatting
- **Husky + lint-staged**: Pre-commit hooks ensure code quality
- **File size limit**: Files must stay under 1500 lines for maintainability (enforced via ESLint and CI)

### Release Workflow

The release workflow uses [Changesets](https://github.com/changesets/changesets) for version management:

1. **Creating a changeset**: Run `bun run changeset` to document changes
2. **PR validation**: CI checks for valid changeset in each PR
3. **Automated versioning**: Merging to `main` triggers version bump
4. **npm publishing**: Automated via OIDC trusted publishing (no tokens needed)
5. **Optional Docker Hub publishing**: When configured, waits for the exact npm version and tags the Docker image with that version
6. **GitHub releases**: Auto-created with formatted release notes

> **First release of a brand-new package**: OIDC trusted publishing cannot
> create a package that does not exist yet (the first publish fails with
> `E404`, because a trusted publisher can only be configured for an existing
> package). To bootstrap, add a repository secret named `NPM_TOKEN` (a
> granular/automation token with publish access). The release workflow passes
> it as `NODE_AUTH_TOKEN` automatically. Once the package exists and OIDC
> trusted publishing is configured on npmjs.com, the token becomes optional and
> can be removed.

#### Manual Releases

Two manual release modes are available via GitHub Actions:

- **Instant release**: Immediately bump version and publish
- **Changeset PR**: Create a PR with changeset for review

### CI/CD Pipeline

The GitHub Actions workflow (`.github/workflows/release.yml`) implements a fast-fail pipeline:

**Fast checks** (~7-30s each, run first for fastest feedback):

1. **Test compilation**: Syntax-checks all `.mjs` files with `node --check`
2. **Lint, format & secrets scan**: ESLint, Prettier, jscpd, and [secretlint](https://github.com/secretlint/secretlint) for credential leak detection
3. **File line limits**: Enforces the 1500-line limit on JavaScript (`.js`, `.mjs`, `.cjs`) and Markdown (`.md`) files plus `release.yml`
4. **Changeset check**: Validates PR has exactly one changeset (added by that PR)
5. **Version check**: Blocks manual version changes in `package.json`
6. **Documentation validation**: Checks required doc files (doc line limits are enforced by the file line limits check)

**Slow checks** (only run after all fast checks pass):

7. **Test matrix**: 3 runtimes × 3 OS = 9 test combinations
8. **Broken link checks**: Validates all links in Markdown/HTML files (separate workflow)

**Release** (on merge to main):

9. **Changeset merge**: Combines multiple pending changesets at release time
10. **Release**: Automated versioning and npm publishing
11. **Optional Docker publish**: Publishes Docker Hub `latest` and npm-version tags after the npm package is visible

#### Reasonable Timeouts

Every CI job declares an explicit `timeout-minutes` so hung steps fail
in minutes instead of reaching the GitHub Actions default of six hours.
Fast checks use 5-10 minute caps, release jobs use 50 minutes, and the
link checker uses 10 minutes for external network variance.

That cap is a backstop, never the deadline: GitHub reports a job it
kills as **cancelled**, not **failed**. Long steps therefore own an
explicit budget via `scripts/run-with-budget-warning.sh`, which warns at
70% of the budget and fails the step with exit code 124 when it expires.
See [CI-TIMEOUT-BUDGETS.md](docs/CI-TIMEOUT-BUDGETS.md).

Individual tests are also capped inside supported runners:
`npm test` runs `node --test --test-timeout=30000`, and the CI Bun
runner uses `bun test --timeout 30000`. Both bound a _single test_, not
the suite, which is why the suite budget above exists. Deno does not
provide a single global per-test timeout flag, so Deno tests are
protected by their step budget and the matrix job backstop.

See [BEST-PRACTICES.md](docs/BEST-PRACTICES.md) for detailed explanations of each practice.

#### Hosted Runner Capacity

GitHub sometimes cannot hand out a hosted runner, most often macOS arm64. It
then gives up with "The job was not acquired by Runner of type hosted even
after multiple attempts", and the job ends cancelled or failed with no runner
and no steps. No code ran, so the template treats it as infrastructure:

- Every `Pipeline Status` gate stays red, because nothing was tested, and adds
  a `Hosted runner not acquired` annotation naming those jobs. The gates get
  `actions: read` to list the run's jobs.
- `.github/workflows/rerun-unacquired.yml` (`scripts/rerun-unacquired.mjs`)
  reruns the failed jobs of such a run, and with them the gates and the
  release, at most twice. It never reruns a run in which a job failed after
  running steps, a run someone already reran, or a run a newer run of the same
  branch supersedes. `workflow_run` only fires for this file on the default
  branch.

The macOS legs stay required: a release is only published when every runtime
on every OS passed. If a fork does not need macOS to release, it can mark the
leg `continue-on-error`, at the cost of `needs.test.result` reporting success
when that leg fails.

#### Robust Changeset Handling

The CI/CD pipeline is designed to handle concurrent PRs gracefully:

- **PR Validation**: Only validates changesets **added by the current PR**, not pre-existing ones from other merged PRs. This prevents false failures when multiple PRs merge before a release cycle completes.

- **Release-time Merging**: If multiple changesets exist when releasing, they are automatically merged into a single changeset with:
  - The highest version bump type (major > minor > patch)
  - All descriptions preserved in chronological order

This design decouples PR validation from the need to pull changes from the default branch, reducing conflicts and ensuring that even if CI/CD fails, all unpublished changesets will still get published when the error is resolved.

### Deploying the example app

The `example-app.yml` workflow deploys the universal example app to GitHub
Pages on every push to `main`. Before the first run on `main` in a new
repository created from this template, open **Settings → Pages** and set
**Source = GitHub Actions**. This is a one-time manual step and cannot be
configured from a workflow because the Pages source defaults to
_Deploy from a branch_. Without it, the `pages-deploy` job fails with
`Get Pages site failed` or a permanent `Creating the Pages deployment failed`
error. After flipping the source, the workflow
provisions the Pages site on its first run.

### Auto-regenerated preview screenshots

The same `example-app.yml` workflow contains a `preview-regen` job that boots
the built example app in a headless Chromium via
[`browser-commander`](https://www.npmjs.com/package/browser-commander) +
Playwright and writes fresh screenshots to
`docs/screenshots/example-app/example-app-{locale}-{theme}.png` on every
push to `main` (and on `workflow_dispatch`). Any drift is committed back to
`main` so README/site images never go stale between releases. Screenshot-only
pushes do not match this workflow's path filter, while a protected-branch
fallback PR remains eligible for its required checks. The job runs in the
official Playwright container with the browser already installed, avoiding CI
stalls from live Chromium downloads.

The same script is available locally:

```bash
npm install --prefix examples/universal-app
npm run example:web:preview-images
# Verbose probe of <html data-theme>, <html lang>, and PNG signatures:
PREVIEW_VERBOSE=1 npm run example:web:preview-images
```

The matrix defaults to `{en, ru} × {light, dark}`. The shipped example app
has no localization or theme toggle yet, so every cell currently renders
the same UI — when a fork adds either, the matrix produces real per-cell
variants without script edits.

### Broken Link Checker

The link checker workflow (`.github/workflows/links.yml`) validates all links in Markdown and HTML files:

1. **Detection**: Uses [lychee](https://github.com/lycheeverse/lychee-action) to scan all `*.md` and `*.html` files
2. **Web Archive fallback**: For any broken links found, automatically checks the [Wayback Machine](https://web.archive.org) for archived versions
3. **Actionable suggestions**: Reports one of three outcomes for each broken link:
   - **Archived**: Suggests the Web Archive URL as a replacement
   - **Not archived**: Clearly reports the link is unrecoverable
4. **Scheduled checks**: Runs weekly to catch links that break over time (even if no files changed)
5. **Issue creation**: On scheduled runs, creates a GitHub Issue with the full broken links report

Add regex patterns to `.lycheeignore` to exclude URLs from checks (e.g., local dev URLs, example.com, known rate-limited sites).

## Configuration

### Updating Package Name

After creating a repository from this template, update the package name in:

1. `package.json`: replace `"@link-foundation/example-package-name"` with your package name
2. `.changeset/config.json`: Package references

Release scripts derive the package name from `package.json` at runtime, so no
script-level package-name constants need to be edited during template adoption.

### Protected-Branch Release Pull Requests

If `main` requires pull requests and the `Pipeline Status` check, the release
and instant-release jobs can use their built-in `GITHUB_TOKEN` to open a release
PR. Enable **Allow GitHub Actions to create and approve pull requests** in
repository Actions settings. The helper verifies that the version commit is a
direct child of the validated workflow SHA and contains only package metadata
and consumed changesets. It then creates a successful `Pipeline Status` check
on that exact commit, linked to the validating run, waits for every required
check, and merges the PR only after they pass. The release jobs alone receive
`checks: write`. Set `RELEASE_METADATA_PATHS` to a comma-separated list of
additional exact metadata paths for other package layouts.

An optional `RELEASE_PR_TOKEN` secret keeps the existing dedicated-token path
and takes precedence when set. Give that actor Contents and Pull requests write
access and Checks read access. The manual changeset-PR and generated-preview
paths still require the dedicated token. A short-lived GitHub App installation
token can be wired to the same inputs instead of a PAT.

### Optional Docker Hub Publishing

The included Dockerfile builds and tests the service. Docker publishing is disabled by default. To enable it, configure the following GitHub Actions settings.

| Setting              | Type               | Description                                                                           |
| -------------------- | ------------------ | ------------------------------------------------------------------------------------- |
| `DOCKERHUB_IMAGE`    | Variable           | Docker Hub image name, for example `namespace/image`. This enables Docker publishing. |
| `DOCKERHUB_USERNAME` | Variable           | Docker Hub username used by `docker/login-action`.                                    |
| `DOCKERHUB_TOKEN`    | Secret             | Docker Hub access token used for registry authentication.                             |
| `DOCKER_CONTEXT`     | Variable, optional | Docker build context. Defaults to `.`.                                                |
| `DOCKERFILE`         | Variable, optional | Dockerfile path. Defaults to `./Dockerfile`.                                          |

When enabled, the release workflow waits until the exact published npm version
is visible in the npm registry, then publishes Docker Hub tags for `latest` and
that same version. The Docker build also receives `NPM_PACKAGE_VERSION` as a
build argument so Dockerfiles can install the matching published package.

### ESLint Rules

Customize ESLint in `eslint.config.js`. Current configuration:

- ES Modules support
- Prettier integration
- No console restrictions (common in CLI tools)
- Strict equality enforcement
- Async/await best practices
- **Strict unused variables rule**: No exceptions - all unused variables, arguments, and caught errors must be removed (no `_` prefix exceptions)

### Prettier Options

Configured in `.prettierrc`:

- Single quotes
- Semicolons
- 2-space indentation
- 80-character line width
- ES5 trailing commas
- LF line endings

## Scripts Reference

| Script                               | Description                                           |
| ------------------------------------ | ----------------------------------------------------- |
| `bun test --timeout 30000`           | Run tests with Bun and a 30s per-test cap             |
| `npm test`                           | Run tests with Node.js and a 30s per-test cap         |
| `bun run lint`                       | Check code with ESLint                                |
| `bun run lint:fix`                   | Fix ESLint issues automatically                       |
| `bun run format`                     | Format code with Prettier                             |
| `bun run format:check`               | Check formatting without changing files               |
| `bun run check`                      | Run all checks (lint + format)                        |
| `npm run example:web:dev`            | Start the universal app Vite dev server               |
| `npm run example:web:build`          | Build the universal app static web bundle             |
| `npm run example:web:preview-images` | Regenerate preview screenshots via browser-commander  |
| `npm run example:desktop:package`    | Package the Electron desktop app locally              |
| `npm run example:mobile:sync`        | Build and sync the app bundle into Capacitor projects |
| `bun run changeset`                  | Create a new changeset                                |

## Contributing

See [CONTRIBUTING.md](docs/CONTRIBUTING.md) for detailed contribution guidelines.

Quick steps:

1. Fork the repository
2. Create a feature branch: `git checkout -b feature/my-feature`
3. Make your changes
4. Create a changeset: `bun run changeset`
5. Commit your changes (pre-commit hooks will run automatically)
6. Push and create a Pull Request

## Best Practices

This template implements CI/CD best practices for AI-driven development. See [BEST-PRACTICES.md](docs/BEST-PRACTICES.md) for details on:

- File size limits for AI readability
- Automated formatting and linting
- Multi-runtime and cross-platform testing
- Changeset-based versioning
- Concurrency control for CI/CD pipelines

## License

[Unlicense](LICENSE) - Public Domain
