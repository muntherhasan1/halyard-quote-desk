import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseQuoteEmail, pickupDatePassed } from '../public/parser.js';

// Thanksgiving 2026, a Thursday. Fixed so "tomorrow" and "Friday" are predictable.
const TODAY = new Date(2026, 10, 26, 10, 0);
const read = (email) => parseQuoteEmail(email, { today: TODAY });
const values = (r) => ({
  pickup: r.pickup.value,
  delivery: r.delivery.value,
  weight: r.weight.value,
  pickupDate: r.pickupDate.value,
});

test('plain prose email with a signature address', () => {
  const r = read(`Subject: Quote request

Hi team,

Need a rate for a load picking up in Dallas, TX going to Atlanta, GA.
42,000 lbs, dry van. Ready to ship 12/3.

Thanks,
Mike Torres
Acme Foods | 500 Commerce St, Houston, TX 77002 | (713) 555-0142`);
  assert.deepEqual(values(r), {
    pickup: 'Dallas, TX',
    delivery: 'Atlanta, GA',
    weight: '42,000 lb',
    pickupDate: 'Thu, Dec 3, 2026',
  });
  assert.equal(r.pickupDate.iso, '2026-12-03');
});

test('labeled email with headers and a multi-line pickup address', () => {
  const r = read(`From: Dana Whitfield <dana@northwind-supply.com>
Sent: Wednesday, November 25, 2026 4:12 PM
To: quotes@halyardfreight.com
Subject: RFQ - Memphis to Columbus

Pickup:
Northwind Supply DC
1200 Industrial Pkwy
Memphis, TN 38118

Delivery: Columbus, OH 43215
Weight: 38k lbs
Pick date: Monday Dec 7`);
  assert.deepEqual(values(r), {
    pickup: 'Northwind Supply DC, 1200 Industrial Pkwy, Memphis, TN 38118',
    delivery: 'Columbus, OH 43215',
    weight: '38,000 lb',
    pickupDate: 'Mon, Dec 7, 2026',
  });
  assert.deepEqual(r.pickupDate.notes, []);
});

test('one-line lowercase shorthand with an arrow', () => {
  const r = read('hey can u quote chicago il -> denver co, 2 pallets about 1800# , pu tomorrow');
  assert.deepEqual(values(r), {
    pickup: 'Chicago, IL',
    delivery: 'Denver, CO',
    weight: '1,800 lb',
    pickupDate: 'Fri, Nov 27, 2026',
  });
  assert.match(r.weight.notes.join(' '), /approximate/);
  assert.match(r.pickupDate.notes.join(' '), /tomorrow/);
});

test('origin/dest labels, tons and an ISO date', () => {
  const r = read(`Origin: Fresno, CA
Dest: Reno NV
weight approx 20 tons
Ship date: 2026-12-04`);
  assert.deepEqual(values(r), {
    pickup: 'Fresno, CA',
    delivery: 'Reno, NV',
    weight: '20 tons (40,000 lb)',
    pickupDate: 'Fri, Dec 4, 2026',
  });
});

test('fields the email does not give come back empty (Missing)', () => {
  const r = read('Can you quote Houston TX to Phoenix AZ? Customer wants pricing asap.');
  assert.deepEqual(values(r), {
    pickup: 'Houston, TX',
    delivery: 'Phoenix, AZ',
    weight: null,
    pickupDate: null,
  });
});

test('pickup and delivery dates in one sentence', () => {
  const r = read('Load picks up 12/8 in Savannah, GA and delivers 12/10 to Charlotte, NC. 44,000 lbs reefer.');
  assert.deepEqual(values(r), {
    pickup: 'Savannah, GA',
    delivery: 'Charlotte, NC',
    weight: '44,000 lb',
    pickupDate: 'Tue, Dec 8, 2026',
  });
});

test('all caps, kilograms, Canadian postal code, day-first date', () => {
  const r = read(`SUBJECT: RATE REQ
PICKUP: LAREDO TX 78045
DELIVERY: TORONTO ON M9W 5L4
WEIGHT 18,000 KG
READY 3 DEC`);
  assert.deepEqual(values(r), {
    pickup: 'Laredo, TX 78045',
    delivery: 'Toronto, ON M9W 5L4',
    weight: '18,000 kg (≈39,683 lb)',
    pickupDate: 'Thu, Dec 3, 2026',
  });
});

