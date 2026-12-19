import { model, Schema } from 'mongoose';
const id = Schema.Types.ObjectId;
const schema = new Schema(
  {
    workspaceId: { type: id, required: true },
    pageId: { type: id, required: true },
    title: { type: String, required: true },
    publicDescription: String,
    affectedMonitorIds: [id],
    startTime: { type: Date, required: true },
    endTime: { type: Date, required: true },
    timezone: String,
    status: String,
    expectedImpact: String,
    isPublic: Boolean,
    createdBy: id,
    updatedBy: id,
  },
  { timestamps: true },
);
schema.index({ workspaceId: 1, pageId: 1, endTime: 1 });
schema.index({ status: 1, startTime: 1 });
export const Maintenance = model('MaintenanceWindow', schema);
