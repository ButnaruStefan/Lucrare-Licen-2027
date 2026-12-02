/**
 * Textele in romana afisate pentru valorile tehnice (stari, categorii, gravitate) si
 * formatarea datelor calendaristice. Un singur loc pentru toate etichetele interfetei.
 */
import type {
  ApplicabilityStatus,
  AuditStatus,
  ExclusionReason,
  SelectionReason,
  Impact,
  ResultCategory,
  ScanStatus,
  WcagProfile,
} from '@ro-a11y/shared';
import { distinctPageLabels } from '@ro-a11y/shared';

/** Aplicabilitatea OUG 112/2018 (din profilul juridic al proiectului). */
export const APPLICABILITY_LABELS: Record<ApplicabilityStatus, string> = {
  applicable: 'Aplicabilă, conform răspunsurilor',
  possibly_applicable: 'Posibil aplicabilă',
  not_applicable: 'Neaplicabilă, conform răspunsurilor',
  insufficient_information: 'Informații insuficiente',
  not_assessed: 'Neevaluată',
};

export const SCAN_STATUS_LABELS: Record<ScanStatus, string> = {
  queued: 'În așteptare',
  running: 'În curs',
  completed: 'Finalizată',
  failed: 'Eșuată',
};

/** Starea unui audit pe mai multe pagini. */
export const AUDIT_STATUS_LABELS: Record<AuditStatus, string> = {
  discovery_queued: 'În așteptare',
  discovering: 'Caută paginile',
  awaiting_selection: 'Alege paginile',
  scanning: 'Se scanează',
  completed: 'Finalizat',
  failed: 'Eșuat',
};

/** De ce a fost propusa o pagina in esantion. */
export const SELECTION_REASON_LABELS: Record<SelectionReason, string> = {
  start: 'pagina de start',
  essential: 'pagină esențială',
  section: 'reprezintă o secțiune',
  random: 'aleasă la întâmplare',
  manual: 'adăugată de tine',
};

/** De ce un link gasit nu a devenit pagina candidata. */
export const EXCLUSION_LABELS: Record<ExclusionReason, string> = {
  action: 'linkuri cu efecte (autentificare, ieșire din cont, căutare, tipărire)',
  file: 'fișiere care nu sunt pagini (imagini, arhive)',
  non_http: 'adrese de e-mail, telefon sau JavaScript',
  same_page: 'ancore spre aceeași pagină (#...)',
  outside_scope: 'pagini din afara secțiunii auditate',
  limit: 'peste limita de pagini păstrate',
};

export const CATEGORY_LABELS: Record<ResultCategory, string> = {
  violation: 'Probleme detectate',
  incomplete: 'Nedecise de scanare',
  pass: 'Reguli trecute',
  inapplicable: 'Nu se aplică',
};

export const CATEGORY_DESCRIPTIONS: Record<ResultCategory, string> = {
  violation: 'Reguli la care motorul automat a găsit probleme.',
  incomplete:
    'Elemente găsite de scanare, despre care nu poate decide singură dacă sunt o problemă: confirmă-le tu.',
  pass: 'Verificări automate trecute (nu înseamnă conformitate generală).',
  inapplicable: 'Reguli care nu se aplică acestei pagini.',
};

export const IMPACT_LABELS: Record<Impact, string> = {
  critical: 'Critică',
  serious: 'Gravă',
  moderate: 'Moderată',
  minor: 'Minoră',
};

export const WCAG_PROFILE_LABELS: Record<WcagProfile, string> = {
  WCAG_2_2_AA: 'WCAG 2.2, nivel AA',
  WCAG_2_1_AA: 'WCAG 2.1, nivel AA',
};

const dateFormatter = new Intl.DateTimeFormat('ro-RO', {
  dateStyle: 'medium',
  timeStyle: 'short',
});

export function formatDate(iso: string | null): string {
  return iso ? dateFormatter.format(new Date(iso)) : '—';
}

/** Durata dintre doua momente, ex. "4 s". */
export function formatDuration(startIso: string | null, endIso: string | null): string {
  if (!startIso || !endIso) return '—';
  const seconds = Math.max(0, (new Date(endIso).getTime() - new Date(startIso).getTime()) / 1000);
  return seconds < 60 ? `${Math.round(seconds)} s` : `${Math.round(seconds / 60)} min`;
}

/**
 * Titlul unei pagini a site-ului, cu litera mare la inceput. Titlurile vin din textul linkurilor
 * din meniu sau, pentru paginile gasite doar in sitemap.xml, din adresa (ex. "universitati").
 */
export function pageTitle(label: string): string {
  const text = label.trim();
  return text.charAt(0).toLocaleUpperCase('ro-RO') + text.slice(1);
}

/**
 * Numele distincte ale paginilor unui audit (dupa adresa): paginile cu acelasi nume primesc
 * contextul din adresa (ex. "Evenimente › Iasi (EN)"), cu litera mare la inceput.
 */
export function auditPageTitles(
  pages: ReadonlyArray<{ pageUrl: string; label: string | null }>,
): Map<string, string> {
  const named = pages.filter((p) => p.label).map((p) => ({ url: p.pageUrl, label: p.label! }));
  const names = distinctPageLabels(named);
  return new Map([...names].map(([url, label]) => [url, pageTitle(label)]));
}
