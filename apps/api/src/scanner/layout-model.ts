/**
 * Scripturile rulate IN pagina pentru verificarea aspectului (le foloseste `layout-audit.ts`):
 *
 *   - MEASURE_SCRIPT:   "modelul de aranjare" al paginii la latimea curenta a ferestrei: pentru
 *                       fiecare element vizibil cu continut (text, imagine, control), caseta
 *                       continutului, partea lui vizibila, containerul care il taie, daca e fix
 *                       pe ecran etc. (tipurile in `layout-rules.ts`);
 *   - MEASURE_IDS_SCRIPT: la fel, dar doar pentru cateva elemente (cautarea capetelor exacte);
 *   - TIMERS_*_SCRIPT, SETTLE_SCRIPT: dupa schimbarea latimii, asteapta ca pagina sa se
 *                       rearanjeze, doar cat e nevoie (urmareste timerele scurte ale paginii);
 *                       tin pagina pe loc cat dureaza verificarea (caruselele nu se rotesc);
 *   - REVEAL_SCRIPT:    aduce un element pe ecran si asteapta efectele de aparitie la derulare;
 *   - VISIBILITY_SCRIPT: ascunde sau readuce temporar elemente (verificarea vizuala);
 *   - DESCRIBE_SCRIPT:  pentru elementele dintr-un semnal: selectorul CSS, fragmentul HTML, textul
 *                       si pozitia lor (pentru captura);
 *   - META_VIEWPORT_SCRIPT: continutul etichetei <meta name="viewport"> (null = lipseste).
 *
 * Elementele primesc un numar tinut minte in pagina (acelasi la toate latimile), ca masuratorile
 * de la latimi diferite sa poata fi comparate. DOM-ul paginii nu primeste atribute noi. Schimbari
 * temporare, puse la loc: setTimeout / setInterval (timerele lungi amanate), animatiile infinite
 * (pe pauza) si, la verificarea vizuala, `visibility` pe elementele unui semnal.
 * Scripturile sunt texte (nu functii TypeScript), ca sa ruleze exact asa in browser.
 */
import { LAYOUT_MAX_ELEMENTS } from '@ro-a11y/shared';

/** Cate elemente cu continut masuram, cel mult (vezi LAYOUT_MAX_ELEMENTS, in codul comun). */
export const MAX_ELEMENTS = LAYOUT_MAX_ELEMENTS;

/**
 * Timerele paginii pe care le asteptam dupa schimbarea latimii: cele programate cu o intarziere
 * de cel mult atat (alegere proprie). Scripturile care reactioneaza la redimensionare isi amana
 * de obicei lucrul cu 100-250 ms ("debounce"; pe primaria-iasi.ro: 200 ms), ca sa nu refaca
 * pagina la fiecare pixel; timerele mai lungi sunt de obicei altceva (pe primaria-iasi.ro: un
 * widget extern la 500 ms, caruselul care se deruleaza singur la ~5 s).
 */
export const MAX_TRACKED_DELAY_MS = 300;
/** Cat asteptam, cel mult, ca pagina sa se linisteasca dupa o redimensionare (alegere proprie). */
export const MAX_SETTLE_MS = 1000;
/**
 * Cat asteptam cand pagina reactioneaza la redimensionare, dar nu i-am vazut niciun timer (ex.
 * un script care si-a pastrat functia setTimeout originala): asteptarea fixa de dinainte.
 */
export const FALLBACK_SETTLE_MS = 150;

/**
 * Timerele de cel putin atat le amanam cat dureaza verificarea aspectului (alegere proprie): asa
 * se programeaza derularea automata a caruselelor (pe primaria-iasi.ro, la ~5 s). Altfel
 * caruselul se roteste intre masurare si captura, iar cardul masurat nu se mai vede.
 */
export const FREEZE_MIN_DELAY_MS = 1000;
/**
 * Cat asteptam dupa ce aducem un element pe ecran, pentru efectele de aparitie la derulare
 * (aceeasi valoare ca la captura hartii problemelor, D-084).
 */
export const REVEAL_SETTLE_MS = 300;

/** Numarul elementelor, tinut minte in pagina (functia comuna a scripturilor de mai jos). */
const ID_HELPERS = `
  const state = window.__w4aLayout || (window.__w4aLayout = { ids: new WeakMap(), els: new Map(), next: 1 });
  const idOf = (el) => {
    let id = state.ids.get(el);
    if (!id) {
      id = state.next++;
      state.ids.set(el, id);
      state.els.set(id, el);
    }
    return id;
  };
  const sx = window.scrollX;
  const sy = window.scrollY;
  const R = (r) => [Math.round(r.left + sx), Math.round(r.top + sy), Math.round(r.width), Math.round(r.height)];
  const MEDIA = new Set(["IMG", "SVG", "VIDEO", "CANVAS", "IFRAME", "OBJECT", "EMBED"]);
  const CONTROL = new Set(["INPUT", "SELECT", "TEXTAREA", "BUTTON"]);
  // Randurile de text scrise direct in element (nu in copii), in coordonatele paginii
  const textRects = (el) => {
    const rects = [];
    for (const node of el.childNodes) {
      if (node.nodeType !== 3 || !node.data.trim()) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const r of range.getClientRects()) if (r.width >= 3 && r.height >= 3) rects.push(R(r));
      if (rects.length >= 12) break;
    }
    return rects;
  };
`;

/**
 * Masurarea unui element, comuna celor doua scripturi de mai jos. `step(el, ctx)` primeste
 * contextul mostenit de la stramosi (ce il taie, daca e fix, opacitatea etc.) si intoarce
 * `{ entry, next }`: masurarea elementului (null = fara continut vizibil) si contextul pentru
 * copiii lui (null = nu intram in el). null = elementul nu se afiseaza deloc.
 */
