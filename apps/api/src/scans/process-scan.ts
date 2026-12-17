/**
 * Procesarea completa a unei scanari rezervate din coada:
 *   1. verifica din nou adresa (intre crearea scanarii si rulare, DNS-ul se poate schimba);
 *   2. scaneaza pagina in browser: accesibilitatea (axe-core) si / sau aspectul paginii,
 *      dupa ce a ales utilizatorul;
 *   3. normalizeaza rezultatul si il salveaza (impreuna cu captura paginii si pozitiile
 *      elementelor, pentru harta problemelor, si cu semnalele de aspect), sau salveaza
 *      motivul esecului.
 *
 * Primeste toate dependentele din exterior (baza de date, browser, paznic), deci poate fi
 * folosita la fel de worker si de teste.
 *
 * Limita ferma de timp: oricat de prost s-ar comporta pagina, browserul (ex. Chrome actualizat
 * automat in timp ce ruleaza) sau DNS-ul, o scanare nu poate ramane "running" la nesfarsit.
 * Limita acopera toata inspectia: verificarea adresei (paznic + DNS) si scanarea in browser.
 * Daca depaseste limita, e marcata "failed" (SCAN_TIMEOUT), iar worker-ul e anuntat ca
 * browserul trebuie repornit.
 */
import type { Browser } from 'playwright';
import type { Database } from '../db/prisma';
import type { Logger } from '../lib/logger';
import { checkUrl, createRequestGuard, type UrlGuardOptions } from '../safety/url-guard';
import {
  HIDDEN_BUDGET_MS,
  LAYOUT_BUDGET_MS,
  REVEAL_BUDGET_MS,
  ROTATION_BUDGET_MS,
} from '../scanner/layout-audit';
import { normalizeAxeResults } from '../scanner/normalize';
import { scanPage } from '../scanner/page-scan';
import { completeScan, failScan, type ClaimedScan } from './queue';

export interface ProcessScanDeps {
  db: Database;
  browser: Browser;
  browserVersion: string;
  guardOptions: UrlGuardOptions;
  logger: Logger;
  /** Limita totala de timp a unei scanari; implicit, calculata din configuratia ei. */
  scanTimeLimitMs?: number;
}

export interface ProcessScanResult {
  /** false = browserul pare blocat sau deconectat; worker-ul trebuie sa porneasca altul. */
  browserHealthy: boolean;
}

/**
 * Limita totala de timp a scanarii. Verificarea aspectului are limita ei (LAYOUT_BUDGET_MS)
 * pentru masuratori, plus timp pentru re-verificarea pe ecran si capturi (REVEAL_BUDGET_MS), pentru
 * pozitiile urmatoare ale caruselelor
 * (ROTATION_BUDGET_MS) si pentru rotirea tintita a capturilor lipsa (HIDDEN_BUDGET_MS).
 */
export function defaultScanTimeLimitMs(pageTimeoutMs: number, layout = false): number {
  return (
    pageTimeoutMs * 2 +
    30_000 +
    (layout
      ? LAYOUT_BUDGET_MS + REVEAL_BUDGET_MS + ROTATION_BUDGET_MS + HIDDEN_BUDGET_MS + 10_000
      : 0)
  );
}

/** Clasa custom pentru a prinde timeout-ul scanarii (mosteneste Error)*/
class ScanTimeoutError extends Error {}

/** Asteapta promisiunea, dar cel mult `ms` milisecunde; apoi arunca ScanTimeoutError. */
function withTimeLimit<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  // promisiunea are 2 parametrii, _ si reject
  // _ este ignorat, reject este aruncat in caz de timeout (folosim _ pentru ca nu vrem sa facem nimic in caz de timeout)
  // T este generic, adica poate fi orice tip (dar never in cazul nostru pentru ca o sa aruncam mereu ScanTimeoutError)
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new ScanTimeoutError()), ms);
  });
  // cursa intre cele 2 promisiuni (promise si limit), cel care se rezolva primul castiga
  // in caz de timeout (la limit) se arunca ScanTimeoutError
  // in caz de succes (la promise) se returneaza rezultatul
  // finally este apelat indiferent de rezultat (in caz de timeout sau succes)
  // in final se curata timerul (pentru a evita memory leaks)
  return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
}

