import { reportRecipient } from '../reports/service.js';
import { z } from 'zod';
import { ChannelModel, Delivery } from '../models/Delivery.js';
import { UserModel, WorkspaceMemberModel, AlertRuleModel } from '../models/index.js';
import { type Notice, id, type Channel } from '../types/alerts.js';
import { config } from '../configuration/notifications.js';
import { decryptSecret } from '../utilities/encryption.js';
import { publish } from '../sockets/bridge.js';
import { AppError } from '../utilities/appError.js';
import { permits } from './alertEngine.js';
import { ProviderError, providers, type Provider } from './notificationProviders.js';
import { getSharedRedisClient } from '../configuration/redis.js';
export const payload = z.strictObject({ deliveryId: id, generation: z.int().positive() });
export async function processDelivery(
  raw: unknown,
  adapters: Record<Channel, Provider> = providers,
) {
  const { deliveryId, generation } = payload.parse(raw);
  const key = { _id: deliveryId, generation };
  const d = await Delivery.findOneAndUpdate(
    { ...key, deliveryStatus: 'queued' },
    { $set: { deliveryStatus: 'processing', lease: new Date(Date.now() + 180000) } },
    { new: true },
  );
  if (!d) return;
  const n = d.notice as Notice;
  const scope = { workspaceId: d.workspaceId };
  const finish = async (status: string, fields: Record<string, unknown> = {}, attempt = false) => {
    const result = await Delivery.updateOne(
      { ...key, deliveryStatus: 'processing' },
      {
        $set: { deliveryStatus: status, lease: null, nextRetryAt: null, ...fields },
        ...(attempt && {
          $push: { attempts: { at: new Date(), result: fields.lastError ?? status } },
        }),
      },
    );
    if (result.modifiedCount) {
      await ChannelModel.updateOne(
        { ...scope, _id: d.notificationChannelId, version: d.channelVersion },
        {
          $set: {
            lastDeliveryStatus: status,
            ...(n.eventType === 'test' && {
              lastTestedAt: new Date(),
              verificationStatus: status === 'sent' ? 'accepted' : status,
            }),
          },
        },
      );
      publish({ type: 'notification:delivery-updated', workspaceId: String(d.workspaceId) });
    }
  };
  if (n.reportId && (!d.userId || !(await reportRecipient(d.workspaceId, n.reportId, d.userId))))
    return finish('cancelled', { lastError: 'Report access unavailable' });
  const c = n.reportId
    ? { _id: d.notificationChannelId, channelType: 'email' as const, encryptedConfiguration: null }
    : await ChannelModel.findOne({
        ...scope,
        _id: d.notificationChannelId,
        enabled: true,
        version: d.channelVersion,
      })
        .select('+encryptedConfiguration')
        .lean();
  if (
    !c ||
    (d.alertRuleId &&
      !(await AlertRuleModel.exists({
        ...scope,
        _id: d.alertRuleId,
        configurationVersion: d.ruleVersion,
        enabled: true,
      })))
  )
    return finish('cancelled', { lastError: 'Channel or rule changed' });
  const userId = d.userId?.toString();
  const user = userId
    ? await UserModel.findOne({ _id: userId, accountStatus: 'active' }).select('email').lean()
    : null;
  if (userId) {
    if (!user || !(await WorkspaceMemberModel.exists({ ...scope, userId })))
      return finish('cancelled', { lastError: 'Recipient unavailable' });
    if (!(await permits(userId, n, c.channelType)))
      return finish('suppressed', { lastError: 'Personal preferences' });
  }
  const redis = getSharedRedisClient();
  if (redis) {
    const bucket = 'apiwatch:delivery:' + c._id + ':' + Math.floor(Date.now() / 60000);
    const count = await redis.incr(bucket);
    if (count === 1) await redis.expire(bucket, 120);
    if (count > 60)
      return finish('retrying', {
        lastError: 'Channel rate limit',
        nextRetryAt: new Date(Date.now() + 60000),
      });
  }
  let secrets = {};
  try {
    if (c.encryptedConfiguration) secrets = JSON.parse(decryptSecret(c.encryptedConfiguration));
  } catch {
    return finish('failed', { lastError: 'Channel credentials unavailable', retryable: false });
  }
  if (d.cycleAttempts > config.retries)
    return finish('failed', { lastError: 'Attempt limit reached', retryable: true });
  const start = new Date();
  await Delivery.updateOne(key, {
    $inc: { attemptCount: 1, cycleAttempts: 1 },
    $set: { lastAttemptAt: start },
  });
  let accepted;
  try {
    accepted = await adapters[c.channelType]({
      notice: n,
      email: user?.email,
      userId,
      ruleId: d.alertRuleId?.toString(),
      secrets,
    });
  } catch (error) {
    const e =
      error instanceof ProviderError
        ? error
        : new ProviderError(
            'Provider connection failed',
            !(error instanceof AppError) || error.code === 'DNS_ERROR',
          );
    const retry = e.transient && d.cycleAttempts < config.retries;
    const delay = Math.max(2000 * 2 ** d.cycleAttempts, e.delay);
    return finish(
      retry ? 'retrying' : 'failed',
      {
        lastError: e.message,
        retryable: e.transient && d.attemptCount + 1 < 3 * (config.retries + 1),
        nextRetryAt: retry ? new Date(Date.now() + delay) : null,
      },
      true,
    );
  }
  await finish(
    'sent',
    {
      lastError: null,
      retryable: false,
      deliveredAt: new Date(),
      notificationId: accepted.notificationId,
      providerMessageId: accepted.providerId,
    },
    true,
  );
}
