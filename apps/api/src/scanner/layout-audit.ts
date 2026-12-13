/**
 * Verificarea aspectului paginii (separata complet de WCAG): ruleaza pe pagina deja deschisa de
 * scanner (`page-scan.ts`), dupa analiza de accesibilitate, daca utilizatorul a cerut-o.
 *
 * Pasii:
 *   1. citeste eticheta meta viewport si regulile @media ale paginii, prin Chrome DevTools
 *      Protocol (CSS.getMediaQueries vede si foile de stil de pe alte domenii, pe care
 *      JavaScript-ul paginii nu le poate citi);
 *   2. ingusteaza fereastra pas cu pas (1400 -> 320 px, din 60 in 60, plus breakpoint-urile
 *      paginii) si masoara aranjarea la fiecare latime (`layout-model.ts`); dupa fiecare
 *      redimensionare asteapta ca pagina sa se rearanjeze, doar cat e nevoie (timerele scurte
 *      ale scripturilor ei, cel mult 1 s);
 *   3. compara masuratorile intre latimi vecine (`layout-rules.ts`) si gaseste semnalele;
 *   4. cauta capetele exacte ale fiecarui interval (cautare binara, intai la breakpoint-uri),
 *      masurand doar elementele semnalului;
 *   5. pentru fiecare semnal: descrie elementele (selector, HTML, text) si, pentru cele mai
 *      importante, face o captura decupata in jurul lor, la latimea problemei (JPEG);
 *   6. daca pagina are carusele care se rotesc singure (oprite cat verificam), le roteste pas cu
 *      pas si verifica din nou fiecare pozitie (`auditRotations`): cardurile ascunse la inceput
 *      pot avea si ele defecte;
 *   7. semnalele ramase fara captura pentru ca elementul nu se vedea (ex. un card al caruselului
 *      aflat in afara lui la latimea problemei): roteste caruselul card cu card, la acea latime,
 *      pana cand elementul ajunge pe ecran, si abia atunci il fotografiaza (`captureHidden`);
 *   8. readuce fereastra la dimensiunea initiala si functiile paginii (setTimeout) la loc.
 *
 * Are o limita proprie de timp: daca pagina e foarte grea, se opreste si marcheaza verificarea
 * "partiala" (sau capetele unor intervale "aproximative"), fara sa puna in pericol scanarea.
 */
import { createHash } from 'node:crypto';
import type { Page } from 'playwright';
import type { Breakpoint, ElementBox, LayoutElement, LayoutIssue } from '@ro-a11y/shared';
import { clippedContentVisible, overlapVisible, type Fallback } from './visual-check';
import {
  ADVANCE_SCRIPT,
  DESCRIBE_SCRIPT,
  MAX_ELEMENTS,
  MEASURE_IDS_SCRIPT,
  MEASURE_SCRIPT,
  META_VIEWPORT_SCRIPT,
  OVERLAYS_SCRIPT,
  REVEAL_SCRIPT,
  SETTLE_SCRIPT,
  SHOWN_SCRIPT,
  TIMERS_BEGIN_SCRIPT,
  TIMERS_FREEZE_SCRIPT,
  TIMERS_INSTALL_SCRIPT,
  TIMERS_RESTORE_SCRIPT,
} from './layout-model';
import {
  detectLayoutIssues,
  edgeBox,
  parseBreakpoints,
  refineEdge,
  stateAt,
  sweepWidths,
  transitionPairs,
  MAX_WIDTH,
  MIN_WIDTH,
  type LayoutFinding,
  type LayoutSnapshot,
  type MediaRuleInfo,
  type Rect,
} from './layout-rules';

/**
 * Cat poate dura, cel mult, masurarea paginii la toate latimile si cautarea capetelor exacte
 * (alegere proprie).
 */
export const LAYOUT_BUDGET_MS = 45_000;
/**
 * Cate capturi decupate facem pe pagina, cel mult (alegere proprie: spatiu in baza de date).
 * Masurat: ~10 KB pe captura (cel mult 27 KB), deci ~200 KB pe pagina. Era 10; pe primaria-iasi.ro
 * (7 probleme, 12 intervale cu elemente) limita lasa intervale fara captura.
 */
export const MAX_LAYOUT_SCREENSHOTS = 20;
/**
 * Cat poate dura, cel mult, re-verificarea "la vedere" a semnalelor (si capturile), dupa
 * masuratori (alegere proprie). Fiecare latime costa cateva secunde (redimensionarea si asezarea
 * paginii): pe cvisor.ro/about, 20 s ajungeau pentru 5 din 6 latimi, deci limita e 30 s. Semnalele
 * ramase neverificate raman cum au fost gasite, cu motivul `captureSkipped: 'time'`.
 */
export const REVEAL_BUDGET_MS = 30_000;
/**
 * Rotirea caruselelor (alegere proprie): cat poate dura, cel mult, verificarea pozitiilor
 * urmatoare ale caruselelor (masuratori, re-verificare, capturi) si cate rotiri facem, cel mult
 * (un carusel obisnuit are 3-6 carduri; ne oprim oricum cand revine la pozitia de inceput).
 */
export const ROTATION_BUDGET_MS = 25_000;
export const MAX_ROTATIONS = 6;
/** Pasul latimilor la pozitiile urmatoare ale caruselelor (px; la verificarea de baza: 60). */
export const ROTATION_STEP = 120;
/**
 * Rotirea tintita, pentru capturile lipsa (alegere proprie): cat poate dura, cel mult, si cati
 * pasi facem, cel mult, la o latime. Un pas costa ~0,15 s (masurat pe primaria-iasi.ro: rotirea
 * plus asezarea cardurilor); caruselul primariei are 20 de carduri in banda (10 + 10 copii), deci
 * 30 de pasi acopera o tura completa. Ne oprim oricum cand caruselul revine la o pozitie vazuta.
 */
