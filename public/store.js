/**
 * Halyard Freight quote desk: the queue, saved in the browser's localStorage.
 *
 * Every storage call is guarded. If the browser blocks storage, the desk keeps
 * working in memory and `problem` tells the page what to say.
 */

export const STORAGE_KEY = 'halyard-quote-desk/queue/v1';

const emptyQueue = () => ({ items: [], nextNo: 1 });

function cleanItem(item) {
  if (!item || typeof item !== 'object') return null;
  if (typeof item.email !== 'string' || !Number.isInteger(item.no)) return null;
  const f = item.fields && typeof item.fields === 'object' ? item.fields : {};
  const str = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);
  return {
    id: String(item.id || `q${item.no}`),
    no: item.no,
    addedAt: typeof item.addedAt === 'string' ? item.addedAt : new Date().toISOString(),
    email: item.email,
    source: item.source === 'phone' ? 'phone' : 'email', // requests saved before phone requests were emails
    trailer: str(item.trailer),
    fields: {
      pickup: str(f.pickup),
      delivery: str(f.delivery),
      weight: str(f.weight),
      pickupDate: str(f.pickupDate),
    },
  };
}

const isQuotaError = (err) =>
  !!err && (err.name === 'QuotaExceededError' || err.name === 'NS_ERROR_DOM_QUOTA_REACHED' || err.code === 22);

/**
 * @param {() => Storage} getStorage  e.g. () => window.localStorage (may throw when blocked)
 * @returns {{ available: boolean, problem: null|'blocked'|'unreadable', key: string,
 *             load(): {items: object[], nextNo: number},
 *             save(queue): {ok: true}|{ok: false, reason: 'blocked'|'full'} }}
 */
export function openQueueStore(getStorage, key = STORAGE_KEY) {
  let storage = null;
  let problem = null;
  try {
    const s = getStorage();
    if (!s) throw new Error('No storage');
    const probe = `${key}/probe`;
    s.setItem(probe, '1');
    s.removeItem(probe);
    storage = s;
  } catch {
    problem = 'blocked';
  }

  function load() {
    if (!storage) return emptyQueue();
    let raw;
    try {
      raw = storage.getItem(key);
    } catch {
      storage = null;
      problem = 'blocked';
      return emptyQueue();
    }
    if (raw == null) return emptyQueue();
    try {
      const data = JSON.parse(raw);
      if (!data || !Array.isArray(data.items)) throw new Error('Unexpected shape');
      const items = data.items.map(cleanItem).filter(Boolean);
      const highest = items.reduce((max, i) => Math.max(max, i.no), 0);
      return { items, nextNo: Math.max(Number(data.nextNo) || 1, highest + 1) };
    } catch {
      // Keep the unreadable copy so nothing is silently thrown away.
      try { storage.setItem(`${key}/unreadable-${Date.now()}`, raw); } catch { /* storage full */ }
      problem = 'unreadable';
      return emptyQueue();
    }
  }

  function save(queue) {
    if (!storage) return { ok: false, reason: 'blocked' };
    try {
      storage.setItem(key, JSON.stringify({ version: 1, nextNo: queue.nextNo, items: queue.items }));
      return { ok: true };
    } catch (err) {
      return { ok: false, reason: isQuotaError(err) ? 'full' : 'blocked' };
    }
  }

  return {
    get available() { return !!storage; },
    get problem() { return problem; },
    key,
    load,
    save,
  };
}
