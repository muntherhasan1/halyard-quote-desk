// The phone-request form: what a broker types while a shipper is on the phone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readPhoneRequest, phoneWarnings, decidePhoneSubmit, TRAILERS } from '../public/phone.js';
import { openQueueStore } from '../public/store.js';

const form = (over = {}) => ({ pickupZip: '43215', deliveryZip: '75201', pickupDate: '2026-12-03', trailer: 'Reefer', ...over });

test('a filled-in phone request becomes queue fields', () => {
  assert.deepEqual(readPhoneRequest(form()), {
    ok: true,
    fields: { pickup: '43215', delivery: '75201', weight: null, pickupDate: 'Thu, Dec 3, 2026' },
    trailer: 'Reefer',
  });
});

test('an empty pickup ZIP is an error', () => {
  assert.deepEqual(readPhoneRequest(form({ pickupZip: '' })), {
    ok: false,
    errors: { pickupZip: 'Enter the pickup ZIP code.' },
  });
});

test('an empty delivery ZIP is an error', () => {
  assert.deepEqual(readPhoneRequest(form({ deliveryZip: '   ' })), {
    ok: false,
    errors: { deliveryZip: 'Enter the delivery ZIP code.' },
  });
});

test('both ZIPs empty gives both errors', () => {
  const r = readPhoneRequest(form({ pickupZip: '', deliveryZip: '' }));
  assert.equal(r.ok, false);
  assert.deepEqual(Object.keys(r.errors), ['pickupZip', 'deliveryZip']);
});

test('a ZIP must be 5 digits (ZIP+4 is fine)', () => {
  assert.deepEqual(readPhoneRequest(form({ pickupZip: '4321' })).errors, { pickupZip: 'A ZIP code is 5 digits, like 43215.' });
  assert.deepEqual(readPhoneRequest(form({ deliveryZip: 'Dallas' })).errors, { deliveryZip: 'A ZIP code is 5 digits, like 43215.' });
  assert.equal(readPhoneRequest(form({ pickupZip: ' 43215-1234 ' })).fields.pickup, '43215-1234');
});

test('pickup date and trailer can be left empty: never guessed', () => {
  const r = readPhoneRequest(form({ pickupDate: '', trailer: '' }));
  assert.equal(r.ok, true);
  assert.equal(r.fields.pickupDate, null);
  assert.equal(r.trailer, null);
});

test('a date that is not a real calendar date is an error', () => {
  assert.deepEqual(readPhoneRequest(form({ pickupDate: '2026-02-30' })).errors, { pickupDate: 'Pick a real date, or leave it empty.' });
  assert.deepEqual(readPhoneRequest(form({ pickupDate: 'next week' })).errors, { pickupDate: 'Pick a real date, or leave it empty.' });
});

test('only the listed trailer types are accepted', () => {
  assert.deepEqual(TRAILERS, ['Dry van', 'Reefer', 'Flatbed', 'Step deck', 'Other']);
  assert.equal(readPhoneRequest(form({ trailer: 'Spaceship' })).trailer, null);
});

// The saved queue must keep the new details, and older requests must still load.
function memoryStorage() {
  const data = new Map();
  return { getItem: (k) => (data.has(k) ? data.get(k) : null), setItem: (k, v) => data.set(k, String(v)), removeItem: (k) => data.delete(k) };
}

test('a phone request keeps its trailer and "by phone" after a reload', () => {
  const s = memoryStorage();
  const fields = readPhoneRequest(form()).fields;
  openQueueStore(() => s).save({ nextNo: 2, items: [{ id: 'a', no: 1, addedAt: '2026-11-28T10:00:00Z', email: '', source: 'phone', trailer: 'Reefer', fields }] });
  const [item] = openQueueStore(() => s).load().items;
  assert.equal(item.source, 'phone');
  assert.equal(item.trailer, 'Reefer');
  assert.deepEqual(item.fields, fields);
});

test('requests saved before phone requests existed still load unchanged', () => {
  const s = memoryStorage();
  const old = { id: 'b', no: 1, addedAt: '2026-11-26T10:00:00Z', email: 'Dallas, TX to Tulsa, OK', fields: { pickup: 'Dallas, TX', delivery: 'Tulsa, OK', weight: null, pickupDate: null } };
  s.setItem('halyard-quote-desk/queue/v1', JSON.stringify({ version: 1, nextNo: 2, items: [old] }));
  const [item] = openQueueStore(() => s).load().items;
  assert.deepEqual(item, { ...old, source: 'email', trailer: null });
});

// ---------- Edge cases: what a broker can mistype while a shipper is talking ----------

// Saturday Nov 28, 2026. Fixed so "already passed" and "a year away" are predictable.
const TODAY = new Date(2026, 10, 28, 10, 0);

test('ZIP: spaces around it are ignored, 9 digits become ZIP+4', () => {
  assert.equal(readPhoneRequest(form({ pickupZip: '  43215  ' })).fields.pickup, '43215');
  assert.equal(readPhoneRequest(form({ pickupZip: '432151234' })).fields.pickup, '43215-1234');
  assert.equal(readPhoneRequest(form({ pickupZip: '43215 1234' })).fields.pickup, '43215-1234');
});

test('ZIP: letters, punctuation, too many digits and 00000 are errors', () => {
  const msg = 'A ZIP code is 5 digits, like 43215.';
  for (const bad of ['43215.', '4321O', '432156', '43-215', 'OH 43215', '43215-12']) {
    assert.deepEqual(readPhoneRequest(form({ pickupZip: bad })).errors, { pickupZip: msg }, bad);
  }
  assert.deepEqual(readPhoneRequest(form({ deliveryZip: '00000' })).errors, { deliveryZip: "00000 isn't a real ZIP code." });
});

