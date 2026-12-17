// web-capture emits two indented profiles, both served as text/plain.
// Its quoted fields use backslash escapes. The REST object codec flattens
// these profiles and loses the parent of each turn and evidence field.
const headers = [
  'provider',
  'sourceUrl',
  'captureMethod',
  'capturedAt',
  'status',
  'conversationId',
  'title',
];
const turnFields = [
  'role',
  'visibility',
  'content',
  'demoLabel',
  'conversationId',
  'conversationTitle',
];
const diagnostics = [
  'status',
  'httpStatus',
  'unsupportedReason',
  'message',
  'provider',
  'sourceUrl',
  'captureMethod',
];
const evidence = ['kind', 'sourceUrl', 'captureMethod', 'pointer'];

function assign(target, fields, key, value) {
  if (
    !fields.includes(key) ||
    value === undefined ||
    Object.hasOwn(target, key)
  ) {
    return false;
  }
  target[key] = value;
  return true;
}

function section(capture, key, value) {
  const memory = capture.profile === 'demo_memory';
  if (key === (memory ? 'event' : 'turn') && value !== undefined) {
    const turn = { id: value, sourceEvidence: [] };
    capture.turns.push(turn);
    return turn;
  }
  if (!capture.diagnostics && !capture.turns.length) {
    if (
      memory &&
      key === 'diagnostic' &&
      value === 'shared-dialog-unsupported'
    ) {
      capture.status = 'unsupported';
      capture.diagnostics = { status: value };
      return capture.diagnostics;
    }
    if (!memory && key === 'diagnostics' && value === undefined) {
      capture.diagnostics = { warnings: [] };
      return capture.diagnostics;
    }
    if (!memory && assign(capture, headers, key, value)) {
      return capture;
    }
  }
  return null;
}

function detail(capture, parent, key, value) {
  if (parent === capture.diagnostics) {
    if (key === 'warning' && value !== undefined && parent.warnings) {
      parent.warnings.push(value);
      return true;
    }
    return assign(parent, diagnostics, key, value);
  }
  if (!parent?.sourceEvidence) {
    return false;
  }
  if (key === 'evidence') {
    const memory = capture.profile === 'demo_memory';
    if (memory !== (value !== undefined)) {
      return false;
    }
    parent.sourceEvidence.push(memory ? { sourceUrl: value } : {});
    return true;
  }
  return assign(parent, turnFields, key, value);
}

function parseDialog(raw, profile) {
  const capture = { profile, turns: [] };
  let parent;
  let source;
  let remaining = 50000;
  for (const match of raw.matchAll(/[^\n]+/gu)) {
    if (--remaining < 0) {
      throw new RangeError('Dialog exceeds 50000 lines');
    }
    if (match.index === 0) {
      continue;
    }
    const parts = /^( {2}| {4}| {6})([a-zA-Z]+)(?: ("[^\r\n]*"))?\r?$/u.exec(
      match[0]
    );
    if (!parts) {
      return null;
    }
    const [, indent, key, quoted] = parts;
    const value = quoted && JSON.parse(quoted);
    if (indent.length === 2) {
      source = undefined;
      parent = section(capture, key, value);
      if (!parent) {
        return null;
      }
    } else if (indent.length === 4) {
      if (!parent || !detail(capture, parent, key, value)) {
        return null;
      }
      source = key === 'evidence' && !quoted && parent.sourceEvidence.at(-1);
    } else if (!source || !assign(source, evidence, key, value)) {
      return null;
    }
  }
  return capture;
}

function isDialog(capture) {
  if (!capture) {
    return false;
  }
  if (!capture.turns.length) {
    return Boolean(capture.diagnostics?.status);
  }
  return (
    capture.status !== 'unsupported' &&
    capture.turns.every((turn) => turn.role && turn.content)
  );
}

export function readDialog(raw) {
  const header = /^(demo_memory|shared_dialog_capture)\r?\n/u.exec(raw);
  if (!header) {
    return null;
  }
  try {
    const capture = parseDialog(raw, header[1]);
    return isDialog(capture) ? capture : null;
  } catch (error) {
    if (error instanceof SyntaxError) {
      return null;
    }
    throw error;
  }
}
