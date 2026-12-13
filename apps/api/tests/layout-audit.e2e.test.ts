/**
 * Testele verificarii aspectului paginii, cu browser real (Chrome). Fiecare pagina de test are
 * un singur defect de aranjare, construit intentionat, iar verificarea trebuie sa gaseasca exact
 * acel semnal, la latimile corecte:
 *
 *   1. o pagina responsive corecta nu da niciun semnal;
 *   2. un container cu latime fixa (1200 px) face pagina sa se derulezeze pe orizontala;
 *   3. aceeasi pagina, cu derularea ascunsa (overflow-x: hidden), taie textul la margine;
 *   4. titlul si meniul (pozitionat absolut) se suprapun sub o anumita latime;
 *   5. meniul cu inaltime fixa si overflow: hidden isi pierde linkurile cand se rupe pe doua randuri;
 *   6. o suprapunere voita (text peste imagine, la toate latimile) nu e raportata, nici textul
 *      taiat voit cu "...";
 *   7. media queries suprapuse (max-width: 768px si min-width: 768px) si breakpoint-urile;
 *   8. lipsa meta viewport;
 *   9. captura gaseste un element rescris de pagina sau o copie vizibila a lui (carusele);
 *  10. un element estompat si deplasat pana ajungi la el nu e raportat (re-verificarea la vedere);
 *  11. timerele lungi (caruselele) si animatiile infinite stau cat dureaza verificarea; un carusel
 *      care se roteste singur e rotit pas cu pas, iar defectul de pe un card ascuns la inceput e
 *      gasit (cu pozitia la care apare); un carusel care sare la alt card la redimensionare (ca
 *      Owl): rotirea tintita aduce cardul cu defectul pe ecran si abia atunci il fotografiaza;
 *  12. verificarea vizuala: un text acoperit de un card opac nu e o suprapunere; doua texte de
 *      aceeasi culoare unul peste altul sunt; doua texte apropiate care nu se ating nu sunt;
 *      la continutul taiat: doar spatiul gol de sub litere taiat nu e defect, literele cu "coada"
 *      taiate, textul alb taiat dintr-un card inchis (pe fundal alb) si linkul cazut sub meniu sunt; la marginea paginii, spatiile de la capatul
 *      randului nu sunt, un cuvant taiat este; daca pagina se rearanjeaza cand ridicam taierea,
 *      nu decidem; taierea e pusa la loc dupa verificare;
 *  13. straturile puse peste pagina (o fereastra aparuta la deschidere, un banner fix de cookie-uri)
 *      sunt ascunse pe durata pozelor: defectele de sub ele raman, cu captura; antetul lipit pe
 *      toata pagina si widgetul din Shadow DOM sunt ascunse, panoul lipit doar in sectiunea lui si
 *      stratul care contine elementul semnalului nu; dupa verificare, totul revine exact;
 *  14. o pagina al carei script se reface cu intarziere dupa redimensionare (ca un carusel):
 *      verificarea asteapta scriptul si gaseste capetele exacte ale intervalului (503-856 px),
 *      apoi pune la loc functiile paginii;
 *  15. tot fluxul (coada -> worker -> baza de date) cu doar verificarea aspectului: fara axe-core,
 *      cu semnalele si capturile lor salvate.
 *
 * Are nevoie de browserul din BROWSER_CHANNEL (implicit Google Chrome instalat).
 */
import { once } from 'node:events';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Browser, BrowserContext, Page } from 'playwright';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createFixturesServer } from '@ro-a11y/fixtures';
import { createLogger } from '../src/lib/logger';
import { BROWSER_CHANNELS, launchBrowser, type BrowserChannel } from '../src/scanner/browser';
import { auditLayout, type LayoutAuditResult } from '../src/scanner/layout-audit';
import {
  DESCRIBE_SCRIPT,
  MAX_ELEMENTS,
  MEASURE_SCRIPT,
  OVERLAYS_SCRIPT,
  TIMERS_FREEZE_SCRIPT,
  TIMERS_INSTALL_SCRIPT,
  TIMERS_RESTORE_SCRIPT,
} from '../src/scanner/layout-model';
import {
  MAX_WIDTH,
  MIN_WIDTH,
  viewportRect,
  type LayoutSnapshot,
  type Rect,
} from '../src/scanner/layout-rules';
import { clippedContentVisible, overlapVisible } from '../src/scanner/visual-check';
import { processScan } from '../src/scans/process-scan';
import { claimNextScan } from '../src/scans/queue';
import { resetDatabase, testDb } from './helpers/test-db';

const channel = (process.env.BROWSER_CHANNEL ?? 'chrome') as BrowserChannel;
if (!BROWSER_CHANNELS.includes(channel)) throw new Error(`BROWSER_CHANNEL invalid: ${channel}`);

let browser: Browser;
let context: BrowserContext;
let page: Page;

beforeAll(async () => {
  browser = await launchBrowser(channel);
}, 60_000);

afterAll(async () => {
  await browser?.close();
});

beforeEach(async () => {
  context = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  page = await context.newPage();
});

afterEach(async () => {
  await context?.close();
});

const HEAD = `<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<style>body { margin: 0; font: 16px/1.5 sans-serif; } * { box-sizing: border-box; }</style>`;

async function audit(html: string): Promise<LayoutAuditResult> {
  await page.setContent(html);
  return auditLayout(page);
}

function kinds(result: LayoutAuditResult): string[] {
  return result.issues.map((i) => i.kind);
}

