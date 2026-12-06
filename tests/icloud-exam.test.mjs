import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { checkExamCoverage } from '../data/ic/coverage.mjs';
import { assertExamReport, assertCounterexamples } from './support/exam-checks.mjs';

const args = process.argv.slice(2);
let requestedVolumes;
const positional = [];
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--volumes' && i + 1 < args.length) {
    requestedVolumes = args[++i].split(',').map(s => s.trim()).filter(Boolean);
  } else if (args[i].startsWith('--volumes=')) {
    requestedVolumes = args[i].slice('--volumes='.length).split(',').map(s => s.trim()).filter(Boolean);
  } else {
    positional.push(args[i]);
  }
}

const [database, questions, anchor] = positional;
assert(database && questions && anchor, 'Usage: node tests/icloud-exam.test.mjs <database> <questions> <anchor> [--volumes C6,C7]');

const db = new DatabaseSync(database);
try {
  const report = checkExamCoverage(db, questions, { anchor, volumes: requestedVolumes });
  const activeVolumes = assertExamReport(report, requestedVolumes);
  const count = assertCounterexamples(db, questions, anchor, activeVolumes, requestedVolumes);
  console.log(`Passed: ${report.questions} question contracts across ${activeVolumes.length} volumes, ${count} structured counterexamples`);
} finally {
  db.close();
}
