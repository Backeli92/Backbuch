'use strict';

/* ================= Hilfsfunktionen ================= */
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const newId = () => (crypto.randomUUID ? crypto.randomUUID() : 'r' + Date.now() + Math.random().toString(16).slice(2));
const lines = (s) => String(s || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

const view = $('#view');
const state = { q: '', kind: '', draft: null, sel: {}, matches: [], variantDraft: null };

/* ================= Auswahllisten ================= */
const KINDS = ['Kuchen', 'Torte', 'Plätzchen', 'Brot', 'Sonstiges'];
const MODES = ['Ober-/Unterhitze', 'Umluft', 'Unterhitze', 'Oberhitze', 'Grill'];
const FORMS = {
  round: { label: 'Rund (Spring-/Tortenform)', short: 'Rund', a: 'Durchmesser (cm)', b: null },
  rect: { label: 'Eckig (Kasten-/Blech-/Auflaufform)', short: 'Eckig', a: 'Länge (cm)', b: 'Breite (cm)' },
  ring: { label: 'Ring (Gugelhupf/Kranzform)', short: 'Ring', a: 'Außen-Ø (cm)', b: 'Innen-Ø (cm)' },
  count: { label: 'Muffins / Stücke (Anzahl)', short: 'Stück', a: 'Anzahl', b: null },
};
const MAX_PAGES = 12;

/* BEGIN PURE: reine Rechenfunktionen (ohne Oberfläche) */
const parseNum = (s) => { const n = parseFloat(String(s ?? '').replace(',', '.')); return isFinite(n) && n > 0 ? n : 0; };
const fmtDec = (n) => String(Math.round(n * 100) / 100).replace('.', ',');

// Grundfläche der Form (bzw. Anzahl bei Muffins), 0 wenn Angaben fehlen
function formArea(type, a, b) {
  a = +a || 0; b = +b || 0;
  if (type === 'round') return (Math.PI / 4) * a * a;
  if (type === 'rect') return a * b;
  if (type === 'ring') return b < a ? (Math.PI / 4) * (a * a - b * b) : 0;
  if (type === 'count') return a;
  return 0;
}

function formText(type, a, b) {
  if (!type || !FORMS[type]) return '';
  a = +a || 0; b = +b || 0;
  if (type === 'round') return a ? `Rund Ø ${fmtDec(a)} cm` : 'Rund';
  if (type === 'rect') return a && b ? `Eckig ${fmtDec(a)} × ${fmtDec(b)} cm` : a ? `Eckig ${fmtDec(a)} cm` : 'Eckig';
  if (type === 'ring') return a ? `Ring Ø ${fmtDec(a)} cm${b ? ` (innen ${fmtDec(b)} cm)` : ''}` : 'Ring';
  return a ? `${fmtDec(a)} Stück` : 'Stück';
}

const FR = { '½': 0.5, '¼': 0.25, '¾': 0.75, '⅓': 1 / 3, '⅔': 2 / 3, '⅛': 0.125 };

// Liest eine Zahl am Anfang eines Textes: 250, 1,5, ½, 1½, 1/2, 1 1/2
function readNumber(s) {
  let m;
  if ((m = s.match(/^(\d+)\s*([½¼¾⅓⅔⅛])/))) return { v: +m[1] + FR[m[2]], len: m[0].length };
  if ((m = s.match(/^([½¼¾⅓⅔⅛])/))) return { v: FR[m[1]], len: m[0].length };
  if ((m = s.match(/^(\d+)\s+(\d+)\/(\d+)/))) return { v: +m[1] + m[2] / m[3], len: m[0].length };
  if ((m = s.match(/^(\d+)\/(\d+)/))) return { v: m[1] / m[2], len: m[0].length };
  if ((m = s.match(/^(\d+(?:[.,]\d+)?)/))) return { v: parseFloat(m[1].replace(',', '.')), len: m[0].length };
  return null;
}

// Einheit erkennen und Rundungsart bestimmen
function unitClass(rest) {
  const t = rest.trimStart();
  if (/^(?:kg|l|liter)(?!\p{L})/iu.test(t)) return 'dec2';
  if (/^(?:g|ml)(?!\p{L})/iu.test(t)) return 'metric';
  if (/^(?:cl|dl)(?!\p{L})/iu.test(t)) return 'dec1';
  if (/^(?:TL|EL|Msp\.?|Messerspitzen?|Teelöffel|Esslöffel)(?!\p{L})/iu.test(t)) return 'quarter';
  if (/^(?:Prisen?)(?!\p{L})/iu.test(t)) return 'whole';
  return 'half'; // Stück, Päckchen, Eier usw.
}

function roundQty(v, cls) {
  if (cls === 'metric') {
    const r = v < 10 ? Math.round(v * 2) / 2 : v < 100 ? Math.round(v) : Math.round(v / 5) * 5;
    return r || 0.5;
  }
  if (cls === 'dec2') return Math.round(v * 100) / 100 || 0.01;
  if (cls === 'dec1') return Math.round(v * 10) / 10 || 0.1;
  if (cls === 'quarter') return Math.max(0.25, Math.round(v * 4) / 4);
  if (cls === 'whole') return Math.max(1, Math.round(v));
  return Math.max(0.5, Math.round(v * 2) / 2);
}

function fmtQty(v, cls) {
  if (cls === 'metric' || cls === 'dec2' || cls === 'dec1') return fmtDec(v);
  const whole = Math.floor(v + 1e-9);
  const f = v - whole;
  const sym = [[0, ''], [0.25, '¼'], [0.5, '½'], [0.75, '¾']].find(([x]) => Math.abs(f - x) < 0.01);
  if (!sym) return fmtDec(v);
  if (whole === 0) return sym[1] || '0';
  return `${whole}${sym[1]}`;
}

// Eine Zutatenzeile mit Faktor umrechnen. Zeilen ohne Zahl am Anfang bleiben unverändert.
function scaleLine(line, factor) {
  if (isHeading(line)) return { text: line, scaled: false };
  const lead = (line.match(/^\s*/) || [''])[0];
  const s = line.slice(lead.length);
  const n1 = readNumber(s);
  if (!n1) return { text: line, scaled: false };
  let pos = n1.len;
  let n2 = null;
  const rg = s.slice(pos).match(/^\s*[-–]\s*/);
  if (rg) {
    const t = readNumber(s.slice(pos + rg[0].length));
    if (t) { n2 = t; pos += rg[0].length + t.len; }
  }
  const rest = s.slice(pos);
  if (/^[°%]/.test(rest)) return { text: line, scaled: false };
  const cls = unitClass(rest);
  const v1 = roundQty(n1.v * factor, cls);
  let out = fmtQty(v1, cls);
  let frac = Math.abs(v1 - Math.round(v1)) > 0.01;
  if (n2) {
    const v2 = roundQty(n2.v * factor, cls);
    out += '–' + fmtQty(v2, cls);
    frac = frac || Math.abs(v2 - Math.round(v2)) > 0.01;
  }
  const restOut = cls === 'whole' && v1 > 1.001 ? rest.replace(/^(\s*)(Prise)(?!\p{L})/iu, '$1$2n') : rest;
  let text = lead + out + restOut;
  if (cls === 'half' && frac && /^\s*(?:Ei|Eier|Eigelb|Eiweiß)(?!\p{L})/iu.test(rest)) {
    text += ' (Ei verquirlen, Menge abwiegen)';
  }
  return { text, scaled: true };
}

function normChoice(v, list) {
  const s = String(v || '').trim().toLowerCase();
  if (!s) return '';
  return list.find((x) => x.toLowerCase() === s) || list.find((x) => s.includes(x.toLowerCase())) || '';
}
function normMode(v) {
  const s = String(v || '').trim().toLowerCase();
  if (!s) return '';
  if (/ober.*unter/.test(s)) return 'Ober-/Unterhitze';
  if (/umluft|heißluft|heissluft/.test(s)) return 'Umluft';
  return normChoice(v, MODES);
}
function normFormType(v) {
  const s = String(v || '').trim().toLowerCase();
  if (/^(round|rund|spring|torten)/.test(s)) return 'round';
  if (/^(rect|eck|kasten|blech|auflauf)/.test(s)) return 'rect';
  if (/^(ring|gugel|kranz)/.test(s)) return 'ring';
  if (/^(count|st[üu]ck|muffin|anzahl)/.test(s)) return 'count';
  return '';
}
function guessKind(title) {
  const t = String(title || '');
  if (/torte/i.test(t)) return 'Torte';
  if (/plätzchen|kekse?\b|cookies?|gebäck|makronen|kipferl|sterne\b|spritzgebäck/i.test(t)) return 'Plätzchen';
  if (/brot|brötchen|zopf|baguette/i.test(t)) return 'Brot';
  if (/kuchen|muffin|gugelhupf|cake|blechkuchen/i.test(t)) return 'Kuchen';
  return '';
}
// Überschrift einer Zutatengruppe, z. B. "Für den Teig:" (Zeile endet mit Doppelpunkt, beginnt nicht mit einer Menge)
const isHeading = (l) => {
  const t = String(l || '').trim();
  return t.length > 0 && t.length <= 60 && (/^#+\s*\S/.test(t) || (/:$/.test(t) && !/^[\d½¼¾⅓⅔⅛]/.test(t)));
};
const headingText = (l) => String(l).trim().replace(/^#+\s*/, '').replace(/:$/, '').trim();

/* --- Ähnliche Rezepte finden (Titel und Zutaten) --- */
const SIM_STOP = new Set(['rund', 'runde', 'runder', 'runden', 'rundes', 'eckig', 'eckige', 'eckiger', 'eckigen', 'springform', 'kastenform',
  'backblech', 'blech', 'auflaufform', 'form', 'cm', 'rezept', 'fuer', 'mit', 'und', 'in', 'vom', 'von', 'der', 'die', 'das', 'den', 'dem',
  'ein', 'eine', 'nach', 'aus', 'im', 'auf', 'oma', 'omas']);
const SIM_ADJ = new Set(['gross', 'grosse', 'grossen', 'klein', 'kleine', 'kleinen', 'gestrichen', 'gestrichene', 'gestrichener', 'gehaeuft',
  'gehaeufte', 'gehaeufter', 'frisch', 'frische', 'frischer', 'weich', 'weiche', 'weicher', 'etwa', 'ca', 'zimmerwarm', 'zimmerwarme', 'fein',
  'feine', 'lauwarm', 'lauwarme', 'kalt', 'kalte', 'warm', 'warme', 'saft', 'schale', 'abrieb', 'zum', 'zur', 'fuer', 'etwas', 'einen', 'einer',
  'evtl', 'oder', 'und', 'von', 'vom', 'ein', 'eine']);
const simFold = (s) => String(s || '').toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss');
const simStem = (t) => t.replace(/(en|er|e|n|s)$/, '');

function titleTokens(title) {
  return new Set(simFold(title).split(/[^a-z]+/).filter((t) => t.length >= 2 && !SIM_STOP.has(t)).map(simStem).filter((t) => t.length >= 2));
}
// Anteil gemeinsamer Wörter, bezogen auf den kürzeren Titel ("Hefeteig" passt zu "Hefeteig für Springform")
function titleSim(a, b) {
  const A = titleTokens(a), B = titleTokens(b);
  if (!A.size || !B.size) return 0;
  let common = 0;
  A.forEach((t) => { if (B.has(t)) common++; });
  return common / Math.min(A.size, B.size);
}

// Zutatennamen ohne Mengen und Einheiten
function ingredientNames(text) {
  const names = new Set();
  String(text || '').split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !isHeading(l)).forEach((l) => {
    let s = l;
    const n = readNumber(s);
    if (n) s = s.slice(n.len).replace(/^\s*[-–]\s*\d+(?:[.,]\d+)?/, '');
    s = s.trimStart().replace(/^(?:kg|g|mg|ml|l|liter|cl|dl|tl|el|msp|messerspitzen?|prisen?|pck|pkg|päckchen|packung|becher|tassen?|dosen?|würfel|stk|stück|bund|zehen?|scheiben?|blatt|blätter)\.?(?!\p{L})/iu, '');
    const tok = simFold(s).split(/[^a-z]+/).find((t) => t.length >= 2 && !SIM_ADJ.has(t));
    if (tok) names.add(simStem(tok));
  });
  return names;
}
function ingredientSim(textA, textB) {
  const A = ingredientNames(textA), B = ingredientNames(textB);
  if (!A.size || !B.size) return { sim: 0, common: 0 };
  let common = 0;
  A.forEach((t) => { if (B.has(t)) common++; });
  return { sim: common / (A.size + B.size - common), common };
}

// Passende vorhandene Rezepte für ein frisch gescanntes Rezept (beste zuerst, höchstens 3)
function findMatches(draft, recipes) {
  const out = [];
  recipes.forEach((r) => {
    const ts = titleSim(draft.title, r.title);
    const allIng = [r.ingredients, ...(r.variants || []).map((v) => v.ingredients)].join('\n');
    const is = ingredientSim(draft.ingredients, allIng);
    const strong = ts >= 0.99;
    const mid = ts >= 0.5 && is.sim >= 0.5;
    const ingOnly = is.sim >= 0.9 && is.common >= 5; // nahezu identische Zutatenliste trotz anderem Titel
    if (strong || mid || ingOnly) out.push({ r, score: 0.6 * ts + 0.4 * is.sim });
  });
  return out.sort((a, b) => b.score - a.score).slice(0, 3);
}
/* END PURE */

/* ================= Speicher (IndexedDB, nur auf diesem Gerät) ================= */
let dbPromise;
function db() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open('backbuch', 1);
      req.onupgradeneeded = () => req.result.createObjectStore('recipes', { keyPath: 'id' });
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}
function tx(mode, fn) {
  return db().then((d) => new Promise((resolve, reject) => {
    const t = d.transaction('recipes', mode);
    const req = fn(t.objectStore('recipes'));
    t.oncomplete = () => resolve(req && req.result);
    t.onerror = () => reject(t.error);
  }));
}
const allRecipes = () => tx('readonly', (s) => s.getAll());
const getRecipe = (id) => tx('readonly', (s) => s.get(id));
const saveRecipe = (r) => tx('readwrite', (s) => s.put(r));
const deleteRecipe = (id) => tx('readwrite', (s) => s.delete(id));

/* ================= Kopfzeile & Navigation ================= */
function setBar(title, back, action) {
  $('#title').textContent = title;
  const b = $('#back');
  b.hidden = !back;
  b.onclick = () => { location.hash = back; };
  const a = $('#action');
  a.hidden = !action;
  if (action) { a.textContent = action.label; a.onclick = action.fn; }
}

async function route() {
  const parts = location.hash.slice(1).split('/'); // "#/r/<id>" -> ["", "r", "<id>"]
  const [, a, b, c] = parts;
  window.scrollTo(0, 0);
  try {
    if (a === 'r') await viewDetail(b);
    else if (a === 'edit') await viewEdit(b);
    else if (a === 'var') await viewVariant(b, c);
    else if (a === 'merge') viewMerge();
    else if (a === 'scan') viewScan();
    else if (a === 'settings') viewSettings();
    else await viewList();
  } catch (e) {
    view.innerHTML = `<p class="err">Fehler: ${esc(e.message)}</p>`;
  }
}
window.addEventListener('hashchange', route);

/* ================= Wiederverwendbare Bausteine ================= */
function selectHtml(name, options, value, placeholder) {
  const opts = options.slice();
  if (value && !opts.includes(value)) opts.push(value);
  return `<select name="${name}"><option value="">${esc(placeholder || '–')}</option>${opts
    .map((o) => `<option${o === value ? ' selected' : ''}>${esc(o)}</option>`).join('')}</select>`;
}

// Zutatenliste als HTML: Überschriften (z. B. "Für den Teig:") trennen die Gruppen
const ingItems = (arr) => arr.map((l) => (isHeading(l) ? `<li class="grp">${esc(headingText(l))}</li>` : `<li>${esc(l)}</li>`)).join('');

// Eingabe der Kuchenform: Typ + Maße. Beschriftungen passen sich dem Typ an.
function formWidget(root, vals) {
  vals = vals || {};
  root.innerHTML = `
    <select data-f="type">${['', 'round', 'rect', 'ring', 'count']
      .map((k) => `<option value="${k}"${k === (vals.type || '') ? ' selected' : ''}>${k ? FORMS[k].label : '– keine Angabe –'}</option>`).join('')}</select>
    <div class="row" data-dims style="margin-top:8px">
      <div><label data-l="a" style="margin-top:0"></label><input data-f="a" inputmode="decimal" value="${esc(vals.a || '')}"></div>
      <div data-bw><label data-l="b" style="margin-top:0"></label><input data-f="b" inputmode="decimal" value="${esc(vals.b || '')}"></div>
    </div>`;
  const q = (s) => root.querySelector(s);
  const sync = () => {
    const t = q('[data-f=type]').value;
    const f = FORMS[t];
    q('[data-dims]').hidden = !t;
    if (f) {
      q('[data-l=a]').textContent = f.a;
      q('[data-bw]').hidden = !f.b;
      if (f.b) q('[data-l=b]').textContent = f.b;
    }
  };
  sync();
  root.addEventListener('input', sync);
  root.addEventListener('change', sync);
  return {
    get() {
      const type = q('[data-f=type]').value;
      const f = FORMS[type];
      return { type, a: parseNum(q('[data-f=a]').value), b: f && f.b ? parseNum(q('[data-f=b]').value) : 0 };
    },
    onChange(fn) {
      root.addEventListener('input', fn);
      root.addEventListener('change', fn);
    },
  };
}

// Foto verkleinern (für das Foto vom fertigen Kuchen)
async function resizePhoto(file, max = 1200, quality = 0.8) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.naturalWidth * scale);
    canvas.height = Math.round(img.naturalHeight * scale);
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', quality);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/* ================= Ansicht: Rezeptliste ================= */
async function viewList() {
  setBar('Backbuch', null, { label: '＋ Neu', fn: () => { state.draft = null; location.hash = '#/edit/new'; } });
  const recipes = (await allRecipes()).sort((a, b) => a.title.localeCompare(b.title, 'de'));

  view.innerHTML = `
    <input id="search" type="search" placeholder="Rezept suchen …" value="${esc(state.q)}">
    <div class="chips" id="kinds"></div>
    <ul class="cards" id="cards"></ul>
    <div id="empty" class="empty" hidden>
      <p>Noch keine Rezepte.<br>Fotografiere dein erstes Rezept ab oder tippe es ein.</p>
    </div>
    <a class="btn" href="#/scan">📷 Rezept abfotografieren</a>
    <a class="link" href="#/settings">Einstellungen &amp; Datensicherung</a>`;

  const drawKinds = () => {
    $('#kinds').innerHTML = ['', ...KINDS]
      .map((k) => `<button type="button" class="chip${state.kind === k ? ' on' : ''}" data-k="${esc(k)}">${k || 'Alle'}</button>`).join('');
  };
  const draw = () => {
    const q = state.q.trim().toLowerCase();
    const hits = recipes.filter((r) => (!state.kind || r.kind === state.kind) && (!q || (r.title + ' ' + r.ingredients + ' ' + (r.variants || []).map((v) => v.ingredients).join(' ')).toLowerCase().includes(q)));
    $('#cards').innerHTML = hits.map((r) => {
      const nForms = (r.variants || []).length + 1;
      const meta = [r.kind, nForms > 1 && nForms + ' Formen', r.portions, r.time, r.temp].filter(Boolean).join(' · ');
      return `<li><a href="#/r/${esc(r.id)}">${r.photo ? `<img class="thumb" alt="" src="${r.photo}">` : ''}<div><div class="t">${esc(r.title)}</div>${meta ? `<div class="m">${esc(meta)}</div>` : ''}</div></a></li>`;
    }).join('');
    $('#empty').hidden = recipes.length > 0;
    if (recipes.length && !hits.length) $('#cards').innerHTML = '<li class="hint" style="text-align:center">Keine passenden Rezepte.</li>';
  };
  drawKinds();
  draw();
  $('#search').addEventListener('input', (e) => { state.q = e.target.value; draw(); });
  $('#kinds').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-k]');
    if (!b) return;
    state.kind = b.dataset.k;
    drawKinds();
    draw();
  });
}