describe('verificarea aspectului', () => {
  it('o pagina responsive corecta nu da semnale si fereastra revine la dimensiunea initiala', async () => {
    const result = await audit(`<!doctype html><html lang="ro"><head>${HEAD}
      <style>
        header { display: flex; flex-wrap: wrap; gap: 16px; padding: 16px; }
        nav { display: flex; flex-wrap: wrap; gap: 12px; }
        main { max-width: 900px; margin: 0 auto; padding: 16px; }
        img { max-width: 100%; height: auto; display: block; }
      </style></head><body>
      <header><strong>Primăria demo</strong>
        <nav><a href="#">Acasă</a><a href="#">Servicii</a><a href="#">Anunțuri</a><a href="#">Contact</a></nav>
      </header>
      <main><h1>Bine ați venit</h1>
        <p>Text obișnuit, care se rearanjează pe ecrane mici fără să iasă din pagină.</p>
        <img src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='1200' height='300'/%3E" alt="">
      </main></body></html>`);

    expect(result.issues).toEqual([]);
    expect(result.widths[0]).toBe(MAX_WIDTH);
    expect(result.widths.at(-1)).toBe(MIN_WIDTH);
    expect(result.partial).toBe(false);
    expect(result.truncated).toBe(false);
    expect(result.metaViewport).toContain('device-width');
    expect(page.viewportSize()).toEqual({ width: 1366, height: 768 });
  }, 60_000);

  it('un container cu latime fixa face pagina sa se deruleze pe orizontala', async () => {
    const result = await audit(`<!doctype html><html lang="ro"><head>${HEAD}</head><body>
      <p>Început</p>
      <div id="lat" style="width: 1200px; height: 100px; background: #ccd">Tabel cu lățime fixă</div>
      </body></html>`);

    const scroll = result.issues.find((i) => i.kind === 'derulare-orizontala')!;
    expect(scroll).toBeDefined();
    expect(scroll.level).toBe('visible');
    // 1220 px: incape (1200 px + bara de derulare); sub 1200 px: nu mai incape
    expect(scroll.widthMax).toBeLessThan(1220);
    expect(scroll.widthMax).toBeGreaterThanOrEqual(1160);
    expect(scroll.widthMin).toBe(MIN_WIDTH);
    expect(scroll.elements.map((e) => e.selector)).toEqual(['#lat']);
    expect(scroll.details.overflowPx).toBeGreaterThan(0);
    // Captura la latimea problemei, cu chenarul containerului si marginea ferestrei
    expect(scroll.image).not.toBeNull();
    expect(scroll.image!.data.subarray(0, 2)).toEqual(Buffer.from([0xff, 0xd8])); // JPEG
    expect(scroll.boxes).toHaveLength(1);
    expect(scroll.details.edgeX).toBeGreaterThan(0);
    // O singura problema: paragraful din container nu e raportat separat
    expect(kinds(result).filter((k) => k === 'derulare-orizontala')).toHaveLength(1);
  }, 60_000);

  it('fara timp pentru re-verificarea pe ecran, semnalul ramane fara captura, cu motivul "time"', async () => {
    await page.setContent(`<!doctype html><html lang="ro"><head>${HEAD}</head><body>
      <div id="lat" style="width: 1200px; height: 100px; background: #ccd">Tabel cu lățime fixă</div>
      </body></html>`);
    const result = await auditLayout(page, { revealBudgetMs: -1 });
    const scroll = result.issues.find((i) => i.kind === 'derulare-orizontala')!;
    expect(scroll.image).toBeNull();
    expect(scroll.details.captureSkipped).toBe('time');
  }, 60_000);

  it('cu derularea ascunsa (overflow-x: hidden), textul e taiat la marginea paginii', async () => {
    const result = await audit(`<!doctype html><html lang="ro"><head>${HEAD}
      <style>body { overflow-x: hidden; }</style></head><body>
      <p id="lung" style="width: 1000px">Acest paragraf are o lățime fixă de 1000 de pixeli, deci pe un ecran mai îngust o parte din rânduri nu se mai vede deloc.</p>
      </body></html>`);

    expect(kinds(result)).not.toContain('derulare-orizontala');
    const cut = result.issues.find((i) => i.kind === 'taiat-la-marginea-paginii')!;
    expect(cut).toBeDefined();
    expect(cut.level).toBe('visible');
    expect(cut.elements[0]!.selector).toBe('#lung');
    expect(cut.widthMax).toBeLessThan(1000);
    expect(cut.widthMin).toBe(MIN_WIDTH);
  }, 60_000);

  it('titlul si meniul pozitionat absolut se suprapun sub o anumita latime', async () => {
    const result = await audit(`<!doctype html><html lang="ro"><head>${HEAD}
      <style>
        header { position: relative; height: 60px; }
        h1 { margin: 0; font-size: 24px; line-height: 60px; padding-left: 16px; white-space: nowrap; }
        nav { position: absolute; right: 16px; top: 18px; white-space: nowrap; }
        nav a { margin-left: 16px; }
      </style></head><body>
      <header><h1 id="titlu">Primăria Comunei Exemplu</h1>
        <nav><a id="m1" href="#">Servicii publice</a><a href="#">Anunțuri</a><a href="#">Contact</a></nav>
      </header></body></html>`);

    const collisions = result.issues.filter((i) => i.kind === 'elemente-suprapuse');
    expect(collisions.length).toBeGreaterThan(0);
    const first = collisions[0]!;
    expect(first.level).toBe('visible'); // text peste text
    expect(first.elements.map((e) => e.selector)).toContain('#titlu');
    expect(first.widthMax).toBeLessThan(MAX_WIDTH);
    expect(first.details.overlap!.width).toBeGreaterThan(0);
    expect(first.image).not.toBeNull();
    expect(first.boxes).toHaveLength(2);
  }, 60_000);

  it('meniul cu inaltime fixa si overflow: hidden isi pierde linkurile pe ecran ingust', async () => {
    const result = await audit(`<!doctype html><html lang="ro"><head>${HEAD}
      <style>
        nav { height: 40px; overflow: hidden; display: flex; flex-wrap: wrap; gap: 0 24px; padding: 8px; }
      </style></head><body>
      <nav><a href="#">Acasă</a><a href="#">Despre primărie</a><a href="#">Servicii publice</a>
        <a href="#">Anunțuri și licitații</a><a id="ultim" href="#">Contact</a></nav>
      <main><p>Conținut</p></main></body></html>`);

    const cut = result.issues.filter((i) => i.kind === 'iese-din-container');
    expect(cut.length).toBeGreaterThan(0);
    expect(cut.every((i) => i.level === 'visible')).toBe(true); // linkuri: nu mai pot fi apasate
    expect(cut.flatMap((i) => i.elements.map((e) => e.selector))).toContain('#ultim');
  }, 60_000);

  it('suprapunerea voita (la toate latimile) si textul taiat voit cu "..." nu sunt raportate', async () => {
    const result = await audit(`<!doctype html><html lang="ro"><head>${HEAD}
      <style>
        .hero { position: relative; }
        .hero img { width: 100%; height: 300px; display: block; }
        .hero h2 { position: absolute; left: 16px; bottom: 16px; margin: 0; }
        .scurt { width: 200px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      </style></head><body>
      <div class="hero"><img alt="" src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='10' height='10'/%3E"><h2>Titlu peste imagine</h2></div>
      <p class="scurt">Un titlu de articol foarte lung, tăiat voit cu puncte de suspensie</p>
      </body></html>`);

    expect(result.issues).toEqual([]);
  }, 60_000);

  it('gaseste media queries suprapuse si verifica latimile din jurul breakpoint-urilor', async () => {
    const result = await audit(`<!doctype html><html lang="ro"><head>${HEAD}
      <style>
        @media (max-width: 768px) { p { color: #333; } }
        @media (min-width: 768px) { p { color: #000; } }
        @media (min-width: 1024px) and (max-width: 1279.98px) { p { font-weight: bold; } }
      </style></head><body><p>Text</p></body></html>`);

    const clash = result.issues.find((i) => i.kind === 'media-queries-suprapuse')!;
    expect(clash).toBeDefined();
    expect(clash.widthMin).toBe(768);
    expect(clash.widthMax).toBe(768);
    expect(clash.details.rules!.map((r) => r.text)).toEqual([
      '(max-width: 768px)',
      '(min-width: 768px)',
    ]);
    // Fara alte suprapuneri: 1279.98 px nu se suprapune cu nimic
    expect(kinds(result).filter((k) => k === 'media-queries-suprapuse')).toHaveLength(1);
    expect(result.breakpoints.map((b) => `${b.feature}:${b.px}`)).toEqual(
      expect.arrayContaining([
        'max-width:768',
        'min-width:768',
        'min-width:1024',
        'max-width:1279.98',
      ]),
    );
    expect(result.widths).toEqual(expect.arrayContaining([767, 768, 769, 1023, 1024, 1279]));
  }, 60_000);

  it('pagina cu mai multe elemente decat limita e marcata: restul nu a fost verificat', async () => {
    const paragraphs = Array.from({ length: MAX_ELEMENTS + 100 }, (_, i) => `<p>Rândul ${i}</p>`);
    const result = await audit(`<!doctype html><html lang="ro"><head>${HEAD}</head><body>
      ${paragraphs.join('')}</body></html>`);
    expect(result.truncated).toBe(true);
  }, 60_000);

  it('lipsa meta viewport e semnalata', async () => {
    const result = await audit(`<!doctype html><html lang="ro"><head><meta charset="utf-8"></head>
      <body><p>Pagină fără meta viewport</p></body></html>`);

    expect(result.metaViewport).toBeNull();
    expect(result.issues).toMatchObject([
      { kind: 'fara-meta-viewport', level: 'visible', widthMin: null, elements: [], image: null },
    ]);
  }, 60_000);
});