export const HIDDEN_BUDGET_MS = 15_000;
export const MAX_HIDDEN_STEPS = 30;
/** Spatiul lasat in jurul elementelor in captura si inaltimea maxima a capturii (px). */
const CROP_MARGIN = 24;
const CROP_MAX_HEIGHT = 700;
const CROP_QUALITY = 75;

/** Un semnal gata de salvat: tipul, elementele descrise, captura (daca exista). */
export interface LayoutIssueResult extends Omit<LayoutIssue, 'id' | 'image'> {
  fingerprint: string;
  image: {
    data: Buffer;
    format: 'jpeg';
    width: number;
    height: number;
    viewportWidth: number;
  } | null;
}

export interface LayoutAuditResult {
  widths: number[];
  breakpoints: Breakpoint[];
  metaViewport: string | null;
  durationMs: number;
  partial: boolean;
  /** Pagina avea mai multe elemente decat MAX_ELEMENTS (la cel putin o latime): restul nu e verificat. */
  truncated: boolean;
  /**
   * Cate pozitii noi a aratat continutul care se schimba singur (caruselele), la rotire; 0 = nimic
   * nu s-a schimbat (fara timere oprite sau timere care nu misca nimic vizibil).
   */
  rotations: number;
  issues: LayoutIssueResult[];
}

export interface LayoutAuditOptions {
  budgetMs?: number;
  maxScreenshots?: number;
  /** Limita re-verificarii pe ecran si a capturilor (implicit REVEAL_BUDGET_MS). */
  revealBudgetMs?: number;
}

interface Described extends LayoutElement {
  box: Rect;
  elementBox: Rect;
  /** Textul cardului din jur (vezi RESOLVE_HELPERS): deosebeste elementele cu acelasi text. */
  context: string;
}

export async function auditLayout(
  page: Page,
  options: LayoutAuditOptions = {},
): Promise<LayoutAuditResult> {
  const started = Date.now();
  const budgetMs = options.budgetMs ?? LAYOUT_BUDGET_MS;
  const maxScreenshots = options.maxScreenshots ?? MAX_LAYOUT_SCREENSHOTS;
  const original = page.viewportSize();
  const height = original?.height ?? 768;

  const metaViewport = (await page.evaluate(META_VIEWPORT_SCRIPT)) as string | null;
  const info = await readPageInfo(page).catch(() => ({
    medias: [] as MediaRuleInfo[],
    resizeListeners: true,
  }));
  const medias = info.medias;
  const breakpoints = parseBreakpoints(medias);
  const widths = sweepWidths(breakpoints);
  const resize = (width: number) => resizeTo(page, width, height, info.resizeListeners);
  const outOfTime = () => Date.now() - started > budgetMs;

  const snapshots: LayoutSnapshot[] = [];
  let partial = false;
  try {
    await page.evaluate(TIMERS_INSTALL_SCRIPT);
    // Pagina tinuta pe loc: caruselele nu se rotesc, animatiile infinite stau (pornesc la final)
    await page.evaluate(TIMERS_FREEZE_SCRIPT);
    for (const width of widths) {
      if (outOfTime()) {
        partial = true;
        break;
      }
      await resize(width);
      const measured = (await page.evaluate(`(${MEASURE_SCRIPT})(${MAX_ELEMENTS})`)) as Omit<
        LayoutSnapshot,
        'width'
      >;
      snapshots.push({ ...measured, width });
    }

    const findings = detectLayoutIssues(snapshots, medias, metaViewport);
    await refineFindings(
      page,
      findings,
      snapshots.map((s) => s.width),
      breakpoints,
      resize,
      outOfTime,
    );
    const kept = await describeAndCapture(
      page,
      findings,
      resize,
      maxScreenshots,
      Date.now() + (options.revealBudgetMs ?? REVEAL_BUDGET_MS),
    );
    let issues = kept.map((k) => k.result);
    let rotations = 0;
    // Caruselele: pozitiile urmatoare (doar daca verificarea de baza s-a facut complet)
    if (!partial && snapshots.length > 0) {
      const rotated = await auditRotations(page, {
        base: snapshots,
        medias,
        metaViewport,
        breakpoints,
        resize,
        reported: kept,
        screenshots: maxScreenshots - issues.filter((i) => i.image).length,
      });
      issues = [...issues.filter((i) => !rotated.dropped.has(i)), ...rotated.found];
      rotations = rotated.positions;
      // Capturile lipsa (elementul nu se vedea): caruselul rotit pana cand elementul apare
      const waiting = kept.filter(
        (k) =>
          !k.result.image &&
          k.result.details.captureSkipped === 'not-visible' &&
          !rotated.dropped.has(k.result),
      );
      const hidden = await captureHidden(
        page,
        waiting,
        resize,
        maxScreenshots - issues.filter((i) => i.image).length,
        rotated.rotated,
      );
      issues = issues.filter((i) => !hidden.has(i));
    }
    return {
      widths: snapshots.map((s) => s.width),
      breakpoints,
      metaViewport,
      durationMs: Date.now() - started,
      partial,
      truncated: snapshots.some((s) => s.truncated),
      rotations,
      issues,
    };
  } finally {
    await page.evaluate(TIMERS_RESTORE_SCRIPT).catch(() => {});
    if (original) await page.setViewportSize(original).catch(() => {});
  }
}

type Resize = (width: number) => Promise<void>;

/** Pagina derulata inapoi sus, dupa re-verificarile de la o latime. */
const SCROLL_TOP_SCRIPT = `window.scrollTo({ top: 0, behavior: "instant" })`;

/** Schimba latimea ferestrei si asteapta ca pagina sa se rearanjeze (SETTLE_SCRIPT). */
async function resizeTo(
  page: Page,
  width: number,
  height: number,
  resizeListeners: boolean,
): Promise<void> {
  await page.evaluate(TIMERS_BEGIN_SCRIPT);
  await page.setViewportSize({ width, height });
  await page.evaluate(`(${SETTLE_SCRIPT})(${resizeListeners})`);
}

