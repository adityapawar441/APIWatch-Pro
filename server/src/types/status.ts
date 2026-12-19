import { z } from 'zod';
export const objectId = z.string().regex(/^[a-f0-9]{24}$/);
const label = z
  .string()
  .trim()
  .max(120)
  .regex(/^[^<>]*$/);
const title = label.min(2);
const description = z
  .string()
  .trim()
  .max(500)
  .regex(/^[^<>]*$/);
export const slug = z
  .string()
  .min(2)
  .max(80)
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/)
  .refine(
    (v) =>
      ![
        'api',
        'admin',
        'status',
        'www',
        'login',
        'register',
        'dashboard',
        'public',
        'settings',
        'support',
        'new',
        'preview',
        'edit',
        'status-pages',
        'ssl',
      ].includes(v),
    'Reserved slug',
  );
const ids = z
  .array(objectId)
  .max(50)
  .refine((a) => new Set(a).size === a.length);
export const pageSchema = z
  .strictObject({
    workspaceId: objectId.optional(),
    name: title,
    slug,
    organizationName: title,
    description,
    logoUrl: z
      .string()
      .max(400)
      .refine(
        (v) =>
          !v ||
          /^https:\/\/(?:[a-z0-9-]+\.)+[a-z]{2,}\/[-a-z0-9_./]+\.(png|jpg|jpeg|webp)$/i.test(v),
        'Use a public HTTPS PNG, JPG or WebP URL',
      ),
    theme: z.enum(['light', 'dark']),
    primaryColor: z.string().regex(/^#[a-f0-9]{6}$/i),
    monitorIds: ids,
    publicServiceNames: z.array(title).max(50),
    serviceGroups: z.array(label).max(50),
    showUptime: z.boolean(),
    showMaintenance: z.boolean(),
    showIncidentHistory: z.boolean(),
    historyDays: z.union([z.literal(7), z.literal(30), z.literal(90)]),
  })
  .refine(
    (p) =>
      p.monitorIds.length === p.publicServiceNames.length &&
      p.monitorIds.length === p.serviceGroups.length &&
      new Set(p.publicServiceNames).size === p.monitorIds.length,
    'Give each service a unique public name',
  );
export type PageInput = z.infer<typeof pageSchema>;
export const announcement = z.strictObject({
  workspaceId: objectId.optional(),
  incidentId: objectId,
  title,
  description: description.min(2),
  stage: z.enum(['Investigating', 'Identified', 'Monitoring', 'Resolved']),
});
export const windowSchema = z
  .strictObject({
    workspaceId: objectId.optional(),
    pageId: objectId,
    title,
    publicDescription: description.min(2),
    affectedMonitorIds: ids.refine((a) => a.length > 0),
    startTime: z.iso.datetime(),
    endTime: z.iso.datetime(),
    timezone: z
      .string()
      .max(80)
      .refine((v) => {
        try {
          new Intl.DateTimeFormat('en', { timeZone: v });
          return true;
        } catch {
          return false;
        }
      }),
    expectedImpact: label,
    isPublic: z.boolean(),
  })
  .refine((v) => Date.parse(v.startTime) < Date.parse(v.endTime), 'End must follow start');
