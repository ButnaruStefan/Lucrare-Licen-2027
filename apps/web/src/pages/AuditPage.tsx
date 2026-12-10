/**
 * Pagina unui audit pe mai multe pagini (/audituri/:auditId). Arata etapa curenta:
 *
 *   1. cautarea paginilor (actualizata automat);
 *   2. alegerea paginilor (`PageSelectionForm`);
 *   3. scanarea: panoul de sumar (bara de progres "4 din 10 pagini verificate") si lista
 *      paginilor, cu legaturi spre scanarea fiecarei pagini;
 *   4. rezultatele pe tot site-ul (`AuditResultsView`), asezate imediat dupa sumar, cu limitele
 *      explicite ale auditului: cate pagini au fost verificate din cate au fost gasite,
 *      serviciile externe si documentele care NU au fost verificate.
 *
 * Daca auditul verifica si aspectul paginilor (separat de WCAG), sumarul are cifrele lui, iar
 * fiecare pagina arata cate semnale de aspect are (detaliile sunt pe pagina scanarii). Daca
 * verifica DOAR aspectul, cifrele si rezultatele de accesibilitate nu apar.
 *
 * Verificarea manuala (facuta de om, pe fiecare pagina): sumarul arata cate verificari s-au facut
 * din cate se aplica, iar fiecare pagina arata progresul ei (ex. "manual: 2/5").
 *
 * Accesibilitate: schimbarea etapei e anuntata (role="status"); dupa confirmarea paginilor,
 * focusul ajunge pe titlul sectiunii de progres (formularul dispare, focusul nu se pierde).
 */
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Link, useParams } from 'react-router';
import type {
  Audit,
  AuditPage as AuditPageItem,
  AuditResults,
  Discovery,
  ExclusionReason,
} from '@ro-a11y/shared';
import { ApiRequestError } from '../api/client';
import { useAudit, useAuditResults, useProject } from '../api/queries';
import { AuditResultsView } from '../components/AuditResultsView';
import { AuditStatusBadge, ScanStatusBadge } from '../components/Badges';
import { ErrorMessage, Loading } from '../components/Feedback';
import { Icon } from '../components/Icon';
import { PageHeading } from '../components/PageHeading';
import { PageSelectionForm } from '../components/PageSelectionForm';
import {
  EXCLUSION_LABELS,
  auditPageTitles,
  formatDate,
  pageTitle,
  SELECTION_REASON_LABELS,
  WCAG_PROFILE_LABELS,
} from '../lib/labels';
import { checksLabel } from '../lib/layout-labels';

export function AuditPage() {
  const { auditId = '' } = useParams();
  const audit = useAudit(auditId);

  if (audit.isPending) return <Loading label="Se încarcă auditul..." />;
  if (audit.isError) {
    const notFound = audit.error instanceof ApiRequestError && audit.error.status === 404;
    return (
      <>
        <PageHeading title={notFound ? 'Auditul nu există' : 'Eroare'} />
        <ErrorMessage error={audit.error} />
        <p>
          <Link to="/proiecte">Înapoi la proiecte</Link>
        </p>
      </>
    );
  }
  return <AuditView audit={audit.data} />;
}

