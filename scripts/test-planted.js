// Do the tests really catch bugs? This script proves it.
//
//   npm run test:planted                       checks every planted bug
//   npm run test:planted -- repay-all-dust     checks one of them
//
// For each bug in planted-bugs.js it runs the whole suite with that bug switched on. The bug counts as caught
// only when the one test named in `caughtBy` fails, on a check, and every other test passes.
// Anything else ends with exit code 1: a bug nobody noticed, a wrong test failing, or an app that never started.
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const plantedBugs = require('../planted-bugs');

const ROOT = path.join(__dirname, '..');
const PLAYWRIGHT = require.resolve('@playwright/test/cli');

// Runs all tests with one bug switched on. Returns Playwright's JSON report, or null if there is none.
function runSuite(bug) {
  const folder = path.join(ROOT, 'planted-reports', bug);
  const jsonFile = path.join(folder, 'results.json');
  fs.rmSync(folder, { recursive: true, force: true }); // never read the result of an older run
  spawnSync(process.execPath, [PLAYWRIGHT, 'test', '--forbid-only', '--reporter=json,html', `--output=test-results/${bug}`], {
    cwd: ROOT,
    env: {
      ...process.env,
      BUG: bug,
      PLAYWRIGHT_JSON_OUTPUT_FILE: jsonFile,
      PLAYWRIGHT_HTML_OUTPUT_DIR: path.join(folder, 'html'),
      PLAYWRIGHT_HTML_OPEN: 'never',
    },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  return fs.existsSync(jsonFile) ? JSON.parse(fs.readFileSync(jsonFile, 'utf8')) : null;
}

// The report is a tree of files and groups. This makes a flat list: { title, status, error }.
function listTests(suite) {
  const own = (suite.specs ?? []).map(({ title, tests }) => {
    const { status, error } = tests[0].results.at(-1) ?? { status: 'did not run' };
    return { title, status, error: (error?.message ?? '').replace(/\x1b\[[0-9;]*m/g, '') };
  });
  return [...own, ...(suite.suites ?? []).flatMap(listTests)];
}

// Everything that is not "exactly the right test failed". An empty list means: caught.
function findProblems(report, { caughtBy }) {
  if (!report) return ['the tests did not run at all'];
  const tests = report.suites.flatMap(listTests);
  const problems = report.errors.map(({ message }) => `Playwright: ${message.split('\n')[0]}`);
  const expected = tests.find(({ title }) => title === caughtBy);

  if (!expected) problems.push(`there is no test called "${caughtBy}"`);
  else if (expected.status === 'passed') problems.push(`nobody noticed the bug: "${caughtBy}" passed`);
  else if (expected.status !== 'failed' || !expected.error.includes('expect(')) {
    problems.push(`"${caughtBy}" did not fail on a check: ${expected.status}, ${expected.error.split('\n')[0]}`);
  }
  for (const { title, status } of tests) {
    if (title !== caughtBy && status !== 'passed') problems.push(`this test should pass: "${title}" (${status})`);
  }
  return problems;
}

// 'Expected: "0.99"  Received: "1.00"' from the error text of a failed check.
function whatItSaw(report, { caughtBy }) {
  const { error } = report.suites.flatMap(listTests).find(({ title }) => title === caughtBy);
  return error.split('\n').filter((line) => /^(Expected|Received)/.test(line)).join('   ');
}

const wanted = process.argv[2];
const bugs = wanted ? plantedBugs.filter(({ name }) => name === wanted) : plantedBugs;
if (bugs.length === 0) {
  console.error(`Unknown bug "${wanted}". Choose one of: ${plantedBugs.map(({ name }) => name).join(', ')}`);
  process.exit(1);
}

let caught = 0;
for (const bug of bugs) {
  const report = runSuite(bug.name);
  const problems = findProblems(report, bug);
  if (problems.length === 0) {
    caught += 1;
    console.log(`caught      ${bug.name}`);
    console.log(`            by "${bug.caughtBy}"`);
    console.log(`            ${whatItSaw(report, bug)}`);
    console.log(`            all ${report.stats.expected} other tests passed\n`);
  } else {
    console.log(`NOT CAUGHT  ${bug.name}`);
    console.log(problems.map((problem) => `            ${problem}\n`).join(''));
  }
}
console.log(`${caught} of ${bugs.length} planted bugs caught by the right test.`);
process.exit(caught === bugs.length ? 0 : 1);
