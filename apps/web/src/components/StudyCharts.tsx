/**
 * Graficele paginii "Studiu empiric" (`pages/StudyPage.tsx`), desenate cu HTML si CSS.
 *
 * Fiecare valoare e scrisa si ca text, langa bara ei: graficul nu depinde de culoare sau de
 * mouse, iar cititorul de ecran primeste o lista obisnuita. Barele sunt doar decor (aria-hidden).
 */
import type { ReactNode } from 'react';
import { formatShare } from '../lib/format';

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
          <div className="study-bars__head">
            <span className="study-bars__label">{item.label}</span>
            <span className="study-bars__value">{item.value}</span>
          </div>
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

/** Coloane verticale (o distributie): valoarea sus, categoria jos. */
export function ColumnChart({
  items,
  total,
  describe,
}: {
  items: Array<{ label: string; count: number }>;
  total: number;
  /** Propozitia citita de cititorul de ecran pentru o coloana. */
  describe: (item: { label: string; count: number }) => string;
}) {
  const highest = Math.max(1, ...items.map((item) => item.count));
  return (
    <ol className="study-columns">
      {items.map((item) => (
        <li key={item.label} className="study-columns__item">
          <span className="visually-hidden">{describe(item)}</span>
          <span className="study-columns__value" aria-hidden="true">
            {formatShare(item.count, total)}
          </span>
          <span className="study-columns__plot" aria-hidden="true">
            <span
              className="study-columns__bar"
              style={{ height: `${(item.count / highest) * 100}%` }}
            />
          </span>
          <span className="study-columns__label" aria-hidden="true">
            {item.label}
          </span>
        </li>
      ))}
    </ol>
  );
}

/** Un intreg impartit in parti, cu legenda care scrie fiecare valoare. */
export function SegmentedBar({
  parts,
  total,
}: {
  parts: Array<{ tone: string; label: string; count: number }>;
  total: number;
}) {
  const shown = parts.filter((part) => part.count > 0);
  return (
    <div>
      <div className="study-segments" aria-hidden="true">
        {shown.map((part) => (
          <span
            key={part.tone}
            className={`study-fill study-fill--${part.tone}`}
            style={{ flexGrow: part.count }}
          />
        ))}
      </div>
      <ul className="study-legend study-legend--stacked">
        {shown.map((part) => (
          <li key={part.tone}>
            <span className={`study-key study-fill--${part.tone}`} aria-hidden="true" />
            <span className="study-legend__label">{part.label}</span>
            <strong>{formatShare(part.count, total)}</strong>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Cate un punct pentru fiecare site, grupate pe intervale de o unitate, fara nume. */
export function DotHistogram({ values }: { values: number[] }) {
  const bins = Array.from({ length: Math.floor(Math.max(0, ...values)) + 1 }, (_, from) => ({
    from,
    count: values.filter((v) => Math.floor(v) === from).length,
  }));
  return (
    <ol className="study-dots">
      {bins.map(({ from, count }) => (
        <li key={from} className="study-dots__bin">
          <span className="visually-hidden">
            {`Media între ${from} și ${from + 1}: ${count} ${count === 1 ? 'universitate' : 'universități'}`}
          </span>
          <span className="study-dots__plot" aria-hidden="true">
            {Array.from({ length: count }, (_, i) => (
              <span key={i} className="study-dots__dot" />
            ))}
          </span>
          <span className="study-dots__label" aria-hidden="true">
            {from}–{from + 1}
          </span>
          <span className="study-dots__count" aria-hidden="true">
            {count}
          </span>
        </li>
      ))}
    </ol>
  );
}
