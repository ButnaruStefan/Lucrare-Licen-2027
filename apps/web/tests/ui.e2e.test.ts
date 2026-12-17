/**
 * Testele interfetei, in Chrome real, cu API simulat (vezi mock-api.ts).
 *
 * Verifica trei lucruri:
 *   1. fluxurile functioneaza (lista, formular cu erori, navigare, scanare in curs, filtre);
 *   2. accesibilitatea interfetei: axe-core NU gaseste nicio problema pe paginile noastre
 *      (in modul luminos si in cel intunecat), iar focusul si tastatura functioneaza corect;
 *   3. securitatea: un fragment HTML rau intentionat din pagina scanata e afisat ca text.
 */
import { fileURLToPath } from 'node:url';
import { AxeBuilder } from '@axe-core/playwright';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  AUDIT_ID,
  completedAudit,
  discovered,
  DISCOVERED_PAGES,
  HOSTILE_HEADING,
  HOSTILE_HTML,
  LAYOUT,
  makeAudit,
  makeLayoutScan,
  makeScan,
  MANUAL_FACTS,
  mockApi,
  PROJECT,
  RESULTS,
} from './mock-api';

const channel = process.env.BROWSER_CHANNEL ?? 'chrome';
const SCAN_ID = makeScan().id;

let vite: ViteDevServer;
let baseUrl: string;
let browser: Browser;
let context: BrowserContext;
let page: Page;

beforeAll(async () => {
  vite = await createServer({
    // fileURLToPath (nu `.pathname`): pe Windows, `.pathname` da "/C:/..." si Vite nu gaseste fisierul
    configFile: fileURLToPath(new URL('../vite.config.ts', import.meta.url)),
    root: fileURLToPath(new URL('..', import.meta.url)),
    server: { port: 5199, strictPort: false },
    logLevel: 'silent',
  });
  await vite.listen();
  baseUrl = vite.resolvedUrls!.local[0]!.replace(/\/$/, '');
  browser = await chromium.launch({ channel: channel === 'chromium' ? undefined : channel });

  // Incalzire: la prima deschidere (mai ales dupa `npm install`), Vite isi pregateste bibliotecile
  // si poate reincarca pagina. Facem asta o data aici, ca reincarcarea sa nu cada in mijlocul
  // unui test si sa-l faca sa pice la intamplare.
  const warmup = await browser.newPage();
  await mockApi(warmup);
  await warmup.goto(`${baseUrl}/proiecte`);
  await warmup.waitForLoadState('networkidle');
  await warmup.getByRole('link', { name: PROJECT.name }).waitFor();
  await warmup.close();
}, 60_000);

afterAll(async () => {
  await browser?.close();
  await vite?.close();
});

beforeEach(async () => {
  context = await browser.newContext({ locale: 'ro-RO', viewport: { width: 1280, height: 900 } });
  page = await context.newPage();
});

afterEach(async () => {
  await context.close();
});

