// Messy quote-request emails, the way customers really write them.
// Every field is checked. null means the desk must show Missing: it never guesses.
// Each test is titled with the email itself, so the output shows one line per sample email.
// `about` says what each email tries out.
// Run with: node --test test/messy-emails.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseQuoteEmail } from '../public/parser.js';

// Thanksgiving 2026, a Thursday. Fixed so "tomorrow" and "Friday" are predictable.
const TODAY = new Date(2026, 10, 26, 10, 0);
const read = (email) => {
  const r = parseQuoteEmail(email, { today: TODAY });
  return { pickup: r.pickup.value, delivery: r.delivery.value, weight: r.weight.value, pickupDate: r.pickupDate.value };
};

const cases = [
  {
    about: 'weight given as a loose range in words',
    email: `Toledo, OH to Detroit, MI. Weight could be anywhere from 10k to 15k, haven't weighed it. 12/4 pickup`,
    want: { pickup: 'Toledo, OH', delivery: 'Detroit, MI', weight: '10,000–15,000 lb', pickupDate: 'Fri, Dec 4, 2026' },
  },
  {
    about: 'weight given as "between ... and ..."',
    email: `Toledo, OH to Detroit, MI. between 10,000 and 15,000 lbs. 12/4 pickup`,
    want: { pickup: 'Toledo, OH', delivery: 'Detroit, MI', weight: '10,000–15,000 lb', pickupDate: 'Fri, Dec 4, 2026' },
  },
  {
    about: 'weight first, then "shipper in / receiver in"',
    email: `40,000 lbs of steel coils on a 53' van. Shipper in Gary, IN; receiver in Milwaukee, WI. Ready 12/2.`,
    want: { pickup: 'Gary, IN', delivery: 'Milwaukee, WI', weight: '40,000 lb', pickupDate: 'Wed, Dec 2, 2026' },
  },
  {
    about: 'pickup described as "ready at our plant in"',
    email: `Load ready at our plant in Erie, PA 16501 on 12/3. Goes to Buffalo, NY 14201. 15k lbs`,
    want: { pickup: 'Erie, PA 16501', delivery: 'Buffalo, NY 14201', weight: '15,000 lb', pickupDate: 'Thu, Dec 3, 2026' },
  },
  {
    about: 'PO number and phone number around the lane',
    email: `PO 48213. Pick up Savannah, GA 31401 on Dec 2nd, drop in Jacksonville, FL. Call 912-555-0187. Approx 18000 lbs.`,
    want: { pickup: 'Savannah, GA 31401', delivery: 'Jacksonville, FL', weight: '18,000 lb', pickupDate: 'Wed, Dec 2, 2026' },
  },
  {
    about: '"deliver" with no "to"',
    email: `Pickup Reno, NV, deliver Boise, ID, 20,000 lbs, pickup 12/3`,
    want: { pickup: 'Reno, NV', delivery: 'Boise, ID', weight: '20,000 lb', pickupDate: 'Thu, Dec 3, 2026' },
  },
  {
    about: 'all lowercase, no commas',
    email: `need a truck from macon ga to augusta ga 12/2 about 20000 pounds`,
    want: { pickup: 'Macon, GA', delivery: 'Augusta, GA', weight: '20,000 lb', pickupDate: 'Wed, Dec 2, 2026' },
  },
  {
    about: 'delivery mentioned before pickup',
    email: `hey - need it delivered to Memphis, TN. it'll pick up out of Little Rock, AR on 12/4. about 30k lbs`,
    want: { pickup: 'Little Rock, AR', delivery: 'Memphis, TN', weight: '30,000 lb', pickupDate: 'Fri, Dec 4, 2026' },
  },
  {
    about: 'consignee listed before shipper',
    email: `Consignee: Kroger DC, Louisville, KY 40213\nShipper: Fresh Farms, Columbus, OH 43215\nWeight 36,000 lbs\nShip date 12/5`,
    want: { pickup: 'Fresh Farms, Columbus, OH 43215', delivery: 'Kroger DC, Louisville, KY 40213', weight: '36,000 lb', pickupDate: 'Sat, Dec 5, 2026' },
  },
  {
    about: 'all caps with PU / DEL shorthand',
    email: `NEED RATE ASAP\nPU DALLAS TX 75201 / DEL HOUSTON TX 77002\n42K LBS FLATBED\nPU DATE 12/3`,
    want: { pickup: 'Dallas, TX 75201', delivery: 'Houston, TX 77002', weight: '42,000 lb', pickupDate: 'Thu, Dec 3, 2026' },
  },
  {
    about: 'a money range is not a weight range',
    email: `Dallas, TX to Tulsa, OK. Target rate 10-15k budget, weight unknown. Pickup 12/3`,
    want: { pickup: 'Dallas, TX', delivery: 'Tulsa, OK', weight: null, pickupDate: 'Thu, Dec 3, 2026' },
  },
  {
    about: 'ZIP-only lane written delivery first, "earliest pickup", weight TBD next to a pallet count',
    email: `Need a reefer to 75201 from 43215. Earliest pickup Nov 14, weight TBD, about 10 pallets.`,
    want: { pickup: '43215', delivery: '75201', weight: null, pickupDate: 'Sat, Nov 14, 2026' },
  },
  // The shipper doesn't know the weight yet: Missing, and no other number is taken for it.
  {
    about: 'weight TBD',
    email: `Need a quote Charlotte, NC to Columbia, SC, pickup 12/1. Weight TBD, shipper hasn't told us yet.`,
    want: { pickup: 'Charlotte, NC', delivery: 'Columbia, SC', weight: null, pickupDate: 'Tue, Dec 1, 2026' },
  },
  {
    about: 'weight unknown, with a trailer length and reference number nearby',
    email: `2 loads Tulsa, OK to Wichita, KS, 48 ft flatbed, weight unknown, pickup 12/4. Ref #55123`,
    want: { pickup: 'Tulsa, OK', delivery: 'Wichita, KS', weight: null, pickupDate: 'Fri, Dec 4, 2026' },
  },
  {
    about: 'weight "will advise" with a pallet count',
    email: `Pickup: Fresno, CA\nDelivery: Sacramento, CA\nWeight: will advise\nPallets: 14\nDate: 12/9`,
    want: { pickup: 'Fresno, CA', delivery: 'Sacramento, CA', weight: null, pickupDate: 'Wed, Dec 9, 2026' },
  },
  {
    about: 'no weight yet and a weekday only',
    email: `Quote please: Boston, MA to Hartford, CT. No weight yet. Pickup Friday.`,
    want: { pickup: 'Boston, MA', delivery: 'Hartford, CT', weight: null, pickupDate: 'Fri, Nov 27, 2026' },
  },
  {
    about: 'pickup date TBD',
    email: `Rate request Omaha, NE -> Kansas City, MO 20,000 lbs. Pickup date TBD, probably early next month.`,
    want: { pickup: 'Omaha, NE', delivery: 'Kansas City, MO', weight: '20,000 lb', pickupDate: null },
  },
  {
    about: 'only a day of the month: no month is assumed',
    email: `Birmingham, AL to Nashville, TN, 26,500 lbs, picked up the 8th.`,
    want: { pickup: 'Birmingham, AL', delivery: 'Nashville, TN', weight: '26,500 lb', pickupDate: null },
  },
];

// The email on one line, with " / " where it breaks onto a new line.
const asTitle = (email) => `"${email.trim().replace(/\s*\n+\s*/g, ' / ')}"`;

for (const c of cases) {
  test(asTitle(c.email), () => {
    assert.deepEqual(read(c.email), c.want);
  });
}

// about: a reply thread reads the new details over the quoted ones.
const THREAD = `Same lane as before but pickup is now 12/10, weight 22,000 lbs.

On Mon, Nov 23, 2026 at 9:14 AM Bob <bob@shipper.com> wrote:
> Need rate Denver, CO to Salt Lake City, UT, 40,000 lbs, pickup 11/30`;

test(asTitle(THREAD), () => {
  const r = parseQuoteEmail(THREAD, { today: TODAY });
  assert.equal(r.pickup.value, 'Denver, CO');
  assert.equal(r.delivery.value, 'Salt Lake City, UT');
  assert.equal(r.weight.value, '22,000 lb');
  assert.equal(r.pickupDate.value, 'Thu, Dec 10, 2026');
  // "now" in "pickup is now 12/10" is not a place.
  assert.doesNotMatch(r.pickup.notes.join(' '), /Now/);
});
