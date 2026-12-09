/**
 * Un rezultat pe regula, afisat ca element expandabil (<details>).
 *
 * Restrans: simbolul gravitatii (pictograma colorata), titlul (in romana, daca exista explicatie),
 * gravitatea, criteriile WCAG si, in dreapta, numarul de elemente. Deschis: un rezumat scurt mereu vizibil ("Pe scurt") si sectiuni pliabile, in ordinea
 * in care le cauta de obicei utilizatorul:
 *   1. Unde apare (elementele afectate)   -> "unde e problema?"
 *   2. Cum repari                          -> "ce fac?" (exemplul e construit din elementul
 *                                             real, la regulile unde se poate)
 *   3. Cum verifici reparatia              -> dupa reparare
 *   4. Trasabilitate normativa             -> WCAG -> EN 301 549 -> OUG 112/2018
 *   5. Detalii tehnice                     -> regula axe, documentatia, textul original
 *
 * Aceeasi regula poate aparea in doua categorii, pentru elemente DIFERITE (ex. color-contrast:
 * unele texte au sigur contrast prea mic, la altele axe-core nu poate masura, de ex. text peste o
 * imagine). In acest caz, rezultatul spune unde mai apare regula si ofera trecerea acolo.
 *
 * Se deschide cate o regula: deschiderea uneia le inchide pe celelalte (`ACCORDION`).
 *
 * Harta problemelor: rezultatul anunta pagina cand e sub mouse, cand are focus si cand e deschis
 * (`onHoverChange`, `onFocusChange`, `onOpenChange`), ca elementele lui sa fie evidentiate pe
 * captura. Numarul regulii (`mapNumber`) apare si pe chenarele din captura.
 *
 * Securitate: fragmentul HTML al paginii scanate e afisat ca TEXT (React il "escapeaza"),
 * niciodata interpretat, deci un site rau intentionat nu poate injecta cod in aplicatia noastra.
 */
import type { Impact, ResultCategory, RuleResult } from '@ro-a11y/shared';
import { ACCORDION, keepOpenedInView } from '../lib/accordion';
import { CATEGORY_LABELS } from '../lib/labels';
import { ImpactBadge } from './Badges';
import { CollapsibleSection } from './CollapsibleSection';
import { Icon, type IconName } from './Icon';
import { elementFixes, HowToFix, HowToVerify } from './RemediationPanel';
import { TraceabilityExplorer, traceSummary } from './TraceabilityExplorer';

function selectorText(cssSelector: unknown): string {
  return Array.isArray(cssSelector) ? cssSelector.join(' → ') : JSON.stringify(cssSelector);
}

/** Aceeasi regula, in alta categorie a aceleiasi scanari (cu alte elemente). */
export interface OtherCategory {
  category: ResultCategory;
  elementCount: number;
}

/**
 * Simbolul din stanga rezultatului: pictograma si tonul de culoare, dupa gravitate (problemele)
 * sau dupa categorie (regulile trecute / care nu se aplica). Sensul e spus si in text (eticheta).
 */
function tokenFor(
  impact: Impact | null,
  category: ResultCategory,
): { icon: IconName; tone: 'error' | 'warn' | 'neutral' | 'ok' } {
  if (category === 'pass') return { icon: 'check', tone: 'ok' };
  if (category === 'inapplicable') return { icon: 'minus', tone: 'neutral' };
  switch (impact) {
    case 'critical':
      return { icon: 'alert', tone: 'error' };
    case 'serious':
      return { icon: 'alert', tone: 'warn' };
    case 'moderate':
      return { icon: 'warning', tone: 'warn' };
    default:
      return { icon: 'info', tone: 'neutral' };
  }
}

function elements(n: number): string {
  return `${n} ${n === 1 ? 'element' : 'elemente'}`;
}

