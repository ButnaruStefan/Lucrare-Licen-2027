/**
 * Teste pentru studiul empiric (`src/study/study.ts`), cu un API W4A simulat: fara server,
 * fara retea, fara asteptari reale (ceasul si pauzele sunt simulate).
 */
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_STUDY_OPTIONS,
  emptyState,
  parseSiteList,
  runSite,
  runStudy,
  type StudyApi,
  type StudyAuditView,
  type StudyOptions,
} from '../src/study/study';

const SITE = { code: 'U.01.', name: 'Universitatea de test', url: 'https://uni.ro/' };
const PAGES = ['https://uni.ro/', 'https://uni.ro/a', 'https://uni.ro/b'];

interface FakeOptions {
  robots?: string | null | 'error';
  /** Rezultatul verificarii usoare, pe adresa (implicit: pagina exista). */
  checks?: Record<string, string>;
  /** Paginile gasite in plus, nepropuse (rezervele). */
  extra?: string[];
  /** Rotirile pentru fiecare pagina (implicit 0). */
  rotations?: Record<string, number>;
  discoveryFails?: boolean;
}

/** API simulat: descoperirea si scanarile se termina la a doua citire. */
function fakeApi(options: FakeOptions = {}) {
  const calls: string[] = [];
  const checked: string[] = [];
  const scans = new Map<string, { pageUrl: string; reads: number }>();
  let selected: string[] = [];
  let auditReads = 0;
  let nextScan = 0;

  const newScan = (pageUrl: string) => {
    const id = `s${++nextScan}`;
    scans.set(id, { pageUrl, reads: 0 });
    return id;
  };

  const api: StudyApi = {
    async ensureProject() {
      calls.push('project');
      return 'p1';
    },
    async startAudit(_p, startUrl, maxPages) {
      calls.push(`audit ${startUrl} ${maxPages}`);
      return 'a1';
    },
    async getAudit(): Promise<StudyAuditView> {
      auditReads += 1;
      if (selected.length === 0) {
        if (auditReads < 2) {
          return { status: 'discovering', errorMessage: null, pages: [], discovery: null };
        }
        if (options.discoveryFails) {
          return {
            status: 'failed',
            errorMessage: 'pagina nu raspunde',
            pages: [],
            discovery: null,
          };
        }
        return {
          status: 'awaiting_selection',
          errorMessage: null,
          pages: [],
          discovery: {
            pages: [
              ...PAGES.map((url) => ({ url, proposed: true, robotsBlocked: false })),
              { url: 'https://uni.ro/extra', proposed: false, robotsBlocked: false },
              { url: 'https://uni.ro/en/', proposed: false, robotsBlocked: false },
              ...(options.extra ?? []).map((url) => ({
                url,
                proposed: false,
                robotsBlocked: false,
              })),
              { url: 'https://uni.ro/admin', proposed: true, robotsBlocked: true },
            ],
          },
        };
      }
      const pages = [...scans].map(([scanId, s]) => ({
        scanId,
        pageUrl: s.pageUrl,
        status: 'completed',
      }));
      return { status: 'completed', errorMessage: null, pages, discovery: null };
    },
    async selectPages(_a, urls) {
      calls.push(`select ${urls.length}`);
      selected = urls;
      urls.forEach(newScan);
    },
    async startScan(_p, pageUrl) {
      calls.push(`scan ${pageUrl}`);
      return newScan(pageUrl);
    },
    async getScan(scanId) {
      const scan = scans.get(scanId)!;
      scan.reads += 1;
      return { status: scan.reads < 2 ? 'running' : 'completed' };
    },
    async getRotations(scanId) {
      return options.rotations?.[scans.get(scanId)!.pageUrl] ?? 0;
    },
    async fetchRobots() {
      return options.robots === undefined ? null : options.robots;
    },
    async checkPage(_a, url) {
      checked.push(url);
      const reason = options.checks?.[url];
      if (reason === undefined) return { ok: true, url };
      // "->adresa": pagina redirectionata
      if (reason.startsWith('->')) return { ok: true, url: reason.slice(2) };
      return { ok: false, reason };
    },
  };
  return { api, calls, checked };
}

