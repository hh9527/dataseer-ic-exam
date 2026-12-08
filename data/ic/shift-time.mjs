import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { checkExamCoverage } from './coverage.mjs';
import { hash, hashFile, quote } from './engine/schema.mjs';
import { normalizeUtcMillis } from './utc-milliseconds.mjs';
import { validate, hasValidationFailures } from './validate.mjs';

const questions = fileURLToPath(new URL('../../questions/', import.meta.url));

// C8-047/048 在题面中直接引用这两个实体的绝对创建时刻。
const fixedCreation = {
  EntPonElement: ['id', 'EntPonElement-C8-time-point-onu', 'createTime'],
  V_SITE: ['SITE_ID', 'V_SITE-C8-TIME-ANCHOR', 'CREATE_TIME'],
};

function shiftedColumn(table, field, delta) {
  const column = quote(field.column);
  const encoding = field.time?.encoding;
  if (encoding === 'EpochMillis' || (table === 'T_CURRENT_ALARM' && field.column === 'ENDUTC')) {
    const fixed = fixedCreation[table];
    const preserve = fixed?.[2] === field.column ? ` OR ${quote(fixed[0])}='${fixed[1]}'` : '';
    return `CASE WHEN ${column}=0${preserve} THEN ${column} ELSE ${column} + (${delta}) END`;
  }
  if (encoding === 'Rfc3339Text') {
    return `strftime('%Y-%m-%dT%H:%M:%fZ', ${column}, '${delta / 1000} seconds')`;
  }
  // 制造日期等静态资产属性沿用原始值。
  return column;
}

export function shiftTime({ source, output, anchor, examQuestions = questions }) {
  const target = normalizeUtcMillis(anchor);
  if (existsSync(output)) throw Error(`Output already exists: ${output}`);
  const manifest = JSON.parse(readFileSync(join(source, 'manifest.json')));
  const modelBytes = readFileSync(join(source, 'model.json'));
  const model = JSON.parse(modelBytes);
  const input = join(source, 'icloud.sqlite');
  if (manifest.format !== 'icloud-synthetic-data/v1' || manifest.baseSeries ||
      hashFile(input) !== manifest.database.sha256 || hash(JSON.stringify(model)) !== manifest.modelSha256) {
    throw Error('Expected a generated database with matching manifest and model');
  }
  const delta = Date.parse(target) - Date.parse(normalizeUtcMillis(manifest.window.endExclusive));
  const shift = value => new Date(Date.parse(value) + delta).toISOString();
  const parent = dirname(output);
  mkdirSync(parent, { recursive: true });
  const staging = mkdtempSync(join(parent, '.shift-time-'));
  const path = join(staging, 'icloud.sqlite');
  let db;
  try {
    db = new DatabaseSync(path);
    db.prepare('ATTACH DATABASE ? AS src').run(pathToFileURL(resolve(input)).href + '?mode=ro');
    db.exec('PRAGMA temp_store=MEMORY; PRAGMA mmap_size=2147483648; BEGIN');
    const tables = new Map();
    for (const dataset of model.datasets) {
      if (!tables.has(dataset.table)) tables.set(dataset.table, dataset);
    }
    for (const [table, dataset] of tables) {
      const name = quote(table);
      const fields = dataset.fields;
      const columns = fields.map(f => `${quote(f.column)} ${f.scalar === 'String' ? 'TEXT' : f.scalar === 'Float' ? 'REAL' : 'INTEGER'}${f.nullable ? '' : ' NOT NULL'}`);
      db.exec(`CREATE TABLE ${name} (${columns.join(',')}) STRICT`);
      const select = fields.map(f => shiftedColumn(table, f, delta));
      db.exec(`INSERT INTO ${name} SELECT ${select.join(',')} FROM src.${name} ORDER BY rowid`);
      if (db.prepare('SELECT changes() AS n').get().n !== manifest.tables[table]) throw Error(`Row count mismatch: ${table}`);
      for (const index of db.prepare(`PRAGMA src.index_list(${name})`).all()) {
        const indexName = quote(index.name);
        const keys = db.prepare(`PRAGMA src.index_info(${indexName})`).all().map(f => quote(f.name));
        db.exec(`CREATE ${index.unique ? 'UNIQUE ' : ''}INDEX ${indexName} ON ${name} (${keys.join(',')})`);
      }
    }
    db.exec('COMMIT; DETACH DATABASE src; ANALYZE');
    const gen = manifest.generation;
    const start = shift(manifest.window.start);
    // 早期 manifest 未保存账本，其中 C7-031 有一个已登记的设备/站点租户差异。
    const anomalies = gen.anomalies ?? (gen.examVolumes.includes('C7')
      ? [{ code: 'tenant-site-mismatch', table: 'EntNetworkElementView', rowKey: 'EntNetworkElementView-C7-conflict-01' }] : []);
    manifest.checks = validate(db, model, manifest.tables, { anchor: target, start, examProfile: Boolean(gen.examProfile), anomalies });
    if (hasValidationFailures(manifest.checks)) throw Error(`Shifted database failed validation: ${JSON.stringify(manifest.checks)}`);
    if (gen.examProfile) {
      manifest.examCoverage = checkExamCoverage(db, examQuestions, {
        anchor: target, timeZone: manifest.options.timeZone, volumes: gen.examVolumes,
      });
    }
    gen.alarmDays = db.prepare("SELECT date(OCCURUTC / 1000,'unixepoch') day, count(*) alarms, sum(SEVERITY='1') critical, sum(CLEARED=0) uncleared FROM T_CURRENT_ALARM GROUP BY day ORDER BY day").all();
    db.close();
    db = undefined;
    for (const gap of gen.seriesGaps) gap.endExclusive = shift(gap.endExclusive);
    for (const gap of gen.scenarioMetricGaps) {
      gap.start = shift(gap.start);
      gap.endExclusive = shift(gap.endExclusive);
    }
    manifest.timeShift = { from: manifest.window.endExclusive, sourceSha256: manifest.database.sha256, deltaMs: delta };
    delete manifest.baseSnapshot;
    Object.assign(manifest.window, { start, endExclusive: target });
    manifest.options.anchor = target;
    manifest.database.sha256 = hashFile(path);
    writeFileSync(join(staging, 'model.json'), modelBytes);
    writeFileSync(join(staging, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
    renameSync(staging, output);
    return manifest;
  } finally {
    db?.close();
    rmSync(staging, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: Object.fromEntries(
    ['source', 'output', 'anchor-utc', 'exam-questions'].map(name => [name, { type: 'string' }]),
  ) });
  if (!values.source || !values.output || !values['anchor-utc']) throw Error('Usage: node data/ic/shift-time.mjs --source DIR --output DIR --anchor-utc UTC');
  const result = shiftTime({ ...values, anchor: values['anchor-utc'], examQuestions: values['exam-questions'] });
  console.log(JSON.stringify({ output: values.output, window: result.window, timeShift: result.timeShift }));
}