const MEASURE_HELPERS = `
  const root = document.documentElement;
  const body = document.body;
  const clipsAxis = (value) => value === "hidden" || value === "clip";
  const rootStyle = getComputedStyle(root);
  const bodyStyle = body ? getComputedStyle(body) : null;
  const rootClipsX = clipsAxis(rootStyle.overflowX) ||
    (rootStyle.overflowX === "visible" && !!bodyStyle && clipsAxis(bodyStyle.overflowX));
  const inter = (a, b) => {
    const x = Math.max(a[0], b[0]);
    const y = Math.max(a[1], b[1]);
    const right = Math.min(a[0] + a[2], b[0] + b[2]);
    const bottom = Math.min(a[1] + a[3], b[1] + b[3]);
    return right > x && bottom > y ? [x, y, right - x, bottom - y] : null;
  };
  // Transparenta culorii textului: "rgba(0, 0, 0, 0.1)" -> 0.1; "rgb(...)" -> 1
  const colorAlpha = (color) => {
    const m = /rgba?\\(([^)]+)\\)/.exec(color);
    if (!m) return 1;
    const parts = m[1].split(/[\\s,/]+/).filter(Boolean);
    return parts.length >= 4 ? parseFloat(parts[3]) : 1;
  };
  const INTERACTIVE = "a[href],button,input,select,textarea,summary,[role=button],[role=link]";
  const SKIP = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "BR", "WBR", "OPTION", "OPTGROUP", "DATALIST"]);
  const vw = root.clientWidth;
  const ROOT_CTX = {
    parent: null, fixed: false, ellipsis: false, opacityZero: false, opacity: 1,
    clips: [], clip: null, inScroller: false, wide: false, clipAncestors: [],
    layer: null, cb: false,
  };
  // Un stramos cu transform, filter, perspective sau contain devine "cutia" elementelor fixe din
  // el (MDN, position: fixed): acestea nu mai stau pe ecran, ci in el. Nu le tratam ca straturi.
  const holdsFixed = (s) => s.transform !== "none" || s.filter !== "none" ||
    s.perspective !== "none" || /paint|layout|strict|content/.test(s.contain) ||
    /transform|filter|perspective/.test(s.willChange) ||
    (!!s.backdropFilter && s.backdropFilter !== "none");
  // Caseta trece de marginea din stanga sau din dreapta a containerului care taie
  const crossesX = (b, clipBox) => b[0] < clipBox[0] - 3 || b[0] + b[2] > clipBox[0] + clipBox[2] + 3;
  // Elementele care ies din fereastra spre dreapta (completat de step, folosit de MEASURE_SCRIPT)
  const overflowing = [];

  function step(el, ctx) {
    const tag = el.tagName.toUpperCase();
    if (SKIP.has(tag)) return null;
    const s = getComputedStyle(el);
    if (s.display === "none") return null;
    // Un element fix pe ecran (banner, fereastra, meniu fix) incepe un strat: containerele din
    // afara lui nu il taie (e asezat fata de ecran), deci taierile mostenite nu mai conteaza
    if (s.position === "fixed" && !ctx.cb && el !== root && el !== body) {
      ctx = { ...ctx, clips: [], clip: null, clipAncestors: [], inScroller: false, layer: idOf(el) };
    }
    const opacityZero = ctx.opacityZero || Number(s.opacity) === 0;
    // Opacitatea efectiva (a elementului si a stramosilor), pentru textul abia vizibil
    const opacity = ctx.opacity * Number(s.opacity);
    const hidden = s.visibility !== "visible" || opacityZero;
    const fixed = ctx.fixed || s.position === "fixed" || s.position === "sticky";
    const lineClamp = s.webkitLineClamp;
    const ellipsis = ctx.ellipsis || s.textOverflow === "ellipsis" ||
      (!!lineClamp && lineClamp !== "none");
    const box = R(el.getBoundingClientRect());
    const isMedia = MEDIA.has(tag);
    // Iese din fereastra spre dreapta (si nu e taiat de un container): cauza derularii
    let wide = ctx.wide;
    if (!wide && !fixed && !ctx.inScroller && box[2] > 0 && box[3] > 0) {
      let seen = box;
      for (const c of ctx.clips) seen = seen && inter(seen, c);
      if (seen && seen[0] + seen[2] > vw + 3) {
        overflowing.push({ id: idOf(el), right: seen[0] + seen[2] });
        wide = true;
      }
    }
    const isControl = CONTROL.has(tag) && !(tag === "INPUT" && el.type === "hidden");

    // Un element care isi taie singur continutul (overflow: hidden) e containerul propriului text
    let ownClips = ctx.clips;
    let ownClip = ctx.clip;
    if (el !== root && el !== body && (s.overflowX !== "visible" || s.overflowY !== "visible")) {
      const bl = parseFloat(s.borderLeftWidth) || 0;
      const br = parseFloat(s.borderRightWidth) || 0;
      const bt = parseFloat(s.borderTopWidth) || 0;
      const bb = parseFloat(s.borderBottomWidth) || 0;
      const inner = [box[0] + bl, box[1] + bt, box[2] - bl - br, box[3] - bt - bb];
      const FAR = 1e7;
      const axisBox = (cx, cy) => [
        cx ? inner[0] : -FAR, cy ? inner[1] : -FAR, cx ? inner[2] : 2 * FAR, cy ? inner[3] : 2 * FAR,
      ];
      // Vizibil: taiat de orice container cu overflow (si de cele cu derulare proprie)
      ownClips = ctx.clips.concat([axisBox(s.overflowX !== "visible", s.overflowY !== "visible")]);
      // Pierdut: doar ce taie overflow hidden / clip (in rest, continutul se poate derula)
      if (clipsAxis(s.overflowX) || clipsAxis(s.overflowY)) {
        ownClip = { id: idOf(el), box: axisBox(clipsAxis(s.overflowX), clipsAxis(s.overflowY)) };
      }
    }

    let kind = null;
    let rects = [];
    if (!hidden) {
      if (isMedia || isControl) {
        kind = isMedia ? "media" : "control";
        rects = box[2] >= 3 && box[3] >= 3 ? [box] : [];
      } else {
        rects = textRects(el);
        kind = "text";
      }
    }
    let parent = ctx.parent;
    let entry = null;
    // Imaginile si controalele sunt taiate doar de stramosi; textul, si de elementul lui
    const myClips = kind === "text" ? ownClips : ctx.clips;
    const myClip = kind === "text" ? ownClip : ctx.clip;
    if (kind && rects.length > 0) {
      let visible = rects;
      for (const c of myClips) visible = visible.map((r) => inter(r, c)).filter(Boolean);
      const id = idOf(el);
      const alpha = kind === "text" ? colorAlpha(s.color) : 1;
      // Stramosii dintre element si containerul care il taie (doar cand nu se taie singur)
      const carriers = myClip === ctx.clip ? ctx.clipAncestors : [];
      entry = {
        id,
        parent: ctx.parent,
        kind,
        interactive: el.matches(INTERACTIVE),
        fixed,
        layer: ctx.layer,
        ellipsis,
        faint: opacity * alpha < 0.35,
        inScroller: ctx.inScroller,
        rects,
        visible,
        clip: myClip,
        carriedX: !!myClip && carriers.some((b) => crossesX(b, myClip.box)),
      };
      parent = id;
    }
    // Nu intram in imagini (svg), iframe-uri si controale (butonul are deja caseta lui)
    if (isMedia || isControl) return { entry, next: null };

    // Copiii sunt taiati de acest element (daca are overflow), ca si de stramosii lui
    const inScroller = ctx.inScroller ||
      (el !== root && el !== body && (s.overflowX === "auto" || s.overflowX === "scroll"));
    // Copiii unui container nou care taie pornesc fara stramosi; altfel se adauga acest element
    const clipAncestors = ownClip !== ctx.clip ? [] : ctx.clipAncestors.concat([box]);
    return {
      entry,
      next: {
        parent, fixed, ellipsis, opacityZero, opacity, clips: ownClips, clip: ownClip, inScroller, wide,
        clipAncestors, layer: ctx.layer, cb: ctx.cb || holdsFixed(s),
      },
    };
  }

  const scroller = document.scrollingElement || root;
  const pageInfo = () => ({
    viewportWidth: vw, viewportHeight: root.clientHeight, scrollX: sx, scrollY: sy,
    scrollWidth: scroller.scrollWidth, rootClipsX,
  });
`;