/** Ruleaza axe-core pe pagina curenta si returneaza regulile incalcate. */
async function axeViolations(p: Page = page) {
  // Animatiile (intrarea listelor, deschiderea sectiunilor) fac textul semitransparent cateva
  // sute de milisecunde: verificam contrastul pe aspectul final
  await p.waitForFunction(() => document.getAnimations().every((a) => a.playState === 'finished'));
  const results = await new AxeBuilder({ page: p })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'])
    .analyze();
  return results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(', ')}`);
}

/** Asteapta sfarsitul animatiilor de intrare (axe masoara contrastul pe textul final). */
async function animationsFinished(p: Page = page) {
  await p.waitForFunction(() => document.getAnimations().every((a) => a.playState === 'finished'));
}

describe('pagina de start', () => {
  it('prezinta platforma si duce spre proiecte si spre limitari, fara probleme de accesibilitate', async () => {
    await mockApi(page);
    await page.goto(`${baseUrl}/`);

    await page
      .getByRole('heading', { level: 1, name: 'Un web pe care îl poate folosi oricine.' })
      .waitFor();
    expect(await page.title()).toBe('Audit de accesibilitate web — W4A');
    // Exemplul de trasabilitate vine din catalog: WCAG 1.1.1 -> EN 9.1.1.1 -> OUG art. 3
    await page.getByText('clauza 9.1.1.1').waitFor();
    await page.getByText('art. 3 alin. (2) lit. a)').waitFor();
    await animationsFinished();
    expect(await axeViolations()).toEqual([]);

    await page.getByRole('main').getByRole('link', { name: 'Mergi la proiecte' }).first().click();
    await page.getByRole('heading', { level: 1, name: 'Proiecte' }).waitFor();
    await page.goBack();
    await page.getByRole('link', { name: 'Ce nu poate face platforma' }).click();
    await page.getByRole('heading', { level: 1, name: 'Despre și limitări' }).waitFor();
  });

  it('in modul intunecat nu are probleme de accesibilitate', async () => {
    const dark = await browser.newContext({ colorScheme: 'dark', locale: 'ro-RO' });
    const darkPage = await dark.newPage();
    await mockApi(darkPage);
    await darkPage.goto(`${baseUrl}/`);
    await darkPage.getByText('clauza 9.1.1.1').waitFor();
    await animationsFinished(darkPage);
    expect(await axeViolations(darkPage)).toEqual([]);
    await dark.close();
  });

  it('meniul are legaturile "Proiecte", "Studiu empiric" si "Despre si limitari"; logo-ul duce acasa', async () => {
    await mockApi(page);
    await page.goto(`${baseUrl}/despre`);
    const nav = page.getByRole('navigation', { name: 'Navigare principală' });
    expect(await nav.getByRole('link').allInnerTexts()).toEqual([
      'Proiecte',
      'Studiu empiric',
      'Despre și limitări',
    ]);
    await page.getByRole('link', { name: 'W4A, Web For All: pagina principală' }).click();
    await page.waitForURL(`${baseUrl}/`);
  });
});

describe('studiul empiric', () => {
  for (const colorScheme of ['light', 'dark'] as const) {
    it(`din meniu se ajunge la rezultate, fara probleme de accesibilitate (${colorScheme})`, async () => {
      await page.emulateMedia({ colorScheme });
      await mockApi(page);
      await page.goto(`${baseUrl}/proiecte`);
      await page.getByRole('link', { name: 'Studiu empiric' }).click();
      await page.getByRole('heading', { level: 1, name: 'Studiu empiric' }).waitFor();
      await page.getByRole('heading', { level: 2, name: 'Cele mai frecvente probleme' }).waitFor();
      for (const summary of await page.locator('summary').all()) await summary.click();
      await animationsFinished();
      expect(await axeViolations()).toEqual([]);
    });
  }

  it('pe un ecran de 320 px pagina nu se deruleaza pe orizontala', async () => {
    await page.setViewportSize({ width: 320, height: 800 });
    await mockApi(page);
    await page.goto(`${baseUrl}/studiu`);
    await page.getByRole('heading', { level: 1, name: 'Studiu empiric' }).waitFor();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBe(0);
  });
});

describe('pagina de proiecte', () => {
  it('afiseaza proiectele si nu are probleme de accesibilitate', async () => {
    await mockApi(page);
    await page.goto(`${baseUrl}/proiecte`);

    await expect(
      page.getByRole('heading', { level: 1, name: 'Proiecte' }).isVisible(),
    ).resolves.toBe(true);
    await page.getByRole('link', { name: PROJECT.name }).waitFor();
    expect(await page.title()).toBe('Proiecte — W4A');
    expect(await axeViolations()).toEqual([]);
  });

  it('cautarea filtreaza proiectele si anunta rezultatul', async () => {
    await mockApi(page);
    await page.goto(`${baseUrl}/proiecte`);
    await page.getByRole('link', { name: PROJECT.name }).waitFor();

    const search = page.getByRole('searchbox', { name: 'Caută în proiecte' });
    await search.fill('nu-exista-asa-ceva');
    await page.getByRole('status').filter({ hasText: 'Niciun proiect nu se potrivește' }).waitFor();
    expect(await page.getByRole('link', { name: PROJECT.name }).count()).toBe(0);

    await search.fill(PROJECT.name.slice(0, 5));
    await page.getByRole('link', { name: PROJECT.name }).waitFor();
    expect(await axeViolations()).toEqual([]);
  });

  it('arata erorile serverului langa campuri si muta focusul pe primul camp gresit', async () => {
    await mockApi(page, {
      createProject: {
        status: 400,
        body: {
          error: {
            code: 'VALIDATION_ERROR',
            message: 'Datele trimise nu sunt valide.',
            details: [
              { field: 'name', message: 'Numele este obligatoriu.' },
              { field: 'baseUrl', message: 'Sunt acceptate doar adrese http:// sau https://.' },
            ],
          },
        },
      },
    });
    await page.goto(`${baseUrl}/proiecte`);
    await page.getByRole('button', { name: 'Adaugă proiectul' }).click();

    const name = page.getByLabel('Nume', { exact: true });
    // Pe un calculator incarcat, actualizarea formularului si mutarea focusului pot dura mai
    // mult: asteptam explicit fiecare pas, cu o limita generoasa, in loc sa verificam o singura data.
    const patience = { timeout: 10_000 };
    await page.locator('.field__error', { hasText: 'Numele este obligatoriu.' }).waitFor(patience);
    await expect.poll(() => name.getAttribute('aria-invalid'), patience).toBe('true');
    // Mesajul de eroare e legat de camp (cititorul de ecran il citeste impreuna cu eticheta)
    const describedBy = (await name.getAttribute('aria-describedby')) ?? '';
    const errorText = await page.locator(`[id="${describedBy.split(' ').pop()}"]`).innerText();
    expect(errorText).toContain('Numele este obligatoriu.');
    await expect
      .poll(() => name.evaluate((el) => el === document.activeElement), patience)
      .toBe(true);
    expect(await axeViolations()).toEqual([]);
  });

  it('pentru o adresa deja folosita ofera legatura spre proiectul existent', async () => {
    await mockApi(page, {
      createProject: {
        status: 409,
        body: {
          error: {
            code: 'PROJECT_EXISTS',
            message: `Există deja un proiect pentru acest site: „${PROJECT.name}”.`,
            details: [
              {
                field: 'baseUrl',
                message: `Există deja un proiect pentru acest site: „${PROJECT.name}”.`,
              },
            ],
            existingId: PROJECT.id,
          },
        },
      },
    });
    await page.goto(`${baseUrl}/proiecte`);
    await page.getByLabel('Nume', { exact: true }).fill('Alt nume');
    await page.getByLabel('Adresa site-ului').fill(PROJECT.baseUrl);
    await page.getByRole('button', { name: 'Adaugă proiectul' }).click();

    const link = page.getByRole('link', { name: 'Deschide proiectul existent' });
    await link.waitFor();
    expect(await link.getAttribute('href')).toBe(`/proiecte/${PROJECT.id}`);
    expect(await axeViolations()).toEqual([]);
  });

  it('avertizeaza (fara sa blocheze) cand numele e deja folosit', async () => {
    await mockApi(page);
    await page.goto(`${baseUrl}/proiecte`);
    await page.getByRole('link', { name: PROJECT.name }).waitFor();
    const name = page.getByLabel('Nume', { exact: true });
    await name.fill(PROJECT.name.toUpperCase());

    await page.getByText('Există deja un proiect cu acest nume').waitFor();
    expect(await name.getAttribute('aria-invalid')).toBeNull();
    expect(await name.getAttribute('aria-describedby')).toContain('avertisment');
    expect(await axeViolations()).toEqual([]);
  });

  it('dupa crearea proiectului navigheaza la el si muta focusul pe titlu', async () => {
    await mockApi(page);
    await page.goto(`${baseUrl}/proiecte`);
    await page.getByLabel('Nume', { exact: true }).fill(PROJECT.name);
    await page.getByLabel('Adresa site-ului').fill(PROJECT.baseUrl);
    await page.getByRole('button', { name: 'Adaugă proiectul' }).click();

    await page.waitForURL(`**/proiecte/${PROJECT.id}`);
    const heading = page.getByRole('heading', { level: 1, name: PROJECT.name });
    await heading.waitFor();
    await expect.poll(() => heading.evaluate((el) => el === document.activeElement)).toBe(true);
  });
});

describe('pagina proiectului', () => {
  it('afiseaza formularul de scanare si istoricul, fara probleme de accesibilitate', async () => {
    await mockApi(page);
    await page.goto(`${baseUrl}/proiecte/${PROJECT.id}`);

    // Implicit: auditul pe mai multe pagini
    await page.getByRole('button', { name: 'Caută paginile site-ului' }).waitFor();
    expect(await page.getByRole('button', { name: 'Scanează pagina' }).count()).toBe(0);
    expect(await axeViolations()).toEqual([]);
    // Selectorul de sus schimba formularul (radio nativ, cu descriere)
    const single = page.getByRole('radio', { name: 'O singură pagină' });
    expect(await single.getAttribute('aria-describedby')).toBeTruthy();
    // Utilizatorul apasa cardul (eticheta radio-ului)
    await page.getByText('O singură pagină', { exact: true }).click();
    await expect.poll(() => single.isChecked()).toBe(true);
    await page.getByRole('button', { name: 'Scanează pagina' }).waitFor();
    expect(await page.getByRole('button', { name: 'Caută paginile site-ului' }).count()).toBe(0);
    expect(page.url()).toContain('verificare=o-pagina');
    await page.getByRole('cell', { name: 'Finalizată' }).waitFor();
    await page.getByRole('cell', { name: 'Alege paginile' }).waitFor();
    // Profilul juridic necompletat: statusul "Neevaluată" si legatura spre chestionar
    await page.getByRole('link', { name: 'Completează profilul juridic' }).waitFor();
    expect(await axeViolations()).toEqual([]);
  });
});

describe('profilul juridic (OUG 112/2018)', () => {
  const profileUrl = () => `${baseUrl}/proiecte/${PROJECT.id}/profil-juridic`;
  const patience = { timeout: 10_000 };

  it('afiseaza intrebarile in functie de raspunsuri, fara probleme de accesibilitate', async () => {
    await mockApi(page);
    await page.goto(profileUrl());

    const first = page.getByRole('group', { name: 'Cine administrează site-ul?' });
    await first.waitFor(patience);
    // La inceput apare doar prima intrebare
    expect(await page.getByRole('group').count()).toBe(1);
    expect(await axeViolations()).toEqual([]);

    // Pentru un ONG apar si intrebarile despre servicii
    await page.getByRole('radio', { name: /fără scop patrimonial/ }).check();
    expect(await page.getByRole('group').count()).toBe(5);
    // Pentru o firma privata nu mai e nevoie de alte intrebari
    await page.getByRole('radio', { name: /firmă privată/ }).check();
    expect(await page.getByRole('group').count()).toBe(1);
  });

  it('o intrebare fara raspuns e semnalata, iar focusul merge pe ea', async () => {
    await mockApi(page);
    await page.goto(profileUrl());
    await page.getByRole('radio', { name: /autoritate sau instituție publică/ }).check(patience);

    await page.getByRole('button', { name: 'Evaluează și salvează' }).click();

    const broadcaster = page.getByRole('group', { name: /radiodifuziune/ });
    await broadcaster.getByText('Alege un răspuns.').waitFor(patience);
    const focused = await page.evaluate(() => document.activeElement?.getAttribute('name'));
    expect(focused).toBe('publicBroadcaster');
    expect(await page.getByRole('heading', { name: 'Rezultatul evaluării' }).count()).toBe(0);
  });

  it('evalueaza raspunsurile si arata temeiul, fara probleme de accesibilitate', async () => {
    await mockApi(page);
    await page.goto(profileUrl());
    await page.getByRole('radio', { name: /autoritate sau instituție publică/ }).check(patience);
    await page
      .getByRole('group', { name: /radiodifuziune/ })
      .getByLabel('Nu', { exact: true })
      .check();
    await page.getByRole('radio', { name: 'Publicului larg' }).check();

    await page.getByRole('button', { name: 'Evaluează și salvează' }).click();

    const heading = page.getByRole('heading', { name: 'Rezultatul evaluării' });
    await heading.waitFor(patience);
    await page.waitForFunction(() => document.activeElement?.id === 'rezultat-profil');
    const result = await page.locator('.assessment').innerText();
    expect(result).toContain('Aplicabilă, conform răspunsurilor');
    expect(result).toContain('art. 2 lit. a)');
    expect(result).toContain('De confirmat de un specialist');
    expect(result).toContain('Nu este consultanță juridică');
    expect(await axeViolations()).toEqual([]);
  });

  it('pentru un ONG fara servicii esentiale sau pentru persoane cu dizabilitati arata exceptia', async () => {
    await mockApi(page);
    await page.goto(profileUrl());
    await page.getByRole('radio', { name: /fără scop patrimonial/ }).check(patience);
    await page
      .getByRole('group', { name: /radiodifuziune/ })
      .getByLabel('Nu', { exact: true })
      .check();
    await page
      .getByRole('group', { name: /servicii esențiale/ })
      .getByLabel('Nu', { exact: true })
      .check();
    await page
      .getByRole('group', { name: /dizabilități/ })
      .getByLabel('Nu', { exact: true })
      .check();
    await page.getByRole('radio', { name: 'Publicului larg' }).check();

    await page.getByRole('button', { name: 'Evaluează și salvează' }).click();

    await page.getByRole('heading', { name: 'Rezultatul evaluării' }).waitFor(patience);
    const result = await page.locator('.assessment').innerText();
    expect(result).toContain('Neaplicabilă, conform răspunsurilor');
    expect(result).toContain('art. 1 alin. (3) lit. b)');
    expect(result).toContain('art. 1 alin. (3) lit. c)');
  });
});

describe('pagina scanarii', () => {
  it('afiseaza sumarul si problemele detectate, fara probleme de accesibilitate', async () => {
    await mockApi(page);
    await page.goto(`${baseUrl}/scanari/${SCAN_ID}`);

    await page.getByRole('heading', { name: 'Sumar' }).waitFor();
    await page.getByText('2 reguli afișate').waitFor();
    expect(await page.locator('.rule').count()).toBe(2);
    expect(await axeViolations()).toEqual([]);
  });

  it('filtreaza dupa categorie, cautare si bune practici', async () => {
    await mockApi(page);
    await page.goto(`${baseUrl}/scanari/${SCAN_ID}`);
    await page.getByText('2 reguli afișate').waitFor();

    await page.getByLabel('Arată și bunele practici').uncheck();
    await page.getByText('1 regulă afișată').waitFor();

    await page.getByRole('radio', { name: /Nedecise de scanare/ }).check();
    await page.locator('.rule__id', { hasText: 'color-contrast' }).waitFor();
    expect(page.url()).toContain('categorie=incomplete');

    await page.getByLabel('Caută regulă sau criteriu WCAG').fill('2.4.2');
    await page.getByText('Niciun rezultat pentru filtrele alese.').waitFor();
  });

  it('afiseaza HTML-ul paginii scanate ca text, fara sa-l execute', async () => {
    let dialogOpened = false;
    page.on('dialog', async (dialog) => {
      dialogOpened = true;
      await dialog.dismiss();
    });
    await mockApi(page);
    await page.goto(`${baseUrl}/scanari/${SCAN_ID}`);
    await page.locator('.rule summary').first().click();
    await page.locator('.fold__summary', { hasText: 'Unde apare' }).first().click();

    // (fragmentul apare si in "Cum repari", ca "inainte"; aici il cautam in "Unde apare")
    await page.locator('.element__html').getByText(HOSTILE_HTML).waitFor();
    expect(await page.locator('.rule img').count()).toBe(0);
    await page.waitForTimeout(300);
    expect(dialogOpened).toBe(false);
    // Si cu regula deschisa, pagina ramane accesibila
    expect(await axeViolations()).toEqual([]);
  });

  it('arata lantul de trasabilitate si remedierea in romana, fara probleme de accesibilitate', async () => {
    await mockApi(page);
    await page.goto(`${baseUrl}/scanari/${SCAN_ID}`);
    // Titlul regulii apare in romana (din catalogul de remedieri)
    const rule = page.locator('.rule', { hasText: 'Imaginile trebuie să aibă text alternativ' });
    await rule.locator(':scope > details > summary').click();
    // Sectiunile sunt pliate; titlul sectiunii de trasabilitate arata deja rezumatul lantului
    const traceFold = rule.locator('.fold__summary', { hasText: 'Trasabilitate normativă' });
    // Regula se deschide animat: asteptam pana cand continutul e afisat
    await expect
      .poll(() => traceFold.innerText())
      .toContain('WCAG 1.1.1 · EN 9.1.1.1 · OUG 112/2018');
    await traceFold.click();

    const trace = rule.getByRole('region', { name: 'Trasabilitate pentru regula image-alt' });
    await trace.waitFor();
    const text = await trace.innerText();
    expect(text).toContain('1.1.1 Conținut non-text');
    expect(text).toContain('Clauza 9.1.1.1');
    expect(text).toContain('Confirmat (2 surse)');
    expect(text).toContain('art. 3 alin. (2) lit. a)');
    expect(text).toContain('art. 5 alin. (1)');
    expect(text).toContain('Neevaluată');
    expect(text).toContain('Nu reprezintă o concluzie juridică');

    // Remedierea: exemplul "inainte / dupa" e construit din elementul real (imaginea afectata),
    // cu locul de completat evidentiat; codul ramane text (nu e interpretat)
    await rule.locator('.fold__summary', { hasText: 'Cum repari' }).click();
    const howTo = rule.locator('details.fold', { hasText: 'Cum repari' });
    await howTo.getByText('Pentru elementul afectat', { exact: false }).waitFor();
    expect(await howTo.getByText('Exemplu:').count()).toBe(0);
    await expect
      .poll(() => howTo.locator('.code--after').innerText())
      .toBe(`<img src="x" onerror="alert('xss')" alt="Text potrivit"><script>alert(1)</script>`);
    expect(await howTo.locator('.code--after mark').allInnerTexts()).toEqual(['Text potrivit']);
    await howTo
      .getByText('Înlocuiește „Text potrivit” cu ce arată imaginea', { exact: false })
      .waitFor();
    expect(await page.locator('.rule img').count()).toBe(0);
    expect(await axeViolations()).toEqual([]);

    // O regula fara reparatie construita din element (region: reparatia e la nivelul paginii):
    // exemplul general, marcat "Exemplu:"
    const region = page.locator('.rule', { hasText: 'region' });
    await region.locator(':scope > details > summary').click();
    await region.locator('.fold__summary', { hasText: 'Cum repari' }).click();
    await region.getByText('exemplu înainte / după').waitFor();
    await region.getByText('Exemplu:', { exact: true }).waitFor();
    expect(await axeViolations()).toEqual([]);
  });

  it('se deschide cate o regula: deschiderea alteia o inchide pe prima', async () => {
    await mockApi(page);
    await page.goto(`${baseUrl}/scanari/${SCAN_ID}`);
    const rules = page.locator('.rule > details');
    await rules.nth(0).locator(':scope > summary').click();
    expect(await rules.nth(0).getAttribute('open')).not.toBeNull();
    // Din tastatura, ca orice <details>
    await rules.nth(1).locator(':scope > summary').focus();
    await page.keyboard.press('Enter');
    await expect.poll(() => rules.nth(1).getAttribute('open')).not.toBeNull();
    expect(await rules.nth(0).getAttribute('open')).toBeNull();
    // Sectiunile din interior nu fac parte din grup: se deschid independent
    const folds = rules.nth(1).locator('details.fold');
    await folds.nth(0).locator('summary').click();
    await folds.nth(1).locator('summary').click();
    expect(await folds.nth(0).getAttribute('open')).not.toBeNull();
    expect(await rules.nth(1).getAttribute('open')).not.toBeNull();
  });

  it('sectiunile unui rezultat sunt pliate implicit si se deschid din tastatura', async () => {
    await mockApi(page);
    await page.goto(`${baseUrl}/scanari/${SCAN_ID}`);
    const rule = page.locator('.rule').first();
    await rule.locator(':scope > details > summary').click();

    const folds = rule.locator('details.fold');
    expect(await folds.count()).toBe(5);
    for (const fold of await folds.all()) {
      expect(await fold.getAttribute('open')).toBeNull();
    }
    // Enter pe titlul sectiunii o deschide
    await rule.locator('.fold__summary', { hasText: 'Cum repari' }).focus();
    await page.keyboard.press('Enter');
    await expect
      .poll(() => rule.locator('details.fold', { hasText: 'Cum repari' }).getAttribute('open'))
      .not.toBeNull();
  });

  it('tastarea in cautare, litera cu litera, pastreaza focusul in camp', async () => {
    await mockApi(page);
    await page.goto(`${baseUrl}/scanari/${SCAN_ID}`);
    const search = page.getByLabel('Caută regulă sau criteriu WCAG');
    await search.click();

    await page.keyboard.type('image', { delay: 50 });

    expect(await search.inputValue()).toBe('image');
    expect(await search.evaluate((el) => el === document.activeElement)).toBe(true);
    await page.getByText('1 regulă afișată').waitFor();
  });

  it('o regula prezenta in doua categorii spune unde mai apare si duce acolo', async () => {
    // color-contrast: 2 elemente cu probleme sigure + 1 element nedecis de scanare (din RESULTS)
    const contrastViolation = {
      ...RESULTS.find((r) => r.axeRuleId === 'color-contrast')!,
      id: 'r5',
      category: 'violation' as const,
      affectedElements: [
        {
          id: 'e5',
          cssSelector: ['.a'],
          htmlSnippet: '<p>',
          failureSummary: 'x',
          fingerprint: 'f5',
          box: null,
        },
        {
          id: 'e6',
          cssSelector: ['.b'],
          htmlSnippet: '<p>',
          failureSummary: 'x',
          fingerprint: 'f6',
          box: null,
        },
      ],
    };
    await mockApi(page, { results: [...RESULTS, contrastViolation] });
    await page.goto(`${baseUrl}/scanari/${SCAN_ID}`);

    const rule = page.locator('.rule', { hasText: 'contrast suficient' });
    await rule.getByText('Apare și la „Nedecise de scanare”: încă 1 element').waitFor();
    await rule.locator(':scope > details > summary').click();
    await rule.getByText('Pentru încă 1 element, axe-core nu a putut decide singur').waitFor();
    expect(await axeViolations()).toEqual([]);

    await rule.getByRole('button', { name: 'Vezi „Nedecise de scanare”' }).click();

    // Lista trece la cealalta categorie, iar focusul ramane pe filtrul ei (nu se pierde).
    await page.getByText('1 regulă afișată').waitFor();
    const focused = await page.evaluate(() => (document.activeElement as HTMLInputElement)?.value);
    expect(focused).toBe('incomplete');
    await page
      .locator('.rule', { hasText: 'Apare și la „Probleme detectate”: încă 2 elemente' })
      .waitFor();
  });

  it('o regula de buna practica nu are legatura normativa', async () => {
    await mockApi(page);
    await page.goto(`${baseUrl}/scanari/${SCAN_ID}`);
    const rule = page.locator('.rule', { hasText: 'region' });
    await rule.locator(':scope > details > summary').click();
    const traceFold = rule.locator('.fold__summary', { hasText: 'Trasabilitate normativă' });
    // Regula se deschide animat: asteptam pana cand continutul e afisat
    await expect
      .poll(() => traceFold.innerText())
      .toContain('Bună practică: fără legătură normativă');
    await traceFold.click();

    await rule.getByText('Fără legătură normativă', { exact: true }).waitFor();
    expect(await rule.getByText('OUG nr. 112/2018').count()).toBe(0);
  });

  it('se actualizeaza singura cat timp scanarea ruleaza', async () => {
    await mockApi(page, {
      scanSequence: [
        makeScan({ status: 'queued', startedAt: null, finishedAt: null, summary: null }),
        makeScan({ status: 'running', finishedAt: null, summary: null }),
        makeScan(),
      ],
    });
    await page.goto(`${baseUrl}/scanari/${SCAN_ID}`);

    // Starea intermediara poate fi "in asteptare" sau direct "in curs" (in dezvoltare, React
    // face prima cerere de doua ori), important e ca pagina sa ajunga singura la "incheiata".
    await page.getByText(/Scanarea (așteaptă să fie preluată|este în curs)/).waitFor();
    await page.getByText('Scanarea s-a încheiat').waitFor({ timeout: 10_000 });
    await page.getByRole('heading', { name: 'Sumar' }).waitFor();
  }, 20_000);

  it('explica o scanare esuata, fara sa o prezinte ca problema de accesibilitate', async () => {
    await mockApi(page, {
      scanSequence: [
        makeScan({
          status: 'failed',
          summary: null,
          errorCode: 'UNSAFE_URL',
          errorMessage: 'Adresa duce către o rețea internă sau rezervată și nu poate fi scanată.',
        }),
      ],
    });
    await page.goto(`${baseUrl}/scanari/${SCAN_ID}`);

    await page.getByText('Scanarea nu a putut fi finalizată').waitFor();
    await page.getByText('Un eșec tehnic nu înseamnă că site-ul este inaccesibil.').waitFor();
    expect(await page.getByRole('heading', { name: 'Sumar' }).count()).toBe(0);
    expect(await axeViolations()).toEqual([]);
  });

  it('nu are probleme de accesibilitate nici in modul intunecat', async () => {
    const dark = await browser.newContext({ colorScheme: 'dark', locale: 'ro-RO' });
    const darkPage = await dark.newPage();
    await mockApi(darkPage);
    await darkPage.goto(`${baseUrl}/scanari/${SCAN_ID}`);
    await darkPage.getByText('2 reguli afișate').waitFor();
    await darkPage.locator('.rule summary').first().click();
    // Toate sectiunile deschise, ca axe sa verifice tot continutul
    for (const fold of await darkPage.locator('.rule').first().locator('.fold__summary').all()) {
      await fold.click();
    }

    expect(await axeViolations(darkPage)).toEqual([]);
    await dark.close();
  });
});

describe('harta problemelor', () => {
  const map = () => page.getByRole('figure', { name: 'Harta problemelor' });
  const activeBoxes = () => page.locator('.issue-map__box.is-active');

  it('arata captura cu chenarele elementelor, fara probleme de accesibilitate', async () => {
    await mockApi(page);
    await page.goto(`${baseUrl}/scanari/${SCAN_ID}`);
    await map().waitFor();

    // Problemele detectate (implicit): image-alt (1 element) si region (2 elemente)
    expect(await page.locator('.issue-map__box').count()).toBe(3);
    const alt = (await map().getByRole('img').getAttribute('alt')) ?? '';
    expect(alt).toContain('3 elemente marcate');
    // Chenarele sunt doar un ajutor vizual: ascunse cititoarelor de ecran, nefocusabile
    for (const boxes of await page.locator('.issue-map__boxes').all()) {
      expect(await boxes.getAttribute('aria-hidden')).toBe('true');
    }
    expect(await axeViolations()).toEqual([]);
  });

  it('mouse-ul sau focusul pe o regula ii evidentiaza elementele pe captura', async () => {
    await mockApi(page);
    await page.goto(`${baseUrl}/scanari/${SCAN_ID}`);
    await map().waitFor();
    expect(await activeBoxes().count()).toBe(0);

    // Mouse: regula cu 2 elemente
    const region = page.locator('.rule', { hasText: 'region' });
    await region.hover();
    await expect.poll(() => activeBoxes().count()).toBe(2);

    // Tastatura: focus pe titlul altei reguli (mouse-ul plecat de pe lista)
    await page.mouse.move(0, 0);
    const image = page.locator('.rule', { hasText: 'image-alt' });
    await image.locator(':scope > details > summary').focus();
    await expect.poll(() => activeBoxes().count()).toBe(1);
    expect(await axeViolations()).toEqual([]);
  });

  it('clic pe un chenar deschide regula in lista si muta focusul pe ea', async () => {
    await mockApi(page);
    await page.goto(`${baseUrl}/scanari/${SCAN_ID}`);
    await map().waitFor();

    await page.locator('.issue-map__box--violation').first().click();
    const opened = page.locator('.rule > details[open]');
    await expect.poll(() => opened.count()).toBe(1);
    await expect
      .poll(() =>
        opened.locator(':scope > summary').evaluate((el) => el === document.activeElement),
      )
      .toBe(true);
    // Regula deschisa ramane evidentiata pe captura (nu depinde doar de mouse)
    await page.mouse.move(0, 0);
    await expect.poll(() => activeBoxes().count()).toBeGreaterThan(0);
  });

  it('arata ecranele separat, fiecare cu chenarele lui; o scanare veche are o singura imagine', async () => {
    await mockApi(page);
    // "Nedecis": elementul de contrast e in al doilea ecran
    await page.goto(`${baseUrl}/scanari/${SCAN_ID}?categorie=incomplete`);
    await map().waitFor();
    await map().getByText('Ecranul 1 din 2 · derulat la 0 px').waitFor();
    await map().getByText('Ecranul 2 din 2 · derulat la 950 px').waitFor();
    // Elementul de la y = 1100 in imagine e in al doilea ecran, la 100 px de sus (10%)
    const second = page.locator('.issue-map__frame').nth(1);
    expect(await second.locator('.issue-map__box').count()).toBe(1);
    expect(await second.locator('.issue-map__box').evaluate((el) => el.style.top)).toBe('10%');

    const old = makeScan();
    old.screenshot = { ...old.screenshot!, frameHeight: null, frameOffsets: [] };
    await mockApi(page, { scanSequence: [old] });
    await page.goto(`${baseUrl}/scanari/${SCAN_ID}`);
    await map().waitFor();
    expect(await page.locator('.issue-map__frame').count()).toBe(1);
    expect(
      await map()
        .getByText(/Ecranul/)
        .count(),
    ).toBe(0);
  });

  it('nu apare fara captura sau pentru regulile trecute', async () => {
    await mockApi(page, { scanSequence: [makeScan({ screenshot: null })] });
    await page.goto(`${baseUrl}/scanari/${SCAN_ID}`);
    await page.locator('.rule').first().waitFor();
    expect(await map().count()).toBe(0);

    await mockApi(page);
    await page.goto(`${baseUrl}/scanari/${SCAN_ID}?categorie=pass`);
    await page.locator('.rule').first().waitFor();
    expect(await map().count()).toBe(0);
  });

  it('in modul intunecat nu are probleme de accesibilitate', async () => {
    const dark = await browser.newContext({ colorScheme: 'dark', locale: 'ro-RO' });
    const darkPage = await dark.newPage();
    await mockApi(darkPage);
    await darkPage.goto(`${baseUrl}/scanari/${SCAN_ID}`);
    await darkPage.getByRole('figure', { name: 'Harta problemelor' }).waitFor();
    await darkPage.locator('.rule', { hasText: 'region' }).hover();
    expect(await axeViolations(darkPage)).toEqual([]);
    await dark.close();
  });
});

describe('auditul pe mai multe pagini', () => {
  it('pagina unui audit are ca titlu titlul paginii (cu litera mare), apoi adresa si data', async () => {
    const audit = completedAudit();
    const inAudit = audit.pages.find((p) => p.label === 'declaratie accesibilitate')!;
    await mockApi(page, {
      audit,
      scanSequence: [makeScan({ id: inAudit.scanId, auditId: AUDIT_ID, pageUrl: inAudit.pageUrl })],
    });
    await page.goto(`${baseUrl}/scanari/${inAudit.scanId}`);
    await page.getByRole('heading', { level: 1, name: 'Declaratie accesibilitate' }).waitFor();
    await page.getByRole('link', { name: new RegExp(inAudit.pageUrl) }).waitFor();
    await page.getByText(/^Scanată pe /).waitFor();

    // In lista paginilor auditului, acelasi titlu, tot cu litera mare
    await page.goto(`${baseUrl}/audituri/${AUDIT_ID}`);
    await page.getByRole('link', { name: 'Declaratie accesibilitate' }).waitFor();
    expect(await axeViolations()).toEqual([]);
  });

  it('clicul pe sageata de la capatul randului deschide pagina (si dupa hover)', async () => {
    const audit = completedAudit();
    const first = audit.pages[0]!;
    await mockApi(page, {
      audit,
      scanSequence: [makeScan({ id: first.scanId, auditId: AUDIT_ID, pageUrl: first.pageUrl })],
    });
    await page.goto(`${baseUrl}/audituri/${AUDIT_ID}`);
    const arrow = page.locator('.page-row__chevron').first();
    await arrow.scrollIntoViewIfNeeded();
    const box = (await arrow.boundingBox())!;
    // Mouse-ul sta intai pe sageata (hover o deplaseaza), apoi apasa
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.waitForTimeout(300);
    await page.mouse.down();
    await page.mouse.up();
    await page.waitForURL(`**/scanari/${first.scanId}`);
  });

  const proposed = DISCOVERED_PAGES.filter((p) => p.proposed);

  it('pornirea unui audit duce la pagina auditului', async () => {
    await mockApi(page, { audit: makeAudit({ status: 'discovery_queued', discovery: null }) });
    await page.goto(`${baseUrl}/proiecte/${PROJECT.id}`);
    await page.getByLabel('Câte pagini să propun').selectOption('15');
    await page.getByRole('button', { name: 'Caută paginile site-ului' }).click();

    await page.waitForURL(`**/audituri/${AUDIT_ID}`);
    await page.getByText('Caut paginile site-ului').waitFor();
    expect(await axeViolations()).toEqual([]);
  });

  it('propune paginile grupate pe sectiuni, cu motivul alegerii, fara probleme de accesibilitate', async () => {
    await mockApi(page);
    await page.goto(`${baseUrl}/audituri/${AUDIT_ID}`);

    await page.getByRole('heading', { name: 'Alege paginile de verificat' }).waitFor();
    // Sectiunile sunt grupuri (fieldset + legend)
    await page.getByRole('group', { name: /Consiliul local/ }).waitFor();
    // Paginile propuse sunt bifate, celelalte nu
    expect(await page.getByRole('checkbox', { name: /Conducerea/ }).isChecked()).toBe(true);
    expect(await page.getByRole('checkbox', { name: /Organigrama/ }).isChecked()).toBe(false);
    await page.getByText('Propusă: pagină esențială').first().waitFor();
    // Pagina interzisa de robots.txt e marcata si explicata
    await page.getByText('robots.txt cere să nu fie vizitată').waitFor();
    await page.getByText(/Fișierul robots.txt al site-ului cere/).waitFor();
    await page.getByText(`${proposed.length} pagini alese`).waitFor();
    // Grupul mare isi ascunde paginile nepropuse; pagina aleatorie ramane vizibila
    await page.getByText(/Arată încă \d+ pagini/).waitFor();
    expect(await page.getByRole('checkbox', { name: /rapoarte/ }).isVisible()).toBe(true);
    // Ce nu a fost verificat: servicii externe si documente, cu adresa completa a linkului
    await page
      .locator('li', { hasText: 'Plăți online' })
      .getByText('https://www.ghiseul.ro/ghiseul/public/taxe')
      .waitFor();
    await page
      .locator('li', { hasText: 'Hotărârea nr. 12/2026' })
      .getByText(/hcl-12\.pdf$/)
      .waitFor();
    expect(await axeViolations()).toEqual([]);
  });

  it('panourile "Ce nu a fost verificat" se deschid cu "Arata tot", iar legaturile merg intr-o fila noua', async () => {
    const base = makeAudit();
    const documents = Array.from({ length: 5 }, (_, i) => ({
      url: `https://valea-verde.example/doc-${i + 1}.pdf`,
      label: `Documentul ${i + 1}`,
      extension: 'pdf',
    }));
    const external = [
      ...base.discovery!.external,
      { origin: 'https://rau.example', url: 'javascript:alert(1)', label: 'Link ciudat' },
    ];
    await mockApi(page, {
      audit: makeAudit({ discovery: { ...base.discovery!, documents, external } }),
    });
    await page.goto(`${baseUrl}/audituri/${AUDIT_ID}`);

    const panels = page.locator('.info-panel');
    await panels.first().waitFor();
    // Inchise, panourile au aceeasi inaltime (randul grilei)
    const heights = await panels.evaluateAll((els) => els.map((e) => e.clientHeight));
    expect(new Set(heights).size).toBe(1);

    const docs = panels.filter({ hasText: 'Documente (5)' });
    expect(await docs.getByRole('link').count()).toBe(3);
    const toggle = docs.getByRole('button', { name: 'Arată tot (încă 2)' });
    expect(await toggle.getAttribute('aria-expanded')).toBe('false');
    await toggle.click();
    expect(await docs.getByRole('link').count()).toBe(5);
    expect(
      await docs.getByRole('button', { name: 'Arată mai puțin' }).getAttribute('aria-expanded'),
    ).toBe('true');
    const link = docs.getByRole('link', { name: /Documentul 5/ });
    expect(await link.getAttribute('href')).toBe('https://valea-verde.example/doc-5.pdf');
    expect(await link.getAttribute('target')).toBe('_blank');
    // O adresa care nu e http(s) ramane text simplu
    const services = panels.filter({ hasText: 'Servicii externe (2)' });
    await services.getByText('Link ciudat').waitFor();
    expect(await services.getByRole('link', { name: /Link ciudat/ }).count()).toBe(0);
    expect(await axeViolations()).toEqual([]);
  });

  it('trimite paginile alese (inclusiv una adaugata manual) si arata progresul', async () => {
    let sent: unknown = null;
    await mockApi(page, { onSelection: (body) => (sent = body) });
    await page.goto(`${baseUrl}/audituri/${AUDIT_ID}`);

    await page.getByRole('checkbox', { name: /Conducerea/ }).uncheck();
    await page.getByRole('checkbox', { name: /Organigrama/ }).check();
    await page
      .getByLabel('Adaugă o pagină care lipsește (opțional)')
      .fill(`${PROJECT.baseUrl}pagina-noua`);
    await page.getByRole('button', { name: 'Adaugă pagina' }).click();
    await page.getByRole('group', { name: 'Adăugate de tine' }).waitFor();
    await page.getByText(`${proposed.length + 1} pagini alese`).waitFor();

    await page.getByRole('button', { name: /Scanează paginile alese/ }).click();

    // Formularul dispare: focusul ajunge pe sectiunea paginilor verificate
    const heading = page.getByRole('heading', { name: 'Paginile verificate' });
    await heading.waitFor();
    await expect
      .poll(() => heading.evaluate((el) => el === document.activeElement), { timeout: 10_000 })
      .toBe(true);
    const urls = (sent as { urls: string[] }).urls;
    expect(urls).toContain(`${PROJECT.baseUrl}primaria/organigrama`);
    expect(urls).not.toContain(`${PROJECT.baseUrl}primaria/conducerea`);
    expect(urls.at(-1)).toBe(`${PROJECT.baseUrl}pagina-noua`);
  });

  it('la 20 de pagini alese restul nu mai pot fi bifate; paginile cu acelasi nume se deosebesc', async () => {
    const sitemap = (path: string, label: string) => ({
      ...discovered(path, label, null),
      region: 'sitemap' as const,
    });
    const audit = makeAudit();
    audit.discovery!.pages = [
      ...DISCOVERED_PAGES,
      sitemap('evenimente/iasi', 'Iasi'),
      sitemap('voluntariat/iasi', 'Iasi'),
      sitemap('en/evenimente/iasi', 'Iasi'),
      ...Array.from({ length: 14 }, (_, i) => sitemap(`oportunitati/o-${i}`, `Oportunitate ${i}`)),
    ];
    await mockApi(page, { audit });
    await page.goto(`${baseUrl}/audituri/${AUDIT_ID}`);
    // Grupurile mari isi arata toate paginile (dupa ce formularul apare)
    await page.getByRole('heading', { name: 'Alege paginile de verificat' }).waitFor();
    for (const more of await page.getByText(/Arată încă \d+ pagini/).all()) await more.click();

    // Acelasi nume ("Iasi"), deosebit prin contextul din adresa
    await page.getByRole('checkbox', { name: /^Evenimente › Iasi \/evenimente/ }).waitFor();
    await page.getByRole('checkbox', { name: /^Voluntariat › Iasi / }).waitFor();
    await page.getByRole('checkbox', { name: /^Evenimente › Iasi \(EN\)/ }).waitFor();

    // Bifam pana la limita
    const free = page.getByRole('checkbox', { checked: false, disabled: false });
    while (!(await page.getByText('20 pagini alese').isVisible())) await free.first().check();
    await page.getByText('Ai ajuns la limită: debifează o pagină ca să alegi alta.').waitFor();
    expect(await free.count()).toBe(0);
    expect(await page.getByRole('checkbox', { disabled: true }).count()).toBeGreaterThan(0);

    // Nici adaugarea manuala nu mai e posibila
    await page
      .getByLabel('Adaugă o pagină care lipsește (opțional)')
      .fill(`${PROJECT.baseUrl}pagina-noua`);
    await page.getByRole('button', { name: 'Adaugă pagina' }).click();
    await page.getByText(/Ai ales deja 20 de pagini/).waitFor();
    expect(await axeViolations()).toEqual([]);
  });

  it('o pagina care nu exista e verificata pe server si respinsa langa camp', async () => {
    await mockApi(page, {
      pageCheck: () => ({
        exists: false,
        code: 'NOT_FOUND',
        message: 'Pagina nu există pe site (serverul a răspuns cu 404).',
      }),
    });
    await page.goto(`${baseUrl}/audituri/${AUDIT_ID}`);
    const field = page.getByLabel('Adaugă o pagină care lipsește (opțional)');
    await field.fill(`${PROJECT.baseUrl}nuexistsigur`);
    await page.getByRole('button', { name: 'Adaugă pagina' }).click();

    await page.getByText('Pagina nu există pe site (serverul a răspuns cu 404).').waitFor();
    expect(await page.getByRole('group', { name: 'Adăugate de tine' }).count()).toBe(0);
    await expect
      .poll(() => field.evaluate((el) => el === document.activeElement), { timeout: 10_000 })
      .toBe(true);
    expect(await axeViolations()).toEqual([]);
  });

  it('o adresa care redirectioneaza e adaugata cu pagina finala', async () => {
    await mockApi(page, {
      pageCheck: () => ({ exists: true, url: `${PROJECT.baseUrl}pagina-noua`, redirected: true }),
    });
    await page.goto(`${baseUrl}/audituri/${AUDIT_ID}`);
    await page
      .getByLabel('Adaugă o pagină care lipsește (opțional)')
      .fill(`${PROJECT.baseUrl}pagina-veche`);
    await page.getByRole('button', { name: 'Adaugă pagina' }).click();

    const added = page.getByRole('group', { name: 'Adăugate de tine' });
    await added.getByText('/pagina-noua').waitFor();
    expect(await added.getByText('/pagina-veche').count()).toBe(0);
    await page
      .getByText('Adresa redirecționează: am adăugat pagina finală, /pagina-noua.')
      .waitFor();
  });

  it('o adresa de pe alt site e respinsa langa camp, iar focusul merge pe el', async () => {
    await mockApi(page);
    await page.goto(`${baseUrl}/audituri/${AUDIT_ID}`);
    const field = page.getByLabel('Adaugă o pagină care lipsește (opțional)');
    await field.fill('https://alt-site.example/pagina');
    await page.getByRole('button', { name: 'Adaugă pagina' }).click();

    await page.getByText('Pagina trebuie să fie de pe site-ul auditat').waitFor();
    await expect
      .poll(() => field.evaluate((el) => el === document.activeElement), { timeout: 10_000 })
      .toBe(true);
  });

  it('fara nicio pagina aleasa, mesajul de eroare primeste focusul', async () => {
    await mockApi(page);
    await page.goto(`${baseUrl}/audituri/${AUDIT_ID}`);
    const checkedBoxes = page.getByRole('checkbox', { checked: true });
    await checkedBoxes.first().waitFor();
    while ((await checkedBoxes.count()) > 0) await checkedBoxes.first().uncheck();
    await page.getByRole('button', { name: /Scanează paginile alese/ }).click();

    const alert = page.getByRole('alert').filter({ hasText: 'Alege cel puțin o pagină.' });
    await alert.waitFor();
    await expect
      .poll(() =>
        page.evaluate(() => document.activeElement?.textContent?.includes('Alege cel puțin')),
      )
      .toBe(true);
  });

  it('arata rezultatele pe tot site-ul: probleme comune, reguli pe pagini, limitele auditului', async () => {
    await mockApi(page, { audit: completedAudit() });
    await page.goto(`${baseUrl}/audituri/${AUDIT_ID}`);

    await page.getByRole('heading', { name: 'Probleme comune (1)' }).waitFor();
    await page.getByText('Au fost verificate 5 din 13 pagini găsite').waitFor();
    await page.getByText('pe 5 din 5 pagini').first().waitFor();
    // Pagina esuata e explicata, fara sa fie prezentata ca problema de accesibilitate
    await page.getByText('(1 nu au putut fi scanate)').waitFor();
    // Codul HTML al elementului comun e afisat ca text, nu executat
    expect(await page.locator('.element__html').first().innerText()).toBe(HOSTILE_HTML);
    // Paginile duc la scanarea fiecareia
    await page.locator('.rule').first().locator('.fold__summary').click();
    expect(
      await page.locator('.rule').first().getByRole('link').first().getAttribute('href'),
    ).toMatch(/^\/scanari\//);
    expect(await axeViolations()).toEqual([]);
  });

  it('rezultatele auditului nu au probleme de accesibilitate nici in modul intunecat', async () => {
    const dark = await browser.newContext({ colorScheme: 'dark', locale: 'ro-RO' });
    const darkPage = await dark.newPage();
    await mockApi(darkPage, { audit: completedAudit() });
    await darkPage.goto(`${baseUrl}/audituri/${AUDIT_ID}`);
    await darkPage.getByRole('heading', { name: 'Probleme comune (1)' }).waitFor();
    expect(await axeViolations(darkPage)).toEqual([]);
    await dark.close();
  });
});

