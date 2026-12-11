/**
 * Verificarea vizuala a semnalelor de aspect (metoda VISER, Althomali, Kapfhammer, McMinn, ICST 2019,
 * extinsa in VERVE, STVR 2021, adaptata): pozitiile spun ca exista un defect, dar se vede pe ecran?
 * Folosita de `layout-audit.ts`, la re-verificarea "la vedere", cu pagina tinuta pe loc si
 * elementele aduse pe ecran. Doua verificari:
 *   - `overlapVisible`: elementele suprapuse chiar se vad unul peste altul?
 *   - `clippedContentVisible`: continutul taiat (de un container sau de marginea paginii) avea
 *     ceva desenat in partea taiata, sau era doar spatiu gol?
 *
 * Suprapunerile. Pasii, doar pe zona in care se suprapun cele doua elemente (lucrarea ii spune
 * "area of concern"):
 *   1. o poza a zonei asa cum e, una cu primul element ascuns, una cu al doilea ascuns
 *      (`visibility: hidden`: elementul dispare din imagine, pagina nu se rearanjeaza);
 *   2. pixelii care se schimba cand ascundem un element arata unde se vede el (masca lui);
 *   3. suprapunerea se vede doar daca pixelii celor doua masti se ating (la cel mult
 *      TOUCH_DISTANCE_PX unul de altul), in cel putin MIN_TOUCH_PIXELS locuri.
 *
 * De ce "se ating" si nu "pixeli comuni" (adaptarea noastra): unde doua texte de aceeasi culoare
 * se incruciseaza, ascunderea unuia nu schimba pixelul (celalalt are aceeasi culoare acolo), deci
 * pixelii comuni ar lipsi tocmai la suprapunerea cea mai vizibila. Pixelii vecini insa exista.
 *
 * La final mai facem o poza a zonei asa cum e: daca difera de prima, pagina s-a miscat intre poze
 * (ex. un carusel scapat de inghetare), iar diferentele nu vin din ascunderea elementelor.
 *
 * Continutul taiat ("iese din container", "taiat la marginea paginii"). In VERVE, iesirea din
 * container e un continut care se revarsa VIZIBIL in afara; la noi, partea din afara e TAIATA
 * (overflow: hidden), deci nu se vede oricum. Intrebarea e alta: era ceva desenat acolo? Un text
 * fara litere cu "coada" (g, p, y) taiat jos, in spatiul liber de sub litere, pare taiat in pozitii,
 * dar omul nu pierde nimic. Pasii (Algoritmul 3 din VERVE, "detached area of concern", pe zona din
 * afara containerului):
 *   1. ridicam temporar taierea (CLIP_LIFT_SCRIPT); daca pagina se rearanjeaza, nu decidem;
 *   2. textul elementului primeste o culoare fortata (INK_COLOR_SCRIPT), intai negru, apoi alb:
 *      partea taiata ajunge pe fundalul din afara containerului, care poate avea chiar culoarea
 *      textului (gasit pe primaria-iasi.ro: titluri albe pe carduri inchise, fundal alb in afara);
 *   3. la fiecare culoare, o poza a zonei elementului cu el si una fara el (`visibility: hidden`);
 *   4. numaram pixelii schimbati IN AFARA containerului (partea pe care omul n-o vede): sub
 *      MIN_INK_PIXELS la ambele culori, partea taiata era goala, deci semnalul e o alarma falsa.
 *      Intrebarea e "sunt litere in partea taiata?", nu "ce culoare au": de aceea culoarea fortata.
 *
 * Prudenta: daca nu putem decide (poza nereusita, zona prea mica, pagina in miscare, o parte din
 * element in afara paginii, care nu poate fi fotografiata), intoarcem null, iar semnalul ramane.
 * Pozele se compara pixel cu pixel intr-un canvas, intr-o fila goala a aceluiasi browser (ca la
 * captura hartii problemelor, `capture.ts`), fara o biblioteca de imagini.
 */
