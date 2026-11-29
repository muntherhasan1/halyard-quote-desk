# Halyard quote desk

- When a sample-email test fails, its expected answers are the truth: fix how the desk reads emails (`public/parser.js`), and never change the email or the expected values to make the test pass. A failing test means a broker would have quoted from a wrong or Missing field.
