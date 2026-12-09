/**
 * Teste pentru reparatia propusa pe elementul real (`personalFix` din codul comun): exemplul
 * "inainte / dupa" construit din fragmentul HTML al elementului si, la contrast, culoarea
 * calculata din culorile masurate de axe-core. Fara browser, fara baza de date.
 */
import { describe, expect, it } from 'vitest';
import {
  closestCompliantColor,
  contrastRatio,
  FIX_LANG_PLACEHOLDER,
  FIX_TEXT_PLACEHOLDER,
  personalFix,
} from '@ro-a11y/shared';

const el = (htmlSnippet: string, failureSummary: string | null = null, selector = '.x') => ({
  htmlSnippet,
  failureSummary,
  selector,
});

describe('butoane si linkuri fara nume', () => {
  it('butonul cu iconita primeste aria-label, iar iconita e ascunsa cititorului de ecran', () => {
    const fix = personalFix(
      'button-name',
      el(
        '<button class="scroll-top" data-target="html">\t<span class="fas fa-angle-up"></span></button>',
      ),
    )!;
    expect(fix.after).toBe(
      `<button class="scroll-top" data-target="html" aria-label="${FIX_TEXT_PLACEHOLDER}">\t<span class="fas fa-angle-up" aria-hidden="true"></span></button>`,
    );
    expect(fix.placeholders).toEqual([FIX_TEXT_PLACEHOLDER]);
    expect(fix.note).toContain('ce face butonul');
  });

  it('linkul cu o imagine completa: numele vine din alt-ul imaginii (si un alt gol e inlocuit)', () => {
    const fix = personalFix('link-name', el('<a href="/"><img src="/logo.svg" alt=""></a>'))!;
    expect(fix.after).toBe(`<a href="/"><img src="/logo.svg" alt="${FIX_TEXT_PLACEHOLDER}"></a>`);
    expect(fix.note).toContain('nu cu descrierea imaginii');
  });

  it('un fragment scurtat de axe-core (doar eticheta de deschidere) primeste aria-label pe ea', () => {
    const snippet = '<a data-w-id="cea1..." href="/articole/anunt..." class="uui-blog...">';
    const fix = personalFix('link-name', el(snippet))!;
    expect(fix.after).toBe(
      `<a data-w-id="cea1..." href="/articole/anunt..." class="uui-blog..." aria-label="${FIX_TEXT_PLACEHOLDER}">`,
    );
  });

  it('svg-ul deja ascuns ramane neschimbat; un aria-label gol e completat', () => {
    const fix = personalFix(
      'link-name',
      el(
        '<a href="#" aria-label=""><svg aria-hidden="true" width="20"></svg><i class="icon"></i></a>',
      ),
    )!;
    expect(fix.after).toBe(
      `<a href="#" aria-label="${FIX_TEXT_PLACEHOLDER}"><svg aria-hidden="true" width="20"></svg><i class="icon" aria-hidden="true"></i></a>`,
    );
  });

  it('fara o eticheta de deschidere completa nu propunem nimic (ramane exemplul general)', () => {
    expect(personalFix('button-name', el('<button class="foarte-lung'))).toBeNull();
  });
});

describe('imagini si limba paginii', () => {
  it('imaginea primeste alt; continutul de dupa ramane text neschimbat', () => {
    const fix = personalFix('image-alt', el('<img style="width:40%" src="/stema.png">'))!;
    expect(fix.after).toBe(
      `<img style="width:40%" src="/stema.png" alt="${FIX_TEXT_PLACEHOLDER}">`,
    );
    expect(fix.note).toContain('alt=""');
    // Doar pe <img>
    expect(personalFix('image-alt', el('<div role="img">'))).toBeNull();
  });

  it('<html> primeste lang cu locul de completat pentru codul limbii', () => {
    const fix = personalFix('html-has-lang', el('<html class="no-js">'))!;
    expect(fix.after).toBe(`<html class="no-js" lang="${FIX_LANG_PLACEHOLDER}">`);
    expect(fix.placeholders).toEqual([FIX_LANG_PLACEHOLDER]);
    expect(fix.note).toContain('ro pentru română');
  });
});

