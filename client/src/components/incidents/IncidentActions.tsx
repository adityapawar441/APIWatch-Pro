import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { INCIDENT_SEVERITIES, transitions } from '../../../../server/src/types/incidents';
import { Button, Modal, useToast } from '../ui';
import { axiosClient, extractApiErrorMessage } from '../../services/axiosClient';
import { field, label, postFields, type Incident, type Detail, type Options } from './data';

const names: Record<string, string> = {
  create: 'Create Incident',
  acknowledged: 'Acknowledge',
  investigating: 'Investigate',
  monitoring: 'Monitor recovery',
  resolved: 'Resolve incident',
  closed: 'Close incident',
  assign: 'Assign developer',
  severity: 'Update severity',
  comments: 'Add comment',
  investigation: 'Investigation notes',
  postmortem: 'Edit postmortem',
};
export type Dialog = { action: string; item?: Incident & Partial<Detail> };
export function Responses({
  item,
  manage,
  open,
  detail = false,
}: {
  item: Incident;
  manage: boolean;
  open: (d: Dialog) => void;
  detail?: boolean;
}) {
  const navigate = useNavigate();
  const ended = ['resolved', 'closed'].includes(item.status);
  const actions = manage
    ? [
        ...transitions[item.status],
        ...(ended ? ['postmortem'] : ['assign', 'severity', 'investigation']),
        'comments',
      ]
    : [];
  if (detail && !manage) return null;
  return (
    <select
      className={field + ' w-32'}
      aria-label={'Actions for ' + item.incidentNumber}
      value=""
      onChange={(e) =>
        e.target.value === 'view'
          ? navigate('/incidents/' + item.id)
          : open({ action: e.target.value, item })
      }
    >
      <option value="" disabled>
        Actions
      </option>
      {!detail && <option value="view">View incident</option>}
      {actions.map((a) => (
        <option key={a} value={a}>
          {names[a]}
        </option>
      ))}
    </select>
  );
}
const schema = z
  .object({
    monitorId: z.string().min(1).optional(),
    title: z.string().trim().min(3).max(160).optional(),
    description: z.string().max(2000).optional(),
    severity: z.enum(INCIDENT_SEVERITIES).optional(),
    assignedTo: z.string().optional(),
    comment: z.string().trim().min(1).max(1000).optional(),
    investigation: z.string().trim().min(1).max(1000).optional(),
    ...Object.fromEntries(Object.keys(postFields).map((k) => [k, z.string().max(2000).optional()])),
  })
  .catchall(z.string());
export function Editor({
  dialog,
  workspaceId,
  options,
  close,
}: {
  dialog: Dialog;
  workspaceId: string;
  options: Options;
  close: () => void;
}) {
  const { item, action: a } = dialog;
  const [requestId] = useState(() => crypto.randomUUID());
  const client = useQueryClient();
  const { showToast } = useToast();
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm({ resolver: zodResolver(schema) });
  const mutation = useMutation({
    mutationFn: async (values: z.infer<typeof schema>) => {
      const data: Record<string, unknown> = Object.fromEntries(
        Object.entries(values).filter(([, v]) => v?.trim()),
      );
      const routes: Record<string, string> = {
        acknowledged: 'acknowledge',
        assign: 'assign',
        comments: 'comments',
        resolved: 'resolve',
        closed: 'close',
      };
      if (item) data.version = item.version;
      else data.requestId = requestId;
      if (a === 'assign' && !data.assignedTo) data.assignedTo = null;
      if (a === 'investigating' || a === 'monitoring') data.status = a;
      const path = '/incidents' + (item ? '/' + item.id : '') + (routes[a] ? '/' + routes[a] : '');
      await axiosClient.request({
        url: path,
        params: { workspaceId },
        method: !item || routes[a] ? 'POST' : 'PATCH',
        data,
      });
    },
    onSuccess: () => {
      for (const key of ['incidents', 'workspaceSummary', 'monitoring'])
        void client.invalidateQueries({ queryKey: [key, workspaceId] });
      showToast({ tone: 'success', title: item ? 'Incident updated' : 'Incident created' });
      close();
    },
  });
  const input = field + ' mt-1 block w-full';
  return (
    <Modal
      open
      onClose={close}
      title={names[a]}
      description={item?.title ?? 'Report a confirmed issue in this workspace.'}
    >
      <form className="space-y-4 text-sm" onSubmit={handleSubmit((data) => mutation.mutate(data))}>
        {a === 'create' && (
          <>
            <label className="block">
              Affected API
              <select className={input} required {...register('monitorId')}>
                <option value="">Select API</option>
                {options.monitors.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              Title
              <input
                required
                minLength={3}
                maxLength={160}
                className={input}
                {...register('title')}
              />
            </label>
            <label className="block">
              Description
              <textarea className={input} maxLength={2000} {...register('description')} />
            </label>
          </>
        )}
        {['severity', 'create'].includes(a) && (
          <label className="block">
            Severity
            <select
              className={input}
              defaultValue={item?.severity ?? 'medium'}
              {...register('severity')}
            >
              {INCIDENT_SEVERITIES.map((s) => (
                <option key={s} value={s}>
                  {label(s)}
                </option>
              ))}
            </select>
          </label>
        )}
        {a === 'assign' && (
          <label className="block">
            Responder
            <select
              className={input}
              defaultValue={item?.assignedTo ?? ''}
              {...register('assignedTo')}
            >
              <option value="">Unassigned</option>
              {options.responders.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </label>
        )}
        {['comments', 'investigation'].includes(a) && (
          <label className="block">
            {names[a]}
            <textarea
              required
              maxLength={1000}
              className={input}
              rows={5}
              defaultValue={a === 'investigation' ? item?.investigation : ''}
              {...register(a === 'comments' ? 'comment' : 'investigation')}
            />
          </label>
        )}
        {['postmortem', 'resolved'].includes(a) &&
          Object.entries(postFields).map(([k, v]) => (
            <label className="block" key={k}>
              {v}
              <textarea
                maxLength={2000}
                defaultValue={item?.[k as keyof typeof postFields]}
                className={input}
                {...register(k)}
              />
            </label>
          ))}
        {!!Object.keys(errors).length && (
          <p role="alert">Check the required fields and text lengths.</p>
        )}
        {mutation.error && (
          <p role="alert" className="text-rose-500">
            {extractApiErrorMessage(mutation.error)}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={close}>
            Cancel
          </Button>
          <Button loading={mutation.isPending} type="submit">
            {names[a]}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