test('reply on top of a quoted email: newest details win', () => {
  const r = read(`Same lane, but this one is ready Friday. 40k.

On Mon, Nov 23, 2026 at 9:02 AM Rachel Kim <rkim@bluepeak.com> wrote:
> Pickup: Joliet, IL
> Delivery: Indianapolis, IN
> Weight: 36,000 lbs
> Pickup date: 11/24`);
  assert.deepEqual(values(r), {
    pickup: 'Joliet, IL',
    delivery: 'Indianapolis, IN',
    weight: '40,000 lb',
    pickupDate: 'Fri, Nov 27, 2026',
  });
  assert.match(r.weight.notes.join(' '), /no unit/);
});

test('per-pallet weight is multiplied out', () => {
  const r = read('26 pallets @ 1,500 lbs each from Reno, NV to Boise, ID, ready Dec 1');
  assert.deepEqual(values(r), {
    pickup: 'Reno, NV',
    delivery: 'Boise, ID',
    weight: '39,000 lb',
    pickupDate: 'Tue, Dec 1, 2026',
  });
  assert.match(r.weight.notes[0], /26 × 1,500 lb each/);
});

test('weekday that does not match the date is flagged', () => {
  const r = read('Pickup Tuesday 12/3 in Omaha, NE, going to Des Moines, IA. 12,000 lbs');
  assert.equal(r.pickupDate.value, 'Thu, Dec 3, 2026');
  assert.match(r.pickupDate.notes.join(' '), /says Tuesday.*is a Thursday/);
  assert.equal(r.pickup.value, 'Omaha, NE');
  assert.equal(r.delivery.value, 'Des Moines, IA');
});

test('a January date in late November rolls into next year', () => {
  const r = read('Pickup 1/6 in Tampa, FL headed to Mobile, AL');
  assert.equal(r.pickupDate.value, 'Wed, Jan 6, 2027');
  assert.match(r.pickupDate.notes.join(' '), /assumed 2027/);
});

test('a pickup date that has already passed is flagged', () => {
  const r = read('Can you quote 12 pallets from Columbus, OH to Dallas, TX? Pickup November 18.');
  assert.equal(r.pickupDate.value, 'Wed, Nov 18, 2026');
  assert.match(r.pickupDate.notes.join(' '), /already passed/);
  // An email that sat unread: it was sent before the pickup, but the pickup is gone by now.
  const stale = read('Sent: Tue, Nov 17, 2026\n\nPickup tomorrow from Columbus, OH to Dallas, TX.');
  assert.equal(stale.pickupDate.value, 'Wed, Nov 18, 2026');
  assert.match(stale.pickupDate.notes.join(' '), /already passed/);
  for (const email of ['Pickup 12/3 in Omaha, NE, going to Des Moines, IA.', 'Pickup today in Omaha, NE.']) {
    assert.doesNotMatch(read(email).pickupDate.notes.join(' '), /already passed/);
  }
});

test('pickupDatePassed reads a queued pickup date against today', () => {
  assert.equal(pickupDatePassed('Wed, Nov 18, 2026', TODAY), true);
  assert.equal(pickupDatePassed('Wed, Nov 25, 2026', TODAY), true);
  assert.equal(pickupDatePassed('Thu, Nov 26, 2026', TODAY), false);
  assert.equal(pickupDatePassed('Thu, Dec 3, 2026', TODAY), false);
  assert.equal(pickupDatePassed('11/18/2026', TODAY), true); // typed over by a broker
  for (const v of [null, '', 'ASAP', 'Next week', '11/18']) {
    assert.equal(pickupDatePassed(v, TODAY), false, `no year or no date: ${v}`);
  }
});

test('empty paste gives all Missing', () => {
  assert.deepEqual(values(read('')), { pickup: null, delivery: null, weight: null, pickupDate: null });
  assert.deepEqual(values(read('   \n  ')), { pickup: null, delivery: null, weight: null, pickupDate: null });
});

test('signature address alone is not mistaken for a pickup', () => {
  const r = read(`Hi, can you send me your rate sheet?
Thanks
Bob | 100 Main St, Dallas, TX 75201 | Office hours Mon-Fri`);
  assert.deepEqual(values(r), { pickup: null, delivery: null, weight: null, pickupDate: null });
});

test('"from <company>" is not read as a pickup', () => {
  const r = read('This is Mike from Acme Foods. Looking for a truck out of Dallas, TX on Monday heading to Tulsa, OK, about 30,000 lbs.');
  assert.deepEqual(values(r), {
    pickup: 'Dallas, TX',
    delivery: 'Tulsa, OK',
    weight: '30,000 lb',
    pickupDate: 'Mon, Nov 30, 2026',
  });
});

test('St. Louis and Washington, D.C.', () => {
  const r = read('Need a quote St. Louis, MO to Washington, D.C. on 12/15, 12,500 lbs');
  assert.deepEqual(values(r), {
    pickup: 'St Louis, MO',
    delivery: 'Washington, DC',
    weight: '12,500 lb',
    pickupDate: 'Tue, Dec 15, 2026',
  });
});

