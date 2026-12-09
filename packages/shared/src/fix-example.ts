/**
 * Reparatia propusa pentru un element afectat REAL (exemplul "inainte / dupa" construit din
 * fragmentul HTML al elementului, nu din catalog). Folosita de interfata, in sectiunea "Cum
 * repari" a unui rezultat (`RemediationPanel`).
 *
 * Doar pentru regulile la care reparatia se poate deduce sigur din element:
 *   - button-name, link-name: numele accesibil (aria-label pe element sau alt pe imaginea din el),
 *     iar iconitele din element sunt ascunse cititorului de ecran (aria-hidden);
 *   - image-alt: atributul alt pe imagine;
 *   - html-has-lang: atributul lang pe <html>;
 *   - meta-viewport: eticheta reala, fara ce blocheaza marirea (exact);
 *   - color-contrast: culoarea textului, cea mai apropiata de cea originala care atinge minimul
 *     cerut pe acel fundal (calculata exact, din culorile masurate de axe-core).
 * Textul pe care doar omul il poate sti (ce face un buton, ce arata o imagine, limba paginii) e
 * un loc de completat (`placeholders`), nu ghicit.
 *
 * Fragmentele vin de la axe-core si pot fi scurtate (cele lungi pastreaza uneori doar eticheta de
 * deschidere): modificam doar etichete complete. Cand nu se poate, intoarcem null si interfata
 * arata exemplul general din catalog. Rezultatul e afisat ca TEXT, niciodata interpretat.
 */

/** Locul de completat pentru textul citit de cititorul de ecran. */
export const FIX_TEXT_PLACEHOLDER = 'Text potrivit';
/** Locul de completat pentru codul limbii paginii. */
export const FIX_LANG_PLACEHOLDER = 'Codul limbii';

export interface FixElement {
  /** Fragmentul HTML al elementului (de la axe-core). */
  htmlSnippet: string;
  /** Ce a gasit axe-core (in engleza); la contrast contine culorile masurate. */
  failureSummary: string | null;
  /** Selectorul CSS al elementului (pentru regula CSS propusa la contrast). */
  selector: string;
}

export interface ElementFix {
  before: string;
  after: string;
  /** Limbajul codului (pentru afisare). */
  language: 'html' | 'css';
  /** Locurile de completat din `after` (interfata le evidentiaza). */
  placeholders: string[];
  /** Ce trebuie stiut despre reparatie (ce completezi, ce am schimbat). */
  note: string;
  /**
   * Elementele cu aceeasi cheie se repara la fel (la contrast: aceleasi culori si acelasi minim;
   * la celelalte reguli: aceeasi regula).
   */
  key: string;
  /** Doar la contrast: culorile, pentru lista celorlalte elemente. */
  contrast?: ContrastFix;
}

export interface ContrastFix {
  foreground: string;
  background: string;
  ratio: number;
  expected: number;
  fixed: string;
  fixedRatio: number;
}

/** Regulile pentru care construim reparatia din element. */
export const PERSONAL_FIX_RULES = [
  'button-name',
  'link-name',
  'image-alt',
  'html-has-lang',
  'meta-viewport',
  'color-contrast',
] as const;

/** Reparatia pentru elementul dat sau null (atunci ramane exemplul general din catalog). */
export function personalFix(axeRuleId: string, element: FixElement): ElementFix | null {
  switch (axeRuleId) {
    case 'button-name':
      return nameFix(element.htmlSnippet, 'button');
    case 'link-name':
      return nameFix(element.htmlSnippet, 'link');
    case 'image-alt':
      return imageAltFix(element.htmlSnippet);
    case 'html-has-lang':
      return langFix(element.htmlSnippet);
    case 'meta-viewport':
      return viewportFix(element.htmlSnippet);
    case 'color-contrast':
      return contrastFix(element);
    default:
      return null;
  }
}

// ─── Etichete HTML ──────────────────────────────────────────────────────────────────────────

/** Eticheta de deschidere de la inceputul fragmentului (completa, cu ">"). */
const OPENING_TAG = /^<([a-zA-Z][\w-]*)\b([^<>]*?)(\/?)>/;

/** Pune (sau inlocuieste) un atribut intr-o eticheta de deschidere completa. */
function setAttribute(tag: string, name: string, value: string): string {
  const existing = new RegExp(`(\\s${name}\\s*=\\s*)("[^"]*"|'[^']*'|[^\\s>]+)`, 'i');
  if (existing.test(tag)) return tag.replace(existing, `$1"${value}"`);
  const empty = new RegExp(`\\s${name}(?=[\\s/>])`, 'i'); // atribut fara valoare (ex. "alt")
  if (empty.test(tag)) return tag.replace(empty, ` ${name}="${value}"`);
  return tag.replace(/\s*(\/?)>$/, ` ${name}="${value}"$1>`);
}

function hasAttribute(tag: string, name: string): boolean {
  return new RegExp(`\\s${name}(?=[\\s=/>])`, 'i').test(tag);
}

