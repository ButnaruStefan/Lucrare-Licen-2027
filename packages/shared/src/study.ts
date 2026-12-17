/**
 * Rezumatul studiului empiric: doar cifre agregate pe tot segmentul, plus lista site-urilor
 * (anexa). Rezultatele nu sunt legate de numele unei universitati.
 *
 * Scris de `npm run studiu:rezumat` (apps/api/src/study-summary.ts) in
 * apps/web/src/data/studiu-empiric.json si citit de pagina "Studiu empiric" din interfata.
 */
import { z } from 'zod';
import { LAYOUT_ISSUE_KINDS } from './layout';
import { IMPACTS } from './scans';

const count = z.number().int().min(0);

export const studySummarySchema = z.object({
  /** false = studiul inca ruleaza (pagini sau repetari lipsa): cifrele sunt provizorii. */
  complete: z.boolean(),
  generatedAt: z.string(),
  scannedFrom: z.string(),
  scannedTo: z.string(),
  engineVersions: z.array(z.string()),
  browserVersions: z.array(z.string()),
  sites: z.array(z.object({ name: z.string(), url: z.string(), pages: count })),
  excluded: z.array(z.object({ name: z.string(), url: z.string() })),
  pages: count,
  /** Paginile cu cel putin o problema WCAG detectata automat. */
  pagesWithWcag: count,
  /** Site-urile care au o aceeasi problema WCAG pe toate paginile scanate. */
  sitesWithSharedProblem: count,
  /** Elementele afectate de problemele WCAG, pe toate paginile. */
  affectedElements: count,
  /** Paginile cu cel putin o regula pe care motorul n-a putut-o decide. */
  pagesWithUndecided: count,
  /** Mediana numarului de reguli WCAG diferite cu probleme pe o pagina. */
  medianRulesPerPage: z.number(),
  /** Cate pagini au 0, 1, 2... reguli WCAG cu probleme. */
  rulesPerPage: z.array(z.object({ rules: count, pages: count })),
  /** Paginile dupa cea mai grava problema WCAG (null = nicio problema). */
  worstImpact: z.array(z.object({ impact: z.enum(IMPACTS).nullable(), pages: count })),
  /** Media regulilor pe pagina, cate o valoare pe site, crescator, fara nume. */
  siteAverages: z.array(z.object({ average: z.number() })),
  rules: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      criteria: z.array(z.string()),
      impact: z.enum(IMPACTS).nullable(),
      pages: count,
      sites: count,
    }),
  ),
  layout: z.object({
    /** Paginile la care verificarea aspectului a reusit. */
    pages: count,
    pagesWithVisible: count,
    kinds: z.array(
      z.object({
        kind: z.enum(LAYOUT_ISSUE_KINDS),
        /** Pagini cu cel putin un semnal care se vede sigur. */
        visible: count,
        /** Pagini care au doar semnale de confirmat. */
        possible: count,
      }),
    ),
  }),
  /** Paginile cu continut care se schimba singur, scanate de 3 ori. */
  stability: z.object({ pages: count, sameRules: count }),
});

export type StudySummary = z.infer<typeof studySummarySchema>;
