# Halyard Freight quote desk

A broker pastes a customer's quote-request email. The desk shows the **pickup**, **delivery**,
**weight** and **pickup date**, marks anything the email doesn't give as **Missing**, and adds the
request to a queue saved in the browser (localStorage), so the queue is still there after a reload.

- Runs on this computer only, at http://localhost:3000.
- Needs only Node.js (18 or newer). No packages, no database, no data files, no accounts, no API keys, no internet.
- The page can't send anything anywhere: its security policy blocks all network calls.
- The email is read by plain rules in `public/parser.js`. No AI model is involved.

## Start it

```bash
npm start
```

Then open http://localhost:3000. Stop it with Ctrl+C. To use another port: `PORT=3001 npm start`.

## Run the tests

```bash
npm test
```

To see just the messy sample emails, one line each, then the totals:

```bash
npm run -s samples
```

A failing email is marked ✖ and shows the field it read next to the one expected.

## How to use it

1. Paste the whole email into the left box. The four fields fill in as you paste.
2. Check each field. Under each one, the desk quotes the words it used from the email and adds notes,
   such as "No year in the email; assumed 2027" or a weekday that doesn't match the date.
3. Type over any field to fix it, or fill in a Missing one.
4. Click **Add to queue** (or press Ctrl+Enter). Requests that still miss something say what to ask the customer.
5. When a shipper phones instead of emailing, fill in **Request by phone** under the paste box: pickup ZIP and delivery ZIP (both required), pickup date and trailer type (optional), then click its **Add to queue**. The weight isn't asked there, so the request shows it as Missing.
   A mistyped ZIP or a half-typed date must be fixed first. If pickup and delivery are the same ZIP, the date has passed or is more than a year away, or the same call is already in the queue, the desk warns you and the button changes to **Add anyway**.
6. On a request that misses something, click **Copy question** and paste the ready-made question into your reply to the customer. The desk only copies it; you send it.

If the browser blocks storage, a yellow banner says so. The desk still works, but the queue only lasts until the tab is closed or reloaded.

## Files

| File | What it does |
| --- | --- |
| `server.js` | Small web server using only Node's built-in `http` module. Serves the files below on 127.0.0.1:3000. |
| `public/index.html`, `public/styles.css` | The page. |
| `public/app.js` | Wires the page together: reading, the queue, Remove and Undo. |
| `public/parser.js` | Reads the email: places, weights, dates. |
| `public/store.js` | Saves and loads the queue; copes with blocked, full or unreadable storage. |
| `test/` | Tests using Node's built-in test runner. |

## What the reader understands

- Labeled lines (`Pickup:`, `PU:`, `Origin:`, `Shipper:`, `Delivery:`, `DEL:`, `Dest:`, `Consignee:`, `Lane:`), including addresses split over several lines.
- Lanes written as prose: "picking up in Dallas, TX going to Atlanta, GA", "from Reno, NV to Boise, ID", "chicago il -> denver co", "out of Dallas, TX heading to Tulsa, OK", ZIP to ZIP.
- Prose like "shipper in Gary, IN; receiver in Milwaukee, WI", "ready at our plant in Erie, PA", "deliver Boise, ID", and all-lowercase "macon ga".
- Weights in lb, `#`, `k`, kg, tons and tonnes, ranges ("10-15k", "from 10k to 15k", "between 10,000 and 15,000 lbs"), and per-pallet weights ("26 pallets @ 1,500 lbs each").
- When the shipper doesn't know the weight yet ("TBD", "will advise", "unknown"), the weight stays Missing; no other number is taken for it.
- `test/messy-emails.test.js` holds 17 messy sample emails with every field checked.
- Dates like 12/3, Dec 3rd, 3 Dec, 2026-12-04, Monday, tomorrow, ASAP. Words like "tomorrow" count from the email's Sent/Date header when it has one, otherwise from today.
- A pickup date that is already behind today gets a note to ask for a new date, even when the email was sent before it. In the queue, that request gets a red border and a **Passed** tag, and counts as needing info. Cards already in the queue turn red on their own once their pickup day goes by.
- It skips signature addresses, e-mail headers, "quote ASAP" (that's about the reply, not the pickup) and delivery deadlines ("deliver by 12/10").

The reader uses rules, so an unusual email can still trip it up. That's why every field shows its source text and can be edited before it goes in the queue.