/** Iconitele dintr-un continut: <svg>, <i> si <span> goale (fonturi de iconite). */
function hideIcons(content: string): string {
  return content
    .replace(/<(svg|i)\b[^<>]*>/gi, (tag) =>
      hasAttribute(tag, 'aria-hidden') ? tag : setAttribute(tag, 'aria-hidden', 'true'),
    )
    .replace(/<span\b[^<>]*>(?=\s*<\/span>)/gi, (tag) =>
      hasAttribute(tag, 'aria-hidden') ? tag : setAttribute(tag, 'aria-hidden', 'true'),
    );
}

/** Butonul sau linkul fara nume: alt pe imaginea din el, altfel aria-label pe element. */
function nameFix(snippet: string, kind: 'button' | 'link'): ElementFix | null {
  const match = OPENING_TAG.exec(snippet);
  if (!match) return null;
  const opening = match[0];
  const content = snippet.slice(opening.length);
  const what =
    kind === 'button'
      ? 'ce face butonul (ex. „Înapoi sus”, „Caută”, „Închide meniul”)'
      : 'locul unde duce linkul (ex. „Pagina principală”, „Pagina de Facebook a primăriei”)';

  // O imagine completa in element: textul ei alternativ devine numele elementului
  const image = /<img\b[^<>]*>/i.exec(content);
  if (image) {
    const fixedImage = setAttribute(image[0], 'alt', FIX_TEXT_PLACEHOLDER);
    const after =
      opening +
      content.slice(0, image.index) +
      fixedImage +
      hideIcons(content.slice(image.index + image[0].length));
    return {
      before: snippet,
      after,
      language: 'html',
      placeholders: [FIX_TEXT_PLACEHOLDER],
      note: `Imaginea din ${kind === 'button' ? 'buton' : 'link'} îi dă numele: înlocuiește „${FIX_TEXT_PLACEHOLDER}” cu ${what}, nu cu descrierea imaginii.`,
      key: kind,
    };
  }

  return {
    before: snippet,
    after: setAttribute(opening, 'aria-label', FIX_TEXT_PLACEHOLDER) + hideIcons(content),
    language: 'html',
    placeholders: [FIX_TEXT_PLACEHOLDER],
    note: `Înlocuiește „${FIX_TEXT_PLACEHOLDER}” cu ${what}. Iconițele din ${kind === 'button' ? 'buton' : 'link'} sunt ascunse cititorului de ecran (aria-hidden="true"), ca să nu fie anunțate.`,
    key: kind,
  };
}

function imageAltFix(snippet: string): ElementFix | null {
  const match = OPENING_TAG.exec(snippet);
  if (!match || match[1]!.toLowerCase() !== 'img') return null;
  return {
    before: snippet,
    after: setAttribute(match[0], 'alt', FIX_TEXT_PLACEHOLDER) + snippet.slice(match[0].length),
    language: 'html',
    placeholders: [FIX_TEXT_PLACEHOLDER],
    note: `Înlocuiește „${FIX_TEXT_PLACEHOLDER}” cu ce arată imaginea, pe scurt (ex. „Stema municipiului”). Dacă imaginea e doar decor, pune alt="" (gol): cititorul de ecran o va sări.`,
    key: 'image',
  };
}

function langFix(snippet: string): ElementFix | null {
  const match = OPENING_TAG.exec(snippet);
  if (!match || match[1]!.toLowerCase() !== 'html') return null;
  return {
    before: snippet,
    after: setAttribute(match[0], 'lang', FIX_LANG_PLACEHOLDER) + snippet.slice(match[0].length),
    language: 'html',
    placeholders: [FIX_LANG_PLACEHOLDER],
    note: `Înlocuiește „${FIX_LANG_PLACEHOLDER}” cu codul limbii principale a paginii: ro pentru română, en pentru engleză, hu pentru maghiară. Părțile scrise în altă limbă primesc și ele atributul lang (ex. <p lang="en">).`,
    key: 'lang',
  };
}

// ─── Meta viewport ──────────────────────────────────────────────────────────────────────────

/** Sub aceasta marire maxima, axe-core considera ca marirea e blocata. */
const MIN_MAXIMUM_SCALE = 2;

function viewportFix(snippet: string): ElementFix | null {
  const match = OPENING_TAG.exec(snippet);
  if (!match || match[1]!.toLowerCase() !== 'meta') return null;
  const content = /\scontent\s*=\s*("([^"]*)"|'([^']*)')/i.exec(match[0]);
  if (!content) return null;
  const parts = (content[2] ?? content[3] ?? '')
    .split(/[,;]/)
    .map((p) => p.trim())
    .filter(Boolean);
  const removed: string[] = [];
  const kept = parts.filter((part) => {
    const [rawName, rawValue = ''] = part.split('=').map((s) => s.trim());
    const name = rawName!.toLowerCase();
    const value = rawValue.toLowerCase();
    const blocks =
      (name === 'user-scalable' && (value === 'no' || value === '0')) ||
      (name === 'maximum-scale' && Number.parseFloat(value) < MIN_MAXIMUM_SCALE);
    if (blocks) removed.push(part);
    return !blocks;
  });
  if (removed.length === 0) return null;
  const after = setAttribute(match[0], 'content', kept.join(', ')) + snippet.slice(match[0].length);
  return {
    before: snippet,
    after,
    language: 'html',
    placeholders: [],
    note: `Am scos doar ce blochează mărirea (${removed.join(', ')}); restul etichetei rămâne la fel.`,
    key: 'viewport',
  };
}

