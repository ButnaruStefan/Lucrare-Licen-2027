/**
 * O optiune a unui selector mare (ca un "slider" intre variante): un buton radio nativ, afisat
 * ca un card cu pictograma, titlu, eticheta optionala si descriere.
 *
 * Folosit de pagina proiectului ("Cate pagini?": o pagina / mai multe) si de pagina unei
 * scanari (ce sectiune vezi: accesibilitate / verificare manuala / aspect). Optiunile aceluiasi
 * selector au acelasi `name` si stau intr-un `fieldset` cu `legend` (clasa `mode-picker`).
 *
 * Accesibilitate: tastatura functioneaza ca la orice grup radio (sagetile schimba optiunea);
 * eticheta radio-ului e doar titlul, iar descrierea e legata prin aria-describedby.
 */
import { useId } from 'react';
import { Icon, type IconName } from './Icon';

export function ModeOption<T extends string>({
  name,
  value,
  current,
  onSelect,
  icon,
  title,
  badge,
  description,
}: {
  /** Numele grupului radio (acelasi pentru toate optiunile unui selector). */
  name: string;
  value: T;
  current: T;
  onSelect: (value: T) => void;
  icon: IconName;
  title: string;
  badge?: string;
  description: string;
}) {
  const id = useId();
  return (
    <div className="mode-option">
      <input
        id={id}
        className="mode-option__input"
        type="radio"
        name={name}
        value={value}
        checked={current === value}
        onChange={() => onSelect(value)}
        aria-describedby={`${id}-descriere`}
      />
      <span className="mode-option__icon">
        <Icon name={icon} />
      </span>
      <span className="mode-option__text">
        <label htmlFor={id} className="mode-option__title">
          {title}
        </label>
        {badge && <span className="mode-option__badge">{badge}</span>}
        <span id={`${id}-descriere`} className="mode-option__description">
          {description}
        </span>
      </span>
      <span className="mode-option__check" aria-hidden="true" />
    </div>
  );
}