describe('navigare si tastatura', () => {
  it('primul Tab ajunge la legatura "Sari la continutul principal"', async () => {
    await mockApi(page);
    await page.goto(`${baseUrl}/proiecte`);
    await page.getByRole('link', { name: PROJECT.name }).waitFor();

    await page.keyboard.press('Tab');
    const focused = await page.evaluate(() => document.activeElement?.textContent);
    expect(focused).toBe('Sari la conținutul principal');
  });

  it('o adresa necunoscuta afiseaza pagina "nu exista", fara probleme de accesibilitate', async () => {
    await mockApi(page);
    await page.goto(`${baseUrl}/adresa-inexistenta`);

    await page.getByRole('heading', { level: 1, name: 'Pagina nu există' }).waitFor();
    expect(await axeViolations()).toEqual([]);
  });

  it('pagina "Despre si limitari" nu are probleme de accesibilitate', async () => {
    await mockApi(page);
    await page.goto(`${baseUrl}/despre`);

    await page.getByRole('heading', { level: 1, name: 'Despre și limitări' }).waitFor();
    expect(await axeViolations()).toEqual([]);
  });
});

describe('verificarea aspectului paginii', () => {
  it('pe pagina proiectului se alege ce se verifica; cel putin o verificare e obligatorie', async () => {
    const created: unknown[] = [];
    await mockApi(page, { onCreate: (_, body) => created.push(body) });
    await page.goto(`${baseUrl}/proiecte/${PROJECT.id}?verificare=o-pagina`);

    const accessibility = page.getByRole('checkbox', { name: 'Accesibilitatea' });
    const layout = page.getByRole('checkbox', { name: 'Aspectul paginii' });
    await page.getByRole('group', { name: 'Ce vrei să verifici?' }).waitFor();
    await page.getByRole('group', { name: 'Câte pagini?' }).waitFor();
    // Implicit: doar accesibilitatea, cu optiunile WCAG
    expect(await accessibility.isChecked()).toBe(true);
    expect(await layout.isChecked()).toBe(false);
    await page.getByLabel('Standardul verificat').waitFor();

    // Fara nicio verificare: mesaj, iar butonul nu porneste nimic
    await page.getByText('Accesibilitatea', { exact: true }).click();
    await page.getByText('Alege cel puțin o verificare.').waitFor();
    const submit = page.getByRole('button', { name: 'Scanează pagina' });
    expect(await submit.isDisabled()).toBe(true);
    expect(await axeViolations()).toEqual([]);

    // Doar aspectul: optiunile WCAG dispar, cererea trimite verificarile alese
    await page.getByText('Aspectul paginii', { exact: true }).click();
    await expect.poll(() => layout.isChecked()).toBe(true);
    expect(page.url()).toContain('verifica=aspect');
    expect(await page.getByLabel('Standardul verificat').count()).toBe(0);
    expect(await axeViolations()).toEqual([]);
    await submit.click();
    await page.waitForURL(`**/scanari/${SCAN_ID}`);
    expect(created).toEqual([
      expect.objectContaining({ checks: { accessibility: false, layout: true } }),
    ]);
  });

  it('o scanare doar de aspect arata semnalele, cu captura si sursa, fara rezultate WCAG', async () => {
    await mockApi(page, { scanSequence: [makeLayoutScan()] });
    await page.goto(`${baseUrl}/scanari/${SCAN_ID}`);

    await page.getByRole('heading', { level: 2, name: 'Aspect și afișare' }).waitFor();
    await page.getByText('Nu sunt verificări de accesibilitate', { exact: false }).waitFor();
    expect(await page.getByRole('heading', { name: 'Rezultate pe reguli' }).count()).toBe(0);
    expect(await page.getByRole('heading', { name: 'Sumar', exact: true }).count()).toBe(0);
    await page.getByText(`Am verificat pagina la ${LAYOUT.widths.length} lățimi`).waitFor();
    // Capetele cautate exact apar ca atare; cele necautate (limita de timp) sunt "aproximative"
    await page.getByText('aproximativ la lățimi între 1040 și 1100 px').waitFor();
    // Semnalul fara captura (elementul nu se vedea la fotografiere) spune de ce
    const noImage = page.locator('details.layout-issue', { hasText: 'aproximativ la lățimi' });
    await noImage.locator(':scope > summary').click();
    await noImage.getByText('Nu am putut face o captură', { exact: false }).waitFor();

    // Semnalul sigur: se deschide din tastatura si arata captura, elementul si sursa regulii
    const first = page.locator('.layout-issue__summary').first();
    await first.focus();
    await page.keyboard.press('Enter');
    await page.getByText('la lățimi între 320 și 1080 px').waitFor();
    await page
      .getByRole('img', {
        name: 'Captura paginii la lățimea de 700 px, în jurul elementelor implicate.',
      })
      .waitFor();
    await page.getByText('marginea ecranului').waitFor();
    await page.getByText('Pagina are 1124 px lățime, cu 424 px mai mult decât ecranul.').waitFor();
    // Fragmentul HTML al paginii scanate e afisat ca text, nu interpretat
    await page.locator('.fold__summary', { hasText: 'Elementul implicat' }).first().click();
    // (deschiderea e animata: asteptam textul)
    await expect
      .poll(() => page.locator('.layout-issue .element__html').first().innerText())
      .toBe(LAYOUT.issues[0]!.elements[0]!.htmlSnippet);
    // Sectiunile pliabile: sursa regulii se vede dupa deschidere
    await page.locator('.fold__summary', { hasText: 'Sursa regulii' }).first().click();
    await page.getByRole('link', { name: /web\.dev/ }).waitFor();

    // Breakpoint-urile, ca informatie
    await page.getByText('Breakpoint-urile paginii și eticheta meta viewport').click();
    await page.getByRole('cell', { name: 'https://valea-verde.example/stil.css' }).waitFor();
    expect(await axeViolations()).toEqual([]);

    // Modul intunecat
    const dark = await browser.newContext({ colorScheme: 'dark', locale: 'ro-RO' });
    const darkPage = await dark.newPage();
    await mockApi(darkPage, { scanSequence: [makeLayoutScan()] });
    await darkPage.goto(`${baseUrl}/scanari/${SCAN_ID}`);
    await darkPage.locator('.layout-issue__summary').first().click();
    await darkPage.getByText('marginea ecranului').waitFor();
    expect(await axeViolations(darkPage)).toEqual([]);
    await dark.close();
  });

  it('acelasi element la mai multe intervale apare intr-un singur card; captura urmeaza intervalul ales', async () => {
    await mockApi(page, { scanSequence: [makeLayoutScan()] });
    await page.goto(`${baseUrl}/scanari/${SCAN_ID}`);

    // Sumarul numara problemele distincte: derularea si titlul stirii (sigure), plus doua de confirmat
    const cards = page.locator('.summary-card');
    await cards.filter({ hasText: 'Se vede sigur' }).getByText('2 semnale').waitFor();
    // Cele trei semnale ale titlului devin un singur card
    expect(await page.locator('details.layout-issue').count()).toBe(4);
    // Cardurile sunt asezate pe niveluri si, in fiecare nivel, pe tipuri, fiecare tip cu titlul lui
    // (in datele simulate, regula CSS vine de la API inaintea cardului iesit din container)
    const kindHeadings = await page.locator('.layout-kind__heading').allTextContents();
    expect(kindHeadings.map((t) => t.replace(/\s+/g, ' ').trim())).toEqual([
      'Se vede sigur Pagina se derulează pe orizontală (1 semnal)',
      'Se vede sigur Conținut ieșit din container (1 semnal)',
      'De confirmat Conținut ieșit din container (1 semnal)',
      'De confirmat Reguli CSS suprapuse la aceeași lățime (1 semnal)',
    ]);
    const group = page.locator('details.layout-issue', { hasText: 'la 3 intervale de lățimi' });
    await group.locator(':scope > summary').click();

    // Se deschide cate un semnal
    const other = page.locator('details.layout-issue').first();
    await other.locator(':scope > summary').click();
    expect(await group.getAttribute('open')).toBeNull();
    await group.locator(':scope > summary').click();
    expect(await other.getAttribute('open')).toBeNull();

    // Intervalele, de la cel mai ingust la cel mai lat; cel fara captura e marcat
    const intervals = group.getByRole('group', { name: /Apare la 3 intervale de lățimi/ });
    const options = intervals.getByRole('radio');
    await intervals.waitFor();
    expect(await intervals.locator('label').allInnerTexts()).toEqual([
      '320–376 px',
      '600–657 px · fără captură',
      '1024–1128 px',
    ]);
    // Implicit: primul interval cu captura
    expect(await options.nth(0).isChecked()).toBe(true);
    await group.getByText('Intervalul ales: la lățimi între 320 și 376 px.').waitFor();
    await group.getByText('Iese cu 90 px.').waitFor();
    await group
      .getByRole('img', {
        name: 'Captura paginii la lățimea de 320 px, în jurul elementelor implicate.',
      })
      .waitFor();
    expect(await axeViolations()).toEqual([]);

    // Din tastatura: sagetile schimba intervalul, iar captura si masuratorile il urmeaza
    await options.nth(0).focus();
    await page.keyboard.press('ArrowRight');
    await group.getByText('Intervalul ales: la lățimi între 600 și 657 px.').waitFor();
    await group.getByText('Iese cu 50 px.').waitFor();
    await group.getByText('Nu am putut face o captură', { exact: false }).waitFor();
    expect(await group.getByRole('img').count()).toBe(0);
    await page.keyboard.press('ArrowRight');
    await group
      .getByRole('img', {
        name: 'Captura paginii la lățimea de 1100 px, în jurul elementelor implicate.',
      })
      .waitFor();
    await group.getByText('Iese cu 14 px.').waitFor();
    // Captura facuta dupa rotirea tintita a caruselului: nota spune de cate ori l-am rotit
    await group.getByText('Am rotit caruselul de 7 ori', { exact: false }).waitFor();
    // Elementul e descris o singura data
    expect(await group.locator('.layout-issue__elements > li').count()).toBe(1);
    expect(await axeViolations()).toEqual([]);
  });

  it('un semnal fara captura din cauza limitei de capturi spune acest motiv', async () => {
    const limited = {
      ...LAYOUT,
      issues: LAYOUT.issues.map((i) =>
        i.id === '77777777-7777-4777-8777-777777777777'
          ? { ...i, details: { ...i.details, captureSkipped: 'limit' as const } }
          : i,
      ),
    };
    await mockApi(page, { scanSequence: [makeLayoutScan()], layout: limited });
    await page.goto(`${baseUrl}/scanari/${SCAN_ID}`);
    const issue = page.locator('details.layout-issue', { hasText: 'aproximativ la lățimi' });
    await issue.locator(':scope > summary').click();
    await issue
      .getByText('am ajuns la numărul maxim de capturi pe pagină', { exact: false })
      .waitFor();
    expect(await issue.getByText('Nu am putut face o captură', { exact: false }).count()).toBe(0);
    expect(await axeViolations()).toEqual([]);
  });

  it('un semnal la care nu s-a mai ajuns (timp) si unul fara motiv spun de ce nu au captura', async () => {
    const withDetails = (details: Record<string, unknown>) => ({
      ...LAYOUT,
      issues: LAYOUT.issues.map((i) =>
        i.id === '77777777-7777-4777-8777-777777777777'
          ? { ...i, details: { ...details, overflowPx: 14, approximate: true } }
          : i,
      ),
    });
    await mockApi(page, {
      scanSequence: [makeLayoutScan()],
      layout: withDetails({ captureSkipped: 'time' }),
    });
    await page.goto(`${baseUrl}/scanari/${SCAN_ID}`);
    let issue = page.locator('details.layout-issue', { hasText: 'aproximativ la lățimi' });
    await issue.locator(':scope > summary').click();
    await issue
      .getByText('Nu am apucat să verific acest semnal pe ecran', { exact: false })
      .waitFor();
    await issue.getByText('Poate fi și un semnal fals', { exact: false }).waitFor();
    expect(await axeViolations()).toEqual([]);

    // Un semnal fara captura si fara motiv (ex. o scanare mai veche): tot un mesaj
    await mockApi(page, { scanSequence: [makeLayoutScan()], layout: withDetails({}) });
    await page.goto(`${baseUrl}/scanari/${SCAN_ID}`);
    issue = page.locator('details.layout-issue', { hasText: 'aproximativ la lățimi' });
    await issue.locator(':scope > summary').click();
    await issue.getByText('Nu avem o captură.', { exact: false }).waitFor();
    expect(await axeViolations()).toEqual([]);
  });

  it('textul ascuns in intregime de container are un mesaj propriu, nu "Iese cu N px"', async () => {
    const hidden = {
      ...LAYOUT,
      issues: LAYOUT.issues.map((i) =>
        i.id === '77777777-7777-4777-8777-777777777777'
          ? { ...i, details: { overflowPx: 14, fullyHidden: true } }
          : i,
      ),
    };
    await mockApi(page, { scanSequence: [makeLayoutScan()], layout: hidden });
    await page.goto(`${baseUrl}/scanari/${SCAN_ID}`);
    const issue = page.locator('details.layout-issue', { hasText: 'Iași Today' });
    await issue.locator(':scope > summary').click();
    await issue.getByText('ascuns în întregime de containerul lui', { exact: false }).waitFor();
    expect(await issue.getByText('Iese cu 14 px', { exact: false }).count()).toBe(0);
    expect(await axeViolations()).toEqual([]);
  });

  it('pagina cu prea multe elemente are un avertisment: restul nu a fost verificat', async () => {
    await mockApi(page, {
      scanSequence: [makeLayoutScan()],
      layout: { ...LAYOUT, truncated: true },
    });
    await page.goto(`${baseUrl}/scanari/${SCAN_ID}`);
    await page.getByText('am verificat primele 1500 de elemente', { exact: false }).waitFor();
    expect(await axeViolations()).toEqual([]);
  });

  it('semnalul dintr-un element fix pe ecran spune ca nu se deruleaza odata cu pagina', async () => {
    const fixed = {
      ...LAYOUT,
      issues: LAYOUT.issues.map((i) =>
        i.id === '77777777-7777-4777-8777-777777777777'
          ? { ...i, details: { overflowPx: 14, fixedLayer: true } }
          : i,
      ),
    };
    await mockApi(page, { scanSequence: [makeLayoutScan()], layout: fixed });
    await page.goto(`${baseUrl}/scanari/${SCAN_ID}`);
    const issue = page.locator('details.layout-issue', { hasText: 'Iași Today' });
    await issue.locator(':scope > summary').click();
    await issue.getByText('face parte dintr-un element fix pe ecran', { exact: false }).waitFor();
    await issue.getByText('Iese cu 14 px', { exact: false }).waitFor();
    expect(await axeViolations()).toEqual([]);
  });

  it('cu ambele verificari, un selector mare arata cate o sectiune; detaliile tehnice sunt la final', async () => {
    const both = makeScan({
      config: { ...makeScan().config, checks: { accessibility: true, layout: true } },
      layout: { visible: 1, possible: 1, info: 0, failed: false },
      manual: { total: 6, completed: 2, autoNotApplicable: 1, pending: 3, failed: 0 },
    });
    await mockApi(page, { scanSequence: [both] });
    await page.goto(`${baseUrl}/scanari/${SCAN_ID}`);

    const picker = page.getByRole('group', { name: 'Ce vrei să vezi?' });
    await picker.waitFor();
    // Implicit: accesibilitatea; celelalte sectiuni sunt ascunse
    expect(await picker.getByRole('radio', { name: 'Accesibilitate' }).isChecked()).toBe(true);
    await page.getByRole('heading', { name: 'Rezultate pe reguli' }).waitFor();
    expect(await page.getByRole('heading', { name: 'Aspect și afișare' }).isVisible()).toBe(false);
    // Fiecare card are o eticheta scurta cu ce gasesti acolo
    await picker.getByText('2 reguli cu probleme').waitFor();
    await picker.getByText('2 din 5 verificări făcute').waitFor();
    await picker.getByText('2 semnale').waitFor();
    expect(await axeViolations()).toEqual([]);

    // Din tastatura: sagetile trec la urmatoarea sectiune, pastrata in adresa
    await picker.getByRole('radio', { name: 'Accesibilitate' }).focus();
    await page.keyboard.press('ArrowDown');
    await page.getByRole('heading', { level: 2, name: 'Verificare manuală' }).waitFor();
    expect(page.url()).toContain('sectiune=verificare-manuala');
    expect(await page.getByRole('heading', { name: 'Rezultate pe reguli' }).isVisible()).toBe(
      false,
    );
    await page.locator('label', { hasText: 'Aspect și afișare' }).click();
    await page.getByRole('heading', { level: 2, name: 'Aspect și afișare' }).waitFor();
    expect(page.url()).toContain('sectiune=aspect');

    // Detaliile tehnice ale scanarii sunt ultimele pe pagina
    const last = await page
      .locator('main')
      .evaluate((main) => main.lastElementChild?.textContent ?? '');
    expect(last).toContain('Detalii tehnice ale scanării');
  });

  it('o verificare a aspectului esuata e explicata, fara sa strice restul', async () => {
    await mockApi(page, {
      scanSequence: [
        makeLayoutScan({ layout: { visible: 0, possible: 0, info: 0, failed: true } }),
      ],
      layout: { ...LAYOUT, issues: [], error: 'Pagina s-a închis în timpul verificării.' },
    });
    await page.goto(`${baseUrl}/scanari/${SCAN_ID}`);
    await page.getByText('Verificarea aspectului nu s-a putut face').waitFor();
    await page.getByText('Pagina s-a închis în timpul verificării.').waitFor();
    expect(await axeViolations()).toEqual([]);
  });

  it('pe pagina auditului, fiecare pagina arata semnalele de aspect', async () => {
    const audit = completedAudit();
    const layoutAudit = {
      ...audit,
      config: { ...audit.config, checks: { accessibility: false, layout: true } },
      pages: audit.pages.map((p) =>
        p.status === 'completed'
          ? { ...p, summary: null, layout: { visible: 2, possible: 1, info: 0, failed: false } }
          : p,
      ),
    };
    await mockApi(page, { audit: layoutAudit });
    await page.goto(`${baseUrl}/audituri/${AUDIT_ID}`);

    await page.getByText('aspect: 3 semnale').first().waitFor();
    await page.getByText('Semnale de aspect sigure').waitFor();
    expect(await page.getByText('Reguli cu probleme detectate').count()).toBe(0);
    expect(await axeViolations()).toEqual([]);
  });
});

