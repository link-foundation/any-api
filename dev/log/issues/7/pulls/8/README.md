# Reading a web page as a links network

## Intake and acceptance plan

The [issue snapshot](issue.json) and [initial draft](pr.json) record the request on 2026-12-17. The sub-issue list, issue comments, PR conversation, inline comments and reviews were all empty at intake. The repository started with a calculator library and CLI, a release pipeline and a placeholder PR marker. There was no page reader. This is the requirement inventory used for [PR 8](https://github.com/link-foundation/any-api/pull/8).

| Request | Proposed approach and implementation | Evidence and checks |
| --- | --- | --- |
| Access arbitrary internet pages as an API | Split transport from interpretation so a GET, saved response and caller-rendered document use the same converter. Keep the existing calculator exports and commands. | [Public entry point](../../../../../../src/api.js), [fetch and conversion](../../../../../../src/pages.js), HTTP, CLI and package metadata tests |
| Provide pages as Links Notation | Use a single named root, a stable vocabulary, ordered children and the official reference writer. | [Tests](../../../../../../tests/pages.test.js) parse the output and inspect actual child links, source URL and original data including control characters. |
| Describe Wikipedia articles | Scope the body to article content. Accumulate lead paragraphs until the first heading, then associate paragraphs with headings in source order. | French fixture with a misleading first container, Parsoid fixture, live observation below |
| Describe Stack Overflow questions and answers | Prefer the post DOM for order and code. Use Schema.org data for sites that publish Q&A separately. | Multiple, accepted and unanswered cases, nested microdata and malformed JSON-LD tests. Live access limit below. |
| Add more examples | Model a manual, a book API and a line-oriented note. Preserve unfamiliar formats. | [Five executable examples](../../../../../../examples/pages.js), binary and invalid JSON tests |
| Follow meta-language and meta-ontology practices | Separate structure, provenance and source. Encode repeated values as ordered links with document-local meaning. Validate the reader against the writer. | Parser assertions for article headings, acceptance, Unicode, reserved characters, hostile keys and empty values |
| Keep raw data beside the structured form and enable later Formal AI work | Carry decoded source or base64 in the same record as the derived tree. Keep conversion deterministic and usable offline. | Tests compare parsed raw values to input. The consumer boundary is described below. |
| Research, log, document, validate and keep changes consistent | Collect intake, compare components, try real inputs, record counterexamples, synchronize declarations and both locks, add a minor changeset, run focused cross-runtime tests and submit the full candidate to CI. | This directory, [usage](../../../../../../README.md), [declarations](../../../../../../src/api.d.ts), [PR checks](https://github.com/link-foundation/any-api/pull/8/checks) |

## Data and counterexamples

These observations are from 2026-12-17. Counts describe a particular response. They are unsuitable as permanent assertions against live sites. The fixtures use original small examples, so tests can run offline without redistributing third-party pages.

- The CLI fetched [JavaScript on Wikipedia](https://en.wikipedia.org/wiki/JavaScript) as UTF-8 HTML. Source SHA-256 was `0f1a6e58df910184af19e8d5e791dc297779854e060292d0262e75283a72916a`. Selecting the first `.mw-parser-output` found one link and zero paragraphs. Two such containers preceded the actual body. Preferring the one in `#mw-content-text` gave five lead paragraphs, 57 section headings and 1,476 HTTP(S) link occurrences. The Links Notation parser recovered the original source exactly. The [MediaWiki HTML specification](https://www.mediawiki.org/wiki/Specs/HTML/2.8.0) also describes section markup. A separate fixture covers `data-mw-section-id` and relative references under a base URL.
- Stack Overflow question pages 231767 and 11227809 returned HTTP 403. The public Stack Exchange API returned a quota error. A refusal is surfaced to the caller. The test corpus models the question container, current and legacy post bodies, accepted marker, hidden indicator, code and vote metadata. This verifies supplied HTML. It cannot certify the current live layout or availability.
- To check real markup without depending on live access, I ran the same conversion on five saved pages. The [snapshot of question 9406093](https://github.com/plandes/zotsite/blob/master/doc/demo/storage/i103.html) (blob `fbbba881d02f30b1af671e77c450e0c55ef9518b`) yielded answer IDs 9572724, 13979391, 9406131, 36973290 and 32225820 in source order. Only the first had an accepted marker. The [snapshot of 40799696](https://github.com/Jonathan2251/lbd/blob/master/References/llvm-ir-vs-gimple.html) yielded one answer with five code blocks. [StackSkim](https://github.com/andrewhead/StackSkim/tree/master/eval/e5/scrape/www.stackoverflow.com/questions) samples 6233805, 22705019 and 3929301 each yielded one accepted answer. All five raw sources round-tripped exactly.
- The [Google Q&A structured data guide](https://developers.google.com/search/docs/appearance/structured-data/qapage) supplies parallel JSON-LD and microdata examples. Passing each HTML example to `convertPage` initially classified only the JSON-LD one as a question. After adding scoped property lookup, both yielded three answers with acceptance flags true, false, false. A naive descendant search would give a question without a score the score of its first answer. A regression test leaves that question's score empty.
- Initial [Security run](https://github.com/link-foundation/any-api/actions/runs/50049299435) at `3f24083` failed the example app npm audit. The combined log identified Vite at line 4773 and semver at lines 375 and 4774. Updating Vite to 6.4.6 and the affected semver releases, including a narrow override for the builder's restricted range, produced zero npm audit findings in both affected locks.
- [Checks at b5e3b26](https://github.com/link-foundation/any-api/actions/runs/50051559313) failed only the Windows release formatter fixture. In the combined log, Bun line 5699, Node line 9797 and Deno line 22787 show the same missing module in the parent of the temporary project. The Windows shim used `%~dp0..\prettier` when invoked by name through npx. Giving it the full path to the linked formatter preserves offline execution and the real release and formatting assertions.

## Component choices and boundaries

[LinkeDOM](https://github.com/WebReflection/linkedom) supplies a DOM and selectors without running a browser. This preserves post boundaries that a text-only reader such as [Readability](https://github.com/mozilla/readability) could collapse. The tradeoff is that dynamic content must already be present. Site-specific REST APIs can supply richer fields but would require separate requests and could describe a different revision. The HTML adapters derive their fields from the same raw input they return.

[Meta-language's indented grammar documents](https://github.com/link-foundation/meta-language/pull/272) motivate a named root with indented children. [Meta-ontology](https://github.com/link-foundation/meta-ontology) separates definition from description and retains provenance during merges. Its [round-trip work](https://github.com/link-foundation/meta-ontology/pull/28) motivated testing the reconstructed values. Each page is an independent document. Consumers merging pages should scope the root to the source URL and revision. Repeated links and posts keep their order and separate observations. Normalization affects extracted text only. Predicate names come from a fixed schema. Even JSON keys are values. The [Links Notation library](https://github.com/link-foundation/links-notation) handles delimiters, comments and encoded references. This is an application vocabulary, with no claim of ontology proofs or grammar execution.

[Formal AI](https://github.com/link-assistant/formal-ai) uses symbolic links and supports [lino-objects-codec](https://github.com/link-foundation/lino-objects-codec). The issue places that processor later. This PR provides a local handoff with no inference or automatic data transfer. A consumer can inspect `page.structured.kind`, process `page.raw` according to `page.source.encoding`, then attach its interpretation as a separate observation tied to the source. It can parse `page.notation` directly with the Links Notation parser or pass the JSON record to the object codec if that wire format is required. Those formats have distinct schemas. The raw reference is the fidelity check. Extracted text cannot reconstruct the HTML.

All adapters are native JavaScript. No Rust jobs, translations or carried implementations are involved. A generic page captures available text and links without guaranteeing site-specific semantics. Binary input has metadata and bytes only. HTML scripts, authenticated browsing, automatic pagination, OCR and live Formal AI processing are outside the page conversion contract.

## Reproduction

From the repository root with dependencies installed, run the following in sequence.

```sh
node examples/pages.js
node --test tests/pages.test.js tests/index.test.js tests/package-metadata.test.js
bun test tests/pages.test.js
deno test -A --frozen tests/pages.test.js
npm run check
```

For a live sample, run `node bin/example-package-name.js page https://en.wikipedia.org/wiki/JavaScript --json`. Compare the result's raw string with the last child's value under the parsed page root. Avoid writing real private pages to test logs.
