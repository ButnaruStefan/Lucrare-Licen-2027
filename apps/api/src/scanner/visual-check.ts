/**
 * Verificarea vizuala a unei suprapuneri (metoda VISER, Althomali, Kapfhammer, McMinn, ICST 2019,
 * adaptata): pozitiile spun ca doua elemente se suprapun, dar se vad si unul peste altul?
 *
 * Folosita de `layout-audit.ts`, la re-verificarea "la vedere" a semnalelor "elemente suprapuse",
 * cu pagina tinuta pe loc si elementele aduse pe ecran.
 *
 * Pasii, doar pe zona in care se suprapun cele doua elemente (lucrarea ii spune "area of concern"):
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
 * Prudenta: daca nu putem decide (poza nereusita, zona prea mica, pagina in miscare), intoarcem
 * null, iar semnalul ramane. Pozele se compara pixel cu pixel intr-un canvas, intr-o fila goala a aceluiasi browser
 * (ca la captura hartii problemelor, `capture.ts`), fara o biblioteca de imagini.
 */
import type { Page } from 'playwright';
import { VISIBILITY_SCRIPT } from './layout-model';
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
      const TOL = ${PIXEL_TOLERANCE}, D = ${TOUCH_DISTANCE_PX};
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
      const p0 = await read(base), pa = await read(a), pb = await read(b), pc = await read(again);
      const w = p0.w, h = p0.h;
      const mask = (other) => {
        const m = new Uint8Array(w * h);
        for (let i = 0; i < w * h; i++) {
          const k = i * 4;
          if (Math.abs(p0.px[k] - other.px[k]) > TOL || Math.abs(p0.px[k + 1] - other.px[k + 1]) > TOL ||
            Math.abs(p0.px[k + 2] - other.px[k + 2]) > TOL) m[i] = 1;
        }
        return m;
      };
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