test('lane label with short weight label', () => {
  const r = read(`Lane: Atlanta, GA > Miami, FL
Equipment: 53' van
Wt: 22k
Avail: 12/2`);
  assert.deepEqual(values(r), {
    pickup: 'Atlanta, GA',
    delivery: 'Miami, FL',
    weight: '22,000 lb',
    pickupDate: 'Wed, Dec 2, 2026',
  });
});

test('a second lane in the same email is pointed out', () => {
  const r = read('Two loads: Dallas, TX to Atlanta, GA on 12/3 and Houston, TX to Miami, FL on 12/4.');
  assert.equal(r.pickup.value, 'Dallas, TX');
  assert.equal(r.delivery.value, 'Atlanta, GA');
  assert.match(r.pickup.notes.join(' '), /Houston, TX/);
  assert.match(r.delivery.notes.join(' '), /Miami, FL/);
});

test('a delivery deadline is not taken as the pickup date', () => {
  const r = read('Pickup in Austin, TX, deliver to El Paso, TX by 12/10. 15,000 lbs.');
  assert.deepEqual(values(r), {
    pickup: 'Austin, TX',
    delivery: 'El Paso, TX',
    weight: '15,000 lb',
    pickupDate: null,
  });
});

test('"need it by" is a deadline, "quote for" a load date', () => {
  assert.equal(read('Columbus, OH to Detroit, MI, need it by 12/10').pickupDate.value, null);
  assert.equal(read('Please quote for 12/9: Columbus, OH to Detroit, MI').pickupDate.value, 'Wed, Dec 9, 2026');
});

test('relative day counts from the email Sent date when present', () => {
  const r = read(`Sent: Monday, November 23, 2026 8:15 AM
Subject: truck needed

Picking up tomorrow in Joplin, MO going to Wichita, KS. 9,500 lbs.`);
  assert.equal(r.pickupDate.value, 'Tue, Nov 24, 2026');
  assert.match(r.pickupDate.notes.join(' '), /email's date/);
});

test('subject line lane without states', () => {
  const r = read(`Subject: Dallas to Atlanta

Can you price this? 40,000 lbs, ready Monday.`);
  assert.equal(r.pickup.value, 'Dallas');
  assert.equal(r.delivery.value, 'Atlanta');
  assert.equal(r.pickupDate.value, 'Mon, Nov 30, 2026');
});

test('placeholder values like TBD count as Missing', () => {
  const r = read(`Pickup: Fort Worth, TX
Delivery: TBD
Weight: TBD
Pickup date: TBD`);
  assert.deepEqual(values(r), { pickup: 'Fort Worth, TX', delivery: null, weight: null, pickupDate: null });
});

test('PU / DEL shorthand on one line', () => {
  const r = read('PU: Dallas TX DEL: Atlanta GA 42k lbs 12/3');
  assert.deepEqual(values(r), {
    pickup: 'Dallas, TX',
    delivery: 'Atlanta, GA',
    weight: '42,000 lb',
    pickupDate: 'Thu, Dec 3, 2026',
  });
});

test('pickup window takes the first day; ZIP-only lanes; arrows written =>', () => {
  const r = read('Looking for pricing on a flatbed: Houston TX => Baton Rouge LA, steel coils 45k, ship 12/1-12/2');
  assert.equal(r.pickup.value, 'Houston, TX');
  assert.equal(r.delivery.value, 'Baton Rouge, LA');
  assert.equal(r.pickupDate.value, 'Tue, Dec 1, 2026');
  const z = read('2 pallets (approx 1,200 lbs total) from 90210 to 10001. Ready whenever.');
  assert.equal(z.pickup.value, '90210');
  assert.equal(z.delivery.value, '10001');
  assert.equal(z.weight.value, '1,200 lb');
});

test('shipper/consignee labels and a count with a comma', () => {
  const r = read(`Shipper: Blue Ridge Mills, 44 Depot St, Asheville NC 28801
Consignee: Coastal Foods, Savannah GA 31401
Commodity: flour, 1,000 bags @ 50 lbs
Pickup Monday 11/30`);
  assert.equal(r.pickup.value, 'Blue Ridge Mills, 44 Depot St, Asheville NC 28801');
  assert.equal(r.delivery.value, 'Coastal Foods, Savannah, GA 31401');
  assert.equal(r.weight.value, '50,000 lb');
  assert.equal(r.pickupDate.value, 'Mon, Nov 30, 2026');
});

test('dollar rates and money are not read as weight', () => {
  const r = read('Target rate $2.5k, cargo value 100k. Dallas, TX to Atlanta, GA.');
  assert.equal(r.weight.value, null);
});