/**
 * Gasirea unui element dupa numarul lui, cu rezerve (`fallback`: selectorul si textul lui,
 * calculate mai devreme). Unele scripturi refac elemente la schimbarea latimii (pe
 * primaria-iasi.ro, caruselul Owl inlocuieste cardurile cu altele identice si tine copii ale lor),
 * iar caruselele se rotesc: elementul vechi dispare sau nu se mai vede. Atunci il cautam pe cel
 * nou: intai dupa selector, daca are acelasi text si acelasi context; altfel, dintre elementele de
 * acelasi tip cu acelasi text si context, pe cel care se vede cel mai mult in latimea ferestrei.
 * Contextul (textul cardului din jur) conteaza: pe primaria-iasi.ro, eticheta "Iasi Today" e pe
 * fiecare card, iar fara el am fi masurat eticheta altui card. Foloseste ID_HELPERS.
 */
const RESOLVE_HELPERS = `
  const norm = (t) => (t || "").trim().replace(/\\s+/g, " ").slice(0, 120);
  const textOf = (n) => norm(n.innerText || n.getAttribute("alt") || n.getAttribute("aria-label") ||
    n.getAttribute("title") || n.value || "");
  // Cat din element se vede pe orizontala, in latimea ferestrei (px patrati); pe verticala
  // conteaza doar sa aiba inaltime (captura e a intregii pagini, deci si sub ecran se vede)
  const shownArea = (n) => {
    const r = n.getBoundingClientRect();
    const w = Math.min(r.right, document.documentElement.clientWidth) - Math.max(r.left, 0);
    return Math.max(0, w) * Math.max(0, r.height);
  };
  // Contextul: textul celui mai apropiat stramos care contine mai mult decat elementul (ex. pentru
  // eticheta "Iasi Today", cardul ei, cu titlul). Deosebeste elementele cu acelasi text din
  // carduri diferite; copiile aceluiasi card (ale unui carusel) au acelasi context.
  const contextOf = (n) => {
    const own = textOf(n);
    for (let a = n.parentElement; a && a !== document.body; a = a.parentElement) {
      const text = textOf(a);
      if (text !== own) return text;
    }
    return "";
  };
  const matches = (n, fallback) =>
    (!fallback.text || textOf(n) === fallback.text) &&
    (fallback.context === undefined || contextOf(n) === fallback.context);
  const replacement = (fallback) => {
    let bySelector = null;
    try {
      bySelector = document.querySelector(fallback.selector);
    } catch (e) {
      bySelector = null;
    }
    if (bySelector && matches(bySelector, fallback) && shownArea(bySelector) > 0) {
      return bySelector;
    }
    if (!fallback.text) return bySelector && shownArea(bySelector) > 0 ? bySelector : null;
    const tag = fallback.selector.split(">").pop().trim().split(/[:.#\\[]/)[0] || "*";
    let best = null;
    let bestArea = 0;
    for (const n of document.querySelectorAll(tag)) {
      if (!matches(n, fallback)) continue;
      const area = shownArea(n);
      if (area > bestArea) {
        best = n;
        bestArea = area;
      }
    }
    return best;
  };
  // Elementul cu numarul dat sau, daca a disparut ori nu se mai vede, o copie vizibila
  const resolve = (id, fallback) => {
    let el = state.els.get(id);
    if (fallback && (!el || !el.isConnected || shownArea(el) === 0)) {
      const copy = replacement(fallback);
      if (copy) el = copy;
    }
    return el && el.isConnected ? el : null;
  };
`;