function testOptions() {
  const sleeps: number[] = [];
  let clock = 0;
  const opts: StudyOptions = {
    ...DEFAULT_STUDY_OPTIONS,
    pollMs: 1000,
    sleep: async (ms) => {
      sleeps.push(ms);
      clock += ms;
    },
    now: () => clock,
    log: () => {},
  };
  return { opts, sleeps };
}

describe('runSite', () => {
  it('alege doar paginile propuse si permise, toate in acelasi audit', async () => {
    const { api, calls } = fakeApi();
    const { opts } = testOptions();
    const result = await runSite(api, SITE, opts);
    expect(result.status).toBe('done');
    expect(calls).toEqual(['project', 'audit https://uni.ro/ 6', 'select 3']);
    expect(result.scans.map((s) => s.pageUrl)).toEqual(PAGES);
  });

  it('sare site-ul daca robots.txt interzice pagina de start', async () => {
    const { api, calls } = fakeApi({ robots: 'User-agent: *\nDisallow: /' });
    const result = await runSite(api, SITE, testOptions().opts);
    expect(result).toMatchObject({ status: 'skipped' });
    expect(calls).toEqual([]);
  });

  it('cu Crawl-delay mare: auditul scaneaza pagina de start, restul pe rand, cu pauza', async () => {
    const { api, calls } = fakeApi({ robots: 'Crawl-delay: 20\nUser-agent: *\nDisallow:' });
    const { opts, sleeps } = testOptions();
    const result = await runSite(api, SITE, opts);
    expect(result).toMatchObject({ status: 'done', crawlDelay: 20 });
    expect(calls).toEqual([
      'project',
      'audit https://uni.ro/ 6',
      'select 1',
      'scan https://uni.ro/a',
      'scan https://uni.ro/b',
    ]);
    // Pauza inaintea fiecarei verificari usoare (2), inaintea scanarilor (1) si inaintea
    // fiecarei pagini scanate separat (2): fiecare e o cerere catre site
    expect(sleeps.filter((ms) => ms === 20_000)).toHaveLength(5);
    expect(result.scans.map((s) => s.pageUrl)).toEqual(PAGES);
  });

  it('daca robots.txt nu poate fi citit, foloseste pauza de prudenta', async () => {
    const { api } = fakeApi({ robots: 'error' });
    const result = await runSite(api, SITE, testOptions().opts);
    expect(result).toMatchObject({
      status: 'done',
      crawlDelay: DEFAULT_STUDY_OPTIONS.unknownDelaySec,
    });
  });

  it('descoperirea esuata devine un rezultat esuat, fara exceptie', async () => {
    const { api } = fakeApi({ discoveryFails: true });
    const result = await runSite(api, SITE, testOptions().opts);
    expect(result).toMatchObject({ status: 'failed', reason: 'pagina nu raspunde' });
  });
});

describe('runSite: verificarea paginilor inainte de alegere', () => {
  it('pagina de start nu e verificata; celelalte propuse da, cu pauza intre cereri', async () => {
    const { api, checked } = fakeApi();
    const { opts, sleeps } = testOptions();
    await runSite(api, SITE, opts);
    expect(checked).toEqual(['https://uni.ro/a', 'https://uni.ro/b']);
    expect(sleeps.filter((ms) => ms === 1000).length).toBeGreaterThanOrEqual(2);
  });

  it('o pagina 404 sau care duce pe alt site e inlocuita cu o rezerva in aceeasi limba', async () => {
    const { api, calls, checked } = fakeApi({
      checks: { 'https://uni.ro/a': 'NOT_FOUND', 'https://uni.ro/b': 'OUTSIDE_SITE' },
      extra: ['https://uni.ro/c'],
    });
    const result = await runSite(api, SITE, testOptions().opts);
    // /en/ nu e rezerva (alta limba), /admin e interzisa de robots.txt
    expect(checked).toEqual([
      'https://uni.ro/a',
      'https://uni.ro/b',
      'https://uni.ro/extra',
      'https://uni.ro/c',
    ]);
    expect(calls).toContain('select 3');
    expect(result.scans.map((s) => s.pageUrl)).toEqual([
      'https://uni.ro/',
      'https://uni.ro/extra',
      'https://uni.ro/c',
    ]);
    expect(result.skipped).toEqual([
      { url: 'https://uni.ro/a', reason: 'NOT_FOUND' },
      { url: 'https://uni.ro/b', reason: 'OUTSIDE_SITE' },
    ]);
  });

  it('o pagina redirectionata spre una deja aleasa nu e scanata de doua ori', async () => {
    const { api, calls } = fakeApi({ checks: { 'https://uni.ro/b': '->https://uni.ro/a/' } });
    const result = await runSite(api, SITE, testOptions().opts);
    expect(calls).toContain('select 3');
    expect(result.scans.map((s) => s.pageUrl)).toEqual([
      'https://uni.ro/',
      'https://uni.ro/a',
      'https://uni.ro/extra',
    ]);
  });
});

