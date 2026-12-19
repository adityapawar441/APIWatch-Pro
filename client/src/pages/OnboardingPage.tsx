import { zodResolver } from '@hookform/resolvers/zod';
import {
  ArrowRight,
  Code2,
  Cpu,
  Globe,
  Loader2,
  LogOut,
  Server,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { useNavigate } from 'react-router-dom';
import { BrandMark } from '../components/BrandMark';
import { FormAlert } from '../components/FormAlert';
import { logoutRequest } from '../services/authService';
import { extractApiErrorMessage } from '../services/axiosClient';
import { createWorkspaceRequest } from '../services/workspaceService';
import { addWorkspace, clearAuthSession } from '../store/authSlice';
import { useAppDispatch, useAppSelector } from '../store/hooks';
import { slugifyWorkspaceName } from '../utilities/permissions';
import { onboardingFormSchema, type OnboardingFormValues } from '../utilities/validators';

const WORKSPACE_TEMPLATES = [
  {
    id: 'engineering',
    label: 'Engineering',
    defaultName: 'Engineering APIs',
    defaultDescription: 'Core backend microservices, internal REST endpoints, and health checks.',
    icon: Code2,
  },
  {
    id: 'platform',
    label: 'Platform',
    defaultName: 'Platform Services',
    defaultDescription: 'Shared infrastructure, identity, gateways, and cloud integrations.',
    icon: Server,
  },
  {
    id: 'public-api',
    label: 'Public API',
    defaultName: 'Public API',
    defaultDescription: 'Customer-facing REST and GraphQL endpoints with SLA tracking.',
    icon: Globe,
  },
  {
    id: 'security',
    label: 'Security',
    defaultName: 'Security & Auth',
    defaultDescription: 'Authentication services, webhooks, and critical verification APIs.',
    icon: ShieldCheck,
  },
  {
    id: 'infra',
    label: 'Infra',
    defaultName: 'Infrastructure',
    defaultDescription: 'Regional ingress checks, queues, and edge routing endpoints.',
    icon: Cpu,
  },
  {
    id: 'custom',
    label: 'Custom',
    defaultName: '',
    defaultDescription: '',
    icon: Sparkles,
  },
] as const;

export function OnboardingPage() {
  const dispatch = useAppDispatch();
  const navigate = useNavigate();
  const user = useAppSelector((state) => state.auth.user);
  const existingWorkspaces = useAppSelector((state) => state.auth.workspaces);
  const [selectedTemplate, setSelectedTemplate] = useState<string>('engineering');
  const [serverError, setServerError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    watch,
    setValue,
    formState: { errors, isSubmitting },
  } = useForm<OnboardingFormValues>({
    resolver: zodResolver(onboardingFormSchema),
    defaultValues: {
      name: '',
      description: '',
    },
  });

  const nameValue = watch('name');
  const slugPreview = slugifyWorkspaceName(nameValue || '') || 'your-workspace';

  const handleTemplateSelect = (templateId: string) => {
    setSelectedTemplate(templateId);
    const preset = WORKSPACE_TEMPLATES.find((t) => t.id === templateId);
    if (preset && templateId !== 'custom') {
      setValue('name', preset.defaultName, { shouldValidate: true });
      setValue('description', preset.defaultDescription, { shouldValidate: true });
    }
  };

  const handleLogout = async () => {
    try {
      await logoutRequest();
    } finally {
      dispatch(clearAuthSession({ expired: false }));
      navigate('/login', { replace: true });
    }
  };

  const onSubmit = async (values: OnboardingFormValues) => {
    setServerError(null);

    try {
      const workspace = await createWorkspaceRequest({
        name: values.name,
        description: values.description || '',
      });
      dispatch(addWorkspace(workspace));
      navigate('/dashboard', { replace: true });
    } catch (error) {
      setServerError(extractApiErrorMessage(error, 'Unable to create workspace.'));
    }
  };

  return (
    <div className="relative flex min-h-screen flex-col items-center justify-center overflow-hidden bg-[#070b14] px-5 py-10 text-slate-100">
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 bg-[radial-gradient(ellipse_at_top,_rgba(99,102,241,0.14),_transparent_50%)]"
      />

      <div className="relative mb-6 flex w-full max-w-2xl items-center justify-between">
        <div className="flex items-center gap-3">
          <BrandMark variant="solid" size="sm" />
          <span className="text-lg font-semibold tracking-tight text-white">APIWatch Pro</span>
        </div>
        <button
          type="button"
          onClick={() => void handleLogout()}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-800 bg-[#0b101d] px-3 py-1.5 text-xs font-medium text-slate-300 transition hover:border-slate-700 hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400"
        >
          <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Sign out</span>
        </button>
      </div>

      <main className="relative w-full max-w-2xl rounded-2xl border border-slate-800/90 bg-[#0b101d]/95 p-6 shadow-2xl shadow-black/45 sm:p-8">
        {/* Stepper header */}
        <div className="mb-7 flex flex-wrap items-center justify-center gap-4 border-b border-slate-800/80 pb-5 text-xs font-medium">
          <div className="flex items-center gap-2 text-white">
            <span className="flex h-6 w-6 items-center justify-center rounded-full bg-indigo-500 text-xs font-semibold text-white">
              1
            </span>
            <span>Workspace</span>
          </div>
          <span className="h-px w-8 bg-slate-800" aria-hidden="true" />
          <div className="flex items-center gap-2 text-slate-500">
            <span className="flex h-6 w-6 items-center justify-center rounded-full border border-slate-700 text-xs">
              2
            </span>
            <span>Monitors (next phase)</span>
          </div>
          <span className="h-px w-8 bg-slate-800" aria-hidden="true" />
          <div className="flex items-center gap-2 text-slate-500">
            <span className="flex h-6 w-6 items-center justify-center rounded-full border border-slate-700 text-xs">
              3
            </span>
            <span>Alerts (next phase)</span>
          </div>
        </div>

        <div>
          <h1 className="text-2xl font-bold tracking-tight text-white">Create Your Workspace</h1>
          <p className="mt-1.5 text-sm text-slate-400">
            {user ? `Welcome, ${user.name}. ` : ''}A workspace groups your API monitors, incidents,
            and team permissions together.
          </p>
        </div>

        {/* Workspace category presets */}
        <div className="mt-6">
          <p className="mb-2.5 text-xs font-medium uppercase tracking-wider text-slate-400">
            What type of workspace?
          </p>
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
            {WORKSPACE_TEMPLATES.map((template) => {
              const Icon = template.icon;
              const active = selectedTemplate === template.id;
              return (
                <button
                  key={template.id}
                  type="button"
                  onClick={() => handleTemplateSelect(template.id)}
                  className={`flex flex-col items-center justify-center gap-2 rounded-xl border px-3 py-3.5 text-xs font-medium transition focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 ${
                    active
                      ? 'border-indigo-500 bg-indigo-500/10 text-indigo-200 shadow-sm shadow-indigo-500/10'
                      : 'border-slate-800 bg-[#0e1526]/70 text-slate-300 hover:border-slate-700 hover:text-white'
                  }`}
                >
                  <Icon
                    className={`h-4.5 w-4.5 ${active ? 'text-indigo-400' : 'text-slate-400'}`}
                    aria-hidden="true"
                  />
                  <span>{template.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {serverError && (
          <div className="mt-5">
            <FormAlert tone="error" message={serverError} />
          </div>
        )}

        <form onSubmit={handleSubmit(onSubmit)} className="mt-6 space-y-4" noValidate>
          <div>
            <label
              htmlFor="workspace-name"
              className="mb-1.5 block text-sm font-medium text-slate-200"
            >
              Workspace name
            </label>
            <input
              id="workspace-name"
              type="text"
              placeholder="Acme Production APIs"
              aria-invalid={Boolean(errors.name)}
              aria-describedby={errors.name ? 'workspace-name-error' : 'workspace-slug-preview'}
              className={`w-full rounded-xl border bg-[#0e1526] px-4 py-2.5 text-sm text-slate-100 placeholder-slate-500 transition focus:outline-none focus:ring-2 focus:ring-indigo-500/70 ${
                errors.name
                  ? 'border-rose-500/80 focus:border-rose-500'
                  : 'border-slate-700/90 hover:border-slate-600 focus:border-indigo-500'
              }`}
              {...register('name')}
            />
            {errors.name ? (
              <p id="workspace-name-error" className="mt-1.5 text-xs text-rose-400" role="alert">
                {errors.name.message}
              </p>
            ) : (
              <p id="workspace-slug-preview" className="mt-1.5 text-xs text-slate-400">
                Workspace URL slug preview:{' '}
                <span className="font-mono text-indigo-300">/{slugPreview}</span>
              </p>
            )}
          </div>

          <div>
            <label
              htmlFor="workspace-description"
              className="mb-1.5 block text-sm font-medium text-slate-200"
            >
              Description <span className="text-slate-500">(optional)</span>
            </label>
            <textarea
              id="workspace-description"
              rows={3}
              placeholder="Monitor production services, gateways, and external integrations."
              aria-invalid={Boolean(errors.description)}
              className="w-full resize-none rounded-xl border border-slate-700/90 bg-[#0e1526] px-4 py-2.5 text-sm text-slate-100 placeholder-slate-500 transition hover:border-slate-600 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/70"
              {...register('description')}
            />
            {errors.description && (
              <p className="mt-1.5 text-xs text-rose-400" role="alert">
                {errors.description.message}
              </p>
            )}
          </div>

          <div className="flex items-center justify-between pt-3">
            {existingWorkspaces.length > 0 ? (
              <button
                type="button"
                onClick={() => navigate('/dashboard')}
                className="rounded-xl border border-slate-700/90 px-4 py-2.5 text-sm font-medium text-slate-300 transition hover:border-slate-600 hover:text-white"
              >
                Back to dashboard
              </button>
            ) : (
              <span />
            )}

            <button
              type="submit"
              disabled={isSubmitting}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-500 px-5 py-2.5 text-sm font-semibold text-white shadow-lg shadow-indigo-500/20 transition hover:bg-indigo-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  <span>Creating workspace...</span>
                </>
              ) : (
                <>
                  <span>Create workspace</span>
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </>
              )}
            </button>
          </div>
        </form>
      </main>
    </div>
  );
}
