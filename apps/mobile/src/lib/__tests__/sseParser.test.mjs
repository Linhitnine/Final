import assert from 'node:assert/strict';
import test from 'node:test';
import { parseSseBuffer } from '../sseParser.ts';

test('parseSseBuffer parses complete text, error, and done events', () => {
  const events = [];
  const remainder = parseSseBuffer(
    'data: {"text":"Xin "}\n\ndata: {"text":"chào!"}\n\ndata: [DONE]\n\n',
    (ev) => events.push(ev),
  );

  assert.equal(remainder, '');
  assert.deepEqual(events, [
    { type: 'text', text: 'Xin ' },
    { type: 'text', text: 'chào!' },
    { type: 'done' },
  ]);
});

test('parseSseBuffer preserves partial trailing line across chunks', () => {
  const events = [];
  const tail1 = parseSseBuffer('data: {"text":"Đà "}\n\ndata: {"te', (ev) => events.push(ev));
  assert.equal(tail1, 'data: {"te');
  assert.deepEqual(events, [{ type: 'text', text: 'Đà ' }]);

  const tail2 = parseSseBuffer(`${tail1}xt":"Lạt"}\r\n\r\ndata: [DONE]\r\n`, (ev) => events.push(ev));
  assert.equal(tail2, '');
  assert.deepEqual(events, [
    { type: 'text', text: 'Đà ' },
    { type: 'text', text: 'Lạt' },
    { type: 'done' },
  ]);
});

test('parseSseBuffer handles error events and ignores malformed JSON', () => {
  const events = [];
  parseSseBuffer(
    'data: {bad-json\n\ndata: {"error":"Quá tải"}\n\ndata: [DONE]\n',
    (ev) => events.push(ev),
  );

  assert.deepEqual(events, [
    { type: 'error', message: 'Quá tải' },
    { type: 'done' },
  ]);
});
