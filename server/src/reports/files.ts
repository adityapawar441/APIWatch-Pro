import { randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, rename, rm, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { stringify } from 'csv-stringify';
import { settings } from './settings.js';
import { type Data, logRows, type Row, time, clean } from './data.js';
import { names, type DataSpec } from '../types/reports.js';
import { renderPdf } from './pdf.js';
export const neutral = (v: unknown) =>
  typeof v === 'string' && /^[\s\uFEFF]*[=+@\-＝＋－＠]|^[\r\n\t]/u.test(v) ? "'" + v : v;
export async function* csvRows(s: DataSpec, d: Data, signal: AbortSignal) {
  const context = {
    Report: clean(s.reportName),
    Type: names[s.reportType],
    Workspace: d.workspace,
    Start: time(s, s.startDate),
    End: time(s, s.endDate),
    Timezone: s.timezone,
    Cutoff: s.cutoff.toISOString(),
  };
  const totals = s.filters.summary
    ? Object.fromEntries(Object.entries(d.metrics).map(([k, v]) => ['Overall ' + k, v]))
    : {};
  const rows = s.reportType === 'logs' ? logRows(s, signal) : d.rows;
  let first = true;
  if (s.filters.details)
    for await (const row of rows) {
      signal.throwIfAborted();
      const record: Row = { ...context, ...totals, ...row };
      if (first) {
        yield Object.keys(record);
        first = false;
      }
      yield Object.values(record).map(neutral);
    }
  if (first) {
    const record = { ...context, ...totals, Records: d.records };
    yield Object.keys(record);
    yield Object.values(record).map(neutral);
  }
}
export function csvStream(s: DataSpec, d: Data, signal: AbortSignal) {
  const input = Readable.from(csvRows(s, d, signal));
  const output = stringify({ bom: true, quoted: true, record_delimiter: 'windows' });
  input.on('error', (error) => output.destroy(error));
  output.on('close', () => input.destroy());
  return input.pipe(output);
}
export interface Storage {
  put: (
    input: Readable,
    signal: AbortSignal,
  ) => Promise<{ fileStorageKey: string; fileSize: number }>;
  read: (key: string) => Readable;
  remove: (key: string) => Promise<void>;
}
function file(key: string) {
  if (!/^[a-f0-9-]{36}$/.test(key)) throw Error('Invalid storage key');
  return path.join(settings.root, key);
}
export const storage: Storage = {
  async put(input, signal) {
    const key = randomUUID(),
      dest = file(key),
      tmp = dest + '.report.part';
    await mkdir(settings.root, { recursive: true, mode: 0o700 });
    let size = 0;
    try {
      await pipeline(
        input,
        new Transform({
          transform(buf, _enc, next) {
            size += buf.length;
            if (size > settings.bytes) next(Error('File size limit exceeded'));
            else next(null, buf);
          },
        }),
        createWriteStream(tmp, { flags: 'wx', mode: 0o600 }),
        { signal },
      );
      await rename(tmp, dest);
      return { fileStorageKey: key, fileSize: size };
    } finally {
      await rm(tmp, { force: true });
    }
  },
  read: (key) => createReadStream(file(key)),
  remove: (key) => rm(file(key), { force: true }),
};
export async function cleanupParts() {
  const entries = await readdir(settings.root).catch(() => [] as string[]);
  for (const name of entries) {
    if (!/^[a-f0-9-]{36}\.report\.part$/.test(name)) continue;
    const target = path.join(settings.root, name);
    const info = await stat(target).catch(() => null);
    if (info && info.mtimeMs < Date.now() - settings.timeout * 2) await rm(target, { force: true });
  }
}
export async function writeReport(s: DataSpec, d: Data, signal: AbortSignal) {
  return storage.put(
    s.fileFormat === 'pdf' ? renderPdf(s, d, signal) : csvStream(s, d, signal),
    signal,
  );
}
