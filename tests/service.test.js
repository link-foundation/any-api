import { describe, it } from 'test-anywhere';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Parser } from 'links-notation';
import { createLinoClient, decode } from 'lino-rest-api';
import { parse } from 'yaml';
import { SaxesParser } from 'saxes';
import Ajv2020 from 'ajv/dist/2020.js';
import {
  convertPage,
  fetchPage,
  formatView,
  pageView,
  generateSchema,
  generateOpenApi,
  createService,
  invokeApi,
} from '../src/api.js';
import { runCli } from '../bin/example-package-name.js';

const url = 'https://example.com/help';
const origin = 'https://example.com';
const capture = JSON.parse(readFileSync('examples/capture.json', 'utf8'));
const page = convertPage(capture.raw, capture);
const html = (raw, status = 200) =>
  new globalThis.Response(raw, {
    status,
    headers: { 'content-type': 'text/html' },
  });
const data = (value) =>
  convertPage(JSON.stringify(value), { url, contentType: 'application/json' });
const soap =
  '<s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope"><s:Body><r:Get xmlns:r="urn:books"><id>7</id></r:Get></s:Body></s:Envelope>';

describe('discovery from page evidence', () => {
  it('identifies inputs, descriptions, tables and images without exposing defaults as parameters', () => {
    const result = convertPage(
      `<link rel="service-desc" href="/openapi.json"><main>
      <form method="post" action="/create"><input value="private" name="title" required><input name="skip" disabled></form>
      <form action="javascript:bad()"></form><img alt="cover" src="image.png">
      <table><caption>Books</caption><tr><th>Title</th></tr><tr><td>A</td></tr></table>
      <script type="application/json">{"openapi":"3.1.0","paths":{"/info":{"get":{}}}}</script></main>`,
      { url }
    );
    const { operations, images, tables } = result.document;
    assert.deepEqual(
      operations.map((o) => [o.protocol, o.url]),
      [
        ['form', `${origin}/create`],
        ['description', `${origin}/openapi.json`],
        ['openapi', `${origin}/info`],
      ]
    );
    assert.deepEqual(operations[0].parameters, [
      { name: 'title', in: 'body', required: true },
    ]);
    assert.deepEqual(images, [{ url: `${origin}/image.png`, alt: 'cover' }]);
    assert.deepEqual(tables[0].rows, [['Title'], ['A']]);
    assert.match(result.notation, /operations .*protocol form/u);
  });

  it('reads every FAQ entry, visible Q&A and web-capture turn pairs', () => {
    const faq = {
      '@type': 'FAQPage',
      mainEntity: ['A', 'B'].map((title) => ({
        '@type': 'Question',
        name: title,
        acceptedAnswer: { text: `${title}!` },
      })),
    };
    const result = convertPage(
      `<script type="application/ld+json">${JSON.stringify(faq)}</script>
    <h2>C?</h2><p>Yes</p><h2>Unrelated</h2><p>No</p>`,
      { url }
    );
    assert.deepEqual(
      result.document.questions.map((q) => q.answers),
      [['A!'], ['B!'], ['Yes']]
    );
    assert.equal(page.document.questions[0].title, 'Where is the index?');
    const dialog = data({
      provider: 'chatgpt',
      turns: [
        { role: 'user', content: 'Which?' },
        { role: 'assistant', content: 'A', sourceEvidence: [{ pointer: 'p' }] },
      ],
    });
    assert.deepEqual(dialog.document.questions, [
      { title: 'Which?', answers: ['A'], evidence: 'turns' },
    ]);
    assert.match(dialog.notation, /sourceEvidence/u);
  });

  it('finds the same questions in standalone and embedded JSON-LD graphs', () => {
    const raw = JSON.stringify({
      '@context': 'https://schema.org',
      '@graph': [
        {
          '@type': 'FAQPage',
          mainEntity: [
            {
              '@type': 'Question',
              name: 'Where?',
              acceptedAnswer: { text: 'Here.' },
            },
            { '@id': '#when' },
          ],
        },
        {
          '@type': ['https://schema.org/Question'],
          '@id': '#when',
          name: 'When?',
          suggestedAnswer: [{ '@id': '#reply' }],
        },
        { '@id': '#reply', '@type': 'Answer', text: 'Today.' },
        { '@type': 'https://other.example/Question', name: 'Unrelated' },
      ],
    });
    const direct = convertPage(raw, {
      url,
      contentType: 'application/ld+json',
    });
    const embedded = convertPage(
      `<script type="application/ld+json">${raw}</script>`,
      { url }
    );
    for (const result of [direct, embedded]) {
      assert.deepEqual(
        result.document.questions.map(({ title, answers }) => [title, answers]),
        [
          ['Where?', ['Here.']],
          ['When?', ['Today.']],
        ]
      );
    }
    assert.equal(embedded.structured.title, 'Where?');
  });

  it('converts REST, OpenAPI YAML, Swagger and GraphQL introspection', () => {
    assert.equal(data({ result: 5 }).document.operations[0].protocol, 'rest');
    const yaml = convertPage(
      'openapi: 3.1.0\nservers: [{url: /v1}]\npaths:\n  /books/{id}:\n    get:\n      operationId: find\n      parameters: [{name: id, in: path, required: true}]',
      { url, contentType: 'application/yaml' }
    );
    assert.equal(yaml.structured.kind, 'yaml');
    const op = yaml.document.operations[0];
    assert.equal(op.url, `${origin}/v1/books/{id}`);
    assert.equal(op.parameters[0].required, true);
    const swagger = data({
      swagger: '2.0',
      host: 'api.example',
      basePath: '/v2',
      paths: { '/docs': { post: {} } },
    });
    assert.equal(
      swagger.document.operations[0].url,
      'https://api.example/v2/docs'
    );
    const graph = data({
      data: {
        __schema: {
          queryType: { name: 'Query' },
          types: [{ name: 'Query', fields: [{ name: 'books' }] }],
        },
      },
    });
    assert.equal(graph.document.operations[0].name, 'books');
    assert.equal(graph.document.operations[0].graphType, 'query');
  });
});
describe('operation binding and XML', () => {
  it('binds path, query and form parameters only when a caller invokes the operation', async () => {
    const docs = convertPage(
      '<pre><code>GET /items/{id} HTTP/1.1</code></pre><form action="/save" method="post"></form>',
      { url }
    );
    const [form, get] = docs.document.operations;
    const calls = [];
    const fetch = async (target, init) => {
      calls.push([target, init.body]);
      return html('ok');
    };
    await invokeApi({ ...get, params: { id: 'a/b', q: 'x & y' } }, { fetch });
    await invokeApi({ ...form, params: { title: 'a=b' } }, { fetch });
    await assert.rejects(invokeApi(get, { fetch }), /Missing path/u);
    assert.deepEqual(calls, [
      [`${origin}/items/a%2Fb?q=x+%26+y`, undefined],
      [`${origin}/save`, 'title=a%3Db'],
    ]);
    assert.deepEqual(
      generateOpenApi(docs).paths['/invoke'].post.requestBody.content[
        'application/json'
      ].examples.operation2.value,
      get
    );
  });

  it('matches WSDL service ports to bindings and retains mixed XML and SOAP content', () => {
    const wsdl = convertPage(
      `<definitions xmlns="http://schemas.xmlsoap.org/wsdl/" xmlns:s="http://schemas.xmlsoap.org/wsdl/soap/">
    <binding name="Books"><operation name="Lookup"><s:operation soapAction="urn:lookup"/></operation></binding>
    <service><port binding="t:Books"><s:address location="/soap"/></port></service></definitions>`,
      { url, contentType: 'text/xml' }
    );
    assert.deepEqual(wsdl.document.operations, [
      {
        protocol: 'soap',
        method: 'POST',
        url: `${origin}/soap`,
        name: 'Lookup',
        action: 'urn:lookup',
        contentType: 'text/xml',
      },
    ]);
    const result = convertPage(soap, {
      url,
      contentType: 'application/soap+xml',
    });
    assert.equal(result.structured.kind, 'soap');
    assert.equal(result.document.operations[0].name, 'Get');
    const xml = convertPage('<a>before<b/>after</a>', {
      url,
      contentType: 'text/xml',
    });
    assert.equal(xml.structured.root.children[2].text, 'after');
    assert.equal(
      new Parser({ syntax: false }).parse(xml.notation)[0].values[2].values[1]
        .id,
      xml.raw
    );
    for (const raw of [
      '<a>',
      '<!DOCTYPE x><x/>',
      '<x>'.repeat(25) + '</x>'.repeat(25),
    ]) {
      const bad = convertPage(raw, { url, contentType: 'application/xml' });
      assert.equal(bad.structured.kind, 'text');
      assert.equal(bad.raw, raw);
      assert.ok(bad.structured.warning);
    }
  });
});

