/**
 * Personal notifications of change control (`specs/change-orders.md` §4): each person chooses in
 * their own preferences whether a change waiting for them, or a decision on their own change, also
 * reaches them by email (the hub's SMTP, when configured) or at a personal URL (the monitoring
 * notifier's sender, `notify.ts`: json, ntfy or slack). Sending never fails the request: a problem
 * is logged and dropped.
 */

import type { WorkbenchDeps } from '../api.ts';
import { createNotifier, notifyFormatOf } from '../notify.ts';
import { runtimeEnv } from '../runtime-settings.ts';
import { guardedPost, targetProblem, webhookAllowPrivate } from '../webhooks/target-guard.ts';
import type { Person } from './types.ts';

export const NOTIFY_PREFS = { email: 'changes.notify.email', url: 'changes.notify.url', format: 'changes.notify.format' } as const;

export interface PersonalMessage {
  title: string;
  message: string;
  /** a path in the app (`/changes/CO-00001`) */
  link: string;
}

const keyOf = (p: Person): string => (p.email !== undefined ? `email:${p.email.toLowerCase()}` : `local:${p.name}`);

/** Send `message` to each person by the channels they chose. Never throws; never waits on a slow receiver for long. */
export async function notifyPeople(deps: WorkbenchDeps, people: readonly Person[], message: PersonalMessage, log: (line: string) => void = (line) => console.log(line)): Promise<void> {
  if (deps.userPrefs === undefined || people.length === 0) return;
  const env = runtimeEnv(deps);
  const base = (env.WIREHUB_PUBLIC_URL ?? '').replace(/\/+$/, '');
  const link = `${base}${message.link}`;
  const seen = new Set<string>();
  for (const person of people) {
    const key = keyOf(person);
    if (seen.has(key)) continue;
    seen.add(key);
    try {
      const prefs = await deps.userPrefs.get(key);
      const url = prefs[NOTIFY_PREFS.url];
      if (typeof url === 'string' && url.trim() !== '') {
        let target: URL | undefined;
        try { target = new URL(url.trim()); } catch { target = undefined; }
        const problem = target === undefined ? 'not a URL' : targetProblem(target, webhookAllowPrivate(env));
        if (problem !== undefined) log(`[changes] ${person.name}'s notification URL is not used: ${problem}`);
        else {
          const format = notifyFormatOf(typeof prefs[NOTIFY_PREFS.format] === 'string' ? (prefs[NOTIFY_PREFS.format] as string) : undefined);
          // the webhook deliveries' guarded POST: no redirects, private addresses only when the hub allows them
          const allowPrivate = webhookAllowPrivate(env);
          const send = (async (input: string | URL, init?: RequestInit) => {
            const res = await guardedPost(String(input), { headers: (init?.headers ?? {}) as Record<string, string>, body: String(init?.body ?? ''), signal: init?.signal ?? AbortSignal.timeout(5000), allowPrivate });
            return { ok: res.status >= 200 && res.status < 300, status: res.status } as Response;
          }) as typeof fetch;
          await createNotifier({ url: target!.toString(), format, log, fetch: send }).notify({ event: 'change', severity: 'default', title: message.title, message: `${message.message}\n${link}`, data: { link } });
        }
      }
      if (prefs[NOTIFY_PREFS.email] === true && person.email !== undefined) {
        // loaded on use: the sign-in configuration resolves a file path at import, which the browser-path build cannot
        const { smtpConfigFromEnv } = await import('../auth/config.ts');
        const smtp = smtpConfigFromEnv(env);
        if (smtp === undefined) log('[changes] email notifications are on, but the hub has no SMTP server');
        else {
          const esc = (t: string): string => t.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
          const { smtpTransport } = await import('../auth/mailer.ts');
          await smtpTransport(smtp).sendMail({
            from: smtp.from, to: person.email, subject: message.title,
            text: `${message.message}\n\n${link}\n`,
            html: `<p>${esc(message.message)}</p><p><a href="${esc(link)}">Open it</a></p>`,
          });
        }
      }
    } catch (error) {
      log(`[changes] notification to ${person.name} not sent: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}
