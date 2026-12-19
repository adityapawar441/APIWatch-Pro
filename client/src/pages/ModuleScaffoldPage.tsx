import { CalendarClock, type LucideIcon } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Badge, Card, EmptyState, PageHeader } from '../components/ui';
import { AppLayout } from '../layouts/AppLayout';

interface ModuleScaffoldPageProps {
  title: string;
  description: string;
  plannedPhase: string;
  icon: LucideIcon;
  highlights: string[];
}

export function ModuleScaffoldPage({
  title,
  description,
  plannedPhase,
  icon: Icon,
  highlights,
}: ModuleScaffoldPageProps) {
  return (
    <AppLayout>
      <PageHeader
        title={title}
        description={description}
        badge={<Badge tone="info">{plannedPhase}</Badge>}
      />

      <Card padding="lg">
        <EmptyState
          icon={<Icon className="h-5 w-5" />}
          title={`${title} is not implemented yet`}
          description={`This route and layout scaffold are ready inside APIWatch Pro. Functional ${title.toLowerCase()} capabilities are scheduled for ${plannedPhase}.`}
          action={
            <Link
              to="/dashboard"
              className="inline-flex h-9 items-center justify-center rounded-lg border border-[var(--border-default)] px-3.5 text-sm font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-hover)]"
            >
              Return to Overview
            </Link>
          }
        />

        <div className="mx-auto mt-4 max-w-2xl border-t border-[var(--border-subtle)] pt-6">
          <div className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            <CalendarClock className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Planned capabilities</span>
          </div>
          <ul className="grid gap-2 sm:grid-cols-2">
            {highlights.map((item) => (
              <li
                key={item}
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-main)] px-3 py-2 text-xs text-[var(--text-secondary)]"
              >
                {item}
              </li>
            ))}
          </ul>
        </div>
      </Card>
    </AppLayout>
  );
}
