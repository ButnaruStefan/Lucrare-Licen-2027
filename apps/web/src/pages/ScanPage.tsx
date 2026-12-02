/**
 * Pagina unei scanari: starea (actualizata automat cat timp ruleaza), rezultatele verificarilor
 * alese la pornire si, la final, detaliile tehnice:
 *   - accesibilitatea: sumarul pe categorii si lista rezultatelor, cu filtre;
 *   - verificarea manuala (facuta de om, tot de accesibilitate): sectiunea "Verificare manuala"
 *     (`ManualReviewPanel`);
 *   - aspectul paginii (separat de WCAG): sectiunea "Aspect si afisare" (`LayoutPanel`).
 * Daca sunt mai multe sectiuni, un selector mare (carduri, ca alegerea "o pagina / mai multe" de pe
 * pagina proiectului) arata una singura odata; alegerea e pastrata in adresa (?sectiune=...).
 * Sectiunile ascunse raman incarcate (atributul `hidden`), ca notele nesalvate sa nu se piarda.
 * Daca scanarea are captura paginii,
 * problemele si cazurile nedecise de scanare apar langa "harta problemelor" (`IssueMap`): regula
 * de sub mouse, cu focus sau deschisa isi evidentiaza elementele pe captura. Daca pagina face parte dintr-un
 * audit, calea de navigare (breadcrumb) duce inapoi la audit, iar titlul e cel al paginii
 * (din meniul site-ului), cu adresa ei dedesubt; altfel titlul e data scanarii.
 *
 * Accesibilitate:
 *   - schimbarea starii scanarii e anuntata de cititorul de ecran (role="status");
 *   - filtrele sunt grupate (fieldset + legend), iar numarul de rezultate afisate e anuntat;
 *   - filtrele sunt copiate in adresa paginii (?categorie=...), deci "Inapoi" le pastreaza.
 */
import { useState } from 'react';
import { flushSync } from 'react-dom';
import { Link, useParams, useSearchParams } from 'react-router';
import {
  IMPACTS,
  RESULT_CATEGORIES,
  type Impact,
  type ResultCategory,
  type RuleResult,
  type Scan,
  type ScreenshotInfo,
} from '@ro-a11y/shared';
import { ApiRequestError } from '../api/client';
import { useAuditOfScan, useProject, useScan, useScanResults } from '../api/queries';
import { ScanStatusBadge } from '../components/Badges';
import { EmptyState, ErrorMessage, Loading } from '../components/Feedback';
import { IssueMap } from '../components/IssueMap';
import { LayoutPanel } from '../components/LayoutPanel';
import { ModeOption } from '../components/ModeOption';
import { ManualReviewPanel } from '../components/ManualReviewPanel';
import { PageHeading } from '../components/PageHeading';
import { RuleResultItem, type OtherCategory } from '../components/RuleResultItem';
import {
  CATEGORY_DESCRIPTIONS,
  CATEGORY_LABELS,
  formatDate,
  formatDuration,
  auditPageTitles,
  IMPACT_LABELS,
  WCAG_PROFILE_LABELS,
} from '../lib/labels';
import { checksLabel } from '../lib/layout-labels';
import { manualProgressLabel } from '../lib/manual-labels';

export function ScanPage() {
  const { scanId = '' } = useParams();
  const scan = useScan(scanId);

  if (scan.isPending) return <Loading label="Se încarcă scanarea..." />;
  if (scan.isError) {
    const notFound = scan.error instanceof ApiRequestError && scan.error.status === 404;
    return (
      <>
        <PageHeading title={notFound ? 'Scanarea nu există' : 'Eroare'} />
        <ErrorMessage error={scan.error} />
        <p>
          <Link to="/proiecte">Înapoi la proiecte</Link>
        </p>
      </>
    );
  }

  return <ScanView scan={scan.data} />;
}

