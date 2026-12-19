// Keep report producers, authenticated downloads and optional mail attachments on one disk.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { mkdir, access, constants } from 'node:fs/promises';
const root = process.env.REPORT_STORAGE_PATH;
if (!root) throw Error('Set REPORT_STORAGE_PATH to private persistent storage');
await mkdir(root, { recursive: true, mode: 0o700 });
await access(root, constants.R_OK | constants.W_OK);
const children = new Set();
let stopping = false;
function stop(code) {
  if (stopping) return;
  stopping = true;
  process.exitCode = code;
  for (const child of children) child.kill('SIGTERM');
  setTimeout(() => {
    for (const child of children) child.kill('SIGKILL');
  }, 25000).unref();
}
process.once('SIGTERM', () => stop(0));
process.once('SIGINT', () => stop(0));
for (const file of [
  'server',
  'workers/monitoringWorker',
  'workers/notificationWorker',
  'workers/reportWorker',
]) {
  const child = spawn(
    process.execPath,
    [fileURLToPath(new URL('./dist/' + file + '.js', import.meta.url))],
    { stdio: 'inherit', windowsHide: true },
  );
  children.add(child);
  child.once('error', () => stop(1));
  child.once('exit', () => {
    children.delete(child);
    if (!stopping) {
      console.error(file + ' stopped unexpectedly');
      stop(1);
    }
  });
}
