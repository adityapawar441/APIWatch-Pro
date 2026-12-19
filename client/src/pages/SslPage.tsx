import { ShieldAlert, ShieldCheck } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Badge, Button, Card, Input, PageHeader, useToast } from '../components/ui';
import { AppLayout } from '../layouts/AppLayout';
import { axiosClient, extractApiErrorMessage } from '../services/axiosClient';

interface CertResult {
  host: string;
  authorized: boolean;
  subject: string;
  issuer: string;
  validFrom: string;
  validTo: string;
  daysRemaining: number;
  protocol: string | null;
}

export function SslPage() {
  const { showToast } = useToast();
  const [url, setUrl] = useState('');
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<CertResult | null>(null);

  const handleCheck = async (e: FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setResult(null);
    try {
      const { data } = await axiosClient.post<{ certificate: CertResult }>('/ssl/check', { url });
      setResult(data.certificate);
    } catch (err) {
      showToast({
        tone: 'error',
        title: 'SSL inspection failed',
        description: extractApiErrorMessage(err),
      });
    } finally {
      setLoading(false);
    }
  };

  return (
    <AppLayout>
      <PageHeader
        title="SSL Certificates"
        description="Inspect public HTTPS TLS certificates safely (SSRF-protected and DNS-pinned)."
      />

      <Card padding="lg">
        <form onSubmit={handleCheck} className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <div className="flex-1">
            <Input
              id="ssl-url"
              label="HTTPS Endpoint URL"
              placeholder="https://example.com"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              required
            />
          </div>
          <Button type="submit" loading={loading} leftIcon={<ShieldCheck className="h-4 w-4" />}>
            Inspect Certificate
          </Button>
        </form>
      </Card>

      {result && (
        <Card padding="lg" className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              {result.authorized ? (
                <ShieldCheck className="h-5 w-5 text-emerald-500" />
              ) : (
                <ShieldAlert className="h-5 w-5 text-rose-500" />
              )}
              <h2 className="text-base font-semibold text-[var(--text-primary)]">{result.host}</h2>
            </div>
            <Badge
              tone={
                !result.authorized || result.daysRemaining <= 7
                  ? 'danger'
                  : result.daysRemaining <= 30
                    ? 'warning'
                    : 'success'
              }
            >
              {result.authorized ? `${result.daysRemaining} days remaining` : 'Untrusted / Invalid'}
            </Badge>
          </div>

          <dl className="grid gap-4 text-xs sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <dt className="text-[var(--text-secondary)]">Subject (CN)</dt>
              <dd className="mt-1 font-medium text-[var(--text-primary)]">{result.subject}</dd>
            </div>
            <div>
              <dt className="text-[var(--text-secondary)]">Issuer</dt>
              <dd className="mt-1 font-medium text-[var(--text-primary)]">{result.issuer}</dd>
            </div>
            <div>
              <dt className="text-[var(--text-secondary)]">Expires</dt>
              <dd className="mt-1 font-medium text-[var(--text-primary)]">
                {new Date(result.validTo).toLocaleDateString()}
              </dd>
            </div>
            <div>
              <dt className="text-[var(--text-secondary)]">TLS Protocol</dt>
              <dd className="mt-1 font-mono font-medium text-[var(--text-primary)]">
                {result.protocol ?? 'Unknown'}
              </dd>
            </div>
          </dl>
        </Card>
      )}
    </AppLayout>
  );
}