/** Toata pagina, la latimea curenta (cel mult `maxElements` elemente cu continut). */
export const MEASURE_SCRIPT = `(maxElements) => {
  ${ID_HELPERS}
  ${MEASURE_HELPERS}
  const out = [];
  let truncated = false;
  function walk(el, ctx) {
    if (out.length >= maxElements) {
      truncated = true;
      return;
    }
    const result = step(el, ctx);
    if (!result) return;
    if (result.entry) out.push(result.entry);
    if (!result.next) return;
    for (const child of el.children) walk(child, result.next);
    if (el.shadowRoot) for (const child of el.shadowRoot.children) walk(child, result.next);
  }
  if (body) walk(body, ROOT_CTX);
  return {
    ...pageInfo(),
    elements: out,
    overflowing: overflowing.sort((a, b) => b.right - a.right).slice(0, 10).map((o) => o.id),
    truncated,
  };
}`;

/**
 * Doar elementele cu numerele date (cele dintr-un semnal), la latimea curenta: pentru cautarea
 * capetelor exacte ale unui interval, unde masurarea intregii pagini ar fi prea lenta. Fiecare
 * element e masurat exact ca in MEASURE_SCRIPT, parcurgand doar drumul de la <body> la el
 * (contextul mostenit de la stramosi). Un element care nu se vede lipseste din raspuns.
 * `fallbacks` (optional): selectorul si textul fiecaruia, pentru elementele refacute de pagina
 * (vezi RESOLVE_HELPERS); copia gasita e raportata cu numarul elementului cerut.
 */
export const MEASURE_IDS_SCRIPT = `(ids, fallbacks) => {
  ${ID_HELPERS}
  ${MEASURE_HELPERS}
  ${RESOLVE_HELPERS}
  const out = [];
  for (const [i, id] of ids.entries()) {
    const el = resolve(id, fallbacks && fallbacks[i]);
    if (!el || !body) continue;
    const chain = [];
    let n = el;
    while (n && n !== body) {
      chain.unshift(n);
      n = n.parentElement || (n.parentNode && n.parentNode.host) || null;
    }
    if (n !== body) continue;
    chain.unshift(body);
    let ctx = ROOT_CTX;
    for (const node of chain) {
      const result = step(node, ctx);
      if (!result) break;
      if (node === el) {
        // O copie gasita dupa rezerve pastreaza numarul elementului cerut
        if (result.entry) out.push({ ...result.entry, id });
        break;
      }
      if (!result.next) break;
      ctx = result.next;
    }
  }
  return { ...pageInfo(), elements: out, overflowing: [], truncated: false };
}`;

/**
 * Urmarirea timerelor paginii. Pusa inainte de incarcarea paginii (`addInitScript`, in
 * `page-scan.ts`), ca sa vada si timerele pornite de pagina la incarcare (ex. rotirea unui
 * carusel, cu setInterval); daca lipseste, auditul o instaleaza el, mai tarziu. Inlocuieste
 * functiile de timer cu variante care:
 *   - tin minte timerele scurte (<= MAX_TRACKED_DELAY_MS) programate imediat dupa o
 *     redimensionare (de scripturile care reactioneaza la ea), pana cand ruleaza;
 *   - tin minte timerele lungi (>= FREEZE_MIN_DELAY_MS) inca active, ca TIMERS_FREEZE_SCRIPT
 *     sa le poata opri.
 * In rest se comporta exact ca inainte. TIMERS_RESTORE_SCRIPT pune functiile originale la loc.
 */
export const TIMERS_INSTALL_SCRIPT = `(() => {
  if (window.__w4aTimers) return;
  const t = {
    on: false,
    seen: 0,
    pending: new Set(),
    frozen: false,
    deferred: new Map(),
    nextDeferred: -1,
    paused: [],
    live: new Map(),
    setTimeout: window.setTimeout,
    clearTimeout: window.clearTimeout,
    setInterval: window.setInterval,
    clearInterval: window.clearInterval,
  };
  // Un timer lung, cat timp verificarea tine pagina pe loc: il pastram si il programam la final
  const defer = (kind, fn, delay, args) => {
    const id = t.nextDeferred--;
    t.deferred.set(id, { kind, fn, delay, args });
    return id;
  };
  const isLong = (fn, delay) => typeof fn === "function" && (Number(delay) || 0) >= ${FREEZE_MIN_DELAY_MS};
  const long = (fn, delay) => t.frozen && isLong(fn, delay);
  window.setInterval = function (fn, delay, ...args) {
    if (long(fn, delay)) return defer("interval", fn, delay, args);
    const id = t.setInterval.call(window, fn, delay, ...args);
    // Un interval lung pornit inainte de inghetare: il tinem minte, ca sa-l putem opri
    if (isLong(fn, delay)) t.live.set(id, { kind: "interval", fn, delay, args });
    return id;
  };
  window.clearInterval = function (id) {
    if (t.deferred.delete(id)) return;
    t.live.delete(id);
    return t.clearInterval.call(window, id);
  };
  window.setTimeout = function (fn, delay, ...args) {
    if (long(fn, delay)) return defer("timeout", fn, delay, args);
    if (isLong(fn, delay)) {
      let id;
      const wrapped = function () {
        t.live.delete(id);
        return fn.apply(this, arguments);
      };
      id = t.setTimeout.call(window, wrapped, delay, ...args);
      t.live.set(id, { kind: "timeout", fn, delay, args });
      return id;
    }
    if (!t.on || typeof fn !== "function" || (Number(delay) || 0) > ${MAX_TRACKED_DELAY_MS}) {
      return t.setTimeout.call(window, fn, delay, ...args);
    }
    let id;
    const wrapped = function () {
      t.pending.delete(id);
      return fn.apply(this, arguments);
    };
    id = t.setTimeout.call(window, wrapped, delay, ...args);
    t.pending.add(id);
    t.seen++;
    return id;
  };
  window.clearTimeout = function (id) {
    if (t.deferred.delete(id)) return;
    t.pending.delete(id);
    t.live.delete(id);
    return t.clearTimeout.call(window, id);
  };
  window.__w4aTimers = t;
})()`;

