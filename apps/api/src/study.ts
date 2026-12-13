/**
 * Comanda studiului empiric: `npm run studiu -- --lista <fisier.json> --stare <fisier.json>`.
 *
 * Auditeaza pe rand site-urile din lista prin serverul W4A pornit local (API + worker), apoi
 * repeta scanarea paginilor cu continut care se schimba singur (vezi `study/study.ts`).
 *
 * Optiuni:
 *   --lista <fisier>     lista de site-uri: [{ "code", "name", "url", "exclude"? }]
 *   --stare <fisier>     unde se salveaza rezultatele; daca exista, studiul continua de acolo
 *   --api <adresa>       serverul W4A (implicit http://localhost:3000)
 *   --pagini <n>         pagini pe site, cu pagina de start (implicit 6)
 *   --repetari <n>       repetari pentru paginile cu continut rotit (implicit 2)
 *
 * Caile relative sunt fata de folderul din care a fost rulata comanda.
 */
import { existsSync } from 'node:fs';
import { readFile, rename, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { createHttpStudyApi } from './study/http-api';
import {
  DEFAULT_STUDY_OPTIONS,
  emptyState,
  parseSiteList,
  runStudy,
  type StudyState,
} from './study/study';

const { values } = parseArgs({
  options: {
    lista: { type: 'string' },
    stare: { type: 'string' },
    api: { type: 'string', default: 'http://localhost:3000' },
    pagini: { type: 'string', default: String(DEFAULT_STUDY_OPTIONS.maxPages) },
    repetari: { type: 'string', default: String(DEFAULT_STUDY_OPTIONS.repeats) },
  },
});

if (!values.lista || !values.stare) {
  console.error('Folosire: npm run studiu -- --lista <fisier.json> --stare <fisier.json>');
  process.exit(1);
}

// npm ruleaza scriptul din apps/api; INIT_CWD e folderul din care a fost data comanda.
const base = process.env.INIT_CWD ?? process.cwd();
const listPath = resolve(base, values.lista);
const statePath = resolve(base, values.stare);

const sites = parseSiteList(await readFile(listPath, 'utf8'));
const state: StudyState = existsSync(statePath)
  ? (JSON.parse(await readFile(statePath, 'utf8')) as StudyState)
  : emptyState();

/** Scrie starea intr-un fisier temporar si il redenumeste: nu ramane niciodata pe jumatate. */
async function save(current: StudyState): Promise<void> {
  await writeFile(`${statePath}.tmp`, JSON.stringify(current, null, 1));
  await rename(`${statePath}.tmp`, statePath);
}

const stamp = () => new Date().toLocaleTimeString('ro-RO');
const { stopped } = await runStudy(
  createHttpStudyApi(values.api),
  sites,
  state,
  {
    ...DEFAULT_STUDY_OPTIONS,
    maxPages: Number(values.pagini),
    repeats: Number(values.repetari),
    sleep: (ms) => new Promise((done) => setTimeout(done, ms)),
    now: () => Date.now(),
    log: (message) => console.log(`[${stamp()}] ${message}`),
  },
  save,
);
await save(state);

const all = Object.values(state.sites);
const count = (status: string) => all.filter((s) => s.status === status).length;
console.log(
  `Gata: ${count('done')} site-uri auditate, ${count('skipped')} sarite, ${count('failed')} esuate; ` +
    `${Object.values(state.repeats).flat().length} repetari.`,
);
if (stopped) process.exitCode = 2;
