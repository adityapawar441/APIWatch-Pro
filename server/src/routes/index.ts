import { reports, schedules } from './reportRoutes.js';
import notifications from './notificationRoutes.js';
import { Router } from 'express';
import { alertRuleRouter } from './alertRoutes.js';
import authRoutes from './authRoutes.js';
import healthRoutes from './healthRoutes.js';
import incidentRoutes from './incidentRoutes.js';
import monitoringRoutes from './monitoringRoutes.js';
import monitorRoutes from './monitorRoutes.js';
import { analyticsRouter, reportRouter } from './observabilityRoutes.js';
import { sslRouter } from './ssl.js';
import { maintenanceRouter, publicStatusRouter, statusPageRouter } from './statusPageRoutes.js';
import workspaceAdminRoutes from './workspaceAdminRoutes.js';
import workspaceRoutes from './workspaceRoutes.js';

const router = Router();

router.use('/health', healthRoutes);
router.use('/auth', authRoutes);
router.use('/workspaces', workspaceRoutes);
router.use('/workspaces', workspaceAdminRoutes);
router.use('/monitors', monitorRoutes);
router.use('/monitoring', monitoringRoutes);
router.use('/incidents', incidentRoutes);
router.use('/alert-rules', alertRuleRouter);

router.use((req, res, next) =>
  /^\/(alerts|alerts-metrics|notifications|notification-channels|notification-preferences|notification-deliveries)(?:\/|$)/.test(
    req.path,
  )
    ? notifications(req, res, next)
    : next(),
);
router.use('/analytics', analyticsRouter);
router.use('/reports', reportRouter, reports);
router.use('/report-schedules', schedules);
router.use('/maintenance', maintenanceRouter);
router.use('/ssl', sslRouter);
router.use('/status-pages', statusPageRouter);
router.use('/public', publicStatusRouter);

export default router;