/** Explicatia pentru o regula care apare si in alta categorie. */
function alsoInText(current: ResultCategory, other: OtherCategory): string {
  const where = `„${CATEGORY_LABELS[other.category]}”`;
  if (current === 'incomplete' && other.category === 'violation') {
    return `La aceste elemente, axe-core nu a putut decide singur (de exemplu, text peste o imagine sau un gradient). Pentru încă ${elements(other.elementCount)}, aceeași regulă a găsit probleme sigure: sunt la ${where}.`;
  }
  if (current === 'violation' && other.category === 'incomplete') {
    return `Pentru încă ${elements(other.elementCount)}, axe-core nu a putut decide singur dacă regula e respectată: sunt la ${where}, pentru verificare umană.`;
  }
  return `Aceeași regulă apare și la ${where}, pentru încă ${elements(other.elementCount)}.`;
}

export function RuleResultItem({
  result,
  legalProfileHref,
  otherCategories = [],
  onShowCategory,
  mapNumber,
  onHoverChange,
  onFocusChange,
  onOpenChange,
}: {
  result: RuleResult;
  legalProfileHref?: string;
  /** Alte categorii in care apare aceeasi regula (cu alte elemente). */
  otherCategories?: OtherCategory[];
  /** Trece lista la alta categorie (folosit de butonul „Vezi ...”). */
  onShowCategory?: (category: ResultCategory) => void;
  /** Numarul regulii pe harta problemelor (daca pagina are captura). */
  mapNumber?: number;
  onHoverChange?: (ruleId: string | null) => void;
  onFocusChange?: (ruleId: string | null) => void;
  onOpenChange?: (ruleId: string, open: boolean) => void;
}) {
  const count = result.affectedElements.length;
  const remediation = result.trace.remediation;
  // Titlul si rezumatul in romana vin pentru toate regulile; remedierea completa doar pentru
  // problemele detectate si cazurile nedecise de scanare.
  const titleRo = result.trace.axeRule.titleRo;
  const summaryRo = result.trace.axeRule.summaryRo;
  const token = tokenFor(result.impact, result.category);
  // Exemplul "inainte / dupa" construit din elementul real (la regulile unde se poate)
  const hasPersonalFix =
    remediation !== null &&
    elementFixes(result.axeRuleId, result.affectedElements).some((f) => f !== null);

  return (
    <li
      className="rule"
      onMouseEnter={() => onHoverChange?.(result.id)}
      onMouseLeave={() => onHoverChange?.(null)}
      onFocus={() => onFocusChange?.(result.id)}
      onBlur={(e) => {
        // Focusul a iesit cu totul din aceasta regula (nu doar a trecut la alt element din ea)
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) onFocusChange?.(null);
      }}
    >
      <details
        id={`regula-${result.id}`}
        name={ACCORDION.rules}
        onToggle={(e) => {
          onOpenChange?.(result.id, e.currentTarget.open);
          keepOpenedInView(e);
        }}
      >
        <summary>
          <span className={`rule__token rule__token--${token.tone}`}>
            <Icon name={token.icon} />
            {mapNumber !== undefined && (
              <span className="rule__map-number" aria-hidden="true">
                {mapNumber}
              </span>
            )}
          </span>
          <span className="rule__head">
            <span className="rule__title">{titleRo ?? result.title}</span>
            {titleRo && (
              <span className="rule__title-en" lang="en">
                {result.title}
              </span>
            )}
            <span className="rule__meta">
              <ImpactBadge impact={result.impact} />
              <code className="rule__id">{result.axeRuleId}</code>
              {result.wcagCriteria.map((c) => (
                <span key={c} className="tag">
                  WCAG {c}
                </span>
              ))}
              {result.isBestPractice && <span className="tag tag--muted">Bună practică</span>}
            </span>
            {otherCategories.map((other) => (
              <span key={other.category} className="rule__also">
                Apare și la „{CATEGORY_LABELS[other.category]}”: încă {elements(other.elementCount)}
              </span>
            ))}
          </span>
          {count > 0 && (
            <span className="rule__tally">
              <span className="rule__tally-value">{count}</span>{' '}
              <span className="rule__tally-label">{count === 1 ? 'element' : 'elemente'}</span>
            </span>
          )}
          <span className="rule__chevron" aria-hidden="true" />
        </summary>

        <div className="rule__body">
          <div className="rule__intro">
            {remediation ? (
              <>
                <p>{remediation.whatItMeans}</p>
                <p>
                  <strong>Pe cine afectează:</strong> {remediation.whoIsAffected}
                </p>
              </>
            ) : summaryRo ? (
              <p>{summaryRo}</p>
            ) : (
              <p>
                <span lang="en">{result.description}</span>{' '}
                <span className="muted">(descrierea motorului, în engleză)</span>
              </p>
            )}
            {otherCategories.map((other) => (
              <div key={other.category} className="rule__also-notice">
                <Icon name="split" className="rule__also-icon" />
                <div>
                  <p>{alsoInText(result.category, other)}</p>
                  {onShowCategory && (
                    <p>
                      <button
                        type="button"
                        className="button-link"
                        onClick={() => onShowCategory(other.category)}
                      >
                        Vezi „{CATEGORY_LABELS[other.category]}”
                      </button>
                    </p>
                  )}
                </div>
              </div>
            ))}
            {result.category === 'incomplete' && count > 0 && (
              <p className="muted">
                Motivul pentru care axe-core nu a putut decide e trecut la fiecare element, în „Unde
                apare”.
              </p>
            )}
          </div>

          {count > 0 && (
            <CollapsibleSection
              title="Unde apare: elemente afectate"
              icon="where"
              hint={`${count} ${count === 1 ? 'element' : 'elemente'}`}
            >
              <ol className="element-list">
                {result.affectedElements.map((el) => (
                  <li key={el.id} className="element">
                    <p className="element__label">Selector CSS</p>
                    <code className="element__selector">{selectorText(el.cssSelector)}</code>
                    {el.failureSummary && (
                      <>
                        <p className="element__label">Ce a găsit motorul (în engleză)</p>
                        <pre className="element__summary" lang="en">
                          {el.failureSummary}
                        </pre>
                      </>
                    )}
                    <p className="element__label">Fragment HTML</p>
                    <pre className="element__html">
                      <code>{el.htmlSnippet}</code>
                    </pre>
                  </li>
                ))}
              </ol>
            </CollapsibleSection>
          )}

          {remediation && (
            <>
              <CollapsibleSection
                title="Cum repari"
                icon="wrench"
                hint={`${remediation.howToFix.length} ${remediation.howToFix.length === 1 ? 'pas' : 'pași'} · ${
                  hasPersonalFix ? 'înainte / după pentru elementul tău' : 'exemplu înainte / după'
                }`}
              >
                <HowToFix
                  remediation={remediation}
                  axeRuleId={result.axeRuleId}
                  elements={result.affectedElements}
                />
              </CollapsibleSection>
              <CollapsibleSection
                title="Cum verifici reparația"
                icon="verify"
                hint={`${remediation.howToVerify.length} ${remediation.howToVerify.length === 1 ? 'pas' : 'pași'}`}
              >
                <HowToVerify remediation={remediation} status={result.trace.remediationStatus} />
              </CollapsibleSection>
            </>
          )}

          <CollapsibleSection
            title="Trasabilitate normativă"
            icon="chain"
            hint={traceSummary(result.trace)}
          >
            <TraceabilityExplorer
              trace={result.trace}
              elementCount={count}
              legalProfileHref={legalProfileHref}
            />
          </CollapsibleSection>

          <CollapsibleSection
            title="Detalii tehnice"
            icon="code"
            hint={`axe-core · ${result.axeRuleId}`}
          >
            <dl className="details-list">
              <dt>Regula axe-core</dt>
              <dd>
                <code>{result.axeRuleId}</code>
              </dd>
              <dt>Versiunea motorului</dt>
              <dd>{result.trace.axeRule.engineVersion ?? '—'}</dd>
              <dt>Titlul original</dt>
              <dd lang="en">{result.title}</dd>
              <dt>Descrierea originală</dt>
              <dd lang="en">{result.description}</dd>
              <dt>Etichete</dt>
              <dd>
                <code>{result.axeTags.join(', ')}</code>
              </dd>
              <dt>Documentație</dt>
              <dd>
                <a href={result.docsUrl} target="_blank" rel="noreferrer">
                  Documentația regulii {result.axeRuleId} (Deque, în engleză)
                  <span className="visually-hidden"> (se deschide într-o filă nouă)</span>
                </a>
              </dd>
            </dl>
          </CollapsibleSection>
        </div>
      </details>
    </li>
  );
}