describe('pagini cu scripturi care reactioneaza la redimensionare', () => {
  it('asteapta scriptul intarziat si gaseste capetele exacte ale intervalului', async () => {
    // Ca un carusel: la 250 ms dupa ultima redimensionare (mai mult decat asteptarea fixa de
    // 150 ms de dinainte), scriptul muta linkul sub bara care il taie, doar intre 503 si 856 px.
    // Capetele nu sunt nici latimi masurate din 60 in 60, nici breakpoint-uri CSS.
    const result = await audit(`<!doctype html><html lang="ro"><head>${HEAD}
      <style>
        #bara { height: 40px; overflow: hidden; padding: 8px; background: #eef; }
      </style></head><body>
      <div id="bara"><a id="link" href="#">Programări online</a></div>
      <main><p>Conținut</p></main>
      <script>
        const link = document.getElementById('link');
        const apply = () => {
          const w = window.innerWidth;
          link.style.display = 'block';
          link.style.marginTop = w >= 503 && w <= 856 ? '60px' : '0';
        };
        apply();
        let timer;
        window.addEventListener('resize', () => {
          clearTimeout(timer);
          timer = setTimeout(apply, 250);
        });
        window.__original = window.setTimeout;
      </script></body></html>`);

    const cut = result.issues.filter((i) => i.kind === 'iese-din-container');
    expect(cut).toHaveLength(1);
    expect(cut[0]).toMatchObject({ level: 'visible', widthMin: 503, widthMax: 856 });
    expect(cut[0]!.details.approximate).toBeUndefined();
    expect(cut[0]!.elements[0]!.selector).toBe('#link');

    // Functiile paginii sunt puse la loc
    expect(await page.evaluate('window.setTimeout === window.__original')).toBe(true);
    expect(await page.evaluate('window.__w4aTimers === undefined')).toBe(true);
  }, 60_000);
});

describe('pagini care isi refac elementele (captura)', () => {
  it('captura gaseste elementul refacut sau o copie vizibila, dupa selector si text', async () => {
    await page.setContent(`<!doctype html><html lang="ro"><head>${HEAD}
      <style>
        .pista { position: relative; height: 60px; overflow: hidden; }
        .card { position: absolute; top: 0; width: 200px; }
      </style></head><body>
      <div id="bara"><a href="#">Programări online</a></div>
      <div class="pista">
        <div class="card" style="left: -1000px"><h4>Anunț important</h4></div>
        <div class="card" style="left: 20px"><h4>Anunț important</h4></div>
      </div>
      <div class="pista"><div class="card" style="left: -1000px"><h4>Fără copie</h4></div></div>
      </body></html>`);
    // Numerele elementelor, ca la masurare
    await page.evaluate(`(${MEASURE_SCRIPT})(${MAX_ELEMENTS})`);
    const ids = (await page.evaluate(`(() => {
      const state = window.__w4aLayout;
      const find = (el) => [...state.els].find(([, n]) => n === el)[0];
      return [
        find(document.querySelector('#bara a')),
        find(document.querySelectorAll('.card h4')[0]),
        find(document.querySelectorAll('.card h4')[2]),
      ];
    })()`)) as number[];
    // Pagina rescrie bara: linkul vechi dispare, cel nou e identic
    await page.evaluate(
      `document.getElementById('bara').innerHTML = '<a href="#">Programări online</a>'`,
    );

    const fallbacks = [
      { selector: '#bara > a', text: 'Programări online' },
      { selector: 'div:nth-of-type(1) > div:nth-of-type(1) > h4', text: 'Anunț important' },
      { selector: 'div:nth-of-type(2) > div > h4', text: 'Fără copie' },
    ];
    type Found = { box: [number, number, number, number] } | null;
    const found = (await page.evaluate(
      `(${DESCRIBE_SCRIPT})(${JSON.stringify(ids)}, ${JSON.stringify(fallbacks)})`,
    )) as Found[];

    // 1. linkul rescris e gasit (nodul nou, la locul lui)
    expect(found[0]!.box[0]).toBeGreaterThanOrEqual(0);
    // 2. cardul din afara ecranului: e folosita copia vizibila, cu acelasi text
    expect(found[1]!.box[0]).toBeGreaterThanOrEqual(0);
    // 3. fara copie vizibila: ramane elementul, in afara ecranului (captura va fi sarita)
    expect(found[2]!.box[0]).toBeLessThan(0);
    // Fara rezerve (ca la descrierea initiala), linkul vechi nu mai exista
    const plain = (await page.evaluate(`(${DESCRIBE_SCRIPT})(${JSON.stringify(ids)})`)) as Found[];
    expect(plain[0]).toBeNull();
  }, 60_000);
});

