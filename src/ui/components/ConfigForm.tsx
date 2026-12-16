import { CheckCircle2, KeyRound, Loader2 } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import type { ConfigFieldSchema } from '../../core/provider-types';
import { Badge } from '../primitives/Badge';
import { Button } from '../primitives/Button';
import { Input } from '../primitives/Input';
import { GlSelect } from '../primitives/Select';
import { GlSwitch } from '../primitives/Switch';

interface ConfigFormProps {
  schema: ConfigFieldSchema[];
  initialConfig: Record<string, unknown>;
  configuredSecrets: string[];
  onSave: (config: Record<string, unknown>, secrets: Record<string, string>) => Promise<void>;
  onTest?: () => Promise<{ ok: boolean; message?: string; latencyMs?: number }>;
}

export function ConfigForm({
  schema,
  initialConfig,
  configuredSecrets,
  onSave,
  onTest,
}: ConfigFormProps) {
  const [config, setConfig] = useState<Record<string, unknown>>(() => {
    const out: Record<string, unknown> = {};
    for (const field of schema) {
      if (field.secret) continue;
      out[field.key] = initialConfig[field.key] ?? field.defaultValue ?? '';
    }
    return out;
  });
  const [secrets, setSecrets] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [testing, setTesting] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setStatus(null);
    try {
      await onSave(config, secrets);
      setSecrets({});
      setStatus({ ok: true, text: 'Saved.' });
    } catch (err) {
      setStatus({ ok: false, text: err instanceof Error ? err.message : 'Failed to save' });
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async () => {
    if (!onTest) return;
    setTesting(true);
    setStatus(null);
    try {
      const res = await onTest();
      setStatus({
        ok: res.ok,
        text: res.ok
          ? `Ready${res.latencyMs ? ` (${res.latencyMs}ms)` : ''}${res.message ? ` · ${res.message}` : ''}`
          : res.message ?? 'Unavailable',
      });
    } catch (err) {
      setStatus({ ok: false, text: err instanceof Error ? err.message : 'Health check failed' });
    } finally {
      setTesting(false);
    }
  };

  if (schema.length === 0) {
    return (
      <div className="mt-3 flex items-center justify-between border-t border-[var(--gl-border)] pt-3">
        <span className="text-xs text-[var(--gl-fg-muted)]">No configuration required</span>
        {onTest && (
          <div className="flex items-center gap-2">
            {status && (
              <span
                className={`text-xs font-medium ${status.ok ? 'text-[var(--gl-success)]' : 'text-[var(--gl-danger)]'}`}
              >
                {status.text}
              </span>
            )}
            <Button
              variant="outline"
              size="xs"
              onClick={handleTest}
              disabled={testing}
              className="bg-[var(--gl-surface)] hover:bg-[var(--gl-surface-hover)]"
            >
              {testing && <Loader2 className="h-3 w-3 animate-spin" />}
              {testing ? 'Checking…' : 'Test'}
            </Button>
          </div>
        )}
      </div>
    );
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="mt-3.5 space-y-3 border-t border-[var(--gl-border)] pt-3.5"
    >
      {schema.map((field) => {
        const isSecret = field.secret || field.type === 'secret';
        const isAlreadyConfigured = isSecret && configuredSecrets.includes(field.key);

        return (
          <div key={field.key} className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-semibold text-[var(--gl-fg)]">
                {field.label}
                {field.required && <span className="ml-0.5 text-[var(--gl-danger)]">*</span>}
              </label>
              {isSecret && (
                <Badge variant={isAlreadyConfigured ? 'success' : 'neutral'}>
                  {isAlreadyConfigured ? (
                    <>
                      <CheckCircle2 className="h-3 w-3" />
                      Configured · Local-only
                    </>
                  ) : (
                    <>
                      <KeyRound className="h-3 w-3" />
                      Local-only
                    </>
                  )}
                </Badge>
              )}
            </div>

            {field.type === 'boolean' ? (
              <div className="flex items-center justify-between gap-2 rounded-xl bg-[var(--gl-surface)] px-3 py-2">
                <span className="text-xs text-[var(--gl-fg-secondary)]">
                  {field.helpText ?? 'Enabled'}
                </span>
                <GlSwitch
                  checked={Boolean(config[field.key])}
                  onCheckedChange={(checked) => setConfig({ ...config, [field.key]: checked })}
                  ariaLabel={field.label}
                />
              </div>
            ) : field.type === 'select' && field.options ? (
              <GlSelect
                value={String(config[field.key] ?? field.defaultValue ?? '')}
                onValueChange={(val) => setConfig({ ...config, [field.key]: val })}
                options={field.options}
                ariaLabel={field.label}
                size="md"
                className="bg-[var(--gl-surface)]"
              />
            ) : isSecret ? (
              <Input
                type="password"
                autoComplete="off"
                value={secrets[field.key] ?? ''}
                placeholder={
                  isAlreadyConfigured
                    ? '•••••••• (leave blank to keep saved key)'
                    : field.placeholder ?? ''
                }
                onChange={(e) => setSecrets({ ...secrets, [field.key]: e.target.value })}
                className="bg-[var(--gl-surface)]"
              />
            ) : (
              <Input
                type={field.type === 'number' ? 'number' : field.type === 'url' ? 'url' : 'text'}
                step={field.type === 'number' ? '0.1' : undefined}
                min={field.min}
                max={field.max}
                value={String(config[field.key] ?? '')}
                placeholder={field.placeholder ?? ''}
                onChange={(e) =>
                  setConfig({
                    ...config,
                    [field.key]: field.type === 'number' ? Number(e.target.value) : e.target.value,
                  })
                }
                className="bg-[var(--gl-surface)]"
              />
            )}

            {field.helpText && field.type !== 'boolean' && (
              <p className="m-0 text-[11px] text-[var(--gl-fg-muted)]">{field.helpText}</p>
            )}
          </div>
        );
      })}

      <div className="flex items-center justify-between gap-2 pt-1">
        <span
          className={`text-xs font-medium ${status?.ok ? 'text-[var(--gl-success)]' : 'text-[var(--gl-danger)]'}`}
        >
          {status?.text ?? ''}
        </span>
        <div className="flex items-center gap-2">
          {onTest && (
            <Button
              variant="outline"
              size="xs"
              onClick={handleTest}
              disabled={testing}
              className="bg-[var(--gl-surface)] hover:bg-[var(--gl-surface-hover)]"
            >
              {testing && <Loader2 className="h-3 w-3 animate-spin" />}
              {testing ? 'Testing…' : 'Test'}
            </Button>
          )}
          <Button type="submit" variant="primary" size="xs" disabled={saving}>
            {saving ? 'Saving…' : 'Save'}
          </Button>
        </div>
      </div>
    </form>
  );
}
