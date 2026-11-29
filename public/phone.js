// Reads the phone-request form: what a broker types while a shipper is on the phone.
// Nothing here is sent anywhere; the result goes into the queue saved in this browser.
//
//   readPhoneRequest  errors that must be fixed (a ZIP left empty or mistyped, a broken date)
//   phoneWarnings     things that are probably a slip, which the broker confirms with a second click
//   decidePhoneSubmit what one click on "Add to queue" should do: fix, confirm or add

export const TRAILERS = ['Dry van', 'Reefer', 'Flatbed', 'Step deck', 'Other'];

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const ZIP_MSG = 'A ZIP code is 5 digits, like 43215.';
const DATE_MSG = 'Pick a real date, or leave it empty.';

const dayNum = (y, m, d) => Date.UTC(y, m - 1, d) / 86400000;
const todayNum = (today) => dayNum(today.getFullYear(), today.getMonth() + 1, today.getDate());

function realDate(y, m, d) {
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

// The date picker gives "2026-12-03"; a browser without one may give "12/3/2026" or "12/03/26".
function parseDate(raw) {
  let m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  let ymd = m && [+m[1], +m[2], +m[3]];
  if (!ymd) {
    m = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/.exec(raw);
    ymd = m && [m[3].length === 2 ? 2000 + +m[3] : +m[3], +m[1], +m[2]];
  }
  if (!ymd || !realDate(...ymd)) return null;
  const [y, mo, d] = ymd;
  return { y, m: mo, d, text: `${WD[new Date(Date.UTC(y, mo - 1, d)).getUTCDay()]}, ${MON[mo - 1]} ${d}, ${y}` };
}

// Reads back a date this file wrote ("Thu, Dec 3, 2026").
function dateFromText(text) {
  const m = /^\w{3}, (\w{3}) (\d{1,2}), (\d{4})$/.exec(text || '');
  return m ? { y: +m[3], m: MON.indexOf(m[1]) + 1, d: +m[2] } : null;
}

// "43215", "43215-1234", "432151234" and "43215 1234" are fine; anything else is not.
function readZip(raw) {
  const v = String(raw ?? '').trim();
  if (!v) return { empty: true };
  const m = /^(\d{5})(?:[- ]?(\d{4}))?$/.exec(v);
  if (!m) return { error: ZIP_MSG };
  if (m[1] === '00000') return { error: "00000 isn't a real ZIP code." };
  return { zip: m[2] ? `${m[1]}-${m[2]}` : m[1] };
}

/**
 * @param {{pickupZip?: string, deliveryZip?: string, pickupDate?: string, pickupDateIncomplete?: boolean, trailer?: string}} input
 * @returns {{ok: true, fields: object, trailer: string|null} | {ok: false, errors: Record<string, string>}}
 */
export function readPhoneRequest(input) {
  const errors = {};
  const zip = (key, which) => {
    const r = readZip(input[key]);
    if (r.empty) errors[key] = `Enter the ${which} ZIP code.`;
    else if (r.error) errors[key] = r.error;
    return r.zip;
  };
  const pickup = zip('pickupZip', 'pickup');
  const delivery = zip('deliveryZip', 'delivery');

  const rawDate = String(input.pickupDate ?? '').trim();
  let pickupDate = null;
  if (input.pickupDateIncomplete && !rawDate) {
    errors.pickupDate = 'Finish the date, or clear it.';
  } else if (rawDate) {
    const parsed = parseDate(rawDate);
    if (parsed) pickupDate = parsed.text;
    else errors.pickupDate = DATE_MSG;
  }

  if (Object.keys(errors).length) return { ok: false, errors };
  const t = String(input.trailer ?? '').trim();
  const trailer = TRAILERS.includes(t) ? t : null;
  // Weight isn't asked on the phone form, so it stays Missing and the queue flags it.
  return { ok: true, fields: { pickup, delivery, weight: null, pickupDate }, trailer };
}

/**
 * Probable slips, worth a second look before the request goes in the queue.
 * @param {{fields: object, trailer: string|null}} request  an ok result of readPhoneRequest
 * @param {{today?: Date, items?: object[]}} context  items: the queue
 * @returns {string[]}
 */
export function phoneWarnings(request, { today = new Date(), items = [] } = {}) {
  const { fields, trailer } = request;
  const warnings = [];
  const five = (zip) => zip.slice(0, 5);
  if (five(fields.pickup) === five(fields.delivery)) {
    warnings.push(`Pickup and delivery are both ${five(fields.pickup)}.`);
  }
  const date = dateFromText(fields.pickupDate);
  if (date) {
    const n = dayNum(date.y, date.m, date.d);
    const now = todayNum(today);
    const yearAhead = dayNum(today.getFullYear() + 1, today.getMonth() + 1, today.getDate());
    if (n < now) warnings.push(`The pickup date, ${fields.pickupDate}, has already passed.`);
    else if (n > yearAhead) warnings.push(`The pickup date, ${fields.pickupDate}, is more than a year away.`);
  }
  const same = items.find((i) => i.source === 'phone' && (i.trailer ?? null) === trailer &&
    ['pickup', 'delivery', 'pickupDate'].every((k) => (i.fields?.[k] ?? null) === fields[k]));
  if (same) warnings.push(`This matches #${same.no}, already in the queue.`);
  return warnings;
}

/**
 * What one click on "Add to queue" does.
 * A warning asks once; clicking again with exactly the same request adds it. Errors always block.
 * @returns {{action: 'fix', errors: object} | {action: 'confirm', warnings: string[], key: string}
 *           | {action: 'add', fields: object, trailer: string|null}}
 */
export function decidePhoneSubmit(input, { today = new Date(), items = [], confirmedKey = null } = {}) {
  const request = readPhoneRequest(input);
  if (!request.ok) return { action: 'fix', errors: request.errors };
  const key = JSON.stringify([request.fields, request.trailer]);
  const warnings = phoneWarnings(request, { today, items });
  if (warnings.length && key !== confirmedKey) return { action: 'confirm', warnings, key };
  return { action: 'add', fields: request.fields, trailer: request.trailer };
}
