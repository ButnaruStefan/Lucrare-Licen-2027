/**
 * Scanarea unei pagini: deschide pagina intr-un browser real (Playwright) si ruleaza axe-core.
 *
 * Deschiderea sigura a paginii e separata in `openGuardedPage`, folosita si de descoperirea
 * paginilor unui audit (`discovery/discover.ts`). Pasii ei:
 *   1. creeaza un "context" de browser nou si izolat (fara cookie-uri sau date de la alte scanari);
 *   2. intercepteaza FIECARE cerere a paginii si o lasa sa treaca doar daca paznicul adreselor
 *      o accepta (protectie SSRF). Redirectionarile sunt urmate de noi, pas cu pas, ca fiecare
 *      adresa noua sa fie verificata (browserul, lasat singur, le-ar urma fara verificare).
 *      La fel si redirectionarea scrisa in HTML (`<meta http-equiv="refresh">`);
 *   3. incarca pagina cu limita de timp, asteapta sa se stabilizeze si sa dispara ecranul de
 *      incarcare pus de unele site-uri peste toata pagina (cel mult LOADER_WAIT_MS);
 *   4. ofera pagina incarcata functiei primite. Scannerul ruleaza ce a cerut utilizatorul:
 *      - accesibilitatea: axe-core cu etichetele profilului ales (ex. WCAG 2.2 AA), apoi
 *        parcurge pagina ecran cu ecran pentru captura hartii problemelor si re-verifica pe
 *        ecran contrastul elementelor semnalate;
 *      - aspectul paginii (separat de WCAG): ingusteaza fereastra pas cu pas si cauta
 *        elementele suprapuse, taiate sau iesite din pagina (`layout-audit.ts`).
 *      Descoperirea paginilor unui audit citeste linkurile;
 *   5. inchide contextul, orice s-ar intampla.
 *
 * Nu scrie in baza de date: returneaza rezultatul brut sau motivul esecului.
 */
import { AxeBuilder } from '@axe-core/playwright';
import type { AxeResults } from 'axe-core';
import { errors, type Browser, type BrowserContext, type Page } from 'playwright';
import type { PageFacts, ScanConfig, WcagProfile } from '@ro-a11y/shared';
import type { RequestGuard } from '../safety/url-guard';
import { capturePage, type PageCapture } from './capture';
import { auditLayout, type LayoutAuditResult } from './layout-audit';
import { TIMERS_INSTALL_SCRIPT } from './layout-model';
import { collectPageFacts } from './page-facts';
import {
  applyContrastRecheck,
  contrastTargets,
  recheckContrast,
  type RecheckedNode,
} from './contrast-recheck';

/** Etichetele axe rulate pentru fiecare profil WCAG. */
const PROFILE_TAGS: Record<WcagProfile, string[]> = {
  WCAG_2_1_AA: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'],
  WCAG_2_2_AA: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
};

export function axeTagsFor(config: Pick<ScanConfig, 'wcagProfile' | 'includeBestPractices'>) {
  const tags = [...PROFILE_TAGS[config.wcagProfile]];
  if (config.includeBestPractices) tags.push('best-practice');
  return tags;
}

/** Codurile de eroare posibile ale unei scanari esuate.
 *  unSAFE_URL - adresa URL nu este sigura (este de tip localhost sau este o adresa IP)
 *  navigation_TIMEOUT - pagina nu s-a incarcat in timp util
 *  navigation_FAILED - navigarea paginii a esuat
 *  HTTP_ERROR - eroarea HTTP la navigarea paginii
 *  ANALYSIS_FAILED - analiza paginii a esuat
 */
export type ScanErrorCode =
  'UNSAFE_URL' | 'NAVIGATION_TIMEOUT' | 'NAVIGATION_FAILED' | 'HTTP_ERROR' | 'ANALYSIS_FAILED';

/** Motivul pentru care o pagina nu a putut fi deschisa sau analizata. */
export interface PageFailure {
  ok: false;
  errorCode: ScanErrorCode;
  errorMessage: string;
  finalUrl: string | null;
  httpStatus: number | null;
  blockedRequests: string[];
}