/**
 * Tine pagina pe loc cat dureaza verificarea aspectului: timerele lungi (>= FREEZE_MIN_DELAY_MS,
 * ex. rotirea automata a unui carusel) sunt oprite si amanate (si cele deja pornite, daca
 * urmarirea a fost instalata la incarcarea paginii; si cele noi), iar animatiile CSS infinite
 * (ex. o banda care se misca la nesfarsit) sunt puse pe pauza. TIMERS_RESTORE_SCRIPT le porneste
 * la loc. Un timer amanat isi pastreaza numarul, ca pagina sa-l poata anula in continuare.
 */
export const TIMERS_FREEZE_SCRIPT = `(() => {
  const t = window.__w4aTimers;
  if (!t) return;
  t.frozen = true;
  for (const [id, timer] of t.live) {
    (timer.kind === "interval" ? t.clearInterval : t.clearTimeout).call(window, id);
    t.deferred.set(id, timer);
  }
  t.live.clear();
  for (const animation of document.getAnimations()) {
    try {
      const iterations = animation.effect && animation.effect.getComputedTiming().iterations;
      if (iterations === Infinity && animation.playState === "running") {
        animation.pause();
        t.paused.push(animation);
      }
    } catch (e) {
      // animatie care nu poate fi oprita: o lasam asa
    }
  }
})()`;

export const TIMERS_RESTORE_SCRIPT = `(() => {
  const t = window.__w4aTimers;
  if (!t) return;
  window.setTimeout = t.setTimeout;
  window.clearTimeout = t.clearTimeout;
  window.setInterval = t.setInterval;
  window.clearInterval = t.clearInterval;
  // Timerele amanate si animatiile oprite pornesc la loc
  for (const { kind, fn, delay, args } of t.deferred.values()) {
    try {
      (kind === "interval" ? t.setInterval : t.setTimeout).call(window, fn, delay, ...args);
    } catch (e) {
      // timer care nu mai poate fi programat: il lasam
    }
  }
  for (const animation of t.paused) {
    try {
      animation.play();
    } catch (e) {
      // animatie care nu mai exista: o lasam
    }
  }
  delete window.__w4aTimers;
})()`;

/**
 * Rotirea caruselelor: ruleaza o data timerele lungi oprite de TIMERS_FREEZE_SCRIPT (ex. "treci la
 * cardul urmator", la fiecare cateva secunde), ca si cum ar fi venit momentul lor; pagina ramane
 * apoi tot pe loc. Un timer simplu (setTimeout) ruleaza o singura data, deci iese din lista; daca
 * se reprogrameaza (rotire facuta cu setTimeout in lant), noul timer e oprit si el, pentru rotirea
 * urmatoare. Intervalele raman in lista (pornesc la final, ca toate).
 * Intoarce cate timere au rulat (0 = pagina nu are nimic de rotit). Asteptarea dupa rotire (pana
 * se aseaza cardurile) o face SETTLE_SCRIPT.
 */
export const ADVANCE_SCRIPT = `(() => {
  const t = window.__w4aTimers;
  if (!t || !t.frozen) return 0;
  let ran = 0;
  for (const [id, timer] of [...t.deferred]) {
    if (timer.kind === "timeout") t.deferred.delete(id);
    try {
      timer.fn.apply(window, timer.args);
    } catch (e) {
      // un timer care da eroare: il lasam, ca pagina
    }
    ran++;
  }
  return ran;
})()`;

/** Chemat chiar inainte de redimensionare: de acum tinem minte timerele noi. */
export const TIMERS_BEGIN_SCRIPT = `(() => {
  const t = window.__w4aTimers;
  if (!t) return;
  t.pending.clear();
  t.seen = 0;
  t.on = true;
})()`;

/**
 * Dupa schimbarea latimii: asteapta ca pagina sa se rearanjeze, doar cat e nevoie.
 *   1. doua cadre de desenare (regulile CSS si ResizeObserver se aplica in ele);
 *   2. timerele scurte programate in acest timp (de scripturile care reactioneaza la
 *      redimensionare) le asteptam sa ruleze, cel mult MAX_SETTLE_MS. Nu urmarim timerele
 *      programate mai tarziu (de ele sau de bucle care se reprogrameaza la nesfarsit: pe
 *      primaria-iasi.ro, la 20 si 60 ms), altfel am astepta mereu pana la limita;
 *   3. daca pagina asculta evenimentul "resize", dar nu i-am vazut timerele, asteptarea fixa
 *      FALLBACK_SETTLE_MS;
 *   4. duce la final animatiile si tranzitiile CSS cu durata finita (ex. un meniu care se strange
 *      animat), ca sa nu masuram pagina la jumatatea unei miscari.
 * O pagina fara scripturi care reactioneaza la latime e gata dupa cateva zeci de milisecunde.
 */