function AuditView({ audit }: { audit: Audit }) {
  const project = useProject(audit.projectId);
  const { checks } = audit.config;
  const results = useAuditResults(audit.id, audit.status === 'completed' && checks.accessibility);
  const progressHeading = useRef<HTMLHeadingElement>(null);
  const previousStatus = useRef(audit.status);

  // Dupa confirmarea paginilor, formularul dispare: mutam focusul pe sectiunea de progres
  useEffect(() => {
    if (previousStatus.current === 'awaiting_selection' && audit.status !== 'awaiting_selection') {
      progressHeading.current?.focus();
    }
    previousStatus.current = audit.status;
  }, [audit.status]);

  const showPages = audit.status === 'scanning' || audit.status === 'completed';

  return (
    <>
      <p className="breadcrumb">
        <Link to="/proiecte">Proiecte</Link> <span aria-hidden="true">›</span>{' '}
        <Link to={`/proiecte/${audit.projectId}`}>{project.data?.name ?? 'Proiect'}</Link>{' '}
        <span aria-hidden="true">›</span> Audit
      </p>
      <PageHeading title={`Audit din ${formatDate(audit.createdAt)}`} />
      <p className="page-subtitle">
        <a href={audit.startUrl} className="url">
          {audit.startUrl}
        </a>
        <span aria-hidden="true"> · </span>
        {checks.accessibility
          ? `${checksLabel(checks)} (${WCAG_PROFILE_LABELS[audit.config.wcagProfile]})`
          : checksLabel(checks)}
      </p>

      <div role="status" className="scan-status">
        <StatusText audit={audit} />
      </div>

      {audit.status === 'awaiting_selection' && audit.discovery && (
        <PageSelectionForm audit={audit} />
      )}

      {showPages && <AuditOverview audit={audit} results={results.data} />}

      {audit.status === 'completed' && checks.accessibility && (
        <>
          {results.isPending && <Loading label="Se încarcă rezultatele..." />}
          {results.isError && <ErrorMessage error={results.error} />}
          {results.data && <AuditResultsView results={results.data} />}
        </>
      )}

      {showPages && (
        <section aria-labelledby="pagini-auditate" className="section">
          <h2 id="pagini-auditate" ref={progressHeading} tabIndex={-1}>
            Paginile verificate
          </h2>
          <PagesList audit={audit} />
        </section>
      )}

      {audit.discovery && <DiscoveryDetails discovery={audit.discovery} />}
      <AuditDetails audit={audit} />
    </>
  );
}

function StatusText({ audit }: { audit: Audit }) {
  const { progress } = audit;
  switch (audit.status) {
    case 'discovery_queued':
    case 'discovering':
      return (
        <p>
          <AuditStatusBadge status={audit.status} /> Caut paginile site-ului (linkuri din pagina de
          start, robots.txt, sitemap.xml). Pagina se actualizează automat.
        </p>
      );
    case 'awaiting_selection':
      return (
        <p>
          <AuditStatusBadge status={audit.status} /> Paginile au fost găsite. Verifică propunerea de
          mai jos și pornește scanarea.
        </p>
      );
    case 'scanning':
      return (
        <p>
          <AuditStatusBadge status={audit.status} /> {progress.completed + progress.failed} din{' '}
          {progress.total} pagini gata. Pagina se actualizează automat.
        </p>
      );
    case 'completed':
      return (
        <p>
          <AuditStatusBadge status={audit.status} /> Toate cele {progress.total} pagini au fost
          procesate
          {progress.failed > 0 ? ` (${progress.failed} nu au putut fi scanate)` : ''}.
        </p>
      );
    case 'failed':
      return (
        <div className="notice notice--error">
          <p className="notice__title">
            <AuditStatusBadge status="failed" /> Paginile site-ului nu au putut fi găsite
          </p>
          <p>{audit.errorMessage}</p>
          <p className="muted">
            Cod: <code>{audit.errorCode}</code>. Un eșec tehnic nu înseamnă că site-ul este
            inaccesibil.
          </p>
        </div>
      );
  }
}

function plural(count: number, one: string, many: string): string {
  return count === 1 ? `1 ${one}` : `${count} ${many}`;
}

