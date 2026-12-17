// Use a new, non-persistent context. Never import a local browser profile.
export async function renderPage(
  url,
  { signal, timeoutMs, allowedOrigins, maxBytes }
) {
  const [{ makeBrowserCommander }, { chromium }] = await Promise.all([
    import('browser-commander'),
    import('playwright'),
  ]);
  signal.throwIfAborted();
  const browser = await chromium.launch({
    executablePath: process.env.ANY_API_CHROMIUM || undefined,
    timeout: timeoutMs,
  });
  const stop = () => browser.close().catch(() => {});
  signal.addEventListener('abort', stop, { once: true });
  let commander;
  try {
    signal.throwIfAborted();
    const context = await browser.newContext({
      serviceWorkers: 'block',
      acceptDownloads: false,
      permissions: [],
    });
    if (allowedOrigins) {
      await context.routeWebSocket('**/*', (socket) => socket.close());
      await context.route('**/*', (route) =>
        guardRoute(route, allowedOrigins, timeoutMs)
      );
    }
    const page = await context.newPage();
    let status;
    page.on('response', (response) => {
      const request = response.request();
      if (
        request.isNavigationRequest() &&
        request.frame() === page.mainFrame()
      ) {
        status = response.status();
      }
    });
    commander = makeBrowserCommander({
      page,
      enableNavigationManager: false,
      enableNetworkTracking: false,
    });
    const result = await commander.goto({
      url,
      waitUntil: 'domcontentloaded',
      waitForStableUrlBefore: false,
      waitForStableUrlAfter: false,
      verify: false,
      timeout: timeoutMs,
    });
    if (!result.navigated || !(status >= 200 && status < 300)) {
      throw new Error(
        `Browser navigation failed (HTTP ${status || 'unknown'})`
      );
    }
    await page
      .waitForLoadState('networkidle', { timeout: Math.min(timeoutMs, 3000) })
      .catch(() => {});
    if (
      (await page.evaluate(
        () => globalThis.document.documentElement.outerHTML.length
      )) > maxBytes
    ) {
      throw new RangeError(`Response exceeds ${maxBytes} bytes`);
    }
    return { raw: await page.content(), url: page.url() };
  } finally {
    signal.removeEventListener('abort', stop);
    try {
      await commander?.destroy();
    } finally {
      await stop();
    }
  }
}

async function guardRoute(route, allowedOrigins, timeout) {
  try {
    const url = new globalThis.URL(route.request().url());
    if (!allowedOrigins.includes(url.origin) || url.username || url.password) {
      return await route.abort();
    }
    // Chromium follows redirects without invoking the route handler again.
    const response = await route.fetch({ maxRedirects: 0, timeout });
    if (
      response.status() >= 300 &&
      response.status() < 400 &&
      response.headers().location
    ) {
      // Only the direct reader may follow redirects under an origin policy.
      return await route.abort();
    }
    await route.fulfill({ response });
  } catch {
    await route.abort().catch(() => {});
  }
}