describe('verificarea manuala', () => {
  /** Sectiunea unei verificari (un <details>), dupa titlul ei. */
  const check = (title: string) =>
    page.locator('details.manual-check', { has: page.getByText(title, { exact: true }) });
  /** Alege sectiunea "Verificare manuala" din selectorul paginii scanarii. */
  const openManual = () => page.locator('label', { hasText: 'Verificare manuală' }).click();

  it('arata cele 6 verificari, progresul, "nu se aplica" automat si titlurile paginii', async () => {
    await mockApi(page);
    await page.goto(`${baseUrl}/scanari/${SCAN_ID}`);
    await openManual();

    await page.getByRole('heading', { level: 2, name: 'Verificare manuală' }).waitFor();
    expect(await page.locator('details.manual-check').count()).toBe(6);
    // Pagina simulata nu are campuri de formular: o verificare nu se aplica (automat)
    await page.getByText('0 din 5 verificări făcute').waitFor();
    const forms = check('Erorile din formulare sunt explicate');
    expect(await forms.locator(':scope > summary .badge').innerText()).toBe(
      'Nu se aplică (automat)',
    );

    // Se deschide din tastatura; titlurile paginii sunt afisate ca text (nu interpretate)
    const headings = check('Titlurile reflectă structura paginii');
    await headings.locator(':scope > summary').focus();
    await page.keyboard.press('Enter');
    await headings.locator('.fold__summary', { hasText: 'Titlurile găsite la scanare' }).click();
    expect(await headings.locator('.manual-check__headings li').count()).toBe(
      MANUAL_FACTS.headings.length,
    );
    await expect
      .poll(() => headings.locator('.manual-check__headings').innerText())
      .toContain(HOSTILE_HEADING);
    expect(await page.locator('img[src="y"]').count()).toBe(0);
    await headings.locator('.fold__summary', { hasText: 'Criteriile și sursele' }).click();
    await headings.getByRole('link', { name: /Easy Checks: Headings/ }).waitFor();
    await headings.getByRole('link', { name: /WCAG 1\.3\.1/ }).waitFor();

    await forms.locator(':scope > summary').click();
    await forms.getByText('Pagina nu are câmpuri de formular', { exact: false }).waitFor();
    expect(await axeViolations()).toEqual([]);
    await page.emulateMedia({ colorScheme: 'dark' });
    expect(await axeViolations()).toEqual([]);
  });

  it('salveaza un rezultat: erorile apar langa campuri, progresul se actualizeaza, se poate sterge', async () => {
    const saves: Array<[string, unknown]> = [];
    await mockApi(page, { onManualSave: (id, body) => saves.push([id, body]) });
    await page.goto(`${baseUrl}/scanari/${SCAN_ID}`);
    await openManual();

    const keyboard = check('Pagina se poate folosi doar cu tastatura');
    await keyboard.locator(':scope > summary').click();
    // Pasii si formularul sunt sectiuni pliabile
    await keyboard.locator('.fold__summary', { hasText: 'Pașii' }).click();
    await keyboard.getByText('Pune mouse-ul deoparte', { exact: false }).waitFor();
    await keyboard.locator('.fold__summary', { hasText: 'Rezultatul tău' }).click();

    // Fara rezultat ales: mesaj, nimic trimis
    await keyboard.getByRole('button', { name: 'Salvează rezultatul' }).click();
    await keyboard.getByText('Alege un rezultat.').waitFor();
    expect(saves).toEqual([]);

    // "Nu trece" fara nume si fara note: erorile serverului apar langa campurile lor
    await keyboard.getByRole('radio', { name: 'Nu trece' }).check();
    await keyboard.getByRole('button', { name: 'Salvează rezultatul' }).click();
    await keyboard.getByText('Scrie numele celui care a verificat.').waitFor();
    await keyboard.getByText('Descrie pe scurt ce nu merge (în note).').waitFor();
    expect(await keyboard.getByLabel('Note').getAttribute('aria-invalid')).toBe('true');
    expect(await keyboard.getByLabel('Cine a verificat').getAttribute('aria-invalid')).toBe('true');
    expect(await axeViolations()).toEqual([]);

    await keyboard.getByLabel('Cine a verificat').fill('Ștefan Butnaru');
    await keyboard
      .getByLabel('Note')
      .fill('Butonul „Trimite” e un span: nu se poate apăsa cu Enter.');
    await keyboard.getByRole('button', { name: 'Salvează rezultatul' }).click();
    await keyboard.getByRole('status').getByText('Rezultatul a fost salvat.').waitFor();
    await expect
      .poll(() => keyboard.locator(':scope > summary .badge').innerText())
      .toBe('Nu trece');
    await page.getByText('1 din 5 verificări făcute, 1 nu trece').waitFor();
    expect(saves.at(-1)).toEqual([
      'tastatura',
      {
        result: 'fail',
        evaluator: 'Ștefan Butnaru',
        notes: 'Butonul „Trimite” e un span: nu se poate apăsa cu Enter.',
      },
    ]);

    // Numele e tinut minte pentru urmatoarea verificare
    const focus = check('Focusul se vede și merge într-o ordine logică');
    await focus.locator(':scope > summary').click();
    await focus.locator('.fold__summary', { hasText: 'Rezultatul tău' }).click();
    expect(await focus.getByLabel('Cine a verificat').inputValue()).toBe('Ștefan Butnaru');

    // Se deschide cate o verificare: deschiderea alteia a inchis-o pe prima
    expect(await keyboard.getAttribute('open')).toBeNull();

    // Stergerea: verificarea redevine de facut (redeschisa, sectiunea "Rezultatul tau" e tot deschisa)
    await keyboard.locator(':scope > summary').click();
    expect(await focus.getAttribute('open')).toBeNull();
    await keyboard.getByRole('button', { name: 'Șterge rezultatul' }).click();
    await keyboard.getByText('Rezultatul a fost șters', { exact: false }).waitFor();
    await expect
      .poll(() => keyboard.locator(':scope > summary .badge').innerText())
      .toBe('De verificat');
    expect(saves.at(-1)).toEqual(['tastatura', null]);
    expect(await axeViolations()).toEqual([]);
  });

  it('legaturile dintre verificarea manuala si cazurile nedecise de scanare', async () => {
    await mockApi(page);
    await page.goto(`${baseUrl}/scanari/${SCAN_ID}`);

    // In "Verificare manuala": cate cazuri nedecise a lasat scanarea si drumul spre ele
    await openManual();
    const panel = page.locator('section.manual-panel');
    await panel.getByText('1 regulă nedecisă (1 element)').waitFor();
    await panel.getByRole('button', { name: 'Vezi cazurile nedecise' }).click();
    const filter = page.getByRole('radio', { name: /Nedecise de scanare/ });
    await expect.poll(() => filter.isChecked()).toBe(true);
    expect(await filter.evaluate((el) => el === document.activeElement)).toBe(true);

    expect(await page.getByRole('heading', { name: 'Rezultate pe reguli' }).isVisible()).toBe(true);

    // Si invers: langa cazurile nedecise, butonul spre verificarea manuala
    expect(await axeViolations()).toEqual([]);
    await page.getByRole('button', { name: 'Verificare manuală' }).click();
    await page.getByRole('heading', { level: 2, name: 'Verificare manuală' }).waitFor();
    const option = page.getByRole('radio', { name: 'Verificare manuală' });
    expect(await option.isChecked()).toBe(true);
    expect(await option.evaluate((el) => el === document.activeElement)).toBe(true);
  });

  it('pe pagina auditului, fiecare pagina arata progresul verificarii manuale', async () => {
    await mockApi(page, { audit: completedAudit() });
    await page.goto(`${baseUrl}/audituri/${AUDIT_ID}`);

    await page.getByText('Verificare manuală făcută').waitFor();
    await page.getByText('manual: 2/5', { exact: false }).first().waitFor();
    await page.getByText('(1 nu trec)', { exact: false }).waitFor();
    expect(await axeViolations()).toEqual([]);
  });

  it('o scanare doar de aspect nu are verificare manuala', async () => {
    await mockApi(page, { scanSequence: [makeLayoutScan()] });
    await page.goto(`${baseUrl}/scanari/${SCAN_ID}`);

    await page.getByRole('heading', { level: 2, name: 'Aspect și afișare' }).waitFor();
    expect(await page.getByRole('heading', { name: 'Verificare manuală' }).count()).toBe(0);
  });
});
