// Short report for the messy sample emails: one line per email, then the totals.
// Used by `npm run -s samples` (see package.json). Uses only Node's built-in test runner.
//
//   ✔ "Toledo, OH to Detroit, MI. Weight could be anywhere from 10k to 15k, ..."
//   ...
//   tests 18
//   pass 18
//   fail 0

export default async function* sampleReport(source) {
  let pass = 0;
  let fail = 0;
  for await (const event of source) {
    if (event.type !== 'test:pass' && event.type !== 'test:fail') continue;
    const { name, nesting, details } = event.data;
    if (nesting !== 0 || details?.type === 'suite') continue;
    const label = name;
    if (event.type === 'test:pass') {
      pass++;
      yield `✔ ${label}\n`;
    } else {
      fail++;
      // Show what was read versus what was expected, so a failure says which field is wrong.
      const err = details?.error?.cause ?? details?.error;
      const why = String(err?.message ?? err ?? '').split('\n').map((l) => `    ${l}`).join('\n');
      yield `✖ ${label}\n${why}\n`;
    }
  }
  yield `tests ${pass + fail}\npass ${pass}\nfail ${fail}\n`;
}
