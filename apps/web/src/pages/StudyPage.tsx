/**
 * Pagina "Studiu empiric": rezultatele auditului automat pe site-urile universitatilor de stat.
 *
 * Datele vin din `data/studiu-empiric.json`, scris de `npm run studiu:rezumat` din baza de date;
 * pagina nu cere nimic serverului. Cifrele sunt agregate pe tot segmentul: lista universitatilor
 * e la final, fara rezultate langa nume. Textele cu cifre sunt calculate din date, deci raman
 * corecte dupa o noua generare.
 */
import { studySummarySchema, type Impact } from '@ro-a11y/shared';
import { BarList, ColumnChart, DotHistogram, SegmentedBar } from '../components/StudyCharts';
import { CollapsibleSection } from '../components/CollapsibleSection';
import { PageHeading } from '../components/PageHeading';
import data from '../data/studiu-empiric.json';
import { formatCount, formatNumber, formatShare } from '../lib/format';
import { IMPACT_LABELS } from '../lib/labels';
import { LAYOUT_KIND_INFO } from '../lib/layout-labels';

const study = studySummarySchema.parse(data);

/** Cate reguli apar direct; restul sunt intr-o sectiune pliabila. */
const TOP_RULES = 8;
/** Paginile cu mai multe reguli sunt puse intr-o singura coloana, "7+". */
const LAST_COLUMN = 7;

const day = new Intl.DateTimeFormat('ro-RO', { day: 'numeric', month: 'long', year: 'numeric' });
const pagesText = (count: number) => formatCount(count, 'pagină', 'pagini');
const sitesText = (count: number) => formatCount(count, 'universitate', 'universități');

const WORST_LABELS: Record<Impact | 'none', string> = {
  ...IMPACT_LABELS,
  none: 'Nicio problemă detectată',
};

function rulesPerPageColumns() {
  const small = study.rulesPerPage.filter((r) => r.rules < LAST_COLUMN);
  const large = study.rulesPerPage.filter((r) => r.rules >= LAST_COLUMN);
  return [
    ...small.map((r) => ({ label: String(r.rules), count: r.pages })),
    ...(large.length > 0
      ? [{ label: `${LAST_COLUMN}+`, count: large.reduce((sum, r) => sum + r.pages, 0) }]
      : []),
  ];
}

function ruleItems(rules: typeof study.rules) {
  return rules.map((rule) => ({
    key: rule.id,
    label: rule.title,
    value: formatShare(rule.pages, study.pages),
    parts: [{ tone: 'accent', count: rule.pages }],
    detail: (
      <>
        WCAG {rule.criteria.join(', ')} · {pagesText(rule.pages)} · {rule.sites} din{' '}
        {sitesText(study.sites.length)}
      </>
    ),
  }));
}