/* ================= Ansicht: Rezept anzeigen ================= */
// Alle Backformen eines Rezepts: die erste ("main") steckt im Rezept selbst, weitere liegen in r.variants
const getForms = (r) => [
  { id: 'main', formType: r.formType || '', formA: r.formA || '', formB: r.formB || '', portions: r.portions || '', time: r.time || '', temp: r.temp || '', mode: r.mode || '', ingredients: r.ingredients || '' },
  ...(r.variants || []),
];
const formLabel = (f, i) => formText(f.formType, f.formA, f.formB) || (i === 0 ? 'Standard' : 'Form ' + (i + 1));
const goto = (hash) => { if (location.hash === hash) route(); else location.hash = hash; };

async function viewDetail(id) {
  const r = await getRecipe(id);
  if (!r) { location.hash = '#/'; return; }
  setBar('Rezept', '#/', { label: 'Bearbeiten', fn: () => { location.hash = '#/edit/' + id; } });

  const forms = getForms(r);
  const idx = Math.max(0, forms.findIndex((f) => f.id === state.sel[id]));
  const cur = forms[idx];
  const chips = [r.kind && '🏷 ' + r.kind, cur.mode && '🔥 ' + cur.mode, cur.portions && '🍰 ' + cur.portions, cur.time && '⏱ ' + cur.time, cur.temp && '🌡 ' + cur.temp].filter(Boolean);
  const strip = (l) => l.replace(/^(\d+[.)]|[-•*])\s*/, '');
  const ing = lines(cur.ingredients);
  view.innerHTML = `
    ${r.photo ? `<img class="cake" src="${r.photo}" alt="Foto vom fertigen Rezept">` : ''}
    <h2>${esc(r.title)}</h2>
    <label style="margin-top:8px">Backform</label>
    <div class="chips" id="formsRow">${forms.map((f, i) => `<button type="button" class="chip${i === idx ? ' on' : ''}" data-f="${esc(f.id)}">${esc(formLabel(f, i))}</button>`).join('')}<button type="button" class="chip" id="addForm">＋ Form</button></div>
    ${chips.length ? `<div class="chips">${chips.map((c) => `<span class="chip">${esc(c)}</span>`).join('')}</div>` : ''}
    ${ing.length ? `<h3>Zutaten</h3><ul class="ing">${ingItems(ing)}</ul>` : ''}
    ${ing.length ? `
    <details class="panel" id="scale">
      <summary>⚖️ Mengen anpassen</summary>
      <div class="panelbody">
        <div class="seg" id="scaleMode">
          <button type="button" class="segbtn on" data-m="area">Nach Grundfläche</button>
          <button type="button" class="segbtn" data-m="factor">Nach Faktor</button>
        </div>
        <div id="areaBox">
          <label>Die angezeigten Mengen gelten für diese Form</label>
          <div id="fromForm"></div>
          <label>Ich backe in dieser Form</label>
          <div id="toForm"></div>
        </div>
        <div id="factorBox" hidden>
          <label>Schnellauswahl (Anteil der Rezeptmenge)</label>
          <div class="chips" id="presets">${[['¼', 0.25], ['½', 0.5], ['¾', 0.75], ['1½', 1.5], ['2×', 2], ['3×', 3]]
            .map(([l, v]) => `<button type="button" class="chip" data-v="${v}">${l}</button>`).join('')}</div>
          <label for="factorIn">Oder eigener Faktor (z. B. 0,5 für die halbe Menge)</label>
          <input id="factorIn" inputmode="decimal" value="0,5">
        </div>
        <div class="hint" id="scaleInfo" style="margin-top:12px"></div>
        <ul class="ing" id="scaled"></ul>
        <div class="hint" id="scaleNote"></div>
        <button class="btn secondary" id="saveVar" hidden>Als weitere Form in diesem Rezept speichern</button>
        <button class="btn secondary" id="saveNew" hidden>Als eigenes Rezept speichern</button>
      </div>
    </details>` : ''}
    ${lines(r.steps).length ? `<h3>Zubereitung</h3><ol class="steps">${lines(r.steps).map((l) => `<li>${esc(strip(l))}</li>`).join('')}</ol>` : ''}
    ${r.notes ? `<h3>Notizen</h3><div class="notes">${esc(r.notes)}</div>` : ''}
    ${idx > 0 ? `<a class="btn secondary" href="#/var/${esc(id)}/${esc(cur.id)}">Diese Form bearbeiten</a>` : ''}
    <a class="btn secondary" href="#/edit/${esc(id)}">Rezept bearbeiten</a>
    <button class="btn danger" id="del">Rezept löschen</button>`;

  $('#formsRow').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.id === 'addForm') { state.variantDraft = null; location.hash = `#/var/${id}/new`; return; }
    state.sel[id] = b.dataset.f;
    viewDetail(id);
  });
  $('#del').onclick = async () => {
    const n = (r.variants || []).length;
    const q = n ? `„${r.title}“ mit allen ${n + 1} Formen wirklich löschen?` : `„${r.title}“ wirklich löschen?`;
    if (confirm(q)) { await deleteRecipe(r.id); location.hash = '#/'; }
  };
  if (ing.length) setupScale(r, cur, idx);
}

