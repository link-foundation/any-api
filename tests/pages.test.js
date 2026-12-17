import { describe, it, expect } from 'test-anywhere';
import { strict as assert } from 'node:assert';
import { Parser } from 'links-notation';
import { convertPage, fetchPage } from '../src/api.js';
import { runCli } from '../bin/example-package-name.js';

const url = 'https://docs.example/page';
const wiki = 'https://fr.wikipedia.org/wiki/Test';
const stack = 'https://stackoverflow.com/questions/7/example';

function parsePage(page) {
  const links = new Parser({ syntax: false }).parse(page.notation);
  expect(links.length).toBe(1);
  expect(links[0].id).toBe('page');
  const [source, structured, raw] = links[0].values;
  expect(source.values[0].id).toBe('source');
  expect(source.values[1].values[1].id).toBe(page.source.url);
  expect(structured.values[0].id).toBe('structured');
  expect(raw.values.map((value) => value.id)).toEqual(['raw', page.raw]);
  return structured;
}

function fields(link, name) {
  return link.values.filter((child) => child.values[0]?.id === name);
}

describe('page semantics', () => {
  it('scopes Wikipedia extraction to the article and keeps section order', () => {
    const raw = `<html lang="fr"><head><title>Test — Wikipédia</title></head>
      <body><div class="mw-parser-output"><p>Navigation</p></div>
      <h1 id="firstHeading">Test</h1>
      <div id="mw-content-text"><div class="mw-parser-output">
      <p>Un <a href="/wiki/Essai">essai</a> &amp; un test.</p>
      <h2>Début<span class="mw-editsection">modifier</span></h2>
      <p>Un.</p><p>Deux.</p><h3>Suite</h3><p>Trois.</p>
      </div></div></body></html>`;
    const page = convertPage(raw, { url: wiki });
    expect(page.raw).toBe(raw);
    expect(page.structured).toEqual({
      kind: 'article',
      title: 'Test',
      language: 'fr',
      description: '',
      links: [{ url: 'https://fr.wikipedia.org/wiki/Essai', label: 'essai' }],
      lead: ['Un essai & un test.'],
      sections: [
        { level: 2, heading: 'Début', paragraphs: ['Un.', 'Deux.'] },
        { level: 3, heading: 'Suite', paragraphs: ['Trois.'] },
      ],
    });
    const sections = fields(parsePage(page), 'sections')[0];
    expect(
      fields(sections, 'item').map(
        (item) => fields(item, 'heading')[0].values[1].id
      )
    ).toEqual(['Début', 'Suite']);
    expect(
      convertPage(raw, { url: 'https://fakewikipedia.org/wiki/Test' })
        .structured.kind
    ).toBe('page');
  });

  it('reads Parsoid sections with a document base', () => {
    const page = convertPage(
      '<base href="https://fr.wikipedia.org/wiki/"><section data-mw-section-id="0"><p><a href="./Chat">Chat</a></p></section>',
      { url: wiki }
    );
    expect(page.structured.kind).toBe('article');
    expect(page.structured.links[0].url).toBe(
      'https://fr.wikipedia.org/wiki/Chat'
    );
  });

  it('keeps Stack Overflow answers, code, score and acceptance attached to the right post', () => {
    const raw = `<h1><a class="question-hyperlink">Why?</a></h1>
      <div id="question" data-questionid="7"><div class="js-post-body"><p>What is 2 &lt; 3?</p></div><a class="post-tag">js</a></div>
      <div class="answer" data-answerid="9"><div class="post-text">First</div>
      <div class="js-accepted-answer-indicator d-none"></div></div>
      <div class="answer accepted-answer" data-answerid="11"><span class="js-vote-count" data-value="3"></span>
      <div class="s-prose js-post-body">Try<pre><code>2 &lt; 3\n  &amp;&amp; true</code></pre></div>
      <div class="user-details"><a>Ada</a></div></div>`;
    const page = convertPage(raw, { url: stack });
    const data = page.structured;
    expect(data.kind).toBe('question');
    expect(data.title).toBe('Why?');
    expect(data.tags).toEqual(['js']);
    expect(data.question.id).toBe('7');
    expect(data.question.body).toBe('What is 2 < 3?');
    expect(data.answers.map((a) => [a.id, a.accepted])).toEqual([
      ['9', false],
      ['11', true],
    ]);
    expect(data.answers[1].code).toEqual(['2 < 3\n  && true']);
    expect(data.answers[1].score).toBe('3');
    expect(data.answers[1].author).toBe('Ada');
    expect(
      fields(fields(parsePage(page), 'answers')[0], 'item').map(
        (item) => fields(item, 'accepted')[0].values[1].id
      )
    ).toEqual(['false', 'true']);
    expect(
      convertPage(raw, { url: 'https://stackoverflow.com.example/' }).structured
        .kind
    ).toBe('page');
  });

  it('supports unanswered questions and generic QAPage JSON-LD', () => {
    const empty = convertPage(
      '<div id="question"><div class="post-text">Help?</div></div>',
      { url: stack }
    );
    expect(empty.structured.answers).toEqual([]);
    const raw = `<script type="application/ld+json">{bad}</script>
    <script type="application/ld+json">{"@graph":[{"@type":"QAPage","mainEntity":{"@type":"Question","name":"Why?","text":"Explain","acceptedAnswer":{"text":"Yes","author":{"name":"A"}},"suggestedAnswer":[{"text":"Maybe"}]}}]}</script>`;
    const page = convertPage(raw, { url });
    expect(
      page.structured.answers.map((answer) => [answer.body, answer.accepted])
    ).toEqual([
      ['Yes', true],
      ['Maybe', false],
    ]);
    expect(page.structured.answers[0].author).toBe('A');
    parsePage(page);
  });

  it('scopes microdata authors and scores to the post that owns them', () => {
    const raw = `<div itemscope itemtype="https://schema.org/Question">
      <h2 itemprop="name">Why?</h2><p itemprop="text">Explain</p>
      <div itemprop="acceptedAnswer" itemscope><p itemprop="text">Yes</p>
      <span itemprop="upvoteCount">2</span><span itemprop="author">Ada</span>
      <div itemprop="comment" itemscope><p itemprop="text">Thanks</p></div></div></div>`;
    const page = convertPage(raw, { url });
    expect(page.structured.question.author).toBe('');
    expect(page.structured.question.score).toBe('');
    expect(page.structured.answers[0].author).toBe('Ada');
    expect(page.structured.answers[0].body).toBe('Yes');
    expect(page.structured.answers[0].accepted).toBe(true);
    parsePage(page);
  });

  it('keeps arbitrary HTML with inert scripts, filtered links and visible text', () => {
    const raw = `<meta name="description" content="A guide"><main><h1>Guide</h1><script>throw 1</script><style>css</style><p hidden>hidden</p><p>Hi <a href="../start">start</a></p><a href="javascript:void(0)">skip</a></main>`;
    const page = convertPage(raw, { url });
    expect(page.structured.text).toBe('Guide Hi start skip');
    expect(page.structured.description).toBe('A guide');
    expect(page.structured.links).toEqual([
      { label: 'start', url: 'https://docs.example/start' },
    ]);
    expect(page.structured.headings).toEqual(['Guide']);
    expect(page.raw).toBe(raw);
    parsePage(page);
  });
});

