/**
 * Implementarea reala a `StudyApi`: cereri HTTP catre serverul W4A pornit local
 * (`npm run dev:api` + `npm run dev:worker`) si citirea robots.txt de pe site-urile studiate.
 *
 * Folosit de `src/study.ts`. Studiul trece prin aceleasi rute ca interfata, deci prin aceleasi
 * verificari (adrese sigure, robots.txt la descoperire, coada de joburi).
 */
import { connect } from 'node:net';
import { checkUrl } from '../safety/url-guard';
import { ROBOTS_USER_AGENT } from '../discovery/robots';
import type { StudyApi, StudyAuditView, StudyScanView } from './study';

/** Cum ne prezentam cand citim robots.txt (acelasi nume ca in regulile robots.txt). */
const STUDY_USER_AGENT = `${ROBOTS_USER_AGENT}-studiu/0.1 (audit de accesibilitate)`;
const ROBOTS_TIMEOUT_MS = 10_000;
const MAX_ROBOTS_BYTES = 512 * 1024;

/** Servicii DNS publice, mereu pornite: daca niciunul nu raspunde, nu avem internet. */
const ONLINE_HOSTS = ['one.one.one.one', 'dns.google'];
const ONLINE_TIMEOUT_MS = 5_000;

/** Doar deschide si inchide o conexiune (cauta domeniul, apoi portul 443); nu trimite date. */
function canConnect(host: string): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ host, port: 443 });
    const done = (ok: boolean) => {
      clearTimeout(timer);
      socket.destroy();
      resolve(ok);
    };
    const timer = setTimeout(() => done(false), ONLINE_TIMEOUT_MS);
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
  });
}

class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string | undefined,
    readonly existingId: string | undefined,
    message: string,
  ) {
    super(message);
  }
}

export function createHttpStudyApi(apiBase: string): StudyApi {
  async function call<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
    const response = await fetch(new URL(path, apiBase), {
      method,
      headers: body === undefined ? {} : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    const data = text ? (JSON.parse(text) as Record<string, unknown>) : {};
    if (!response.ok) {
      const error = (data.error ?? {}) as { code?: string; message?: string; existingId?: string };
      throw new ApiError(
        response.status,
        error.code,
        error.existingId,
        `${method} ${path}: ${response.status} ${error.message ?? ''}`.trim(),
      );
    }
    return data as T;
  }

  return {
    async isOnline() {
      return (await Promise.all(ONLINE_HOSTS.map(canConnect))).includes(true);
    },
    async ensureProject(name, baseUrl) {
      try {
        const project = await call<{ id: string }>('POST', '/api/v1/projects', { name, baseUrl });
        return project.id;
      } catch (err) {
        if (err instanceof ApiError && err.code === 'PROJECT_EXISTS' && err.existingId) {
          return err.existingId;
        }
        throw err;
      }
    },
    async startAudit(projectId, startUrl, maxPages) {
      const audit = await call<{ id: string }>('POST', `/api/v1/projects/${projectId}/audits`, {
        startUrl,
        maxPages,
        checks: { accessibility: true, layout: true },
      });
      return audit.id;
    },
    getAudit: (auditId) => call<StudyAuditView>('GET', `/api/v1/audits/${auditId}`),
    async selectPages(auditId, urls) {
      await call('POST', `/api/v1/audits/${auditId}/selection`, { urls });
    },
    async startScan(projectId, pageUrl) {
      const scan = await call<{ id: string }>('POST', `/api/v1/projects/${projectId}/scans`, {
        pageUrl,
        checks: { accessibility: true, layout: true },
      });
      return scan.id;
    },
    async checkPage(auditId, url) {
      try {
        const check = await call<{ exists: boolean; url?: string; code?: string }>(
          'POST',
          `/api/v1/audits/${auditId}/page-check`,
          { url },
        );
        return check.exists && check.url
          ? { ok: true, url: check.url }
          : { ok: false, reason: check.code ?? 'UNKNOWN' };
      } catch (err) {
        // 400: adresa nu e o pagina a site-ului auditat (ex. document, alt site)
        if (err instanceof ApiError && err.status === 400) {
          return { ok: false, reason: err.code ?? 'PAGE_NOT_IN_AUDIT' };
        }
        throw err;
      }
    },
    getScan: (scanId) => call<StudyScanView>('GET', `/api/v1/scans/${scanId}`),
    async getRotations(scanId) {
      try {
        const layout = await call<{ rotations: number }>('GET', `/api/v1/scans/${scanId}/layout`);
        return layout.rotations;
      } catch (err) {
        if (err instanceof ApiError && err.status === 404) return null;
        throw err;
      }
    },
    async fetchRobots(origin) {
      const url = `${origin}/robots.txt`;
      const check = await checkUrl(url);
      if (!check.ok) return 'error';
      try {
        const response = await fetch(url, {
          headers: { 'user-agent': STUDY_USER_AGENT },
          signal: AbortSignal.timeout(ROBOTS_TIMEOUT_MS),
        });
        // Lipsa (404 etc.) sau o pagina HTML in locul regulilor: totul e permis.
        if (response.status >= 400 && response.status < 500) return null;
        if (!response.ok) return 'error';
        if ((response.headers.get('content-type') ?? '').includes('text/html')) return null;
        const text = await response.text();
        return text.length > MAX_ROBOTS_BYTES ? 'error' : text;
      } catch {
        return 'error';
      }
    },
  };
}
