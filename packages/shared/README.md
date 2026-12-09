# packages/shared — contracte comune

**Ce e:** codul folosit **si** de API, **si** de frontend: schemele Zod care descriu forma
datelor schimbate intre ele, plus tipurile TypeScript deduse din aceste scheme.

**De ce exista:** daca API-ul trimite `{ status: "ready" }`, frontendul trebuie sa se astepte
exact la asta. Cu o singura definitie comuna, o schimbare facuta doar intr-o parte e semnalata
de TypeScript in cealalta, la compilare, nu in fata utilizatorului.

## Continut

| Cale                   | Rol                                                                                                                 |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `src/index.ts`         | Re-exporta tot; se importa cu `from '@ro-a11y/shared'`                                                              |
| `src/health.ts`        | Forma raspunsurilor `/health` si `/api/v1/health/ready`                                                             |
| `src/errors.ts`        | Formatul standard al erorilor API                                                                                   |
| `src/projects.ts`      | Proiectele: crearea (validarea adresei) si forma raspunsului                                                        |
| `src/scans.ts`         | Scanarile: verificarile alese, configuratia, starea, sumarul, captura paginii, rezultatele pe reguli                |
| `src/layout.ts`        | Aspectul paginii (separat de WCAG): tipurile de semnale, nivelurile, breakpoint-urile, raspunsul API                |
| `src/manual.ts`        | Verificarea manuala: verificarile, rezultatele, ce contine pagina, progresul, validarea unei salvari                |
| `src/audits.ts`        | Auditurile pe mai multe pagini: paginile gasite, alegerea lor, rezultatele pe site                                  |
| `src/page-labels.ts`   | Nume distincte pentru paginile unui site (ex. doua pagini "Iasi" devin "Evenimente › Iasi" si "Voluntariat › Iasi") |
| `src/fix-example.ts`   | Reparatia propusa pe elementul real ("inainte / dupa" din fragmentul HTML; la contrast, culoarea calculata)         |
| `src/traceability.ts`  | Lantul de trasabilitate al unei probleme (WCAG, EN, OUG, aplicabilitate)                                            |
| `src/legal-profile.ts` | Profilul juridic OUG 112/2018: raspunsurile, regula "ce intrebari se pun", evaluarea                                |

Pachetul nu are pas de build: API-ul (prin `tsx`) si frontendul (prin Vite) citesc direct fisierele `.ts`.