export const SETTLE_SCRIPT = `async (resizeListeners) => {
  const t = window.__w4aTimers;
  const sleep = (ms) => new Promise((resolve) => ((t && t.setTimeout) || setTimeout).call(window, resolve, ms));
  const frame = () => new Promise((resolve) => requestAnimationFrame(() => resolve()));
  const started = performance.now();
  await frame();
  await frame();
  if (t) {
    t.on = false;
    while (t.pending.size > 0 && performance.now() - started < ${MAX_SETTLE_MS}) await sleep(10);
    if (t.seen > 0) {
      await frame();
      await frame();
    }
  }
  if (resizeListeners && (!t || t.seen === 0)) await sleep(${FALLBACK_SETTLE_MS});
  for (const animation of document.getAnimations()) {
    try {
      const end = animation.effect && animation.effect.getComputedTiming().endTime;
      if (animation.playState !== "finished" && Number.isFinite(end)) animation.finish();
      else if (t && t.frozen && animation.playState === "running") {
        animation.pause();
        t.paused.push(animation);
      }
    } catch (e) {
      // animatie care nu poate fi terminata: o lasam asa
    }
  }
  await frame();
}`;

/**
 * Aduce pe ecran primul element gasit dintre cele date (cu rezervele lor, vezi RESOLVE_HELPERS),
 * centrat pe verticala, prin derularea ferestrei paginii (nu si a containerelor), apoi asteapta efectele de aparitie la derulare: doua cadre,
 * REVEAL_SETTLE_MS, animatiile finite duse la final. false = niciun element nu a fost gasit.
 * Asa vedem elementul cum il vede omul: unele site-uri tin sectiunile de sub ecran estompate si
 * deplasate pana ajungi la ele (pe cvisor.ro, un panou cu transparenta 0,3, mutat 62 px).
 */
export const REVEAL_SCRIPT = `async (ids, fallbacks) => {
  ${ID_HELPERS}
  ${RESOLVE_HELPERS}
  let target = null;
  for (const [i, id] of ids.entries()) {
    target = resolve(id, fallbacks && fallbacks[i]);
    if (target) break;
  }
  if (!target) return false;
  // Un element dintr-un strat fix (banner, fereastra) sta pe ecran oricum: nu derulam
  let onScreen = false;
  for (let n = target; n && n.nodeType === 1; n = n.parentElement || (n.parentNode && n.parentNode.host) || null) {
    if (getComputedStyle(n).position === "fixed") {
      onScreen = true;
      break;
    }
  }
  // Doar fereastra paginii, nu si containerele elementului: scrollIntoView ar derula si un
  // container cu overflow: hidden, aducand "la vedere" exact continutul pe care il taie
  const r = target.getBoundingClientRect();
  if (!onScreen) {
    window.scrollTo({
      top: Math.max(0, window.scrollY + r.top + r.height / 2 - window.innerHeight / 2),
      left: window.scrollX,
      behavior: "instant",
    });
  }
  const t = window.__w4aTimers;
  const sleep = (ms) => new Promise((done) => ((t && t.setTimeout) || setTimeout).call(window, done, ms));
  const frame = () => new Promise((done) => requestAnimationFrame(() => done()));
  await frame();
  await frame();
  await sleep(${REVEAL_SETTLE_MS});
  for (const animation of document.getAnimations()) {
    try {
      const end = animation.effect && animation.effect.getComputedTiming().endTime;
      if (animation.playState !== "finished" && Number.isFinite(end)) animation.finish();
    } catch (e) {
      // animatie care nu poate fi terminata: o lasam asa
    }
  }
  await frame();
  return true;
}`;

/**
 * Verificarea rapida pentru rotirea tintita (`captureHidden` din `layout-audit.ts`): pentru fiecare
 * grup de elemente (cu rezervele lor, vezi RESOLVE_HELPERS), daca macar unul se vede acum in
 * latimea ferestrei (el sau o copie identica, ex. clona unui card de carusel). Fara derulare si
 * fara asteptare, deci ieftina (se cheama dupa fiecare pas al caruselului).
 * `position` = pozitia pe orizontala a elementelor, pe scurt: aceeasi pozitie de doua ori
 * inseamna ca un carusel a facut o tura completa (sau ca rotirea nu le misca deloc).
 */
export const SHOWN_SCRIPT = `(groups) => {
  ${ID_HELPERS}
  ${RESOLVE_HELPERS}
  const shown = groups.map(({ ids, fallbacks }) =>
    ids.some((id, i) => {
      const el = resolve(id, fallbacks && fallbacks[i]);
      return Boolean(el) && shownArea(el) > 0;
    }),
  );
  const position = groups
    .flatMap(({ ids }) => ids)
    .map((id) => {
      const el = state.els.get(id);
      return el && el.isConnected ? Math.round(el.getBoundingClientRect().left) : "x";
    })
    .join(",");
  return { shown, position };
}`;

/**
 * Ridica (`lift` = true) sau pune la loc taierea continutului unui element: el si toti stramosii
 * lui care taie (overflow diferit de visible, inclusiv <html> si <body>) primesc temporar
 * `overflow: visible`. Folosit de verificarea vizuala a continutului taiat (`visual-check.ts`):
 * abia asa se poate fotografia partea taiata, ca sa vedem daca are ceva desenat in ea.
 *
 * Raspuns: true = taierea e ridicata si pagina nu s-a rearanjat; null = nu putem decide si nu
 * a ramas nimic schimbat (elementul lipseste, un stramos taie altfel, cu clip-path sau contain,
 * ori elementul sau un container s-a mutat cand am ridicat taierea: overflow: hidden poate
 * schimba aranjarea, de ex. un container care isi cuprinde elementele plutitoare). La punerea
 * la loc, atributul style al fiecarui stramos revine exact cum era.
 */