// Mengen umrechnen: entweder über die Grundfläche der Form oder über einen vorgegebenen Faktor
function setupScale(r, cur, curIdx) {
  const same = { type: cur.formType || '', a: cur.formA || '', b: cur.formB || '' };
  const fromW = formWidget($('#fromForm'), same);
  const toW = formWidget($('#toForm'), same);
  let mode = 'area';
  let result = null;

  const markPresets = () => {
    const c = parseNum($('#factorIn').value);
    document.querySelectorAll('#presets .chip').forEach((b) => b.classList.toggle('on', Math.abs(+b.dataset.v - c) < 1e-9));
  };

  const update = () => {
    const info = $('#scaleInfo'), list = $('#scaled'), note = $('#scaleNote');
    list.innerHTML = ''; note.textContent = ''; $('#saveVar').hidden = true; $('#saveNew').hidden = true; result = null;
    let f;
    let meta = {};
    if (mode === 'area') {
      const ff = fromW.get();
      const tf = toW.get();
      const aF = formArea(ff.type, ff.a, ff.b);
      const aT = formArea(tf.type, tf.a, tf.b);
      if (!aF) { info.textContent = 'Bitte oben die Form samt Maßen angeben, für die die Mengen gelten.'; return; }
      if (!aT) { info.textContent = 'Bitte die neue Form samt Maßen angeben.'; return; }
      if ((ff.type === 'count') !== (tf.type === 'count')) {
        info.textContent = 'Zwischen Muffins/Stücken und Backformen kann ich nicht umrechnen. Bitte beide gleich wählen.';
        return;
      }
      f = aT / aF;
      const unit = ff.type === 'count' ? 'Stück' : 'cm²';
      info.textContent = `Faktor ×${fmtDec(f)} (${Math.round(aF)} → ${Math.round(aT)} ${unit})`;
      meta = { ff, tf };
    } else {
      markPresets();
      f = parseNum($('#factorIn').value);
      if (!f) { info.textContent = 'Bitte einen Faktor größer als 0 eingeben.'; return; }
      info.textContent = `Faktor ×${fmtDec(f)}`;
    }
    const out = lines(cur.ingredients).map((l) => scaleLine(l, f));
    list.innerHTML = ingItems(out.map((o) => o.text));
    if (Math.abs(f - 1) > 0.005) {
      note.textContent = (mode === 'area'
        ? 'Annahme: Der Teig soll gleich hoch werden. '
        : 'Bei geänderter Menge ggf. Form, Backzeit und Temperatur anpassen. ')
        + 'Mengen in der Zubereitung sind nicht umgerechnet. Backzeit und Temperatur bitte prüfen (Stäbchenprobe). Zutaten ohne Zahl am Anfang bleiben unverändert.';
      $('#saveVar').hidden = mode !== 'area';
      $('#saveNew').hidden = false;
      result = { f, mode, ...meta, ingredients: out.map((o) => o.text).join('\n') };
    }
  };

  fromW.onChange(update);
  toW.onChange(update);
  $('#factorIn').addEventListener('input', update);
  $('#presets').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-v]');
    if (!b) return;
    $('#factorIn').value = fmtDec(+b.dataset.v);
    update();
  });
  $('#scaleMode').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-m]');
    if (!b) return;
    mode = b.dataset.m;
    document.querySelectorAll('#scaleMode .segbtn').forEach((x) => x.classList.toggle('on', x === b));
    $('#areaBox').hidden = mode !== 'area';
    $('#factorBox').hidden = mode !== 'factor';
    update();
  });
  update();

  // Umgerechnete Mengen als weitere Backform im selben Rezept ablegen
  $('#saveVar').onclick = async () => {
    if (!result || result.mode !== 'area') return;
    const sig = (t, a, b) => `${t}|${+a || 0}|${+b || 0}`;
    const target = sig(result.tf.type, result.tf.a, result.tf.b);
    const forms = getForms(r);
    const dup = forms.findIndex((f) => sig(f.formType, f.formA, f.formB) === target);
    if (dup === 0) { alert('Für diese Form gelten bereits die Hauptmengen des Rezepts.'); return; }
    if (dup > 0 && !confirm('Für diese Form gibt es schon eine Version. Ersetzen?')) return;
    const v = {
      id: dup > 0 ? forms[dup].id : newId(),
      formType: result.tf.type, formA: result.tf.a || '', formB: result.tf.b || '',
      portions: '', time: cur.time || '', temp: cur.temp || '', mode: cur.mode || '',
      ingredients: result.ingredients,
    };
    r.variants = dup > 0 ? (r.variants || []).map((x) => (x.id === v.id ? v : x)) : [...(r.variants || []), v];
    r.updated = Date.now();
    await saveRecipe(r);
    state.sel[r.id] = v.id;
    viewDetail(r.id);
  };

  // Umgerechnete Mengen als eigenständiges neues Rezept speichern
  $('#saveNew').onclick = async () => {
    if (!result) return;
    const now = Date.now();
    const factorName = result.f === 0.5 ? 'halbe Menge' : result.f === 2 ? 'doppelte Menge' : `×${fmtDec(result.f)}`;
    const rec = {
      ...r, id: newId(), variants: [], ingredients: result.ingredients, created: now, updated: now,
      formType: cur.formType || '', formA: cur.formA || '', formB: cur.formB || '',
      mode: cur.mode || '', portions: cur.portions || '', time: cur.time || '', temp: cur.temp || '',
    };
    if (result.mode === 'area') {
      rec.title = `${r.title} (${formText(result.tf.type, result.tf.a, result.tf.b)})`;
      rec.formType = result.tf.type; rec.formA = result.tf.a || ''; rec.formB = result.tf.b || '';
      rec.portions = '';
      const from = formText(result.ff.type, result.ff.a, result.ff.b);
      rec.notes = [r.notes, `Umgerechnet${from ? ' von ' + from : ''}, Faktor ×${fmtDec(result.f)}.`].filter(Boolean).join('\n');
    } else {
      rec.title = `${r.title} (${factorName})`;
      rec.notes = [r.notes, `Umgerechnet mit Faktor ×${fmtDec(result.f)} vom Originalrezept.`].filter(Boolean).join('\n');
    }
    await saveRecipe(rec);
    location.hash = '#/r/' + rec.id;
  };
}