// ─── Contrast ───────────────────────────────────────────────────────────────────────────────

type Rgb = [number, number, number];

function parseHex(hex: string): Rgb | null {
  const m = /^#([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const n = Number.parseInt(m[1]!, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function toHex(rgb: Rgb): string {
  return `#${rgb.map((c) => Math.round(c).toString(16).padStart(2, '0')).join('')}`;
}

/** Luminanta relativa (formula din WCAG 2.x). */
function luminance([r, g, b]: Rgb): number {
  const lin = (c: number) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

/** Raportul de contrast dintre doua culori (1 - 21). */
export function contrastRatio(a: string, b: string): number {
  const ca = parseHex(a);
  const cb = parseHex(b);
  if (!ca || !cb) return Number.NaN;
  const [hi, lo] = [luminance(ca), luminance(cb)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

/** Putina rezerva peste minim, ca rotunjirea culorii sa nu-l coboare sub prag. */
const CONTRAST_MARGIN = 0.01;

/**
 * Cea mai apropiata culoare de `foreground` (aceeasi nuanta, amestecata cu negru sau cu alb) care
 * are cel putin contrastul `expected` pe `background`. Alegem directia care schimba mai putin
 * culoarea. Null daca nicio directie nu ajunge (nu se intampla pentru minimele WCAG).
 */
export function closestCompliantColor(
  foreground: string,
  background: string,
  expected: number,
): string | null {
  const fg = parseHex(foreground);
  if (!fg || !parseHex(background)) return null;
  const target = expected + CONTRAST_MARGIN;
  if (contrastRatio(foreground, background) >= target) return toHex(fg);
  const mix = (towards: number, t: number): string =>
    toHex(fg.map((c) => c + (towards - c) * t) as Rgb);
  let best: { color: string; t: number } | null = null;
  for (const towards of [0, 255]) {
    if (contrastRatio(mix(towards, 1), background) < target) continue;
    let lo = 0;
    let hi = 1;
    for (let i = 0; i < 30; i++) {
      const mid = (lo + hi) / 2;
      if (contrastRatio(mix(towards, mid), background) >= target) hi = mid;
      else lo = mid;
    }
    if (!best || hi < best.t) best = { color: mix(towards, hi), t: hi };
  }
  return best?.color ?? null;
}

/** Contrastul rotunjit in jos la 2 zecimale (ca sa nu para mai mare decat e). */
function floor2(n: number): number {
  return Math.floor(n * 100) / 100;
}

function contrastFix(element: FixElement): ElementFix | null {
  const summary = element.failureSummary ?? '';
  const foreground = /foreground color:\s*(#[0-9a-f]{6})/i.exec(summary)?.[1];
  const background = /background color:\s*(#[0-9a-f]{6})/i.exec(summary)?.[1];
  const expected = Number.parseFloat(
    /expected contrast ratio of\s*([\d.]+)/i.exec(summary)?.[1] ?? '',
  );
  if (!foreground || !background || !Number.isFinite(expected)) return null;
  const fixed = closestCompliantColor(foreground, background, expected);
  if (!fixed) return null;
  const ratio = floor2(contrastRatio(foreground, background));
  const fixedRatio = floor2(contrastRatio(fixed, background));
  const fg = foreground.toLowerCase();
  const bg = background.toLowerCase();
  const rule = (color: string, comment: string) =>
    `${element.selector} {\n  color: ${color}; /* ${comment} */\n}`;
  const darker = luminance(parseHex(fixed)!) < luminance(parseHex(fg)!);
  return {
    before: rule(fg, `contrast ${ratio}:1 pe fundalul ${bg}`),
    after: rule(fixed, `contrast ${fixedRatio}:1 (minimul cerut: ${expected}:1)`),
    language: 'css',
    placeholders: [],
    note: `Culoare calculată: cea mai apropiată de ${fg}, puțin mai ${darker ? 'închisă' : 'deschisă'}, care atinge minimul cerut pe fundalul ${bg}. Schimb-o în regula CSS care dă culoarea acestui text; poți alege și altă culoare, cu un contrast de cel puțin ${expected}:1.`,
    key: `${fg}|${bg}|${expected}`,
    contrast: { foreground: fg, background: bg, ratio, expected, fixed, fixedRatio },
  };
}