describe('runStudy', () => {
  it('o citire esuata (serverul reporneste) e reincercata, nu opreste site-ul', async () => {
    const { api } = fakeApi();
    const getAudit = api.getAudit.bind(api);
    let failures = 2;
    api.getAudit = async (id) => {
      if (failures-- > 0) throw new Error('fetch failed');
      return getAudit(id);
    };
    const result = await runSite(api, SITE, testOptions().opts);
    expect(result.status).toBe('done');
  });

  it('repeta de 2 ori doar paginile cu continut rotit si salveaza dupa fiecare pas', async () => {
    const { api, calls } = fakeApi({ rotations: { 'https://uni.ro/a': 3 } });
    let saves = 0;
    const { state } = await runStudy(api, [SITE], emptyState(), testOptions().opts, async () => {
      saves += 1;
    });
    const original = state.sites['U.01.']!.scans.find((s) => s.pageUrl === 'https://uni.ro/a')!;
    const repeats = state.repeats[original.scanId] ?? [];
    expect(Object.keys(state.repeats)).toEqual([original.scanId]);
    expect(repeats).toHaveLength(2);
    expect(repeats[0]).toMatchObject({
      repeatOf: original.scanId,
      rotations: 3,
    });
    expect(calls.filter((c) => c.startsWith('scan'))).toEqual([
      'scan https://uni.ro/a',
      'scan https://uni.ro/a',
    ]);
    expect(saves).toBe(3); // site-ul + cele doua repetari
  });

  it('la reluare sare site-urile terminate si repetarile facute deja', async () => {
    const { api, calls } = fakeApi({ rotations: { 'https://uni.ro/a': 3 } });
    const { opts } = testOptions();
    const { state } = await runStudy(api, [SITE], emptyState(), opts, async () => {});
    calls.length = 0;
    await runStudy(api, [SITE], state, opts, async () => {});
    expect(calls).toEqual([]);
  });

  it('se opreste dupa 3 site-uri noi esuate la rand (ex. a cazut internetul)', async () => {
    const { api, calls } = fakeApi();
    api.ensureProject = async () => {
      throw new Error('fetch failed');
    };
    const sites = ['U.01.', 'U.02.', 'U.03.', 'U.04.'].map((code) => ({ ...SITE, code }));
    const { state, stopped } = await runStudy(
      api,
      sites,
      emptyState(),
      testOptions().opts,
      async () => {},
    );
    expect(stopped).toBe(true);
    expect(Object.keys(state.sites)).toEqual(['U.01.', 'U.02.', 'U.03.']);
    // La reluare, site-urile esuate inainte sunt reincercate, dar nu mai opresc studiul
    const again = await runStudy(api, sites, state, testOptions().opts, async () => {});
    expect(again.stopped).toBe(false);
    expect(Object.keys(again.state.sites)).toHaveLength(4);
    expect(calls).toEqual([]);
  });
});

describe('parseSiteList', () => {
  it('citeste lista si sare intrarile excluse', () => {
    const json = JSON.stringify([
      SITE,
      { code: 'U.18.', name: 'Exclusa', url: 'https://x.ro/', exclude: true },
    ]);
    expect(parseSiteList(json)).toEqual([SITE]);
  });

  it('respinge o intrare fara adresa', () => {
    expect(() => parseSiteList('[{"code":"U.01.","name":"X"}]')).toThrow(/code, name si url/);
  });
});
