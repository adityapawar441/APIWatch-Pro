import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writeFile } from 'node:fs/promises';
import { getDatabaseStatus } from '../configuration/database.js';
import { pingRedis } from '../configuration/redis.js';
export function heartbeat(role: string) {
  const tick = async () => {
    if (getDatabaseStatus().connected && (await pingRedis()))
      await writeFile(join(tmpdir(), 'apiwatch-' + role + '.ready'), String(process.pid), {
        mode: 0o600,
      }).catch(() => console.warn('Unable to update worker health'));
  };
  void tick();
  const timer = setInterval(() => void tick(), 10000);
  timer.unref();
  return () => clearInterval(timer);
}