/** Panoul de sumar: progresul scanarii si cifrele principale ale auditului. */
function AuditOverview({ audit, results }: { audit: Audit; results: AuditResults | undefined }) {
  const { progress } = audit;
  const done = progress.completed + progress.failed;
  const percent = progress.total > 0 ? Math.round((done / progress.total) * 100) : 0;
  const count = (value: number | undefined) => (value === undefined ? '—' : value);
  const violations = results?.rules.filter((r) => r.category === 'violation').length;
  const incomplete = results?.rules.filter((r) => r.category === 'incomplete').length;
  const { checks } = audit.config;
  // Semnalele de aspect, adunate de pe paginile gata
  const layouts = audit.pages.flatMap((p) => (p.layout && !p.layout.failed ? [p.layout] : []));
  const layoutVisible = layouts.reduce((sum, l) => sum + l.visible, 0);
  const layoutPossible = layouts.reduce((sum, l) => sum + l.possible, 0);
  // Verificarea manuala, adunata de pe paginile gata (fara cele care nu se aplica automat)
  const manuals = audit.pages.flatMap((p) => (p.manual ? [p.manual] : []));
  const manualDone = manuals.reduce((sum, m) => sum + m.completed, 0);
  const manualApplicable = manuals.reduce((sum, m) => sum + m.total - m.autoNotApplicable, 0);
  const manualFailed = manuals.reduce((sum, m) => sum + m.failed, 0);

  return (
    <section aria-labelledby="sumar-audit" className="overview">
      <div className="overview__progress">
        <h2 id="sumar-audit" className="overview__title">
          {done} din {progress.total} pagini verificate
        </h2>
        <div className="meter" aria-hidden="true">
          <span style={{ width: `${percent}%` }} />
        </div>
      </div>
      <dl className="overview__stats">
        {checks.accessibility && (
          <>
            <div className="stat">
              <dt>Probleme comune</dt>
              <dd>{count(results?.commonIssues.length)}</dd>
            </div>
            <div className="stat stat--violation">
              <dt>Reguli cu probleme detectate</dt>
              <dd>{count(violations)}</dd>
            </div>
            <div className="stat stat--incomplete">
              <dt>Reguli nedecise de scanare</dt>
              <dd>{count(incomplete)}</dd>
            </div>
            <div className={`stat ${manualFailed > 0 ? 'stat--violation' : ''}`}>
              <dt>Verificare manuală făcută</dt>
              <dd>
                {manuals.length > 0 ? `${manualDone} din ${manualApplicable}` : '—'}
                {manualFailed > 0 && <span className="stat__extra"> ({manualFailed} nu trec)</span>}
              </dd>
            </div>
          </>
        )}
        {checks.layout && (
          <>
            <div className="stat stat--violation">
              <dt>Semnale de aspect sigure</dt>
              <dd>{layouts.length > 0 ? layoutVisible : '—'}</dd>
            </div>
            <div className="stat stat--incomplete">
              <dt>Semnale de aspect de confirmat</dt>
              <dd>{layouts.length > 0 ? layoutPossible : '—'}</dd>
            </div>
          </>
        )}
        <div className="stat">
          <dt>Pagini găsite pe site</dt>
          <dd>{count(audit.discovery?.pages.length)}</dd>
        </div>
      </dl>
      {audit.status === 'completed' && audit.discovery && (
        <p className="overview__note">
          Au fost verificate {audit.progress.completed} din {audit.discovery.pages.length}{' '}
          {audit.discovery.pages.length === 1 ? 'pagină găsită' : 'pagini găsite'} pe{' '}
          {audit.discovery.scope}. Rezultatul <strong>nu</strong> descrie întregul site
          {checks.accessibility ? (
            <>
              , iar testarea automată găsește doar o parte din problemele de accesibilitate: zero
              probleme detectate nu înseamnă conformitate cu WCAG.
            </>
          ) : (
            '.'
          )}
          {checks.layout &&
            ' Semnalele de aspect privesc doar aranjarea paginilor pe ecrane de lățimi diferite; detaliile sunt pe pagina fiecărei scanări.'}
        </p>
      )}
    </section>
  );
}

/** Paginile auditului, in ordinea scanarii; fiecare rand duce la scanarea paginii. */
function PagesList({ audit }: { audit: Audit }) {
  const titles = auditPageTitles(audit.pages);
  return (
    <ol className="page-rows">
      {audit.pages.map((page) => (
        <PageRow
          key={page.scanId}
          page={page}
          title={titles.get(page.pageUrl) ?? null}
          accessibility={audit.config.checks.accessibility}
        />
      ))}
    </ol>
  );
}

