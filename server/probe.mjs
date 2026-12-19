import { stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const role = process.argv[2];
if (role === 'api') {
  const response = await fetch('http://127.0.0.1:' + process.env.PORT + '/api/v1/health/ready', {
    signal: AbortSignal.timeout(4000),
  });
  if (!response.ok) process.exitCode = 1;
} else {
  const file = await stat(join(tmpdir(), 'apiwatch-' + role + '.ready'));
  if (Date.now() - file.mtimeMs > 35000) process.exitCode = 1;
}