describe('meta viewport', () => {
  it('scoate doar ce blocheaza marirea, restul ramane la fel', () => {
    const fix = personalFix(
      'meta-viewport',
      el(
        '<meta name="viewport" content="width=device-width, initial-scale=1.0, minimum-scale=1.0, maximum-scale=1.0, user-scalable=no, shrink-to-fit=no">',
      ),
    )!;
    expect(fix.after).toBe(
      '<meta name="viewport" content="width=device-width, initial-scale=1.0, minimum-scale=1.0, shrink-to-fit=no">',
    );
    expect(fix.placeholders).toEqual([]);
    expect(fix.note).toContain('maximum-scale=1.0, user-scalable=no');
  });

  it('o marire maxima de cel putin 2 nu e atinsa; fara nimic de scos nu propunem nimic', () => {
    expect(
      personalFix(
        'meta-viewport',
        el('<meta name="viewport" content="width=device-width, maximum-scale=3">'),
      ),
    ).toBeNull();
  });
});

describe('contrastul culorilor', () => {
  it('raportul de contrast urmeaza formula WCAG', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 5);
    expect(contrastRatio('#777777', '#ffffff')).toBeCloseTo(4.48, 2);
  });

  it('culoarea propusa e cea mai apropiata care atinge minimul (mai inchisa pe fundal deschis)', () => {
    const fixed = closestCompliantColor('#e52939', '#ffffff', 4.5)!;
    expect(contrastRatio(fixed, '#ffffff')).toBeGreaterThanOrEqual(4.5);
    // Doar putin mai inchisa: fiecare canal scade cu cel mult cateva unitati
    expect(Number.parseInt(fixed.slice(1, 3), 16)).toBeGreaterThan(0xe5 - 10);
    // Pe fundal inchis, culoarea se deschide
    const light = closestCompliantColor('#555555', '#000000', 7)!;
    expect(Number.parseInt(light.slice(1, 3), 16)).toBeGreaterThan(0x55);
    expect(contrastRatio(light, '#000000')).toBeGreaterThanOrEqual(7);
  });

  it('din textul axe-core: regula CSS a elementului, inainte si dupa', () => {
    const fix = personalFix(
      'color-contrast',
      el(
        '<a href="/statut">Statutul Municipiului Iași</a>',
        'Fix any of the following:\n  Element has insufficient color contrast of 3.28 (foreground color: #16a085, background color: #ffffff, font size: 12.0pt (16px), font weight: bold). Expected contrast ratio of 4.5:1',
        '.meniu > a',
      ),
    )!;
    expect(fix.language).toBe('css');
    expect(fix.before).toBe(
      '.meniu > a {\n  color: #16a085; /* contrast 3.28:1 pe fundalul #ffffff */\n}',
    );
    expect(fix.after).toMatch(
      /^\.meniu > a \{\n {2}color: #[0-9a-f]{6}; \/\* contrast 4\.5\d:1 \(minimul cerut: 4\.5:1\) \*\/\n\}$/,
    );
    expect(fix.contrast!.fixedRatio).toBeGreaterThanOrEqual(4.5);
    expect(fix.key).toBe('#16a085|#ffffff|4.5');
    expect(fix.note).toContain('mai închisă');
  });

  it('fara culorile masurate (ex. text peste o imagine) nu propunem nimic', () => {
    expect(
      personalFix(
        'color-contrast',
        el('<p>Text</p>', 'Background image prevents contrast calculation'),
      ),
    ).toBeNull();
  });

  it('o regula fara reparatie construita din element intoarce null', () => {
    expect(personalFix('region', el('<p>'))).toBeNull();
  });
});
