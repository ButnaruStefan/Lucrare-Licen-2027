/**
 * Studiul empiric: auditul automat al unei liste de site-uri (ex. universitatile din Romania).
 *
 * Folosit de `src/study.ts` (comanda `npm run studiu`). Logica sta aici, separat de HTTP, ca sa
 * poata fi testata cu un API simulat (`StudyApi`).
 *
 * Pentru fiecare site din lista:
 *   1. citeste robots.txt cu numele nostru; daca pagina de start e interzisa, site-ul e sarit;
 *   2. creeaza proiectul (sau il refoloseste, daca exista deja) si porneste un audit cu
 *      accesibilitate + aspect, cel mult `maxPages` pagini (pagina de start inclusa);
 *   3. alege paginile propuse automat si permise de robots.txt; fiecare (in afara paginii de
 *      start, deja deschisa) e verificata intai cu o cerere usoara, fara browser: o pagina care
 *      nu exista (404), cere autentificare sau duce pe alt site (ex. o facultate cu subdomeniul
 *      ei) e inlocuita cu urmatoarea pagina gasita, in aceeasi limba; motivul e pastrat
 *      (`skipped`), pentru analiza (ex. linkuri stricate in meniu);
 *   4. asteapta sa se termine scanarile; o scanare esuata dintr-o cauza trecatoare (timp
 *      depasit, eroare de retea, eroare 5xx a serverului) e reluata o singura data, dupa o pauza;
 *   5. salveaza starea dupa fiecare site (se poate relua).
 *
 * Daca a cazut internetul, studiul asteapta sa revina si reface ce a esuat intre timp. Un site
 * cu majoritatea paginilor esuate la navigare e notat 'failed', deci e refacut la reluare.
 *
 * Crawl-delay (pauza ceruta de site, in secunde) e respectat intre doua incarcari de pagina:
 * dupa descoperire asteptam pauza; daca site-ul cere o pauza mai mare decat cea a workerului,
 * auditul scaneaza doar pagina de start, iar restul paginilor sunt scanate pe rand, cu pauza.
 *
 * Etapa a doua (repetarile): fiecare pagina pe care scannerul a rotit continut care se schimba
 * singur (ex. un carusel) e scanata inca de `repeats` ori, ca sa vedem cat variaza rezultatul.
 */
import { dedupeKey, sameLanguage } from '../discovery/links';
import { NO_ROBOTS_RULES, parseRobots, type RobotsRules } from '../discovery/robots';

/** Un site din lista studiului. */
export interface StudySite {
  /** Codul din lista oficiala (ex. "U.01."). */
  code: string;
  name: string;
  url: string;
}

/** Ce stim despre o scanare a studiului. */
export interface StudyScan {
  scanId: string;
  pageUrl: string;
  status: 'completed' | 'failed';
  /** Cate rotiri de continut a facut verificarea aspectului (null = fara aspect). */
  rotations: number | null;
  /** Pentru repetari: scanarea originala. */
  repeatOf?: string;
  /** Pentru o scanare esuata: codul erorii (ex. NAVIGATION_TIMEOUT, HTTP_ERROR). */
  errorCode?: string;
  /** Pentru o reincercare: prima scanare, cea esuata, si codul ei de eroare. */
  retryOf?: { scanId: string; errorCode: string | null };
  /** Pus de mana in fisierul de stare: scanarea trebuie refacuta la reluare (date incomplete). */
  redo?: boolean;
}

export type SiteOutcome =
  | { status: 'done'; projectId: string; auditId: string; crawlDelay: number | null }
  | { status: 'skipped'; reason: string }
  | { status: 'failed'; reason: string };

/** O pagina propusa, dar nescanata: verificarea inainte de alegere a gasit o problema. */
export interface SkippedPage {
  url: string;
  /** Codul verificarii (ex. NOT_FOUND, OUTSIDE_SITE, HTTP_ERROR). */
  reason: string;
}

/** Rezultatul pentru un site, salvat in fisierul de stare. */
export type SiteResult = SiteOutcome & {
  code: string;
  url: string;
  finishedAt: string;
  scans: StudyScan[];
  skipped?: SkippedPage[];
};

export interface StudyState {
  sites: Record<string, SiteResult>;
  /** Repetarile facute, dupa id-ul scanarii originale. */
  repeats: Record<string, StudyScan[]>;
}

export const emptyState = (): StudyState => ({ sites: {}, repeats: {} });