test('date: a half-typed date is an error, not silently dropped', () => {
  // Phone browsers report a half-typed date as empty; the page passes this flag instead.
  assert.deepEqual(readPhoneRequest(form({ pickupDate: '', pickupDateIncomplete: true })).errors,
    { pickupDate: 'Finish the date, or clear it.' });
});

test('date: typed as MM/DD/YYYY (browsers without a calendar) is understood', () => {
  assert.equal(readPhoneRequest(form({ pickupDate: '12/3/2026' })).fields.pickupDate, 'Thu, Dec 3, 2026');
  assert.equal(readPhoneRequest(form({ pickupDate: '12/03/26' })).fields.pickupDate, 'Thu, Dec 3, 2026');
  assert.deepEqual(readPhoneRequest(form({ pickupDate: '13/03/2026' })).errors, { pickupDate: 'Pick a real date, or leave it empty.' });
});

test('errors are listed in the order of the form, so the first one gets the cursor', () => {
  const r = readPhoneRequest({ pickupZip: '', deliveryZip: 'abc', pickupDate: 'soon', trailer: '' });
  assert.deepEqual(Object.keys(r.errors), ['pickupZip', 'deliveryZip', 'pickupDate']);
});

test('warning: pickup and delivery are the same ZIP', () => {
  const req = readPhoneRequest(form({ deliveryZip: '43215-0001' }));
  assert.deepEqual(phoneWarnings(req, { today: TODAY, items: [] }),
    ['Pickup and delivery are both 43215.']);
});

test('warning: the pickup date has already passed (today is fine)', () => {
  assert.deepEqual(phoneWarnings(readPhoneRequest(form({ pickupDate: '2026-11-27' })), { today: TODAY, items: [] }),
    ['The pickup date, Fri, Nov 27, 2026, has already passed.']);
  assert.deepEqual(phoneWarnings(readPhoneRequest(form({ pickupDate: '2026-11-28' })), { today: TODAY, items: [] }), []);
});

test('warning: the pickup date is more than a year away (a mistyped year)', () => {
  assert.deepEqual(phoneWarnings(readPhoneRequest(form({ pickupDate: '2027-12-03' })), { today: TODAY, items: [] }),
    ['The pickup date, Fri, Dec 3, 2027, is more than a year away.']);
  assert.deepEqual(phoneWarnings(readPhoneRequest(form({ pickupDate: '2027-11-28' })), { today: TODAY, items: [] }), []);
});

test('warning: the same call is already in the queue', () => {
  const req = readPhoneRequest(form());
  const queued = { no: 7, source: 'phone', trailer: 'Reefer', fields: req.fields };
  assert.deepEqual(phoneWarnings(req, { today: TODAY, items: [queued] }), ['This matches #7, already in the queue.']);
  // A different date, trailer or an email request is not a duplicate.
  assert.deepEqual(phoneWarnings(req, { today: TODAY, items: [{ ...queued, trailer: 'Flatbed' }] }), []);
  assert.deepEqual(phoneWarnings(req, { today: TODAY, items: [{ ...queued, source: 'email' }] }), []);
});

test('a clean request has no warnings', () => {
  assert.deepEqual(phoneWarnings(readPhoneRequest(form()), { today: TODAY, items: [] }), []);
});

test('submit: errors first, nothing is added', () => {
  const d = decidePhoneSubmit(form({ pickupZip: '' }), { today: TODAY, items: [] });
  assert.equal(d.action, 'fix');
  assert.deepEqual(d.errors, { pickupZip: 'Enter the pickup ZIP code.' });
});

test('submit: a clean request is added straight away', () => {
  const d = decidePhoneSubmit(form(), { today: TODAY, items: [] });
  assert.equal(d.action, 'add');
  assert.deepEqual(d.fields, { pickup: '43215', delivery: '75201', weight: null, pickupDate: 'Thu, Dec 3, 2026' });
  assert.equal(d.trailer, 'Reefer');
});

test('submit: a warning asks once; the same request on the second click is added', () => {
  const input = form({ pickupDate: '2026-11-20' });
  const first = decidePhoneSubmit(input, { today: TODAY, items: [] });
  assert.equal(first.action, 'confirm');
  assert.deepEqual(first.warnings, ['The pickup date, Fri, Nov 20, 2026, has already passed.']);
  const second = decidePhoneSubmit(input, { today: TODAY, items: [], confirmedKey: first.key });
  assert.equal(second.action, 'add');
});

test('submit: changing anything after a warning asks again', () => {
  const first = decidePhoneSubmit(form({ pickupDate: '2026-11-20' }), { today: TODAY, items: [] });
  const changed = decidePhoneSubmit(form({ pickupDate: '2026-11-21' }), { today: TODAY, items: [], confirmedKey: first.key });
  assert.equal(changed.action, 'confirm');
  assert.notEqual(changed.key, first.key);
});

test('submit: a confirmation never skips an error', () => {
  const first = decidePhoneSubmit(form({ pickupDate: '2026-11-20' }), { today: TODAY, items: [] });
  const broken = decidePhoneSubmit(form({ pickupDate: '2026-11-20', pickupZip: '' }), { today: TODAY, items: [], confirmedKey: first.key });
  assert.equal(broken.action, 'fix');
});
