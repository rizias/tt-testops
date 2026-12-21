import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { basename } from 'node:path';

Object.defineProperty(process, 'platform', { value: 'win32' });
const original = fs.renameSync;
let attempts = 0;
fs.renameSync = (from, to) => {
  if (basename(String(to)) !== 'config.json') return original(from, to);
  attempts += 1;
  const code = process.env.TT_TEST_CONFIG_RENAME_CODE ?? 'EPERM';
  const fail = process.env.TT_TEST_CONFIG_RENAME_MODE === 'persistent' || attempts === 1;
  process.stderr.write(`config.json rename ${attempts}: ${fail ? code : 'OK'}\n`);
  if (fail) throw Object.assign(new Error(`${code}: файл временно занят читателем`), { code });
  return original(from, to);
};
syncBuiltinESMExports();