/** Ce raspunde serverul nostru (doar campurile folosite de studiu). */
export interface StudyAuditView {
  status: string;
  errorMessage: string | null;
  pages: Array<{ scanId: string; pageUrl: string; status: string }>;
  discovery: {
    pages: Array<{ url: string; proposed: boolean; robotsBlocked: boolean }>;
  } | null;
}

export interface StudyScanView {
  status: string;
  errorCode?: string | null;
  httpStatus?: number | null;
}

/** API-ul W4A, vazut de studiu. Implementarea reala e in `http-api.ts`. */
export interface StudyApi {
  /** Daca avem internet (verificat pe servicii publice, nu pe site-urile studiate). */
  isOnline(): Promise<boolean>;
  /** Creeaza proiectul sau, daca exista deja pentru site, returneaza id-ul celui existent. */
  ensureProject(name: string, baseUrl: string): Promise<string>;
  startAudit(projectId: string, startUrl: string, maxPages: number): Promise<string>;
  getAudit(auditId: string): Promise<StudyAuditView>;
  selectPages(auditId: string, urls: string[]): Promise<void>;
  startScan(projectId: string, pageUrl: string): Promise<string>;
  getScan(scanId: string): Promise<StudyScanView>;
  /** Numarul de rotiri din verificarea aspectului; null daca nu exista. */
  getRotations(scanId: string): Promise<number | null>;
  /** Textul robots.txt: string, null = lipsa (404, pagina HTML), 'error' = nu s-a putut citi. */
  fetchRobots(origin: string): Promise<string | null | 'error'>;
  /**
   * Verificarea usoara a unei pagini inainte de alegere (ruta page-check): adresa finala, daca
   * exista si e pe site, altfel motivul.
   */
  checkPage(
    auditId: string,
    url: string,
  ): Promise<{ ok: true; url: string } | { ok: false; reason: string }>;
}

export interface StudyOptions {
  /** Cate pagini pe site, cu pagina de start. */
  maxPages: number;
  /** Cate repetari pentru paginile cu continut rotit. */
  repeats: number;
  /** Pauza workerului intre doua pagini (secunde): sub ea nu e nevoie de pauza in plus. */
  workerPauseSec: number;
  /** Pauza folosita daca robots.txt nu poate fi citit (prudenta). */
  unknownDelaySec: number;
  /** Cat asteptam, cel putin, o etapa (descoperire, scanari) inainte sa renuntam. */
  timeoutMs: number;
  pollMs: number;
  /** Cat de des verificam daca a revenit internetul. */
  offlinePollMs: number;
  sleep: (ms: number) => Promise<void>;
  now: () => number;
  log: (message: string) => void;
}

export const DEFAULT_STUDY_OPTIONS: Omit<StudyOptions, 'sleep' | 'now' | 'log'> = {
  maxPages: 6,
  repeats: 2,
  workerPauseSec: 1,
  unknownDelaySec: 10,
  timeoutMs: 20 * 60_000,
  pollMs: 3_000,
  offlinePollMs: 30_000,
};

/**
 * Cate rezerve verificam, cel mult, pe un site, pe langa paginile propuse: destul cat sa
 * inlocuim cateva pagini stricate, fara sa trimitem prea multe cereri.
 */
export const MAX_RESERVE_CHECKS = 10;

/** Cate verificari usoare facem, cel mult, pe un site: paginile propuse (fara start) + rezervele. */
export function maxChecksFor(maxPages: number): number {
  return Math.max(maxPages - 1, 0) + MAX_RESERVE_CHECKS;
}

/**
 * Cat asteptam scanarile unui audit, pentru fiecare pagina: pe site-urile cu pagini grele o
 * scanare dureaza in medie un minut si ajunge la doua, deci 20 de pagini trec de 20 de minute.
 */
export const SCAN_WAIT_PER_PAGE_MS = 3 * 60_000;

/**
 * Pauza inainte de reluarea unei scanari esuate (secunde; cel putin Crawl-delay): o problema
 * trecatoare a serverului (supraincarcare, repornire) are timp sa treaca.
 */
export const RETRY_PAUSE_SEC = 30;

/**
 * Daca o scanare esuata merita reluata: da pentru cauzele trecatoare (timp depasit, navigare
 * esuata, analiza esuata, coduri HTTP 408, 429 si 5xx, eroare fara cod); nu pentru adresele
 * refuzate de protectii (UNSAFE_URL) si nici pentru celelalte erori 4xx (ex. 404), care s-ar
 * repeta.
 */