/** Un capat de cautat: intre `bad` (semnalul apare) si latimea vecina masurata `notBad`. */
interface EdgeTask {
  finding: LayoutFinding;
  side: 'widthMax' | 'widthMin';
  bad: number;
  notBad: number;
}

/**
 * Capetele exacte ale intervalelor (pe loc, in `findings`): intre ultima latime masurata la care
 * semnalul apare si latimea vecina la care nu apare, cautare binara (`refineEdge`), masurand doar
 * elementele semnalului. Capetele de la marginea intervalului verificat (1400 sau 320 px) raman
 * asa. Daca se termina timpul, semnalul ramane cu capetele masurate si e marcat "aproximativ".
 *
 * Capetele cu acelasi interval de cautat (ex. toate cardurile unui carusel, care se strica la
 * acelasi breakpoint) sunt cautate impreuna: la fiecare latime masuram o singura data elementele
 * tuturor, iar masuratoarea e refolosita de fiecare cautare care ajunge la acea latime.
 */
async function refineFindings(
  page: Page,
  findings: LayoutFinding[],
  widths: number[],
  breakpoints: Breakpoint[],
  resize: Resize,
  outOfTime: () => boolean,
): Promise<void> {
  const hints = transitionPairs(breakpoints);
  const groups = new Map<string, EdgeTask[]>();
  const add = (task: EdgeTask) => {
    const key = `${task.bad}|${task.notBad}`;
    groups.set(key, [...(groups.get(key) ?? []), task]);
  };
  for (const finding of findings) {
    if (finding.widthMin === null || finding.widthMax === null) continue;
    if (stateAt(finding, emptySnapshot) === null) continue;
    const top = widths.indexOf(finding.widthMax);
    if (top > 0)
      add({ finding, side: 'widthMax', bad: finding.widthMax, notBad: widths[top - 1]! });
    const bottom = widths.indexOf(finding.widthMin);
    if (bottom >= 0 && bottom < widths.length - 1) {
      add({ finding, side: 'widthMin', bad: finding.widthMin, notBad: widths[bottom + 1]! });
    }
  }

  for (const tasks of groups.values()) {
    // Derularea depinde doar de latimea paginii: pentru ea nu trebuie masurat niciun element
    const ids = [
      ...new Set(
        tasks.flatMap((t) => (t.finding.kind === 'derulare-orizontala' ? [] : t.finding.ids)),
      ),
    ];
    const measured = new Map<number, LayoutSnapshot>();
    const measure = async (width: number): Promise<LayoutSnapshot> => {
      const known = measured.get(width);
      if (known) return known;
      await resize(width);
      const snap = (await page.evaluate(`(${MEASURE_IDS_SCRIPT})(${JSON.stringify(ids)})`)) as Omit<
        LayoutSnapshot,
        'width'
      >;
      const result = { ...snap, width };
      measured.set(width, result);
      return result;
    };
    for (const task of tasks) {
      const isBad = async (width: number) => stateAt(task.finding, await measure(width)) === 'bad';
      const edge = await refineEdge(task.bad, task.notBad, isBad, hints, outOfTime);
      task.finding[task.side] = edge.width;
      if (!edge.exact) task.finding.details = { ...task.finding.details, approximate: true };
    }
  }
}

/** Masuratori goale: doar ca sa aflam daca un semnal depinde de latime (`stateAt` != null). */
const emptySnapshot: LayoutSnapshot = {
  width: 0,
  viewportWidth: 0,
  viewportHeight: 0,
  scrollX: 0,
  scrollY: 0,
  scrollWidth: 0,
  rootClipsX: false,
  elements: [],
  overflowing: [],
  truncated: false,
};

/**
 * Prin Chrome DevTools Protocol:
 *   - regulile @media ale paginii: pentru fiecare, textul, fisierul CSS din care vine si
 *     conditiile de latime, in pixeli (em si rem sunt convertite de browser);
 *   - daca pagina asculta evenimentul "resize" al ferestrei (scripturi care se refac cand se
 *     schimba latimea; vezi SETTLE_SCRIPT).
 */
async function readPageInfo(
  page: Page,
): Promise<{ medias: MediaRuleInfo[]; resizeListeners: boolean }> {
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send('DOM.enable');
    await cdp.send('CSS.enable');
    const { medias } = await cdp.send('CSS.getMediaQueries');
    let resizeListeners = true;
    try {
      const { result } = await cdp.send('Runtime.evaluate', { expression: 'window' });
      if (result.objectId) {
        const { listeners } = await cdp.send('DOMDebugger.getEventListeners', {
          objectId: result.objectId,
        });
        resizeListeners = listeners.some((l) => l.type === 'resize');
      }
    } catch {
      // Nu stim: presupunem ca pagina asculta (asteptarea mai lunga, dar sigura)
    }
    const pageUrl = page.url();
    const rules = medias.map((media) => ({
      text: media.text,
      source: media.sourceURL && media.sourceURL !== pageUrl ? media.sourceURL : null,
      expressions: (media.mediaList ?? []).flatMap((query) =>
        query.expressions.map((e) => ({
          feature: e.feature,
          // Valoarea exacta in px (ex. 767.98); pentru em / rem, cea calculata de browser
          px: e.unit === 'px' ? e.value : (e.computedLength ?? e.value * 16),
        })),
      ),
    }));
    return { medias: rules, resizeListeners };
  } finally {
    await cdp.detach().catch(() => {});
  }
}

/**
 * Un semnal pastrat dupa re-verificare: masurarea lui, rezultatul de salvat, daca a fost confirmat
 * pe ecran si descrierea elementelor (selectorul, textul si contextul fiecaruia, pentru cautarile
 * de rezerva de mai tarziu, ex. rotirea tintita).
 */
interface Kept {
  finding: LayoutFinding;
  result: LayoutIssueResult;
  verified: boolean;
  described: Map<number, Described>;
}

