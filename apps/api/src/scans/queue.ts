/**
 * Coada de scanari, pastrata direct in PostgreSQL (tabelul scans), fara Redis.
 *
 * O scanare noua are starea "queued". Worker-ul o "rezerva" (claim) trecand-o in "running",
 * apoi, la final, o marcheaza "completed" (cu rezultate) sau "failed" (cu motivul).
 *
 * Rezervarea foloseste `FOR UPDATE SKIP LOCKED`: daca doua worker-e cer o scanare in acelasi
 * timp, fiecare primeste alta, iar niciuna nu e procesata de doua ori.
 *
 * Datele calendaristice sunt pastrate in UTC (ca toate cele scrise de Prisma), de aceea
 * `NOW() AT TIME ZONE 'UTC'`: simplul NOW() ar folosi ora locala a serverului PostgreSQL.
 */
import { randomUUID } from 'node:crypto';
import type { AxeResults } from 'axe-core';
import { scanConfigSchema, type PageFacts, type ScanConfig } from '@ro-a11y/shared';
import type { Database } from '../db/prisma';
import type { NormalizedRuleResult } from '../scanner/normalize';
import type { PageCapture } from '../scanner/capture';
import type { LayoutAuditResult } from '../scanner/layout-audit';

export interface ClaimedScan {
  id: string;
  pageUrl: string;
  config: ScanConfig;
}

/** Rezerva cea mai veche scanare in asteptare, sau returneaza null daca nu exista. */
export async function claimNextScan(db: Database): Promise<ClaimedScan | null> {
  const rows = await db.$queryRaw<Array<{ id: string; page_url: string; config: unknown }>>`
    UPDATE scans
    SET status = 'running', started_at = (NOW() AT TIME ZONE 'UTC')
    WHERE id = (
      SELECT id FROM scans
      WHERE status = 'queued'
      ORDER BY created_at ASC
      FOR UPDATE SKIP LOCKED
      LIMIT 1
    )
    RETURNING id, page_url, config`;
  const row = rows[0];
  if (!row) return null;
  return { id: row.id, pageUrl: row.page_url, config: scanConfigSchema.parse(row.config) };
}

export interface CompletedScanData {
  /** Rezultatul axe-core; null = accesibilitatea nu a fost ceruta. */
  raw: AxeResults | null;
  results: NormalizedRuleResult[];
  /** Captura paginii (harta problemelor); null = nu a reusit, scanarea se salveaza oricum. */
  capture?: PageCapture | null;
  /** Ce contine pagina (pentru verificarea manuala); null / lipsa = nu stim. */
  pageFacts?: PageFacts | null;
  /**
   * Verificarea aspectului: rezultatul sau motivul esecului. null / lipsa = nu a fost ceruta.
   * Un esec e salvat si el, ca interfata sa spuna ca verificarea nu s-a putut face.
   */
  layout?: { result: LayoutAuditResult | null; error: string | null } | null;
  finalUrl: string;
  httpStatus: number;
  /** Versiunea axe-core; null = accesibilitatea nu a fost verificata. */
  engineVersion: string | null;
  browserVersion: string;
}

/** Cat asteptam, cel mult, o conexiune libera la baza de date pentru tranzactie. */
const TRANSACTION_MAX_WAIT_MS = 10_000;
/** Cat poate dura, cel mult, tranzactia de salvare. */
const TRANSACTION_TIMEOUT_MS = 30_000;

/** Prisma: "nu am putut porni tranzactia in timpul dat" (nicio conexiune libera la timp). */
function isTransactionStartTimeout(err: unknown): boolean {
  return typeof err === 'object' && err !== null && 'code' in err && err.code === 'P2028';
}

/**
 * Salveaza rezultatele si marcheaza scanarea "completed", totul intr-o singura tranzactie.
 *
 * Randurile sunt scrise grupat (createMany): o comanda pentru toate rezultatele pe reguli si
 * una pentru toate elementele afectate, in loc de cate o comanda pentru fiecare regula.
 * Tranzactia ramane foarte scurta, chiar pe un calculator incarcat. Identificatorii (UUID) sunt
 * generati aici, ca elementele sa poata fi legate de rezultatul lor inainte de scriere.
 *
 * O scanare deja marcata esuata (ex. oprita de ceasul de paza) ramane esuata: datele venite dupa
 * inchiderea browserului pot fi incomplete.
 *
 * Daca baza de date nu ofera la timp o conexiune (cod P2028), salvarea mai e incercata o data.
 */