export async function processScan(
  deps: ProcessScanDeps, //dependentele (baza de date, browser, paznic, logger) creeate la inceput
  scan: ClaimedScan, // o scanare din coada
): Promise<ProcessScanResult> {
  const { db, browser, browserVersion, guardOptions, logger } = deps;
  const log = logger.child({ scanId: scan.id, pageUrl: scan.pageUrl });
  const timeLimitMs =
    deps.scanTimeLimitMs ??
    defaultScanTimeLimitMs(scan.config.timeoutMs, scan.config.checks.layout);

  try {
    // Verificarea adresei si scanarea, impreuna, sub aceeasi limita de timp.
    const inspection = await withTimeLimit(
      (async () => {
        const precheck = await checkUrl(scan.pageUrl, guardOptions);
        if (!precheck.ok) return { kind: 'unsafe', precheck } as const; // le face constante
        // outcome este rezultatul scanarii paginii facuta de Playwright (poate fi ok = true sau ok = false)
        const outcome = await scanPage(
          browser,
          scan.pageUrl,
          scan.config,
          createRequestGuard(guardOptions),
        );
        return { kind: 'scanned', outcome } as const;
      })(),
      timeLimitMs,
    );
    // verificam daca scanarea a fost respinsa de paznic
    if (inspection.kind === 'unsafe') {
      const { precheck } = inspection; // precheck este rezultatul verificarii adresei de catre paznic
      log.warn({ reason: precheck.reason }, 'Adresa respinsa de paznic');
      // marcam scanarea ca esuata in baza de date
      // Un domeniu negasit (ex. a cazut internetul) nu e o adresa periculoasa, ci o navigare esuata
      await failScan(db, scan.id, {
        errorCode: precheck.reason === 'DNS_FAILED' ? 'NAVIGATION_FAILED' : 'UNSAFE_URL',
        errorMessage: precheck.message,
      });
      // browserHealthy este true pentru ca nu s-a blocat browserul (doar a respins o cerere)
      return { browserHealthy: true };
    }

    // outcome primeste rezultatul outcome inspectiei
    const { outcome } = inspection;
    // verificam daca paznicul a blocat cereri in timpul scanarii
    if (outcome.blockedRequests.length > 0) {
      log.warn({ blocked: outcome.blockedRequests }, 'Cereri blocate de paznic in timpul scanarii');
    }

    // verificam daca scanarea a fost respinsa de browser (nu de paznic)
    // daca da, marcam scanarea ca esuata in baza de date
    // browserHealthy este true pentru ca nu s-a blocat browserul (doar a respins o cerere)
    if (!outcome.ok) {
      log.info({ errorCode: outcome.errorCode }, 'Scanare esuata');
      await failScan(db, scan.id, { ...outcome, browserVersion });
      return { browserHealthy: true };
    }

    const { raw } = outcome;
    if (raw) {
      // Fara captura, scanarea ramane valida: doar harta problemelor nu va fi disponibila.
      if (!outcome.capture) log.warn({ reason: outcome.captureError }, 'Captura paginii a esuat');
      if (outcome.contrastRecheck.error) {
        log.warn(
          { reason: outcome.contrastRecheck.error },
          'Re-verificarea contrastului s-a oprit',
        );
      }
      log.info(
        { checked: outcome.contrastRecheck.checked, changed: outcome.contrastRecheck.changed },
        'Contrast re-verificat pe ecran',
      );
    }
    if (scan.config.checks.layout) {
      if (outcome.layout) {
        log.info(
          {
            widths: outcome.layout.widths.length,
            issues: outcome.layout.issues.length,
            durationMs: outcome.layout.durationMs,
            partial: outcome.layout.partial,
          },
          'Aspectul paginii verificat',
        );
      } else {
        log.warn({ reason: outcome.layoutError }, 'Verificarea aspectului a esuat');
      }
    }
    const boxes = outcome.capture?.boxes ?? new Map();
    const results = raw ? normalizeAxeResults(raw, outcome.finalUrl, boxes) : [];
    await completeScan(db, scan.id, {
      raw,
      results,
      capture: outcome.capture,
      pageFacts: outcome.pageFacts,
      layout: scan.config.checks.layout
        ? { result: outcome.layout, error: outcome.layoutError }
        : null,
      finalUrl: outcome.finalUrl,
      httpStatus: outcome.httpStatus,
      engineVersion: raw?.testEngine.version ?? null,
      browserVersion,
    });
    log.info(
      { violations: raw?.violations.length ?? null, incomplete: raw?.incomplete.length ?? null },
      'Scanare terminata',
    );
    return { browserHealthy: true };
  } catch (err) {
    if (err instanceof ScanTimeoutError) {
      log.error({ timeLimitMs }, 'Scanarea a depasit limita de timp; browserul va fi repornit');
      await failScan(db, scan.id, {
        errorCode: 'SCAN_TIMEOUT',
        errorMessage: `Scanarea a depășit timpul maxim (${Math.round(timeLimitMs / 1000)} s) și a fost oprită. Poate fi pornită din nou.`,
        browserVersion,
      }).catch(() => {});
      return { browserHealthy: false };
    }
    // Orice eroare neprevazuta: scanarea nu ramane "running" la nesfarsit.
    log.error({ err }, 'Eroare neasteptata in timpul scanarii');
    await failScan(db, scan.id, {
      errorCode: 'INTERNAL_ERROR',
      errorMessage: 'A apărut o eroare internă în timpul scanării.',
      browserVersion,
    }).catch(() => {});
    return { browserHealthy: browser.isConnected() };
  }
}
