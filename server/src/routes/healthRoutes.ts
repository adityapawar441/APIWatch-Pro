import { Router } from 'express';
import { getHealth } from '../controllers/healthController.js';

import { getDatabaseStatus } from '../configuration/database.js';
import { pingRedis } from '../configuration/redis.js';
const router = Router();
router.get('/ready', async (_req, res) => {
  const ready = getDatabaseStatus().connected && (await pingRedis());
  res.status(ready ? 200 : 503).json({ ready });
});

router.get('/', getHealth);

export default router;
