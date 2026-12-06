import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { createZonedCalendar } from '../data/ic/engine/time-zone.mjs';

const iso = ms => new Date(ms).toISOString();

test('默认 UTC 日历保持既有日界', () => {
  const calendar = createZonedCalendar(Date.parse('2026-11-25T02:44:00Z'));
  assert.equal(calendar.timeZone, 'UTC');
  assert.equal(calendar.todayDate, '2026-11-25');
  assert.equal(iso(calendar.todayStart), '2026-11-25T00:00:00.000Z');
  assert.equal(iso(calendar.yesterdayStart), '2026-11-24T00:00:00.000Z');
  assert.equal(calendar.todayStart - calendar.yesterdayStart, 86400000);
});

test('Asia/Shanghai 的当地日界跨 UTC 日期', () => {
  const calendar = createZonedCalendar(Date.parse('2026-11-25T02:44:00Z'), 'Asia/Shanghai');
  assert.equal(calendar.todayDate, '2026-11-25');
  assert.equal(iso(calendar.todayStart), '2026-11-24T16:00:00.000Z');
  assert.equal(iso(calendar.yesterdayStart), '2026-11-23T16:00:00.000Z');
  assert.equal(iso(calendar.atDayOffset(-1, 6, 30)), '2026-11-23T22:30:00.000Z');
  assert.equal(calendar.localDate(Date.parse('2026-11-24T15:59:59Z')), '2026-11-24');
  assert.equal(calendar.localDate(Date.parse('2026-11-24T16:00:00Z')), '2026-11-25');
  const sql = calendar.localDateSql('k.ts', calendar.yesterdayStart, calendar.todayStart);
  assert.match(sql, /THEN '2026-11-24'/);
  assert.doesNotMatch(sql, /substr/i);
});

test('America/New_York 的夏令时切换日不是固定 24 小时', () => {
  const spring = createZonedCalendar(Date.parse('2026-03-08T12:00:00Z'), 'America/New_York');
  const springNext = spring.atDayOffset(1);
  assert.equal(iso(spring.todayStart), '2026-03-08T05:00:00.000Z');
  assert.equal(springNext - spring.todayStart, 23 * 3600000);

  const fall = createZonedCalendar(Date.parse('2026-11-01T12:00:00Z'), 'America/New_York');
  const fallNext = fall.atDayOffset(1);
  assert.equal(iso(fall.todayStart), '2026-11-01T04:00:00.000Z');
  assert.equal(fallNext - fall.todayStart, 25 * 3600000);
});

test('非法时区与不存在的当地时间显式失败', () => {
  assert.throws(() => createZonedCalendar(0, 'Not/A_Time_Zone'), /Invalid IANA time zone/);
  const spring = createZonedCalendar(Date.parse('2026-03-08T12:00:00Z'), 'America/New_York');
  assert.throws(() => spring.atLocalTime('2026-03-08', 2, 30), /Local time does not exist/);
});

test('当地日期 SQL 按实际日界分桶', () => {
  const calendar = createZonedCalendar(Date.parse('2026-11-25T02:44:00Z'), 'Asia/Shanghai');
  const db = new DatabaseSync(':memory:');
  try {
    db.exec('CREATE TABLE samples(ts TEXT)');
    const insert = db.prepare('INSERT INTO samples VALUES (?)');
    insert.run('2026-11-24T15:30:00.000Z');
    insert.run('2026-11-24T16:30:00.000Z');
    const expression = calendar.localDateSql('ts', Date.parse('2026-11-23T16:00:00Z'), Date.parse('2026-11-25T16:00:00Z'));
    const rows = db.prepare(`SELECT ${expression} day, count(*) n FROM samples GROUP BY day ORDER BY day`).all().map(row => ({ ...row }));
    assert.deepEqual(rows, [
      { day: '2026-11-24', n: 1 },
      { day: '2026-11-25', n: 1 },
    ]);
  } finally {
    db.close();
  }
});

test('午夜春跳 DST 时区不因 00:00 缺失而崩溃', () => {
  for (const [timeZone, anchor] of [
    ['America/Havana', '2026-03-08T12:00:00Z'],
    ['America/Santiago', '2026-09-06T12:00:00Z'],
  ]) {
    const anchorMs = Date.parse(anchor);
    const calendar = createZonedCalendar(anchorMs, timeZone);
    assert.equal(calendar.atDayOffset(0), calendar.todayStart);
    assert.equal(calendar.startOfDay(anchorMs), calendar.todayStart);
    assert.equal(calendar.localDate(calendar.todayStart - 1), calendar.yesterdayDate);
    assert.equal(calendar.localDate(calendar.todayStart), calendar.todayDate);
    const sql = calendar.localDateSql('k.ts', calendar.yesterdayStart, calendar.atDayOffset(1));
    assert.match(sql, new RegExp(`THEN '${calendar.todayDate}'`));
  }
});

