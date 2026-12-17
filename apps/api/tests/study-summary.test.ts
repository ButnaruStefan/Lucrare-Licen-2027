/**
 * Teste pentru calculul rezumatului studiului empiric (`src/study/summary.ts`), pe date mici
 * scrise de mana, si pentru fisierul citit de pagina "Studiu empiric".
 */
import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { studySummarySchema } from '@ro-a11y/shared';
import { displayName, median, summarize, type PageData } from '../src/study/summary';

const contrast = { ruleId: 'color-contrast', criteria: ['1.4.3'], impact: 'serious', elements: 5 };
const alt = { ruleId: 'image-alt', criteria: ['1.1.1'], impact: 'critical', elements: 2 };

function page(scanId: string, site: string, over: Partial<PageData> = {}): PageData {
  return { scanId, site, violations: [], undecided: 0, layout: [], ...over };
}

const PAGES = [
  page('1', 'A', { violations: [contrast, alt] as PageData['violations'], undecided: 1 }),
  page('2', 'A', {
    violations: [contrast] as PageData['violations'],
    layout: [
      { kind: 'derulare-orizontala', level: 'visible' },
      { kind: 'derulare-orizontala', level: 'possible' },
    ],
  }),
  page('3', 'B', { layout: [{ kind: 'derulare-orizontala', level: 'possible' }] }),
  page('4', 'B', { violations: [alt] as PageData['violations'], layout: null }),
];

describe('summarize', () => {
  const summary = summarize({ pages: PAGES, repeated: [], ruleTitle: (id) => `Titlu ${id}` });

  it('numara paginile cu probleme, elementele si cazurile nedecise', () => {
    expect(summary).toMatchObject({
      pages: 4,
      pagesWithWcag: 3,
      affectedElements: 14,
      pagesWithUndecided: 1,
      medianRulesPerPage: 1,
    });
    expect(summary.rulesPerPage.map((r) => r.pages)).toEqual([1, 2, 1]);
  });

  it('problema comuna: aceeasi regula pe toate paginile unui site', () => {
    expect(summary.sitesWithSharedProblem).toBe(1); // A: contrast pe ambele pagini
  });

  it('fiecare pagina apare o data, la cea mai grava problema a ei', () => {
    const worst = new Map(summary.worstImpact.map((w) => [w.impact, w.pages]));
    expect(worst.get('critical')).toBe(2);
    expect(worst.get('serious')).toBe(1);
    expect(worst.get(null)).toBe(1);
  });

  it('regulile sunt ordonate dupa numarul de pagini, cu numarul de site-uri', () => {
    expect(summary.rules.map((r) => [r.id, r.pages, r.sites])).toEqual([
      ['color-contrast', 2, 1],
      ['image-alt', 2, 2],
    ]);
  });

  it('aspectul: o pagina cu semnal sigur nu e numarata si la cele de confirmat', () => {
    expect(summary.layout).toEqual({
      pages: 3, // pagina fara verificarea aspectului nu intra in total
      pagesWithVisible: 1,
      kinds: [{ kind: 'derulare-orizontala', visible: 1, possible: 1 }],
    });
  });

  it('stabilitatea: aceleasi reguli la toate scanarile, in orice ordine', () => {
    const repeated = [
      [
        ['a', 'b'],
        ['b', 'a'],
        ['a', 'b'],
      ],
      [['a'], ['a', 'b'], ['a']],
    ];
    const { stability } = summarize({ pages: PAGES, repeated, ruleTitle: String });
    expect(stability).toEqual({ pages: 2, sameRules: 1 });
  });
});

describe('median', () => {
  it('pentru numar par de valori ia media celor din mijloc', () => {
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(median([5, 1, 3])).toBe(3);
  });
});

describe('displayName', () => {
  it('scrie numele oficial in forma obisnuita, cu virgula sub s si t', () => {
    expect(displayName('UNIVERSITATEA „ŞTEFAN CEL MARE” DIN SUCEAVA')).toBe(
      'Universitatea „Ștefan cel Mare” din Suceava',
    );
    expect(displayName('UNIVERSITATEA TEHNICĂ DIN CLUJ-NAPOCA')).toBe(
      'Universitatea Tehnică din Cluj-Napoca',
    );
  });
});

describe('fisierul paginii "Studiu empiric"', () => {
  it('respecta schema si nu leaga rezultate de numele unei universitati', async () => {
    const url = new URL('../../web/src/data/studiu-empiric.json', import.meta.url);
    const summary = studySummarySchema.parse(JSON.parse(await readFile(url, 'utf8')));
    expect(summary.sites.reduce((sum, s) => sum + s.pages, 0)).toBe(summary.pages);
    for (const site of summary.sites) expect(Object.keys(site)).toEqual(['name', 'url', 'pages']);
  });
});