describe('representations', () => {
  it('parses every view with real codecs and validates the inferred schema against the captured record', () => {
    for (const view of ['page', 'questions', 'api', 'schema', 'openapi']) {
      const value = pageView(page, view);
      const lino = formatView(value);
      if (view === 'page') {
        assert.equal(lino, page.notation);
      } else {
        assert.deepEqual(decode(lino), value);
      }
      assert.deepEqual(JSON.parse(formatView(value, 'json')), value);
      assert.deepEqual(parse(formatView(value, 'yaml')), value);
      new SaxesParser().write(formatView(value, 'xml')).close();
    }
    const schema = decode(formatView(generateSchema(page)));
    const validate = new Ajv2020().compile(schema);
    assert.ok(validate(page));
    assert.ok(!validate({ ...page, raw: 12 }));
    const spec = generateOpenApi(page);
    assert.deepEqual(
      spec.paths['/page'].get.responses[200].content['application/json'].schema,
      schema
    );
    assert.equal(spec.paths['/invoke'].post.requestBody.required, true);
    assert.deepEqual(spec['x-operations'], page.document.operations);
  });

  it('keeps schemas for deep data within the notation depth bound', () => {
    const raw = `${'{"nested":'.repeat(20)}0${'}'.repeat(20)}`;
    const deep = convertPage(raw, { url, contentType: 'application/json' });
    for (const view of ['api', 'schema', 'openapi']) {
      const result = formatView(pageView(deep, view));
      assert.ok(new Parser({ syntax: false }).parse(result).length);
    }
    const schema = decode(formatView(generateSchema(deep)));
    assert.ok(new Ajv2020().compile(schema)(deep));
  });

  it('reads the native service description back into callable operations', () => {
    const raw = formatView(pageView(page, 'api'));
    const result = convertPage(raw, { url, contentType: 'text/lino' });
    assert.equal(result.structured.kind, 'lino');
    assert.ok(
      result.document.operations.some(
        (op) =>
          op.protocol === 'lino' &&
          op.method === 'POST' &&
          op.url === `${origin}/convert`
      )
    );
  });

  it('encodes XML controls, escapes markup and keeps raw YAML scalars', () => {
    const value = convertPage('one\u0000<&>\r\n', {
      url,
      contentType: 'text/plain',
    });
    assert.deepEqual(parse(formatView(value, 'yaml')), value);
    const xml = formatView(value, 'xml');
    assert.match(xml, /encoding="base64"/u);
    new SaxesParser().write(xml).close();
    assert.throws(() => formatView(page, 'unknown'), /format/u);
  });

  it('uses the same views in the CLI for offline, fetched and invoked input', async () => {
    const output = [];
    const io = {
      stdout: (line) => output.push(line),
      stderr: assert.fail,
      fetch: async () => html(capture.raw),
    };
    for (const argv of [
      ['convert', 'examples/capture.json'],
      ['api', url, '--yaml'],
      ['questions', url, '--xml'],
      ['invoke', 'examples/capture.json', '--json'],
    ]) {
      assert.equal(await runCli(argv, io), 0);
    }
    assert.equal(output[0], page.notation.trimEnd());
    assert.equal(parse(output[1]).operations[0].protocol, 'form');
    new SaxesParser().write(output[2]).close();
    assert.equal(JSON.parse(output[3]).page.raw, page.raw);
  });
});