/**
 * Descrie elementele fiecarui semnal si face capturile. Selectorii si textul nu depind de
 * latime (ii citim o data); pozitiile da, deci pentru fiecare captura fereastra revine la
 * latimea problemei. Straturile fixe (meniuri, bannere) sunt ascunse in capturi, mai putin cel
 * verificat (`verifyInView`).
 * Fiecare captura e protejata separat: una nereusita nu le opreste pe celelalte.
 */
async function describeAndCapture(
  page: Page,
  findings: LayoutFinding[],
  resize: Resize,
  maxScreenshots: number,
  deadline: number,
): Promise<Kept[]> {
  const allIds = [...new Set(findings.flatMap((f) => f.ids))];
  const described = new Map<number, Described>();
  if (allIds.length > 0) {
    const list = (await page.evaluate(
      `(${DESCRIBE_SCRIPT})(${JSON.stringify(allIds)})`,
    )) as Array<Described | null>;
    allIds.forEach((id, i) => {
      const d = list[i];
      if (d) described.set(id, d);
    });
  }

  const results: LayoutIssueResult[] = findings.map((f) => {
    const elements = f.ids
      .map((id) => described.get(id))
      .filter((d): d is Described => Boolean(d))
      .map(({ selector, htmlSnippet, text }) => ({ selector, htmlSnippet, text }));
    return {
      kind: f.kind,
      level: f.level,
      widthMin: f.widthMin,
      widthMax: f.widthMax,
      elements,
      details: f.details,
      boxes: [],
      image: null,
      fingerprint: fingerprintOf(f.kind, elements, f),
    };
  });

  // Re-verificarea "la vedere" si capturile, grupate pe latime: fiecare semnal cu elemente e adus
  // pe ecran, la latimea problemei, si remasurat. Daca pe ecran e in regula, era doar un efect la
  // derulare (ex. o sectiune estompata si deplasata pana ajungi la ea): semnalul dispare. Altfel
  // ramane, iar captura se face chiar atunci (cel mult `maxScreenshots`).
  const candidates = findings
    .map((f, index) => ({ f, index }))
    .filter(
      ({ f }) =>
        f.captureWidth !== null &&
        f.ids.some((id) => described.has(id)) &&
        stateAt(f, emptySnapshot) !== null,
    );
  const byWidth = new Map<number, Array<{ f: LayoutFinding; index: number }>>();
  for (const item of candidates) {
    const list = byWidth.get(item.f.captureWidth!) ?? [];
    list.push(item);
    byWidth.set(item.f.captureWidth!, list);
  }

  const falsePositives = new Set<number>();
  // Semnalele la care am ajuns (verificate, chiar daca fara succes); celelalte au ramas fara timp
  const handled = new Set<number>();
  // Semnalele re-verificate pe ecran (si gasite tot cu defect)
  const verified = new Set<number>();
  let captured = 0;
  // Fila goala pentru compararea pozelor (verificarea vizuala a suprapunerilor), deschisa la nevoie
  let blank: Page | null = null;
  const blankPage = async () => (blank ??= await page.context().newPage());
  for (const [width, items] of byWidth) {
    if (Date.now() > deadline) break;
    try {
      await resize(width);
      for (const { f, index } of items) {
        if (Date.now() > deadline) break;
        // O verificare sau o captura nereusita nu strica restul
        handled.add(index);
        try {
          const outcome = await verifyInView(
            page,
            f,
            results[index]!,
            described,
            width,
            captured < maxScreenshots,
            blankPage,
          );
          if (outcome === 'false-positive') falsePositives.add(index);
          if (outcome === 'captured') captured++;
          if (outcome === 'captured' || outcome === 'kept') verified.add(index);
        } catch {
          // semnalul ramane, fara imagine
        }
      }
    } catch {
      // latimea nu s-a putut pregati: trecem la urmatoarea
    } finally {
      await page.evaluate(SCROLL_TOP_SCRIPT).catch(() => {});
    }
  }
  if (blank) await (blank as Page).close().catch(() => {});
  // S-a terminat timpul inainte sa ajungem la ele: nici re-verificate pe ecran, nici fotografiate
  for (const { index } of candidates) {
    const result = results[index]!;
    if (!handled.has(index) && !result.image && !result.details.captureSkipped) {
      result.details = { ...result.details, captureSkipped: 'time' };
    }
  }
  return results
    .map((result, index) => ({
      finding: findings[index]!,
      result,
      verified: verified.has(index),
      described,
    }))
    .filter((_, index) => !falsePositives.has(index));
}

interface RotationContext {
  /** Masuratorile verificarii de baza (pozitia de inceput a caruselelor), la fiecare latime. */
  base: LayoutSnapshot[];
  medias: MediaRuleInfo[];
  metaViewport: string | null;
  breakpoints: Breakpoint[];
  resize: Resize;
  /** Semnalele deja raportate (nu le raportam din nou). */
  reported: Array<{ finding: LayoutFinding; result: LayoutIssueResult }>;
  /** Cate capturi mai putem face. */
  screenshots: number;
}

/**
 * Caruselele care se rotesc singure: cat verificam, stau pe loc (TIMERS_FREEZE_SCRIPT), deci
 * verificarea de baza vede doar cardurile de la inceput. Aici le rotim pas cu pas (ADVANCE_SCRIPT:
 * timerele oprite ruleaza o data, ca si cum le-ar fi venit momentul) si, la fiecare pozitie noua,
 * refacem aceeasi verificare: masuratori la toate latimile, regulile, capetele exacte,
 * re-verificarea pe ecran si cea vizuala, capturile. Pastram doar semnalele noi (ex. un titlu prea
 * lung pe un card care la inceput era ascuns), marcate cu pozitia la care apar.
 *
 * Ne oprim cand: pagina nu are timere oprite (nimic de rotit, cazul obisnuit: cost zero), pozitia
 * e una deja vazuta (caruselul a revenit la inceput sau nu s-a miscat), dupa MAX_ROTATIONS sau la
 * limita ROTATION_BUDGET_MS. O pozitie neterminata la limita de timp nu da semnale (nu raportam
 * din masuratori incomplete).
 */
