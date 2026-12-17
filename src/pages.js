import { Buffer } from 'node:buffer';
import { quoteReference } from 'links-notation';
import { decodeFrom } from 'lino-rest-api';
import { parse as parseYaml } from 'yaml';
import { xmlDocument, dataDocument } from './discovery.js';
import { readDialog } from './dialog.js';
import { renderPage } from './browser.js';
import { readHtml } from './html.js';

function httpUrl(value) {
  const url = new globalThis.URL(value);
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password
  ) {
    throw new TypeError('Expected an HTTP(S) URL without credentials');
  }
  return url;
}

// Only schema names become predicates. JSON keys are data, even "kind" or "__proto__".
function jsonNode(value, depth = 0, budget = { remaining: 50000 }) {
  if (--budget.remaining < 0) {
    throw new RangeError('JSON exceeds 50000 nodes');
  }
  // The default Links Notation reader permits 64 levels. An object member
  // adds three (members, item, value), with room needed for the root and type.
  if (depth > 20) {
    throw new RangeError('JSON nesting exceeds 20 levels');
  }
  if (Array.isArray(value)) {
    return {
      type: 'array',
      values: value.map((item) => jsonNode(item, depth + 1, budget)),
    };
  }
  if (value !== null && typeof value === 'object') {
    return {
      type: 'object',
      members: Object.entries(value).map(([key, item]) => ({
        key,
        value: jsonNode(item, depth + 1, budget),
      })),
    };
  }
  if (
    typeof value === 'number' &&
    (!Number.isFinite(value) ||
      (Number.isInteger(value) && !Number.isSafeInteger(value)))
  ) {
    throw new RangeError('Number outside safe JavaScript range');
  }
  return { type: value === null ? 'null' : typeof value, value: String(value) };
}

function dataFormat(mediaType) {
  if (/[/+](?:x-)?ya?ml$/u.test(mediaType)) {
    return 'yaml';
  }
  if (/[/+]xml$/u.test(mediaType)) {
    return 'xml';
  }
  if (/[/+]json$/u.test(mediaType)) {
    return 'json';
  }
  if (
    [
      'text/lino',
      'text/lino-line',
      'text/lino-compact',
      'application/problem+lino',
    ].includes(mediaType)
  ) {
    return 'lino';
  }
  return 'text';
}

function interpret(raw, url, mediaType, method) {
  if (['text/html', 'application/xhtml+xml'].includes(mediaType)) {
    return readHtml(raw, url);
  }
  let format = dataFormat(mediaType);
  try {
    const dialog = ['text/plain', 'text/lino'].includes(mediaType)
      ? readDialog(raw)
      : null;
    if (dialog) {
      format = 'lino';
    }
    if (format === 'xml') {
      return xmlDocument(raw, url.href, method);
    }
    if (format !== 'text') {
      const data =
        format === 'yaml'
          ? parseYaml(raw, { maxAliasCount: 0, logLevel: 'error' })
          : format === 'lino'
            ? (dialog ?? decodeFrom(raw, mediaType))
            : JSON.parse(raw);
      const root = jsonNode(data);
      return {
        structured: { kind: format, root },
        document: dataDocument(data, url.href, method),
      };
    }
  } catch (error) {
    if (error instanceof TypeError && format === 'xml') {
      throw error;
    }
    return {
      structured: {
        kind: 'text',
        text: raw,
        warning:
          error instanceof RangeError
            ? error.message
            : `Invalid ${format.toUpperCase()}`,
      },
    };
  }
  return { structured: { kind: 'text', text: raw } };
}

function field(name, value) {
  if (Array.isArray(value)) {
    return [name, ...value.map((item) => `(${field('item', item)})`)].join(' ');
  }
  if (value !== null && typeof value === 'object') {
    return [
      name,
      ...Object.entries(value).map(([key, item]) => `(${field(key, item)})`),
    ].join(' ');
  }
  return `${name} ${quoteReference(String(value).toWellFormed())}`;
}

function describe(
  raw,
  source,
  { structured, document = { operations: [], questions: [] } }
) {
  const notation = [
    'page:',
    field('source', source),
    field('structured', structured),
    field('raw', raw),
    field('document', document),
  ].join('\n  ');
  return { source, raw, structured, document, notation: `${notation}\n` };
}

