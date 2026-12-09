/**
 * Sectiunea "Aspect si afisare" de pe pagina unei scanari: rezultatul verificarii aspectului
 * paginii (separata complet de accesibilitate si de legislatie).
 *
 * Arata:
 *   - cate latimi ale ferestrei au fost verificate si cat a durat;
 *   - sumarul semnalelor, pe niveluri ("Se vede sigur", "De confirmat");
 *   - fiecare semnal: ce s-a intamplat, la ce latimi, captura decupata la latimea problemei
 *     (cu chenarele elementelor si, la derulare, marginea ecranului), elementele implicate,
 *     cum se repara si sursa regulii;
 *   - breakpoint-urile gasite in CSS-ul paginii si eticheta meta viewport (informativ).
 *
 * Acelasi tip de problema pe acelasi element, la mai multe intervale de latimi (API-ul trimite
 * cate un semnal pe interval, cu aceeasi amprenta), apare intr-un singur card: intervalele se
 * aleg dintr-un grup de butoane radio, iar captura si masuratorile urmeaza intervalul ales.
 *
 * Accesibilitate: fiecare semnal e un <details> (se deschide din tastatura); intervalele sunt
 * butoane radio intr-un <fieldset> (sagetile trec de la unul la altul); captura are text
 * alternativ, iar chenarele sunt doar decor (elementele sunt descrise si in text).
 */
import { useState } from 'react';
import type { LayoutIssue, Scan, ScanLayout } from '@ro-a11y/shared';
import { useScanLayout } from '../api/queries';
import { EmptyState, ErrorMessage, Loading } from './Feedback';
import {
  LAYOUT_KIND_INFO,
  LAYOUT_LEVEL_DESCRIPTIONS,
  LAYOUT_LEVEL_LABELS,
  widthRangeLabel,
} from '../lib/layout-labels';

export function LayoutPanel({ scan }: { scan: Scan }) {
  const layout = useScanLayout(scan.id, scan.status === 'completed');

  return (
    <section aria-labelledby="aspect" className="section layout-panel">
      <h2 id="aspect">Aspect și afișare</h2>
      <p className="notice notice--info">
        Aici verificăm cum se aranjează pagina pe ecrane de lățimi diferite (de la telefon la
        calculator): elemente suprapuse, tăiate sau ieșite din pagină. Nu sunt verificări de
        accesibilitate și nu au legătură cu legislația. Fiecare semnal e găsit automat: confirmă-l
        privind captura.
      </p>
      {layout.isPending && <Loading label="Se încarcă verificarea aspectului..." />}
      {layout.isError && <ErrorMessage error={layout.error} />}
      {layout.data && <LayoutResult layout={layout.data} />}
    </section>
  );
}

function LayoutResult({ layout }: { layout: ScanLayout }) {
  if (layout.error) {
    return (
      <div className="notice notice--error">
        <p className="notice__title">Verificarea aspectului nu s-a putut face</p>
        <p>{layout.error}</p>
        <p className="muted">Restul scanării a fost salvat normal.</p>
      </div>
    );
  }

  const groups = groupIssues(layout.issues);
  const visible = groups.filter((g) => g.level === 'visible');
  const possible = groups.filter((g) => g.level === 'possible');
  const widest = layout.widths[0];
  const narrowest = layout.widths.at(-1);

  return (
    <>
      <p className="layout-panel__intro">
        Am verificat pagina la {layout.widths.length} lățimi ale ferestrei
        {widest !== undefined && narrowest !== undefined && (
          <>
            , de la {widest} la {narrowest} px
          </>
        )}{' '}
        (în {Math.max(1, Math.round(layout.durationMs / 1000))} s), comparând aranjarea la lățimi
        vecine. Pentru fiecare problemă am căutat apoi, pixel cu pixel, lățimea exactă la care
        începe și cea la care se termină: le poți verifica în modul responsive al browserului.
      </p>
      {layout.partial && (
        <p className="notice notice--info">
          Pagina e foarte mare: verificarea s-a oprit la limita de timp, înainte de cele mai mici
          lățimi. Semnalele de mai jos sunt cele găsite până atunci.
        </p>
      )}

      <ul className="summary-grid">
        <LevelCard level="visible" count={visible.length} />
        <LevelCard level="possible" count={possible.length} />
        <li className="summary-card summary-card--inapplicable">
          <p className="summary-card__label">Breakpoint-uri în CSS</p>
          <p className="summary-card__value">{uniqueBreakpoints(layout)}</p>
          <p className="summary-card__detail">Lățimile la care pagina își schimbă aranjarea.</p>
        </li>
      </ul>

      {groups.length === 0 ? (
        <EmptyState>Nu am găsit defecte de aranjare la lățimile verificate.</EmptyState>
      ) : (
        <ul className="layout-issues">
          {groups.map((group) => (
            <LayoutIssueItem key={group.intervals[0]!.id} group={group} />
          ))}
        </ul>
      )}

      <BreakpointDetails layout={layout} />
    </>
  );
}