async function auditRotations(
  page: Page,
  ctx: RotationContext,
): Promise<{
  found: LayoutIssueResult[];
  dropped: Set<LayoutIssueResult>;
  /** De cate ori au rulat timerele oprite (si cand nu au miscat nimic). */
  rotated: number;
  /** Cate pozitii noi (diferite de cele vazute) au aparut. */
  positions: number;
}> {
  const deadline = Date.now() + ROTATION_BUDGET_MS;
  // De cate ori am rotit caruselele (rotirea tintita continua numaratoarea)
  let rotated = 0;
  const outOfTime = () => Date.now() > deadline;
  const keyOf = (f: LayoutFinding) => `${f.kind}|${[...f.ids].sort((a, b) => a - b).join(',')}`;
  const reportedKeys = new Set(ctx.reported.map((r) => keyOf(r.finding)));
  const reportedPrints = new Set(ctx.reported.map((r) => r.result.fingerprint));
  const baseByWidth = new Map(ctx.base.map((s) => [s.width, s]));
  // Latimile pozitiilor urmatoare: din 120 in 120 px (la verificarea de baza: din 60 in 60, plus
  // breakpoint-urile); capetele exacte le gaseste oricum cautarea binara
  const widths = ctx.base
    .map((s) => s.width)
    .filter((w) => w === MIN_WIDTH || (MAX_WIDTH - w) % ROTATION_STEP === 0);
  const positions = new Set([positionOf(ctx.base[0]!)]);
  let screenshots = ctx.screenshots;
  const found: LayoutIssueResult[] = [];
  // Semnalele de baza fara captura, pentru ca elementul nu se vedea (ex. un card al caruselului
  // aflat atunci in afara lui): le re-verificam cand rotirea il aduce pe ecran
  let waiting = ctx.reported.filter(
    (r) => !r.result.image && r.result.details.captureSkipped === 'not-visible',
  );
  const dropped = new Set<LayoutIssueResult>();

  for (let step = 1; step <= MAX_ROTATIONS && !outOfTime(); step++) {
    await page.evaluate(TIMERS_BEGIN_SCRIPT);
    const ran = (await page.evaluate(ADVANCE_SCRIPT)) as number;
    if (ran === 0) break;
    rotated++;
    await page.evaluate(`(${SETTLE_SCRIPT})(false)`);

    const snapshots: LayoutSnapshot[] = [];
    for (const width of widths) {
      if (outOfTime()) break;
      await ctx.resize(width);
      const measured = (await page.evaluate(`(${MEASURE_SCRIPT})(${MAX_ELEMENTS})`)) as Omit<
        LayoutSnapshot,
        'width'
      >;
      snapshots.push({ ...measured, width });
      // La prima latime vedem daca pozitia e noua: altfel nu are rost sa masuram mai departe
      if (snapshots.length === 1) {
        const position = positionOf(snapshots[0]!);
        if (positions.has(position)) break;
        positions.add(position);
      }
    }
    if (snapshots.length < widths.length) break;

    // Doar semnalele noi, cu cel putin un element mutat de rotire (restul paginii e cum a fost
    // la verificarea de baza, deci semnalele lui au fost deja judecate)
    const moved = movedElements(snapshots, baseByWidth);

    // Semnalele de baza care asteapta: daca elementul lor s-a mutat, poate acum se vede
    const retry = waiting.filter((w) => w.finding.ids.some((id) => moved.has(id)));
    if (retry.length > 0) {
      const checked = await describeAndCapture(
        page,
        retry.map((w) => w.finding),
        ctx.resize,
        screenshots,
        deadline,
      );
      const done = new Set<LayoutFinding>();
      for (const w of retry) {
        const now = checked.find((c) => c.finding === w.finding);
        if (!now) {
          // Pe ecran e in regula: nu era un defect vizibil (ca la verificarea de baza)
          dropped.add(w.result);
          done.add(w.finding);
        } else if (now.verified && now.result.image) {
          w.result.image = now.result.image;
          w.result.boxes = now.result.boxes;
          const { captureSkipped: _skipped, ...details } = w.result.details;
          w.result.details = {
            ...details,
            ...(now.result.details.edgeX !== undefined ? { edgeX: now.result.details.edgeX } : {}),
            capturedAfterRotation: rotated,
          };
          screenshots--;
          done.add(w.finding);
        }
      }
      waiting = waiting.filter((w) => !done.has(w.finding));
    }
    // (o pereche cu doua intervale o verificam o singura data)
    const byKey = new Map<string, LayoutFinding>();
    for (const f of detectLayoutIssues(snapshots, ctx.medias, ctx.metaViewport)) {
      if (!f.ids.some((id) => moved.has(id)) || reportedKeys.has(keyOf(f))) continue;
      if (!byKey.has(keyOf(f))) byKey.set(keyOf(f), f);
    }
    const findings = [...byKey.values()];
    if (findings.length === 0) continue;
    // Intai re-verificarea pe ecran (cele mai multe dispar), apoi capetele exacte, doar pentru
    // cele ramase
    // Raportam doar ce s-a confirmat pe ecran: la limita de timp, restul ramane neraportat
    const kept = (
      await describeAndCapture(page, findings, ctx.resize, screenshots, deadline)
    ).filter((k) => k.verified);
    const keptFindings = kept.map((k) => k.finding);
    await refineFindings(page, keptFindings, widths, ctx.breakpoints, ctx.resize, outOfTime);
    for (const { finding, result } of kept) {
      reportedKeys.add(keyOf(finding));
      if (reportedPrints.has(result.fingerprint)) continue;
      reportedPrints.add(result.fingerprint);
      result.widthMin = finding.widthMin;
      result.widthMax = finding.widthMax;
      result.details = { ...result.details, ...finding.details, rotation: step };
      if (result.image) screenshots--;
      found.push(result);
    }
  }
  return { found, dropped, rotated, positions: positions.size - 1 };
}