describe('efecte la derulare si carusele', () => {
  it('un element estompat si deplasat pana ajungi la el nu e raportat (re-verificarea la vedere)', async () => {
    // Ca pe cvisor.ro: cat timp panoul nu e pe ecran, sta deplasat la stanga (si estompat), deci
    // butonul pare taiat de marginea paginii; cand derulezi pana la el, intra la loc. Efectul
    // exista doar sub 900 px (la latimi mari panoul are loc).
    const result = await audit(`<!doctype html><html lang="ro"><head>${HEAD}
      <style>
        body { overflow-x: hidden; }
        .spatiu { height: 2500px; }
        .panou { padding: 16px; }
      </style></head><body>
      <div class="spatiu">Început</div>
      <div class="panou" id="panou"><a id="buton" href="#">Contactează-ne</a></div>
      <div class="spatiu">Sfârșit</div>
      <script>
        const panou = document.getElementById('panou');
        const aplica = () => {
          const r = panou.getBoundingClientRect();
          const peEcran = r.top < innerHeight && r.bottom > 0;
          const ascuns = innerWidth < 900 && !peEcran;
          panou.style.transform = ascuns ? 'translateX(-80px)' : 'none';
          panou.style.opacity = ascuns ? '0.3' : '1';
        };
        aplica();
        addEventListener('scroll', aplica);
        addEventListener('resize', aplica);
      </script></body></html>`);

    const flagged = result.issues.flatMap((i) => i.elements.map((e) => e.selector));
    expect(flagged).not.toContain('#buton');
  }, 60_000);

  it('caruselul care se roteste singur: defectul de pe un card ascuns la inceput e gasit la rotire', async () => {
    // Ca in page-scan.ts: urmarirea timerelor pusa inaintea scripturilor paginii
    await context.addInitScript(TIMERS_INSTALL_SCRIPT);
    await page.route('http://carusel.test/', (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: `<!doctype html><html lang="ro"><head>${HEAD}
      <style>
        .carusel { position: relative; overflow: hidden; height: 120px; margin: 16px; }
        .slide { display: none; padding: 8px; }
        .slide.activ { display: block; }
        .card { height: 40px; overflow: hidden; }
      </style></head><body>
      <div class="carusel">
        <div class="slide activ"><div class="card"><p>Primul card</p></div></div>
        <div class="slide"><div class="card"><p id="lung">Un titlu de anunț foarte lung, care pe ecran îngust se rupe pe mai multe rânduri</p></div></div>
        <div class="slide"><div class="card"><p>Al treilea card</p></div></div>
      </div>
      <script>
        let activ = 0;
        setInterval(() => {
          const slides = document.querySelectorAll('.slide');
          slides[activ].classList.remove('activ');
          activ = (activ + 1) % slides.length;
          slides[activ].classList.add('activ');
        }, 2000);
      </script></body></html>`,
      }),
    );
    await page.goto('http://carusel.test/');
    const result = await auditLayout(page);

    const cut = result.issues.filter((i) => i.kind === 'iese-din-container');
    expect(cut.map((i) => i.elements[0]?.selector)).toEqual(['#lung']);
    // Apare dupa prima rotire si are captura (cardul era pe ecran atunci)
    expect(cut[0]!.details.rotation).toBe(1);
    expect(cut[0]!.image).not.toBeNull();
    // Doua pozitii noi (cardurile 2 si 3); a treia rotire revine la primul card
    expect(result.rotations).toBe(2);
    // Rotirile noastre au facut un ciclu complet (ne-am oprit cand a revenit la inceput)
    expect(await page.evaluate('document.querySelector(".slide.activ").textContent.trim()')).toBe(
      'Primul card',
    );
  }, 90_000);

  it('un timer lung care nu misca nimic pe pagina nu e numarat ca rotire', async () => {
    await context.addInitScript(TIMERS_INSTALL_SCRIPT);
    await page.route('http://timer.test/', (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: `<!doctype html><html lang="ro"><head>${HEAD}</head><body>
      <p>Pagina fara carusel</p>
      <script>
        window.__bataie = 0;
        setInterval(() => window.__bataie++, 2000);
      </script></body></html>`,
      }),
    );
    await page.goto('http://timer.test/');
    const result = await auditLayout(page);
    expect(result.rotations).toBe(0);
  }, 60_000);

  it('caruselul care sare la alt card la redimensionare: rotirea tintita aduce cardul cu defectul si il fotografiaza', async () => {
    // Ca Owl pe primaria-iasi.ro: cand se schimba numarul de carduri pe ecran (aici sub 500 px),
    // banda e refacuta si sare la cardul 3; inapoi la latimea problemei, cardul cu defectul (primul)
    // ramane in afara caruselului. Pana la el sunt ~8 rotiri (2 -> 9, apoi 0): peste MAX_ROTATIONS
    // (cate exact depinde de unde a lasat caruselul rotirea pozitiilor, `auditRotations`).
    await context.addInitScript(TIMERS_INSTALL_SCRIPT);
    const cards = Array.from({ length: 10 }, (_, i) =>
      i === 0
        ? '<div class="card"><p class="titlu" id="lung">Comunicat de presă: finalizarea proiectului de reabilitare a clădirii fostei băi comunale din centrul orașului</p></div>'
        : `<div class="card"><p class="titlu">Anunțul ${i + 1}</p></div>`,
    ).join('');
    await page.route('http://carusel-owl.test/', (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: `<!doctype html><html lang="ro"><head>${HEAD}
      <style>
        .carusel { overflow: hidden; margin: 16px; }
        .banda { display: flex; }
        .card { flex: 0 0 auto; padding: 8px; }
        .titlu { margin: 0; height: 3em; overflow: hidden; }
      </style></head><body>
      <div class="carusel"><div class="banda">${cards}</div></div>
      <script>
        const carusel = document.querySelector('.carusel');
        const banda = document.querySelector('.banda');
        const toate = [...document.querySelectorAll('.card')];
        let activ = 0;
        let pePagina = innerWidth >= 500 ? 2 : 1;
        const aranjeaza = () => {
          const latime = carusel.clientWidth / pePagina;
          for (const card of toate) card.style.width = latime + 'px';
          banda.style.transform = 'translateX(' + -activ * latime + 'px)';
        };
        addEventListener('resize', () => {
          const acum = innerWidth >= 500 ? 2 : 1;
          if (acum !== pePagina) activ = 2;
          pePagina = acum;
          aranjeaza();
        });
        setInterval(() => {
          activ = (activ + 1) % toate.length;
          aranjeaza();
        }, 2000);
        aranjeaza();
      </script></body></html>`,
      }),
    );
    await page.goto('http://carusel-owl.test/');
    const result = await auditLayout(page);

    const cut = result.issues.filter((i) => i.kind === 'iese-din-container');
    expect(cut.map((i) => i.elements[0]?.selector)).toEqual(['#lung']);
    // Fotografiat dupa ce rotirea tintita l-a adus pe ecran, fara motivul "nu se vedea"
    expect(cut[0]!.image).not.toBeNull();
    expect(cut[0]!.details.captureSkipped).toBeUndefined();
    expect(cut[0]!.details.capturedAfterRotation).toBeGreaterThan(0);
    expect(cut[0]!.boxes.length).toBeGreaterThan(0);
  }, 120_000);

  it('cat dureaza verificarea, timerele lungi si animatiile infinite stau; la final pornesc', async () => {
    await page.setContent(`<!doctype html><html lang="ro"><head>${HEAD}
      <style>
        @keyframes rotire { to { transform: rotate(360deg); } }
        #roata { width: 20px; height: 20px; animation: rotire 1s linear infinite; }
      </style></head><body><div id="roata"></div></body></html>`);
    await page.evaluate(TIMERS_INSTALL_SCRIPT);
    await page.evaluate(TIMERS_FREEZE_SCRIPT);
    await page.evaluate(`(() => {
      window.__lung = 0;
      window.__scurt = 0;
      window.__interval = 0;
      setTimeout(() => window.__lung++, 1000);
      setTimeout(() => window.__scurt++, 50);
      const anulat = setTimeout(() => window.__lung += 100, 1200);
      clearTimeout(anulat);
      window.__id = setInterval(() => window.__interval++, 1000);
    })()`);
    const playState = () => page.evaluate('document.getAnimations()[0].playState');

    await page.waitForTimeout(1500);
    expect(await page.evaluate('[window.__lung, window.__scurt, window.__interval]')).toEqual([
      0, 1, 0,
    ]);
    expect(await playState()).toBe('paused');

    await page.evaluate(TIMERS_RESTORE_SCRIPT);
    await page.waitForTimeout(1300);
    // Timerul lung a rulat o data (cel anulat nu), intervalul a pornit, animatia merge iar
    expect(await page.evaluate('[window.__lung, window.__interval >= 1]')).toEqual([1, true]);
    expect(await playState()).toBe('running');
    expect(await page.evaluate('window.__w4aTimers === undefined')).toBe(true);
    await page.evaluate('clearInterval(window.__id)');
  }, 30_000);

  it('timerele lungi pornite de pagina inainte de inghetare (ex. rotirea unui carusel) stau si ele', async () => {
    await page.setContent(
      `<!doctype html><html lang="ro"><head>${HEAD}</head><body></body></html>`,
    );
    // Urmarirea e pusa inaintea scripturilor paginii (ca prin addInitScript, in page-scan.ts)
    await page.evaluate(TIMERS_INSTALL_SCRIPT);
    await page.evaluate(`(() => {
      window.__rotiri = 0;
      window.__lung = 0;
      window.__anulat = 0;
      window.__carusel = setInterval(() => window.__rotiri++, 1000);
      setTimeout(() => window.__lung++, 1100);
      window.__deAnulat = setInterval(() => window.__anulat++, 1000);
    })()`);
    await page.evaluate(TIMERS_FREEZE_SCRIPT);
    // Pagina isi poate anula in continuare timerul (are acelasi numar)
    await page.evaluate('clearInterval(window.__deAnulat)');

    await page.waitForTimeout(1500);
    expect(await page.evaluate('[window.__rotiri, window.__lung, window.__anulat]')).toEqual([
      0, 0, 0,
    ]);

    await page.evaluate(TIMERS_RESTORE_SCRIPT);
    await page.waitForTimeout(1400);
    // La final pornesc la loc; cel anulat de pagina nu
    expect(await page.evaluate('[window.__rotiri >= 1, window.__lung, window.__anulat]')).toEqual([
      true,
      1,
      0,
    ]);
    await page.evaluate('clearInterval(window.__carusel)');
  }, 30_000);
});