function LevelCard({ level, count }: { level: 'visible' | 'possible'; count: number }) {
  return (
    <li
      className={`summary-card ${level === 'visible' ? 'summary-card--violation' : 'summary-card--incomplete'}`}
    >
      <p className="summary-card__label">{LAYOUT_LEVEL_LABELS[level]}</p>
      <p className="summary-card__value">
        {count} <span className="summary-card__unit">{count === 1 ? 'semnal' : 'semnale'}</span>
      </p>
      <p className="summary-card__detail">{LAYOUT_LEVEL_DESCRIPTIONS[level]}</p>
    </li>
  );
}

function uniqueBreakpoints(layout: ScanLayout): number {
  return new Set(layout.breakpoints.map((b) => b.px)).size;
}

/**
 * Aceeasi problema (acelasi tip, acelasi nivel) pe acelasi element: semnalele ei, cate unul pe
 * fiecare interval de latimi, ordonate de la latimea cea mai mica la cea mai mare.
 */
export interface LayoutIssueGroup {
  level: LayoutIssue['level'];
  intervals: LayoutIssue[];
}

/**
 * Grupeaza semnalele dupa amprenta (tip + elemente) si nivel, in ordinea in care vin de la API
 * (sigure intai). Semnalele fara elemente (ex. media queries suprapuse) au amprenta dupa regulile
 * lor, deci raman separate cand regulile difera.
 */
export function groupIssues(issues: LayoutIssue[]): LayoutIssueGroup[] {
  const groups = new Map<string, LayoutIssueGroup>();
  for (const issue of issues) {
    const key = `${issue.level}|${issue.fingerprint}`;
    const group = groups.get(key) ?? { level: issue.level, intervals: [] };
    group.intervals.push(issue);
    groups.set(key, group);
  }
  for (const group of groups.values()) {
    group.intervals.sort((a, b) => (a.widthMin ?? Infinity) - (b.widthMin ?? Infinity));
  }
  return [...groups.values()];
}

/** Intervalul, pe scurt, pentru butoanele de alegere (ex. "600–752 px"). */
function shortRange(issue: LayoutIssue): string {
  const { widthMin: min, widthMax: max } = issue;
  if (min === null || max === null) return 'oricare lățime';
  const about = issue.details.approximate ? 'aprox. ' : '';
  return min === max ? `${about}${min} px` : `${about}${min}–${max} px`;
}

