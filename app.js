'use strict';

/* ================= Hilfsfunktionen ================= */
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const newId = () => (crypto.randomUUID ? crypto.randomUUID() : 'r' + Date.now() + Math.random().toString(16).slice(2));
const lines = (s) => String(s || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

const view = $('#view');
const state = { q: '', draft: null };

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
  const [, a, b] = parts;
  window.scrollTo(0, 0);
  try {
    if (a === 'r') await viewDetail(b);
    else if (a === 'edit') await viewEdit(b);
    else if (a === 'scan') viewScan();
    else if (a === 'settings') viewSettings();
    else await viewList();
  } catch (e) {
    view.innerHTML = `<p class="err">Fehler: ${esc(e.message)}</p>`;
  }
}
window.addEventListener('hashchange', route);

/* ================= Ansicht: Rezeptliste ================= */
async function viewList() {
  setBar('Backbuch', null, { label: '＋ Neu', fn: () => { state.draft = null; location.hash = '#/edit/new'; } });
  const recipes = (await allRecipes()).sort((a, b) => a.title.localeCompare(b.title, 'de'));

  view.innerHTML = `
    <input id="search" type="search" placeholder="Rezept suchen …" value="${esc(state.q)}">
    <ul class="cards" id="cards"></ul>
    <div id="empty" class="empty" hidden>
      <p>Noch keine Rezepte.<br>Fotografiere dein erstes Rezept ab oder tippe es ein.</p>
    </div>
    <a class="btn" href="#/scan">📷 Rezept abfotografieren</a>
    <a class="link" href="#/settings">Einstellungen &amp; Datensicherung</a>`;

  const draw = () => {
    const q = state.q.trim().toLowerCase();
    const hits = recipes.filter((r) => !q || (r.title + ' ' + r.ingredients).toLowerCase().includes(q));
    $('#cards').innerHTML = hits.map((r) => {
      const meta = [r.portions, r.time, r.temp].filter(Boolean).join(' · ');
      return `<li><a href="#/r/${esc(r.id)}"><div class="t">${esc(r.title)}</div>${meta ? `<div class="m">${esc(meta)}</div>` : ''}</a></li>`;
    }).join('');
    $('#empty').hidden = recipes.length > 0;
  };
  draw();
  $('#search').addEventListener('input', (e) => { state.q = e.target.value; draw(); });
}

/* ================= Ansicht: Rezept anzeigen ================= */
async function viewDetail(id) {
  const r = await getRecipe(id);
  if (!r) { location.hash = '#/'; return; }
  setBar('Rezept', '#/', { label: 'Bearbeiten', fn: () => { location.hash = '#/edit/' + id; } });

  const chips = [r.portions && '🍰 ' + r.portions, r.time && '⏱ ' + r.time, r.temp && '🌡 ' + r.temp].filter(Boolean);
  const strip = (l) => l.replace(/^(\d+[.)]|[-•*])\s*/, '');
  view.innerHTML = `
    <h2>${esc(r.title)}</h2>
    ${chips.length ? `<div class="chips">${chips.map((c) => `<span class="chip">${esc(c)}</span>`).join('')}</div>` : ''}
    ${lines(r.ingredients).length ? `<h3>Zutaten</h3><ul class="ing">${lines(r.ingredients).map((l) => `<li>${esc(l)}</li>`).join('')}</ul>` : ''}
    ${lines(r.steps).length ? `<h3>Zubereitung</h3><ol class="steps">${lines(r.steps).map((l) => `<li>${esc(strip(l))}</li>`).join('')}</ol>` : ''}
    ${r.notes ? `<h3>Notizen</h3><div class="notes">${esc(r.notes)}</div>` : ''}
    <a class="btn secondary" href="#/edit/${esc(r.id)}">Bearbeiten</a>
    <button class="btn danger" id="del">Rezept löschen</button>`;

  $('#del').onclick = async () => {
    if (confirm(`„${r.title}“ wirklich löschen?`)) { await deleteRecipe(r.id); location.hash = '#/'; }
  };
}

