// Test-only SQLite tuning: matrix runs many repeated scans over a roughly
// 1 GB temporary database. A larger page cache and mmap avoid re-reading the
// same tables for every counterexample.
export function tuneSqlite(db) {
  db.exec('PRAGMA cache_size=-262144; PRAGMA mmap_size=536870912;');
}