function ScanView({ scan }: { scan: Scan }) {
  const project = useProject(scan.projectId);
  const { checks } = scan.config;
  const completed = scan.status === 'completed';
  const results = useScanResults(scan.id, completed && checks.accessibility);
  // Pagina unui audit are titlul ei (din meniul site-ului); o scanare separata, doar data
  const audit = useAuditOfScan(scan.auditId);
  const label = audit.data ? auditPageTitles(audit.data.pages).get(scan.pageUrl) : undefined;

  // Sectiunile pe care le are scanarea; selectorul apare doar daca sunt cel putin doua
  const [params, setParams] = useSearchParams();
  const sections: ScanSection[] = [
    ...(checks.accessibility ? (['accesibilitate', 'verificare-manuala'] as const) : []),
    ...(checks.layout ? (['aspect'] as const) : []),
  ];
  // Sectiunea e tinuta in stare (se schimba imediat, ca focusul sa poata fi mutat in ea) si
  // copiata in adresa (care se actualizeaza cu o mica intarziere), ca "Inapoi" s-o pastreze.
  const [section, setSectionState] = useState<ScanSection>(() => {
    const requested = params.get('sectiune') as ScanSection | null;
    return requested && sections.includes(requested)
      ? requested
      : (sections[0] ?? 'accesibilitate');
  });

  function setSection(next: ScanSection) {
    setSectionState(next);
    const search = new URLSearchParams(params);
    if (next === sections[0]) search.delete('sectiune');
    else search.set('sectiune', next);
    setParams(search, { replace: true, preventScrollReset: true });
  }

  /** Din nota de la cazurile nedecise: trece la "Verificare manuala", cu focusul pe optiunea ei. */
  function showManual() {
    flushSync(() => setSection('verificare-manuala'));
    document
      .querySelector<HTMLInputElement>('input[name="sectiune-scanare"][value="verificare-manuala"]')
      ?.focus();
  }

  /**
   * Din "Verificare manuala": arata cazurile nedecise de scanare (filtrul lor din rezultate) si
   * muta focusul pe filtru, ca utilizatorul sa ajunga direct la lista lor.
   */
  function showUndecided() {
    flushSync(() => setSection('accesibilitate'));
    const filter = document.querySelector<HTMLInputElement>(
      'input[name="categorie"][value="incomplete"]',
    );
    if (!filter) return;
    filter.click();
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    document
      .getElementById('rezultate')
      ?.scrollIntoView({ block: 'start', behavior: reduce ? 'auto' : 'smooth' });
    filter.focus({ preventScroll: true });
  }

  return (
    <>
      <p className="breadcrumb">
        <Link to="/proiecte">Proiecte</Link> <span aria-hidden="true">›</span>{' '}
        <Link to={`/proiecte/${scan.projectId}`}>{project.data?.name ?? 'Proiect'}</Link>{' '}
        {scan.auditId && (
          <>
            <span aria-hidden="true">›</span>{' '}
            <Link to={`/audituri/${scan.auditId}`}>Audit</Link>{' '}
          </>
        )}
        <span aria-hidden="true">›</span> Scanare
      </p>
      <PageHeading title={label ?? `Scanare din ${formatDate(scan.createdAt)}`} />
      <p className="lead">
        <a href={scan.pageUrl} className="url" target="_blank" rel="noopener noreferrer">
          {scan.pageUrl}
          <span className="visually-hidden"> (se deschide într-o filă nouă)</span>
        </a>
      </p>
      {label && <p className="muted scan-date">Scanată pe {formatDate(scan.createdAt)}</p>}

      <div role="status" className="scan-status">
        <StatusText scan={scan} />
      </div>

      {completed && sections.length > 1 && (
        <SectionPicker scan={scan} sections={sections} current={section} onSelect={setSection} />
      )}

      {completed && checks.accessibility && (
        <div hidden={section !== 'accesibilitate'}>
          {scan.summary && (
            <section aria-labelledby="sumar" className="section">
              <h2 id="sumar">Sumar</h2>
              <ul className="summary-grid">
                <SummaryCard
                  category="violation"
                  rules={scan.summary.violations}
                  elements={scan.summary.violationElements}
                />
                <SummaryCard
                  category="incomplete"
                  rules={scan.summary.incomplete}
                  elements={scan.summary.incompleteElements}
                />
                <SummaryCard category="pass" rules={scan.summary.passes} />
                <SummaryCard category="inapplicable" rules={scan.summary.inapplicable} />
              </ul>
              <p className="notice notice--info">
                Testarea automată găsește doar o parte din problemele de accesibilitate. Zero
                probleme detectate <strong>nu</strong> înseamnă că pagina este conformă cu WCAG;
                unele aspecte pot fi evaluate doar de un om.
              </p>
            </section>
          )}

          <section aria-labelledby="rezultate" className="section">
            <h2 id="rezultate">Rezultate pe reguli</h2>
            {results.isPending && <Loading label="Se încarcă rezultatele..." />}
            {results.isError && <ErrorMessage error={results.error} />}
            {results.data && (
              <ResultsExplorer
                items={results.data.items}
                screenshot={scan.screenshot}
                legalProfileHref={`/proiecte/${scan.projectId}/profil-juridic`}
                onShowManual={showManual}
              />
            )}
          </section>
        </div>
      )}

      {completed && checks.accessibility && (
        <div hidden={section !== 'verificare-manuala'}>
          <ManualReviewPanel scan={scan} onShowUndecided={showUndecided} />
        </div>
      )}

      {completed && checks.layout && (
        <div hidden={section !== 'aspect'}>
          <LayoutPanel scan={scan} />
        </div>
      )}

      <ScanDetails scan={scan} />
    </>
  );
}