/* ================= Ansicht: Rezept bearbeiten / neu ================= */
async function viewEdit(id) {
  const isNew = id === 'new';
  let r;
  if (isNew) {
    r = state.draft || {};
  } else {
    r = await getRecipe(id);
    if (!r) { location.hash = '#/'; return; }
  }
  const v = (k) => (r[k] ?? '');
  setBar(isNew ? 'Neues Rezept' : 'Bearbeiten', isNew ? '#/' : '#/r/' + id);

  view.innerHTML = `
    <form id="f" autocomplete="off">
      <label for="title-in">Titel</label>
      <input id="title-in" name="title" value="${esc(v('title'))}" placeholder="z. B. Marmorkuchen" required>
      <div class="row">
        <div><label>Art</label>${selectHtml('kind', KINDS, v('kind'))}</div>
        <div><label>Backmodus</label>${selectHtml('mode', MODES, v('mode'))}</div>
      </div>
      <label>Kuchenform</label>
      <div id="formW"></div>
      <div class="row3">
        <div><label>Portionen</label><input name="portions" value="${esc(v('portions'))}" placeholder="12 Stück"></div>
        <div><label>Backzeit</label><input name="time" value="${esc(v('time'))}" placeholder="45 Min."></div>
        <div><label>Temperatur</label><input name="temp" value="${esc(v('temp'))}" placeholder="180 °C"></div>
      </div>
      <label>Zutaten (eine pro Zeile; Gruppen mit Überschrift wie „Für den Teig:“)</label>
      <textarea name="ingredients" rows="8">${esc(v('ingredients'))}</textarea>
      <label>Zubereitung (ein Schritt pro Zeile)</label>
      <textarea name="steps" rows="10">${esc(v('steps'))}</textarea>
      <label>Notizen</label>
      <textarea name="notes" rows="3">${esc(v('notes'))}</textarea>
      <label>Foto vom fertigen Kuchen</label>
      <div id="photoBox"></div>
      <label class="btn secondary" for="cakePhoto" id="photoBtn" style="margin-top:8px"></label>
      <input id="cakePhoto" type="file" accept="image/*">
      ${r.raw ? `<details><summary>Erkannter Originaltext (zum Vergleichen)</summary><pre>${esc(r.raw)}</pre></details>` : ''}
      <button class="btn" type="submit">Speichern</button>
    </form>`;

  const formW = formWidget($('#formW'), { type: r.formType || '', a: r.formA || '', b: r.formB || '' });

  let photo = r.photo || '';
  const drawPhoto = () => {
    $('#photoBox').innerHTML = photo
      ? `<img class="cake" src="${photo}" alt="Foto"><button type="button" class="btn danger" id="rmPhoto" style="margin-top:8px">Foto entfernen</button>`
      : '';
    $('#photoBtn').textContent = photo ? '🎂 Anderes Foto wählen' : '🎂 Foto aufnehmen / auswählen';
    const rm = $('#rmPhoto');
    if (rm) rm.onclick = () => { photo = ''; drawPhoto(); };
  };
  drawPhoto();
  $('#cakePhoto').onchange = async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try { photo = await resizePhoto(file); drawPhoto(); } catch (err) { alert('Das Foto konnte nicht gelesen werden.'); }
  };

  $('#f').onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const now = Date.now();
    const form = formW.get();
    const rec = {
      ...(isNew ? {} : r),
      id: isNew ? newId() : r.id,
      title: (fd.get('title') || '').trim() || 'Ohne Titel',
      kind: fd.get('kind') || '',
      mode: fd.get('mode') || '',
      formType: form.type,
      formA: form.a || '',
      formB: form.b || '',
      portions: fd.get('portions').trim(),
      time: fd.get('time').trim(),
      temp: fd.get('temp').trim(),
      ingredients: fd.get('ingredients').trim(),
      steps: fd.get('steps').trim(),
      notes: fd.get('notes').trim(),
      photo,
      created: isNew ? now : r.created || now,
      updated: now,
    };
    delete rec.raw;
    try {
      await saveRecipe(rec);
    } catch (err) {
      alert('Speichern fehlgeschlagen: ' + (err && err.message ? err.message : err));
      return;
    }
    state.draft = null;
    location.hash = '#/r/' + rec.id;
  };
}

