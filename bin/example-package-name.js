#!/usr/bin/env node

import { readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath, URL } from 'node:url';

import { add, multiply } from '../src/index.js';

const COMMANDS = {
  add,
  multiply,
};

function usage() {
  return [
    'Usage: example-package-name <command> <left> <right>',
    '       example-package-name <view> <url> [--lino|--json|--yaml|--xml] [--browser|--direct]',
    '       example-package-name invoke <request.json> [--lino|--json|--yaml|--xml]',
    '       example-package-name convert <capture.json> [--lino|--json|--yaml|--xml]',
    '       example-package-name serve [port]',
    '',
    'Commands:',
    '  Views: page, api, questions, schema, openapi (Links Notation by default)',
    '  add       Add two numbers',
    '  multiply  Multiply two numbers',
    '',
    'Options:',
    '  --help     Show this help',
    '  --version  Show package version',
  ].join('\n');
}

function readVersion() {
  const packageUrl = new URL('../package.json', import.meta.url);
  const packageJson = JSON.parse(readFileSync(packageUrl, 'utf8'));
  return packageJson.version;
}

function parseNumber(value, label) {
  const parsed = Number(value);

  if (!Number.isFinite(parsed)) {
    throw new Error(`${label} must be a finite number`);
  }

  return parsed;
}

const commands = [
  'page',
  'api',
  'questions',
  'schema',
  'openapi',
  'invoke',
  'convert',
  'serve',
];

async function serve(port = '8080') {
  const { createService } = await import('../src/service.js');
  const allowedOrigins = (process.env.ANY_API_ORIGINS || '')
    .split(',')
    .filter(Boolean)
    .map((value) => new URL(value.trim()).origin);
  const server = createService({ allowedOrigins });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(
      Number(port),
      process.env.ANY_API_HOST || '127.0.0.1',
      resolve
    );
  });
  return 0;
}

async function runPage(argv, stdout, stderr, request) {
  const [command, input, ...flags] = argv;
  try {
    if (command === 'serve' && !flags.length) {
      return await serve(input);
    }
    const { fetchPage, convertPage, invokeApi, pageView, formatView } =
      await import('../src/api.js');
    const transport = flags.filter((flag) =>
      ['--browser', '--direct'].includes(flag)
    );
    const formats = flags.filter((flag) =>
      ['--json', '--lino', '--xml', '--yaml'].includes(flag)
    );
    if (
      !input ||
      command === 'serve' ||
      transport.length > 1 ||
      formats.length > 1 ||
      transport.length + formats.length !== flags.length
    ) {
      throw new Error(usage());
    }
    const format = formats[0]?.slice(2);
    const browser = transport.length
      ? transport[0] === '--browser'
        ? 'always'
        : 'never'
      : undefined;
    let value;
    if (['convert', 'invoke'].includes(command)) {
      if (browser) {
        throw new Error(usage());
      }
      const data = JSON.parse(readFileSync(input, 'utf8'));
      value =
        command === 'invoke'
          ? await invokeApi(data, { fetch: request })
          : pageView(convertPage(data.raw, data), data.view);
    } else {
      value = pageView(
        await fetchPage(input, { fetch: request, browser }),
        command
      );
    }
    stdout(formatView(value, format).trimEnd());
    return 0;
  } catch (error) {
    stderr(error.message);
    return 1;
  }
}

export function runCli(
  argv,
  { stderr = console.error, stdout = console.log, fetch: request } = {}
) {
  const [command, left, right] = argv;

  if (!command || command === '--help' || command === '-h') {
    stdout(usage());
    return 0;
  }

  if (command === '--version' || command === '-v') {
    stdout(readVersion());
    return 0;
  }

  if (commands.includes(command)) {
    return runPage(argv, stdout, stderr, request);
  }

  const operation = COMMANDS[command];

  if (!operation) {
    stderr(`Unknown command: ${command}`);
    stderr(usage());
    return 1;
  }

  try {
    const leftNumber = parseNumber(left, 'left');
    const rightNumber = parseNumber(right, 'right');
    stdout(String(operation(leftNumber, rightNumber)));
    return 0;
  } catch (error) {
    stderr(error.message);
    return 1;
  }
}

function isCliEntryPoint() {
  if (!process.argv[1]) {
    return false;
  }

  try {
    return (
      realpathSync(process.argv[1]) ===
      realpathSync(fileURLToPath(import.meta.url))
    );
  } catch {
    return false;
  }
}

if (isCliEntryPoint()) {
  process.exitCode = await runCli(process.argv.slice(2));
}