/** Sectiunile paginii unei scanari (valorile din adresa, ?sectiune=...). */
type ScanSection = 'accesibilitate' | 'verificare-manuala' | 'aspect';

/**
 * Selectorul mare dintre sectiuni: un card pentru fiecare, cu o eticheta scurta (ce gasesti
 * acolo: cate probleme, cat din verificarea manuala e facut, cate semnale de aspect).
 */
function SectionPicker({
  scan,
  sections,
  current,
  onSelect,
}: {
  scan: Scan;
  sections: ScanSection[];
  current: ScanSection;
  onSelect: (next: ScanSection) => void;
}) {
  const problems = scan.summary?.violations;
  const manual = scan.manual;
  const signals = scan.layout ? scan.layout.visible + scan.layout.possible : null;
  return (
    <fieldset className="mode-picker section-picker">
      <legend className="mode-picker__legend">Ce vrei să vezi?</legend>
      <div className="mode-picker__options">
        {sections.includes('accesibilitate') && (
          <ModeOption
            name="sectiune-scanare"
            value="accesibilitate"
            current={current}
            onSelect={onSelect}
            icon="access"
            title="Accesibilitate"
            badge={
              problems === undefined
                ? undefined
                : `${problems} ${problems === 1 ? 'regulă cu probleme' : 'reguli cu probleme'}`
            }
            description="Rezultatele scanării automate: probleme detectate și cazuri nedecise, cu harta problemelor."
          />
        )}
        {sections.includes('verificare-manuala') && (
          <ModeOption
            name="sectiune-scanare"
            value="verificare-manuala"
            current={current}
            onSelect={onSelect}
            icon="verify"
            title="Verificare manuală"
            badge={manual ? manualProgressLabel(manual) : undefined}
            description="Cele 6 verificări pe care le faci tu pe această pagină: tastatura, focusul, textul alternativ, formularele, zoom-ul, titlurile."
          />
        )}
        {sections.includes('aspect') && (
          <ModeOption
            name="sectiune-scanare"
            value="aspect"
            current={current}
            onSelect={onSelect}
            icon="devices"
            title="Aspect și afișare"
            badge={
              signals === null ? undefined : `${signals} ${signals === 1 ? 'semnal' : 'semnale'}`
            }
            description="Cum se aranjează pagina pe ecrane de lățimi diferite (separat de accesibilitate)."
          />
        )}
      </div>
    </fieldset>
  );
}

