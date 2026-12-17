/**
 * Comanda `npm run studiu:rezumat -- --lista <site-uri.json> --stare <rezultate.json>`: citeste
 * din baza de date scanarile studiului si scrie cifrele agregate in
 * apps/web/src/data/studiu-empiric.json, de unde le ia pagina "Studiu empiric".
 *
 * Doar citeste din baza de date. Calculul e in `study/summary.ts`.
 */
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { REMEDIATIONS } from '@ro-a11y/catalog';
import {
  studySummarySchema,
  type LayoutIssueKind,
  type LayoutLevel,
  type StudySummary,
} from '@ro-a11y/shared';
import { env } from './config/env';
import { createPrismaClient } from './db/prisma';
import { DEFAULT_STUDY_OPTIONS, type StudySite, type StudyState } from './study/study';
import { displayName, summarize, type PageData } from './study/summary';

const { values } = parseArgs({
  options: { lista: { type: 'string' }, stare: { type: 'string' } },
});
if (!values.lista || !values.stare) {
  console.error('Folosire: npm run studiu:rezumat -- --lista <fisier.json> --stare <fisier.json>');
  process.exit(1);
}
const base = process.env.INIT_CWD ?? process.cwd();
const readJson = async <T>(path: string) =>
  JSON.parse(await readFile(resolve(base, path), 'utf8')) as T;

const list = await readJson<Array<StudySite & { exclude?: boolean }>>(values.lista);
const state = await readJson<StudyState>(values.stare);
const output = fileURLToPath(new URL('../../web/src/data/studiu-empiric.json', import.meta.url));

const included = list.filter((site) => !site.exclude);
const done = included.flatMap((site) => {
  const result = state.sites[site.code];
  return result?.status === 'done' ? [{ site, result }] : [];
});
const originals = done.flatMap(({ site, result }) =>
  result.scans
    .filter((scan) => scan.status === 'completed')
    .map((scan) => ({ ...scan, site: site.code })),
);
const completedRepeats = (scanId: string) =>
  (state.repeats[scanId] ?? []).filter((r) => r.status === 'completed').map((r) => r.scanId);
const enoughRepeats = (scanId: string) =>
  completedRepeats(scanId).length >= DEFAULT_STUDY_OPTIONS.repeats;
const ids = originals.flatMap((scan) => [scan.scanId, ...completedRepeats(scan.scanId)]);

const db = createPrismaClient(env.DATABASE_URL);
const rows = await db.scan.findMany({
  where: { id: { in: ids } },
  select: {
    id: true,
    startedAt: true,
    finishedAt: true,
    engineVersion: true,
    browserVersion: true,
    ruleResults: {
      where: { category: { in: ['violation', 'incomplete'] } },
      select: {
        axeRuleId: true,
        category: true,
        impact: true,
        wcagCriteria: true,
        _count: { select: { affectedElements: true } },
      },
    },
    layout: { select: { error: true, issues: { select: { kind: true, level: true } } } },
  },
});
await db.$disconnect();

const byId = new Map(rows.map((row) => [row.id, row]));
function scanRow(id: string) {
  const row = byId.get(id);
  if (!row) throw new Error(`Scanarea ${id} din fisierul de stare nu e in baza de date.`);
  return row;
}
const wcagViolations = (id: string) =>
  scanRow(id).ruleResults.filter((r) => r.category === 'violation' && r.wcagCriteria.length > 0);

const pages: PageData[] = originals.map(({ scanId, site }) => {
  const row = scanRow(scanId);
  return {
    scanId,
    site,
    violations: wcagViolations(scanId).map((r) => ({
      ruleId: r.axeRuleId,
      criteria: r.wcagCriteria,
      impact: r.impact,
      elements: r._count.affectedElements,
    })),
    undecided: row.ruleResults.filter((r) => r.category === 'incomplete').length,
    layout:
      row.layout && row.layout.error === null
        ? row.layout.issues.map((i) => ({
            kind: i.kind as LayoutIssueKind,
            level: i.level as LayoutLevel,
          }))
        : null,
  };
});

const titles = new Map(REMEDIATIONS.map((r) => [r.axeRuleId, r.titleRo]));
const distinct = (list: Array<string | null>) =>
  [...new Set(list.filter((v) => v !== null))].sort();
const times = rows.flatMap((r) => [r.startedAt, r.finishedAt]).filter((d) => d !== null);
const stamps = times.map((d) => d.getTime());
const scanned = done.flatMap(({ result }) => result.scans);
const describeSite = (site: StudySite) => ({ name: displayName(site.name), url: site.url });

const summary: StudySummary = studySummarySchema.parse({
  complete:
    done.length === included.length &&
    scanned.every((s) => s.status === 'completed' && !s.redo) &&
    originals.every((s) => !s.rotations || enoughRepeats(s.scanId)),
  generatedAt: new Date().toISOString(),
  scannedFrom: new Date(stamps.reduce((a, b) => Math.min(a, b))).toISOString(),
  scannedTo: new Date(stamps.reduce((a, b) => Math.max(a, b))).toISOString(),
  engineVersions: distinct(rows.map((r) => r.engineVersion)),
  browserVersions: distinct(rows.map((r) => r.browserVersion)),
  sites: done.map(({ site, result }) => ({
    ...describeSite(site),
    pages: result.scans.filter((s) => s.status === 'completed').length,
  })),
  excluded: list.filter((site) => site.exclude).map(describeSite),
  ...summarize({
    pages,
    repeated: originals
      .filter((s) => enoughRepeats(s.scanId))
      .map((s) =>
        [s.scanId, ...completedRepeats(s.scanId)].map((id) =>
          wcagViolations(id).map((r) => r.axeRuleId),
        ),
      ),
    ruleTitle: (id) => titles.get(id) ?? id,
  }),
});

await mkdir(dirname(output), { recursive: true });
await writeFile(output, `${JSON.stringify(summary, null, 2)}\n`);
console.log(
  `Rezumat scris: ${summary.sites.length} site-uri, ${summary.pages} pagini, ` +
    `${summary.stability.pages} pagini repetate${summary.complete ? '' : ' (date provizorii)'}.`,
);