// Cele 2 tipuri de rezultate ale unei scanari (fie reusita, fie esuata)
export type PageScanOutcome =
  | {
      ok: true;
      /** Rezultatul axe-core; null daca accesibilitatea nu a fost ceruta. */
      raw: AxeResults | null;
      /** Captura pentru harta problemelor; null daca nu a reusit (scanarea ramane valida). */
      capture: PageCapture | null;
      /** De ce nu exista captura (pentru jurnal), daca nu exista. */
      captureError: string | null;
      /** Re-verificarea contrastului pe ecran: cate elemente, cate si-au schimbat rezultatul. */
      contrastRecheck: ContrastRecheckSummary;
      /**
       * Ce contine pagina (imagini, campuri de formular, titluri), pentru verificarea manuala;
       * null daca accesibilitatea nu a fost ceruta sau numararea nu a reusit.
       */
      pageFacts: PageFacts | null;
      /** Verificarea aspectului; null daca nu a fost ceruta sau nu a reusit. */
      layout: LayoutAuditResult | null;
      /** De ce verificarea aspectului nu a reusit (null = a reusit sau nu a fost ceruta). */
      layoutError: string | null;
      finalUrl: string;
      httpStatus: number;
      blockedRequests: string[];
    }
  | PageFailure;

export interface ContrastRecheckSummary {
  /** Cate elemente semnalate la contrast au fost verificate din nou, pe ecran. */
  checked: number;
  /** Cate si-au schimbat categoria (ex. din "problema" in "trece"). */
  changed: number;
  /** De ce re-verificarea s-a oprit (pentru jurnal), daca s-a oprit. */
  error: string | null;
}

/** Pagina incarcata, oferita functiei care o foloseste (scanare sau descoperire). */
export interface LoadedPage {
  page: Page;
  /** Contextul paginii: cererile facute prin `context.request` NU trec prin paznic automat. */
  context: BrowserContext;
  httpStatus: number;
}

/** Rezultatul deschiderii: valoarea intoarsa de functie sau motivul esecului. */
export type GuardedPageOutcome<T> =
  | { ok: true; value: T; finalUrl: string; httpStatus: number; blockedRequests: string[] }
  | PageFailure;

/** Cat asteptam, cel mult, evenimentul "load" (imagini, stiluri) dupa ce documentul e gata. */
const LOAD_WAIT_MS = 10_000;

/** Cate redirectionari urmam, cel mult, pentru o pagina sau o resursa. */
const MAX_REDIRECTS = 10;

/**
 * Un `<meta http-equiv="refresh">` care trimite spre alta adresa in cel mult atatea secunde e o
 * redirectionare (ex. pagina de start goala a unui site, care duce la pagina reala); unul mai
 * lent e reincarcarea periodica a paginii, deci il ignoram.
 */
const META_REFRESH_MAX_DELAY_S = 5;

/** De cate ori, cel mult, reluam navigarea pornita de pagina insasi (vezi `openGuardedPage`). */
const MAX_PAGE_ROUNDS = 3;

/**
 * Cat asteptam, cel mult, sa dispara un strat fix care acopera aproape tot ecranul (ecranul de
 * incarcare al unor site-uri, care dispare singur dupa ~1 s). Un strat care ramane (ex. o
 * fereastra de cookie-uri cu fundal intunecat) nu dispare singur: dupa limita mergem mai departe.
 */
const LOADER_WAIT_MS = 3_000;

/**
 * Adevarat cand in mijlocul ecranului nu e un strat fix (sau un stramos fix) vizibil, care
 * acopera cel putin 90% din ecran. Rulat in pagina, din 100 in 100 ms, cat asteptam ecranul
 * de incarcare. `elementFromPoint` ignora straturile prin care se poate da clic
 * (`pointer-events: none`), de obicei deja pe cale sa dispara.
 */