describe('bounded browser fallback', () => {
  it('renders only on evidence or explicit request and validates the final origin', async () => {
    const render = async () => ({ url, raw: capture.raw });
    for (const fetch of [
      async () => html('', 403),
      async () => html('<div id="root"></div><script src="/app"></script>'),
      async () => {
        throw new TypeError('fetch failed');
      },
    ]) {
      const stages = [];
      const result = await fetchPage(url, {
        fetch,
        render,
        trace: (stage) => stages.push(stage),
      });
      assert.deepEqual(stages, ['direct', 'browser']);
      assert.equal(result.source.captureMethod, 'browser');
      assert.equal(result.raw, capture.raw);
    }
    const direct = await fetchPage(url, {
      fetch: async () => html(capture.raw),
      render: assert.fail,
    });
    assert.deepEqual(direct, page);
    const settings = {
      browser: 'always',
      fetch: assert.fail,
      allowedOrigins: [origin],
    };
    await assert.rejects(
      fetchPage(url, {
        ...settings,
        render: async () => ({ url: 'https://other.example', raw: 'x' }),
      }),
      /allowed/u
    );
    await assert.rejects(
      fetchPage(url, { ...settings, render, maxBytes: 1 }),
      /exceeds/u
    );
    await assert.rejects(
      fetchPage(url, {
        ...settings,
        render: async () => ({ raw: '<title>Just a moment...</title>' }),
      }),
      /challenge/u
    );
    await assert.rejects(
      fetchPage(url, {
        ...settings,
        render: assert.fail,
        signal: AbortSignal.abort(),
      })
    );
  });

  it('keeps the original shell alongside the rendered document', async () => {
    const raw = '<main>Loading...</main><script src="/app"></script>';
    const result = await fetchPage(url, {
      fetch: async () => html(raw),
      render: async () => ({ raw: capture.raw }),
    });
    assert.equal(result.document.initial.raw, raw);
    assert.equal(result.raw, capture.raw);
    assert.match(result.notation, /initial .*Loading/u);
  });

  it('checks redirects before issuing another request', async () => {
    let calls = 0;
    await assert.rejects(
      fetchPage(url, {
        allowedOrigins: [origin],
        fetch: async (_, init) => {
          calls++;
          assert.equal(init.redirect, 'manual');
          return globalThis.Response.redirect('https://other.example/');
        },
      }),
      /allowed/u
    );
    assert.equal(calls, 1);
  });
});

