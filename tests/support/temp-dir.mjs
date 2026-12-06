import { mkdirSync, mkdtempSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export function makeTempDir(prefix) {
  const parent = process.env.TMPDIR || join(homedir(), '.cache/tmp');
  mkdirSync(parent, { recursive: true });
  return mkdtempSync(join(parent, prefix));
}