/* ================= Ansicht: Backform zu einem Rezept hinzufügen / bearbeiten ================= */
async function viewVariant(rid, vid) {
  const r = await getRecipe(rid);
  if (!r) { location.hash = '#/'; return; }
  const isNew = vid === 'new';
  let v;
  if (isNew) {
    const vd = state.variantDraft && state.variantDraft.rid === rid ? state.variantDraft.data : null;
    v = vd ? { ...vd } : { mode: r.mode || '' };
  } else {
    v = (r.variants || []).find((x) => x.id === vid);
    if (!v) { location.hash = '#/r/' + rid; return; }
  }
  const g = (k) => (v[k] ?? '');
  setBar(isNew ? 'Weitere Backform' : 'Backform bearbeiten', '#/r/' + rid);

  view.innerHTML = `
    <p class="hint">Gehört zum Rezept <b>${esc(r.title)}</b>. Titel, Zubereitung, Notizen und Foto bleiben beim Rezept. Hier legst du die Form und die dazu passenden Mengen fest.</p>
    <form id="f" autocomplete="off">
      <label>Kuchenform</label>
      <div id="formW"></div>
      <div class="row">
        <div><label>Backmodus</label>${selectHtml('mode', MODES, g('mode'))}</div>
        <div><label>Portionen</label><input name="portions" value="${esc(g('portions'))}" placeholder="12 Stück"></div>
      </div>
      <div class="row">
        <div><label>Backzeit</label><input name="time" value="${esc(g('time'))}" placeholder="45 Min."></div>
        <div><label>Temperatur</label><input name="temp" value="${esc(g('temp'))}" placeholder="180 °C"></div>
      </div>
      <label>Zutaten (eine pro Zeile; Gruppen mit Überschrift wie „Für den Teig:“)</label>
      <textarea name="ingredients" rows="10">${esc(g('ingredients'))}</textarea>
      ${v.raw ? `<details><summary>Erkannter Originaltext (zum Vergleichen)</summary><pre>${esc(v.raw)}</pre></details>` : ''}
      <button class="btn" type="submit">Speichern</button>
      ${isNew ? '' : '<button type="button" class="btn danger" id="delVar">Diese Form löschen</button>'}
    </form>`;

  const formW = formWidget($('#formW'), { type: v.formType || '', a: v.formA || '', b: v.formB || '' });

  $('#f').onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const form = formW.get();
    if (!form.type) { alert('Bitte eine Kuchenform wählen, damit du das Rezept später danach auswählen kannst.'); return; }
    const rec = {
      id: isNew ? newId() : v.id,
      formType: form.type, formA: form.a || '', formB: form.b || '',
      mode: fd.get('mode') || '',
      portions: fd.get('portions').trim(), time: fd.get('time').trim(), temp: fd.get('temp').trim(),
      ingredients: fd.get('ingredients').trim(),
    };
    const sig = (f) => `${f.formType}|${+f.formA || 0}|${+f.formB || 0}`;
    const clash = getForms(r).some((f) => f.id !== (isNew ? null : v.id) && sig(f) === sig(rec));
    if (clash && !confirm('Für diese Form gibt es schon eine Version. Trotzdem speichern?')) return;
    r.variants = isNew ? [...(r.variants || []), rec] : (r.variants || []).map((x) => (x.id === v.id ? rec : x));
    r.updated = Date.now();
    try { await saveRecipe(r); } catch (err) { alert('Speichern fehlgeschlagen: ' + (err && err.message ? err.message : err)); return; }
    state.sel[rid] = rec.id;
    state.variantDraft = null;
    state.draft = null;
    location.hash = '#/r/' + rid;
  };

  const del = $('#delVar');
  if (del) del.onclick = async () => {
    if (!confirm('Diese Backform wirklich löschen?')) return;
    r.variants = (r.variants || []).filter((x) => x.id !== v.id);
    r.updated = Date.now();
    await saveRecipe(r);
    state.sel[rid] = 'main';
    location.hash = '#/r/' + rid;
  };
}

/* ================= Ansicht: Ähnliches Rezept gefunden ================= */
function viewMerge() {
  const d = state.draft;
  if (!d || !state.matches.length) { location.hash = '#/'; return; }
  setBar('Ähnliches Rezept', '#/scan');
  const ft = formText(d.formType, d.formA, d.formB);
  view.innerHTML = `
    <p>Das gescannte Rezept <b>${esc(d.title || 'Ohne Titel')}</b>${ft ? ` (${esc(ft)})` : ''} ähnelt einem vorhandenen Rezept. Soll es dort als weitere Backform hinzugefügt werden? So bleibt die Liste übersichtlich, und die Form wählst du später im Rezept aus.</p>
    <ul class="cards">${state.matches.map((m) => {
      const forms = getForms(m).map(formLabel).join(' · ');
      return `<li class="card"><div class="t">${esc(m.title)}</div><div class="m">Vorhandene Formen: ${esc(forms)}</div>
        <button type="button" class="btn" data-add="${esc(m.id)}">Zu „${esc(m.title)}“ hinzufügen</button></li>`;
    }).join('')}</ul>
    <button type="button" class="btn secondary" id="asNew">Nein, als neues Rezept anlegen</button>
    <p class="hint">Übernommen werden Form, Zutaten, Portionen, Backzeit, Temperatur und Backmodus. Titel, Zubereitung und Notizen des vorhandenen Rezepts bleiben unverändert. Du kannst alles vor dem Speichern prüfen.</p>`;

  view.querySelectorAll('[data-add]').forEach((b) => {
    b.onclick = () => {
      state.variantDraft = { rid: b.dataset.add, data: {
        formType: d.formType || '', formA: d.formA || '', formB: d.formB || '',
        mode: d.mode || '', portions: d.portions || '', time: d.time || '', temp: d.temp || '',
        ingredients: d.ingredients || '', raw: d.raw || '' } };
      location.hash = `#/var/${b.dataset.add}/new`;
    };
  });
  $('#asNew').onclick = () => { location.hash = '#/edit/new'; };
}

// Nach dem Scannen: erst prüfen, ob es das Rezept (in anderer Form) schon gibt
async function finishScan(draft) {
  state.draft = draft;
  state.variantDraft = null;
  const found = findMatches(draft, await allRecipes());
  state.matches = found.map((x) => x.r);
  location.hash = state.matches.length ? '#/merge' : '#/edit/new';
}

/* ================= Texterkennung offline (nur Druckschrift) ================= */
let worker = null;
let onProgress = null;

async function getWorker() {
  if (typeof Tesseract === 'undefined') {
    throw new Error('Die Texterkennung ist noch nicht geladen. Bitte einmal mit Internetverbindung öffnen.');
  }
  if (!worker) {
    worker = await Tesseract.createWorker('deu', 1, { logger: (m) => onProgress && onProgress(m) });
  }
  return worker;
}

