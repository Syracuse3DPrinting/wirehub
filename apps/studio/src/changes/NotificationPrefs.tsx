/**
 * My account › Notifications: whether changes waiting for the person (and decisions on their own)
 * also reach them by email or at a personal URL (`specs/change-orders.md` §4). Kept in the person's
 * own preferences on the hub (`/api/me/prefs`), never in the browser alone.
 */
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState, type JSX } from 'react';
import { toast } from 'sonner';
import { Button, Checkbox, Field, Input, Section, Select } from '@wirehub/editor-react';

import { request } from '../persistence.browser.ts';

const KEYS = { email: 'changes.notify.email', url: 'changes.notify.url', format: 'changes.notify.format' } as const;

export function NotificationPrefs(): JSX.Element | null {
  const prefs = useQuery({ queryKey: ['studio', 'me', 'prefs', 'server'], queryFn: async () => { const out = await request<{ prefs: Record<string, unknown> }>('/api/me/prefs'); return out.ok ? out.value.prefs : undefined; }, retry: false });
  const [email, setEmail] = useState(false);
  const [url, setUrl] = useState('');
  const [format, setFormat] = useState('ntfy');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const p = prefs.data;
    if (p === undefined) return;
    setEmail(p[KEYS.email] === true);
    setUrl(typeof p[KEYS.url] === 'string' ? (p[KEYS.url] as string) : '');
    setFormat(typeof p[KEYS.format] === 'string' ? (p[KEYS.format] as string) : 'ntfy');
  }, [prefs.data]);
  if (prefs.data === undefined) return null;
  const save = async (): Promise<void> => {
    if (url.trim() !== '' && !/^https?:\/\//.test(url.trim())) { toast.error('The URL starts with http:// or https://.'); return; }
    setBusy(true);
    const out = await request('/api/me/prefs', { method: 'PUT', body: { [KEYS.email]: email ? true : null, [KEYS.url]: url.trim() === '' ? null : url.trim(), [KEYS.format]: url.trim() === '' ? null : format } });
    setBusy(false);
    if (out.ok) toast.success('Notifications saved.'); else toast.error(out.message, { description: out.hint });
  };
  return (
    <Section id="account-notifications" title="Notifications" summary={[email ? 'email' : '', url.trim() === '' ? '' : format].filter(Boolean).join(', ') || 'in the app only'} testId="notification-prefs">
      <form className="flex flex-col gap-2" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <Checkbox checked={email} onCheckedChange={(v) => setEmail(v === true)} label="Email me changes to review and decisions on mine" />
        <div className="grid grid-cols-[minmax(0,1fr)_8rem] gap-2">
          <Field label="Personal URL" hint="ntfy topic or webhook"><Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://ntfy.example.com/my-topic" /></Field>
          <Field label="Format"><Select value={format} onValueChange={setFormat} options={[{ value: 'ntfy', label: 'ntfy' }, { value: 'json', label: 'JSON' }, { value: 'slack', label: 'Slack' }]} /></Field>
        </div>
        <div><Button type="submit" size="xs" variant="primary" disabled={busy}>Save notifications</Button></div>
      </form>
    </Section>
  );
}