export const CLIP_LIFT_SCRIPT = `(id, fallback, lift) => {
  ${ID_HELPERS}
  ${RESOLVE_HELPERS}
  const restore = () => {
    for (const [n, style] of state.lifted || []) {
      if (style === null) n.removeAttribute("style");
      else n.setAttribute("style", style);
    }
    state.lifted = [];
  };
  restore();
  if (!lift) return true;
  const el = resolve(id, fallback);
  if (!el) return null;
  const parentOf = (n) => n.parentElement || (n.parentNode && n.parentNode.host) || null;
  const where = (n) => {
    const r = n.getBoundingClientRect();
    return [r.left + window.scrollX, r.top + window.scrollY, r.width, r.height];
  };
  const clipping = [];
  // Elementul insusi poate fi containerul propriului text (ex. un titlu cu inaltime fixa)
  for (let n = el; n; n = parentOf(n)) {
    const s = getComputedStyle(n);
    if (s.clipPath !== "none" || /paint|strict|content/.test(s.contain)) return null;
    if (s.overflowX !== "visible" || s.overflowY !== "visible") clipping.push(n);
    // Un element fix e asezat fata de ecran: stramosii lui nu il taie
    if (s.position === "fixed") break;
  }
  const watched = [el, ...clipping.filter((n) => n !== el)];
  const before = watched.map(where);
  state.lifted = clipping.map((n) => [n, n.getAttribute("style")]);
  for (const n of clipping) n.style.setProperty("overflow", "visible", "important");
  const after = watched.map(where);
  const moved = before.some((b, i) => b.some((v, k) => Math.abs(v - after[i][k]) > 1));
  if (moved) {
    restore();
    return null;
  }
  return true;
}`;

/**
 * Pune (`color` = "#000" / "#fff") sau scoate (`color` = null) o culoare fortata pe textul unui
 * element. Folosit de verificarea continutului taiat (`visual-check.ts`): cand ridicam taierea,
 * partea taiata ajunge pe fundalul din afara containerului, care poate avea chiar culoarea
 * textului (text alb pe un card inchis, iar in afara lui fundal alb). Cu negru si apoi cu alb,
 * literele se deosebesc sigur de fundal macar o data. Culoarea nu schimba aranjarea paginii.
 * La scoatere, atributul style revine exact cum era.
 */
export const INK_COLOR_SCRIPT = `(id, fallback, color) => {
  ${ID_HELPERS}
  ${RESOLVE_HELPERS}
  if (state.ink) {
    const [n, style] = state.ink;
    if (style === null) n.removeAttribute("style");
    else n.setAttribute("style", style);
    state.ink = null;
  }
  if (!color) return true;
  const el = resolve(id, fallback);
  if (!el) return null;
  state.ink = [el, el.getAttribute("style")];
  el.style.setProperty("color", color, "important");
  el.style.setProperty("-webkit-text-fill-color", color, "important");
  return true;
}`;

/**
 * Ascunde (`hide` = true) sau readuce elementele date (cu rezervele lor, vezi RESOLVE_HELPERS),
 * prin `visibility: hidden`: elementul dispare din imagine, dar pagina nu se rearanjeaza (isi
 * pastreaza locul). Folosit de verificarea vizuala a suprapunerilor (`visual-check.ts`): o poza cu
 * elementul si una fara el arata daca el chiar se vede. Valoarea initiala e pusa la loc exact.
 */
export const VISIBILITY_SCRIPT = `(ids, fallbacks, hide) => {
  ${ID_HELPERS}
  ${RESOLVE_HELPERS}
  const saved = state.visibility || (state.visibility = new Map());
  for (const [i, id] of ids.entries()) {
    const el = resolve(id, fallbacks && fallbacks[i]);
    if (!el) continue;
    if (hide) {
      if (!saved.has(el)) saved.set(el, el.style.getPropertyValue("visibility"));
      el.style.setProperty("visibility", "hidden", "important");
    } else if (saved.has(el)) {
      const before = saved.get(el);
      if (before) el.style.setProperty("visibility", before);
      else el.style.removeProperty("visibility");
      saved.delete(el);
    }
  }
}`;

/**
 * Ascunde (`hide` = true) sau readuce straturile puse peste pagina: elementele fixe pe ecran
 * (banner de cookie-uri, buton "inapoi sus", widget de accesibilitate sau de chat, fereastra
 * aparuta la deschidere) si cele lipite pe toata pagina (antet sticky al carui parinte e toata
 * pagina). Acelasi criteriu ca la harta problemelor (`capture.ts`); panourile lipite doar in
 * sectiunea lor sunt continut si raman. Folosit la re-verificarea "la vedere" (`layout-audit.ts`):
 * dupa ce aducem elementul pe ecran, un asemenea strat poate sta chiar peste el. In pozele
 * verificarii vizuale (`visual-check.ts`) pixelii de sub strat nu s-ar schimba cand ascundem
 * elementul, iar un defect real ar parea o alarma falsa; captura l-ar arata acoperit.
 *
 * Nu ascundem un strat care contine unul dintre elementele semnalului (`ids`, cu rezervele lor).
 * Ascunderea: `opacity: 0` (ascunde si copiii care cer `visibility: visible`) si fara tranzitie
 * (altfel stratul s-ar stinge treptat, in timpul pozelor). Opacitatea nu rearanjeaza pagina.
 * Cautam si in Shadow DOM (widgeturile de chat stau des acolo). La readucere, cele doua
 * proprietati revin exact cum erau (iar un atribut style pus doar de noi e scos). Raspuns: cate
 * straturi am ascuns.
 */
