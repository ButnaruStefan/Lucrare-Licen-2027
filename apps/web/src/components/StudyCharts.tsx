/**
 * Graficele paginii "Studiu empiric" (`pages/StudyPage.tsx`), desenate cu HTML, CSS si SVG.
 *
 * Fiecare valoare e scrisa si ca text, langa bara ei: graficul nu depinde de culoare sau de
 * mouse, iar cititorul de ecran primeste o lista obisnuita. Barele sunt doar decor (aria-hidden).
 */
import type { ReactNode } from 'react';
import { formatNumber, formatShare } from '../lib/format';

export interface BarItem {
  key: string;
  label: ReactNode;
  /** Textul scris la capatul barei. */
  value: string;
  /** Detaliul de sub nume. */
  detail?: ReactNode;
  /** Segmentele barei, ca parti din `total`. */
  parts: Array<{ tone: string; count: number }>;
}

/** Bare orizontale, una pe rand, toate pe aceeasi scara (de la 0 la `total`). */
export function BarList({ items, total }: { items: BarItem[]; total: number }) {
  return (
    <ul className="study-bars">
      {items.map((item) => (
        <li key={item.key} className="study-bars__row">
          <span className="study-bars__label">{item.label}</span>
          <span className="study-bars__value">{item.value}</span>
          <div className="study-bars__track" aria-hidden="true">
            {item.parts
              .filter((part) => part.count > 0)
              .map((part) => (
                <span
                  key={part.tone}
                  className={`study-fill study-fill--${part.tone}`}
                  style={{ width: `${(part.count / total) * 100}%` }}
                />
              ))}
          </div>
          {item.detail && <div className="study-bars__detail">{item.detail}</div>}
        </li>
      ))}
    </ul>
  );
}

/**
 * Imparte 100 de patratele proportional cu valorile. Rotunjirea simpla poate da 99 sau 101, asa
 * ca patratelele ramase merg la valorile cu cea mai mare parte pierduta la rotunjire.
 */
function outOf100(counts: number[]): number[] {
  const total = counts.reduce((sum, n) => sum + n, 0);
  if (total === 0) return counts.map(() => 0);
  const exact = counts.map((n) => (n / total) * 100);
  const cells = exact.map(Math.floor);
  const missing = 100 - cells.reduce((sum, n) => sum + n, 0);
  exact
    .map((value, i) => ({ i, lost: value - Math.floor(value) }))
    .sort((a, b) => b.lost - a.lost)
    .slice(0, missing)
    .forEach(({ i }) => (cells[i] = (cells[i] ?? 0) + 1));
  return cells;
}

/** O suta de patratele: "daca ar fi 100 de pagini, cate ar fi din fiecare fel?". */
export function WaffleChart({
  parts,
}: {
  parts: Array<{ tone: string; label: string; count: number }>;
}) {
  const cells = outOf100(parts.map((part) => part.count));
  return (
    <>
      <div className="study-waffle" aria-hidden="true">
        {parts.flatMap((part, p) =>
          Array.from({ length: cells[p] ?? 0 }, (_, i) => (
            <span key={`${part.tone}-${i}`} className={`study-fill--${part.tone}`} />
          )),
        )}
      </div>
      <ul className="study-keys">
        {parts.map((part, p) => (
          <li key={part.tone}>
            <span className={`study-key study-fill--${part.tone}`} aria-hidden="true" />
            <span className="study-keys__label">{part.label}</span>
            <span className="study-keys__value">
              <strong>{cells[p]}</strong> din 100
            </span>
          </li>
        ))}
      </ul>
    </>
  );
}

/** Spatiul dintre doua parti ale inelului, in procente din cerc. */
const RING_GAP = 0.8;

/** Un inel impartit in parti; fiecare parte are in legenda valoarea si ce inseamna. */
export function DonutChart({
  parts,
  total,
  center,
}: {
  parts: Array<{ tone: string; label: string; detail: string; count: number }>;
  total: number;
  /** Cifra din mijloc si explicatia ei. */
  center: { value: string; label: string };
}) {
  const shown = parts.filter((part) => part.count > 0);
  return (
    <div className="study-donut">
      <div className="study-donut__figure">
        <svg viewBox="0 0 120 120" aria-hidden="true">
          {shown.map((part, i) => {
            const before = shown.slice(0, i).reduce((sum, p) => sum + p.count, 0);
            const share = (part.count / total) * 100;
            const length = shown.length > 1 ? Math.max(share - RING_GAP, 0.4) : share;
            return (
              <circle
                key={part.tone}
                className={`study-ring--${part.tone}`}
                cx="60"
                cy="60"
                r="50"
                pathLength="100"
                strokeDasharray={`${length} ${100 - length}`}
                strokeDashoffset={-(before / total) * 100}
              />
            );
          })}
        </svg>
        <p className="study-donut__center">
          <strong>{center.value}</strong> <span>{center.label}</span>
        </p>
      </div>
      <ul className="study-keys">
        {shown.map((part) => (
          <li key={part.tone}>
            <span className={`study-key study-fill--${part.tone}`} aria-hidden="true" />
            <span className="study-keys__label">
              {part.label}
              <span className="study-keys__detail">{part.detail}</span>
            </span>
            <strong className="study-keys__value">{formatShare(part.count, total)}</strong>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * Cate o bara pentru fiecare site, fara nume, in ordine crescatoare si colorata dupa grupa.
 * Cititorul de ecran primeste grupele si numarul de site-uri din fiecare.
 */
export function SiteBars({
  values,
  groups,
  unit,
}: {
  values: number[];
  /** Grupele, crescator; `below` = limita de sus, neinclusa. */
  groups: Array<{ tone: string; label: string; below: number }>;
  /** Ce masoara inaltimea barei. */
  unit: string;
}) {
  const sorted = [...values].sort((a, b) => a - b);
  const top = Math.max(2, Math.ceil(Math.max(0, ...sorted) / 2) * 2);
  const ticks = Array.from({ length: top / 2 + 1 }, (_, i) => i * 2);
  const groupOf = (value: number) => groups.findIndex((group) => value < group.below);
  return (
    <>
      <ul className="study-groups">
        {groups.map((group, g) => (
          <li key={group.tone}>
            <span>
              <strong>{sorted.filter((value) => groupOf(value) === g).length}</strong>{' '}
              <span className="muted">din {sorted.length}</span>
            </span>
            <span>
              <span className={`study-key study-fill--${group.tone}`} aria-hidden="true" />{' '}
              {group.label}
            </span>
          </li>
        ))}
      </ul>
      <div className="study-sitebars" aria-hidden="true">
        <p className="study-sitebars__unit">{unit}</p>
        <div className="study-sitebars__plot">
          {ticks.map((tick) => (
            <span
              key={tick}
              className="study-sitebars__tick"
              style={{ bottom: `${(tick / top) * 100}%` }}
            >
              {tick}
            </span>
          ))}
          <div className="study-sitebars__bars">
            {sorted.map((value, i) => (
              <span key={i} className="study-sitebars__slot">
                <span
                  className={`study-sitebars__bar study-fill--${groups[groupOf(value)]?.tone}`}
                  style={{ height: `${(value / top) * 100}%` }}
                >
                  <span className="study-sitebars__tip">{formatNumber(value)} pe pagină</span>
                </span>
              </span>
            ))}
          </div>
        </div>
      </div>
    </>
  );
}