export function isTransientFailure(scan: StudyScanView): boolean {
  switch (scan.errorCode) {
    case 'UNSAFE_URL':
      return false;
    case 'HTTP_ERROR': {
      const code = scan.httpStatus ?? 0;
      return code >= 500 || code === 408 || code === 429;
    }
    default:
      return true;
  }
}

/**
 * Daca nu avem internet, asteapta sa revina (oricat). Intoarce true daca a fost nevoie sa
 * astepte: ce tocmai a esuat a esuat, probabil, din cauza noastra si trebuie refacut.
 */
async function waitOnline(api: StudyApi, opts: StudyOptions): Promise<boolean> {
  if (await api.isOnline()) return false;
  opts.log('Fara internet: astept sa revina (Ctrl+C opreste studiul).');
  do await opts.sleep(opts.offlinePollMs);
  while (!(await api.isOnline()));
  opts.log('Internetul a revenit, continui.');
  return true;
}

/** Majoritatea paginilor nu s-au putut deschide deloc: auditul nu spune nimic despre site. */
function mostlyUnreachable(scans: StudyScan[]): boolean {
  const unreachable = scans.filter((s) => s.errorCode === 'NAVIGATION_FAILED').length;
  return unreachable > scans.length / 2;
}

class StudyTimeoutError extends Error {}

/** Cate citiri esuate la rand tolereaza asteptarea (ex. serverul W4A tocmai reporneste). */
const MAX_READ_ERRORS = 5;

/**
 * Asteapta pana cand `read` intoarce o valoare (nu undefined), cel mult `timeoutMs`.
 * O citire esuata (eroare de retea) e reincercata; dupa `MAX_READ_ERRORS` la rand, renuntam.
 */
async function waitFor<T>(
  read: () => Promise<T | undefined>,
  what: string,
  opts: StudyOptions,
): Promise<T> {
  const deadline = opts.now() + opts.timeoutMs;
  let errors = 0;
  for (;;) {
    let value: T | undefined;
    try {
      value = await read();
      errors = 0;
    } catch (err) {
      if (++errors >= MAX_READ_ERRORS) throw err;
    }
    if (value !== undefined) return value;
    if (opts.now() >= deadline) throw new StudyTimeoutError(`timp depasit: ${what}`);
    await opts.sleep(opts.pollMs);
  }
}

/** Asteapta terminarea unei scanari separate si citeste rotirile. */
async function waitScan(
  api: StudyApi,
  scanId: string,
  pageUrl: string,
  opts: StudyOptions,
): Promise<StudyScan> {
  const scan = await waitFor(
    async () => {
      const view = await api.getScan(scanId);
      return view.status === 'completed' || view.status === 'failed' ? view : undefined;
    },
    `scanarea ${pageUrl}`,
    opts,
  );
  if (scan.status === 'completed') {
    return { scanId, pageUrl, status: 'completed', rotations: await api.getRotations(scanId) };
  }
  return {
    scanId,
    pageUrl,
    status: 'failed',
    rotations: null,
    errorCode: scan.errorCode ?? 'UNKNOWN',
  };
}

/**
 * Scaneaza separat o pagina. Daca scanarea esueaza si intre timp a cazut internetul, asteapta
 * sa revina si o ia de la capat, dupa pauza.
 */
async function scanOnline(
  api: StudyApi,
  projectId: string,
  pageUrl: string,
  pauseMs: number,
  opts: StudyOptions,
): Promise<StudyScan> {
  for (;;) {
    await waitOnline(api, opts);
    try {
      const scanId = await api.startScan(projectId, pageUrl);
      const scan = await waitScan(api, scanId, pageUrl, opts);
      if (scan.status === 'completed' || !(await waitOnline(api, opts))) return scan;
    } catch (err) {
      if (!(await waitOnline(api, opts))) throw err;
    }
    await opts.sleep(pauseMs);
  }
}

/**
 * Reia, o singura data, scanarile esuate dintr-o cauza trecatoare (o reincercare esuata fiindca
 * a cazut internetul nu se numara). Reincercarea ia locul
 * scanarii esuate in lista (o pagina = o intrare), cu `retryOf` spre prima incercare.
 * O problema la reincercare (ex. serverul W4A nu raspunde) lasa scanarea esuata asa cum era.
 */