export async function completeScan(db: Database, scanId: string, data: CompletedScanData) {
  const ruleRows = data.results.map((result) => ({ id: randomUUID(), result }));

  const save = () =>
    db.$transaction(
      async (tx) => {
        // blocheaza randul scanarii pana la sfarsitul tranzactiei; o scanare esuata nu e atinsa
        const open = await tx.scan.updateMany({
          where: { id: scanId, status: { not: 'failed' } },
          data: { status: 'completed' },
        });
        if (open.count === 0) return;
        // in tabela ruleResult adaugam mai multe randuri
        await tx.ruleResult.createMany({
          data: ruleRows.map(({ id, result }) => ({
            id,
            scanId,
            axeRuleId: result.axeRuleId,
            category: result.category,
            impact: result.impact,
            title: result.title,
            description: result.description,
            docsUrl: result.docsUrl,
            axeTags: result.axeTags,
            wcagCriteria: result.wcagCriteria,
          })),
        });
        // in tabela affectedElement adaugam mai multe randuri
        await tx.affectedElement.createMany({
          data: ruleRows.flatMap(({ id, result }) =>
            result.elements.map((el) => ({
              ruleResultId: id,
              cssSelector: el.cssSelector as object,
              htmlSnippet: el.htmlSnippet,
              failureSummary: el.failureSummary,
              fingerprint: el.fingerprint,
              boxX: el.box?.x ?? null,
              boxY: el.box?.y ?? null,
              boxWidth: el.box?.width ?? null,
              boxHeight: el.box?.height ?? null,
            })),
          ),
        });
        // captura paginii, in aceeasi tranzactie: nu exista captura fara rezultate sau invers
        if (data.capture) {
          await tx.scanScreenshot.create({
            data: {
              scanId,
              // Prisma cere un Uint8Array simplu (nu Buffer-ul din Node)
              image: new Uint8Array(data.capture.image),
              format: data.capture.format,
              width: data.capture.width,
              height: data.capture.height,
              pageHeight: data.capture.pageHeight,
              truncated: data.capture.truncated,
              frameHeight: data.capture.frameHeight,
              frameOffsets: data.capture.frameOffsets,
            },
          });
        }
        // verificarea aspectului: masuratorile si semnalele, cu capturile lor decupate
        if (data.layout) {
          const layout = data.layout.result;
          await tx.scanLayout.create({
            data: {
              scanId,
              widths: layout?.widths ?? [],
              breakpoints: (layout?.breakpoints ?? []) as object,
              metaViewport: layout?.metaViewport ?? null,
              durationMs: layout?.durationMs ?? 0,
              partial: layout?.partial ?? false,
              truncated: layout?.truncated ?? false,
              rotations: layout?.rotations ?? 0,
              error: layout ? null : (data.layout.error ?? 'Verificarea aspectului a eșuat.'),
            },
          });
          if (layout && layout.issues.length > 0) {
            await tx.layoutIssue.createMany({
              data: layout.issues.map((issue) => ({
                scanId,
                kind: issue.kind,
                level: issue.level,
                widthMin: issue.widthMin,
                widthMax: issue.widthMax,
                elements: issue.elements as object,
                details: issue.details as object,
                fingerprint: issue.fingerprint,
                image: issue.image ? new Uint8Array(issue.image.data) : null,
                imageFormat: issue.image?.format ?? null,
                imageWidth: issue.image?.width ?? null,
                imageHeight: issue.image?.height ?? null,
                imageViewport: issue.image?.viewportWidth ?? null,
                boxes: issue.boxes as object,
              })),
            });
          }
        }
        // in tabela scan actualizam statusul scanarii la 'completed' si adaugam rezultatele
        await tx.scan.update({
          where: { id: scanId },
          data: {
            status: 'completed',
            finishedAt: new Date(),
            finalUrl: data.finalUrl,
            httpStatus: data.httpStatus,
            engineName: data.raw ? 'axe-core' : null,
            engineVersion: data.engineVersion,
            browserVersion: data.browserVersion,
            // rezultatul brut axe, doar daca s-a verificat accesibilitatea (altfel ramane null)
            ...(data.raw ? { rawAxeResult: data.raw as unknown as object } : {}),
            ...(data.pageFacts ? { pageFacts: data.pageFacts as object } : {}),
          },
        });
      },
      { maxWait: TRANSACTION_MAX_WAIT_MS, timeout: TRANSACTION_TIMEOUT_MS },
    );

  try {
    await save();
  } catch (err) {
    if (!isTransactionStartTimeout(err)) throw err;
    await save();
  }
}

export interface FailedScanData {
  errorCode: string;
  errorMessage: string;
  finalUrl?: string | null;
  httpStatus?: number | null;
  browserVersion?: string | null;
}

/** Marcheaza scanarea "failed". Un esec tehnic NU inseamna ca site-ul e inaccesibil. */
export async function failScan(db: Database, scanId: string, data: FailedScanData) {
  // Doar o scanare inca "running" poate fi marcata esuata: daca a apucat sa se termine intre
  // timp (ex. chiar cand a expirat ceasul de paza), rezultatul ei ramane neatins.
  await db.scan.updateMany({
    where: { id: scanId, status: 'running' },
    data: {
      status: 'failed',
      finishedAt: new Date(),
      errorCode: data.errorCode,
      errorMessage: data.errorMessage,
      finalUrl: data.finalUrl ?? null,
      httpStatus: data.httpStatus ?? null,
      browserVersion: data.browserVersion ?? null,
    },
  });
}

/**
 * La pornirea worker-ului: scanarile ramase "running" de prea mult timp (ex. worker oprit
 * brusc) sunt marcate "failed", ca sa nu ramana blocate pentru totdeauna.
 */
export async function failStaleScans(db: Database, olderThanMs: number): Promise<number> {
  const result = await db.scan.updateMany({
    where: { status: 'running', startedAt: { lt: new Date(Date.now() - olderThanMs) } },
    data: {
      status: 'failed',
      finishedAt: new Date(),
      errorCode: 'WORKER_INTERRUPTED',
      errorMessage: 'Scanarea a fost întreruptă (worker-ul s-a oprit în timpul ei).',
    },
  });
  return result.count;
}