describe('verificarea vizuala a suprapunerilor (metoda VISER, adaptata)', () => {
  /** Numarul unui element (dupa selector), ca la masurare. */
  async function idsOf(selectors: string[]): Promise<number[]> {
    await page.evaluate(`(${MEASURE_SCRIPT})(${MAX_ELEMENTS})`);
    return (await page.evaluate(`(() => {
      const state = window.__w4aLayout;
      return ${JSON.stringify(selectors)}.map((sel) => {
        const el = document.querySelector(sel);
        return [...state.els].find(([, n]) => n === el)[0];
      });
    })()`)) as number[];
  }
  async function visible(selA: string, selB: string, region: Rect) {
    const ids = (await idsOf([selA, selB])) as [number, number];
    const blank = await context.newPage();
    try {
      return await overlapVisible(page, blank, { ids, fallbacks: [null, null], region });
    } finally {
      await blank.close();
    }
  }
  const PAGE = (body: string) =>
    `<!doctype html><html lang="ro"><head>${HEAD}<style>
      .poz { position: absolute; font: 20px/24px sans-serif; color: #000; }
    </style></head><body>${body}</body></html>`;

  it('un text acoperit de un card opac din fata nu se vede: suprapunerea nu e reala', async () => {
    await page.setContent(
      PAGE(`<p id="spate" class="poz" style="left: 20px; top: 20px; margin: 0">Organizație studențească</p>
      <div style="position: absolute; left: 120px; top: 0; width: 300px; height: 80px; background: #fff; z-index: 2">
        <h3 id="fata" class="poz" style="left: 10px; top: 20px; margin: 0">Festivalul</h3>
      </div>`),
    );
    expect(await visible('#spate', '#fata', [130, 20, 120, 24])).toBe(false);
  }, 30_000);

  it('doua texte de aceeasi culoare, unul peste altul, se vad: suprapunerea e reala', async () => {
    await page.setContent(
      PAGE(`<p id="a" class="poz" style="left: 20px; top: 20px; margin: 0">Primăria Valea Verde</p>
      <p id="b" class="poz" style="left: 60px; top: 26px; margin: 0">Servicii publice</p>`),
    );
    expect(await visible('#a', '#b', [60, 26, 150, 18])).toBe(true);
  }, 30_000);

  it('doua texte apropiate, care nu se ating, nu sunt o suprapunere vizibila', async () => {
    await page.setContent(
      PAGE(`<p id="a" class="poz" style="left: 20px; top: 20px; margin: 0">everyone.</p>
      <p id="b" class="poz" style="left: 20px; top: 52px; margin: 0">Hide Section</p>`),
    );
    // Casetele se ating la margine, dar literele sunt la ~8 px una de alta
    expect(await visible('#a', '#b', [20, 40, 80, 14])).toBe(false);
  }, 30_000);
});