test('秋跳重复时刻确定性取首次出现', () => {
  const berlin = createZonedCalendar(Date.parse('2026-10-25T12:00:00Z'), 'Europe/Berlin');
  assert.equal(iso(berlin.atLocalTime('2026-10-25', 2, 30)), '2026-10-25T00:30:00.000Z');

  const newYork = createZonedCalendar(Date.parse('2026-11-01T12:00:00Z'), 'America/New_York');
  assert.equal(iso(newYork.atLocalTime('2026-11-01', 1, 30)), '2026-11-01T05:30:00.000Z');
});

test('hasNonUtcBoundaries 区分 UTC 零偏移日界与非 UTC/跨夏令时日界', () => {
  const winterStart = Date.parse('2026-10-26T00:00:00Z');
  const winterEnd = Date.parse('2026-11-25T00:00:00Z');
  for (const timeZone of ['UTC', 'Etc/UTC', 'Europe/London', 'Atlantic/Reykjavik']) {
    const calendar = createZonedCalendar(winterEnd, timeZone);
    assert.equal(calendar.hasNonUtcBoundaries(winterStart, winterEnd), false, timeZone);
  }
  for (const timeZone of ['Asia/Shanghai', 'America/New_York']) {
    const calendar = createZonedCalendar(winterEnd, timeZone);
    assert.equal(calendar.hasNonUtcBoundaries(winterStart, winterEnd), true, timeZone);
  }

  const londonDst = createZonedCalendar(Date.parse('2026-11-01T12:00:00Z'), 'Europe/London');
  assert.equal(
    londonDst.hasNonUtcBoundaries(Date.parse('2026-10-20T00:00:00Z'), Date.parse('2026-11-01T00:00:00Z')),
    true,
  );

  // 起点晚于冬令时切换点时，窗口内部切分日界与 UTC 完全重合
  const londonAfterDst = createZonedCalendar(Date.parse('2026-11-24T16:00:00Z'), 'Europe/London');
  assert.equal(
    londonAfterDst.hasNonUtcBoundaries(Date.parse('2026-10-25T16:00:00Z'), Date.parse('2026-11-24T16:00:00Z')),
    false,
  );
  // 跨夏令时切换日前的午夜则仍存在非 UTC 日界
  assert.equal(
    londonAfterDst.hasNonUtcBoundaries(Date.parse('2026-10-24T16:00:00Z'), Date.parse('2026-11-24T16:00:00Z')),
    true,
  );
  const shanghai = createZonedCalendar(Date.parse('2026-11-24T16:00:00Z'), 'Asia/Shanghai');
  assert.equal(shanghai.hasNonUtcBoundaries(shanghai.yesterdayStart, shanghai.todayStart), true);
});

test('localDateCount 统计常规窗口与跨 DST 窗口的当地自然日数', () => {
  const shanghai = createZonedCalendar(Date.parse('2026-11-25T02:44:00Z'), 'Asia/Shanghai');
  assert.equal(shanghai.localDateCount(Date.parse('2026-11-24T16:00:00Z'), Date.parse('2026-11-24T16:00:00Z')), 0);
  assert.equal(shanghai.localDateCount(Date.parse('2026-11-23T16:00:00Z'), Date.parse('2026-11-25T16:00:00Z')), 2);
  assert.equal(shanghai.localDateCount(Date.parse('2026-11-24T15:00:00Z'), Date.parse('2026-11-24T17:00:00Z')), 2);

  const spring = createZonedCalendar(Date.parse('2026-03-08T12:00:00Z'), 'America/New_York');
  assert.equal(spring.localDateCount(Date.parse('2026-03-08T05:00:00Z'), Date.parse('2026-03-09T04:00:00Z')), 1);
  assert.equal(spring.localDateCount(Date.parse('2026-03-07T05:00:00Z'), Date.parse('2026-03-09T04:00:00Z')), 2);

  const fall = createZonedCalendar(Date.parse('2026-11-01T12:00:00Z'), 'America/New_York');
  assert.equal(fall.localDateCount(Date.parse('2026-11-01T04:00:00Z'), Date.parse('2026-11-02T05:00:00Z')), 1);
  assert.equal(fall.localDateCount(Date.parse('2026-10-31T04:00:00Z'), Date.parse('2026-11-02T05:00:00Z')), 2);
});