function StatusText({ scan }: { scan: Scan }) {
  switch (scan.status) {
    case 'queued':
      return (
        <p>
          <ScanStatusBadge status="queued" /> Scanarea așteaptă să fie preluată. Pagina se
          actualizează automat.
        </p>
      );
    case 'running':
      return (
        <p>
          <ScanStatusBadge status="running" /> Scanarea este în curs. Pagina se actualizează
          automat.
        </p>
      );
    case 'failed':
      return (
        <div className="notice notice--error">
          <p className="notice__title">
            <ScanStatusBadge status="failed" /> Scanarea nu a putut fi finalizată
          </p>
          <p>{scan.errorMessage}</p>
          <p className="muted">
            Cod: <code>{scan.errorCode}</code>. Un eșec tehnic nu înseamnă că site-ul este
            inaccesibil.
          </p>
        </div>
      );
    case 'completed':
      return (
        <p>
          <ScanStatusBadge status="completed" /> Scanarea s-a încheiat în{' '}
          {formatDuration(scan.startedAt, scan.finishedAt)}.
        </p>
      );
  }
}

function ScanDetails({ scan }: { scan: Scan }) {
  return (
    <details className="section card scan-details">
      <summary>Detalii tehnice ale scanării</summary>
      <dl className="details-list">
        <dt>Pagina cerută</dt>
        <dd className="url">{scan.pageUrl}</dd>
        <dt>Pagina încărcată</dt>
        <dd className="url">{scan.finalUrl ?? '—'}</dd>
        <dt>Cod HTTP</dt>
        <dd>{scan.httpStatus ?? '—'}</dd>
        <dt>Verificări</dt>
        <dd>{checksLabel(scan.config.checks)}</dd>
        {scan.config.checks.accessibility && (
          <>
            <dt>Standard</dt>
            <dd>{WCAG_PROFILE_LABELS[scan.config.wcagProfile]}</dd>
            <dt>Bune practici incluse</dt>
            <dd>{scan.config.includeBestPractices ? 'Da' : 'Nu'}</dd>
          </>
        )}
        <dt>Ecran simulat</dt>
        <dd>
          {scan.config.viewport.width} × {scan.config.viewport.height} pixeli, limba{' '}
          {scan.config.locale}
        </dd>
        <dt>Versiunea catalogului normativ</dt>
        <dd>{scan.catalogVersion ?? '—'}</dd>
        <dt>Motor</dt>
        <dd>
          {scan.engineName ?? '—'} {scan.engineVersion ?? ''}
        </dd>
        <dt>Browser</dt>
        <dd>{scan.browserVersion ?? '—'}</dd>
        <dt>Pornită / terminată</dt>
        <dd>
          {formatDate(scan.startedAt)} / {formatDate(scan.finishedAt)}
        </dd>
      </dl>
    </details>
  );
}

function SummaryCard({
  category,
  rules,
  elements,
}: {
  category: ResultCategory;
  rules: number;
  elements?: number;
}) {
  return (
    <li className={`summary-card summary-card--${category}`}>
      <p className="summary-card__label">{CATEGORY_LABELS[category]}</p>
      <p className="summary-card__value">
        {rules} <span className="summary-card__unit">{rules === 1 ? 'regulă' : 'reguli'}</span>
      </p>
      {elements !== undefined && (
        <p className="summary-card__detail">
          {elements} {elements === 1 ? 'element afectat' : 'elemente afectate'}
        </p>
      )}
      <p className="summary-card__detail">{CATEGORY_DESCRIPTIONS[category]}</p>
    </li>
  );
}

interface Filters {
  category: ResultCategory;
  impact: Impact | null;
  showBestPractices: boolean;
  query: string;
}