import type { Page } from 'playwright';
import { CLIP_LIFT_SCRIPT, INK_COLOR_SCRIPT, VISIBILITY_SCRIPT } from './layout-model';
import type { Rect } from './layout-rules';

/** La cati pixeli, cel mult, trebuie sa fie pixelii celor doua elemente ca sa "se atinga". */
export const TOUCH_DISTANCE_PX = 2;
/** In cate locuri, cel putin, trebuie sa se atinga (sub atat: margini netezite ale literelor). */
export const MIN_TOUCH_PIXELS = 4;
/** O diferenta de culoare peste atat (din 255, pe un canal) conteaza (ca la captura, D-090). */
export const PIXEL_TOLERANCE = 24;
/** Zona mai mica de atat (latime sau inaltime, px) e prea mica pentru o decizie sigura. */
export const MIN_REGION_PX = 3;
/** Cat adaugam in jurul zonei de suprapunere, ca sa prindem si literele care doar se ating. */
const REGION_MARGIN = 3;
/**
 * Cati pixeli desenati, cel putin, trebuie sa fie in partea taiata ca sa conteze (sub atat:
 * marginile netezite ale literelor). VERVE a gresit tocmai pe cazurile cu cativa pixeli schimbati,
 * "not visible to the human eye"; pragul e acelasi ca MIN_TOUCH_PIXELS.
 */
export const MIN_INK_PIXELS = 4;
/** Culorile fortate ale textului la verificarea continutului taiat (una contrasteaza sigur). */
const INK_COLORS = ['#000', '#fff'] as const;

/**
 * Citirea pozelor in canvas (in fila goala) si masca diferentelor: un pixel conteaza daca
 * difera cu peste PIXEL_TOLERANCE pe un canal. Comune celor doua verificari.
 */
const IMAGE_HELPERS = `
  const TOL = ${PIXEL_TOLERANCE};
  const read = async (src) => {
    const img = new Image();
    img.src = "data:image/png;base64," + src;
    await img.decode();
    const canvas = document.createElement("canvas");
    canvas.width = img.width;
    canvas.height = img.height;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(img, 0, 0);
    return { w: img.width, h: img.height, px: ctx.getImageData(0, 0, img.width, img.height).data };
  };
  const diffMask = (one, other) => {
    const n = one.w * one.h;
    const m = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      const k = i * 4;
      if (Math.abs(one.px[k] - other.px[k]) > TOL || Math.abs(one.px[k + 1] - other.px[k + 1]) > TOL ||
        Math.abs(one.px[k + 2] - other.px[k + 2]) > TOL) m[i] = 1;
    }
    return m;
  };`;

/** Rezervele unui element (selectorul, textul, contextul), ca in RESOLVE_HELPERS. */
export type Fallback = { selector: string; text: string | null; context: string } | null;

export interface OverlapTarget {
  ids: [number, number];
  fallbacks: [Fallback, Fallback];
  /** Zona de suprapunere, in coordonatele paginii (din masuratoarea de pe ecran). */
  region: Rect;
}

/**
 * Se vede suprapunerea? true = da (defect real), false = nu (un element e acoperit sau nu se
 * vede in zona), null = nu putem decide (semnalul ramane).
 */