export function convertPage(
  raw,
  {
    url,
    contentType = 'text/html',
    requestedUrl = url,
    rendered = false,
    method,
  }
) {
  if (typeof raw !== 'string' || !raw.isWellFormed()) {
    throw new TypeError('Expected well-formed Unicode page source text');
  }
  const location = httpUrl(url);
  const source = {
    url: location.href,
    requestedUrl: httpUrl(requestedUrl).href,
    contentType,
    encoding: 'text',
    ...(rendered ? { captureMethod: 'browser' } : {}),
  };
  return describe(
    raw,
    source,
    interpret(raw, location, media(contentType), method)
  );
}

function media(contentType) {
  return contentType.split(';', 1)[0].trim().toLowerCase();
}

async function readBytes(response, maxBytes) {
  if (!response.body) {
    return Buffer.alloc(0);
  }
  const reader = response.body.getReader();
  const chunks = [];
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        return Buffer.concat(chunks, length);
      }
      length += value.byteLength;
      if (length > maxBytes) {
        await reader.cancel();
        throw new RangeError(`Response exceeds ${maxBytes} bytes`);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
}

function decode(bytes, contentType) {
  const type = media(contentType);
  if (
    !type.startsWith('text/') &&
    !/[/+](json|lino|xml|javascript|(?:x-)?ya?ml)$/u.test(type)
  ) {
    return null;
  }
  const charset = /;\s*charset\s*=\s*["']?([^\s;"']+)/iu.exec(contentType)?.[1];
  try {
    return new globalThis.TextDecoder(charset || 'utf-8', {
      fatal: true,
    }).decode(bytes);
  } catch {
    // Preserve bytes for invalid input and unsupported character sets.
    return null;
  }
}

function validateLimits(maxBytes, timeoutMs) {
  if (
    !Number.isSafeInteger(maxBytes) ||
    maxBytes < 1 ||
    !Number.isSafeInteger(timeoutMs) ||
    timeoutMs < 1 ||
    timeoutMs > 2147483647
  ) {
    throw new RangeError(
      'Expected positive byte and timeout limits (timeout at most 2147483647 ms)'
    );
  }
}

function checkTarget(value, allowedOrigins) {
  const url = httpUrl(value);
  if (allowedOrigins && !allowedOrigins.includes(url.origin)) {
    throw new TypeError('Origin not allowed');
  }
  return url.href;
}

async function requestPage(
  url,
  { fetch: request = globalThis.fetch, allowedOrigins, signal },
  init
) {
  for (let count = 0; count <= 10; count++) {
    const response = await request(url, {
      ...init,
      credentials: 'omit',
      signal,
      ...(allowedOrigins ? { redirect: 'manual' } : {}),
    });
    if (
      !allowedOrigins ||
      ![301, 302, 303, 307, 308].includes(response.status)
    ) {
      return {
        response,
        url: checkTarget(response.url || url, allowedOrigins),
      };
    }
    await response.body?.cancel();
    const location = response.headers.get('location');
    if (!location || init.method !== 'GET') {
      throw new Error('Refusing to redirect an API request');
    }
    url = checkTarget(new globalThis.URL(location, url), allowedOrigins);
  }
  throw new Error('Too many redirects');
}

async function readResponse(response, url, requestedUrl, maxBytes, method) {
  const contentType = response.headers.get('content-type') || 'text/html';
  const bytes = await readBytes(response, maxBytes);
  const raw = decode(bytes, contentType);
  if (raw === null) {
    return describe(
      bytes.toString('base64'),
      { url, requestedUrl, contentType, encoding: 'base64' },
      { structured: { kind: 'binary', bytes: bytes.length } }
    );
  }
  return convertPage(raw, { url, requestedUrl, contentType, method });
}

function needsBrowser(page) {
  const { structured, raw } = page;
  if (structured.kind !== 'page') {
    return false;
  }
  return (
    /^(?:just a moment|access denied|attention required|checking your browser|verify you are human)/iu.test(
      structured.title
    ) ||
    (/<script[\s>]/iu.test(raw) &&
      (!structured.text ||
        (structured.text === structured.title &&
          /id=["'](?:root|app|__next)["']/iu.test(raw)) ||
        /^(?:loading[.…\s]*|(?:please |you need to )?enable javascript.*)$/iu.test(
          structured.text
        )))
  );
}

async function browserPage(url, requestedUrl, options, initial) {
  const { signal, render = renderPage, allowedOrigins, maxBytes } = options;
  signal.throwIfAborted();
  options.trace?.('browser');
  const result = await render(url, options);
  signal.throwIfAborted();
  if (Buffer.byteLength(result.raw) > maxBytes) {
    throw new RangeError(`Response exceeds ${maxBytes} bytes`);
  }
  const page = convertPage(result.raw, {
    url: checkTarget(result.url || url, allowedOrigins),
    requestedUrl,
    rendered: true,
  });
  if (needsBrowser(page)) {
    throw new Error('Browser returned a challenge or empty JavaScript shell');
  }
  if (initial) {
    return describe(page.raw, page.source, {
      structured: page.structured,
      document: {
        ...page.document,
        initial: { source: initial.source, raw: initial.raw },
      },
    });
  }
  return page;
}

function limits(options) {
  const { timeoutMs = 15000, maxBytes = 4 * 1024 * 1024, signal } = options;
  validateLimits(maxBytes, timeoutMs);
  const deadline = AbortSignal.timeout(timeoutMs);
  return {
    ...options,
    timeoutMs,
    maxBytes,
    signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
  };
}

export async function fetchPage(input, settings = {}) {
  const requestedUrl = checkTarget(input, settings.allowedOrigins);
  const options = limits(settings);
  // A custom transport must never silently escape to the real network.
  const mode =
    options.browser ?? (options.fetch && !options.render ? 'never' : 'auto');
  if (!['auto', 'always', 'never'].includes(mode)) {
    throw new TypeError('Unknown browser mode');
  }
  if (mode === 'always') {
    return browserPage(requestedUrl, requestedUrl, options);
  }
  options.trace?.('direct');
  return await directPage(requestedUrl, options, mode);
}

async function directPage(requestedUrl, options, mode) {
  let result;
  try {
    result = await requestPage(requestedUrl, options, { method: 'GET' });
  } catch (error) {
    if (
      mode === 'auto' &&
      !options.signal.aborted &&
      error instanceof TypeError &&
      (error.cause || !options.allowedOrigins)
    ) {
      return browserPage(requestedUrl, requestedUrl, options);
    }
    throw error;
  }
  const { response, url } = result;
  if (!response.ok) {
    await response.body?.cancel();
    if (mode === 'auto' && [403, 503].includes(response.status)) {
      return browserPage(url, requestedUrl, options);
    }
    throw new Error(`HTTP ${response.status} ${response.statusText}`.trim());
  }
  const page = await readResponse(
    response,
    url,
    requestedUrl,
    options.maxBytes
  );
  return mode === 'auto' && needsBrowser(page)
    ? browserPage(url, requestedUrl, options, page)
    : page;
}

// Substitute path values before validating the final origin. Form fields
// and query values go through URLSearchParams, never string concatenation.
function bindInput(input, params = {}, method, contentType, body) {
  const values = new Map(Object.entries(params));
  const path = String(input).replace(/\{([^{}]+)\}/gu, (_, key) => {
    if (!Object.hasOwn(params, key)) {
      throw new TypeError('Missing path parameter');
    }
    values.delete(key);
    return encodeURIComponent(params[key]);
  });
  const url = httpUrl(path);
  if (
    values.size &&
    method === 'POST' &&
    media(contentType) === 'application/x-www-form-urlencoded' &&
    body === undefined
  ) {
    body = new globalThis.URLSearchParams(values).toString();
  } else {
    for (const [name, value] of values) {
      url.searchParams.set(name, value);
    }
  }
  return { url, body };
}

export async function invokeApi(
  {
    url: input,
    method = 'GET',
    body,
    contentType = 'application/json',
    action,
    params,
  },
  settings = {}
) {
  const options = limits(settings);
  const target = bindInput(input, params, method, contentType, body);
  const requestedUrl = checkTarget(target.url, settings.allowedOrigins);
  body = target.body;
  if (
    !['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'].includes(
      method
    )
  ) {
    throw new TypeError('Invalid HTTP method');
  }
  const headers = {};
  if (body !== undefined) {
    if (
      typeof body !== 'string' ||
      Buffer.byteLength(body) > options.maxBytes ||
      ['GET', 'HEAD'].includes(method)
    ) {
      throw new TypeError('Invalid API body');
    }
    headers['content-type'] = contentType;
  }
  if (action && typeof action !== 'string') {
    throw new TypeError('Expected SOAP action string');
  }
  if (action) {
    if (media(contentType) === 'application/soap+xml') {
      headers['content-type'] =
        `${contentType}; action=${JSON.stringify(action)}`;
    } else {
      headers.SOAPAction = JSON.stringify(action);
    }
  }
  const { response, url } = await requestPage(requestedUrl, options, {
    method,
    headers,
    body,
  });
  const page = await readResponse(
    response,
    url,
    requestedUrl,
    options.maxBytes,
    method
  );
  return { status: response.status, method, page };
}