function PageRow({
  page,
  title,
  accessibility,
}: {
  page: AuditPageItem;
  title: string | null;
  accessibility: boolean;
}) {
  const path = new URL(page.pageUrl).pathname;
  const reasons = page.reasons.map((r) => SELECTION_REASON_LABELS[r]).join(', ');
  return (
    <li className="page-row">
      <div className="page-row__main">
        <Link to={`/scanari/${page.scanId}`} className="page-row__name">
          {title ?? page.pageUrl}
        </Link>
        <span className="page-row__path">{path}</span>
      </div>
      <div className="page-row__reasons">
        {reasons && <span className="tag">{reasons}</span>}
        {page.robotsBlocked && <span className="tag tag--muted">interzisă de robots.txt</span>}
      </div>
      <div className="page-row__result">
        {page.status === 'completed' && (page.summary || page.layout) ? (
          <>
            {accessibility && page.summary && (
              <>
                <span className={`count ${page.summary.violations > 0 ? 'count--violation' : ''}`}>
                  {plural(page.summary.violations, 'problemă', 'probleme')}
                </span>
                <span className={`count ${page.summary.incomplete > 0 ? 'count--incomplete' : ''}`}>
                  {page.summary.incomplete}{' '}
                  {page.summary.incomplete === 1 ? 'nedecisă' : 'nedecise'}
                </span>
              </>
            )}
            {accessibility && page.manual && (
              <span
                className={`count ${page.manual.failed > 0 ? 'count--violation' : page.manual.pending > 0 ? 'count--incomplete' : ''}`}
              >
                manual: {page.manual.completed}/{page.manual.total - page.manual.autoNotApplicable}
                <span className="visually-hidden"> verificări făcute</span>
                {page.manual.failed > 0 && `, ${page.manual.failed} nu trec`}
              </span>
            )}
            {page.layout && (
              <span
                className={`count ${page.layout.visible + page.layout.possible > 0 ? 'count--incomplete' : ''}`}
              >
                {page.layout.failed
                  ? 'aspect: neverificat'
                  : `aspect: ${plural(page.layout.visible + page.layout.possible, 'semnal', 'semnale')}`}
              </span>
            )}
          </>
        ) : (
          <ScanStatusBadge status={page.status} />
        )}
      </div>
      <span className="row-go page-row__chevron" aria-hidden="true">
        <Icon name="chevron" />
      </span>
    </li>
  );
}

/**
 * Ce s-a gasit si NU a fost verificat: servicii externe, documente, linkuri excluse. Panourile au
 * aceeasi inaltime: fiecare arata primele cateva legaturi si descrierea scurtata, iar "Arata tot"
 * le deschide pe toate. Legaturile se deschid intr-o fila noua.
 */
function DiscoveryDetails({ discovery }: { discovery: Discovery }) {
  const excluded = Object.entries(discovery.excluded) as Array<[ExclusionReason, number]>;
  return (
    <section aria-labelledby="ce-nu-s-a-verificat" className="section">
      <h2 id="ce-nu-s-a-verificat">Ce nu a fost verificat automat</h2>
      <div className="info-panels">
        <InfoPanel
          title={`Servicii externe (${discovery.external.length})`}
          description="Linkuri spre alte site-uri (ex. plăți online, portaluri), cu numele lor din pagină și adresa completă (primul link spre fiecare site). Fac parte din serviciul public, dar nu sunt scanate în acest audit; pot fi auditate separat, ca proiect nou."
          empty="Niciun serviciu extern găsit în pagina de start."
          items={discovery.external.map((service) => (
            <li key={service.origin}>
              <ExternalLink url={service.url}>{service.label}</ExternalLink>
              {/* Adresa completa a linkului din pagina (nu doar domeniul) */}
              <span className="url muted info-panel__url">{service.url}</span>
            </li>
          ))}
        />
        <InfoPanel
          title={`Documente (${discovery.documents.length})`}
          description="Fișiere PDF, Word sau Excel. Trebuie să fie și ele accesibile, dar axe-core verifică doar pagini web: documentele cer verificare separată."
          empty="Niciun document găsit în pagina de start."
          items={discovery.documents.map((doc) => (
            <li key={doc.url}>
              <ExternalLink url={doc.url}>{pageTitle(doc.label)}</ExternalLink>{' '}
              <span className="tag">{doc.extension.toUpperCase()}</span>
              <span className="url muted info-panel__url">{doc.url}</span>
            </li>
          ))}
        />
        <InfoPanel
          title="Linkuri excluse"
          empty="Niciun link exclus."
          items={excluded.map(([reason, count]) => (
            <li key={reason}>
              {count} {EXCLUSION_LABELS[reason]}
            </li>
          ))}
        />
      </div>
      <p className="muted">
        Linkuri citite din pagina de start: {discovery.linksFound}. robots.txt:{' '}
        {discovery.robots.found
          ? `găsit; ${discovery.robots.blocked} pagini interzise, nepropuse automat`
          : 'nu există'}
        . sitemap.xml:{' '}
        {discovery.sitemap.found ? `găsit (${discovery.sitemap.urls} adrese)` : 'nu există'}.
      </p>
    </section>
  );
}