describe('verificarea vizuala a continutului taiat (metoda VERVE, adaptata)', () => {
  const PAGE = (style: string, body: string) =>
    `<!doctype html><html lang="ro"><head>${HEAD}<style>
      .c { width: 400px; height: 36px; overflow: hidden; font: 40px/1 Arial, sans-serif; color: #000; }
      ${style}
    </style></head><body>${body}</body></html>`;

  /** Masoara pagina si verifica elementul dat; la marginea paginii, caseta e latimea ferestrei. */
  async function check(selector: string, edge = false) {
    const snap = (await page.evaluate(`(${MEASURE_SCRIPT})(${MAX_ELEMENTS})`)) as LayoutSnapshot;
    const id = (await page.evaluate(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      return [...window.__w4aLayout.els].find(([, n]) => n === el)[0];
    })()`)) as number;
    const e = snap.elements.find((el) => el.id === id)!;
    const clipBox = edge ? viewportRect(snap) : e.clip!.box;
    const blank = await context.newPage();
    try {
      return await clippedContentVisible(page, blank, {
        id,
        fallback: null,
        rects: e.rects,
        clipBox,
      });
    } finally {
      await blank.close();
    }
  }

  it('doar spatiul gol de sub litere e taiat: nu e defect', async () => {
    await page.setContent(PAGE('', `<div class="c"><span id="t">acasa acum</span></div>`));
    expect(await check('#t')).toBe(false);
  }, 30_000);

  it('literele cu "coada" (g, p, y) sunt taiate jos: defect real', async () => {
    await page.setContent(PAGE('', `<div class="c"><span id="t">pagini gratuite</span></div>`));
    expect(await check('#t')).toBe(true);
  }, 30_000);

  it('titlul cu inaltime fixa isi taie singur ultimul rand: defect real', async () => {
    await page.setContent(
      PAGE(
        '#t { width: 200px; height: 3em; overflow: hidden; margin: 0; font: 16px/1.5 Arial; }',
        `<p id="t">Comunicat de presă: finalizarea proiectului de reabilitare a clădirii fostei băi</p>`,
      ),
    );
    expect(await check('#t')).toBe(true);
  }, 30_000);

  it('text alb taiat dintr-un card inchis, pe fundal alb in afara lui: defect real', async () => {
    // Ca pe primaria-iasi.ro: fara culoarea fortata, literele albe ar disparea pe fundalul alb
    await page.setContent(
      PAGE(
        'body { background: #fff; } .card { background: #123; width: 220px; height: 60px; overflow: hidden; margin-top: 40px; display: flex; align-items: flex-end; } #t { color: #fff; margin: 0; font: 20px/1.4 Arial; }',
        `<div class="card"><p id="t">Comunicat de presă privind reabilitarea clădirii fostei băi comunale</p></div>`,
      ),
    );
    expect(await check('#t')).toBe(true);
    expect(await page.evaluate(`document.querySelector("#t").getAttribute("style") ?? ""`)).toBe(
      '',
    );
  }, 30_000);

  it('linkul cazut sub meniul cu inaltime fixa nu se mai vede deloc: defect real', async () => {
    await page.setContent(
      PAGE(
        'nav { height: 30px; overflow: hidden; width: 300px; } nav a { display: block; line-height: 30px; }',
        `<nav><a href="#">Acasă</a><a id="t" href="#">Contact</a></nav>`,
      ),
    );
    expect(await check('#t')).toBe(true);
    // Taierea e pusa la loc
    expect(await page.evaluate(`getComputedStyle(document.querySelector("nav")).overflowY`)).toBe(
      'hidden',
    );
  }, 30_000);

  it('la marginea paginii: spatiile de la capatul randului nu sunt defect, un cuvant taiat este', async () => {
    const spaces = ' '.repeat(400);
    await page.setContent(
      PAGE(
        'body { overflow-x: hidden; } p { white-space: pre; margin: 0; font: 20px Arial, sans-serif; }',
        `<p id="gol">Scurt${spaces}</p><p id="plin">Scurt${spaces}Final</p>`,
      ),
    );
    expect(await check('#gol', true)).toBe(false);
    expect(await check('#plin', true)).toBe(true);
    // Nimic ramas in stilul lui <body> (captura paginii intregi poate lasa atributul gol, "")
    expect((await page.evaluate(`document.body.getAttribute("style")`)) ?? '').toBe('');
    expect(await page.evaluate(`getComputedStyle(document.body).overflowX`)).toBe('hidden');
  }, 30_000);

  it('daca pagina se rearanjeaza cand ridicam taierea, nu decidem (semnalul ramane)', async () => {
    // overflow: hidden face containerul sa-si cuprinda elementul plutitor; fara el, isi schimba inaltimea
    await page.setContent(
      PAGE(
        '#c { overflow: hidden; width: 400px; font: 16px Arial; } #f { float: left; width: 100px; height: 120px; }',
        `<div id="c" style="color: #000"><div id="f"></div><span id="t">acasa acum</span></div>`,
      ),
    );
    expect(await check('#t')).toBeNull();
    expect(await page.evaluate(`document.querySelector("#c").getAttribute("style")`)).toBe(
      'color: #000',
    );
  }, 30_000);
});

describe('straturi peste pagina (banner de cookie-uri, fereastra la deschidere)', () => {
  // Re-verificarea aduce elementul in mijlocul ecranului; o fereastra cat tot ecranul il acopera
  // oricum. Fara ascunderea ei, pozele cu si fara link ar fi identice, iar verificarea vizuala ar
  // lua defectul real drept alarma falsa.
  /** Meniul cu inaltime fixa care isi pierde linkul "Contact", la mijlocul paginii. */
  const MENU = `<div style="height: 1500px">Început</div>
      <nav id="meniu"><a href="#">Acasă</a><a href="#">Despre primărie</a><a href="#">Servicii publice</a>
        <a href="#">Anunțuri și licitații</a><a id="ultim" href="#">Contact</a></nav>
      <div style="height: 1500px">Sfârșit</div>`;
  const STYLE = `#meniu { height: 40px; overflow: hidden; display: flex; flex-wrap: wrap; gap: 0 24px; padding: 8px; }
        .strat { position: fixed; inset: 0; background: #fff; z-index: 1000; }`;

  /** Defectul real (linkul taiat) e raportat, cu captura? */
  function cutLink(result: LayoutAuditResult) {
    return result.issues.find(
      (i) => i.kind === 'iese-din-container' && i.elements.some((e) => e.selector === '#ultim'),
    );
  }

  it('fereastra aparuta la deschidere, cu continutul marcat "visibility: visible": defectul ramane, cu captura', async () => {
    // Ascunderea prin visibility a ferestrei nu ascunde un copil care cere singur "visible"
    const result = await audit(`<!doctype html><html lang="ro"><head>${HEAD}
      <style>${STYLE} .dialog { visibility: visible; position: absolute; inset: 0; background: #fff; }</style>
      </head><body>${MENU}
      <div id="fereastra" class="strat" style="opacity: 0.98"><div class="dialog">Abonează-te la newsletter</div></div>
      </body></html>`);

    expect(cutLink(result)?.image).toBeTruthy();
    // Fereastra e pusa la loc
    expect(await page.evaluate(`document.querySelector("#fereastra").style.opacity`)).toBe('0.98');
    expect(
      await page.evaluate(`getComputedStyle(document.querySelector("#fereastra")).opacity`),
    ).toBe('0.98');
  }, 60_000);

  it('stratul care apare abia la derulare: defectul ramane, cu captura', async () => {
    const result = await audit(`<!doctype html><html lang="ro"><head>${HEAD}
      <style>${STYLE} #promo { display: none; } #promo.strat { display: block; }</style>
      </head><body>${MENU}
      <div id="promo">Descarcă aplicația noastră</div>
      <script>
        addEventListener('scroll', () => document.getElementById('promo').classList.toggle('strat', scrollY > 100));
      </script></body></html>`);

    expect(cutLink(result)?.image).toBeTruthy();
  }, 60_000);

  it('stratul din Shadow DOM (ex. un widget de chat sau de cookie-uri): defectul ramane, cu captura', async () => {
    const result = await audit(`<!doctype html><html lang="ro"><head>${HEAD}
      <style>${STYLE}</style></head><body>${MENU}
      <div id="gazda"></div>
      <script>
        document.getElementById('gazda').attachShadow({ mode: 'open' }).innerHTML =
          '<style>div { position: fixed; inset: 0; background: #fff; }</style><div>Folosim cookie-uri</div>';
      </script></body></html>`);

    expect(cutLink(result)?.image).toBeTruthy();
  }, 60_000);

  it('ascunde elementele fixe si antetul lipit pe toata pagina; lasa panourile din sectiuni si stratul cu elementul', async () => {
    await page.setContent(`<!doctype html><html lang="ro"><head>${HEAD}
      <style>
        #antet { position: sticky; top: 0; height: 50px; }
        section { height: 300px; }
        #panou { position: sticky; top: 0; height: 100px; }
        .spatiu { height: 3000px; }
        #cookie { position: fixed; bottom: 0; left: 0; right: 0; transition: opacity 2s; }
        #meniu-fix { position: fixed; top: 0; right: 0; }
      </style></head><body>
      <header id="antet">Antet</header>
      <section><div id="panou">Pas 1</div></section>
      <div class="spatiu"></div>
      <div id="cookie" style="opacity: 0.9 !important">Folosim cookie-uri.</div>
      <div id="gazda"></div>
      <div id="meniu-fix"><a id="tinta" href="#">Meniu</a></div>
      <script>
        const root = document.getElementById('gazda').attachShadow({ mode: 'open' });
        root.innerHTML =
          '<style>#chat-strat { position: fixed; bottom: 0; right: 0; }</style><div id="chat-strat">Chat</div>';
      </script></body></html>`);
    const run = (hide: boolean) =>
      page.evaluate(
        `(${OVERLAYS_SCRIPT})([999999], [{ selector: "#tinta", text: null }], ${hide})`,
      );
    const opacity = (code: string) => page.evaluate(`getComputedStyle(${code}).opacity`);
    const chat = `document.getElementById("gazda").shadowRoot.getElementById("chat-strat")`;

    expect(await run(true)).toBe(3); // antetul, bannerul, chatul
    expect(await opacity(`document.getElementById("antet")`)).toBe('0');
    expect(await opacity(`document.getElementById("cookie")`)).toBe('0'); // fara tranzitie
    expect(await opacity(chat)).toBe('0');
    expect(await opacity(`document.getElementById("panou")`)).toBe('1');
    expect(await opacity(`document.getElementById("meniu-fix")`)).toBe('1');

    await run(false);
    expect(await page.evaluate(`document.getElementById("cookie").getAttribute("style")`)).toBe(
      'opacity: 0.9 !important;',
    );
    expect(await page.evaluate(`document.getElementById("antet").getAttribute("style")`)).toBe(
      null,
    );
    expect(await opacity(chat)).toBe('1');
  }, 30_000);
});

describe('elementele fixe pe ecran (banner, fereastra, meniu fix)', () => {
  /** Semnalele dintr-un element fix, cu selectorul elementelor. */
  const inLayer = (result: LayoutAuditResult) =>
    result.issues
      .filter((i) => i.details.fixedLayer)
      .map((i) => ({ kind: i.kind, selectors: i.elements.map((e) => e.selector), issue: i }));

  it('butonul bannerului de cookie-uri iese din ecran pe telefon: raportat, cu captura', async () => {
    const result = await audit(`<!doctype html><html lang="ro"><head>${HEAD}
      <style>
        #cookie { position: fixed; left: 0; right: 0; bottom: 0; padding: 12px; background: #eee; }
        #cookie .butoane { white-space: nowrap; }
        #cookie button { width: 160px; margin-right: 8px; }
      </style></head><body><main style="height: 2000px"><h1>Pagina</h1></main>
      <div id="cookie"><p>Folosim cookie-uri.</p>
        <div class="butoane"><button>Setări</button><button>Refuz</button><button id="accept">Accept tot</button></div>
      </div></body></html>`);

    const cut = inLayer(result).find(
      (i) => i.kind === 'taiat-la-marginea-paginii' && i.selectors.includes('#accept'),
    );
    expect(cut).toBeDefined();
    expect(cut!.issue.widthMax).toBeLessThan(560);
    expect(cut!.issue.image).not.toBeNull();
    // Linia "marginea ecranului" (ce e dincolo se vede derulind) nu se pune la elementele fixe
    expect(cut!.issue.details.edgeX).toBeUndefined();
  }, 60_000);

  it('fereastra fixa prea inalta pe ecran ingust isi pierde butonul de jos: raportat, cu captura', async () => {
    const result = await audit(`<!doctype html><html lang="ro"><head>${HEAD}
      <style>
        #fereastra { position: fixed; top: 80px; left: 50%; transform: translateX(-50%);
          width: min(90vw, 900px); background: #fff; border: 1px solid #333; padding: 16px; }
        #fereastra p { margin: 0 0 12px; }
      </style></head><body><main style="height: 2000px"><h1>Pagina</h1></main>
      <div id="fereastra" role="dialog" aria-label="Abonare">
        ${'<p>Primești săptămânal noutățile despre admitere, burse, cazare și evenimentele universității.</p>'.repeat(10)}
        <button id="inchide">Închide</button>
      </div></body></html>`);

    const lost = inLayer(result).find(
      (i) => i.kind === 'taiat-la-marginea-paginii' && i.selectors.includes('#inchide'),
    );
    expect(lost).toBeDefined();
    expect(lost!.issue.widthMin).toBe(MIN_WIDTH);
    expect(lost!.issue.image).not.toBeNull();
  }, 60_000);

  it('in antetul fix, titlul si meniul se suprapun pe ecran ingust: raportat, cu captura', async () => {
    const result = await audit(`<!doctype html><html lang="ro"><head>${HEAD}
      <style>
        header { position: fixed; top: 0; left: 0; right: 0; height: 60px; background: #fff; }
        h1 { margin: 0; font-size: 24px; line-height: 60px; padding-left: 16px; white-space: nowrap; }
        nav { position: absolute; right: 16px; top: 18px; white-space: nowrap; }
        nav a { margin-left: 16px; }
      </style></head><body>
      <header><h1 id="titlu">Universitatea Exemplu</h1>
        <nav><a href="#">Admitere</a><a href="#">Studenți</a><a href="#">Contact</a></nav>
      </header><main style="height: 2000px; padding-top: 80px"><p>Conținut</p></main></body></html>`);

    const collision = inLayer(result).find(
      (i) => i.kind === 'elemente-suprapuse' && i.selectors.includes('#titlu'),
    );
    expect(collision).toBeDefined();
    expect(collision!.issue.image).not.toBeNull();
  }, 60_000);

  it('textul taiat de inaltimea fixa a bannerului: raportat, cu captura', async () => {
    const result = await audit(`<!doctype html><html lang="ro"><head>${HEAD}
      <style>
        #banda { position: fixed; left: 0; right: 0; bottom: 0; height: 48px; overflow: hidden;
          background: #123; color: #fff; padding: 12px; font: 16px/24px Arial, sans-serif; }
      </style></head><body><main style="height: 2000px"><h1>Pagina</h1></main>
      <div id="banda"><a id="link" href="#">Înscrierile la admitere sunt deschise până pe 20 iulie: vezi actele necesare</a></div>
      </body></html>`);

    const cut = inLayer(result).find(
      (i) => i.kind === 'iese-din-container' && i.selectors.includes('#link'),
    );
    expect(cut).toBeDefined();
    expect(cut!.issue.image).not.toBeNull();
  }, 60_000);

  it('nu raporteaza situatiile voite: stratul peste pagina, meniul ascuns lateral, containerul din afara stratului', async () => {
    const result = await audit(`<!doctype html><html lang="ro"><head>${HEAD}
      <style>
        #invelis { overflow: hidden; width: 300px; }
        header { position: fixed; top: 0; left: 0; right: 0; height: 60px; background: #fff; padding: 16px; }
        #sertar { position: fixed; top: 0; left: 0; width: 280px; height: 100vh; transform: translateX(-100%); }
        #cookie { position: fixed; left: 16px; right: 16px; bottom: 16px; background: #eee; padding: 12px; }
      </style></head><body>
      <div id="invelis">
        <header><a href="#">Universitatea Exemplu</a></header>
        <main style="height: 2000px"><p>Conținutul paginii trece pe sub antetul fix la derulare.</p></main>
        <nav id="sertar"><a href="#">Admitere</a><a href="#">Studenți</a></nav>
        <div id="cookie"><p>Folosim cookie-uri pentru funcționarea site-ului.</p><button>Accept</button></div>
      </div></body></html>`);

    expect(inLayer(result)).toEqual([]);
  }, 60_000);
});

describe('tot fluxul, doar cu verificarea aspectului', () => {
  let fixtures: Server;
  let origin: string;

  beforeAll(async () => {
    fixtures = createFixturesServer();
    fixtures.listen(0, '127.0.0.1');
    await once(fixtures, 'listening');
    origin = `http://localhost:${(fixtures.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    fixtures?.close();
    await testDb.$disconnect();
  });

  beforeEach(resetDatabase);

  it('salveaza semnalele si capturile, fara rezultate axe-core', async () => {
    const project = await testDb.project.create({
      data: { name: 'Aspect', baseUrl: `${origin}/aspect/` },
    });
    const scan = await testDb.scan.create({
      data: {
        projectId: project.id,
        pageUrl: `${origin}/aspect/`,
        config: { checks: { accessibility: false, layout: true }, timeoutMs: 15_000 },
      },
    });
    const claimed = (await claimNextScan(testDb))!;
    expect(claimed.config.checks).toEqual({ accessibility: false, layout: true });

    await processScan(
      {
        db: testDb,
        browser,
        browserVersion: 'test',
        guardOptions: { allowedLocalOrigins: [origin] },
        logger: createLogger('silent'),
      },
      claimed,
    );

    const saved = await testDb.scan.findUniqueOrThrow({
      where: { id: scan.id },
      include: { layout: { include: { issues: true } }, ruleResults: true, screenshot: true },
    });
    expect(saved.status).toBe('completed');
    expect(saved.engineName).toBeNull();
    expect(saved.rawAxeResult).toBeNull();
    expect(saved.ruleResults).toEqual([]);
    expect(saved.screenshot).toBeNull();
    expect(saved.layout!.error).toBeNull();
    expect(saved.layout!.widths.length).toBeGreaterThanOrEqual(19);
    const issueKinds = saved.layout!.issues.map((i) => i.kind);
    expect(issueKinds).toEqual(
      expect.arrayContaining([
        'derulare-orizontala',
        'elemente-suprapuse',
        'media-queries-suprapuse',
      ]),
    );
    const withImage = saved.layout!.issues.find((i) => i.image !== null)!;
    expect(withImage.imageFormat).toBe('jpeg');
    expect(withImage.imageViewport).toBeGreaterThanOrEqual(MIN_WIDTH);
  }, 120_000);
});
