/**
 * Formatarea numerelor in romana: procente, numere mari si "de" inaintea substantivului
 * ("12 pagini", dar "857 de pagini"). Folosita de pagina "Studiu empiric".
 */
const numberFormatter = new Intl.NumberFormat('ro-RO', { maximumFractionDigits: 1 });

export function formatNumber(value: number): string {
  // ro-RO nu desparte miile la numerele de 4 cifre in toate browserele: e in regula asa
  return numberFormatter.format(value);
}

/**
 * O parte dintr-un intreg, in procente fara zecimale. Rotunjirea nu ascunde exceptiile:
 * "sub 1%" si "peste 99%" cand exista, dar n-ar mai fi vizibile.
 */
export function formatShare(count: number, total: number): string {
  if (total === 0) return '—';
  const percent = (count / total) * 100;
  if (count > 0 && percent < 1) return 'sub 1%';
  if (count < total && percent > 99) return 'peste 99%';
  return `${Math.round(percent)}%`;
}

/** Numarul cu substantivul lui: 1 pagina, 12 pagini, 20 de pagini, 101 pagini. */
export function formatCount(count: number, one: string, many: string): string {
  if (count === 1) return `1 ${one}`;
  const lastTwo = count % 100;
  const needsDe = count !== 0 && (lastTwo === 0 || lastTwo >= 20);
  return `${formatNumber(count)} ${needsDe ? 'de ' : ''}${many}`;
}