export function StudyPage() {
  const averages = study.siteAverages.map((s) => s.average);
  const [topRule, secondRule] = study.rules;
  const official = study.sites.length + study.excluded.length;

  return (
    <>
      <PageHeading title="Studiu empiric" />
      <p className="lead">
        Cât de accesibile sunt site-urile universităților de stat din România? Am verificat automat{' '}
        {pagesText(study.pages)} de pe site-urile a {sitesText(study.sites.length)}.
      </p>

      {!study.complete && (
        <div className="notice notice--info">
          <p className="notice__title">Cifre provizorii</p>
          <p>Scanările studiului nu s-au încheiat încă. Valorile se pot schimba puțin.</p>
        </div>
      )}

      <section className="study-hero" aria-labelledby="rezultat-principal">
        <h2 id="rezultat-principal" className="visually-hidden">
          Rezultatul principal
        </h2>
        <p className="study-hero__main">
          <span className="study-hero__number">
            {formatShare(study.pagesWithWcag, study.pages)}
          </span>
          <span className="study-hero__text">
            dintre paginile verificate au cel puțin o problemă de accesibilitate detectată automat.
          </span>
        </p>
        <dl className="study-hero__facts">
          <div>
            <dt>reguli cu probleme pe pagina tipică (mediana)</dt>
            <dd>{formatNumber(study.medianRulesPerPage)}</dd>
          </div>
          <div>
            <dt>elemente afectate, în total</dt>
            <dd>{formatNumber(study.affectedElements)}</dd>
          </div>
          <div>
            <dt>universități cu aceeași problemă pe toate paginile scanate</dt>
            <dd>
              {study.sitesWithSharedProblem} din {study.sites.length}
            </dd>
          </div>
        </dl>
      </section>

      <section aria-labelledby="probleme-frecvente" className="section">
        <h2 id="probleme-frecvente">Cele mai frecvente probleme</h2>
        {topRule && secondRule && (
          <p className="study-intro">
            Regula care pică cel mai des e „{topRule.title}”: pe{' '}
            {formatShare(topRule.pages, study.pages)} dintre pagini, cel puțin un element nu o
            respectă. Urmează „{secondRule.title}”, cu {formatShare(secondRule.pages, study.pages)}.
            Bara arată cât la sută din pagini au problema.
          </p>
        )}
        <div className="card">
          <BarList items={ruleItems(study.rules.slice(0, TOP_RULES))} total={study.pages} />
        </div>
        {study.rules.length > TOP_RULES && (
          <CollapsibleSection
            title="Celelalte reguli cu probleme"
            hint={formatCount(study.rules.length - TOP_RULES, 'regulă', 'reguli')}
          >
            <BarList items={ruleItems(study.rules.slice(TOP_RULES))} total={study.pages} />
          </CollapsibleSection>
        )}
      </section>

      <div className="study-pair">
        <section aria-labelledby="reguli-pe-pagina" className="card">
          <h2 id="reguli-pe-pagina">Câte reguli au probleme pe o pagină</h2>
          <ColumnChart
            items={rulesPerPageColumns()}
            total={study.pages}
            describe={(item) =>
              `${item.label === '1' ? '1 regulă' : `${item.label} reguli`}: ${pagesText(item.count)}, ${formatShare(item.count, study.pages)}`
            }
          />
          <p className="study-caption">
            Pe orizontală: câte reguli WCAG diferite au probleme. Deasupra: partea din pagini.
          </p>
        </section>

        <section aria-labelledby="gravitate" className="card">
          <h2 id="gravitate">Cea mai gravă problemă de pe pagină</h2>
          <SegmentedBar
            total={study.pages}
            parts={study.worstImpact.map(({ impact, pages }) => ({
              tone: impact ?? 'none',
              label: WORST_LABELS[impact ?? 'none'],
              count: pages,
            }))}
          />
          <p className="study-caption">
            Gravitatea e cea dată de motorul axe-core. Arată cât de mult încurcă problema un
            utilizator, nu un risc juridic.
          </p>
        </section>
      </div>

      <section aria-labelledby="diferente" className="section">
        <h2 id="diferente">Diferențele dintre universități</h2>
        <p className="study-intro">
          Fiecare punct e o universitate, așezată după media regulilor cu probleme pe pagină. Cea
          mai mică medie e {formatNumber(Math.min(...averages))}, cea mai mare{' '}
          {formatNumber(Math.max(...averages))}.
        </p>
        <div className="card">
          <DotHistogram values={averages} />
          <p className="study-caption">
            Pe orizontală: media regulilor WCAG cu probleme pe pagină. Dedesubt: câte universități
            sunt în interval. Punctele nu au nume: studiul descrie întregul grup, nu face un
            clasament.
          </p>
        </div>
      </section>

      <section aria-labelledby="aspect" className="section">
        <h2 id="aspect">Aspectul pe ecrane de mărimi diferite</h2>
        <p className="study-intro">
          Separat de accesibilitate, fiecare pagină a fost îngustată treptat, ca pe telefon. Pe{' '}
          {formatShare(study.layout.pagesWithVisible, study.layout.pages)} dintre pagini apare cel
          puțin un defect care se vede sigur.
        </p>
        <div className="card">
          <ul className="study-legend">
            <li>
              <span className="study-key study-fill--accent" aria-hidden="true" />
              Se vede sigur
            </li>
            <li>
              <span className="study-key study-fill--soft" aria-hidden="true" />
              Doar de confirmat de un om
            </li>
          </ul>
          <BarList
            total={study.layout.pages}
            items={study.layout.kinds.map((kind) => ({
              key: kind.kind,
              label: LAYOUT_KIND_INFO[kind.kind].title,
              value: formatShare(kind.visible + kind.possible, study.layout.pages),
              parts: [
                { tone: 'accent', count: kind.visible },
                { tone: 'soft', count: kind.possible },
              ],
              detail: `se vede sigur: ${pagesText(kind.visible)} · de confirmat: ${pagesText(kind.possible)}`,
            }))}
          />
        </div>
      </section>

      <section aria-labelledby="incredere" className="section">
        <h2 id="incredere">Cât spun și cât nu spun cifrele</h2>
        <ul className="study-limits">
          <li>
            <strong>Nu sunt verdicte de conformitate.</strong> Testarea automată găsește doar o
            parte din probleme. O pagină fără probleme detectate poate avea totuși obstacole.
          </li>
          <li>
            <strong>Multe cazuri rămân pentru om.</strong> Pe{' '}
            {formatShare(study.pagesWithUndecided, study.pages)} dintre pagini există cel puțin o
            regulă pe care motorul nu a putut-o decide singur. Aceste cazuri nu sunt numărate ca
            probleme.
          </li>
          {study.stability.pages > 0 && (
            <li>
              <strong>Rezultatele se repetă.</strong> {pagesText(study.stability.pages)} cu conținut
              care se schimbă singur (de exemplu, un carusel) au fost scanate de trei ori. La{' '}
              {formatShare(study.stability.sameRules, study.stability.pages)} dintre ele au ieșit de
              fiecare dată aceleași reguli cu probleme.
            </li>
          )}
          <li>
            <strong>E o fotografie în timp.</strong> Site-urile se schimbă, iar un eșantion de cel
            mult 20 de pagini nu acoperă un site întreg.
          </li>
        </ul>
      </section>

      <section aria-labelledby="metoda" className="section">
        <h2 id="metoda">Cum a fost făcut</h2>
        <ol className="study-method">
          <li>
            <strong>Segmentul.</strong> Toate cele {official} de universități de stat civile din
            lista Ministerului Educației. {sitesText(study.sites.length)} au intrat în studiu;{' '}
            {study.excluded.length} nu au putut fi deschise de scaner.
          </li>
          <li>
            <strong>Paginile.</strong> Cel mult 20 pe site: pagina de start, pagini esențiale, câte
            una din secțiunile meniului și câteva la întâmplare. Regulile din robots.txt și pauzele
            cerute de site-uri au fost respectate.
          </li>
          <li>
            <strong>Verificarea.</strong> Fiecare pagină a fost deschisă în Chrome și testată cu
            axe-core {study.engineVersions.join(', ')}, pe regulile WCAG 2.2, nivelurile A și AA.
            Recomandările de bună practică nu sunt numărate aici.
          </li>
          <li>
            <strong>Perioada.</strong>{' '}
            {day.formatRange(new Date(study.scannedFrom), new Date(study.scannedTo))}.
          </li>
        </ol>
      </section>

      <section aria-labelledby="universitati" className="section">
        <h2 id="universitati">Universitățile incluse</h2>
        <CollapsibleSection title="Lista completă" hint={sitesText(study.sites.length)}>
          <ul className="study-sites">
            {study.sites.map((site) => (
              <li key={site.url}>
                <a href={site.url}>{site.name}</a>{' '}
                <span className="muted">({pagesText(site.pages)})</span>
              </li>
            ))}
          </ul>
          <p className="study-caption">
            Neincluse: {study.excluded.map((site) => site.name).join('; ')}.
          </p>
        </CollapsibleSection>
      </section>
    </>
  );
}