async function retryFailed(
  api: StudyApi,
  site: StudySite,
  projectId: string,
  scans: StudyScan[],
  pauseMs: number,
  opts: StudyOptions,
): Promise<void> {
  for (const [i, scan] of scans.entries()) {
    if (scan.status !== 'failed') continue;
    try {
      const view = await api.getScan(scan.scanId);
      const failed = { scanId: scan.scanId, errorCode: view.errorCode ?? null };
      scans[i] = { ...scan, errorCode: failed.errorCode ?? 'UNKNOWN' };
      if (!isTransientFailure(view)) {
        continue;
      }
      await opts.sleep(pauseMs);
      opts.log(`${site.code} reincerc: ${scan.pageUrl} (${failed.errorCode ?? 'fara cod'})`);
      const again = await scanOnline(api, projectId, scan.pageUrl, pauseMs, opts);
      scans[i] = { ...again, retryOf: failed };
    } catch (err) {
      opts.log(`${site.code} reincercare ${scan.pageUrl}: ${String(err)}`);
    }
  }
}

/** Regulile robots.txt si pauza de respectat pentru un site. */
async function readRobots(
  api: StudyApi,
  origin: string,
  opts: StudyOptions,
): Promise<{ rules: RobotsRules; delay: number | null }> {
  let text = await api.fetchRobots(origin);
  if (text === 'error' && (await waitOnline(api, opts))) text = await api.fetchRobots(origin);
  if (text === 'error') return { rules: NO_ROBOTS_RULES, delay: opts.unknownDelaySec };
  const rules = text === null ? NO_ROBOTS_RULES : parseRobots(text);
  return { rules, delay: rules.crawlDelay };
}

