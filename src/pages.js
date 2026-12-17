import { Buffer } from 'node:buffer';
import { quoteReference } from 'links-notation';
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

function interpret(raw, url, mediaType) {
  if (['text/html', 'application/xhtml+xml'].includes(mediaType)) {
    return readHtml(raw, url);
  }
  if (mediaType.endsWith('/json') || mediaType.endsWith('+json')) {
    try {
      return { kind: 'json', root: jsonNode(JSON.parse(raw)) };
    } catch (error) {
      return {
        kind: 'text',
        text: raw,
        warning: error instanceof RangeError ? error.message : 'Invalid JSON',
      };
    }
  }
  return { kind: 'text', text: raw };
}

function field(name, value) {
  if (Array.isArray(value)) {
    return [name, ...value.map((item) => `(${field('item', item)})`)].join(' ');
  }
  if (typeof value === 'object') {
    return [
      name,
      ...Object.entries(value).map(([key, item]) => `(${field(key, item)})`),
    ].join(' ');
  }
  return `${name} ${quoteReference(String(value).toWellFormed())}`;
}

function describe(raw, source, structured) {
  const notation = [
    'page:',
    field('source', source),
    field('structured', structured),
    field('raw', raw),
  ].join('\n  ');
  return { source, raw, structured, notation: `${notation}\n` };
}

export function convertPage(
  raw,
  { url, contentType = 'text/html', requestedUrl = url }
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
  };
  return describe(raw, source, interpret(raw, location, media(contentType)));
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
  if (!type.startsWith('text/') && !/[/+](json|xml|javascript)$/u.test(type)) {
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

export async function fetchPage(
  input,
  {
    fetch: request = globalThis.fetch,
    timeoutMs = 15000,
    maxBytes = 4 * 1024 * 1024,
    signal,
  } = {}
) {
  const requestedUrl = httpUrl(input).href;
  validateLimits(maxBytes, timeoutMs);
  const deadline = AbortSignal.timeout(timeoutMs);
  const response = await request(requestedUrl, {
    credentials: 'omit',
    signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`HTTP ${response.status} ${response.statusText}`.trim());
  }
  const url = httpUrl(response.url || requestedUrl).href;
  const contentType = response.headers.get('content-type') || 'text/html';
  const bytes = await readBytes(response, maxBytes);
  const raw = decode(bytes, contentType);
  if (raw === null) {
    return describe(
      bytes.toString('base64'),
      { url, requestedUrl, contentType, encoding: 'base64' },
      { kind: 'binary', bytes: bytes.length }
    );
  }
  return convertPage(raw, { url, requestedUrl, contentType });
}
