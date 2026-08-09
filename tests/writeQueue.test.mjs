import test from 'node:test';
import assert from 'node:assert/strict';
import { createWriteQueue } from '../src/utils/writeQueue.ts';

test('writes to one note finish in order; another note saves independently', async () => {
  const queue = createWriteQueue();
  const events = [];
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const a = queue.enqueue('a', async () => { await gate; events.push('a1'); });
  const b = queue.enqueue('a', async () => { events.push('a2'); });
  await queue.enqueue('b', async () => { events.push('b'); });
  assert.deepEqual(events, ['b']);
  release();
  await Promise.all([a, b, queue.idle()]);
  assert.deepEqual(events, ['b', 'a1', 'a2']);
});

test('failed write is reported and does not prevent retry', async () => {
  const queue = createWriteQueue();
  await assert.rejects(queue.enqueue('a', async () => { throw new Error('disk full'); }), /disk full/);
  let retried = false;
  await queue.enqueue('a', async () => { retried = true; });
  assert.equal(retried, true);
  await queue.idle();
});
