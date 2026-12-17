/**
 * Calculul rezumatului studiului empiric, separat de baza de date ca sa poata fi testat.
 * Folosit de `src/study-summary.ts` (comanda `npm run studiu:rezumat`).
 *
 * Reguli:
 *   - fiecare pagina conteaza o singura data (scanarea originala; repetarile doar la stabilitate);
 *   - "problema WCAG" = regula axe cu rezultat `violation` si cel putin un criteriu WCAG; bunele
 *     practici axe nu intra in cifre;
 *   - cifrele sunt agregate: numele universitatilor apar doar in lista, fara rezultate langa ele.
 */
import type { Impact, LayoutIssueKind, LayoutLevel, StudySummary } from '@ro-a11y/shared';

export interface PageData {
  scanId: string;
  /** Codul site-ului din lista studiului. */
  site: string;
  /** Regulile WCAG cu probleme. */
  violations: Array<{
    ruleId: string;
    criteria: string[];
    impact: Impact | null;
    elements: number;
  }>;
  /** Cate reguli n-a putut decide motorul. */
  undecided: number;
  /** null = verificarea aspectului nu a reusit. */
  layout: Array<{ kind: LayoutIssueKind; level: LayoutLevel }> | null;
}

export interface SummaryInput {
  pages: PageData[];
  /** Pentru fiecare pagina repetata: regulile WCAG gasite la fiecare scanare (prima + repetarile). */
  repeated: string[][][];
  ruleTitle: (ruleId: string) => string;
}

type SummaryNumbers = Omit<
  StudySummary,
  | 'complete'
  | 'generatedAt'
  | 'scannedFrom'
  | 'scannedTo'
  | 'engineVersions'
  | 'browserVersions'
  | 'sites'
  | 'excluded'
>;

const IMPACT_ORDER: Array<Impact | null> = ['critical', 'serious', 'moderate', 'minor', null];

export function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

/** Cea mai grava valoare din lista (null = lista goala). */
function worst(impacts: Array<Impact | null>): Impact | null {
  return IMPACT_ORDER.find((impact) => impact !== null && impacts.includes(impact)) ?? null;
}

export function summarize({ pages, repeated, ruleTitle }: SummaryInput): SummaryNumbers {
  const ruleCounts = pages.map((page) => page.violations.length);
  const bySite = new Map<string, PageData[]>();
  for (const page of pages) bySite.set(page.site, [...(bySite.get(page.site) ?? []), page]);

  const rules = new Map<
    string,
    { criteria: string[]; impacts: Array<Impact | null>; pages: number; sites: Set<string> }
  >();
  for (const page of pages) {
    for (const v of page.violations) {
      const rule = rules.get(v.ruleId) ?? {
        criteria: v.criteria,
        impacts: [],
        pages: 0,
        sites: new Set<string>(),
      };
      rule.pages += 1;
      rule.impacts.push(v.impact);
      rule.sites.add(page.site);
      rules.set(v.ruleId, rule);
    }
  }

  const sharesProblem = (sitePages: PageData[]) => {
    const [first, ...rest] = sitePages.map((p) => new Set(p.violations.map((v) => v.ruleId)));
    return [...first!].some((id) => rest.every((set) => set.has(id)));
  };

  const withLayout = pages.filter((page) => page.layout !== null);
  const kinds = [...new Set(withLayout.flatMap((page) => page.layout!.map((i) => i.kind)))];
  const hasSignal = (page: PageData, level: LayoutLevel, kind?: LayoutIssueKind) =>
    page.layout!.some((i) => i.level === level && (kind === undefined || i.kind === kind));

  return {
    pages: pages.length,
    pagesWithWcag: ruleCounts.filter((n) => n > 0).length,
    sitesWithSharedProblem: [...bySite.values()].filter(sharesProblem).length,
    affectedElements: pages
      .flatMap((page) => page.violations)
      .reduce((sum, v) => sum + v.elements, 0),
    pagesWithUndecided: pages.filter((page) => page.undecided > 0).length,
    medianRulesPerPage: median(ruleCounts),
    rulesPerPage: Array.from({ length: Math.max(0, ...ruleCounts) + 1 }, (_, n) => ({
      rules: n,
      pages: ruleCounts.filter((c) => c === n).length,
    })),
    worstImpact: IMPACT_ORDER.map((impact) => ({
      impact,
      pages: pages.filter((page) => worst(page.violations.map((v) => v.impact)) === impact).length,
    })),
    siteAverages: [...bySite.values()]
      .map((list) => list.reduce((sum, p) => sum + p.violations.length, 0) / list.length)
      .sort((a, b) => a - b)
      .map((average) => ({ average: Math.round(average * 100) / 100 })),
    rules: [...rules]
      .map(([id, rule]) => ({
        id,
        title: ruleTitle(id),
        criteria: rule.criteria,
        impact: worst(rule.impacts),
        pages: rule.pages,
        sites: rule.sites.size,
      }))
      .sort((a, b) => b.pages - a.pages || a.id.localeCompare(b.id)),
    layout: {
      pages: withLayout.length,
      pagesWithVisible: withLayout.filter((page) => hasSignal(page, 'visible')).length,
      kinds: kinds
        .map((kind) => ({
          kind,
          visible: withLayout.filter((p) => hasSignal(p, 'visible', kind)).length,
          possible: withLayout.filter(
            (p) => !hasSignal(p, 'visible', kind) && hasSignal(p, 'possible', kind),
          ).length,
        }))
        .filter((k) => k.visible + k.possible > 0)
        .sort((a, b) => b.visible - a.visible || b.possible - a.possible),
    },
    stability: {
      pages: repeated.length,
      sameRules: repeated.filter((runs) => {
        const keys = runs.map((ids) => [...ids].sort().join(' '));
        return keys.every((key) => key === keys[0]);
      }).length,
    },
  };
}

const SMALL_WORDS = new Set(['de', 'din', 'și', 'a', 'al', 'în', 'la', 'pentru', 'cel']);

/** Numele oficial (scris cu majuscule, cu sedila) in forma obisnuita, cu virgula sub s si t. */
export function displayName(official: string): string {
  const text = official
    .trim()
    .replaceAll('Ş', 'Ș')
    .replaceAll('ş', 'ș')
    .replaceAll('Ţ', 'Ț')
    .replaceAll('ţ', 'ț')
    .replaceAll('"', '”')
    .toLocaleLowerCase('ro-RO');
  return text
    .split(' ')
    .map((word, i) =>
      i > 0 && SMALL_WORDS.has(word)
        ? word
        : word === 'i' // "Regele Mihai I"
          ? 'I'
          : word.replace(
              /(^|[-.„])(\p{L})/gu,
              (_, before: string, letter: string) => before + letter.toLocaleUpperCase('ro-RO'),
            ),
    )
    .join(' ');
}