/** Auditul unui site. Nu arunca: orice problema devine un rezultat 'failed'. */
export async function runSite(
  api: StudyApi,
  site: StudySite,
  opts: StudyOptions,
): Promise<SiteResult> {
  const base = { code: site.code, url: site.url };
  const skipped: SkippedPage[] = [];
  const finish = (outcome: SiteOutcome, scans: StudyScan[] = []): SiteResult => ({
    ...outcome,
    ...base,
    finishedAt: new Date(opts.now()).toISOString(),
    scans,
    ...(skipped.length > 0 ? { skipped } : {}),
  });

  try {
    const start = new URL(site.url);
    const { rules, delay } = await readRobots(api, start.origin, opts);
    if (!rules.isAllowed(`${start.pathname}${start.search}`)) {
      return finish({ status: 'skipped', reason: 'robots.txt interzice pagina de start' });
    }
    const pauseMs = Math.max(delay ?? 0, 0) * 1000;
    const slow = (delay ?? 0) > opts.workerPauseSec;

    const projectId = await api.ensureProject(site.name, site.url);
    const auditId = await api.startAudit(projectId, site.url, opts.maxPages);
    opts.log(`${site.code} audit ${auditId}: descoperire`);

    const discovered = await waitFor(
      async () => {
        const audit = await api.getAudit(auditId);
        if (audit.status === 'failed') return audit;
        return audit.status === 'awaiting_selection' ? audit : undefined;
      },
      'descoperirea paginilor',
      opts,
    );
    if (discovered.status === 'failed' || !discovered.discovery) {
      return finish({
        status: 'failed',
        reason: discovered.errorMessage ?? 'descoperirea a esuat',
      });
    }

    const found = discovered.discovery.pages.filter((p) => !p.robotsBlocked);
    const proposed = found.filter((p) => p.proposed).map((p) => p.url);
    if (proposed.length === 0) {
      return finish({ status: 'failed', reason: 'nicio pagina propusa' });
    }
    // Rezervele: paginile gasite, dar nepropuse, in aceeasi limba ca pagina de start
    const [startPage, ...others] = proposed;
    const reserves = found
      .filter((p) => !p.proposed && sameLanguage(p.url, startPage!))
      .map((p) => p.url);

    // Verificarea usoara a paginilor, cu pauza intre cereri (descoperirea tocmai a incarcat
    // pagina de start). Pagina de start nu mai e verificata: tocmai a fost deschisa.
    const checkPauseMs = Math.max(delay ?? 0, opts.workerPauseSec) * 1000;
    const urls = [startPage!];
    const seen = new Set([dedupeKey(startPage!)]);
    const queue = [...others, ...reserves];
    const maxChecks = maxChecksFor(opts.maxPages);
    let checks = 0;
    while (urls.length < proposed.length && queue.length > 0 && checks < maxChecks) {
      const url = queue.shift()!;
      await opts.sleep(checkPauseMs);
      checks++;
      let check = await api.checkPage(auditId, url);
      if (
        !check.ok &&
        (check.reason === 'UNREACHABLE' || check.reason === 'TIMEOUT') &&
        (await waitOnline(api, opts))
      ) {
        check = await api.checkPage(auditId, url);
      }
      if (!check.ok) {
        skipped.push({ url, reason: check.reason });
        continue;
      }
      // O pagina redirectionata spre una deja aleasa nu se scaneaza de doua ori
      const key = dedupeKey(check.url);
      if (seen.has(key)) continue;
      seen.add(key);
      urls.push(check.url);
    }

    // Pauza ceruta de site inainte de scanari.
    if (pauseMs > 0) await opts.sleep(pauseMs);
    const rest = slow ? urls.slice(1) : [];
    await api.selectPages(auditId, slow ? urls.slice(0, 1) : urls);
    opts.log(`${site.code}: ${urls.length} pagini${slow ? `, cate una la ${delay} s` : ''}`);

    const done = await waitFor(
      async () => {
        const audit = await api.getAudit(auditId);
        return audit.status === 'completed' || audit.status === 'failed' ? audit : undefined;
      },
      'scanarea paginilor',
      { ...opts, timeoutMs: Math.max(opts.timeoutMs, urls.length * SCAN_WAIT_PER_PAGE_MS) },
    );
    const scans: StudyScan[] = [];
    for (const page of done.pages) {
      const status = page.status === 'completed' ? 'completed' : 'failed';
      const rotations = status === 'completed' ? await api.getRotations(page.scanId) : null;
      scans.push({ scanId: page.scanId, pageUrl: page.pageUrl, status, rotations });
    }

    // Site-urile cu pauza mare: restul paginilor, pe rand, cu pauza intre ele.
    for (const pageUrl of rest) {
      await opts.sleep(pauseMs);
      scans.push(await scanOnline(api, projectId, pageUrl, pauseMs, opts));
    }

    // Scanarile esuate dintr-o cauza trecatoare: inca o incercare, dupa pauza.
    const retryPauseMs = Math.max(delay ?? 0, RETRY_PAUSE_SEC) * 1000;
    await retryFailed(api, site, projectId, scans, retryPauseMs, opts);

    if (mostlyUnreachable(scans)) {
      const reason = 'majoritatea paginilor nu s-au putut deschide';
      return finish({ status: 'failed', reason }, scans);
    }
    return finish({ status: 'done', projectId, auditId, crawlDelay: delay }, scans);
  } catch (err) {
    return finish({ status: 'failed', reason: err instanceof Error ? err.message : String(err) });
  }
}

/**
 * Reface scanarile marcate `redo` in fisierul de stare. Cea noua ia locul celei vechi, notata in
 * `retryOf`; repetarile vechi ies din rezultate, fiindca se refera la scanarea inlocuita. Daca
 * noua scanare esueaza, ramane cea veche, cu tot cu marcaj.
 */
async function redoMarked(
  api: StudyApi,
  state: StudyState,
  opts: StudyOptions,
  save: (state: StudyState) => Promise<void>,
): Promise<void> {
  for (const site of Object.values(state.sites)) {
    if (site.status !== 'done') continue;
    const pauseMs = Math.max(site.crawlDelay ?? 0, opts.workerPauseSec) * 1000;
    for (const [i, scan] of site.scans.entries()) {
      if (!scan.redo) continue;
      await opts.sleep(pauseMs);
      try {
        const again = await scanOnline(api, site.projectId, scan.pageUrl, pauseMs, opts);
        opts.log(`${site.code} refacuta: ${scan.pageUrl} (${again.errorCode ?? 'ok'})`);
        if (again.status !== 'completed') continue;
        site.scans[i] = {
          ...again,
          retryOf: { scanId: scan.scanId, errorCode: scan.errorCode ?? null },
        };
        delete state.repeats[scan.scanId];
        await save(state);
      } catch (err) {
        opts.log(`${site.code} refacere ${scan.pageUrl}: ${String(err)}`);
      }
    }
  }
}

