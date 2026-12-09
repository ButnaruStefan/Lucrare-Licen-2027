/**
 * Cardurile care se deschid "pe rand" (acordeon): cand deschizi unul, celelalte din aceeasi lista
 * se inchid. Folosite de rezultatele de accesibilitate (`RuleResultItem`), de semnalele de aspect
 * (`LayoutPanel`) si de verificarile manuale (`ManualReviewPanel`).
 *
 * Inchiderea o face browserul: elementele <details> cu acelasi atribut `name` formeaza un grup in
 * care doar unul e deschis (HTML standard, accesibil nativ: tastatura si cititorul de ecran
 * functioneaza ca la orice <details>). Sectiunile pliabile din interiorul unui card nu fac parte
 * din grup: se deschid si se inchid independent.
 *
 * Cand se inchide un card lung aflat deasupra, cel abia deschis urca: `keepOpenedInView` il aduce
 * inapoi pe ecran, dupa ce s-a terminat animatia de inchidere.
 */
import type { SyntheticEvent } from 'react';

/** Numele grupurilor: cate unul pe fiecare lista de carduri. */
export const ACCORDION = {
  rules: 'reguli-accesibilitate',
  layout: 'semnale-aspect',
  manual: 'verificari-manuale',
} as const;

/** Cat dureaza animatia de inchidere a unui card (vezi `::details-content` in styles.css). */
const CLOSE_ANIMATION_MS = 340;

/** La deschidere: daca titlul cardului a iesit din ecran, il aduce inapoi (sus). */
export function keepOpenedInView(event: SyntheticEvent<HTMLDetailsElement>) {
  const details = event.currentTarget;
  if (!details.open) return;
  window.setTimeout(() => {
    const summary = details.querySelector(':scope > summary');
    if (!summary || !details.open) return;
    const top = summary.getBoundingClientRect().top;
    if (top < 0 || top > window.innerHeight) {
      const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      summary.scrollIntoView({ block: 'start', behavior: reduce ? 'auto' : 'smooth' });
    }
  }, CLOSE_ANIMATION_MS);
}
