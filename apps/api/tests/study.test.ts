/**
 * Teste pentru studiul empiric (`src/study/study.ts`), cu un API W4A simulat: fara server,
 * fara retea, fara asteptari reale (ceasul si pauzele sunt simulate).
 */
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_STUDY_OPTIONS,
  emptyState,
  isTransientFailure,
  maxChecksFor,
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
  /** Esecurile scanarilor, pe adresa, in ordinea incercarilor (ex. HTTP_ERROR:503). */
  failures?: Record<string, string[]>;
  /** Raspunsurile la „avem internet?”, in ordine; dupa ele, da. */
  online?: boolean[];
}

/** API simulat: descoperirea si scanarile se termina la a doua citire. */
function fakeApi(options: FakeOptions = {}) {
  const calls: string[] = [];
  const checked: string[] = [];
  const scans = new Map<
    string,
    { pageUrl: string; reads: number; errorCode?: string; httpStatus?: number }
  >();
  const failures = Object.fromEntries(
    Object.entries(options.failures ?? {}).map(([url, list]) => [url, [...list]]),
  );
  let selected: string[] = [];
  let auditReads = 0;
  let nextScan = 0;

  const newScan = (pageUrl: string) => {
    const id = `s${++nextScan}`;
    const [errorCode, httpStatus] = failures[pageUrl]?.shift()?.split(':') ?? [];
    scans.set(id, {
      pageUrl,
      reads: 0,
      ...(errorCode ? { errorCode } : {}),
      ...(httpStatus ? { httpStatus: Number(httpStatus) } : {}),
    });
    return id;
  };

  const online = [...(options.online ?? [])];
  const api: StudyApi = {
    async isOnline() {
      return online.shift() ?? true;
    },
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
      // Auditul terminat: scanarile lui sunt gata si la citirea separata
      for (const s of scans.values()) s.reads = Math.max(s.reads, 1);
      const pages = [...scans].map(([scanId, s]) => ({
        scanId,
        pageUrl: s.pageUrl,
        status: s.errorCode ? 'failed' : 'completed',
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
      if (scan.reads < 2) return { status: 'running' };
      if (!scan.errorCode) return { status: 'completed' };
      return { status: 'failed', errorCode: scan.errorCode, httpStatus: scan.httpStatus ?? null };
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

describe('maxChecksFor', () => {
  it('verifica paginile propuse (fara start) si inca cel mult 10 rezerve', async () => {
    expect(maxChecksFor(6)).toBe(15);
    expect(maxChecksFor(20)).toBe(29);
    // Toate paginile stricate: se opreste dupa 2 propuse + 10 rezerve
    const extra = Array.from({ length: 20 }, (_, i) => `https://uni.ro/r${i}`);
    const checks = Object.fromEntries(
      ['https://uni.ro/a', 'https://uni.ro/b', 'https://uni.ro/extra', ...extra].map((u) => [
        u,
        'NOT_FOUND',
      ]),
    );
    const { api, checked } = fakeApi({ checks, extra });
    const { opts } = testOptions();
    const result = await runSite(api, SITE, { ...opts, maxPages: 3 });
    expect(checked).toHaveLength(maxChecksFor(3));
    expect(result.scans.map((s) => s.pageUrl)).toEqual(['https://uni.ro/']);
  });
});

describe('runSite: reincercarea scanarilor esuate', () => {
  it('o scanare esuata trecator (timp depasit, 503) e reluata o data, dupa pauza', async () => {
    const { api, calls } = fakeApi({
      failures: {
        'https://uni.ro/a': ['NAVIGATION_TIMEOUT'],
        'https://uni.ro/b': ['HTTP_ERROR:503'],
      },
    });
    const { opts, sleeps } = testOptions();
    const result = await runSite(api, SITE, opts);
    expect(calls.slice(-2)).toEqual(['scan https://uni.ro/a', 'scan https://uni.ro/b']);
    expect(sleeps.filter((ms) => ms === 30_000)).toHaveLength(2);
    // O pagina = o intrare: reincercarea ia locul scanarii esuate si o pastreaza in retryOf
    expect(result.scans.map((s) => [s.pageUrl, s.status])).toEqual([
      ['https://uni.ro/', 'completed'],
      ['https://uni.ro/a', 'completed'],
      ['https://uni.ro/b', 'completed'],
    ]);
    expect(result.scans[1]!.retryOf).toEqual({ scanId: 's2', errorCode: 'NAVIGATION_TIMEOUT' });
    expect(result.scans[2]!.retryOf).toEqual({ scanId: 's3', errorCode: 'HTTP_ERROR' });
  });

  it('o pagina care esueaza si a doua oara ramane esuata; nu se mai reia', async () => {
    const { api, calls } = fakeApi({
      failures: { 'https://uni.ro/a': ['NAVIGATION_FAILED', 'NAVIGATION_FAILED'] },
    });
    const result = await runSite(api, SITE, testOptions().opts);
    expect(calls.filter((c) => c === 'scan https://uni.ro/a')).toHaveLength(1);
    expect(result.scans[1]).toMatchObject({
      status: 'failed',
      errorCode: 'NAVIGATION_FAILED',
      retryOf: { scanId: 's2', errorCode: 'NAVIGATION_FAILED' },
    });
  });

  it('nu reia erorile care s-ar repeta: 404 si adresele refuzate de protectii', async () => {
    const { api, calls } = fakeApi({
      failures: { 'https://uni.ro/a': ['HTTP_ERROR:404'], 'https://uni.ro/b': ['UNSAFE_URL'] },
    });
    const result = await runSite(api, SITE, testOptions().opts);
    expect(calls.some((c) => c.startsWith('scan '))).toBe(false);
    expect(result.scans.map((s) => s.errorCode)).toEqual([undefined, 'HTTP_ERROR', 'UNSAFE_URL']);
    expect(result.scans.every((s) => s.retryOf === undefined)).toBe(true);
  });

  it('cu Crawl-delay mai mare, pauza dinaintea reincercarii e cea ceruta de site', async () => {
    const { api } = fakeApi({
      robots: 'User-agent: *\nCrawl-delay: 45',
      failures: { 'https://uni.ro/b': ['ANALYSIS_FAILED'] },
    });
    const { opts, sleeps } = testOptions();
    const result = await runSite(api, SITE, opts);
    expect(result.scans[2]).toMatchObject({ status: 'completed', retryOf: { scanId: 's3' } });
    // Pauza dinaintea reincercarii e Crawl-delay (45 s), nu pauza implicita de 30 s
    expect(sleeps).toContain(45_000);
    expect(sleeps).not.toContain(30_000);
  });
});

describe('runSite: limita de timp a scanarilor', () => {
  /** Auditul cu 20 de pagini se termina abia dupa `minutes` minute de la alegerea paginilor. */
  async function auditLasting(minutes: number) {
    const extra = Array.from({ length: 17 }, (_, i) => `https://uni.ro/p${i}`);
    const { api } = fakeApi({ extra });
    const { opts } = testOptions();
    const getAudit = api.getAudit.bind(api);
    const selectPages = api.selectPages.bind(api);
    let selectedAt: number | null = null;
    api.selectPages = async (...args) => {
      selectedAt = opts.now();
      return selectPages(...args);
    };
    api.getAudit = async (id) => {
      const audit = await getAudit(id);
      for (const page of audit.discovery?.pages ?? [])
        if (!page.robotsBlocked) page.proposed = true;
      const running = selectedAt !== null && opts.now() < selectedAt + minutes * 60_000;
      return running ? { ...audit, status: 'scanning' } : audit;
    };
    return runSite(api, SITE, { ...opts, maxPages: 22 });
  }

  it('creste cu numarul de pagini: 22 de pagini grele nu depasesc limita in 25 de minute', async () => {
    const result = await auditLasting(25);
    expect(result.status).toBe('done');
    expect(result.scans).toHaveLength(22);
  });

  it('un audit blocat e abandonat pana la urma', async () => {
    const result = await auditLasting(24 * 60);
    expect(result).toMatchObject({ status: 'failed', reason: 'timp depasit: scanarea paginilor' });
  });
});

describe('internetul cazut', () => {
  it('asteapta sa revina inainte de un site, fara sa ceara nimic intre timp', async () => {
    const { api, calls } = fakeApi({ online: [false, false, false] });
    const { opts, sleeps } = testOptions();
    const { state } = await runStudy(api, [SITE], emptyState(), opts, async () => {});
    expect(sleeps.slice(0, 3)).toEqual([30_000, 30_000, 30_000]);
    expect(calls.filter((c) => c === 'project')).toHaveLength(1);
    expect(state.sites['U.01.']).toMatchObject({ status: 'done' });
  });

  it('un site esuat fiindca a cazut internetul e refacut si nu opreste studiul', async () => {
    const { api } = fakeApi({ online: [true, false] });
    const startAudit = api.startAudit.bind(api);
    let attempts = 0;
    api.startAudit = async (...args) => {
      if (++attempts === 1) throw new Error('400 Domeniul nu a putut fi gasit');
      return startAudit(...args);
    };
    const { opts } = testOptions();
    const { state, stopped } = await runStudy(api, [SITE], emptyState(), opts, async () => {});
    expect(attempts).toBe(2);
    expect(stopped).toBe(false);
    expect(state.sites['U.01.']).toMatchObject({ status: 'done' });
  });

  it('o reincercare esuata cat timp nu era internet nu se numara', async () => {
    const { api, calls } = fakeApi({
      failures: { 'https://uni.ro/a': ['NAVIGATION_FAILED', 'NAVIGATION_FAILED'] },
      // inaintea reincercarii da; dupa esec nu, apoi revine
      online: [true, false],
    });
    const result = await runSite(api, SITE, testOptions().opts);
    expect(calls.filter((c) => c === 'scan https://uni.ro/a')).toHaveLength(2);
    expect(result.scans[1]).toMatchObject({ status: 'completed', retryOf: { scanId: 's2' } });
  });

  it('o pagina verificata cat timp nu era internet e verificata din nou, nu inlocuita', async () => {
    const { api } = fakeApi({ online: [false] });
    const checkPage = api.checkPage.bind(api);
    let first = true;
    api.checkPage = async (...args) => {
      if (!first) return checkPage(...args);
      first = false;
      return { ok: false, reason: 'UNREACHABLE' };
    };
    const result = await runSite(api, SITE, testOptions().opts);
    expect(result.scans.map((s) => s.pageUrl)).toEqual(PAGES);
    expect(result.skipped).toBeUndefined();
  });

  it('majoritatea paginilor nedeschise: site esuat, refacut la reluare', async () => {
    const twice = ['NAVIGATION_FAILED', 'NAVIGATION_FAILED'];
    const { api } = fakeApi({
      failures: { 'https://uni.ro/a': [...twice], 'https://uni.ro/b': [...twice] },
    });
    const { opts } = testOptions();
    const { state } = await runStudy(api, [SITE], emptyState(), opts, async () => {});
    expect(state.sites['U.01.']).toMatchObject({ status: 'failed' });
    expect(state.sites['U.01.']!.scans).toHaveLength(3);
    const again = await runStudy(fakeApi().api, [SITE], state, opts, async () => {});
    expect(again.state.sites['U.01.']).toMatchObject({ status: 'done' });
  });
});

describe('isTransientFailure', () => {
  it('da pentru timp depasit, navigare esuata, 408, 429, 5xx si erori fara cod', () => {
    expect(isTransientFailure({ status: 'failed', errorCode: 'NAVIGATION_TIMEOUT' })).toBe(true);
    expect(isTransientFailure({ status: 'failed', errorCode: 'NAVIGATION_FAILED' })).toBe(true);
    expect(isTransientFailure({ status: 'failed', errorCode: 'ANALYSIS_FAILED' })).toBe(true);
    expect(isTransientFailure({ status: 'failed', errorCode: null })).toBe(true);
    for (const httpStatus of [408, 429, 500, 502, 503]) {
      expect(isTransientFailure({ status: 'failed', errorCode: 'HTTP_ERROR', httpStatus })).toBe(
        true,
      );
    }
  });

  it('nu pentru 404, 403, 410 si UNSAFE_URL', () => {
    expect(isTransientFailure({ status: 'failed', errorCode: 'UNSAFE_URL' })).toBe(false);
    for (const httpStatus of [403, 404, 410]) {
      expect(isTransientFailure({ status: 'failed', errorCode: 'HTTP_ERROR', httpStatus })).toBe(
        false,
      );
    }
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

describe('scanarile marcate pentru refacere', () => {
  async function markedState(failures?: Record<string, string[]>) {
    const rotations = { 'https://uni.ro/a': 2 };
    const { api, calls } = fakeApi({ rotations });
    const { opts } = testOptions();
    const { state } = await runStudy(api, [SITE], emptyState(), opts, async () => {});
    const old = state.sites['U.01.']!.scans[1]!;
    old.redo = true;
    calls.length = 0;
    if (failures) {
      const getScan = api.getScan.bind(api);
      api.getScan = async (id) => {
        await getScan(id);
        return { status: 'failed', errorCode: 'SCAN_TIMEOUT' };
      };
    }
    await runStudy(api, [SITE], state, opts, async () => {});
    return { state, old, calls };
  }

  it('reface doar pagina marcata si repetarile ei', async () => {
    const { state, old, calls } = await markedState();
    const fresh = state.sites['U.01.']!.scans[1]!;
    expect(fresh).toMatchObject({ status: 'completed', retryOf: { scanId: old.scanId } });
    expect(fresh.redo).toBeUndefined();
    expect(calls).toEqual(Array(3).fill('scan https://uni.ro/a'));
    expect(Object.keys(state.repeats)).toEqual([fresh.scanId]);
    expect(state.repeats[fresh.scanId]).toHaveLength(2);
  });

  it('daca refacerea esueaza, ramane scanarea veche, tot marcata', async () => {
    const { state, old } = await markedState({});
    expect(state.sites['U.01.']!.scans[1]).toEqual(old);
    expect(old.redo).toBe(true);
    expect(state.repeats[old.scanId]).toHaveLength(2);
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