/**
 * Rotirea tintita, pentru capturile lipsa. Un semnal confirmat, dar fara captura pentru ca
 * elementul nu se vedea (`captureSkipped: 'not-visible'`), e de obicei pe un card de carusel aflat
 * in afara lui la latimea problemei. Exemplu masurat pe primaria-iasi.ro: dupa ingustarea ferestrei
 * (1400 -> 320 px), caruselul Owl isi reface banda si sare la alt card; inapoi la 640 px, cardul cu
 * problema ramane in stanga, in afara ecranului.
 *
 * Pentru fiecare latime a capturilor lipsa: fereastra la acea latime, apoi caruselul rotit card cu
 * card (ADVANCE_SCRIPT, aceeasi rotire ca in `auditRotations`) si, dupa fiecare pas, doar
 * verificarea rapida "se vede acum elementul?" (SHOWN_SCRIPT), fara masuratorile intregii pagini.
 * Cand se vede: aceeasi re-verificare pe ecran ca la inceput (`verifyInView`), apoi captura; daca pe
 * ecran e in regula, semnalul dispare (ca la re-verificarea obisnuita). Captura e marcata cu
 * numarul de rotiri (`capturedAfterRotation`), ca omul sa stie ca trebuie sa astepte caruselul.
 *
 * Ne oprim cand toate semnalele de la acea latime au captura, cand nu e nimic de rotit, cand
 * elementele revin la o pozitie deja vazuta (tura completa), dupa MAX_HIDDEN_STEPS pasi sau la
 * limita HIDDEN_BUDGET_MS. Cost zero pe paginile fara astfel de semnale. `rotated` = de cate ori
 * au fost deja rotite caruselele (de `auditRotations`): numaratoarea continua de acolo.
 * Intoarce semnalele care, aduse pe ecran, s-au dovedit in regula (de scos din raport).
 */
async function captureHidden(
  page: Page,
  waiting: Kept[],
  resize: Resize,
  screenshots: number,
  rotated: number,
): Promise<Set<LayoutIssueResult>> {
  const dropped = new Set<LayoutIssueResult>();
  // Fara capturi ramase: motivul e limita, nu elementul
  const markLimit = () => {
    for (const w of waiting) {
      if (!w.result.image && !dropped.has(w.result)) {
        w.result.details = { ...w.result.details, captureSkipped: 'limit' };
      }
    }
  };
  if (waiting.length === 0) return dropped;
  if (screenshots <= 0) {
    markLimit();
    return dropped;
  }
  const deadline = Date.now() + HIDDEN_BUDGET_MS;
  const outOfTime = () => Date.now() > deadline;
  const byWidth = new Map<number, Kept[]>();
  for (const w of waiting) {
    if (w.finding.captureWidth === null) continue;
    const list = byWidth.get(w.finding.captureWidth) ?? [];
    list.push(w);
    byWidth.set(w.finding.captureWidth, list);
  }
  let blank: Page | null = null;
  const blankPage = async () => (blank ??= await page.context().newPage());

  for (const [width, items] of byWidth) {
    if (outOfTime() || screenshots <= 0) break;
    let left = items;
    try {
      await resize(width);
      const positions = new Set<string>();
      for (let step = 0; step <= MAX_HIDDEN_STEPS && left.length > 0; step++) {
        if (outOfTime() || screenshots <= 0) break;
        // Pasul 0: poate elementul se vede deja (ex. dupa rotirile din `auditRotations`)
        if (step > 0) {
          await page.evaluate(TIMERS_BEGIN_SCRIPT);
          const ran = (await page.evaluate(ADVANCE_SCRIPT)) as number;
          if (ran === 0) break;
          rotated++;
          await page.evaluate(`(${SETTLE_SCRIPT})(false)`);
        }
        const groups = left.map((w) => {
          const ids = w.finding.ids.filter((id) => w.described.has(id));
          return { ids, fallbacks: fallbacksFor(ids, w.described) };
        });
        const { shown, position } = (await page.evaluate(
          `(${SHOWN_SCRIPT})(${JSON.stringify(groups)})`,
        )) as { shown: boolean[]; position: string };
        // Aceeasi pozitie ca la un pas anterior: tura completa (sau rotirea nu le misca)
        if (positions.has(position)) break;
        positions.add(position);

        const done = new Set<Kept>();
        for (const [i, w] of left.entries()) {
          if (!shown[i] || outOfTime() || screenshots <= 0) continue;
          // O verificare sau o captura nereusita nu strica restul
          try {
            const outcome = await verifyInView(
              page,
              w.finding,
              w.result,
              w.described,
              width,
              true,
              blankPage,
            );
            if (outcome === 'false-positive') {
              dropped.add(w.result);
              done.add(w);
            } else if (outcome === 'captured') {
              const { captureSkipped: _skipped, ...details } = w.result.details;
              w.result.details =
                rotated > 0 ? { ...details, capturedAfterRotation: rotated } : details;
              screenshots--;
              done.add(w);
            }
          } catch {
            // semnalul ramane, fara imagine
          }
        }
        left = left.filter((w) => !done.has(w));
      }
    } catch {
      // latimea nu s-a putut pregati: trecem la urmatoarea
    } finally {
      await page.evaluate(SCROLL_TOP_SCRIPT).catch(() => {});
    }
  }
  if (blank) await (blank as Page).close().catch(() => {});
  if (screenshots <= 0) markLimit();
  return dropped;
}

/**
 * Elementele mutate de rotire: la cel putin o latime, partea lor vizibila difera de cea de la
 * verificarea de baza (alt loc pe orizontala, alta marime sau atunci nu se vedeau deloc). O simpla
 * coborare sau urcare nu conteaza: cand caruselul isi schimba putin inaltimea, tot ce e sub el se
 * muta pe verticala, fara sa fie parte din carusel.
 */