// Foto verkleinern und Kontrast erhöhen: schneller und genauer
async function prepareImage(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const max = 2200;
    const scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.naturalWidth * scale);
    canvas.height = Math.round(img.naturalHeight * scale);
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const px = data.data;
    for (let i = 0; i < px.length; i += 4) {
      const g = 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
      const c = Math.max(0, Math.min(255, (g - 128) * 1.35 + 128));
      px[i] = px[i + 1] = px[i + 2] = c;
    }
    ctx.putImageData(data, 0, 0);
    return canvas;
  } finally {
    URL.revokeObjectURL(url);
  }
}

// Erkannten Text grob in Titel, Zutaten, Schritte usw. aufteilen (Vorschlag, wird danach von Hand korrigiert)
function parseRecipe(text) {
  const rec = { title: '', kind: '', mode: '', formType: '', formA: '', formB: '', portions: '', time: '', temp: '', ingredients: '', steps: '', notes: '', raw: text.trim() };
  const all = text.split(/\r?\n/).map((l) => l.replace(/\s+/g, ' ').trim()).filter((l) => l.length > 1);
  if (!all.length) return rec;

  rec.title = all[0];
  rec.kind = guessKind(rec.title);
  const rest = all.slice(1);

  const mTemp = text.match(/(\d{2,3})\s*°\s*C?/);
  if (mTemp) rec.temp = mTemp[1] + ' °C';
  const mPort = text.match(/für\s*(\d+)\s*(portionen?|personen|stücke?)|(\d+)\s*(portionen?|personen)/i);
  if (mPort) rec.portions = mPort[1] ? `${mPort[1]} ${mPort[2]}` : `${mPort[3]} ${mPort[4]}`;
  const mTime = text.match(/backzeit:?\s*(?:ca\.?\s*)?(\d+(?:\s*[-–]\s*\d+)?)\s*min/i);
  if (mTime) rec.time = mTime[1] + ' Min.';

  if (/ober[\s-]*(?:\/|und|u\.)?\s*unterhitze/i.test(text)) rec.mode = 'Ober-/Unterhitze';
  else if (/umluft|heißluft/i.test(text)) rec.mode = 'Umluft';
  else if (/unterhitze/i.test(text)) rec.mode = 'Unterhitze';

  let mf;
  if ((mf = text.match(/(\d{2})\s*[x×]\s*(\d{2})\s*cm/i))) { rec.formType = 'rect'; rec.formA = +mf[1]; rec.formB = +mf[2]; }
  else if ((mf = text.match(/(?:springform|tortenform|form)[^\d\n]{0,15}(\d{2})\s*cm/i)) || (mf = text.match(/(\d{2})\s*cm\s*[-–]?\s*(?:springform|tortenform|form)/i)) || (mf = text.match(/[Øø]\s*(\d{2})\s*cm/))) {
    rec.formType = 'round'; rec.formA = +mf[1];
  }

  const stepHead = /^(zubereitung|anleitung|zubereitungsschritte|backanleitung|so wird'?s gemacht|und so geht'?s)\s*:?$/i;
  let si = rest.findIndex((l) => stepHead.test(l));
  if (si === -1) {
    const looksLikeIngredient = (l) => /^(\d|[½¼¾⅓⅔]|eine?n?\b|etwas\b|prise\b)/i.test(l) && l.length < 70;
    let seen = false;
    si = rest.findIndex((l) => {
      if (looksLikeIngredient(l)) { seen = true; return false; }
      return seen && l.length >= 50;
    });
  }
  const ing = (si === -1 ? rest : rest.slice(0, si)).filter((l) => !/^zutaten\s*:?$/i.test(l));
  const steps = (si === -1 ? [] : rest.slice(si)).filter((l) => !stepHead.test(l));
  rec.ingredients = ing.join('\n');
  rec.steps = steps.join('\n');
  return rec;
}

/* ================= KI-Erkennung mit Gemini (online) ================= */
const GEMINI_DEFAULT_MODEL = 'gemini-3.8-flash';
const GEMINI_PROMPT =
  'Du liest ein deutsches Backrezept (handgeschrieben oder gedruckt) von einem oder mehreren Fotos. ' +
  'Die Fotos sind die aufeinanderfolgenden Seiten desselben Rezepts, jeweils mit "Seite N" beschriftet. ' +
  'Übertrage das Rezept so genau wie möglich und erfinde nichts. ' +
  'Mengen und Einheiten exakt übernehmen (z. B. 250 g, 1 TL, ½ Pck.). ' +
  'Wörter, die du nicht sicher lesen kannst, mit [?] markieren. ' +
  'title: Name des Rezepts. ' +
  'kind: genau eines von Kuchen, Torte, Plätzchen, Brot, Sonstiges, passend zum Rezept. ' +
  'mode: Backofen-Betriebsart, genau eines von Ober-/Unterhitze, Umluft, Unterhitze, Oberhitze, Grill; nur wenn im Rezept angegeben, sonst leer. ' +
  'formType: Kuchenform, nur wenn im Rezept angegeben, sonst leer: round (Spring-/Tortenform), rect (Kastenform, Backblech, Auflaufform), ring (Gugelhupf, Kranzform) oder count (Muffins oder Anzahl Stücke). ' +
  'formA und formB: Maße in cm, sonst 0. round: Durchmesser in formA. rect: Länge in formA, Breite in formB. ring: Außendurchmesser in formA, Innendurchmesser in formB. count: Anzahl in formA. ' +
  'portions: Menge oder Portionen, nur wenn angegeben, sonst leer. ' +
  'time: Backzeit, nur wenn angegeben, sonst leer. temp: Backtemperatur, nur wenn angegeben, sonst leer. ' +
  'ingredients: eine Zutat pro Eintrag inklusive Menge. ' +
  'Gliedert das Rezept die Zutaten in Teile (z. B. Teig, Füllung, Belag, Guss), setze vor jede Gruppe einen eigenen Eintrag als Überschrift, der mit einem Doppelpunkt endet (z. B. "Für den Teig:"), und führe darunter die Zutaten dieser Gruppe auf. Kommt dieselbe Zutat in mehreren Gruppen vor, führe sie in jeder Gruppe mit der jeweiligen Menge getrennt auf. Erfinde keine Überschriften, wenn das Rezept keine Gruppen hat. ' +
  'steps: ein Arbeitsschritt pro Eintrag, ohne Nummerierung. ' +
  'notes: zusätzliche Tipps oder Anmerkungen aus dem Rezept, sonst leer. ' +
  'transcription: der gesamte gelesene Text unverändert in der Reihenfolge der Seiten.';

const GEMINI_SCHEMA = {
  type: 'OBJECT',
  properties: {
    title: { type: 'STRING' },
    kind: { type: 'STRING' },
    mode: { type: 'STRING' },
    formType: { type: 'STRING' },
    formA: { type: 'NUMBER' },
    formB: { type: 'NUMBER' },
    portions: { type: 'STRING' },
    time: { type: 'STRING' },
    temp: { type: 'STRING' },
    ingredients: { type: 'ARRAY', items: { type: 'STRING' } },
    steps: { type: 'ARRAY', items: { type: 'STRING' } },
    notes: { type: 'STRING' },
    transcription: { type: 'STRING' },
  },
  required: ['title', 'ingredients', 'steps'],
};