/**
 * Repetarile: fiecare pagina scanata cu succes si cu continut rotit (rotations > 0) e scanata
 * inca o data, pana la `repeats` ori. Pe acelasi site, scanarile sunt despartite de pauza
 * ceruta de site. Starea e actualizata (si salvata prin `save`) dupa fiecare scanare.
 */
export async function runRepeats(
  api: StudyApi,
  state: StudyState,
  opts: StudyOptions,
  save: (state: StudyState) => Promise<void>,
): Promise<void> {
  for (const site of Object.values(state.sites)) {
    if (site.status !== 'done') continue;
    const pauseMs = Math.max(site.crawlDelay ?? 0, opts.workerPauseSec) * 1000;
    for (const scan of site.scans) {
      if (scan.status !== 'completed' || !scan.rotations) continue;
      const repeats = (state.repeats[scan.scanId] ??= []);
      while (repeats.length < opts.repeats) {
        await opts.sleep(pauseMs);
        let result: StudyScan;
        try {
          result = await scanOnline(api, site.projectId, scan.pageUrl, pauseMs, opts);
        } catch (err) {
          opts.log(`${site.code} repetare ${scan.pageUrl}: ${String(err)}`);
          break;
        }
        repeats.push({ ...result, repeatOf: scan.scanId });
        opts.log(`${site.code} repetare ${repeats.length}/${opts.repeats}: ${scan.pageUrl}`);
        await save(state);
      }
    }
  }
}

/**
 * Dupa atatea site-uri noi esuate la rand, studiul se opreste: cel mai probabil nu mai raspunde
 * serverul W4A (la internet cazut asteapta), iar restul listei ar fi marcat degeaba ca esuat.
 */
export const MAX_FAILED_IN_ROW = 3;

/**
 * Studiul complet: site-urile netratate inca, apoi repetarile. Intoarce `stopped: true` daca s-a
 * oprit dupa MAX_FAILED_IN_ROW esecuri la rand (se numara doar site-urile care n-au mai esuat
 * inainte: un site care esueaza mereu, reincercat la reluare, nu opreste studiul).
 */
export async function runStudy(
  api: StudyApi,
  sites: StudySite[],
  state: StudyState,
  opts: StudyOptions,
  save: (state: StudyState) => Promise<void>,
): Promise<{ state: StudyState; stopped: boolean }> {
  let failedInRow = 0;
  for (const site of sites) {
    const previous = state.sites[site.code];
    if (previous && previous.status !== 'failed') continue;
    opts.log(`${site.code} ${site.url}`);
    await waitOnline(api, opts);
    let result = await runSite(api, site, opts);
    // Esuat fiindca a cazut internetul: il refacem dupa ce revine
    while (result.status === 'failed' && (await waitOnline(api, opts))) {
      opts.log(`${site.code}: refac site-ul`);
      result = await runSite(api, site, opts);
    }
    state.sites[site.code] = result;
    opts.log(
      `${site.code}: ${result.status}${'reason' in result ? ` (${result.reason})` : ''}, ${result.scans.length} scanari`,
    );
    await save(state);
    if (result.status !== 'failed') failedInRow = 0;
    else if (!previous) failedInRow++;
    if (failedInRow >= MAX_FAILED_IN_ROW) {
      opts.log(
        `Oprit: ${failedInRow} site-uri esuate la rand. Verifica internetul si serverul W4A, apoi reia comanda.`,
      );
      return { state, stopped: true };
    }
  }
  await redoMarked(api, state, opts, save);
  await runRepeats(api, state, opts, save);
  return { state, stopped: false };
}

/**
 * Citeste lista de site-uri dintr-un fisier JSON: [{ code, name, url }, ...].
 * Intrarile cu `"exclude": true` sunt sarite (ex. un server care ne refuza).
 */
export function parseSiteList(json: string): StudySite[] {
  const data: unknown = JSON.parse(json);
  if (!Array.isArray(data)) throw new Error('Lista trebuie sa fie un tablou JSON.');
  return data
    .filter((item) => !(item as { exclude?: boolean }).exclude)
    .map((item, i) => {
      const { code, name, url } = item as Partial<StudySite>;
      if (typeof code !== 'string' || typeof name !== 'string' || typeof url !== 'string') {
        throw new Error(`Intrarea ${i + 1} trebuie sa aiba code, name si url.`);
      }
      new URL(url); // arunca pentru o adresa invalida
      return { code, name, url };
    });
}