function movedElements(
  snapshots: LayoutSnapshot[],
  baseByWidth: Map<number, LayoutSnapshot>,
): Set<number> {
  const moved = new Set<number>();
  const shape = (e: LayoutSnapshot['elements'][number]) =>
    e.visible.map((r) => [r[0], r[2], r[3]].map(Math.round).join(',')).join(';');
  for (const snap of snapshots) {
    const base = baseByWidth.get(snap.width);
    const before = new Map((base?.elements ?? []).map((e) => [e.id, shape(e)]));
    for (const e of snap.elements) {
      if (before.get(e.id) !== shape(e)) moved.add(e.id);
    }
  }
  return moved;
}

/**
 * Pozitia elementelor la o latime, pe scurt (numarul si partea vizibila a fiecaruia, rotunjite):
 * doua masuratori cu aceeasi pozitie inseamna ca nimic nu s-a miscat.
 */
function positionOf(snapshot: LayoutSnapshot): string {
  return snapshot.elements
    .map((e) => `${e.id}:${e.visible.map((r) => r.map(Math.round).join(',')).join(';')}`)
    .join('|');
}

/** Rezervele elementelor (selectorul si textul), pentru cele refacute de pagina. */
function fallbacksFor(ids: number[], described: Map<number, Described>): Fallback[] {
  return ids.map((id) => {
    const d = described.get(id);
    return d ? { selector: d.selector, text: d.text, context: d.context } : null;
  });
}

/**
 * Re-verificarea "la vedere" a unui semnal, la latimea curenta: aduce elementul pe ecran
 * (REVEAL_SCRIPT), il remasoara si, daca defectul ramane, il fotografiaza. Pe durata pozelor,
 * straturile puse peste pagina (elemente fixe, antet lipit) sunt ascunse (OVERLAYS_SCRIPT).
 *   - 'false-positive': pe ecran elementul e in regula (era un efect la derulare); la o
 *                       suprapunere, unul dintre elemente nu se vede in zona comuna; la un
 *                       continut taiat, partea taiata era goala (verificarea vizuala,
 *                       `visual-check.ts`: ex. un card opac din fata acopera textul, sau doar
 *                       spatiul liber de sub litere trece de marginea containerului);
 *   - 'captured':       defectul ramane si are captura;
 *   - 'kept':           defectul ramane pe ecran, fara captura (limita de capturi: motivul
 *                       `captureSkipped: 'limit'`, sau captura nereusita);
 *   - 'not-shown':      elementul nu se vedea pe ecran: semnalul ramane cum a fost gasit, fara
 *                       re-verificare si fara captura.
 */
async function verifyInView(
  page: Page,
  f: LayoutFinding,
  result: LayoutIssueResult,
  described: Map<number, Described>,
  width: number,
  capture: boolean,
  blankPage: () => Promise<Page>,
): Promise<'false-positive' | 'captured' | 'kept' | 'not-shown'> {
  const ids = f.ids.filter((id) => described.has(id));
  const shown = (await page.evaluate(
    `(${REVEAL_SCRIPT})(${JSON.stringify(ids)}, ${JSON.stringify(fallbacksFor(ids, described))})`,
  )) as boolean;
  if (!shown) {
    result.details = { ...result.details, captureSkipped: 'not-visible' };
    return 'not-shown';
  }
  // Derularea depinde doar de latimea paginii; celelalte, de elementele semnalului
  const measuredIds = f.kind === 'derulare-orizontala' ? [] : f.ids;
  const snap = (await page.evaluate(
    `(${MEASURE_IDS_SCRIPT})(${JSON.stringify(measuredIds)}, ${JSON.stringify(fallbacksFor(measuredIds, described))})`,
  )) as Omit<LayoutSnapshot, 'width'>;
  if (stateAt(f, { ...snap, width }) === 'good') return 'false-positive';
  // Straturile puse peste pagina (banner de cookie-uri, antet fix) pot sta chiar peste element
  // acum, ca e adus pe ecran: le ascundem pe durata pozelor si a capturii
  const hideOverlays = (hide: boolean) =>
    page.evaluate(
      `(${OVERLAYS_SCRIPT})(${JSON.stringify(ids)}, ${JSON.stringify(fallbacksFor(ids, described))}, ${hide})`,
    );
  try {
    await hideOverlays(true);
    return await checkAndCapture(page, f, result, described, width, capture, blankPage, snap);
  } finally {
    await hideOverlays(false).catch(() => {});
  }
}

/**
 * Partea cu poze a re-verificarii "la vedere" (`verifyInView`), cu straturile de deasupra
 * paginii ascunse: verificarea vizuala a suprapunerilor si a continutului taiat, apoi captura.
 */
async function checkAndCapture(
  page: Page,
  f: LayoutFinding,
  result: LayoutIssueResult,
  described: Map<number, Described>,
  width: number,
  capture: boolean,
  blankPage: () => Promise<Page>,
  snap: Omit<LayoutSnapshot, 'width'>,
): Promise<'false-positive' | 'captured' | 'kept'> {
  // Suprapunerile: se vad si in imagine? (un card opac din fata poate acoperi textul din spate)
  if (f.kind === 'elemente-suprapuse') {
    const region = overlapRegion(snap.elements, f.ids[0]!, f.ids[1]!);
    if (region) {
      const visible = await overlapVisible(page, await blankPage(), {
        ids: [f.ids[0]!, f.ids[1]!],
        fallbacks: fallbacksFor([f.ids[0]!, f.ids[1]!], described) as [Fallback, Fallback],
        region,
      });
      if (visible === false) return 'false-positive';
    }
  }
  // Continutul taiat: era ceva desenat in partea taiata?
  if (f.kind === 'iese-din-container' || f.kind === 'taiat-la-marginea-paginii') {
    const e = snap.elements.find((el) => el.id === f.ids[0]);
    const clipBox =
      f.kind === 'iese-din-container' ? e?.clip?.box : e && edgeBox({ ...snap, width }, e);
    if (e && clipBox) {
      const visible = await clippedContentVisible(page, await blankPage(), {
        id: f.ids[0]!,
        fallback: fallbacksFor([f.ids[0]!], described)[0]!,
        rects: e.rects,
        clipBox,
      });
      if (visible === false) return 'false-positive';
    }
  }
  if (!capture) {
    // Defectul e confirmat pe ecran, dar am atins limita capturilor pe pagina
    result.details = { ...result.details, captureSkipped: 'limit' };
    return 'kept';
  }
  return (await captureFinding(page, f, result, described, width)) ? 'captured' : 'kept';
}

