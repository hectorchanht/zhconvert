// Shared pass/fail reporter for the plain-node suites. Not a test itself.
//   ok(cond, label)        fails the run
//   knownBug(cond, label)  asserts the CORRECT behaviour; reported, never fails the run
//   finish()               prints the summary and sets the exit code
export function reporter() {
  let failures = 0;
  let known = 0;
  return {
    ok(cond, label) {
      console.log(`  ${cond ? 'ok' : 'FAIL'}  ${label}`);
      if (!cond) failures++;
    },
    knownBug(cond, label) {
      if (cond) { console.log(`  ok  ${label} (known bug appears FIXED — drop the marker)`); return; }
      known++;
      console.log(`KNOWN BUG  ${label}`);
    },
    finish() {
      console.log(failures ? `${failures} FAILED` : `ALL PASS (${known} known bug(s) reported)`);
      process.exitCode = failures ? 1 : 0;
    }
  };
}