/* ================= Ansicht: Rezept bearbeiten / neu ================= */
async function viewEdit(id) {
  const isNew = id === 'new';
  let r;
  if (isNew) {
    r = state.draft || { title: '', portions: '', time: '', temp: '', ingredients: '', steps: '', notes: '' };
  } else {
    r = await getRecipe(id);
    if (!r) { location.hash = '#/'; return; }
  }
  setBar(isNew ? 'Neues Rezept' : 'Bearbeiten', isNew ? '#/' : '#/r/' + id);

  view.innerHTML = `
    <form id="f" autocomplete="off">
      <label for="title-in">Titel</label>
      <input id="title-in" name="title" value="${esc(r.title)}" placeholder="z. B. Marmorkuchen" required>
      <div class="row3">
        <div><label>Portionen</label><input name="portions" value="${esc(r.portions)}" placeholder="12 Stück"></div>
        <div><label>Backzeit</label><input name="time" value="${esc(r.time)}" placeholder="45 Min."></div>
        <div><label>Temperatur</label><input name="temp" value="${esc(r.temp)}" placeholder="180 °C"></div>
      </div>
      <label>Zutaten (eine pro Zeile)</label>
      <textarea name="ingredients" rows="8">${esc(r.ingredients)}</textarea>
      <label>Zubereitung (ein Schritt pro Zeile)</label>
      <textarea name="steps" rows="10">${esc(r.steps)}</textarea>
      <label>Notizen</label>
      <textarea name="notes" rows="3">${esc(r.notes)}</textarea>
      ${r.raw ? `<details><summary>Erkannter Originaltext (zum Vergleichen)</summary><pre>${esc(r.raw)}</pre></details>` : ''}
      <button class="btn" type="submit">Speichern</button>
    </form>`;

  $('#f').onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const now = Date.now();
    const rec = {
      id: isNew ? newId() : r.id,
      title: (fd.get('title') || '').trim() || 'Ohne Titel',
      portions: fd.get('portions').trim(),
      time: fd.get('time').trim(),
      temp: fd.get('temp').trim(),
      ingredients: fd.get('ingredients').trim(),
      steps: fd.get('steps').trim(),
      notes: fd.get('notes').trim(),
      created: isNew ? now : r.created || now,
      updated: now,
    };
    await saveRecipe(rec);
    state.draft = null;
    location.hash = '#/r/' + rec.id;
  };
}

/* ================= Texterkennung (offline, auf dem Gerät) ================= */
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
  const rec = { title: '', portions: '', time: '', temp: '', ingredients: '', steps: '', notes: '', raw: text.trim() };
  const all = text.split(/\r?\n/).map((l) => l.replace(/\s+/g, ' ').trim()).filter((l) => l.length > 1);
  if (!all.length) return rec;

  rec.title = all[0];
  const rest = all.slice(1);

  const mTemp = text.match(/(\d{2,3})\s*°\s*C?/);
  if (mTemp) rec.temp = mTemp[1] + ' °C';
  const mPort = text.match(/für\s*(\d+)\s*(portionen?|personen|stücke?)|(\d+)\s*(portionen?|personen)/i);
  if (mPort) rec.portions = mPort[1] ? `${mPort[1]} ${mPort[2]}` : `${mPort[3]} ${mPort[4]}`;
  const mTime = text.match(/backzeit:?\s*(?:ca\.?\s*)?(\d+(?:\s*[-–]\s*\d+)?)\s*min/i);
  if (mTime) rec.time = mTime[1] + ' Min.';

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