// Foto verkleinern und als JPEG (Base64) für die KI aufbereiten (in Farbe, ohne Filter)
async function imageToBase64(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const max = 1800;
    const scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.naturalWidth * scale);
    canvas.height = Math.round(img.naturalHeight * scale);
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.85).split(',')[1];
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function recognizeWithGemini(files, onStatus) {
  const say = onStatus || (() => {});
  const key = (localStorage.getItem('geminiKey') || '').trim();
  if (!key) throw new Error('Es ist noch kein Gemini-Schlüssel hinterlegt. Bitte unter „Einstellungen“ eintragen.');
  if (!navigator.onLine) throw new Error('Keine Internetverbindung. Für die KI-Erkennung wird Internet benötigt.');
  const model = (localStorage.getItem('geminiModel') || GEMINI_DEFAULT_MODEL).trim();

  const parts = [];
  const list = files.slice(0, MAX_PAGES);
  for (let i = 0; i < list.length; i++) {
    say(`Seite ${i + 1} von ${list.length} wird vorbereitet …`);
    parts.push({ text: `Seite ${i + 1}:` });
    parts.push({ inline_data: { mime_type: 'image/jpeg', data: await imageToBase64(list[i]) } });
  }
  parts.push({ text: GEMINI_PROMPT });
  say(`${list.length} Seite(n) werden an die KI gesendet und gelesen … das kann bis zu einer Minute dauern.`);

  const body = {
    contents: [{ parts }],
    generationConfig: { temperature: 0.1, responseMimeType: 'application/json', responseSchema: GEMINI_SCHEMA },
  };

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
  const callModel = async (m) => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 180000);
    try {
      const res = await fetch(`${BASE}/${encodeURIComponent(m)}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify(body),
        signal: ctrl.signal,
      });
      let json = null;
      try { json = await res.json(); } catch (e) { /* ignorieren */ }
      return { res, json, model: m };
    } catch (e) {
      return { netError: e && e.name === 'AbortError' ? 'timeout' : 'offline', model: m };
    } finally {
      clearTimeout(timer);
    }
  };
  // Andere Flash-Modelle, die dieser Schlüssel nutzen darf (neueste zuerst, "lite" zuletzt)
  const fallbackModels = async (tried) => {
    try {
      const res = await fetch(`${BASE}?pageSize=200`, { headers: { 'x-goog-api-key': key } });
      if (!res.ok) return [];
      const j = await res.json();
      return (j.models || [])
        .filter((x) => (x.supportedGenerationMethods || []).includes('generateContent') && /flash/i.test(x.name)
          && !/image|tts|audio|live|embed|native|computer|robot|aqa|imagen|veo/i.test(x.name))
        .map((x) => String(x.name).replace(/^models\//, ''))
        .filter((n) => !tried.includes(n))
        .sort((a, b) => (/lite/i.test(a) - /lite/i.test(b)) || b.localeCompare(a, 'en', { numeric: true }))
        .slice(0, 3);
    } catch (e) { return []; }
  };

  // Bei Überlastung (5xx) erneut versuchen, dann auf andere Modelle ausweichen
  const OVERLOAD = [500, 502, 503, 504];
  const tried = [];
  let queue = [model];
  let listed = false;
  let last = null;
  let result = null;
  for (let qi = 0; qi < queue.length; qi++) {
    const m = queue[qi];
    tried.push(m);
    for (let attempt = 0; attempt < 3; attempt++) {
      if (attempt > 0) {
        say(`Google ist gerade überlastet. Neuer Versuch ${attempt + 1} von 3 mit ${m} …`);
        await sleep(attempt * 3000);
      }
      last = await callModel(m);
      if (last.netError || !OVERLOAD.includes(last.res.status)) break;
    }
    if (last.netError) break;
    if (last.res.ok) { result = last; break; }
    if (![...OVERLOAD, 429, 404].includes(last.res.status)) break;
    if (!listed) {
      listed = true;
      say(`Modell ${m} ist gerade nicht verfügbar. Suche ein anderes Modell …`);
      queue = queue.concat(await fallbackModels(tried));
    }
    if (qi + 1 < queue.length) say(`Wechsle auf Modell ${queue[qi + 1]} …`);
  }

  if (!result) {
    if (last.netError === 'timeout') throw new Error('Google hat zu lange gebraucht. Bitte mit weniger Seiten erneut versuchen.');
    if (last.netError) throw new Error('Keine Verbindung zu Google. Bitte Internet prüfen und erneut versuchen.');
    const st = last.res.status;
    const msg = (last.json && last.json.error && last.json.error.message) || '';
    if (st === 400 && /api key/i.test(msg)) throw new Error('Der Gemini-Schlüssel ist ungültig. Bitte in den Einstellungen prüfen.');
    if (st === 402) throw new Error('Google meldet aufgebrauchtes Prepaid-Guthaben. Erstelle einen Schlüssel in einem Projekt ohne Abrechnung. ' + msg);
    if (st === 403) throw new Error('Zugriff verweigert. Prüfe den Schlüssel und ob dein Land die Gemini-API nutzen darf. ' + msg);
    if (st === 404) throw new Error(`Das Modell „${model}“ gibt es nicht (mehr) und es wurde kein Ersatz gefunden. Trage in den Einstellungen ein aktuelles Gemini-Flash-Modell ein.`);
    if (st === 413) throw new Error('Die Fotos sind zusammen zu groß. Bitte mit weniger Seiten erneut versuchen.');
    if (st === 429) throw new Error(`Das kostenlose Limit ist gerade erreicht (versucht: ${tried.join(', ')}). Bitte in einigen Minuten erneut versuchen.`);
    if (OVERLOAD.includes(st)) throw new Error(`Google ist gerade überlastet (versucht: ${tried.join(', ')}). Bitte in ein paar Minuten erneut versuchen.`);
    throw new Error(`Fehler von Google (${st}). ${msg}`);
  }
  const json = result.json;

  const cand = json && json.candidates && json.candidates[0];
  if (!cand) {
    const why = json && json.promptFeedback && json.promptFeedback.blockReason;
    throw new Error(why ? `Google hat die Anfrage blockiert (${why}).` : 'Google hat keine Antwort geliefert.');
  }
  const text = (cand.content && cand.content.parts || []).filter((p) => p.text && !p.thought).map((p) => p.text).join('');
  let data;
  try {
    data = JSON.parse(text.replace(/^```(?:json)?\s*|\s*```$/g, ''));
  } catch (e) {
    throw new Error(cand.finishReason === 'MAX_TOKENS'
      ? 'Die Antwort wurde zu lang. Bitte mit weniger Seiten auf einmal erneut versuchen.'
      : 'Die Antwort von Google konnte nicht gelesen werden. Bitte erneut versuchen.');
  }
  const arr = (x) => (Array.isArray(x) ? x : String(x || '').split(/\r?\n/)).map((s) => String(s).trim()).filter(Boolean);
  const str = (x) => String(x || '').trim();
  const num = (x) => { const n = parseNum(x); return n || ''; };
  const formType = normFormType(data.formType);
  return {
    title: str(data.title),
    kind: normChoice(data.kind, KINDS) || guessKind(data.title),
    mode: normMode(data.mode),
    formType,
    formA: formType ? num(data.formA) : '',
    formB: formType === 'rect' || formType === 'ring' ? num(data.formB) : '',
    portions: str(data.portions),
    time: str(data.time),
    temp: str(data.temp),
    ingredients: arr(data.ingredients).join('\n'),
    steps: arr(data.steps).join('\n'),
    notes: str(data.notes),
    raw: str(data.transcription),
  };
}

/* ================= Ansicht: Abfotografieren (mehrere Seiten) ================= */
function viewScan() {
  setBar('Rezept scannen', '#/');
  const hasKey = !!(localStorage.getItem('geminiKey') || '').trim();
  view.innerHTML = `
    <p class="hint">Mehrseitiges Rezept? Füge es Seite für Seite hinzu: mit der Kamera (jeweils eine Seite) oder aus der Mediathek (auch mehrere Fotos auf einmal). Bis zu ${MAX_PAGES} Seiten. Achte auf gutes Licht und halte das Handy gerade über das Blatt.</p>
    <label class="btn secondary" for="photo" id="addLbl" style="margin-top:12px"></label>
    <input id="photo" type="file" accept="image/*" multiple>
    <div id="pages"></div>
    <progress id="prog" max="1" value="0" hidden></progress>
    <div class="status" id="status"></div>

    <button class="btn" id="ai" disabled>✨ Mit KI erkennen (Handschrift, online)</button>
    <p class="hint" id="aiHint">${hasKey
      ? 'Alle Seiten werden zur Erkennung an Google (Gemini) gesendet. Internet nötig.'
      : 'Dafür brauchst du einen kostenlosen Gemini-Schlüssel. <a href="#/settings" style="color:var(--accent)">Jetzt unter Einstellungen eintragen</a>'}</p>

    <button class="btn secondary" id="go" disabled>Offline erkennen (nur Druckschrift)</button>

    <h3>Text einfügen</h3>
    <p class="hint">Oder füge schon erkannten Text ein, z. B. aus der Texterkennung des iPhones (im Textfeld lange drücken, „Text scannen“).</p>
    <textarea id="paste" rows="6" placeholder="Hier Text einfügen …"></textarea>
    <button class="btn secondary" id="usePaste" disabled>Text übernehmen</button>`;

  const pages = []; // { file, url }
  const status = (t) => { $('#status').textContent = t; };
  const setButtons = (on) => { $('#ai').disabled = !on; $('#go').disabled = !on; };

  const render = () => {
    $('#pages').innerHTML = pages.map((p, i) => `
      <div class="page">
        <div class="pagebar">
          <b>Seite ${i + 1}</b>
          <span>
            <button type="button" class="mini" data-act="up" data-i="${i}" ${i === 0 ? 'disabled' : ''} aria-label="Nach oben">↑</button>
            <button type="button" class="mini" data-act="down" data-i="${i}" ${i === pages.length - 1 ? 'disabled' : ''} aria-label="Nach unten">↓</button>
            <button type="button" class="mini" data-act="del" data-i="${i}" aria-label="Entfernen">✕</button>
          </span>
        </div>
        <img class="preview" alt="Seite ${i + 1}" src="${p.url}">
      </div>`).join('');
    $('#addLbl').textContent = pages.length ? '＋ Weitere Seite hinzufügen' : '📷 Seite fotografieren / auswählen';
    setButtons(pages.length > 0);
    $('#ai').textContent = pages.length > 1 ? `✨ ${pages.length} Seiten mit KI erkennen (online)` : '✨ Mit KI erkennen (Handschrift, online)';
    status(pages.length ? `${pages.length} Seite(n) bereit.` : '');
  };
  render();

  $('#photo').onchange = (e) => {
    const chosen = [...e.target.files];
    e.target.value = ''; // gleiche Datei darf erneut gewählt werden
    const room = MAX_PAGES - pages.length;
    chosen.slice(0, Math.max(0, room)).forEach((file) => pages.push({ file, url: URL.createObjectURL(file) }));
    render();
    if (chosen.length > room) status(`Es sind maximal ${MAX_PAGES} Seiten möglich. Überzählige Fotos wurden nicht hinzugefügt.`);
  };

  $('#pages').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-act]');
    if (!b) return;
    const i = +b.dataset.i;
    if (b.dataset.act === 'del') { URL.revokeObjectURL(pages[i].url); pages.splice(i, 1); }
    if (b.dataset.act === 'up' && i > 0) [pages[i - 1], pages[i]] = [pages[i], pages[i - 1]];
    if (b.dataset.act === 'down' && i < pages.length - 1) [pages[i + 1], pages[i]] = [pages[i], pages[i + 1]];
    render();
  });

  $('#paste').addEventListener('input', (e) => { $('#usePaste').disabled = !e.target.value.trim(); });
  $('#usePaste').onclick = () => finishScan(parseRecipe($('#paste').value));

  $('#ai').onclick = async () => {
    setButtons(false);
    try {
      await finishScan(await recognizeWithGemini(pages.map((p) => p.file), status));
    } catch (err) {
      status('Fehler: ' + err.message);
      setButtons(true);
    }
  };

  $('#go').onclick = async () => {
    const prog = $('#prog');
    setButtons(false);
    prog.hidden = false; prog.value = 0;
    try {
      let text = '';
      for (let i = 0; i < pages.length; i++) {
        status(`Seite ${i + 1} von ${pages.length}: wird vorbereitet …`);
        const canvas = await prepareImage(pages[i].file);
        onProgress = (m) => {
          if (m.status === 'recognizing text') {
            prog.value = m.progress;
            status(`Seite ${i + 1} von ${pages.length}: Text wird erkannt (${Math.round(m.progress * 100)} %)`);
          } else if (m.status && m.status.includes('loading')) {
            status('Texterkennung wird geladen (nur beim ersten Mal, einige MB) …');
          }
        };
        const w = await getWorker();
        const { data } = await w.recognize(canvas);
        text += data.text + '\n';
      }
      localStorage.setItem('ocrReady', '1');
      await finishScan(parseRecipe(text));
    } catch (err) {
      status('Fehler: ' + err.message);
      setButtons(true);
    } finally {
      prog.hidden = true;
    }
  };
}

/* ================= Ansicht: Einstellungen & Datensicherung ================= */
function viewSettings() {
  setBar('Einstellungen', '#/');
  const ready = localStorage.getItem('ocrReady') === '1';
  view.innerHTML = `
    <h3 style="margin-top:0">KI-Erkennung (Gemini, online)</h3>
    <p class="hint">Liest auch Handschrift. Der Schlüssel ist kostenlos: Öffne <b>aistudio.google.com/apikey</b> in Safari, melde dich mit deinem privaten Google-Konto an und erstelle einen API-Schlüssel in einem Projekt ohne Abrechnung. Kopiere ihn und füge ihn hier ein. Er wird nur auf diesem Gerät gespeichert.</p>
    <label for="gkey">Gemini-Schlüssel</label>
    <input id="gkey" type="password" autocomplete="off" autocapitalize="off" spellcheck="false" value="${esc(localStorage.getItem('geminiKey') || '')}" placeholder="AIza …">
    <label for="gmodel">Modell (bei Überlastung wechselt die App automatisch auf ein anderes)</label>
    <input id="gmodel" autocapitalize="off" spellcheck="false" value="${esc(localStorage.getItem('geminiModel') || GEMINI_DEFAULT_MODEL)}">
    <button class="btn" id="gsave">Speichern &amp; Schlüssel testen</button>
    <div class="status" id="gstatus"></div>
    <p class="hint">Hinweis: Fotos werden zur Erkennung an Google gesendet. In der kostenlosen Stufe darf Google die Daten laut Nutzungsbedingungen zur Verbesserung seiner Produkte verwenden.</p>

    <h3>Offline-Texterkennung (nur Druckschrift)</h3>
    <p class="hint" id="ocrInfo">${ready ? '✅ Bereit. Funktioniert auch ohne Internet.' : 'Einmalig mit Internet laden (ca. 15–20 MB). Danach funktioniert sie auch ohne Netz.'}</p>
    <button class="btn secondary" id="prep">${ready ? 'Erneut prüfen' : 'Jetzt vorbereiten'}</button>
    <div class="status" id="status"></div>

    <h3>Datensicherung</h3>
    <p class="hint">Die Rezepte (mit Fotos) liegen nur auf diesem Gerät. Mach regelmäßig eine Sicherung, falls das Handy ersetzt oder zurückgesetzt wird.</p>
    <button class="btn secondary" id="exp">Alle Rezepte sichern (Datei)</button>
    <label class="btn secondary" for="imp">Sicherung einlesen</label>
    <input id="imp" type="file" accept="application/json,.json">`;

  $('#gsave').onclick = async () => {
    const st = (t, err) => { const el = $('#gstatus'); el.textContent = t; el.className = 'status' + (err ? ' err' : ''); };
    const key = $('#gkey').value.trim();
    const model = $('#gmodel').value.trim() || GEMINI_DEFAULT_MODEL;
    try { localStorage.setItem('geminiKey', key); localStorage.setItem('geminiModel', model); } catch (e) { /* ignorieren */ }
    if (!key) { st('Schlüssel gespeichert (leer).'); return; }
    if (!navigator.onLine) { st('Gespeichert. Zum Testen wird Internet benötigt.'); return; }
    st('Wird getestet …');
    try {
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}`, { headers: { 'x-goog-api-key': key } });
      if (res.ok) st('✅ Gespeichert. Schlüssel und Modell funktionieren.');
      else if (res.status === 404) st(`Gespeichert, aber das Modell „${model}“ wurde nicht gefunden. Bitte ein aktuelles Gemini-Flash-Modell eintragen.`, true);
      else if (res.status === 400 || res.status === 403) st('Gespeichert, aber der Schlüssel wurde abgelehnt. Bitte prüfen.', true);
      else st(`Gespeichert. Test ergab Status ${res.status}.`, true);
    } catch (e) { st('Gespeichert, aber keine Verbindung zu Google.', true); }
  };

  $('#prep').onclick = async () => {
    const st = (t) => { $('#status').textContent = t; };
    try {
      st('Wird geladen …');
      onProgress = (m) => { if (m.status) st(m.status + (m.progress ? ` ${Math.round(m.progress * 100)} %` : '')); };
      await getWorker();
      localStorage.setItem('ocrReady', '1');
      $('#ocrInfo').textContent = '✅ Bereit. Funktioniert auch ohne Internet.';
      st('Fertig.');
    } catch (e) { st('Fehler: ' + e.message); }
  };

  $('#exp').onclick = async () => {
    const data = JSON.stringify({ app: 'backbuch', version: 2, recipes: await allRecipes() }, null, 2);
    const file = new File([data], `backbuch-${new Date().toISOString().slice(0, 10)}.json`, { type: 'application/json' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], title: 'Backbuch-Sicherung' }); return; } catch (e) { if (e.name === 'AbortError') return; }
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(file); a.download = file.name; a.click();
  };

  $('#imp').onchange = async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    try {
      const json = JSON.parse(await f.text());
      const list = json.recipes || [];
      for (const r of list) if (r && r.id && r.title !== undefined) await saveRecipe(r);
      alert(`${list.length} Rezept(e) eingelesen.`);
      location.hash = '#/';
    } catch (err) { alert('Die Datei konnte nicht gelesen werden.'); }
  };
}

/* ================= Start ================= */
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
route();
