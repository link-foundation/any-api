import { Buffer } from 'node:buffer';
import { encode, openApiDocument, serviceDescription } from 'lino-rest-api';
import { stringify } from 'yaml';

export const formats = Object.freeze({
  lino: 'text/lino',
  json: 'application/json',
  yaml: 'application/yaml',
  xml: 'application/xml',
});
const mediaTypes = Object.values(formats);
const info = { title: 'Any API', version: '1.0.0' };
export const views = ['page', 'api', 'questions', 'schema', 'openapi'];
export const routes = [
  ...views.map((view) => ({
    path: `/${view}`,
    methods: ['GET'],
    summary: `Read the ${view} view of a URL`,
  })),
  {
    path: '/convert',
    methods: ['POST'],
    summary: 'Convert captured source offline',
  },
  {
    path: '/invoke',
    methods: ['POST'],
    summary: 'Invoke an HTTP operation and convert the response',
  },
];

function xmlText(value) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll('\r', '&#13;');
}

function xmlValue(value) {
  if (Array.isArray(value)) {
    return `<array>${value.map(xmlValue).join('')}</array>`;
  }
  if (value !== null && typeof value === 'object') {
    return `<object>${Object.entries(value)
      .map(
        ([key, item]) =>
          `<field name="${xmlText(key)}">${xmlValue(item)}</field>`
      )
      .join('')}</object>`;
  }
  if (value === null) {
    return '<null/>';
  }
  const type = typeof value;
  const text = String(value);
  // XML 1.0 cannot represent all Unicode source characters.
  if (/[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/u.test(text)) {
    return `<string encoding="base64">${Buffer.from(text).toString('base64')}</string>`;
  }
  return `<${type}>${xmlText(text)}</${type}>`;
}

export function formatView(value, format = 'lino') {
  switch (format) {
    case 'lino':
      return value?.notation ?? encode(value);
    case 'json':
      return JSON.stringify(value);
    case 'yaml':
      return stringify(value, { aliasDuplicateObjects: false, lineWidth: 0 });
    case 'xml':
      return `<?xml version="1.0" encoding="UTF-8"?>\n${xmlValue(value)}`;
    default:
      throw new TypeError('Unknown format');
  }
}

// Infer from all observations, making a property required only when it is
// present in every object in the same collection.
function infer(values, defs, depth = 0) {
  // A nested member expands into several notation links. Cut deep schemas
  // into reusable JSON Schema resources before the reader's depth limit.
  if (depth === 10) {
    const schema = infer(values, defs);
    const key = `part${Object.keys(defs).length}`;
    defs[key] = schema;
    return { $ref: `#/$defs/${key}` };
  }
  const groups = new Map();
  for (const value of values) {
    const type =
      value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value;
    if (!groups.has(type)) {
      groups.set(type, []);
    }
    groups.get(type).push(value);
  }
  const alternatives = [];
  for (const [type, items] of groups) {
    if (type === 'array') {
      alternatives.push({ type, items: infer(items.flat(), defs, depth + 1) });
    } else if (type === 'object') {
      alternatives.push(objectSchema(items, defs, depth));
    } else {
      alternatives.push({ type });
    }
  }
  if (alternatives.length > 1) {
    return { anyOf: alternatives };
  }
  return alternatives[0] || {};
}

function objectSchema(items, defs, depth) {
  const fields = new Map();
  for (const item of items) {
    for (const [name, value] of Object.entries(item)) {
      if (!fields.has(name)) {
        fields.set(name, []);
      }
      fields.get(name).push(value);
    }
  }
  const required = [];
  const properties = Object.fromEntries(
    Array.from(fields, ([name, values]) => {
      if (values.length === items.length) {
        required.push(name);
      }
      return [name, infer(values, defs, depth + 1)];
    })
  );
  return { type: 'object', properties, required };
}

export function generateSchema(page) {
  const defs = {};
  const schema = infer([page], defs);
  return {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    title: 'Captured page',
    ...schema,
    ...(Object.keys(defs).length
      ? { $id: 'urn:any-api:captured-page', $defs: defs }
      : {}),
  };
}

export function describeApi(page) {
  const description = serviceDescription(info, routes, mediaTypes);
  if (!page) {
    return description;
  }
  const { operations, questions } = page.document;
  return {
    ...description,
    source: page.source,
    operations,
    questions,
    schema: generateSchema(page),
  };
}

const string = { type: 'string' };
function requestSchema(path) {
  const convert = path === '/convert';
  const properties = convert
    ? { raw: string, view: { enum: views } }
    : {
        method: {
          enum: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'],
        },
        body: string,
        params: { type: 'object', additionalProperties: string },
        action: string,
      };
  return {
    type: 'object',
    properties: {
      url: { type: 'string', format: convert ? 'uri' : 'uri-template' },
      contentType: string,
      ...properties,
    },
    required: convert ? ['url', 'raw'] : ['url'],
  };
}

function representations(schema, types = mediaTypes) {
  return Object.fromEntries(
    types.map((type) => [
      type,
      {
        schema:
          type === formats.json || type.endsWith('+json') ? schema : string,
      },
    ])
  );
}

export function generateOpenApi(page) {
  const spec = openApiDocument(info, routes, mediaTypes);
  for (const { path, methods } of routes) {
    const method = methods[0].toLowerCase();
    const operation = spec.paths[path][method];
    if (method === 'get') {
      operation.parameters = [
        {
          name: 'url',
          in: 'query',
          required: true,
          schema: page
            ? { const: page.source.requestedUrl }
            : { type: 'string', format: 'uri' },
        },
      ];
    } else {
      operation.requestBody = {
        required: true,
        content: representations(requestSchema(path), [
          formats.lino,
          formats.json,
        ]),
      };
    }
    const schema =
      page && path === '/page' ? generateSchema(page) : { type: 'object' };
    operation.responses = {
      200: {
        description: 'Converted result',
        content: representations(schema),
      },
      default: {
        description: 'Request or upstream error',
        content: representations({ type: 'object' }, [
          'application/problem+lino',
          'application/problem+json',
        ]),
      },
    };
  }
  if (page) {
    const json = spec.paths['/invoke'].post.requestBody.content[formats.json];
    if (page.document.operations.length) {
      json.examples = Object.fromEntries(
        page.document.operations.map((op, index) => [
          `operation${index + 1}`,
          { summary: op.name || op.protocol, value: op },
        ])
      );
    }
    spec['x-operations'] = page.document.operations;
    spec['x-questions'] = page.document.questions;
  }
  return spec;
}

export function pageView(page, view = 'page') {
  switch (view) {
    case 'page':
      return page;
    case 'api':
      return describeApi(page);
    case 'questions':
      return { source: page.source, questions: page.document.questions };
    case 'schema':
      return generateSchema(page);
    case 'openapi':
      return generateOpenApi(page);
    default:
      throw new TypeError('Unknown view');
  }
}