/**
 * Captura unui semnal, la latimea curenta a ferestrei: gaseste elementele (sau, daca pagina le-a
 * refacut ori nu se mai vad, o copie vizibila a lor), decupeaza zona din jurul lor si o
 * fotografiaza. false = elementul nu se vedea (motivul e trecut in detaliile semnalului).
 */
async function captureFinding(
  page: Page,
  f: LayoutFinding,
  result: LayoutIssueResult,
  described: Map<number, Described>,
  width: number,
): Promise<boolean> {
  const ids = f.ids.filter((id) => described.has(id));
  // Daca pagina a refacut elementul intre timp, il gasim dupa selector si text
  const fallbacks = fallbacksFor(ids, described);
  const now = (await page.evaluate(
    `(${DESCRIBE_SCRIPT})(${JSON.stringify(ids)}, ${JSON.stringify(fallbacks)})`,
  )) as Array<Described | null>;
  // Derularea: conteaza elementul intreg (ex. containerul prea lat), nu doar textul lui
  const whole = f.kind === 'derulare-orizontala';
  const boxes = now
    .filter((d): d is Described => Boolean(d))
    .map((d) => (whole ? d.elementBox : d.box));
  const pageSize = (await page.evaluate(
    '[document.documentElement.scrollWidth, document.documentElement.scrollHeight, document.documentElement.clientWidth]',
  )) as [number, number, number];
  const crop = boxes.length > 0 ? cropAround(boxes, pageSize[0], pageSize[1]) : null;
  if (!crop) {
    result.details = { ...result.details, captureSkipped: 'not-visible' };
    return false;
  }
  const data = await page.screenshot({
    type: 'jpeg',
    quality: CROP_QUALITY,
    fullPage: true,
    clip: { x: crop[0], y: crop[1], width: crop[2], height: crop[3] },
  });
  result.image = { data, format: 'jpeg', width: crop[2], height: crop[3], viewportWidth: width };
  result.boxes = boxes.map((b) => toImageBox(b, crop)).filter((b): b is ElementBox => !!b);
  // Linia "marginea ecranului" (ce e dincolo se vede deruland): nu si la elementele fixe
  if (
    f.kind === 'derulare-orizontala' ||
    (f.kind === 'taiat-la-marginea-paginii' && !result.details.fixedLayer)
  ) {
    const edge = pageSize[2] - crop[0];
    if (edge > 0 && edge < crop[2]) result.details = { ...result.details, edgeX: edge };
  }
  return true;
}

/**
 * Zona in care se suprapun doua elemente (cea mai mare intersectie a partilor lor vizibile), in
 * coordonatele paginii. null = nu se mai suprapun sau lipseste unul.
 */
function overlapRegion(elements: LayoutSnapshot['elements'], a: number, b: number): Rect | null {
  const ea = elements.find((e) => e.id === a);
  const eb = elements.find((e) => e.id === b);
  if (!ea || !eb) return null;
  let best: Rect | null = null;
  for (const ra of ea.visible) {
    for (const rb of eb.visible) {
      const x = Math.max(ra[0], rb[0]);
      const y = Math.max(ra[1], rb[1]);
      const w = Math.min(ra[0] + ra[2], rb[0] + rb[2]) - x;
      const h = Math.min(ra[1] + ra[3], rb[1] + rb[3]) - y;
      if (w > 0 && h > 0 && (!best || w * h > best[2] * best[3])) best = [x, y, w, h];
    }
  }
  return best;
}

/** Zona capturii: chenarul tuturor elementelor, cu margine, in interiorul paginii. */
export function cropAround(boxes: Rect[], pageWidth: number, pageHeight: number): Rect | null {
  const x0 = Math.max(0, Math.min(...boxes.map((b) => b[0])) - CROP_MARGIN);
  const y0 = Math.max(0, Math.min(...boxes.map((b) => b[1])) - CROP_MARGIN);
  const x1 = Math.min(pageWidth, Math.max(...boxes.map((b) => b[0] + b[2])) + CROP_MARGIN);
  const y1 = Math.min(
    pageHeight,
    Math.max(...boxes.map((b) => b[1] + b[3])) + CROP_MARGIN,
    y0 + CROP_MAX_HEIGHT,
  );
  if (x1 - x0 < 1 || y1 - y0 < 1) return null;
  return [x0, y0, x1 - x0, y1 - y0];
}

/** Chenarul unui element in coordonatele capturii (null = in afara ei). */
function toImageBox(box: Rect, crop: Rect): ElementBox | null {
  const x = Math.max(0, box[0] - crop[0]);
  const y = Math.max(0, box[1] - crop[1]);
  const right = Math.min(crop[2], box[0] + box[2] - crop[0]);
  const bottom = Math.min(crop[3], box[1] + box[3] - crop[1]);
  if (right <= x || bottom <= y) return null;
  return { x, y, width: right - x, height: bottom - y };
}

/**
 * Amprenta semnalului: acelasi tip pe aceleasi elemente da aceeasi amprenta in scanari
 * diferite (pentru comparatia inainte / dupa). Semnalele fara elemente (ex. meta viewport,
 * media queries) se recunosc dupa detaliile lor.
 */
function fingerprintOf(kind: string, elements: LayoutElement[], finding: LayoutFinding): string {
  const parts =
    elements.length > 0
      ? elements.map((e) => e.selector).sort()
      : [JSON.stringify(finding.details.rules ?? finding.details.metaViewport ?? '')];
  return createHash('sha256')
    .update([kind, ...parts].join('|'))
    .digest('hex')
    .slice(0, 16);
}
