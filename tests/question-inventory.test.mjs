import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { volumes } from '../data/ic/exams/registry.mjs';

const questions = new URL('../questions/', import.meta.url);

test('题库 README 的各卷题号数及合计与目录和 registry 一致', () => {
  const readme = readFileSync(new URL('README.md', questions), 'utf8');
  const documentedCounts = new Map();
  for (const [, id, count] of readme.matchAll(/^\| \[([A-Z]\d+)\]\(\1\/\) \| [^|]+ \| (\d+) \|$/gm)) {
    assert.ok(!documentedCounts.has(id), `README 重复列出 ${id} 卷`);
    documentedCounts.set(id, Number(count));
  }
  const documentedTotals = [...readme.matchAll(/^\| 合计 \|\s*\| (\d+) \|$/gm)];
  assert.equal(documentedTotals.length, 1, 'README 应列出一行题号数合计');

  const registeredCounts = new Map(volumes.map(({ id, questionCount }) => [id, questionCount]));
  assert.deepEqual(documentedCounts, registeredCounts, 'README 各卷题号数应与 registry 一致');

  const fileCounts = new Map();
  const taskTexts = new Set();
  for (const entry of readdirSync(questions, { withFileTypes: true }).filter(entry => entry.isDirectory())) {
    // R/ 为周回归清单目录（无 ## 任务 题文件），不计题号
    if (entry.name === 'R') continue;
    const directory = new URL(`${entry.name}/`, questions);
    const files = readdirSync(directory, { withFileTypes: true }).filter(file =>
      file.isFile() && /\.md$/i.test(file.name) && file.name.toUpperCase() !== 'README.MD');
    if (!files.length) continue;

    fileCounts.set(entry.name, files.length);
    for (const file of files) {
      const source = readFileSync(new URL(file.name, directory), 'utf8');
      const task = source.split('## 任务')[1]?.split('## ')[0]?.replace(/\s/g, '');
      assert.ok(task, `${file.name} 应有任务正文`);
      taskTexts.add(task);
    }
  }

  assert.deepEqual(documentedCounts, fileCounts, 'README 各卷题号数应与题库一致');
  const total = [...fileCounts.values()].reduce((sum, count) => sum + count, 0);
  assert.equal(Number(documentedTotals[0][1]), total, 'README 合计应与题号总数一致');
  assert.match(readme, new RegExp(`共有 ${taskTexts.size} 个不同题面`));
});

test('D1 至 D6 的题面和参考答案按题号一一对应', () => {
  for (const { id } of volumes.filter(({ id }) => /^D[1-6]$/.test(id))) {
    const directory = new URL(`${id}/`, questions);
    const names = readdirSync(directory);
    const expected = names.filter(name => name.endsWith('.md') && name !== 'README.md')
      .map(name => name.replace(/\.md$/, '.dari'));
    const answers = names.filter(name => name.endsWith('.dari'));
    assert.deepEqual(answers.sort(), expected.sort(), `${id} 卷参考答案与题面不匹配`);
    for (const name of answers) {
      assert.ok(readFileSync(new URL(name, directory), 'utf8').trim(), `${name} 参考答案为空`);
    }
  }
});