export const OVERLAYS_SCRIPT = `(ids, fallbacks, hide) => {
  ${ID_HELPERS}
  ${RESOLVE_HELPERS}
  const PROPS = ["opacity", "transition"];
  for (const [n, saved, hadStyle] of state.overlays || []) {
    for (const [prop, value, priority] of saved) {
      if (value) n.style.setProperty(prop, value, priority);
      else n.style.removeProperty(prop);
    }
    if (!hadStyle && n.getAttribute("style") === "") n.removeAttribute("style");
  }
  state.overlays = [];
  if (!hide) return 0;
  const targets = ids.map((id, i) => resolve(id, fallbacks && fallbacks[i])).filter(Boolean);
  const hostOf = (n) => n.parentElement || (n.parentNode && n.parentNode.host) || null;
  const holds = (layer) => targets.some((t) => {
    for (let n = t; n; n = hostOf(n)) if (n === layer) return true;
    return false;
  });
  const pageHeight = document.documentElement.scrollHeight;
  const all = [];
  const walk = (root) => {
    for (const el of root.querySelectorAll("*")) {
      all.push(el);
      if (el.shadowRoot) walk(el.shadowRoot);
    }
  };
  if (document.body) walk(document.body);
  for (const el of all) {
    const position = getComputedStyle(el).position;
    const parent = hostOf(el);
    const pageSticky = position === "sticky" && parent &&
      parent.getBoundingClientRect().height >= pageHeight * 0.9;
    if ((position !== "fixed" && !pageSticky) || holds(el)) continue;
    const saved = PROPS.map((p) => [p, el.style.getPropertyValue(p), el.style.getPropertyPriority(p)]);
    state.overlays.push([el, saved, el.hasAttribute("style")]);
    el.style.setProperty("transition", "none", "important");
    el.style.setProperty("opacity", "0", "important");
  }
  return state.overlays.length;
}`;

/**
 * Descrierea elementelor dintr-un semnal, dupa numarul lor: selector CSS unic, fragmentul HTML
 * (taiat), inceputul textului si pozitia in pagina, la latimea curenta: a continutului (`box`,
 * ex. randurile de text) si a elementului intreg (`elementBox`, ex. un container prea lat).
 * null = elementul nu mai exista in pagina.
 *
 * `fallbacks` (optional, aliniat cu `ids`): selectorul si textul elementului, calculate mai
 * devreme. Unele scripturi refac elemente la schimbarea latimii (pe primaria-iasi.ro, caruselul
 * Owl inlocuieste cardurile cu altele identice si tine copii ale lor, al caror numar depinde de
 * latime): elementul vechi dispare. Atunci il cautam pe cel nou: intai dupa selector, daca are
 * acelasi text; altfel, dintre elementele de acelasi tip cu acelasi text, pe cel care se vede
 * cel mai mult in latimea ferestrei (copiile din afara ecranului ale caruselului nu se vad).
 * Tot asa si cand elementul exista, dar nu se mai vede (un carusel care se roteste singur a
 * trecut la alte carduri intre masurare si captura).
 */
export const DESCRIBE_SCRIPT = `(ids, fallbacks) => {
  ${ID_HELPERS}
  ${RESOLVE_HELPERS}
  const unique = (selector) => {
    try {
      return document.querySelectorAll(selector).length === 1;
    } catch (e) {
      return false;
    }
  };
  const selectorOf = (el) => {
    if (el.id && unique("#" + CSS.escape(el.id))) return "#" + CSS.escape(el.id);
    const parts = [];
    for (let n = el; n && n.nodeType === 1 && n !== document.documentElement; n = n.parentElement) {
      if (n.id && unique("#" + CSS.escape(n.id))) {
        parts.unshift("#" + CSS.escape(n.id));
        break;
      }
      let part = n.tagName.toLowerCase();
      const parent = n.parentElement;
      if (parent) {
        const same = [...parent.children].filter((c) => c.tagName === n.tagName);
        if (same.length > 1) part += ":nth-of-type(" + (same.indexOf(n) + 1) + ")";
      }
      parts.unshift(part);
    }
    return parts.join(" > ");
  };
  return ids.map((id, i) => {
    const el = resolve(id, fallbacks && fallbacks[i]);
    if (!el) return null;
    const tag = el.tagName.toUpperCase();
    const own = MEDIA.has(tag) || CONTROL.has(tag) ? [] : textRects(el);
    const rects = own.length > 0 ? own : [R(el.getBoundingClientRect())];
    const x = Math.min(...rects.map((r) => r[0]));
    const y = Math.min(...rects.map((r) => r[1]));
    const right = Math.max(...rects.map((r) => r[0] + r[2]));
    const bottom = Math.max(...rects.map((r) => r[1] + r[3]));
    const html = el.outerHTML;
    const text = (el.innerText || el.getAttribute("alt") || el.getAttribute("aria-label") ||
      el.getAttribute("title") || el.value || "").trim().replace(/\\s+/g, " ");
    return {
      selector: selectorOf(el),
      htmlSnippet: html.length > 300 ? html.slice(0, 300) + "…" : html,
      text: text ? text.slice(0, 120) : null,
      context: contextOf(el),
      box: [x, y, right - x, bottom - y],
      elementBox: R(el.getBoundingClientRect()),
    };
  });
}`;

/** Continutul etichetei <meta name="viewport"> (null = lipseste). */
export const META_VIEWPORT_SCRIPT = `(() => {
  const meta = [...document.querySelectorAll("meta[name]")]
    .find((m) => m.getAttribute("name").trim().toLowerCase() === "viewport");
  return meta ? (meta.getAttribute("content") || "") : null;
})()`;