const NOT_COVERED_SCRIPT = `() => {
  const vw = innerWidth, vh = innerHeight;
  for (let el = document.elementFromPoint(vw / 2, vh / 2); el; el = el.parentElement) {
    const s = getComputedStyle(el);
    if (s.position !== 'fixed') continue;
    if (s.visibility === 'hidden' || Number(s.opacity) < 0.05) return true;
    const r = el.getBoundingClientRect();
    const w = Math.min(r.right, vw) - Math.max(r.left, 0);
    const h = Math.min(r.bottom, vh) - Math.max(r.top, 0);
    return w <= 0 || h <= 0 || w * h < 0.9 * vw * vh;
  }
  return true;
}`;

/**
 * Adresa spre care trimite un `<meta http-equiv="refresh" content="0; url=...">` din codul
 * paginii, daca e o redirectionare (cel mult META_REFRESH_MAX_DELAY_S secunde, http(s), alta
 * pagina decat cea curenta). Citim codul primit de la server, nu pagina din browser: pagina
 * poate pleca singura spre noua adresa chiar in timp ce o citim.
 */
export function metaRefreshTarget(html: string, pageUrl: string): string | null {
  for (const tag of html.match(/<meta\b[^>]*>/gi) ?? []) {
    if (!/http-equiv\s*=\s*["']?\s*refresh/i.test(tag)) continue;
    const content = /content\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(tag);
    const value = content?.[1] ?? content?.[2] ?? content?.[3] ?? '';
    const parts = /^\s*(\d+(?:\.\d+)?)\s*[;,]\s*(?:url\s*=\s*)?(.+?)\s*$/i.exec(value);
    if (!parts || Number(parts[1]) > META_REFRESH_MAX_DELAY_S) continue;
    let target: URL;
    try {
      target = new URL(parts[2]!.replace(/^["']|["']$/g, ''), pageUrl);
    } catch {
      continue;
    }
    if (target.protocol !== 'http:' && target.protocol !== 'https:') continue;
    const current = new URL(pageUrl);
    target.hash = '';
    current.hash = '';
    if (target.href === current.href) continue;
    return target.href;
  }
  return null;
}

function isRedirect(status: number): boolean {
  return status >= 300 && status < 400;
}

/**
 * Scaneaza pagina (dupa ce a fost deschisa in siguranta): accesibilitatea si / sau aspectul,
 * dupa `config.checks`. Pagina e deschisa o singura data pentru ambele verificari.
 */
export async function scanPage(
  browser: Browser,
  pageUrl: string,
  config: ScanConfig,
  guard: RequestGuard,
): Promise<PageScanOutcome> {
  const opened = await openGuardedPage(
    browser,
    pageUrl,
    config,
    guard,
    async ({ page }): Promise<Scanned | AnalysisError> => {
      const accessibility: AccessibilityResult | AnalysisError = config.checks.accessibility
        ? await checkAccessibility(page, config)
        : {
            raw: null,
            capture: null,
            captureError: null,
            contrastRecheck: NO_RECHECK,
            pageFacts: null,
          };
      if ('analysisError' in accessibility) return accessibility;

      // Aspectul, dupa accesibilitate (ca harta problemelor sa fie fotografiata la latimea
      // normala). Un esec aici nu strica scanarea.
      let layout: LayoutAuditResult | null = null;
      let layoutError: string | null = null;
      if (config.checks.layout) {
        try {
          layout = await auditLayout(page);
        } catch (err) {
          layoutError = firstLine(err);
        }
      }
      return { ...accessibility, layout, layoutError };
    },
  );
  if (!opened.ok) return opened;
  if ('analysisError' in opened.value) {
    return fail(
      'ANALYSIS_FAILED',
      `Analiza axe-core a eșuat: ${opened.value.analysisError}`,
      opened.finalUrl,
      opened.httpStatus,
      opened.blockedRequests,
    );
  }
  return {
    ok: true,
    ...opened.value,
    finalUrl: opened.finalUrl,
    httpStatus: opened.httpStatus,
    blockedRequests: opened.blockedRequests,
  };
}

const NO_RECHECK: ContrastRecheckSummary = { checked: 0, changed: 0, error: null };

interface AnalysisError {
  analysisError: string;
}
interface AccessibilityResult {
  raw: AxeResults | null;
  capture: PageCapture | null;
  captureError: string | null;
  contrastRecheck: ContrastRecheckSummary;
  pageFacts: PageFacts | null;
}
interface Scanned extends AccessibilityResult {
  layout: LayoutAuditResult | null;
  layoutError: string | null;
}

/**
 * Accesibilitatea: axe-core, apoi parcurgerea paginii, imediat dupa analiza, pe aceeasi pagina:
 * captura pentru harta si, pe fiecare ecran, re-verificarea contrastului elementelor semnalate
 * care au intrat in ecran. Un esec la captura nu strica scanarea (raman rezultatele axe initiale).
 */
async function checkAccessibility(
  page: Page,
  config: ScanConfig,
): Promise<AccessibilityResult | AnalysisError> {
  let raw: AxeResults;
  try {
    raw = await new AxeBuilder({ page }).withTags(axeTagsFor(config)).analyze();
  } catch (err) {
    return { analysisError: firstLine(err) };
  }
  // Ce contine pagina, inainte de parcurgerea pentru captura (verificarea manuala)
  const pageFacts = await collectPageFacts(page);
  const toRecheck = contrastTargets(raw);
  const rechecked = new Map<string, RecheckedNode>();
  let recheckError: string | null = null;
  const onView = async (entered: unknown[]) => {
    const mine = entered.filter((t) => toRecheck.has(JSON.stringify(t)));
    if (mine.length === 0 || recheckError) return;
    try {
      for (const [k, v] of await recheckContrast(page, mine)) rechecked.set(k, v);
    } catch (err) {
      recheckError = firstLine(err);
    }
  };
  let capture: PageCapture | null = null;
  let captureError: string | null = null;
  try {
    capture = await capturePage(page, affectedTargets(raw), onView);
  } catch (err) {
    captureError = firstLine(err);
  }
  const applied = applyContrastRecheck(raw, rechecked);
  const contrastRecheck: ContrastRecheckSummary = {
    checked: rechecked.size,
    changed: applied.changed,
    error: recheckError,
  };
  return { raw: applied.raw, capture, captureError, contrastRecheck, pageFacts };
}

/**
 * Selectorii elementelor afectate (probleme detectate si cazuri nedecise de scanare), fara dubluri,
 * in ordinea in care apar. Aceiasi selectori leaga apoi fiecare element de pozitia lui.
 */
export function affectedTargets(raw: Pick<AxeResults, 'violations' | 'incomplete'>): unknown[] {
  const seen = new Map<string, unknown>();
  for (const rule of [...raw.violations, ...raw.incomplete]) {
    for (const node of rule.nodes) seen.set(JSON.stringify(node.target), node.target);
  }
  return [...seen.values()];
}

/**
 * Deschide pagina in siguranta (paznic pe fiecare cerere, redirectionari verificate, limite
 * de timp) si apeleaza `use` cu pagina incarcata. Contextul e inchis la final, orice s-ar intampla.
 */
export async function openGuardedPage<T>(
  browser: Browser,
  pageUrl: string,
  config: ScanConfig,
  guard: RequestGuard,
  use: (loaded: LoadedPage) => Promise<T>,
): Promise<GuardedPageOutcome<T>> {
  // Lista cu URL-urile blocate de paznic (pentru diagnosticare)
  const blockedRequests: string[] = [];
  /** Motivul pentru care navigarea paginii principale a fost blocata (daca a fost). */
  let mainNavigationBlocked: string | null = null;
  // Un domeniu negasit (DNS) e o navigare esuata, nu o adresa periculoasa
  let blockedCode: 'UNSAFE_URL' | 'NAVIGATION_FAILED' = 'UNSAFE_URL';
  /** Unde vrea serverul sa redirectioneze pagina principala (o urmam noi, pas cu pas). */
  let pendingMainRedirect: string | null = null;

  const context = await browser.newContext({
    viewport: config.viewport, //dimensiunea ferestrei browserului
    locale: config.locale, //limba browserului
    acceptDownloads: false, //nu descarcam fisiere
    serviceWorkers: 'block', //blocam worker-ii (serviciile web)
  });
  // Verificarea aspectului tine pagina pe loc (caruselele nu se rotesc cat masuram): urmarirea
  // timerelor trebuie pusa inainte de scripturile paginii, ca sa vada si timerele pornite la
  // incarcare. Pana la verificarea aspectului, pagina merge exact ca inainte.
  if (config.checks.layout) await context.addInitScript(TIMERS_INSTALL_SCRIPT);

  try {
    // Fiecare cerere HTTP a paginii trece prin paznic.
    //
    // Atentie la redirectionari: daca browserul face singur cererea, el urmeaza redirectionarile
    // serverului FARA sa mai treaca prin acest filtru (o pagina publica ar putea redirectiona
    // spre http://127.0.0.1/admin). De aceea facem noi cererea, cu redirectionarile oprite
    // (maxRedirects: 0), si tratam fiecare redirectionare separat:
    //   - pagina principala: oprim cererea si navigam noi spre noua adresa (cererea noua trece
    //     din nou prin paznic, iar adresa paginii ramane corecta pentru resursele ei);
    //   - resurse (imagini, stiluri, iframe-uri): urmam noi lantul, verificand fiecare pas.
    await context.route('**/*', async (route) => {
      const request = route.request();
      const url = request.url();
      if (url.startsWith('data:') || url.startsWith('blob:')) return route.continue();
      const isMainNavigation =
        request.isNavigationRequest() && request.frame().parentFrame() === null;

      //Functia de la Paznic verifica daca URL-ul este sigur
      const check = await guard(url);
      if (!check.ok) {
        blockedRequests.push(url); //punem intr-un array URL-urile blocate pt diagnostic
        if (isMainNavigation) {
          mainNavigationBlocked = check.message;
          blockedCode = check.reason === 'DNS_FAILED' ? 'NAVIGATION_FAILED' : 'UNSAFE_URL';
        }
        return route.abort('blockedbyclient'); //punem intr-un alt array motivul pt care a fost blocata cererea
      }

      try {
        let response = await route.fetch({ maxRedirects: 0, timeout: config.timeoutMs }); //0 pt ca noi facem redirectionarile manual
        let location = response.headers()['location']; //header-ul de la raspunsul HTTP care ne indica daca s-a facut o redirectionare

        if (isRedirect(response.status()) && location && isMainNavigation) {
          pendingMainRedirect = new URL(location, url).toString(); //se salveaza redirectarea pt a fi dusa mai tarziu la final
          return await route.abort('aborted'); //se opreste cererea de la pagina principala pt a nu face redirectarile automat
        }

        let currentUrl = url;
        for (let hop = 0; isRedirect(response.status()) && location; hop++) {
          const nextUrl = new URL(location, currentUrl).toString();
          const nextCheck = await guard(nextUrl);
          if (hop >= MAX_REDIRECTS || !nextCheck.ok) {
            if (!nextCheck.ok) blockedRequests.push(nextUrl);
            return await route.abort('blockedbyclient');
          }
          response = await context.request.fetch(nextUrl, {
            maxRedirects: 0,
            timeout: config.timeoutMs,
          });
          currentUrl = nextUrl;
          location = response.headers()['location'];
        }
        return await route.fulfill({ response });
      } catch {
        return route.abort('failed').catch(() => {});
      }
    });
    // Conexiunile WebSocket nu trec prin route(), deci le inchidem pe toate.
    await context.routeWebSocket('**', (ws) => ws.close());

    const page = await context.newPage();
    let response;
    let httpStatus = 0;
    let target = pageUrl;
    // O runda = o navigare a noastra (cu redirectionarile ei) + asteptarea paginii. Daca intre timp
    // pagina a plecat singura (JavaScript, meta refresh) spre o adresa pe care serverul o
    // redirectioneaza, redirectionarea e oprita de interceptare (pendingMainRedirect): o reluam noi.
    for (let round = 0; ; round++) {
      for (let hop = 0; ; hop++) {
        pendingMainRedirect = null;
        try {
          response = await page.goto(target, {
            waitUntil: 'domcontentloaded',
            timeout: config.timeoutMs,
          });
          // Redirectionarea scrisa in HTML: o urmam noi, ca pe cele ale serverului (prin paznic)
          const refresh =
            response && response.status() < 400 && hop < MAX_REDIRECTS
              ? metaRefreshTarget(await response.text().catch(() => ''), page.url())
              : null;
          if (refresh) {
            target = refresh;
            continue;
          }
          break;
        } catch (err) {
          const finalUrl = page.url() === 'about:blank' ? null : page.url();
          if (mainNavigationBlocked) {
            return fail(blockedCode, mainNavigationBlocked, finalUrl, null, blockedRequests);
          }
          if (pendingMainRedirect) {
            if (hop >= MAX_REDIRECTS) {
              return fail(
                'NAVIGATION_FAILED',
                'Pagina face prea multe redirecționări.',
                finalUrl,
                null,
                blockedRequests,
              );
            }
            target = pendingMainRedirect; // urmatoarea navigare trece din nou prin paznic
            continue;
          }
          if (err instanceof errors.TimeoutError) {
            return fail(
              'NAVIGATION_TIMEOUT',
              `Pagina nu s-a încărcat în ${Math.round(config.timeoutMs / 1000)} secunde.`,
              finalUrl,
              null,
              blockedRequests,
            );
          }
          return fail(
            'NAVIGATION_FAILED',
            `Pagina nu a putut fi deschisă: ${firstLine(err)}`,
            finalUrl,
            null,
            blockedRequests,
          );
        }
      }

      if (!response) {
        return fail(
          'NAVIGATION_FAILED',
          'Pagina nu a returnat niciun răspuns.',
          page.url(),
          null,
          blockedRequests,
        );
      }
      httpStatus = response.status();
      if (httpStatus >= 400) {
        return fail(
          'HTTP_ERROR',
          `Serverul a răspuns cu codul ${httpStatus}; pagina nu a fost analizată.`,
          page.url(),
          httpStatus,
          blockedRequests,
        );
      }

      // Lasam pagina sa termine de incarcat imaginile si stilurile, dar fara sa asteptam la nesfarsit.
      await page.waitForLoadState('load', { timeout: LOAD_WAIT_MS }).catch(() => {});
      if (config.settleMs > 0) await page.waitForTimeout(config.settleMs);
      // Ecranul de incarcare pus peste toata pagina: asteptam sa dispara (cel mult LOADER_WAIT_MS)
      await page
        .waitForFunction(`(${NOT_COVERED_SCRIPT})()`, undefined, {
          timeout: LOADER_WAIT_MS,
          polling: 100,
        })
        .catch(() => {});

      if (pendingMainRedirect && !mainNavigationBlocked && round < MAX_PAGE_ROUNDS) {
        target = pendingMainRedirect;
        continue;
      }
      break;
    }

    // Pagina a incercat, din JavaScript, sa navigheze spre o adresa interzisa.
    if (mainNavigationBlocked) {
      return fail(blockedCode, mainNavigationBlocked, page.url(), httpStatus, blockedRequests);
    }

    const value = await use({ page, context, httpStatus });
    return { ok: true, value, finalUrl: page.url(), httpStatus, blockedRequests };
  } finally {
    await context.close().catch(() => {});
  }
}

function fail(
  errorCode: ScanErrorCode,
  errorMessage: string,
  finalUrl: string | null,
  httpStatus: number | null,
  blockedRequests: string[],
): PageFailure {
  return { ok: false, errorCode, errorMessage, finalUrl, httpStatus, blockedRequests };
}

/** Prima linie a mesajului de eroare (mesajele Playwright au si detalii tehnice lungi). */
function firstLine(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err);
  return message.split('\n')[0] ?? message;
}
