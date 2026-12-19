import { Download, FileText, Printer } from 'lucide-react';
import { useState } from 'react';
import { Button, Card, DateRangeSelector, PageHeader, useToast } from '../components/ui';
import { AppLayout } from '../layouts/AppLayout';
import { axiosClient, extractApiErrorMessage } from '../services/axiosClient';
import { useAppSelector } from '../store/hooks';
import type { DateRangeOption } from '../types/dashboard';

export function ReportsPage() {
  const { showToast } = useToast();
  const [range, setRange] = useState<DateRangeOption>('7d');
  const [downloading, setDownloading] = useState(false);

  const { workspaces, activeWorkspaceId } = useAppSelector((state) => state.auth);
  const activeWorkspace =
    workspaces.find((ws) => ws.id === activeWorkspaceId) ?? workspaces[0] ?? null;

  const handleDownloadCsv = async () => {
    if (!activeWorkspace) return;
    setDownloading(true);
    try {
      const response = await axiosClient.get<Blob>('/reports/export', {
        params: { workspaceId: activeWorkspace.id, range },
        responseType: 'blob',
      });
      const url = window.URL.createObjectURL(response.data);
      const a = document.createElement('a');
      a.href = url;
      a.download = `apiwatch-report-${range}-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(url);
      showToast({ tone: 'success', title: 'CSV report downloaded' });
    } catch (err) {
      showToast({ tone: 'error', title: extractApiErrorMessage(err, 'Failed to export report.') });
    } finally {
      setDownloading(false);
    }
  };

  return (
    <AppLayout>
      <PageHeader
        title="Reports"
        description="Export real workspace monitoring logs as CSV (formula-injection protected) or print a summary."
        actions={<DateRangeSelector value={range} onChange={setRange} />}
      />

      <div className="grid gap-4 md:grid-cols-2">
        <Card padding="lg" className="space-y-4">
          <div className="flex items-center gap-2.5">
            <FileText className="h-5 w-5 text-[var(--accent-primary)]" />
            <h2 className="text-sm font-semibold text-[var(--text-primary)]">
              Monitoring Logs CSV Export
            </h2>
          </div>
          <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
            Downloads up to 5,000 check records for <strong>{activeWorkspace?.name}</strong> across
            the last <strong>{range}</strong> window, including timestamps, HTTP status codes,
            latency, source (manual/scheduled), and sanitized errors.
          </p>
          <Button
            loading={downloading}
            leftIcon={<Download className="h-4 w-4" />}
            onClick={() => void handleDownloadCsv()}
          >
            Download CSV Report
          </Button>
        </Card>

        <Card padding="lg" className="space-y-4">
          <div className="flex items-center gap-2.5">
            <Printer className="h-5 w-5 text-[var(--accent-primary)]" />
            <h2 className="text-sm font-semibold text-[var(--text-primary)]">
              Printable PDF Summary
            </h2>
          </div>
          <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
            Use your browser&apos;s print-to-PDF dialog on the Analytics or Overview screen to save
            a formatted snapshot for stakeholder reviews.
          </p>
          <Button
            variant="outline"
            leftIcon={<Printer className="h-4 w-4" />}
            onClick={() => window.print()}
          >
            Print Current View
          </Button>
        </Card>
      </div>
    </AppLayout>
  );
}
