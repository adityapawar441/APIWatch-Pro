import { Router } from 'express';
import {
  create,
  getById,
  getSummary,
  list,
  listMembers,
  update,
} from '../controllers/workspaceController.js';
import { authenticate } from '../middleware/auth.js';
import { requireWorkspacePermission } from '../middleware/authorize.js';
import { validateBody } from '../middleware/validate.js';
import { createWorkspaceSchema, updateWorkspaceSchema } from '../validators/workspaceValidators.js';

const router = Router();

router.use(authenticate);

router.post('/', validateBody(createWorkspaceSchema), create);
router.get('/', list);
router.get('/:id', requireWorkspacePermission('workspace:read'), getById);
router.patch(
  '/:id',
  requireWorkspacePermission('workspace:update'),
  validateBody(updateWorkspaceSchema),
  update,
);
router.get('/:id/members', requireWorkspacePermission('member:read'), listMembers);
router.get('/:id/summary', requireWorkspacePermission('workspace:read'), getSummary);

export default router;
