Goal: Add a "Copy question" button to every queue item that's missing facts. It copies a short message to the customer asking for exactly what's missing, for example "Could you send the weight and pickup date for Dallas, TX → Atlanta, GA?" This helps brokers chase missing facts in one click instead of typing each follow-up, so incomplete requests don't stall in the queue.

Limits: Don't change how the desk reads emails (public/parser.js and its tests stay as they are). Install nothing. Send nothing: the button only copies text, and the broker sends it. Requests already in the queue must still load.

Done means: A new test shows the exact question built for a request missing weight and pickup date, and that nothing is built for a complete request. All 53 existing tests still pass. In the running desk, I click the button on a request with missing fields and paste the text it copied.
