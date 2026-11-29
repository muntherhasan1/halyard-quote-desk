// Builds the short question a broker sends a customer when a queued request is missing facts.
// The desk only copies this text; the broker sends it.

import { FIELDS, pickupDatePassed } from './parser.js';

const ASK_FOR = {
  pickup: 'pickup location',
  delivery: 'delivery location',
  weight: 'weight',
  pickupDate: 'pickup date',
};

// "a", "a and b", "a, b and c"
function joinList(items) {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

function whichLoad({ pickup, delivery }) {
  if (pickup && delivery) return `${pickup} → ${delivery}`;
  if (delivery) return `the load to ${delivery}`;
  if (pickup) return `the load from ${pickup}`;
  return 'your quote request';
}

/**
 * @param {{pickup?: string|null, delivery?: string|null, weight?: string|null, pickupDate?: string|null}} fields
 * @param {Date} [today]
 * @returns {string|null} the question, or null when nothing needs asking
 */
export function buildFollowUp(fields, today = new Date()) {
  const missing = FIELDS.filter((f) => !fields[f.key]).map((f) => ASK_FOR[f.key]);
  const datePassed = !!fields.pickupDate && pickupDatePassed(fields.pickupDate, today);
  if (!missing.length && !datePassed) return null;

  let wanted = missing.length ? `the ${joinList(missing)}` : '';
  if (datePassed) wanted = wanted ? `${wanted} and a new pickup date` : 'a new pickup date';
  const after = datePassed ? ` ${fields.pickupDate} has already passed.` : '';
  return `Could you send ${wanted} for ${whichLoad(fields)}?${after}`;
}