export async function overlapVisible(
  page: Page,
  blank: Page,
  target: OverlapTarget,
): Promise<boolean | null> {
  const pageSize = (await page.evaluate(
    '[document.documentElement.scrollWidth, document.documentElement.scrollHeight]',
  )) as [number, number];
  const x = Math.max(0, Math.floor(target.region[0] - REGION_MARGIN));
  const y = Math.max(0, Math.floor(target.region[1] - REGION_MARGIN));
  const right = Math.min(
    pageSize[0],
    Math.ceil(target.region[0] + target.region[2] + REGION_MARGIN),
  );
  const bottom = Math.min(
    pageSize[1],
    Math.ceil(target.region[1] + target.region[3] + REGION_MARGIN),
  );
  if (right - x < MIN_REGION_PX || bottom - y < MIN_REGION_PX) return null;
  const clip = { x, y, width: right - x, height: bottom - y };

  const shot = () => page.screenshot({ type: 'png', fullPage: true, clip });
  const hide = (index: 0 | 1, hidden: boolean) =>
    page.evaluate(
      `(${VISIBILITY_SCRIPT})(${JSON.stringify([target.ids[index]])}, ${JSON.stringify([
        target.fallbacks[index],
      ])}, ${hidden})`,
    );

  let base: Buffer;
  let withoutA: Buffer;
  let withoutB: Buffer;
  let again: Buffer;
  try {
    base = await shot();
    await hide(0, true);
    withoutA = await shot();
    await hide(0, false);
    await hide(1, true);
    withoutB = await shot();
    await hide(1, false);
    again = await shot();
  } catch {
    return null;
  } finally {
    await hide(0, false).catch(() => {});
    await hide(1, false).catch(() => {});
  }
  const touching = await touchingPixels(blank, base, withoutA, withoutB, again);
  if (touching === null) return null;
  return touching >= MIN_TOUCH_PIXELS;
}

/**
 * In cate locuri se ating mastile celor doua elemente: pixelii schimbati cand ascundem A, care au
 * la cel mult TOUCH_DISTANCE_PX un pixel schimbat cand ascundem B. null = pozele nu s-au putut
 * citi sau pagina s-a miscat intre poze (poza de control difera de prima).
 */
async function touchingPixels(
  blank: Page,
  base: Buffer,
  withoutA: Buffer,
  withoutB: Buffer,
  again: Buffer,
): Promise<number | null> {
  const data = [base, withoutA, withoutB, again].map((b) => b.toString('base64'));
  return blank
    .evaluate<number | null>(
      `(async () => {
      const [base, a, b, again] = ${JSON.stringify(data)};
      const D = ${TOUCH_DISTANCE_PX};
      ${IMAGE_HELPERS}
      const p0 = await read(base), pa = await read(a), pb = await read(b), pc = await read(again);
      const w = p0.w, h = p0.h;
      const mask = (other) => diffMask(p0, other);
      // Pagina s-a miscat intre poze: nu putem decide
      if (mask(pc).some((v) => v === 1)) return null;
      const ma = mask(pa), mb = mask(pb);
      let touching = 0;
      for (let yy = 0; yy < h; yy++) {
        for (let xx = 0; xx < w; xx++) {
          if (!ma[yy * w + xx]) continue;
          let near = false;
          for (let dy = -D; dy <= D && !near; dy++) {
            const ny = yy + dy;
            if (ny < 0 || ny >= h) continue;
            for (let dx = -D; dx <= D; dx++) {
              const nx = xx + dx;
              if (nx >= 0 && nx < w && mb[ny * w + nx]) {
                near = true;
                break;
              }
            }
          }
          if (near) touching++;
        }
      }
      return touching;
    })()`,
    )
    .catch(() => null);
}

export interface ClipTarget {
  id: number;
  fallback: Fallback;
  /** Continutul elementului (randurile de text, controlul), in coordonatele paginii. */
  rects: Rect[];
  /** Ce ramane vizibil: containerul care taie sau latimea ferestrei (marginea paginii). */
  clipBox: Rect;
}

/**
 * Avea ceva desenat partea taiata? true = da (defect real: omul pierde continut), false = nu
 * (partea taiata era spatiu gol), null = nu putem decide (semnalul ramane). Taierea e pusa la
 * loc orice s-ar intampla.
 */
