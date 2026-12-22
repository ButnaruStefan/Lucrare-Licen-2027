/**
 * Pagina "Despre si limitari": ce face platforma si, la fel de important, ce NU poate face.
 * Transparenta asupra limitelor testarii automate e un principiu de baza al proiectului.
 */
import { PageHeading } from '../components/PageHeading';

export function AboutPage() {
  return (
    <>
      <PageHeading title="Despre și limitări" />
      <p className="lead">
        W4A (Web For All) verifică automat accesibilitatea paginilor web, folosind motorul
        open-source axe-core într-un browser real, și, separat, felul în care se aranjează pagina pe
        ecrane de lățimi diferite.
      </p>

      <section aria-labelledby="ce-face" className="section">
        <h2 id="ce-face">Ce face</h2>
        <ul>
          <li>Deschide pagina într-un browser real și rulează regulile automate axe-core.</li>
          <li>
            Leagă fiecare problemă de criteriile WCAG relevante și arată elementele afectate din
            pagină.
          </li>
          <li>
            Separă clar problemele detectate de cazurile pe care motorul nu le poate decide singur
            („nedecise de scanare”).
          </li>
          <li>
            Oferă o fișă de verificare manuală pe fiecare pagină (6 verificări, cu pașii din
            ghidurile W3C), pentru ce scanarea nu poate testa deloc, de exemplu folosirea doar cu
            tastatura.
          </li>
          <li>
            Păstrează configurația și versiunile folosite, ca rezultatele să fie reproductibile.
          </li>
          <li>
            Poate audita mai multe pagini ale unui site: găsește paginile (meniuri, sitemap.xml),
            propune un eșantion variat pe care îl confirmi tu și arată problemele comune, venite din
            șablonul site-ului.
          </li>
          <li>
            Arată problemele direct pe pagină: o captură a paginii scanate, cu un chenar peste
            fiecare element afectat (harta problemelor).
          </li>
          <li>
            Verifică separat aspectul paginii: o deschide la lățimi de la 1400 la 320 px și o
            compară cu ea însăși la lățimi vecine (după metoda ReDeCheck), ca să găsească elemente
            suprapuse, tăiate sau ieșite din pagină. Fiecare semnal are captura lățimii la care
            apare.
          </li>
          <li>
            Arată orientativ, pe baza unui chestionar despre cine administrează site-ul, dacă OUG
            nr. 112/2018 ar putea să se aplice, cu articolele citate exact din textul oficial.
          </li>
        </ul>
      </section>

      <section aria-labelledby="ce-nu-face" className="section">
        <h2 id="ce-nu-face">Ce nu face</h2>
        <ul>
          <li>
            <strong>Nu certifică conformitatea.</strong> Testarea automată găsește doar o parte din
            probleme; zero probleme detectate nu înseamnă conformitate cu WCAG.
          </li>
          <li>
            <strong>Nu dă verdicte juridice.</strong> Rezultatele sunt constatări tehnice, nu
            încălcări ale legii. Profilul juridic se bazează doar pe răspunsurile declarate și
            trebuie confirmat de un specialist. Legea nr. 232/2022 (produse și servicii private) nu
            este evaluată.
          </li>
          <li>
            Nu evaluează sensul conținutului (de exemplu, dacă un text alternativ descrie corect o
            imagine) și nici utilizarea reală cu tastatura sau cu un cititor de ecran.
          </li>
          <li>
            Nu verifică tot site-ul: un audit acoperă cel mult 20 de pagini alese dintre cele găsite
            în pagina de start și în sitemap.xml (nu merge din link în link). Nu verifică paginile
            de după autentificare, documentele (PDF, Word) și serviciile de pe alte site-uri, dar le
            listează.
          </li>
          <li>
            Captura e făcută derulând pagina ecran cu ecran, ca un vizitator. O pagină statică e
            arătată ca o singură imagine; una care se schimbă la derulare e arătată ecran cu ecran,
            pentru că nu are o singură imagine corectă. Contrastul elementelor semnalate e verificat
            din nou când ajung pe ecran (multe site-uri estompează secțiunile până ajungi la ele).
            Panourile care se schimbă în timpul derulării apar în mai multe ecrane, în pași
            diferiți, și sunt verificate în primul ecran în care se văd întregi; dacă sunt atunci la
            jumătatea unei tranziții, contrastul lor poate ieși mai slab decât la final. Elementele
            din cadre încorporate (iframe) și cele ascunse nu sunt marcate, iar paginile foarte
            lungi sunt tăiate la 16 000 de pixeli.
          </li>
          <li>
            <strong>Verificarea aspectului nu ține de WCAG și nici de lege.</strong> Semnalele sunt
            găsite automat: cele marcate „Se vede sigur” sunt defecte clare, iar cele „De confirmat”
            trebuie privite pe captură. Sunt verificate lățimile ferestrei unui browser pe
            calculator, nu telefoane reale, rotirea ecranului sau mărirea textului.
          </li>
          <li>
            Respectă robots.txt: paginile pe care site-ul le interzice programelor automate nu sunt
            propuse; pot fi alese doar de om, iar alegerea apare în raport.
          </li>
        </ul>
      </section>

      <section aria-labelledby="siguranta" className="section">
        <h2 id="siguranta">Siguranță</h2>
        <p>
          Scannerul refuză adresele care duc spre rețele interne, adrese locale sau servicii de
          metadate cloud, inclusiv prin redirecționări. O scanare poate viza doar pagini de pe
          site-ul proiectului.
        </p>
      </section>
    </>
  );
}
