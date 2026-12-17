import { SaxesParser } from 'saxes';

export function resolveLink(href, base) {
  try {
    const url = new globalThis.URL(href, base);
    if (
      ['http:', 'https:'].includes(url.protocol) &&
      !url.username &&
      !url.password
    ) {
      return url.href;
    }
  } catch {
    // Invalid references stay in the source.
  }
  return null;
}

const methods = ['get', 'post', 'put', 'patch', 'delete', 'head', 'options'];
const many = (value) => (Array.isArray(value) ? value : [value]);
const label = (node) => node.textContent.trim().replace(/\s+/gu, ' ');
const string = (value) => (typeof value === 'string' ? value : '');

function discoverForms(document, base) {
  const operations = [];
  for (const form of document.querySelectorAll('form')) {
    const url = resolveLink(form.getAttribute('action') || '', base);
    const method = (form.getAttribute('method') || 'GET').toUpperCase();
    if (!url || !['GET', 'POST'].includes(method)) {
      continue;
    }
    const parameters = [];
    for (const input of form.querySelectorAll(
      'input[name],textarea[name],select[name]'
    )) {
      if (
        !input.hasAttribute('disabled') &&
        !['submit', 'reset', 'button', 'image'].includes(input.type)
      ) {
        parameters.push({
          name: input.getAttribute('name'),
          in: method === 'GET' ? 'query' : 'body',
          required: input.hasAttribute('required'),
        });
      }
    }
    operations.push({
      protocol: 'form',
      method,
      url,
      parameters,
      contentType:
        form.getAttribute('enctype') || 'application/x-www-form-urlencoded',
    });
  }
  return operations;
}

