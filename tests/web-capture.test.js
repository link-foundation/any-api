import { describe, it } from 'test-anywhere';
import assert from 'node:assert/strict';
import { Parser } from 'links-notation';
import { decode } from 'lino-rest-api';
import { convertPage, fetchPage, formatView, pageView } from '../src/api.js';

const url = 'https://example.com/shared-dialog';
const memory = String.raw`demo_memory
  event "q"
    role "user"
    content "Say \"hi\"?\nAgain?"
    demoLabel "web-capture-shared-dialog"
    evidence "https://example.com/a"
    evidence "https://example.com/b"
  event "a"
    role "assistant"
    content "C:\\notes\tYes"
  event "end"
    role "user"
    content "More?"
`;
const transcript = `shared_dialog_capture
  provider "chatgpt"
  status "ok"
  diagnostics
    status "ok"
    httpStatus "200"
    warning "one"
    warning "two"
  turn "q"
    role "user"
    content "Where?"
    evidence
      kind "visible"
      pointer "row-1"
    evidence
      pointer "row-2"
  turn "a"
    role "assistant"
    content "Here."
`;

describe('web-capture shared dialogs', () => {
  it('recovers turn boundaries in demo-memory exports served as plain text', async () => {
    const page = await fetchPage(url, {
      fetch: async () =>
        new globalThis.Response(memory, {
          headers: { 'content-type': 'text/plain; charset=utf-8' },
        }),
    });
    assert.equal(page.structured.kind, 'lino');
    assert.equal(page.source.contentType.split(';')[0], 'text/plain');
    assert.deepEqual(page.document.questions, [
      {
        title: 'Say "hi"?\nAgain?',
        answers: ['C:\\notes\tYes'],
        evidence: 'turns',
      },
      { title: 'More?', answers: [], evidence: 'turns' },
    ]);
    const result = JSON.parse(formatView(page, 'json'));
    assert.equal(result.raw, memory);
    const turns = result.structured.root.members.find((m) => m.key === 'turns')
      .value.values;
    assert.equal(turns.length, 3);
    const evidence = turns[0].members.find((m) => m.key === 'sourceEvidence');
    assert.equal(evidence.value.values.length, 2);
    assert.equal(
      new Parser({ syntax: false }).parse(page.notation)[0].values[2].values[1]
        .id,
      memory
    );
  });

  it('makes meta-language exports queryable and retains diagnostics and evidence', () => {
    for (const contentType of ['text/lino', 'text/plain']) {
      const raw = transcript.replaceAll('\n', '\r\n');
      const page = convertPage(raw, { url, contentType });
      const api = decode(formatView(pageView(page, 'api')));
      assert.deepEqual(api.questions, [
        { title: 'Where?', answers: ['Here.'], evidence: 'turns' },
      ]);
      assert.equal(page.raw, raw);
      const root = JSON.stringify(page.structured.root);
      for (const key of [
        'sourceEvidence',
        'row-1',
        'row-2',
        'warnings',
        'one',
        'two',
      ]) {
        assert.ok(root.includes(JSON.stringify(key)));
      }
    }
  });

  it('preserves unsupported captures and leaves unrelated or malformed plain text alone', () => {
    const read = (raw) => convertPage(raw, { url, contentType: 'text/plain' });
    const blocked = read(
      'demo_memory\n  diagnostic "shared-dialog-unsupported"\n    unsupportedReason "private"'
    );
    assert.equal(blocked.structured.kind, 'lino');
    assert.match(JSON.stringify(blocked.structured.root), /private/u);
    assert.deepEqual(blocked.document.questions, []);
    for (const raw of [
      'demo_memory\n  event "e"\n    role "user"\n    content "truncated',
      'demo_memory\n  event "e"\n    role "user"\n    role "assistant"',
      'shared_dialog_capture\n  description "ordinary text"',
      'demo_memory\n  event "e"\n      content "misplaced"',
      'demo_memory\n  event "e"\n    __proto__ "x"',
    ]) {
      assert.deepEqual(read(raw).structured, { kind: 'text', text: raw });
    }
  });
});