/** Citeste filtrele din adresa paginii (ex. ?categorie=incomplete&gravitate=critical). */
function filtersFromParams(params: URLSearchParams): Filters {
  const category = params.get('categorie') ?? '';
  const impact = params.get('gravitate') ?? '';
  return {
    category: (RESULT_CATEGORIES as readonly string[]).includes(category)
      ? (category as ResultCategory)
      : 'violation',
    impact: (IMPACTS as readonly string[]).includes(impact) ? (impact as Impact) : null,
    showBestPractices: params.get('bune-practici') !== 'nu',
    query: params.get('cauta') ?? '',
  };
}

/**
 * Lista rezultatelor, cu filtre.
 *
 * Filtrele sunt tinute in starea componentei (raspuns imediat la tastare si click) si sunt
 * copiate in adresa paginii, ca butonul "Inapoi" sau un link trimis cuiva sa le pastreze.
 * Daca am citi valoarea DOAR din adresa, campul ar ramane o clipa la valoarea veche (adresa se
 * actualizeaza cu intarziere), iar la tastare s-ar putea pierde litere.
 */
function ResultsExplorer({
  items,
  screenshot,
  legalProfileHref,
  onShowManual,
}: {
  items: RuleResult[];
  screenshot: ScreenshotInfo | null;
  legalProfileHref: string;
  /** Trece la sectiunea "Verificare manuala". */
  onShowManual: () => void;
}) {
  const [params, setParams] = useSearchParams();
  // Harta problemelor: regula sub mouse, cea cu focus si cea deschisa (fixata).
  // Activa e prima care exista, in aceasta ordine.
  const [hovered, setHovered] = useState<string | null>(null);
  const [focused, setFocused] = useState<string | null>(null);
  const [pinned, setPinned] = useState<string | null>(null);
  const activeRuleId = hovered ?? focused ?? pinned;
  const [filters, setFilters] = useState(() => filtersFromParams(params));
  const { category, impact, showBestPractices, query } = filters;

  function update<K extends keyof Filters>(key: K, value: Filters[K]) {
    const next = { ...filters, [key]: value };
    setFilters(next);
    const search = new URLSearchParams();
    if (next.category !== 'violation') search.set('categorie', next.category);
    if (next.impact) search.set('gravitate', next.impact);
    if (!next.showBestPractices) search.set('bune-practici', 'nu');
    if (next.query) search.set('cauta', next.query);
    setParams(search, { replace: true, preventScrollReset: true });
  }

  // Aceeasi regula in mai multe categorii (cu elemente diferite): doar problemele sigure si
  // cazurile nedecise de scanare conteaza aici (regulile trecute nu pastreaza elemente).
  const categoriesByRule = new Map<string, OtherCategory[]>();
  for (const item of items) {
    if (item.category !== 'violation' && item.category !== 'incomplete') continue;
    const list = categoriesByRule.get(item.axeRuleId) ?? [];
    list.push({ category: item.category, elementCount: item.affectedElements.length });
    categoriesByRule.set(item.axeRuleId, list);
  }

  /** Trece la alta categorie si muta focusul pe butonul ei din filtre (nu se pierde). */
  function showCategory(next: ResultCategory) {
    update('category', next);
    document.querySelector<HTMLInputElement>(`input[name="categorie"][value="${next}"]`)?.focus();
  }

  const counts = Object.fromEntries(
    RESULT_CATEGORIES.map((c) => [c, items.filter((i) => i.category === c).length]),
  ) as Record<ResultCategory, number>;

  const needle = query.trim().toLowerCase();
  const visible = items.filter(
    (item) =>
      item.category === category &&
      (!impact || item.impact === impact) &&
      (showBestPractices || !item.isBestPractice) &&
      (!needle ||
        item.axeRuleId.toLowerCase().includes(needle) ||
        item.title.toLowerCase().includes(needle) ||
        item.wcagCriteria.some((c) => c.includes(needle))),
  );
  const showImpactFilter = category === 'violation' || category === 'incomplete';
  // Doar problemele si cazurile nedecise au elemente de aratat pe captura
  const showMap = screenshot !== null && showImpactFilter && visible.length > 0;
  const numbered = visible.map((rule, i) => ({ rule, number: i + 1 }));

  /** Clic pe un chenar din captura: deschide regula in lista si muta focusul pe ea. */
  function selectFromMap(ruleId: string) {
    const details = document.getElementById(`regula-${ruleId}`) as HTMLDetailsElement | null;
    if (!details) return;
    details.open = true;
    setPinned(ruleId);
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    details.scrollIntoView({ block: 'start', behavior: reduce ? 'auto' : 'smooth' });
    details.querySelector('summary')?.focus({ preventScroll: true });
  }

  const ruleList =
    visible.length === 0 ? (
      <EmptyState>Niciun rezultat pentru filtrele alese.</EmptyState>
    ) : (
      <ul className="rule-list">
        {numbered.map(({ rule: item, number }) => (
          <RuleResultItem
            key={item.id}
            result={item}
            legalProfileHref={legalProfileHref}
            otherCategories={(categoriesByRule.get(item.axeRuleId) ?? []).filter(
              (o) => o.category !== item.category,
            )}
            onShowCategory={showCategory}
            mapNumber={showMap ? number : undefined}
            onHoverChange={setHovered}
            onFocusChange={setFocused}
            onOpenChange={(id, open) => {
              if (open) setPinned(id);
              else setPinned((current) => (current === id ? null : current));
            }}
          />
        ))}
      </ul>
    );

  return (
    <>
      <form
        className="filters card"
        aria-label="Filtrează rezultatele"
        onSubmit={(e) => e.preventDefault()}
      >
        <fieldset className="filters__group">
          <legend>Categorie</legend>
          <div className="segmented">
            {RESULT_CATEGORIES.map((c) => (
              <label key={c} className="segmented__option">
                <input
                  type="radio"
                  name="categorie"
                  value={c}
                  checked={category === c}
                  onChange={() => update('category', c)}
                />
                <span>
                  {CATEGORY_LABELS[c]} ({counts[c]})
                </span>
              </label>
            ))}
          </div>
        </fieldset>

        <div className="filters__row">
          {showImpactFilter && (
            <div className="field">
              <label htmlFor="filtru-gravitate">Gravitate</label>
              <select
                id="filtru-gravitate"
                value={impact ?? ''}
                onChange={(e) => update('impact', (e.target.value || null) as Impact | null)}
              >
                <option value="">Toate</option>
                {IMPACTS.map((i) => (
                  <option key={i} value={i}>
                    {IMPACT_LABELS[i]}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div className="field">
            <label htmlFor="filtru-cauta">Caută regulă sau criteriu WCAG</label>
            <input
              id="filtru-cauta"
              type="search"
              value={query}
              onChange={(e) => update('query', e.target.value)}
            />
          </div>
          <div className="field field--checkbox">
            <input
              id="filtru-bune-practici"
              type="checkbox"
              checked={showBestPractices}
              onChange={(e) => update('showBestPractices', e.target.checked)}
            />
            <label htmlFor="filtru-bune-practici">Arată și bunele practici</label>
          </div>
        </div>
      </form>

      <p role="status" className="results-count">
        {visible.length === 1 ? '1 regulă afișată' : `${visible.length} reguli afișate`}
      </p>

      {category === 'incomplete' && (
        <p className="notice notice--info">
          Scanarea a găsit aceste elemente, dar nu poate decide singură dacă sunt o problemă (de
          exemplu, un text peste o imagine). Deschide fiecare regulă și confirmă cu ochiul. Pentru
          ce scanarea nu poate testa deloc (folosirea doar cu tastatura, sensul textului
          alternativ), vezi{' '}
          <button type="button" className="button-link" onClick={onShowManual}>
            Verificare manuală
          </button>
          .
        </p>
      )}

      {showMap && screenshot ? (
        <div className="results-layout">
          <div className="results-layout__map">
            <IssueMap
              screenshot={screenshot}
              rules={numbered}
              activeRuleId={activeRuleId}
              onSelectRule={selectFromMap}
            />
          </div>
          <div className="results-layout__list">{ruleList}</div>
        </div>
      ) : (
        ruleList
      )}
    </>
  );
}
