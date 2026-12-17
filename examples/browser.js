// Run after installing Chromium with npx playwright install chromium.
import { createServer } from 'node:http';
import assert from 'node:assert/strict';
import { createLinoClient } from 'lino-rest-api';
import { createService } from '../src/api.js';

async function listen(server) {
  await new Promise((resolve, reject) =>
    server.once('error', reject).listen(0, '127.0.0.1', resolve)
  );
  return `http://127.0.0.1:${server.address().port}`;
}

let followed = false;
const site = createServer((req, res) => {
  if (req.url === '/redirect.js') {
    res.writeHead(302, { Location: '/unwanted.js' }).end();
    return;
  }
  if (req.url === '/unwanted.js') {
    followed = true;
    res.end();
    return;
  }
  res.setHeader('content-type', 'text/html');
  if (
    req.url === '/blocked' &&
    !req.headers['user-agent']?.includes('Chrome')
  ) {
    res.writeHead(403).end();
    return;
  }
  res.end(
    '<main></main><script src="/redirect.js"></script><script>document.querySelector("main").innerHTML="<h1>Rendered</h1>"</script>'
  );
});
const origin = await listen(site);
const service = createService({ allowedOrigins: [origin] });
try {
  const client = createLinoClient(await listen(service));
  for (const path of ['/shell', '/blocked']) {
    const { data: page } = await client.get('/page', {
      query: { url: origin + path },
    });
    assert.equal(page.source.captureMethod, 'browser');
    assert.equal(page.structured.title, 'Rendered');
    assert.equal(followed, false);
    console.log(page.notation);
  }
} finally {
  service.close();
  site.close();
}
