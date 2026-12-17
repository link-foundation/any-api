import { createServer } from 'node:http';
import { createLinoApp, LinoHttpError, parseAccept } from 'lino-rest-api';
import { convertPage, fetchPage, invokeApi } from './pages.js';
import {
  describeApi,
  formats,
  formatView,
  generateOpenApi,
  pageView,
  views,
} from './views.js';

// The npm release of lino-rest-api ranks ranges before representations.
// Apply the most specific quality (including exclusions) to each candidate.
function negotiate(accept) {
  const ranges = parseAccept(accept);
  let best = 0;
  let selected;
  for (const [format, type] of Object.entries(formats)) {
    const wildcard = `${type.split('/')[0]}/*`;
    const match = ranges
      .filter((r) => [type, wildcard, '*/*'].includes(r.type))
      .sort((a, b) => b.specificity - a.specificity)[0];
    if (match?.quality > best) {
      best = match.quality;
      selected = format;
    }
  }
  return selected;
}

function handler(read) {
  return async (req, res) => {
    let value;
    try {
      value = await read(req);
    } catch (error) {
      if (error instanceof LinoHttpError) {
        throw error;
      }
      if (error instanceof RangeError) {
        throw new LinoHttpError(413, 'Page exceeds limits');
      }
      if (error instanceof TypeError && !error.cause) {
        throw new LinoHttpError(
          400,
          'Invalid input or origin outside allowlist'
        );
      }
      throw new LinoHttpError(502, 'Upstream capture failed');
    }
    if (['xml', 'yaml'].includes(req.formatName)) {
      res.type(formats[req.formatName]).send(formatView(value, req.formatName));
      return;
    }
    return value;
  };
}

function input(req) {
  const data = req.body;
  if (
    typeof data?.url !== 'string' ||
    (data.contentType !== undefined && typeof data.contentType !== 'string')
  ) {
    throw new LinoHttpError(
      400,
      'Expected url and optional contentType strings'
    );
  }
  return data;
}

export function createService({ allowedOrigins = [], ...settings } = {}) {
  const options = { ...settings, allowedOrigins };
  const app = createLinoApp({
    title: 'Any API',
    describe: false,
    supported: [formats.lino, formats.json],
  });
  app.get(
    '/.well-known/lino-api',
    handler(() => describeApi())
  );
  app.get('/.well-known/openapi.json', (_req, res) => {
    res.json(generateOpenApi());
  });
  for (const view of views) {
    app.get(
      `/${view}`,
      handler(async (req) => {
        if (typeof req.query.url !== 'string') {
          throw new LinoHttpError(400, 'Expected one url');
        }
        return pageView(await fetchPage(req.query.url, options), view);
      })
    );
  }
  app.post(
    '/convert',
    handler((req) => {
      const { url, contentType, raw, view } = input(req);
      return pageView(convertPage(raw, { url, contentType }), view);
    })
  );
  app.post(
    '/invoke',
    handler((req) => invokeApi(input(req), options))
  );
  const listener = app.getExpressApp();
  return createServer((req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    req.formatName = negotiate(req.headers.accept);
    // Keep RFC 9457 failures on a codec supported by the framework.
    req.headers.accept =
      req.formatName === 'lino'
        ? formats.lino
        : req.formatName
          ? formats.json
          : 'application/unsupported';
    listener(req, res);
  });
}
