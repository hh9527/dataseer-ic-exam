import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { checkExamCoverage } from '../data/ic/coverage.mjs';
import { assertExamReport, assertCounterexamples } from './support/exam-checks.mjs';
import { tuneSqlite } from './support/sqlite-tuning.mjs';

const args = process.argv.slice(2);
let requestedVolumes;
let timeZone = 'UTC';
const positional = [];
for (let i = 0; i < args.length; i++) {
  const arg = args[i];
  if (arg === '--volumes' || arg.startsWith('--volumes=')) {
    const raw = arg === '--volumes' ? args[++i] : arg.slice('--volumes='.length);
    if (raw === undefined || raw.startsWith('--')) {
      throw new Error('Missing value for --volumes');
    }
    requestedVolumes = raw.split(',').map(s => s.trim()).filter(Boolean);
    if (!requestedVolumes.length) {
      throw new Error('--volumes must specify at least one volume');
    }
  } else if (arg === '--time-zone' || arg.startsWith('--time-zone=')) {
    const raw = arg === '--time-zone' ? args[++i] : arg.slice('--time-zone='.length);
    if (raw === undefined || !raw.trim() || raw.startsWith('--')) {
      throw new Error('Missing or empty value for --time-zone');
    }
    timeZone = raw;
  } else {
    positional.push(arg);
  }
}

const [database, questions, anchor] = positional;
assert(database && questions && anchor, 'Usage: node tests/icloud-exam.test.mjs <database> <questions> <anchor> [--volumes C6,C7] [--time-zone IANA]');

const db = new DatabaseSync(database);
try {
  tuneSqlite(db);
  const report = checkExamCoverage(db, questions, { anchor, timeZone, volumes: requestedVolumes });
  const activeVolumes = assertExamReport(report, requestedVolumes);
  const count = assertCounterexamples(db, questions, anchor, activeVolumes, requestedVolumes, timeZone);
  console.log(`Passed: ${report.questions} question contracts across ${activeVolumes.length} volumes, ${count} structured counterexamples`);
} finally {
  db.close();
}
