// The "Copy question" text a broker sends a customer when a queued request is missing facts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildFollowUp } from '../public/followup.js';

// Thanksgiving 2026, a Thursday, as in the other tests.
const TODAY = new Date(2026, 10, 26, 10, 0);
const ask = (fields) => buildFollowUp(fields, TODAY);
const complete = { pickup: 'Dallas, TX', delivery: 'Atlanta, GA', weight: '42,000 lb', pickupDate: 'Thu, Dec 3, 2026' };

test('missing weight and pickup date: the exact question', () => {
  assert.equal(
    ask({ ...complete, weight: null, pickupDate: null }),
    'Could you send the weight and pickup date for Dallas, TX → Atlanta, GA?',
  );
});

test('a complete request gets no question', () => {
  assert.equal(ask(complete), null);
});

test('one missing fact', () => {
  assert.equal(ask({ ...complete, weight: null }), 'Could you send the weight for Dallas, TX → Atlanta, GA?');
});

test('three missing facts are listed in the order of the form', () => {
  assert.equal(
    ask({ ...complete, pickup: null, weight: null, pickupDate: null }),
    'Could you send the pickup location, weight and pickup date for the load to Atlanta, GA?',
  );
});

test('missing delivery names the load by its pickup', () => {
  assert.equal(ask({ ...complete, delivery: null }), 'Could you send the delivery location for the load from Dallas, TX?');
});

test('nothing at all: still a polite question', () => {
  assert.equal(
    ask({ pickup: null, delivery: null, weight: null, pickupDate: null }),
    'Could you send the pickup location, delivery location, weight and pickup date for your quote request?',
  );
});

test('a pickup date that has passed asks for a new one', () => {
  assert.equal(
    ask({ ...complete, pickupDate: 'Wed, Nov 18, 2026' }),
    'Could you send a new pickup date for Dallas, TX → Atlanta, GA? Wed, Nov 18, 2026 has already passed.',
  );
  assert.equal(
    ask({ ...complete, weight: null, pickupDate: 'Wed, Nov 18, 2026' }),
    'Could you send the weight and a new pickup date for Dallas, TX → Atlanta, GA? Wed, Nov 18, 2026 has already passed.',
  );
});
