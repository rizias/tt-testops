import { withLock } from '../../dist/stateLock.js';

let release;
const gate = new Promise((resolve) => {
  release = resolve;
});
const timer = setTimeout(() => {
  process.exitCode = 1;
  release();
}, 15_000);
process.on('message', (message) => {
  if (message === 'release') release();
});
await withLock(process.argv[2], async () => {
  process.stdout.write('READY\n');
  await gate;
});
clearTimeout(timer);
process.disconnect();
