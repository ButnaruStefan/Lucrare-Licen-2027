/**
 * Remedierea in romana pentru o regula, in doua parti afisate in sectiuni separate:
 *   - `HowToFix`: pasii de reparare si exemplul "inainte / dupa";
 *   - `HowToVerify`: cum se verifica reparatia, plus statusul continutului (de revizuit).
 *
 * Exemplul "inainte / dupa": la regulile frecvente (butoane si linkuri fara nume, imagini fara
 * alt, limba paginii, meta viewport, contrast), e construit din elementul REAL afectat
 * (`personalFix` din codul comun): primul element al regulii, plus, la contrast, culorile
 * celorlalte elemente. Textul pe care doar omul il stie e un loc de completat ("Text potrivit"),
 * evidentiat. Altfel ramane exemplul general din catalog, marcat "Exemplu:", ca sa se inteleaga
 * ca nu e reparatia exacta a acestei probleme.
 *
 * Codul din exemple (si fragmentele paginii scanate) e afisat ca text, niciodata interpretat.
 */
import { Fragment } from 'react';
import { personalFix, type ElementFix, type Remediation } from '@ro-a11y/shared';
import { Icon } from './Icon';

/** Un element afectat, cum il primeste remedierea. */
export interface FixTarget {
  cssSelector: unknown;
  htmlSnippet: string;
  failureSummary: string | null;
}

/** Selectorul CSS al elementului (ultimul pas, la iframe-uri si Shadow DOM). */
function cssSelectorOf(cssSelector: unknown): string {
  let value: unknown = cssSelector;
  while (Array.isArray(value)) value = value.at(-1);
  return typeof value === 'string' ? value : '';
}

/** Reparatia fiecarui element (null unde nu se poate construi din element). */
export function elementFixes(axeRuleId: string, elements: FixTarget[]): Array<ElementFix | null> {
  return elements.map((el) =>
    personalFix(axeRuleId, {
      htmlSnippet: el.htmlSnippet,
      failureSummary: el.failureSummary,
      selector: cssSelectorOf(el.cssSelector),
    }),
  );
}

export function HowToFix({
  remediation,
  axeRuleId,
  elements = [],
}: {
  remediation: Remediation;
  axeRuleId?: string;
  elements?: FixTarget[];
}) {
  const fixes = axeRuleId ? elementFixes(axeRuleId, elements) : [];
  const first = fixes.findIndex((f) => f !== null);
  const fix = first >= 0 ? fixes[first]! : null;
  return (
    <>
      <ul>
        {remediation.howToFix.map((step) => (
          <li key={step}>{step}</li>
        ))}
      </ul>
      {fix ? (
        <PersonalExample
          fix={fix}
          selector={cssSelectorOf(elements[first]!.cssSelector)}
          others={fixes.filter((f, i) => i !== first && f !== null) as ElementFix[]}
          total={elements.length}
        />
      ) : (
        <>
          <p className="remediation__example-label">Exemplu:</p>
          <div className="remediation__example">
            <div>
              <p className="element__label">Înainte</p>
              <pre className="code code--before">
                <code>{remediation.example.before}</code>
              </pre>
            </div>
            <div>
              <p className="element__label">După</p>
              <pre className="code code--after">
                <code>{remediation.example.after}</code>
              </pre>
            </div>
          </div>
          {remediation.example.note && <p className="muted">{remediation.example.note}</p>}
        </>
      )}
    </>
  );
}

/** Reparatia construita din elementul real afectat (primul al regulii). */
function PersonalExample({
  fix,
  selector,
  others,
  total,
}: {
  fix: ElementFix;
  selector: string;
  others: ElementFix[];
  total: number;
}) {
  // La contrast, celelalte elemente pot avea alte culori: le aratam o singura data pe fiecare
  const otherColors = [
    ...new Map(
      others.filter((o) => o.contrast && o.key !== fix.key).map((o) => [o.key, o.contrast!]),
    ).values(),
  ];
  return (
    <>
      <p className="remediation__example-label">
        Pentru elementul afectat{total > 1 ? ' (primul din listă)' : ''}
        {selector && (
          <>
            : <code className="remediation__selector">{selector}</code>
          </>
        )}
      </p>
      <div className="remediation__example">
        <div>
          <p className="element__label">Înainte</p>
          <pre className="code code--before">
            <code>{fix.before}</code>
          </pre>
        </div>
        <div>
          <p className="element__label">După</p>
          <pre className="code code--after">
            <code>
              <WithPlaceholders text={fix.after} placeholders={fix.placeholders} />
            </code>
          </pre>
        </div>
      </div>
      <p className="muted">{fix.note}</p>
      {otherColors.length > 0 && (
        <>
          <p className="remediation__others">Alte culori de reparat în această regulă:</p>
          <ul className="remediation__colors">
            {otherColors.map((c) => (
              <li key={`${c.foreground}|${c.background}|${c.expected}`}>
                <Swatch color={c.foreground} /> <code>{c.foreground}</code> pe{' '}
                <code>{c.background}</code> ({c.ratio}:1){' '}
                <Icon name="arrow" className="remediation__arrow" /> <Swatch color={c.fixed} />{' '}
                <code>{c.fixed}</code> ({c.fixedRatio}:1, minimul cerut {c.expected}:1)
              </li>
            ))}
          </ul>
        </>
      )}
      {total > 1 && !fix.contrast && (
        <p className="muted">
          {total - 1 === 1
            ? 'Celălalt element se repară'
            : `Celelalte ${total - 1} elemente se repară`}{' '}
          la fel, fiecare cu textul lui (fragmentele lor sunt în „Unde apare”).
        </p>
      )}
      {total > 1 && fix.contrast && otherColors.length === 0 && (
        <p className="muted">Celelalte elemente au aceleași culori: reparația e aceeași.</p>
      )}
    </>
  );
}

/** Locurile de completat ("Text potrivit") evidentiate in cod; restul ramane text simplu. */
function WithPlaceholders({ text, placeholders }: { text: string; placeholders: string[] }) {
  if (placeholders.length === 0) return <>{text}</>;
  const pattern = new RegExp(
    `(${placeholders.map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`,
  );
  return (
    <>
      {text.split(pattern).map((part, i) =>
        placeholders.includes(part) ? (
          <mark key={i} className="code__placeholder">
            {part}
          </mark>
        ) : (
          <Fragment key={i}>{part}</Fragment>
        ),
      )}
    </>
  );
}

/** Patratelul cu culoarea (doar decor: codul culorii e scris langa el). */
function Swatch({ color }: { color: string }) {
  return <span className="swatch" style={{ background: color }} aria-hidden="true" />;
}

export function HowToVerify({ remediation, status }: { remediation: Remediation; status: string }) {
  return (
    <>
      <ul>
        {remediation.howToVerify.map((step) => (
          <li key={step}>{step}</li>
        ))}
      </ul>
      <p className="muted remediation__status">Conținut {status}.</p>
    </>
  );
}