describe('data and escaping', () => {
  it('represents JSON containers, hostile keys and typed scalar values', () => {
    const page = convertPage(
      '{"__proto__":[false,null,"false",0],"x: # ()":{}}',
      { url, contentType: 'Application/ld+json; charset=UTF-8' }
    );
    expect(page.structured.kind).toBe('json');
    const { members } = page.structured.root;
    expect(members[0].key).toBe('__proto__');
    expect(members[0].value.values.map((v) => v.type)).toEqual([
      'boolean',
      'null',
      'string',
      'number',
    ]);
    expect(members[1].value.members).toEqual([]);
    parsePage(page);
    const invalid = convertPage('{', { url, contentType: 'application/json' });
    expect(invalid.structured).toEqual({
      kind: 'text',
      text: '{',
      warning: 'Invalid JSON',
    });
  });

  it('stays within the default Links Notation parser nesting limit', () => {
    for (const depth of [20, 21, 24]) {
      const raw = `${'{"nested":'.repeat(depth)}0${'}'.repeat(depth)}`;
      const page = convertPage(raw, { url, contentType: 'application/json' });
      expect(page.structured.kind).toBe(depth === 20 ? 'json' : 'text');
      parsePage(page);
    }
  });

  it('retains the source when JSON exceeds safe depth or precision', () => {
    for (const raw of [
      '9007199254740993',
      `${'['.repeat(49)}0${']'.repeat(49)}`,
    ]) {
      const page = convertPage(raw, { url, contentType: 'application/json' });
      expect(page.structured.kind).toBe('text');
      expect(Boolean(page.structured.warning)).toBe(true);
      parsePage(page);
    }
  });

  it('round trips hostile values without adding links or losing raw text', () => {
    for (const raw of [
      '',
      'a (#) "quoted" \u0000\r\npage: bad',
      "é 😊 ' # ) ( : ",
      '~1{41}',
      '# comment',
    ]) {
      const page = convertPage(raw, { url, contentType: 'text/plain' });
      expect(page.raw).toBe(raw);
      expect(fields(parsePage(page), 'text')[0].values[1].id).toBe(raw);
      expect(
        convertPage(raw, { url, contentType: 'text/plain' }).notation
      ).toBe(page.notation);
    }
  });
});

