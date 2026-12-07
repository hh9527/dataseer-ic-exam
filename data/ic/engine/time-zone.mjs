const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY_MS = 86400000;

/** 基于运行时的 IANA 时区数据库构造客户端日历，不读取宿主机时区。 */
export function createZonedCalendar(anchorMs, timeZone = 'UTC') {
  if (!Number.isSafeInteger(anchorMs)) throw new Error('anchorMs must be a safe integer');
  if (typeof timeZone !== 'string' || !timeZone.trim()) throw new Error('timeZone must be a nonempty IANA time zone');
  let formatter;
  try {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    });
    formatter.format(anchorMs);
  } catch {
    throw new Error(`Invalid IANA time zone: ${timeZone}`);
  }
  const zone = formatter.resolvedOptions().timeZone;
  const dayStartCache = new Map();

  function parts(ms) {
    const values = {};
    for (const { type, value } of formatter.formatToParts(ms)) {
      if (type !== 'literal') values[type] = Number(value);
    }
    return values;
  }

  function localDate(ms) {
    const p = parts(ms);
    return `${String(p.year).padStart(4, '0')}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
  }

  function offsetMs(ms) {
    const p = parts(ms);
    const wall = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
    return wall - Math.floor(ms / 1000) * 1000;
  }

  function matchesWall(ms, year, month, day, hour, minute) {
    const actual = parts(ms);
    return actual.year === year
      && actual.month === month
      && actual.day === day
      && actual.hour === hour
      && actual.minute === minute;
  }

  function dateParts(date) {
    const match = DATE_PATTERN.exec(date);
    if (!match) throw new Error(`Invalid local date: ${date}`);
    const [year, month, day] = match.slice(1).map(Number);
    const check = new Date(Date.UTC(year, month - 1, day));
    if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) {
      throw new Error(`Invalid local date: ${date}`);
    }
    return { year, month, day };
  }

  function shiftDate(date, days) {
    if (!Number.isSafeInteger(days)) throw new Error('days must be a safe integer');
    const { year, month, day } = dateParts(date);
    return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
  }

  function wallCandidates(year, month, day, hour, minute) {
    const target = Date.UTC(year, month - 1, day, hour, minute);
    const oBefore = offsetMs(target - DAY_MS);
    const oAfter = offsetMs(target + DAY_MS);
    const c1 = target - oBefore;
    const c2 = target - oAfter;
    const m1 = matchesWall(c1, year, month, day, hour, minute);
    const m2 = matchesWall(c2, year, month, day, hour, minute);
    return { c1, c2, m1, m2 };
  }

  function atLocalTime(date, hour = 0, minute = 0) {
    const { year, month, day } = dateParts(date);
    if (!Number.isInteger(hour) || hour < 0 || hour > 23 || !Number.isInteger(minute) || minute < 0 || minute > 59) {
      throw new Error(`Invalid local time: ${hour}:${minute}`);
    }
    const { c1, c2, m1, m2 } = wallCandidates(year, month, day, hour, minute);
    if (m1 && m2) return Math.min(c1, c2);
    if (m1) return c1;
    if (m2) return c2;
    throw new Error(`Local time does not exist in ${zone}: ${date} ${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`);
  }

  function startOfLocalDate(date) {
    if (dayStartCache.has(date)) return dayStartCache.get(date);
    const { year, month, day } = dateParts(date);
    const { c1, c2, m1, m2 } = wallCandidates(year, month, day, 0, 0);
    let start;
    if (m1 && m2) start = Math.min(c1, c2);
    else if (m1) start = c1;
    else if (m2) start = c2;
    else {
      // 春跳发生在 00:00（如 America/Havana、America/Santiago）时，取跳变后该日首个合法时刻
      start = c1;
      if (localDate(start) !== date || localDate(start - 1) !== shiftDate(date, -1)) {
        throw new Error(`Cannot determine start of local date in ${zone}: ${date}`);
      }
    }
    dayStartCache.set(date, start);
    return start;
  }

  function startOfDay(ms) {
    return startOfLocalDate(localDate(ms));
  }

  function localDayBuckets(startMs, endMs) {
    if (!Number.isSafeInteger(startMs) || !Number.isSafeInteger(endMs) || endMs < startMs) {
      throw new Error('localDayBuckets requires an ordered millisecond window');
    }
    if (startMs === endMs) return [];
    const buckets = [];
    let date = localDate(startMs);
    let start = startOfLocalDate(date);
    while (start < endMs) {
      const nextDate = shiftDate(date, 1);
      const end = startOfLocalDate(nextDate);
      if (end > startMs) buckets.push({ date, start, end });
      date = nextDate;
      start = end;
    }
    return buckets;
  }

  function localDateCount(startMs, endMs) {
    return localDayBuckets(startMs, endMs).length;
  }

  function hasNonUtcBoundaries(startMs, endMs) {
    const localInterior = localDayBuckets(startMs, endMs)
      .map(({ start }) => start)
      .filter(t => t > startMs && t < endMs);
    const utcInterior = [];
    for (let t = Math.floor(startMs / DAY_MS) * DAY_MS + DAY_MS; t < endMs; t += DAY_MS) {
      utcInterior.push(t);
    }
    return localInterior.length !== utcInterior.length
      || localInterior.some((t, i) => t !== utcInterior[i]);
  }

  function localDateSql(column, startMs, endMs) {
    const buckets = localDayBuckets(startMs, endMs);
    if (!buckets.length) return 'NULL';
    const cases = buckets.map(
      ({ date, start, end }) => `WHEN ${column} >= '${new Date(start).toISOString()}' AND ${column} < '${new Date(end).toISOString()}' THEN '${date}'`,
    );
    return `CASE ${cases.join(' ')} END`;
  }

  const todayDate = localDate(anchorMs);
  const todayStart = startOfLocalDate(todayDate);
  const yesterdayDate = shiftDate(todayDate, -1);
  const yesterdayStart = startOfLocalDate(yesterdayDate);

  return {
    timeZone: zone,
    anchorMs,
    todayDate,
    todayStart,
    yesterdayDate,
    yesterdayStart,
    localDate,
    shiftDate,
    startOfLocalDate,
    atLocalTime,
    startOfDay,
    localDayBuckets,
    localDateCount,
    hasNonUtcBoundaries,
    localDateSql,
    atDayOffset: (days, hour, minute) => (
      hour === undefined && minute === undefined
        ? startOfLocalDate(shiftDate(todayDate, days))
        : atLocalTime(shiftDate(todayDate, days), hour ?? 0, minute ?? 0)
    ),
  };
}

export { DAY_MS };