/** Cate legaturi arata un panou inchis. */
const PANEL_PREVIEW = 3;

/**
 * Un panou din "Ce nu a fost verificat": inchis, descrierea e scurtata si se vad primele
 * legaturi; butonul (cu aria-expanded) le arata pe toate. Restul legaturilor apar animat.
 */
function InfoPanel({
  title,
  description,
  empty,
  items,
}: {
  title: string;
  description?: string;
  empty: string;
  items: ReactNode[];
}) {
  const [open, setOpen] = useState(false);
  const listId = useId();
  const hidden = items.length - PANEL_PREVIEW;
  const canExpand = hidden > 0 || Boolean(description);
  return (
    <div className={`info-panel${open ? ' info-panel--open' : ''}`}>
      <h3>{title}</h3>
      {description && (
        <p
          className={`muted info-panel__description${open ? '' : ' info-panel__description--short'}`}
        >
          {description}
        </p>
      )}
      <div id={listId} className="info-panel__content">
        {items.length > 0 ? (
          <ul className="audit-page-links">{open ? items : items.slice(0, PANEL_PREVIEW)}</ul>
        ) : (
          <p>{empty}</p>
        )}
      </div>
      {canExpand && (
        <button
          type="button"
          className="info-panel__toggle"
          aria-expanded={open}
          aria-controls={listId}
          onClick={() => setOpen((o) => !o)}
        >
          <span className="info-panel__toggle-chevron" aria-hidden="true" />
          {open ? 'Arată mai puțin' : hidden > 0 ? `Arată tot (încă ${hidden})` : 'Citește tot'}
        </button>
      )}
    </div>
  );
}

/**
 * Legatura spre o adresa gasita pe site, deschisa intr-o fila noua. Doar adresele http(s) devin
 * legaturi (o adresa "javascript:" dintr-un site rau intentionat ramane text simplu).
 */
function ExternalLink({ url, children }: { url: string; children: ReactNode }) {
  if (!/^https?:\/\//i.test(url)) return <>{children}</>;
  return (
    <a href={url} target="_blank" rel="noopener noreferrer">
      {children}
      <span className="visually-hidden"> (se deschide într-o filă nouă)</span>
    </a>
  );
}

function AuditDetails({ audit }: { audit: Audit }) {
  return (
    <details className="section card scan-details">
      <summary>Detalii tehnice ale auditului</summary>
      <dl className="details-list">
        <dt>Pagina de start</dt>
        <dd className="url">{audit.startUrl}</dd>
        <dt>Pagini propuse, cel mult</dt>
        <dd>{audit.maxPages}</dd>
        <dt>Verificări</dt>
        <dd>{checksLabel(audit.config.checks)}</dd>
        {audit.config.checks.accessibility && (
          <>
            <dt>Standard</dt>
            <dd>{WCAG_PROFILE_LABELS[audit.config.wcagProfile]}</dd>
            <dt>Bune practici incluse</dt>
            <dd>{audit.config.includeBestPractices ? 'Da' : 'Nu'}</dd>
          </>
        )}
        <dt>Versiunea catalogului normativ</dt>
        <dd>{audit.catalogVersion}</dd>
        <dt>Pornit / pagini găsite / pagini alese / terminat</dt>
        <dd>
          {formatDate(audit.createdAt)} / {formatDate(audit.discoveredAt)} /{' '}
          {formatDate(audit.selectedAt)} / {formatDate(audit.finishedAt)}
        </dd>
      </dl>
    </details>
  );
}