async function serve(test) {
  const server = createService({
    allowedOrigins: [origin],
    fetch: async (target, init) => {
      assert.equal(target, url);
      if (init.method === 'POST') {
        assert.equal(init.headers.SOAPAction, '"urn:lookup"');
        assert.equal(init.body, soap);
        return new globalThis.Response(soap, {
          headers: { 'content-type': 'text/xml' },
        });
      }
      return html(capture.raw);
    },
  });
  await new Promise((resolve, reject) =>
    server.once('error', reject).listen(0, '127.0.0.1', resolve)
  );
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    await test(base, createLinoClient(base));
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

describe('LINO REST and conventional clients', () => {
  it('serves discovery, pages, offline capture and SOAP invocation through the published client', () =>
    serve(async (base, client) => {
      assert.equal((await client.describe()).lino_api, '1.0');
      assert.deepEqual(
        (await client.get('/page', { query: { url } })).data,
        page
      );
      assert.deepEqual((await client.post('/convert', capture)).data, page);
      assert.deepEqual(
        (await client.get('/questions', { query: { url } })).data.questions,
        page.document.questions
      );
      const result = await client.post('/invoke', {
        url,
        method: 'POST',
        contentType: 'text/xml',
        action: 'urn:lookup',
        body: soap,
      });
      assert.equal(result.data.page.structured.kind, 'soap');
      assert.equal(result.data.page.raw, soap);
      const spec = await (
        await fetch(`${base}/.well-known/openapi.json`)
      ).json();
      assert.equal(spec.openapi, '3.1.0');
    }));

  it('negotiates fallbacks, refuses excluded types and rejects unapproved targets', () =>
    serve(async (base) => {
      const route = `${base}/page?url=${encodeURIComponent(url)}`;
      const request = (accept) => fetch(route, { headers: { accept } });
      assert.deepEqual(await (await request('text/lino;q=0,*/*')).json(), page);
      assert.deepEqual(
        parse(await (await request('application/yaml')).text()),
        page
      );
      const xml = await request('application/xml');
      assert.match(xml.headers.get('content-type'), /application\/xml/u);
      new SaxesParser().write(await xml.text()).close();
      assert.equal((await request('image/png')).status, 406);
      assert.equal(
        (await fetch(`${base}/page?url=https://other.example`)).status,
        400
      );
      assert.equal(
        (
          await fetch(`${base}/convert`, {
            method: 'POST',
            headers: { 'content-type': 'text/plain' },
            body: 'bad',
          })
        ).status,
        415
      );
      const api = await fetch(`${base}/api?url=${encodeURIComponent(url)}`, {
        headers: { accept: 'application/json' },
      });
      assert.deepEqual(await api.json(), pageView(page, 'api'));
    }));

  it('preserves upstream error status and maps SOAP 1.2 actions', async () => {
    const result = await invokeApi(
      {
        url,
        method: 'POST',
        body: soap,
        contentType: 'application/soap+xml',
        action: 'get',
      },
      {
        fetch: async (_, init) => {
          assert.equal(
            init.headers['content-type'],
            'application/soap+xml; action="get"'
          );
          return new globalThis.Response('{"error":true}', {
            status: 422,
            headers: { 'content-type': 'application/json' },
          });
        },
      }
    );
    assert.equal(result.status, 422);
    assert.equal(result.page.document.operations[0].method, 'POST');
  });
});
