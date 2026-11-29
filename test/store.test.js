import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openQueueStore, STORAGE_KEY } from '../public/store.js';

class MemoryStorage {
  constructor() { this.map = new Map(); }
  getItem(k) { return this.map.has(k) ? this.map.get(k) : null; }
  setItem(k, v) { this.map.set(k, String(v)); }
  removeItem(k) { this.map.delete(k); }
}

const item = (no) => ({
  id: `id${no}`, no, addedAt: '2026-11-26T15:00:00.000Z', email: `email ${no}`,
  fields: { pickup: 'Dallas, TX', delivery: null, weight: '42,000 lb', pickupDate: null },
});

test('saves and reloads the queue (survives a "reload")', () => {
  const mem = new MemoryStorage();
  const a = openQueueStore(() => mem);
  assert.equal(a.available, true);
  assert.deepEqual(a.load(), { items: [], nextNo: 1 });
  assert.deepEqual(a.save({ items: [item(1), item(2)], nextNo: 3 }), { ok: true });

  const b = openQueueStore(() => mem); // a fresh page load
  const q = b.load();
  assert.equal(q.items.length, 2);
  assert.equal(q.nextNo, 3);
  assert.equal(q.items[0].fields.delivery, null);
  assert.equal(b.problem, null);
});

test('storage blocked: getter throws, desk still works in memory', () => {
  const store = openQueueStore(() => { throw new DOMException('denied', 'SecurityError'); });
  assert.equal(store.available, false);
  assert.equal(store.problem, 'blocked');
  assert.deepEqual(store.load(), { items: [], nextNo: 1 });
  assert.deepEqual(store.save({ items: [item(1)], nextNo: 2 }), { ok: false, reason: 'blocked' });
});

test('storage blocked: writes throw (e.g. Safari private mode)', () => {
  const store = openQueueStore(() => ({
    getItem: () => null,
    setItem: () => { throw new DOMException('denied', 'SecurityError'); },
    removeItem: () => {},
  }));
  assert.equal(store.problem, 'blocked');
});

test('storage full is reported as full', () => {
  const mem = new MemoryStorage();
  const store = openQueueStore(() => mem);
  mem.setItem = () => { throw new DOMException('full', 'QuotaExceededError'); };
  assert.deepEqual(store.save({ items: [item(1)], nextNo: 2 }), { ok: false, reason: 'full' });
});

test('unreadable saved data starts a fresh queue and keeps a backup', () => {
  const mem = new MemoryStorage();
  mem.setItem(STORAGE_KEY, '{not json');
  const store = openQueueStore(() => mem);
  assert.deepEqual(store.load(), { items: [], nextNo: 1 });
  assert.equal(store.problem, 'unreadable');
  const backups = [...mem.map.keys()].filter((k) => k.startsWith(`${STORAGE_KEY}/unreadable-`));
  assert.equal(backups.length, 1);
  assert.equal(mem.getItem(backups[0]), '{not json');
});

test('ticket numbers never go backwards', () => {
  const mem = new MemoryStorage();
  mem.setItem(STORAGE_KEY, JSON.stringify({ version: 1, nextNo: 1, items: [item(7)] }));
  assert.equal(openQueueStore(() => mem).load().nextNo, 8);
});