/* ================= Ansicht: Abfotografieren ================= */
function viewScan() {
  setBar('Rezept scannen', '#/');
  view.innerHTML = `
    <h3 style="margin-top:0">Handgeschriebenes Rezept (empfohlen)</h3>
    <p class="hint">Die Texterkennung deines iPhones (Live Text) arbeitet komplett offline und liest Handschrift viel besser als die Erkennung in der App.</p>
    <ol class="hint" style="padding-left:20px;margin:0">
      <li>Tippe unten in das Textfeld und halte den Finger darauf, bis ein Menü erscheint.</li>
      <li>Wähle <b>„Text scannen“</b> (Kamera-Symbol). Alternativ: Foto in der Fotos-App öffnen, auf den Text tippen, <b>„Alle auswählen“ → „Kopieren“</b>, dann hier <b>„Einfügen“</b>.</li>
      <li>Richte die Kamera auf das Rezept und tippe auf <b>„Einfügen“</b>.</li>
      <li>Tippe auf <b>„Text übernehmen“</b>. Die App sortiert Zutaten und Zubereitung, du korrigierst danach.</li>
    </ol>
    <textarea id="paste" rows="8" placeholder="Hier erkannten Text einfügen …"></textarea>
    <button class="btn" id="usePaste" disabled>Text übernehmen</button>

    <h3>Gedrucktes Rezept: per Foto</h3>
    <p class="hint">Fotografiere das Rezept ab oder wähle Fotos aus deiner Mediathek. Bei mehreren Seiten kannst du mehrere Fotos auswählen. Achte auf gutes Licht und halte das Handy gerade über das Blatt. Für Handschrift ist diese Erkennung nicht geeignet.</p>
    <label class="btn secondary" for="photo" style="margin-top:12px">📷 Foto aufnehmen / auswählen</label>
    <input id="photo" type="file" accept="image/*" multiple>
    <div id="previews"></div>
    <progress id="prog" max="1" value="0" hidden></progress>
    <div class="status" id="status"></div>
    <button class="btn" id="go" disabled>Text erkennen</button>`;

  let files = [];
  const status = (t) => { $('#status').textContent = t; };

  $('#paste').addEventListener('input', (e) => { $('#usePaste').disabled = !e.target.value.trim(); });
  $('#usePaste').onclick = () => {
    state.draft = parseRecipe($('#paste').value);
    location.hash = '#/edit/new';
  };

  $('#photo').onchange = (e) => {
    files = [...e.target.files];
    $('#previews').innerHTML = files.map((f) => `<img class="preview" alt="Vorschau" src="${URL.createObjectURL(f)}">`).join('');
    $('#go').disabled = files.length === 0;
    status(files.length ? `${files.length} Foto(s) ausgewählt.` : '');
  };

  $('#go').onclick = async () => {
    const btn = $('#go'), prog = $('#prog');
    btn.disabled = true;
    prog.hidden = false; prog.value = 0;
    try {
      let text = '';
      for (let i = 0; i < files.length; i++) {
        status(`Foto ${i + 1} von ${files.length}: wird vorbereitet …`);
        const canvas = await prepareImage(files[i]);
        onProgress = (m) => {
          if (m.status === 'recognizing text') {
            prog.value = m.progress;
            status(`Foto ${i + 1} von ${files.length}: Text wird erkannt (${Math.round(m.progress * 100)} %)`);
          } else if (m.status && m.status.includes('loading')) {
            status('Texterkennung wird geladen (nur beim ersten Mal, einige MB) …');
          }
        };
        const w = await getWorker();
        const { data } = await w.recognize(canvas);
        text += data.text + '\n';
      }
      localStorage.setItem('ocrReady', '1');
      state.draft = parseRecipe(text);
      location.hash = '#/edit/new';
    } catch (err) {
      status('Fehler: ' + err.message);
      btn.disabled = false;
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
    <h3>Offline-Texterkennung</h3>
    <p class="hint" id="ocrInfo">${ready ? '✅ Bereit. Die Texterkennung funktioniert auch ohne Internet.' : 'Einmalig mit Internet laden (ca. 15–20 MB). Danach funktioniert die Texterkennung auch ohne Netz.'}</p>
    <button class="btn secondary" id="prep">${ready ? 'Erneut prüfen' : 'Jetzt vorbereiten'}</button>
    <div class="status" id="status"></div>

    <h3>Datensicherung</h3>
    <p class="hint">Die Rezepte liegen nur auf diesem Gerät. Mach regelmäßig eine Sicherung, falls das Handy ersetzt oder zurückgesetzt wird.</p>
    <button class="btn secondary" id="exp">Alle Rezepte sichern (Datei)</button>
    <label class="btn secondary" for="imp">Sicherung einlesen</label>
    <input id="imp" type="file" accept="application/json,.json">`;

  $('#prep').onclick = async () => {
    const st = (t) => { $('#status').textContent = t; };
    try {
      st('Wird geladen …');
      onProgress = (m) => { if (m.status) st(m.status + (m.progress ? ` ${Math.round(m.progress * 100)} %` : '')); };
      await getWorker();
      localStorage.setItem('ocrReady', '1');
      $('#ocrInfo').textContent = '✅ Bereit. Die Texterkennung funktioniert auch ohne Internet.';
      st('Fertig.');
    } catch (e) { st('Fehler: ' + e.message); }
  };

  $('#exp').onclick = async () => {
    const data = JSON.stringify({ app: 'backbuch', version: 1, recipes: await allRecipes() }, null, 2);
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
