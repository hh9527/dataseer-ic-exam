import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,rmSync} from 'node:fs';
import { makeTempDir } from './support/temp-dir.mjs';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {loadModel} from '../data/ic/generate.mjs';
const contract=process.env.IC_GENERATION_CONTRACT,catalog=process.env.IC_SOURCE_CATALOG;
assert(contract&&catalog,'Provide IC_GENERATION_CONTRACT and IC_SOURCE_CATALOG');
const temporary=makeTempDir('exam-contract-');
try {
 const {datasets} = loadModel(contract,catalog);
 const tables = new Set(datasets.map(dataset => dataset.table));
 const sources = JSON.parse(readFileSync(catalog, 'utf8')).datasets;
 assert.deepEqual(tables, new Set(sources.map(source => source.table)));
 assert.equal(new Set(datasets.map(dataset => dataset.id)).size, datasets.length);
 for (const table of ['DeviceOnlineKPI','PonDeviceKPI','EntTerminalElement']) assert(tables.has(table), table);
 const ponDeviceKpi=datasets.find(dataset=>dataset.table==='PonDeviceKPI');
 assert.ok(ponDeviceKpi.fields.some(field=>field.column==='neContrlableRate'),'PonDeviceKPI.neContrlableRate');
 for (const table of ['LinkOnlineKPI','TBL_TERMINAL_INFO']) assert(!tables.has(table), table);
 assert.throws(()=>loadModel('',''),/Provide --contract and --catalog/);
 const invalid=join(temporary,'catalog.json');writeFileSync(invalid,'{}\n');
 assert.throws(()=>loadModel(contract,invalid),/Stale IC generation contract/);
 const result=spawnSync(process.execPath,[fileURLToPath(new URL('../data/ic/generate.mjs',import.meta.url)),'--output',join(temporary,'output')],{cwd:temporary,encoding:'utf8',env:{...process.env,IC_GENERATION_CONTRACT:'',IC_SOURCE_CATALOG:''}});
 assert.notEqual(result.status,0);assert.match(result.stderr,/Provide --contract and --catalog/);
 console.log('Contract inputs: explicit paths, catalog digest and missing-input rejection passed');
} finally {rmSync(temporary,{recursive:true,force:true});}
