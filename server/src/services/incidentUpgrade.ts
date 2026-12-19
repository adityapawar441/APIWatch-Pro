import { IncidentModel, nextNumber } from '../models/Incident.js';

// Both API and worker must wait for the unique indexes. Only adopt incidents with
// the previous worker's exact marker. Never infer a recovery or onset time.
export async function prepareIncidents() {
  await IncidentModel.init();
  const missing = { incidentNumber: { $exists: false } };
  const cursor = IncidentModel.collection
    .find(missing, {
      projection: { workspaceId: 1, monitorId: 1, status: 1, description: 1, source: 1, isDemo: 1 },
    })
    .sort({ startedAt: 1 });
  for await (const row of cursor) {
    const automatic =
      !row.source &&
      !row.isDemo &&
      row.description ===
        'Automated detection opened this incident after confirmed consecutive failures.';
    const incidentNumber = await nextNumber(row.workspaceId);
    const patch: Record<string, unknown> = { incidentNumber };
    if (automatic) {
      patch.source = 'automatic';
      patch.incidentType = 'api_outage';
      if (!['resolved', 'closed'].includes(row.status))
        patch.correlationKey = String(row.monitorId) + ':availability';
    }
    const filter = { _id: row._id, ...missing, status: row.status };
    try {
      await IncidentModel.collection.updateOne(filter, { $set: patch });
    } catch (error) {
      if (!(
        error instanceof Error &&
        'code' in error &&
        error.code === 11000 &&
        patch.correlationKey
      ))
        throw error;
      // Preserve historical duplicates for human review without closing either.
      delete patch.correlationKey;
      await IncidentModel.collection.updateOne(filter, { $set: patch });
    }
  }
}