function discoverLinks(document, base) {
  const operations = [];
  for (const link of document.querySelectorAll('a[href],link[href]')) {
    const url = resolveLink(link.getAttribute('href'), base);
    if (!url) {
      continue;
    }
    const relations = (link.getAttribute('rel') || '')
      .toLowerCase()
      .split(/\s+/u);
    const type = link.getAttribute('type') || '';
    let protocol;
    if (
      relations.includes('service-desc') ||
      /\/openapi\.(?:json|ya?ml)(?:[?#]|$)/iu.test(url)
    ) {
      protocol = 'description';
    } else if (
      relations.includes('alternate') &&
      /[/+](?:json|xml|yaml)$/iu.test(type)
    ) {
      protocol = 'alternate';
    } else if (/\?wsdl(?:&|$)/iu.test(url)) {
      protocol = 'wsdl';
    }
    if (protocol) {
      operations.push({ protocol, method: 'GET', url, contentType: type });
    }
  }
  return operations;
}

function documentedRequests(root, base) {
  const operations = [];
  for (const node of root.querySelectorAll('pre,code')) {
    if (node.localName === 'code' && node.closest('pre')) {
      continue;
    }
    for (const line of node.textContent.split('\n')) {
      const match =
        /^(GET|HEAD|POST|DELETE|PUT|PATCH|OPTIONS)\s+((?:https?:\/\/|\/)[^\s]*)(?:\s+HTTP\/[0-9.]+)?$/u.exec(
          line.trim()
        );
      const target = match && resolveLink(match[2], base);
      if (target) {
        operations.push({
          protocol: 'rest',
          method: match[1],
          url: target.replaceAll('%7B', '{').replaceAll('%7D', '}'),
        });
      }
    }
  }
  return operations;
}

function visibleQuestions(root) {
  const questions = [];
  for (const node of root.querySelectorAll('summary,h1,h2,h3,h4,h5,h6,dt')) {
    const title = label(node);
    const next = node.nextElementSibling;
    if (!/[?？]$/u.test(title) || !next) {
      continue;
    }
    if (
      ['p', 'dd', 'div', 'ul', 'ol', 'pre'].includes(next.localName) &&
      label(next)
    ) {
      questions.push({
        title,
        answers: [label(next)],
        evidence: node.localName,
      });
    }
  }
  return questions;
}

export function htmlDocument(document, root, base, questions) {
  const images = [];
  for (const node of root.querySelectorAll('img[src]')) {
    const url = resolveLink(node.getAttribute('src'), base);
    if (url) {
      images.push({ url, alt: node.getAttribute('alt') || '' });
    }
  }
  const tables = Array.from(root.querySelectorAll('table'), (table) => ({
    caption: table.querySelector('caption')?.textContent.trim() || '',
    rows: Array.from(table.querySelectorAll('tr'), (row) =>
      Array.from(row.children, label)
    ),
  }));
  return {
    images,
    tables,
    operations: [
      ...discoverForms(document, base),
      ...discoverLinks(document, base),
      ...documentedRequests(root, base),
    ],
    questions: [...questions, ...visibleQuestions(root)],
  };
}

function serverUrl(op, item, data, base) {
  const server = (op.servers || item.servers || data.servers)?.[0]?.url;
  if (data.swagger && string(data.host)) {
    const scheme =
      string(data.schemes?.[0]) ||
      new globalThis.URL(base).protocol.slice(0, -1);
    return `${scheme}://${data.host}${string(data.basePath)}`;
  }
  return string(server) || string(data.basePath) || '/';
}

function openApiOperations(data, base) {
  const operations = [];
  for (const [path, item] of Object.entries(data.paths)) {
    if (!path.startsWith('/') || !item) {
      continue;
    }
    for (const method of methods) {
      const op = item[method];
      if (!op || typeof op !== 'object') {
        continue;
      }
      const prefix = serverUrl(op, item, data, base);
      const url = resolveLink(prefix.replace(/\/$/u, '') + path, base);
      if (url) {
        const parameters = [item.parameters, op.parameters]
          .flat()
          .filter((p) => string(p?.name) && string(p.in))
          .map((p) => ({
            name: p.name,
            in: p.in,
            required: p.required === true,
          }));
        operations.push({
          protocol: 'openapi',
          method: method.toUpperCase(),
          url: url.replaceAll('%7B', '{').replaceAll('%7D', '}'),
          name: string(op.operationId),
          parameters,
          contentType: Object.keys(op.requestBody?.content || {})[0] || '',
        });
      }
    }
  }
  return operations;
}

function graphOperations(schema, url) {
  const operations = [];
  for (const kind of ['queryType', 'mutationType', 'subscriptionType']) {
    const type = schema.types.find(
      (t) => t?.name && t.name === schema[kind]?.name
    );
    if (Array.isArray(type?.fields)) {
      for (const field of type.fields) {
        if (string(field?.name)) {
          operations.push({
            protocol: 'graphql',
            method: 'POST',
            url,
            name: field.name,
            graphType: kind.slice(0, -4),
            contentType: 'application/json',
          });
        }
      }
    }
  }
  return operations;
}

function linoOperations(routes, base) {
  const operations = [];
  for (const route of routes) {
    if (!string(route?.path) || !Array.isArray(route.methods)) {
      continue;
    }
    const url = resolveLink(route.path, base);
    for (const method of route.methods) {
      if (url && methods.includes(string(method).toLowerCase())) {
        operations.push({
          protocol: 'lino',
          method: method.toUpperCase(),
          url,
          contentType: 'text/lino',
        });
      }
    }
  }
  return operations;
}

export function dataDocument(data, url, method = 'GET') {
  let operations = [{ protocol: 'rest', method, url }];
  if (
    (data?.openapi || data?.swagger) &&
    typeof data.paths === 'object' &&
    data.paths
  ) {
    operations = openApiOperations(data, url);
  } else if (data?.lino_api && Array.isArray(data.routes)) {
    operations = linoOperations(data.routes, url);
  } else if (Array.isArray(data?.data?.__schema?.types)) {
    operations = graphOperations(data.data.__schema, url);
  }
  const questions = dataQuestions(data);
  addTurns(data, questions);
  return { operations, questions };
}

function schemaAnswers(question, resolve, budget) {
  const answers = [];
  const seen = new Set();
  for (const key of ['acceptedAnswer', 'suggestedAnswer']) {
    for (const reference of many(question[key])) {
      const answer = resolve(reference);
      if (!string(answer?.text) || seen.has(answer)) {
        continue;
      }
      // Reusing a long answer by ID must not multiply a small input into
      // an unbounded page. Keep the unexpanded graph in the raw capture.
      if (answer !== reference) {
        if (answer.text.length > budget.remaining) {
          continue;
        }
        budget.remaining -= answer.text.length;
      }
      seen.add(answer);
      answers.push({ answer, accepted: key === 'acceptedAnswer' });
    }
  }
  return answers;
}

// Read local graph entries once. Never fetch contexts or dereference remote IDs.
export function* schemaQuestions(data) {
  const entries = many(data?.['@graph'] ?? data);
  const index = new Map();
  for (const entry of entries) {
    if (string(entry?.['@id']) && entry['@type']) {
      index.set(entry['@id'], entry);
    }
  }
  const resolve = (value) =>
    value?.['@type'] ? value : (index.get(value?.['@id']) ?? value);
  const budget = { remaining: 4 * 1024 * 1024 };
  const seen = new Set();
  for (const entry of entries) {
    for (const item of many(entry?.mainEntity ?? entry)) {
      const question = resolve(item);
      const isQuestion = many(question?.['@type']).some((type) =>
        [
          'Question',
          'https://schema.org/Question',
          'http://schema.org/Question',
        ].includes(type)
      );
      if (!isQuestion || !string(question.name) || seen.has(question)) {
        continue;
      }
      seen.add(question);
      yield { question, answers: schemaAnswers(question, resolve, budget) };
    }
  }
}

function dataQuestions(data) {
  return Array.from(schemaQuestions(data), ({ question, answers }) => ({
    title: question.name,
    answers: answers.map(({ answer }) => answer.text),
    evidence: 'schema.org',
  }));
}

function addTurns(data, questions) {
  if (Array.isArray(data?.turns)) {
    for (const [index, turn] of data.turns.entries()) {
      if (turn?.role === 'user' && string(turn.content)) {
        const next = data.turns[index + 1];
        const answers =
          next?.role === 'assistant' && string(next.content)
            ? [next.content]
            : [];
        questions.push({ title: turn.content, answers, evidence: 'turns' });
      }
    }
  }
}

const soapNamespaces = [
  'http://schemas.xmlsoap.org/soap/envelope/',
  'http://www.w3.org/2003/05/soap-envelope',
];
const bindingNamespaces = [
  'http://schemas.xmlsoap.org/wsdl/soap/',
  'http://schemas.xmlsoap.org/wsdl/soap12/',
];

function wsdlOperations(root, url) {
  const operations = [];
  const bindings = root.children.filter((node) => node.name === 'binding');
  for (const service of root.children.filter(
    (node) => node.name === 'service'
  )) {
    for (const port of service.children.filter(
      (node) => node.name === 'port'
    )) {
      const address = port.children.find(
        (node) =>
          node.name === 'address' && bindingNamespaces.includes(node.namespace)
      );
      const target =
        attribute(address, 'location') &&
        resolveLink(attribute(address, 'location'), url);
      const binding = bindings.find(
        (node) =>
          attribute(node, 'name') ===
          attribute(port, 'binding').split(':').at(-1)
      );
      if (binding && target) {
        for (const op of binding.children.filter(
          (node) => node.name === 'operation'
        )) {
          const action = op.children.find(
            (node) =>
              node.name === 'operation' && node.namespace === address.namespace
          );
          operations.push({
            protocol: 'soap',
            method: 'POST',
            url: target,
            name: attribute(op, 'name'),
            action: attribute(action, 'soapAction'),
            contentType:
              address.namespace === bindingNamespaces[0]
                ? 'text/xml'
                : 'application/soap+xml',
          });
        }
      }
    }
  }
  return operations;
}

function attribute(node, name) {
  return node?.attributes.find((a) => a.name === name)?.value || '';
}

// Preserve qualified attributes and mixed content without resolving external entities.
export function xmlDocument(raw, url, method = 'GET') {
  const stack = [];
  let root;
  let count = 0;
  const parser = new SaxesParser({ xmlns: true });
  parser.on('doctype', () => {
    throw new Error('Unsupported XML doctype');
  });
  parser.on('opentag', (tag) => {
    if (stack.length >= 24 || ++count > 50000) {
      throw new RangeError('XML structure limit');
    }
    const node = {
      name: tag.local,
      namespace: tag.uri,
      attributes: Object.values(tag.attributes).map(({ name, value }) => ({
        name,
        value,
      })),
      children: [],
    };
    if (stack.length) {
      stack.at(-1).children.push(node);
    } else {
      root = node;
    }
    stack.push(node);
  });
  const addText = (text) => {
    if (stack.length) {
      stack.at(-1).children.push({ text });
    }
  };
  parser.on('text', addText);
  parser.on('cdata', addText);
  parser.on('closetag', () => stack.pop());
  parser.write(raw).close();
  let operations = [{ protocol: 'rest', method, url }];
  let kind = 'xml';
  if (root.name === 'Envelope' && soapNamespaces.includes(root.namespace)) {
    const body = root.children.find(
      (n) => n.name === 'Body' && n.namespace === root.namespace
    );
    const message = body?.children.find((n) => n.name);
    if (!body) {
      throw new Error('Missing SOAP body');
    }
    kind = 'soap';
    operations = [
      {
        protocol: 'soap',
        method: 'POST',
        url,
        name: message?.name || '',
        contentType:
          root.namespace === soapNamespaces[0]
            ? 'text/xml'
            : 'application/soap+xml',
      },
    ];
  } else if (
    root.name === 'definitions' &&
    root.namespace === 'http://schemas.xmlsoap.org/wsdl/'
  ) {
    operations = wsdlOperations(root, url);
  }
  return {
    structured: { kind, root },
    document: { operations, questions: [] },
  };
}