function LayoutIssueItem({ group }: { group: LayoutIssueGroup }) {
  const { intervals } = group;
  // Implicit: primul interval care are captura (altfel primul)
  const [selectedId, setSelectedId] = useState(
    () => (intervals.find((i) => i.image) ?? intervals[0]!).id,
  );
  const issue = intervals.find((i) => i.id === selectedId) ?? intervals[0]!;
  const info = LAYOUT_KIND_INFO[issue.kind];
  const many = intervals.length > 1;
  const range = many
    ? `la ${intervals.length} intervale de lățimi`
    : widthRangeLabel(issue.widthMin, issue.widthMax, issue.details.approximate);
  return (
    <li>
      <details className={`layout-issue layout-issue--${issue.level}`}>
        <summary className="layout-issue__summary">
          <span className={`badge badge--layout-${issue.level}`}>
            {LAYOUT_LEVEL_LABELS[issue.level]}
          </span>
          <span className="layout-issue__title">{info.title}</span>
          {range && <span className="layout-issue__range">{range}</span>}
        </summary>
        <div className="layout-issue__body">
          <p>{info.explanation}</p>
          {many && (
            <fieldset className="filters__group layout-issue__intervals">
              <legend>
                Apare la {intervals.length} intervale de lățimi. Alege unul ca să-i vezi captura:
              </legend>
              <div className="segmented">
                {intervals.map((interval) => (
                  <label key={interval.id} className="segmented__option">
                    <input
                      type="radio"
                      name={`interval-${intervals[0]!.id}`}
                      value={interval.id}
                      checked={interval.id === issue.id}
                      onChange={() => setSelectedId(interval.id)}
                    />
                    <span>
                      {shortRange(interval)}
                      {!interval.image && ' · fără captură'}
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
          )}
          {many && (
            <p className="layout-issue__selected" aria-live="polite">
              Intervalul ales:{' '}
              {widthRangeLabel(issue.widthMin, issue.widthMax, issue.details.approximate) ??
                'la orice lățime'}
              .
            </p>
          )}
          {issue.details.rotation !== undefined && (
            <p className="notice notice--info layout-issue__rotation">
              Apare pe un carusel care se rotește singur, după ce acesta trece la alte carduri (
              {issue.details.rotation === 1
                ? 'la prima rotire'
                : `după ${issue.details.rotation} rotiri`}{' '}
              de la încărcarea paginii). În browser, așteaptă să ajungă la cardurile din captură.
            </p>
          )}
          <IssueFacts issue={issue} />
          {issue.image && <IssueImage issue={issue} />}
          {issue.image && issue.details.capturedAfterRotation !== undefined && (
            <p className="notice notice--info layout-issue__rotation">
              La lățimea problemei, elementul era pe un card al unui carusel aflat atunci în afara
              lui. Am rotit caruselul{' '}
              {issue.details.capturedAfterRotation === 1
                ? 'o dată'
                : `de ${issue.details.capturedAfterRotation} ori`}{' '}
              până a ajuns pe ecran și abia apoi am făcut captura. În browser, așteaptă să ajungă
              caruselul la cardul din captură.
            </p>
          )}
          {!issue.image && issue.details.captureSkipped === 'limit' && (
            <p className="muted layout-issue__no-image">
              Nu am făcut o captură pentru acest semnal: am ajuns la numărul maxim de capturi pe
              pagină. Defectul a fost confirmat pe ecran; verifică-l în modul responsive al
              browserului, la lățimea indicată.
            </p>
          )}
          {!issue.image && issue.details.captureSkipped === 'not-visible' && (
            <p className="muted layout-issue__no-image">
              Nu am putut face o captură: la lățimea problemei, elementul nu se vedea pe ecran (de
              exemplu, un card al unui carusel aflat în afara lui), nici după ce am rotit caruselele
              paginii card cu card. Verifică în modul responsive al browserului, la lățimea
              indicată.
            </p>
          )}
          {many && !issue.image && !issue.details.captureSkipped && (
            <p className="muted layout-issue__no-image">
              Pentru acest interval nu avem o captură. Verifică în modul responsive al browserului,
              la lățimea indicată, sau alege un interval care are captură.
            </p>
          )}
          {issue.elements.length > 0 && (
            <>
              <h3 className="layout-issue__heading">
                {issue.elements.length === 1 ? 'Elementul implicat' : 'Elementele implicate'}
              </h3>
              <ul className="layout-issue__elements">
                {issue.elements.map((element) => (
                  <li key={element.selector}>
                    {element.text && <p className="layout-issue__text">„{element.text}”</p>}
                    <code className="layout-issue__selector">{element.selector}</code>
                    <pre className="element__html">
                      <code>{element.htmlSnippet}</code>
                    </pre>
                  </li>
                ))}
              </ul>
            </>
          )}
          <h3 className="layout-issue__heading">Cum se repară</h3>
          <p>{info.fix}</p>
          <p className="muted layout-issue__source">
            Sursa regulii:{' '}
            <a href={info.source.url} target="_blank" rel="noopener noreferrer">
              {info.source.label}
              <span className="visually-hidden"> (se deschide într-o filă nouă)</span>
            </a>
          </p>
        </div>
      </details>
    </li>
  );
}

/** Masuratorile semnalului, in cuvinte (cu cat iese, cat se suprapun, regulile CSS). */
function IssueFacts({ issue }: { issue: LayoutIssue }) {
  const { details } = issue;
  const facts: string[] = [];
  if (issue.kind === 'derulare-orizontala' && details.pageWidth && details.overflowPx) {
    facts.push(
      `Pagina are ${details.pageWidth} px lățime, cu ${details.overflowPx} px mai mult decât ecranul.`,
    );
  } else if (details.fullyHidden) {
    facts.push(
      'Elementul e ascuns în întregime de containerul lui: nu se vede deloc pe ecran. În captură, chenarul roșu arată doar locul unde ar trebui să fie.',
    );
  } else if (details.overflowPx) {
    facts.push(`Iese cu ${details.overflowPx} px.`);
  }
  if (details.overlap) {
    facts.push(`Se suprapun pe ${details.overlap.width} × ${details.overlap.height} px.`);
  }
  if (details.metaViewport !== undefined) {
    facts.push(`Eticheta găsită: content="${details.metaViewport}".`);
  }
  return (
    <>
      {facts.length > 0 && <p className="layout-issue__facts">{facts.join(' ')}</p>}
      {details.rules && (
        <ul className="layout-issue__rules">
          {details.rules.map((rule) => (
            <li key={rule.text}>
              <code>@media {rule.text}</code>
              {rule.source && <span className="muted url"> — {rule.source}</span>}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/** Captura decupata, cu chenarele elementelor (in procente, ca sa urmeze imaginea micsorata). */
function IssueImage({ issue }: { issue: LayoutIssue }) {
  const image = issue.image!;
  const pct = (value: number, total: number) => `${(value / total) * 100}%`;
  return (
    <figure className="layout-shot">
      <div className="layout-shot__canvas" style={{ maxWidth: image.width }}>
        <img
          src={image.url}
          width={image.width}
          height={image.height}
          alt={`Captura paginii la lățimea de ${image.viewportWidth} px, în jurul elementelor implicate.`}
          className="layout-shot__image"
          loading="lazy"
        />
        {issue.boxes.map((box, i) => (
          <span
            key={i}
            aria-hidden="true"
            className="layout-shot__box"
            style={{
              left: pct(box.x, image.width),
              top: pct(box.y, image.height),
              width: pct(box.width, image.width),
              height: pct(box.height, image.height),
            }}
          />
        ))}
        {issue.details.edgeX !== undefined && (
          <span
            aria-hidden="true"
            className="layout-shot__edge"
            style={{ left: pct(issue.details.edgeX, image.width) }}
          >
            <span className="layout-shot__edge-label">marginea ecranului</span>
          </span>
        )}
      </div>
      <figcaption className="muted">
        Fereastra browserului avea {image.viewportWidth} px lățime.
        {issue.details.edgeX !== undefined &&
          ' Linia punctată arată unde se termină ecranul; ce e în dreapta ei se vede doar derulând.'}
      </figcaption>
    </figure>
  );
}

function BreakpointDetails({ layout }: { layout: ScanLayout }) {
  return (
    <details className="section card scan-details">
      <summary>Breakpoint-urile paginii și eticheta meta viewport</summary>
      <dl className="details-list">
        <dt>Meta viewport</dt>
        <dd>
          {layout.metaViewport === null ? (
            'lipsește'
          ) : (
            <code>{layout.metaViewport || '(goală)'}</code>
          )}
        </dd>
        <dt>Lățimi verificate</dt>
        <dd>{layout.widths.join(', ')} px</dd>
      </dl>
      {layout.breakpoints.length === 0 ? (
        <p>Nu am găsit reguli CSS care să depindă de lățimea ecranului.</p>
      ) : (
        <div className="table-wrapper">
          <table>
            <caption className="visually-hidden">Breakpoint-urile găsite în CSS</caption>
            <thead>
              <tr>
                <th scope="col">Lățime</th>
                <th scope="col">Regula @media</th>
                <th scope="col">Fișierul</th>
              </tr>
            </thead>
            <tbody>
              {layout.breakpoints.map((b) => (
                <tr key={`${b.feature}|${b.px}|${b.text}|${b.source ?? ''}`}>
                  <td>
                    {b.feature} {b.px} px
                  </td>
                  <td>
                    <code>{b.text}</code>
                  </td>
                  <td className="url">{b.source ?? 'în pagină'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="muted">
        Nu există o listă de breakpoint-uri „corecte”: ele trebuie puse acolo unde conținutul are
        nevoie. Le arătăm doar ca informație; semnalele de mai sus arată unde se strică aranjarea.
      </p>
    </details>
  );
}