describe('HTTP and CLI', () => {
  it('uses the final URL and decoded response media type', async () => {
    const page = await fetchPage(url, {
      fetch: async (target, options) => {
        expect(target).toBe(url);
        expect(options.credentials).toBe('omit');
        expect(options.signal.aborted).toBe(false);
        const response = new globalThis.Response(
          '<div id="mw-content-text"><p>test</p></div>',
          { headers: { 'content-type': 'text/html; charset="utf-8"' } }
        );
        Object.defineProperty(response, 'url', { value: wiki });
        return response;
      },
    });
    expect(page.source.requestedUrl).toBe(url);
    expect(page.source.url).toBe(wiki);
    expect(page.structured.kind).toBe('article');
    parsePage(page);
  });

  it('preserves binary and undecodable responses', async () => {
    for (const type of [
      'application/octet-stream',
      'text/plain; charset=utf-8',
    ]) {
      const page = await fetchPage(url, {
        maxBytes: 2,
        fetch: async () =>
          new globalThis.Response(new Uint8Array([0, 255]), {
            headers: { 'content-type': type },
          }),
      });
      expect(page.source.encoding).toBe('base64');
      expect(page.raw).toBe('AP8=');
      expect(page.structured.bytes).toBe(2);
      parsePage(page);
    }
  });

  it('rejects invalid URLs, HTTP failures, cancellation and oversized bodies', async () => {
    await assert.rejects(fetchPage('file:///test'), /HTTP/);
    await assert.rejects(
      fetchPage('https://user@docs.example/'),
      /credentials/
    );
    await assert.rejects(fetchPage(url, { maxBytes: 0 }), /limits/);
    await assert.rejects(fetchPage(url, { timeoutMs: -1 }), /limits/);
    await assert.rejects(
      fetchPage(url, {
        fetch: async () => new globalThis.Response('error', { status: 403 }),
      }),
      /HTTP 403/
    );
    await assert.rejects(
      fetchPage(url, {
        maxBytes: 3,
        fetch: async () => new globalThis.Response('éé'),
      }),
      /exceeds 3/
    );
    const signal = AbortSignal.abort(new Error('stopped'));
    await assert.rejects(
      fetchPage(url, {
        signal,
        fetch: async (_, init) => init.signal.throwIfAborted(),
      }),
      /stopped/
    );
  });

  it('prints the same page as Links Notation and JSON through the CLI', async () => {
    const output = [];
    const io = {
      stdout: (line) => output.push(line),
      stderr: () => assert.fail(),
      fetch: async () =>
        new globalThis.Response('<h1>Test</h1>', {
          headers: { 'content-type': 'text/html' },
        }),
    };
    expect(await runCli(['page', url], io)).toBe(0);
    expect(await runCli(['page', url, '--json'], io)).toBe(0);
    const page = JSON.parse(output[1]);
    expect(page.structured.title).toBe('Test');
    expect(page.notation.trimEnd()).toBe(output[0]);
    parsePage(page);
  });

  it('reports CLI usage and fetch failures without emitting page data', async () => {
    const errors = [];
    const io = {
      stderr: (message) => errors.push(message),
      stdout: () => assert.fail(),
    };
    expect(await runCli(['page'], io)).toBe(1);
    expect(await runCli(['page', 'file:///test'], io)).toBe(1);
    expect(errors.length).toBe(2);
  });
});