export async function clippedContentVisible(
  page: Page,
  blank: Page,
  target: ClipTarget,
): Promise<boolean | null> {
  const lift = (on: boolean) =>
    page.evaluate(
      `(${CLIP_LIFT_SCRIPT})(${target.id}, ${JSON.stringify(target.fallback)}, ${on})`,
    ) as Promise<true | null>;
  const hide = (hidden: boolean) =>
    page.evaluate(
      `(${VISIBILITY_SCRIPT})(${JSON.stringify([target.id])}, ${JSON.stringify([target.fallback])}, ${hidden})`,
    );
  const paint = (color: string | null) =>
    page.evaluate(
      `(${INK_COLOR_SCRIPT})(${target.id}, ${JSON.stringify(target.fallback)}, ${JSON.stringify(color)})`,
    ) as Promise<true | null>;
  try {
    if ((await lift(true)) !== true) return null;
    const pageSize = (await page.evaluate(
      '[document.documentElement.scrollWidth, document.documentElement.scrollHeight]',
    )) as [number, number];
    if (target.rects.length === 0) return null;
    const left = Math.floor(Math.min(...target.rects.map((r) => r[0])));
    const top = Math.floor(Math.min(...target.rects.map((r) => r[1])));
    const farRight = Math.ceil(Math.max(...target.rects.map((r) => r[0] + r[2])));
    const farBottom = Math.ceil(Math.max(...target.rects.map((r) => r[1] + r[3])));
    // O parte din element e in afara paginii, in lateral sau sub ea (ex. un banner fix mai lat
    // decat ecranul: el nu lateste pagina): partea aceea nu poate fi fotografiata, deci nu putem
    // decide. 1 px de toleranta (rotunjirile). Sus nu: caseta literelor de pe primul rand al
    // paginii urca adesea cativa px deasupra ei (spatiul pentru accente), fara nimic desenat.
    if (left < -1 || farRight > pageSize[0] + 1 || farBottom > pageSize[1] + 1) return null;
    const x = Math.max(0, left);
    const y = Math.max(0, top);
    const right = Math.min(pageSize[0], farRight);
    const bottom = Math.min(pageSize[1], farBottom);
    if (right - x < MIN_REGION_PX || bottom - y < MIN_REGION_PX) return null;
    const clip = { x, y, width: right - x, height: bottom - y };
    const shot = () => page.screenshot({ type: 'png', fullPage: true, clip });

    // Containerul, in coordonatele pozei: pixelii din el nu conteaza (omul ii vede oricum)
    const box: Rect = [
      target.clipBox[0] - x,
      target.clipBox[1] - y,
      target.clipBox[2],
      target.clipBox[3],
    ];
    for (const color of INK_COLORS) {
      if ((await paint(color)) !== true) return null;
      const shown = await shot();
      await hide(true);
      const hidden = await shot();
      await hide(false);
      const again = await shot();
      const ink = await inkOutside(blank, shown, hidden, again, box);
      if (ink === null) return null;
      if (ink >= MIN_INK_PIXELS) return true;
    }
    return false;
  } catch {
    return null;
  } finally {
    await hide(false).catch(() => {});
    await paint(null).catch(() => {});
    await lift(false).catch(() => {});
  }
}

/**
 * Cati pixeli ai elementului sunt desenati in afara containerului: pixelii schimbati cand il
 * ascundem, din afara casetei `box`. null = pozele nu s-au putut citi sau pagina s-a miscat
 * intre poze (poza de control difera de prima).
 */
async function inkOutside(
  blank: Page,
  shown: Buffer,
  hidden: Buffer,
  again: Buffer,
  box: Rect,
): Promise<number | null> {
  const data = [shown, hidden, again].map((b) => b.toString('base64'));
  return blank
    .evaluate<number | null>(
      `(async () => {
      const [shown, hidden, again] = ${JSON.stringify(data)};
      const [bx, by, bw, bh] = ${JSON.stringify(box)};
      ${IMAGE_HELPERS}
      const p0 = await read(shown), ph = await read(hidden), pc = await read(again);
      if (diffMask(p0, pc).some((v) => v === 1)) return null;
      const m = diffMask(p0, ph);
      let ink = 0;
      for (let yy = 0; yy < p0.h; yy++) {
        for (let xx = 0; xx < p0.w; xx++) {
          if (!m[yy * p0.w + xx]) continue;
          const inside = xx >= bx && xx < bx + bw && yy >= by && yy < by + bh;
          if (!inside) ink++;
        }
      }
      return ink;
    })()`,
    )
    .catch(() => null);
}
