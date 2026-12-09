/* Card Foundry — the app: storage, designer, card maker, library, export. */
{
const CF = window.CF;
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => Array.from(el.querySelectorAll(s));
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-5);
const clone = (o) => JSON.parse(JSON.stringify(o));
const slug = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const round = (v, n = 2) => Math.round(v * 10 ** n) / 10 ** n;
const typing = (el) => el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
const MOD = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl';

/* ============================================================== state */
const S = {
  templates: [], cards: [], symbols: [], settings: { fonts: [], unit: 'mm', lastTpl: null },
  tplId: null, mode: 'design', sel: null, tool: 'select', zoom: 'fit', cardId: null,
  previewCard: '', showGrid: false, snap: true, info: {},
  layout: null, view: null, // the layout being edited in Design, and its merged copy
};
const baseTpl = () => S.templates.find((t) => t.id === S.tplId) || null;
// In Design with a layout picked, the editor works on a merged copy ("view") of the template;
// syncView() writes back only what differs from Base. Everywhere else it is the template itself.
const tpl = () => {
  const b = baseTpl(); if (!b) return null;
  if (S.mode !== 'design' || !S.layout) return b;
  if (!(b.layouts || []).some((l) => l.id === S.layout)) { S.layout = null; S.view = null; return b; }
  if (!S.view || S.view.__base !== b || S.view.__layout !== S.layout) {
    const v = CF.applyLayout(b, S.layout);
    Object.defineProperty(v, '__base', { value: b });
    Object.defineProperty(v, '__layout', { value: S.layout });
    S.view = v;
  }
  return S.view;
};
const real = (t) => (t && t.__base) || t;
const layoutsOf = (t) => (real(t) && real(t).layouts) || [];
const layoutById = (t, id) => layoutsOf(t).find((l) => l.id === id) || null;
const curLayout = () => (S.layout ? layoutById(tpl(), S.layout) : null);
// The template as a given card looks: its layout applied.
const tplFor = (c, t) => { syncView(); return CF.applyLayout(real(t || tpl()), c && c.layout); };
const BASE_ONLY = ['id', 'kind', 'label', 'key', 'keyAuto', 'source'];
function layoutDiff(b, v) {
  const o = {};
  for (const k of Object.keys(v)) {
    if (BASE_ONLY.includes(k)) continue;
    if ((k === 'text' || k === 'image') && v[k] && typeof v[k] === 'object') {
      const d = {};
      for (const kk of Object.keys(v[k])) if (JSON.stringify(v[k][kk]) !== JSON.stringify((b[k] || {})[kk])) d[kk] = clone(v[k][kk]);
      if (Object.keys(d).length) o[k] = d;
    } else if (JSON.stringify(v[k]) !== JSON.stringify(b[k])) o[k] = clone(v[k]);
  }
  return o;
}
function syncView() {
  const v = S.view; if (!v) return;
  const b = v.__base, L = (b.layouts || []).find((l) => l.id === v.__layout);
  if (!L || !S.templates.includes(b)) return;
  for (const k of ['name', 'w', 'h', 'radius', 'grid']) b[k] = v[k];
  L.tpl = v.bg !== b.bg ? { bg: v.bg } : {};
  const regs = {};
  for (const r of v.regions) {
    const br = b.regions.find((x) => x.id === r.id); if (!br) continue;
    for (const k of BASE_ONLY) if (k !== 'id' && k in r) br[k] = r[k];
    const d = layoutDiff(br, r); if (Object.keys(d).length) regs[r.id] = d;
  }
  L.regions = regs;
}
const LAYOUT_WORDS = { x: 'position', y: 'position', w: 'size', h: 'size', shape: 'shape', radius: 'corners', fill: 'fill', fillA: 'fill', stroke: 'border', strokeW: 'border', hidden: 'hidden', hideEmpty: 'hide-when-blank',
  'text.content': 'text', 'text.sample': 'sample', 'text.def': 'default', 'text.font': 'font', 'text.size': 'text size', 'text.color': 'text colour', 'text.bold': 'bold', 'text.italic': 'italic', 'text.align': 'alignment', 'text.valign': 'alignment', 'text.lh': 'line spacing', 'text.pad': 'padding', 'text.fit': 'shrink to fit', 'text.min': 'shrink to fit', 'text.paraGap': 'spacing', 'text.effect': 'text effect', 'text.effectColor': 'text effect', 'text.effectSize': 'text effect', 'image.ref': 'picture', 'image.fit': 'picture fit', 'image.align': 'picture position', 'image.valign': 'picture position', tintable: 'tinting', tintMode: 'tint style', movable: 'moving', fade: 'fade', blur: 'frosted glass' };
const diffWords = (d) => [...new Set(Object.entries(d).flatMap(([k, v]) => ((k === 'text' || k === 'image') ? Object.keys(v).map((kk) => LAYOUT_WORDS[k + '.' + kk] || kk) : [LAYOUT_WORDS[k] || k])))];
const region = () => { const t = tpl(); return t && t.regions.find((r) => r.id === S.sel); };
const cardsOf = (t) => S.cards.filter((c) => c.templateId === (t && t.id));
const card = () => S.cards.find((c) => c.id === S.cardId) || null;

/* ============================================================ storage */
// The platform database when it is available, this browser otherwise.
// This browser's own storage, for when the page runs outside Claude (a normal website).
// IndexedDB holds the documents and the pictures themselves, so there is room for real artwork.
const IDB = {
  db: null,
  open() {
    return new Promise((res, rej) => {
      if (!window.indexedDB) { rej(new Error('no indexedDB')); return; }
      const q = indexedDB.open('card-foundry', 1);
      q.onupgradeneeded = () => { const d = q.result; if (!d.objectStoreNames.contains('docs')) d.createObjectStore('docs'); if (!d.objectStoreNames.contains('blobs')) d.createObjectStore('blobs'); };
      q.onsuccess = () => { this.db = q.result; res(this); };
      q.onerror = () => rej(q.error);
      q.onblocked = () => rej(new Error('blocked'));
    });
  },
  tx(store, mode, fn) {
    return new Promise((res, rej) => {
      const t = this.db.transaction(store, mode); const os = t.objectStore(store);
      let out; const r = fn(os); if (r) r.onsuccess = () => { out = r.result; };
      t.oncomplete = () => res(out); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error);
    });
  },
  async all() {
    const keys = await this.tx('docs', 'readonly', (os) => os.getAllKeys());
    const vals = await this.tx('docs', 'readonly', (os) => os.getAll());
    return keys.map((k, i) => [k, vals[i]]);
  },
  writeDocs(batch) {
    return new Promise((res, rej) => {
      const t = this.db.transaction('docs', 'readwrite'); const os = t.objectStore('docs');
      for (const [k, v] of batch) { if (v) os.put(clone(v), k); else os.delete(k); }
      t.oncomplete = () => res(); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error);
    });
  },
  putBlob(id, blob) { return this.tx('blobs', 'readwrite', (os) => os.put(blob, id)); },
  getBlob(id) { return this.tx('blobs', 'readonly', (os) => os.get(id)); },
};

const Store = {
  mode: 'local', db: null, assets: null, downloads: null, pending: new Map(), timer: 0, busy: false, error: '',
  async init() {
    const onClaude = window.claude && typeof window.claude.use === 'function';
    const use = (n) => (onClaude
      ? Promise.race([window.claude.use(n).catch(() => null), new Promise((r) => setTimeout(() => r(null), 10000))])
      : Promise.resolve(null));
    const [db, assets, downloads] = await Promise.all([use('db'), use('assets'), use('downloads')]);
    this.db = db; this.assets = assets; this.downloads = downloads;
    if (db) {
      try {
        const get = (c) => Promise.race([db.collection(c).get(), new Promise((_, j) => setTimeout(() => j(new Error('timeout')), 10000))]);
        const [t, c, s, st] = await Promise.all([get('templates'), get('cards'), get('symbols'),
          Promise.race([db.doc('settings/main').get(), new Promise((_, j) => setTimeout(() => j(new Error('timeout')), 10000))])]);
        this.mode = 'db';
        return {
          templates: t.docs.map((d) => d.data()).map(clone), cards: c.docs.map((d) => d.data()).map(clone),
          symbols: s.docs.map((d) => d.data()).map(clone), settings: st.exists ? clone(st.data()) : null,
        };
      } catch (e) {
        this.error = 'Saved data could not be reached, so this session is kept in this browser only.';
      }
    }
    let legacy = null;
    try { legacy = JSON.parse(localStorage.getItem('cardfoundry.v1') || 'null'); } catch { legacy = null; }
    if (!onClaude || !db) {
      try {
        await IDB.open();
        CF.localBlob = (id) => IDB.getBlob(id);
        this.mode = 'idb';
        if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
        const rows = await IDB.all();
        if (rows.length) return this.fromRows(rows);
        // first visit: carry over anything saved the old way, else start from the site's own library
        let start = legacy;
        if (!start || !(start.templates || []).length) start = await this.seed();
        if (start) {
          const batch = [];
          for (const c of ['templates', 'cards', 'symbols']) for (const x of start[c] || []) batch.push([c + '/' + x.id, x]);
          if (start.settings) batch.push(['settings/main', Object.assign({}, start.settings, { id: 'main' })]);
          await IDB.writeDocs(batch);
          return start;
        }
        return {};
      } catch (e) { /* private window or blocked storage: fall back below */ }
    }
    this.mode = 'local';
    return legacy || {};
  },
  fromRows(rows) {
    const out = { templates: [], cards: [], symbols: [], settings: null };
    for (const [k, v] of rows) {
      const [c] = String(k).split('/');
      if (c === 'settings') out.settings = v; else if (out[c]) out[c].push(v);
    }
    return out;
  },
  // library.json next to the page, if there is one: the starting templates, cards and symbols
  async seed() {
    if (location.protocol === 'file:') return null;
    try {
      const res = await fetch('library.json', { cache: 'no-cache' });
      if (!res.ok) return null;
      const d = await res.json();
      return d && d.app === 'card-foundry' ? d : null;
    } catch { return null; }
  },
  put(coll, obj) { this.pending.set(coll + '/' + obj.id, obj); this.schedule(); },
  del(coll, id) { this.pending.set(coll + '/' + id, null); this.schedule(); },
  schedule() { clearTimeout(this.timer); setSave('Saving…'); this.timer = setTimeout(() => this.flush(), 450); },
  async flush() {
    if (this.busy) { this.schedule(); return; }
    this.busy = true;
    const batch = Array.from(this.pending); this.pending.clear();
    let failed = '';
    if (this.mode === 'db') {
      for (const [path, obj] of batch) {
        try { obj ? await this.db.doc(path).set(clone(obj)) : await this.db.doc(path).delete(); }
        catch (e) {
          failed = e && e.code === 'quota_exceeded' ? 'Storage is full: delete some cards or images.'
            : e && e.code === 'invalid_argument' ? 'Something was too large to save (images over 256 KB need uploading).'
              : 'Could not save. Changes are kept while this page is open.';
          if (e && e.code === 'unavailable') this.pending.set(path, obj);
        }
      }
    } else if (this.mode === 'idb') {
      try { await IDB.writeDocs(batch); }
      catch (e) {
        failed = e && e.name === 'QuotaExceededError' ? 'This browser is out of storage space. Export a backup.' : 'Could not save. Changes are kept while this page is open.';
        for (const [k, v] of batch) if (!this.pending.has(k)) this.pending.set(k, v);
      }
    } else {
      try {
        localStorage.setItem('cardfoundry.v1', JSON.stringify({ templates: S.templates, cards: S.cards, symbols: S.symbols, settings: S.settings }));
      } catch { failed = 'This browser is out of storage space. Export a backup.'; }
    }
    this.busy = false;
    if (failed) setSave(failed, true);
    else setSave(savedText());
  },
  // keeps a picture or font file: uploaded on Claude, in this browser's storage on a website
  async keepBlob(blob) {
    if (this.assets) return { asset: (await this.assets.upload(blob)).id };
    if (this.mode === 'idb') { const id = uid(); await IDB.putBlob(id, blob); return { local: id }; }
    const data = await new Promise((r) => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(blob); });
    return { id: uid(), data };
  },
};
const savedText = () => (Store.mode === 'db' ? 'Saved' : 'Saved in this browser');
function setSave(text, err) { const el = $('#saveState'); el.textContent = text; el.classList.toggle('err', !!err); }
const saveTpl = (t = tpl()) => { if (!t) return; if (t.__base) { syncView(); t = t.__base; } t.updated = Date.now(); Store.put('templates', t); };
const saveCard = (c) => { c.updated = Date.now(); Store.put('cards', c); };
const saveSettings = () => Store.put('settings', Object.assign(S.settings, { id: 'main' }));

// Images: uploaded to the platform when possible; small data URLs otherwise.
async function storeImage(file, maxSide) {
  if (!/^image\//.test(file.type) && !/\.svg$/i.test(file.name || '')) throw new Error('That file is not an image.');
  const big = Store.assets || Store.mode === 'idb';
  const svg = /svg/i.test(file.type) || /\.svg$/i.test(file.name || '');
  if (svg) {
    // kept as a vector so it stays sharp at every size
    const typed = file.type ? file : new Blob([file], { type: 'image/svg+xml' });
    try { return await Store.keepBlob(typed); }
    catch (e) {
      if (file.size > 300000) throw e;
      const data = await new Promise((r) => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(file); });
      return { id: uid(), data: data.replace(/^data:[^;,]*/, 'data:image/svg+xml') };
    }
  }
  let blob = file;
  try {
    const bmp = await createImageBitmap(file);
    const lim = maxSide || (big ? 3200 : 1400);
    if (Math.max(bmp.width, bmp.height) > lim || (!big && file.size > 400000)) {
      const sc = Math.min(1, lim / Math.max(bmp.width, bmp.height));
      const c = document.createElement('canvas');
      c.width = Math.round(bmp.width * sc); c.height = Math.round(bmp.height * sc);
      c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
      const png = /png|webp|gif/.test(file.type);
      blob = await new Promise((r) => c.toBlob(r, png ? 'image/png' : 'image/jpeg', 0.9));
    }
  } catch { /* keep the original */ }
  return Store.keepBlob(blob);
}
// How well an image symbol will print. At 300 dpi an inline symbol is about 40-60 px tall.
function symResHint(ref) {
  const im = ref ? CF.getImage(ref) : null;
  if (im && !im.vector && Math.min(im.width, im.height) < 120)
    return `This picture is only ${im.width} × ${im.height} px, so it will look soft when printed. Use an SVG, or a PNG at least 256 px tall.`;
  return 'SVG files stay sharp at any size. For a PNG, 256 px tall or more prints cleanly.';
}
function pickFile(accept, multiple) {
  return new Promise((res) => {
    const inp = $('#filePick');
    inp.accept = accept; inp.multiple = !!multiple; inp.value = '';
    inp.onchange = () => res(Array.from(inp.files || []));
    inp.click();
  });
}

/* ========================================================= ui helpers */
let toastTimer = 0;
function toast(msg, action, label = 'Undo') {
  $('#toastMsg').textContent = msg;
  const b = $('#toastAct');
  b.hidden = !action; b.textContent = label;
  b.onclick = () => { hideToast(); action && action(); };
  $('#toast').classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, action ? 8000 : 3500);
}
function hideToast() { $('#toast').classList.remove('on'); }

let menuClose = null;
function openMenu(anchor, html, bind) {
  closeMenu();
  const m = $('#menu');
  m.innerHTML = html;
  m.hidden = false;
  const r = anchor.getBoundingClientRect();
  const mw = m.offsetWidth, mh = m.offsetHeight;
  let x = r.left, y = r.bottom + 6;
  if (x + mw > innerWidth - 8) x = Math.max(8, r.right - mw);
  if (y + mh > innerHeight - 8) y = Math.max(8, r.top - mh - 6);
  m.style.left = x + 'px'; m.style.top = y + 'px';
  if (bind) bind(m);
  const first = m.querySelector('button,input');
  if (first) first.focus({ preventScroll: true });
  const off = (e) => { if (!m.contains(e.target) && e.target !== anchor && !anchor.contains(e.target)) closeMenu(); };
  setTimeout(() => document.addEventListener('pointerdown', off), 0);
  menuClose = () => document.removeEventListener('pointerdown', off);
}
function closeMenu() { $('#menu').hidden = true; if (menuClose) menuClose(); menuClose = null; }
function menuItems(items) {
  return items.map((it, i) => it === '-' ? '<hr>' : it.head ? `<div class="mh">${esc(it.head)}</div>`
    : `<button class="mi${it.danger ? ' danger' : ''}${it.on ? ' on' : ''}" data-i="${i}">${esc(it.label)}${it.hint ? `<span class="h2">${esc(it.hint)}</span>` : ''}</button>`).join('');
}
function openItems(anchor, items) {
  openMenu(anchor, menuItems(items), (m) => $$('button.mi', m).forEach((b) => b.onclick = () => { closeMenu(); items[+b.dataset.i].action(); }));
}

function openModal(title, body, buttons, wide) {
  const sh = $('#sheet');
  sh.className = 'sheet' + (wide ? ' wide' : '');
  sh.innerHTML = `<header><h2>${esc(title)}</h2><button class="btn icon ghost" data-x aria-label="Close">✕</button></header>
    <div class="body">${body}</div>
    ${buttons && buttons.length ? `<footer>${buttons.map((b, i) => `<button class="btn ${b.primary ? 'primary' : b.left ? 'ghost left' : ''}" data-b="${i}">${esc(b.label)}</button>`).join('')}</footer>` : ''}`;
  $('#modal').classList.add('on');
  $('[data-x]', sh).onclick = closeModal;
  $$('[data-b]', sh).forEach((el) => el.onclick = () => buttons[+el.dataset.b].action(sh));
  const f = sh.querySelector('.body input,.body textarea,.body select');
  if (f) setTimeout(() => f.focus(), 30);
  return sh;
}
function closeModal() { $('#modal').classList.remove('on'); $('#sheet').innerHTML = ''; }
$('#modal').addEventListener('pointerdown', (e) => { if (e.target.id === 'modal') closeModal(); });

/* ======================================================= units */
const U = () => S.settings.unit || 'mm';
const toU = (mm) => (U() === 'in' ? round(mm / 25.4, 3) : round(mm, 2));
const fromU = (v) => (U() === 'in' ? v * 25.4 : v);
const stepU = () => (U() === 'in' ? 0.01 : 0.5);

/* ======================================================= model */
const SIZES = [
  ['Poker', 63, 88], ['Bridge', 56, 87], ['Tarot', 70, 120], ['Mini American', 41, 63],
  ['Mini Euro', 44, 68], ['Square', 70, 70], ['Jumbo', 89, 127],
];
function newTemplate(name, w, h) {
  return { id: uid(), name, w, h, radius: 3, bg: '#ffffff', grid: 1, regions: [], created: Date.now(), updated: Date.now() };
}
function newRegion(t, kind, x, y, w, h) {
  const n = t.regions.filter((r) => r.kind === kind).length + 1;
  const label = { text: 'Text', image: 'Image', shape: 'Shape' }[kind] + ' ' + n;
  const r = {
    id: uid(), kind, label, key: '', keyAuto: true, source: kind === 'shape' ? 'fixed' : 'field',
    x: round(x), y: round(y), w: round(w), h: round(h), shape: 'rect', radius: 1.5,
    fill: kind === 'shape' ? '#e9e5dc' : '', fillA: 1, stroke: '', strokeW: 0.3, hideEmpty: false, hidden: false,
    text: { content: 'Text', def: '', sample: 'Sample text', font: 'Roboto', size: 9, color: '#161616', bold: false, italic: false,
      align: 'left', valign: 'top', lh: 1.15, pad: 1, fit: true, min: 5, paraGap: 0 },
    image: { fit: 'cover', ref: null },
  };
  r.key = uniqueKey(t, slug(label), r.id);
  return r;
}
function uniqueKey(t, base, selfId) {
  base = base || 'field';
  let k = base, n = 2;
  while (t.regions.some((r) => r.id !== selfId && r.key === k)) k = base + '_' + n++;
  return k;
}
// Field regions that cards fill in, one entry per key.
function fieldRegions(t) {
  const seen = new Set(), out = [];
  for (const r of t.regions.slice().sort((a, b) => a.y - b.y || a.x - b.x)) {
    if (r.kind === 'shape' || r.source !== 'field' || seen.has(r.key)) continue;
    seen.add(r.key); out.push(r);
  }
  return out;
}
function cardLabel(c, t) {
  t = t || S.templates.find((x) => x.id === c.templateId);
  if (!t) return 'Card';
  const fr = fieldRegions(t).filter((r) => r.kind === 'text');
  const nameR = fr.find((r) => /name|title/i.test(r.key + ' ' + r.label)) || fr[0];
  const v = nameR && c.values[nameR.key];
  const plain = typeof v === 'string' ? v.replace(/\*\*|__|~~|[*_]|\[[^\]]*\]|\{[^}]*\}/g, '').split('\n')[0].trim() : '';
  return plain || 'Untitled card';
}

/* ---------- starter layouts (sizes are for a 63 × 88 mm card and scale) */
function starterRegions(t, kind) {
  const sx = t.w / 63, sy = t.h / 88;
  const R = (kindR, props, x, y, w, h) => {
    const r = newRegion(t, kindR, x * sx, y * sy, w * sx, h * sy);
    const { text, image, ...rest } = props;
    Object.assign(r, rest);
    if (text) Object.assign(r.text, text);
    if (image) Object.assign(r.image, image);
    if (props.label && !props.key) r.key = uniqueKey(t, slug(props.label), r.id);
    t.regions.push(r);
    return r;
  };
  if (kind === 'character') {
    R('shape', { label: 'Frame', fill: '', stroke: '#1b1b1b', strokeW: 0.8, shape: 'round', radius: 2 }, 2.5, 2.5, 58, 83);
    R('text', { label: 'Name', text: { sample: 'Wolverine', font: 'Barlow Condensed', size: 15, bold: true, valign: 'middle', min: 8 } }, 5, 4.5, 41, 8);
    R('text', { label: 'Points', hideEmpty: true, fill: '#1b1b1b', shape: 'round', radius: 1.2,
      text: { sample: '50', font: 'Barlow Condensed', size: 13, bold: true, color: '#ffffff', align: 'center', valign: 'middle', pad: 0.5 } }, 47, 5, 11, 7);
    R('image', { label: 'Art', stroke: '#1b1b1b', strokeW: 0.4 }, 5, 13.5, 53, 34);
    R('text', { label: 'Type', fill: '#efebe3', text: { sample: 'Character — X-Men', font: 'Barlow Condensed', size: 9, bold: true, valign: 'middle', pad: 1.2 } }, 5, 48.5, 53, 5.5);
    R('text', { label: 'Rules', text: { sample: '**Action** {Soul}{Soul} — At the start of your turn, heal 6 damage from Wolverine.\n\n> The best there is at what he does.', size: 8.5, pad: 1, min: 5 } }, 5, 55, 53, 21);
    R('text', { label: 'STR label', source: 'fixed', text: { content: 'STR', font: 'Barlow Condensed', size: 6, bold: true, color: '#6b675f', align: 'left', pad: 0 } }, 6, 76.5, 12, 3);
    R('text', { label: 'Strength', text: { sample: '8', font: 'Barlow Condensed', size: 14, bold: true, valign: 'bottom', pad: 0 } }, 6, 78.5, 14, 6);
    R('text', { label: 'HP label', source: 'fixed', text: { content: 'HP', font: 'Barlow Condensed', size: 6, bold: true, color: '#6b675f', align: 'right', pad: 0 } }, 45, 76.5, 12, 3);
    R('text', { label: 'Health', text: { sample: '12', font: 'Barlow Condensed', size: 14, bold: true, align: 'right', valign: 'bottom', pad: 0 } }, 43, 78.5, 14, 6);
    R('text', { label: 'Code', text: { sample: 'MBS-044', size: 5.5, color: '#8a867e', align: 'center', valign: 'bottom', pad: 0 } }, 22, 80.5, 19, 4);
  } else if (kind === 'landscape') {
    R('shape', { label: 'Frame', fill: '', stroke: '#1b1b1b', strokeW: 0.8, shape: 'round', radius: 2 }, 2.5, 2.5, 58, 83);
    R('image', { label: 'Art', stroke: '#1b1b1b', strokeW: 0.4 }, 41, 5, 17, 78);
    R('text', { label: 'Name', text: { sample: 'Combat Harness', font: 'Barlow Condensed', size: 14, bold: true, valign: 'middle' } }, 5, 5, 34, 9);
    R('text', { label: 'Type', fill: '#efebe3', text: { sample: 'Suit', font: 'Barlow Condensed', size: 9, bold: true, valign: 'middle', pad: 1.2 } }, 5, 15, 34, 7);
    R('text', { label: 'Rules', text: { sample: '**Action** This character gets +4 Strength.', size: 9 } }, 5, 24, 34, 59);
  }
}
function makeTemplate(name, w, h, kind) {
  const t = newTemplate(name, w, h);
  if (kind && kind !== 'blank') starterRegions(t, kind);
  return t;
}
const SAMPLE_SYMBOLS = [
  ['Mind, Mi', '#e9b824', '#2b2205', 'Mi'], ['Power, Po', '#7b3fc4', '#ffffff', 'Po'], ['Reality, Re', '#d23a3a', '#ffffff', 'Re'],
  ['Soul, So', '#e0781e', '#ffffff', 'So'], ['Space, Sp', '#2f6fd6', '#ffffff', 'Sp'], ['Time, Ti', '#2e9e5b', '#ffffff', 'Ti'],
].map(([code, fill, color, text]) => ({ id: uid(), code, kind: 'badge', shape: 'circle', fill, color, text, font: 'Roboto Condensed' }));

/* ======================================================= rendering */
let rafId = 0;
const requestRender = () => { if (!rafId) rafId = requestAnimationFrame(() => { rafId = 0; renderStage(); }); };
CF.onFontsChanged(() => { CF.clearFontCache(); requestRender(); thumbsDirty(); });
CF.onImageLoaded(() => { requestRender(); thumbsDirty(); });

function ppm() {
  const t = tpl();
  if (!t) return 4;
  if (S.zoom !== 'fit') return S.zoom;
  const st = $('#stage');
  return clamp(Math.min((st.clientWidth - 112) / t.w, (st.clientHeight - 112) / t.h), 1.2, 30);
}
function renderStage() {
  const t = S.mode === 'cards' ? tplFor(card()) : tpl();
  const cv = $('#cv');
  if (!t) return;
  const z = ppm();
  const dpr = window.devicePixelRatio || 1;
  const W = t.w * z, H = t.h * z;
  cv.style.width = W + 'px'; cv.style.height = H + 'px';
  if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
  const ctx = cv.getContext('2d');
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, cv.width, cv.height);
  let values = null;
  if (S.mode === 'cards') values = card() ? card().values : {};
  else if (S.previewCard) { const pc = S.cards.find((c) => c.id === S.previewCard); values = pc ? pc.values : null; }
  const design = S.mode === 'design' && !values;
  S.info = S.mode === 'cards' && card() ? drawCard(ctx, card(), null, { pxPerMM: z * dpr, values, design, placeholders: true }) : CF.renderCard(ctx, t, { pxPerMM: z * dpr, values, design, placeholders: true });
  if (S.mode === 'design' && S.showGrid) drawGrid(ctx, t, z * dpr);
  renderOverlay();
  refreshLayNote();
  if (S.mode === 'cards') updateOverflowNotes();
  const zl = $('#zoomLabel'); if (zl) zl.textContent = Math.round(z / (96 / 25.4) * 100) + '%';
}
function drawGrid(ctx, t, s) {
  const g = Math.max(0.5, +t.grid || 1);
  ctx.save();
  ctx.lineWidth = 1;
  for (let x = g, i = 1; x < t.w; x += g, i++) {
    ctx.strokeStyle = i % 5 ? 'rgba(47,123,246,.10)' : 'rgba(47,123,246,.22)';
    ctx.beginPath(); ctx.moveTo(Math.round(x * s) + 0.5, 0); ctx.lineTo(Math.round(x * s) + 0.5, t.h * s); ctx.stroke();
  }
  for (let y = g, i = 1; y < t.h; y += g, i++) {
    ctx.strokeStyle = i % 5 ? 'rgba(47,123,246,.10)' : 'rgba(47,123,246,.22)';
    ctx.beginPath(); ctx.moveTo(0, Math.round(y * s) + 0.5); ctx.lineTo(t.w * s, Math.round(y * s) + 0.5); ctx.stroke();
  }
  ctx.restore();
}
function renderOverlay() {
  const t = S.mode === 'cards' ? tplFor(card()) : tpl(), ov = $('#overlay');
  const z = ppm();
  ov.className = S.mode + (S.mode === 'design' && S.tool !== 'select' ? ' drawing' : '');
  const keep = $$('.guide,.drawbox,.dims', ov).map((n) => n.outerHTML).join('');
  let html = '';
  for (const r of t.regions) {
    if (r.hidden) continue;
    if (S.mode === 'cards' && (r.kind === 'shape' || r.source !== 'field')) continue;
    const sel = S.mode === 'design' && r.id === S.sel;
    const ov2 = S.info[r.id] && S.info[r.id].overflow;
    html += `<div class="box${sel ? ' sel' : ''}" data-id="${r.id}" style="left:${r.x * z}px;top:${r.y * z}px;width:${r.w * z}px;height:${r.h * z}px">`;
    if (sel) {
      html += `<span class="tag">${esc(r.label)}</span>`;
      for (const [h, x, y] of [['nw', 0, 0], ['n', 50, 0], ['ne', 100, 0], ['e', 100, 50], ['se', 100, 100], ['s', 50, 100], ['sw', 0, 100], ['w', 0, 50]])
        html += `<div class="h" data-h="${h}" style="left:${x}%;top:${y}%"></div>`;
    }
    if (ov2 && S.mode === 'design') html += `<span class="over" title="This text doesn't fit, even at its smallest size">Overflows</span>`;
    html += '</div>';
  }
  ov.innerHTML = html + keep;
  let hint = $('#stageHint');
  const msg = S.mode === 'design' && S.tool !== 'select' ? 'Drag on the card to draw a box. Esc to cancel.'
    : S.mode === 'design' && !t.regions.length ? 'Pick Text, Image or Shape on the left, then drag on the card.' : '';
  let badge = $('#layoutBadge'); const L = S.mode === 'design' ? curLayout() : null;
  if (L) {
    if (!badge) { badge = document.createElement('div'); badge.id = 'layoutBadge'; $('#stageWrap').appendChild(badge); }
    badge.innerHTML = `Editing layout <b>${esc(L.name)}</b> <span class="muted">· changes only affect cards that use it</span> <button type="button" class="btn small ghost" id="toBase">Back to Base</button>`;
    $('#toBase', badge).onclick = () => setLayout(null);
  } else if (badge) badge.remove();
  if (msg) {
    if (!hint) { hint = document.createElement('div'); hint.id = 'stageHint'; $('#stageWrap').appendChild(hint); }
    hint.textContent = msg;
  } else if (hint) hint.remove();
}

/* ======================================================= history */
const H = { stack: [], idx: -1, tid: null };
const snap = (t) => JSON.stringify({ ...t, updated: 0 });
function hReset() { syncView(); const t = real(tpl()); H.stack = t ? [snap(t)] : []; H.idx = H.stack.length - 1; H.tid = t && t.id; undoButtons(); }
let commitTimer = 0;
function commit(now = true) {
  clearTimeout(commitTimer);
  if (!now) { commitTimer = setTimeout(() => commit(true), 600); return; }
  if (!tpl()) return;
  syncView();
  const t = real(tpl());
  const s = snap(t);
  if (H.tid !== t.id) hReset();
  if (s !== H.stack[H.idx]) {
    H.stack = H.stack.slice(0, H.idx + 1); H.stack.push(s);
    if (H.stack.length > 150) H.stack.shift();
    H.idx = H.stack.length - 1;
    saveTpl(t);
  }
  undoButtons();
}
function restore(s) {
  const t = JSON.parse(s);
  const i = S.templates.findIndex((x) => x.id === t.id);
  if (i < 0) return;
  S.templates[i] = t; S.view = null;
  if (S.layout && !(t.layouts || []).some((l) => l.id === S.layout)) S.layout = null;
  if (!t.regions.some((r) => r.id === S.sel)) S.sel = null;
  saveTpl(t);
  renderAll();
}
function undo() { if (S.mode !== 'design') return; commit(true); if (H.idx > 0) { H.idx--; restore(H.stack[H.idx]); } undoButtons(); }
function redo() { if (S.mode !== 'design') return; if (H.idx < H.stack.length - 1) { H.idx++; restore(H.stack[H.idx]); } undoButtons(); }
function undoButtons() {
  const d = S.mode !== 'design';
  $('#undoBtn').disabled = d || H.idx <= 0;
  $('#redoBtn').disabled = d || H.idx >= H.stack.length - 1;
}

/* ======================================================= top bar */
function renderTop() {
  const t = tpl();
  $('#tplName').textContent = t ? t.name : 'No template';
  $$('#modeSeg button').forEach((b) => b.classList.toggle('on', b.dataset.mode === S.mode));
  $('#cardCount').textContent = t ? `(${cardsOf(t).length})` : '';
  $('#modeSeg').style.visibility = t ? '' : 'hidden';
  $('#exportBtn').style.visibility = t ? '' : 'hidden';
  undoButtons();
}
$$('#modeSeg button').forEach((b) => b.onclick = () => setMode(b.dataset.mode));
function setMode(m) {
  commit(true);
  S.mode = m; S.tool = 'select';
  if (m === 'cards' && !card()) { const cs = cardsOf(tpl()); S.cardId = cs[0] ? cs[0].id : null; }
  renderAll();
}
$('#undoBtn').onclick = undo;
$('#redoBtn').onclick = redo;

$('#tplBtn').onclick = (e) => {
  const items = [{ head: 'Templates' }];
  // hidden templates stay out of the list (the open one still shows, so you can see where you are)
  S.templates.filter((t) => !t.shelved || t.id === S.tplId).sort((a, b) => a.name.localeCompare(b.name)).forEach((t) => items.push({
    label: t.name, hint: (t.shelved ? 'hidden · ' : '') + `${cardsOf(t).length} cards`, on: t.id === S.tplId, action: () => openTemplate(t.id),
  }));
  const shelved = S.templates.filter((t) => t.shelved);
  if (shelved.length) items.push({ label: `Hidden templates (${shelved.length})…`, action: hiddenTemplatesDialog });
  const extra = ((siteLibrary && siteLibrary.templates) || []).filter((x) => !S.templates.some((y) => y.id === x.id));
  if (extra.length) {
    items.push('-', { head: 'From the site’s library' });
    extra.forEach((x) => items.push({ label: 'Add “' + x.name + '”', hint: [((siteLibrary.cards || []).filter((c) => c.templateId === x.id).length || '') && `${(siteLibrary.cards || []).filter((c) => c.templateId === x.id).length} cards`, (x.layouts || []).length && `${x.layouts.length} layouts`].filter(Boolean).join(', '), action: () => addLibraryTemplate(x) }));
  }
  // templates this browser got from the site, where the site now has a newer design (and it hasn't been edited here since)
  const newer = ((siteLibrary && siteLibrary.templates) || []).map((x) => [x, S.templates.find((y) => y.id === x.id)])
    .filter(([x, y]) => y && x.updated && x.updated > (y.updated || 0));
  if (newer.length) {
    items.push('-', { head: 'Newer on the site' });
    newer.forEach(([x, y]) => items.push({ label: 'Update “' + y.name + '”', hint: 'keeps its cards', action: () => updateLibraryTemplate(x, y) }));
  }
  items.push('-', { label: 'New template…', action: newTemplateDialog });
  if (tpl()) {
    const cur = baseTpl();
    items.push(cur.shelved ? { label: 'Show this template in the list', action: () => shelveTemplate(cur, false) }
      : { label: 'Hide this template from the list', action: () => shelveTemplate(cur, true) });
    items.push({ label: 'Duplicate this template', action: duplicateTemplate });
    items.push({ label: 'Delete this template', danger: true, action: deleteTemplate });
  }
  openItems(e.currentTarget, items);
};
// Templates published with the site (library.json) that this browser doesn't have yet
let siteLibrary = null;
function loadSiteLibrary() { Store.seed().then((d) => { siteLibrary = d; }).catch(() => {}); }
function addLibraryTemplate(x) {
  const t = clone(x); t.updated = Date.now();
  S.templates.push(t); saveTpl(t);
  // cards that come with it (e.g. a ready-made set), unless this browser already has them
  const extra = ((siteLibrary && siteLibrary.cards) || []).filter((c) => c.templateId === t.id && !S.cards.some((y) => y.id === c.id)).map(clone);
  extra.forEach((c) => { S.cards.push(c); saveCard(c); });
  openTemplate(t.id);
  toast(extra.length ? `Added “${t.name}” with ${extra.length} cards` : `Added “${t.name}”. To move a card onto it, use the Template menu on the card.`);
}
// Hiding only keeps a template out of the chooser: it and its cards stay, and can be opened from "Hidden templates…"
function shelveTemplate(t, on) {
  syncView();
  if (on) t.shelved = true; else delete t.shelved;
  saveTpl(t); renderAll();
  toast(on ? `Hid “${t.name}” from the template list` : `“${t.name}” is back in the template list`, () => shelveTemplate(t, !on));
}
function hiddenTemplatesDialog() {
  const all = S.templates.slice().sort((a, b) => (!!a.shelved - !!b.shelved) || a.name.localeCompare(b.name));
  const sh = openModal('Templates in the list', `<p class="hint">Untick a template to hide it from the template list. Hidden templates and their cards are kept. Nothing is deleted.</p>
    <div class="tplshelf">${all.map((t) => `<div class="row"><label class="check"><input type="checkbox" data-id="${t.id}"${t.shelved ? '' : ' checked'}> ${esc(t.name)}</label>
      <span class="muted">${cardsOf(t).length} cards</span><button class="btn ghost small" data-open="${t.id}">Open</button></div>`).join('')}</div>`,
    [{ label: 'Done', primary: true, action: closeModal }]);
  $$('input[data-id]', sh).forEach((b) => b.onchange = () => {
    const t = S.templates.find((x) => x.id === b.dataset.id); if (!t) return;
    if (b.checked) delete t.shelved; else t.shelved = true;
    saveTpl(t); renderAll();
  });
  $$('[data-open]', sh).forEach((b) => b.onclick = () => { closeModal(); openTemplate(b.dataset.open); });
}
function updateLibraryTemplate(x, old) {
  const t = clone(x); t.updated = Date.now();
  if (old.shelved) t.shelved = true;
  S.templates = S.templates.map((y) => (y === old ? t : y)); saveTpl(t);
  openTemplate(t.id);
  toast(`Updated “${t.name}” to the site’s version`, () => {
    S.templates = S.templates.map((y) => (y === t ? old : y)); saveTpl(old); openTemplate(old.id);
  });
}
function openTemplate(id) {
  commit(true);
  S.tplId = id; S.sel = null; S.previewCard = ''; S.tool = 'select'; S.layout = null; S.view = null;
  const cs = cardsOf(tpl()); S.cardId = cs[0] ? cs[0].id : null;
  S.settings.lastTpl = id; saveSettings();
  S.zoom = 'fit';
  hReset();
  renderAll();
}
function duplicateTemplate() {
  syncView();
  const t = clone(real(tpl())); t.id = uid(); t.name += ' copy';
  const ids = {}; t.regions.forEach((r) => { const n = uid(); ids[r.id] = n; r.id = n; });
  for (const L of t.layouts || []) { const o = {}; for (const [k, v] of Object.entries(L.regions || {})) if (ids[k]) o[ids[k]] = v; L.regions = o; }
  S.templates.push(t); saveTpl(t); openTemplate(t.id); toast('Duplicated the template');
}
function deleteTemplate() {
  const t = tpl(); const cs = cardsOf(t);
  S.templates = S.templates.filter((x) => x !== t);
  S.cards = S.cards.filter((c) => c.templateId !== t.id);
  Store.del('templates', t.id); cs.forEach((c) => Store.del('cards', c.id));
  S.tplId = S.templates[0] ? S.templates[0].id : null;
  if (S.tplId) openTemplate(S.tplId); else renderAll();
  toast(`Deleted ${t.name}${cs.length ? ` and its ${cs.length} cards` : ''}`, () => {
    S.templates.push(t); S.cards.push(...cs); saveTpl(t); cs.forEach(saveCard); openTemplate(t.id);
  });
}

function newTemplateDialog() {
  const body = `<div class="fld"><label class="f" for="ntName">Name</label><input type="text" id="ntName" value="New template"></div>
    <div class="fld"><label class="f">Start from</label><div class="seg wide" id="ntKind"><button data-v="blank" class="on">Blank</button><button data-v="character">Character layout</button><button data-v="landscape">Text and art strip</button></div></div>
    <div class="fld"><label class="f" for="ntSize">Card size</label><select id="ntSize">${SIZES.map(([n, w, h], i) => `<option value="${i}">${n} — ${w} × ${h} mm</option>`).join('')}<option value="c">Custom</option></select></div>
    <div class="grid2 fld"><div><label class="f">Width (mm)</label><input type="number" id="ntW" value="63" step="0.5" min="10"></div><div><label class="f">Height (mm)</label><input type="number" id="ntH" value="88" step="0.5" min="10"></div></div>
    <div class="fld"><label class="f">Orientation</label><div class="seg" id="ntOr"><button data-v="p" class="on">Portrait</button><button data-v="l">Landscape</button></div></div>`;
  const sh = openModal('New template', body, [
    { label: 'Cancel', action: closeModal },
    { label: 'Create template', primary: true, action: () => {
      let w = +$('#ntW', sh).value || 63, h = +$('#ntH', sh).value || 88;
      const land = $('#ntOr .on', sh).dataset.v === 'l';
      if (land !== w > h) [w, h] = [h, w];
      const kind = $('#ntKind .on', sh).dataset.v;
      const t = makeTemplate($('#ntName', sh).value.trim() || 'New template', w, h, kind);
      S.templates.push(t); saveTpl(t); closeModal(); openTemplate(t.id); S.mode = 'design'; renderAll();
    } },
  ]);
  const segs = (id, fn) => $$(`#${id} button`, sh).forEach((b) => b.onclick = () => { $$(`#${id} button`, sh).forEach((x) => x.classList.toggle('on', x === b)); fn && fn(b.dataset.v); });
  const setWH = (i) => { if (i === 'c') return; const [, w, h] = SIZES[+i]; const land = $('#ntOr .on', sh).dataset.v === 'l'; $('#ntW', sh).value = land ? h : w; $('#ntH', sh).value = land ? w : h; };
  segs('ntKind', (v) => { if (v === 'landscape') { $$('#ntOr button', sh).forEach((x) => x.classList.toggle('on', x.dataset.v === 'l')); setWH($('#ntSize', sh).value); } });
  segs('ntOr', () => setWH($('#ntSize', sh).value));
  $('#ntSize', sh).onchange = (e) => setWH(e.target.value);
}

/* ======================================================= left pane */
const ICON = {
  select: '<svg viewBox="0 0 18 18"><path d="M4 2.5v12l3.2-3.1 2.2 4.6 2-1-2.2-4.5h4.4z" fill="currentColor"/></svg>',
  text: '<svg viewBox="0 0 18 18"><path d="M3.5 4h11M9 4v11M6.5 15h5" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>',
  image: '<svg viewBox="0 0 18 18"><rect x="2.5" y="3.5" width="13" height="11" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.5"/><circle cx="6.5" cy="7.3" r="1.4" fill="currentColor"/><path d="m3 13 4.2-4 3 3 2-2 3 3" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>',
  shape: '<svg viewBox="0 0 18 18"><rect x="3" y="3" width="12" height="12" rx="3" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>',
  eye: '<svg width="16" height="16" viewBox="0 0 16 16"><path d="M1.5 8s2.4-4.5 6.5-4.5S14.5 8 14.5 8s-2.4 4.5-6.5 4.5S1.5 8 1.5 8z" fill="none" stroke="currentColor" stroke-width="1.3"/><circle cx="8" cy="8" r="2" fill="currentColor"/></svg>',
  eyeOff: '<svg width="16" height="16" viewBox="0 0 16 16"><path d="M2 2l12 12M6.2 3.8A6.6 6.6 0 0 1 8 3.5c4.1 0 6.5 4.5 6.5 4.5a11 11 0 0 1-1.9 2.4M4.1 5.2A11 11 0 0 0 1.5 8s2.4 4.5 6.5 4.5c1 0 1.9-.3 2.7-.7" fill="none" stroke="currentColor" stroke-width="1.3"/></svg>',
};
const KIND_TAG = { text: 'T', image: '▣', shape: '◻' };
function renderLeft() {
  const L = $('#left'), t = tpl();
  if (!t) { L.innerHTML = ''; return; }
  if (S.mode === 'design') {
    const tools = [['select', 'Select', 'V'], ['text', 'Text', 'T'], ['image', 'Image', 'I'], ['shape', 'Shape', 'R']];
    const lays = layoutsOf(t), base = real(t);
    const layRow = (id, name) => `<li class="layer lay${(S.layout || '') === id ? ' on' : ''}" data-l="${id}"><canvas width="44" height="${Math.round(44 * t.h / t.w)}" style="width:22px;height:${Math.round(22 * t.h / t.w)}px"></canvas>
        <span class="nm">${esc(name)}<br><span class="sub">${cardsOf(base).filter((c) => (layoutById(base, c.layout) ? c.layout : '') === id).length} cards</span></span></li>`;
    L.innerHTML = `<div class="sec"><h3>Draw</h3><div class="tools${S.layout ? ' locked' : ''}">${tools.map(([k, n, key]) =>
      `<button class="tool${S.tool === k ? ' on' : ''}" data-tool="${k}" title="${S.layout && k !== 'select' ? 'Switch to Base to add boxes' : `${n} (${key})`}">${ICON[k]}${n}<kbd>${key}</kbd></button>`).join('')}</div></div>
      <div class="sec"><h3>Layouts <span class="grow"></span><button class="btn small ghost" id="newLayout" title="A new look for this template, starting from the one selected">+ New</button></h3>
      ${lays.length ? `<ul class="layers" id="layList">${layRow('', 'Base')}${lays.map((l) => layRow(l.id, l.name)).join('')}</ul>`
        : '<p class="hint">Want some cards to look different, like a coloured type line? Add a layout, then pick it per card.</p>'}</div>
      <div class="sec" style="flex:1"><h3>Layers <span class="grow"></span><span class="muted">front to back</span></h3>
      ${t.regions.length ? `<ul class="layers" id="layers">${t.regions.slice().reverse().map((r) => `
        <li class="layer${r.id === S.sel ? ' on' : ''}${r.hidden ? ' off' : ''}" data-id="${r.id}" draggable="${S.layout ? 'false' : 'true'}">
          <span class="k">${KIND_TAG[r.kind]}</span>
          <span class="nm">${esc(r.label)}<br><span class="sub">${r.kind === 'shape' ? 'shape' : r.source === 'field' ? 'per card · ' + esc(r.key) : 'same on every card'}</span></span>
          <button class="eye" data-eye="${r.id}" title="${r.hidden ? 'Show' : 'Hide'}" aria-label="${r.hidden ? 'Show' : 'Hide'} ${esc(r.label)}">${r.hidden ? ICON.eyeOff : ICON.eye}</button>
        </li>`).join('')}</ul>` : '<p class="hint">Boxes you draw appear here. Drag them to change which is in front.</p>'}</div>`;
    $$('[data-tool]', L).forEach((b) => b.onclick = () => setTool(b.dataset.tool));
    $('#newLayout', L).onclick = newLayout;
    $$('#layList .lay', L).forEach((li) => {
      li.onclick = () => setLayout(li.dataset.l || null);
      const cv = $('canvas', li); const look = CF.applyLayout(base, li.dataset.l || null);
      CF.renderCard(cv.getContext('2d'), look, { pxPerMM: cv.width / t.w, design: true });
    });
    const list = $('#layers', L);
    if (list) {
      $$('.layer', list).forEach((li) => {
        li.onclick = (e) => { if (e.target.closest('[data-eye]')) return; select(li.dataset.id); };
        li.ondragstart = (e) => { e.dataTransfer.setData('text/plain', li.dataset.id); e.dataTransfer.effectAllowed = 'move'; };
        li.ondragover = (e) => { e.preventDefault(); li.classList.add('drop'); };
        li.ondragleave = () => li.classList.remove('drop');
        li.ondrop = (e) => {
          e.preventDefault(); li.classList.remove('drop');
          if (S.layout) { baseOnly('change which box is in front'); return; }
          const from = e.dataTransfer.getData('text/plain'); if (!from || from === li.dataset.id) return;
          const rs = t.regions; const a = rs.findIndex((r) => r.id === from); const moved = rs.splice(a, 1)[0];
          const b = rs.findIndex((r) => r.id === li.dataset.id);
          rs.splice(b + 1, 0, moved); // dropped onto a row: goes just in front of it
          commit(); renderLeft(); requestRender();
        };
      });
      $$('[data-eye]', list).forEach((b) => b.onclick = () => {
        const r = t.regions.find((x) => x.id === b.dataset.eye); r.hidden = !r.hidden; commit(); renderLeft(); requestRender();
      });
    }
  } else {
    const cs = cardsOf(t);
    L.innerHTML = `<div class="sec"><div class="row"><button class="btn primary" id="newCard">New card</button><button class="btn nf" id="importRows" title="Add cards from spreadsheet rows">Import</button>${cs.length ? '<button class="btn icon" id="copyCards" title="Copy or move cards into another template" aria-label="Copy or move cards into another template"><svg width="15" height="15" viewBox="0 0 16 16"><rect x="1.5" y="3" width="6" height="9" rx="1" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M9 7.5h5.5M12 5l2.5 2.5L12 10" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg></button>' : ''}</div>
      ${cs.length > 6 ? '<input type="search" id="cardSearch" placeholder="Search cards" style="margin-top:10px">' : ''}</div>
      ${cs.length ? `<ul class="cardlist" id="cardList"></ul>` : `<div class="sec"><p class="hint">No cards yet. Make one, or import rows from a spreadsheet: each column fills the field with the same name.</p></div>`}`;
    $('#newCard').onclick = newCard;
    $('#importRows').onclick = importDialog;
    if ($('#copyCards')) $('#copyCards').onclick = copyCardsDialog;
    const q = $('#cardSearch');
    if (q) q.oninput = () => fillCardList(q.value);
    fillCardList('');
  }
}
function fillCardList(q) {
  const ul = $('#cardList'); if (!ul) return;
  const t = tpl();
  q = (q || '').toLowerCase();
  const cs = cardsOf(t).filter((c) => !q || JSON.stringify(c.values).toLowerCase().includes(q))
    .sort((a, b) => (a.order ?? a.created) - (b.order ?? b.created));
  const tw = 34, th = Math.round(34 * t.h / t.w);
  ul.innerHTML = cs.map((c) => `<li class="crow${c.id === S.cardId ? ' on' : ''}" data-id="${c.id}"><canvas width="${tw * 2}" height="${th * 2}" style="width:${tw}px;height:${th}px"></canvas>
    <span class="nm">${rowText(c, t)}</span></li>`).join('');
  $$('.crow', ul).forEach((li) => {
    li.onclick = () => { S.cardId = li.dataset.id; renderAll(); };
    li.oncontextmenu = (e) => { e.preventDefault(); S.cardId = li.dataset.id; renderAll(); cardMenu(li); };
  });
  thumbsDirty();
}
const rowText = (c, t) => `${esc(cardLabel(c, t))}<br><span class="meta">${layoutName(c, t) ? esc(layoutName(c, t)) + ' · ' : ''}${fieldRegions(t).filter((r) => !CF.isEmpty(c.values[r.key])).length} of ${fieldRegions(t).length} fields</span>`;
let thumbTimer = 0;
function thumbsDirty() {
  clearTimeout(thumbTimer);
  thumbTimer = setTimeout(() => {
    const t = tpl(); if (!t || S.mode !== 'cards') return;
    $$('#cardList .crow').forEach((li) => {
      const c = S.cards.find((x) => x.id === li.dataset.id); const cv = $('canvas', li);
      if (!c || !cv) return;
      const nm = $('.nm', li), txt = rowText(c, t); if (nm && nm.innerHTML !== txt) nm.innerHTML = txt;
      const ctx = cv.getContext('2d'); ctx.clearRect(0, 0, cv.width, cv.height);
      drawCard(ctx, c, t, { pxPerMM: cv.width / t.w, values: c.values, design: false });
    });
  }, 250);
}

/* ======================================================= layouts */
function setLayout(id) {
  commit(true);
  S.layout = id || null; S.view = null; S.tool = 'select';
  if (S.mode !== 'design') S.mode = 'design';
  renderAll();
}
function newLayout() {
  commit(true);
  const b = real(tpl()), from = curLayout();
  b.layouts = b.layouts || [];
  let n = b.layouts.length + 1; while (b.layouts.some((l) => l.name === 'Layout ' + n)) n++;
  const L = { id: uid(), name: from ? from.name + ' copy' : 'Layout ' + n, tpl: clone((from && from.tpl) || {}), regions: clone((from && from.regions) || {}) };
  b.layouts.push(L);
  saveTpl(b); commit(true);
  S.layout = L.id; S.view = null; S.sel = null; S.tool = 'select';
  renderAll();
  setTimeout(() => { const f = $('#layName'); if (f) { f.focus(); f.select(); } }, 30);
}
function deleteLayout() {
  const b = real(tpl()), L = curLayout(); if (!L) return;
  const i = b.layouts.indexOf(L);
  const users = S.cards.filter((c) => c.templateId === b.id && c.layout === L.id);
  const blends = S.cards.filter((c) => c.templateId === b.id && c.layout2 === L.id);
  S.view = null; b.layouts.splice(i, 1);
  users.forEach((c) => { delete c.layout; saveCard(c); });
  blends.forEach((c) => { delete c.layout2; saveCard(c); });
  S.layout = null; S.sel = null;
  saveTpl(b); commit(true); renderAll();
  toast(`Deleted the ${L.name} layout${users.length ? `; ${users.length} card${users.length > 1 ? 's' : ''} now use Base` : ''}`, () => {
    const t2 = baseTpl(); if (!t2) return;
    t2.layouts = t2.layouts || []; t2.layouts.splice(i, 0, L);
    users.forEach((c) => { c.layout = L.id; saveCard(c); });
    blends.forEach((c) => { c.layout2 = L.id; saveCard(c); });
    saveTpl(t2); commit(true); S.layout = L.id; S.view = null; renderAll();
  });
}

function layNoteInner(r) {
  const lay = curLayout(), br = lay && real(tpl()).regions.find((x) => x.id === r.id);
  if (!br) return '';
  const changed = diffWords(layoutDiff(br, r));
  return changed.length
    ? `In <b>${esc(lay.name)}</b>, this box differs from Base: ${esc(changed.join(', '))}. <button type="button" class="btn small" id="rReset">Reset to Base</button>`
    : `In <b>${esc(lay.name)}</b>, this box matches Base. Anything you change here applies only to this layout.`;
}
function refreshLayNote() {
  const n = $('#right .laynote'), r = region();
  if (!n || !r || !S.layout) return;
  const html = layNoteInner(r); if (n.innerHTML !== html) n.innerHTML = html;
}
document.addEventListener('click', (e) => {
  if (!e.target.closest || !e.target.closest('#rReset')) return;
  const r = region(), br = r && S.layout && real(tpl()).regions.find((x) => x.id === r.id);
  if (!br) return;
  for (const k of Object.keys(br)) if (!BASE_ONLY.includes(k)) r[k] = clone(br[k]);
  commit(); renderAll();
});

/* ======================================================= tools & selection */
function setTool(k) { if (k !== 'select' && S.layout && S.mode === 'design') { baseOnly('add boxes'); return; } S.tool = k; if (k !== 'select') S.sel = null; renderLeft(); renderRight(); requestRender(); }
function select(id) {
  if (S.sel === id) return;
  S.sel = id; S.tool = 'select';
  renderLeft(); renderRight(); requestRender();
}

/* ======================================================= stage interaction */
const ov = $('#overlay');
let drag = null;
function mm(e) { const r = ov.getBoundingClientRect(); const z = ppm(); return { x: (e.clientX - r.left) / z, y: (e.clientY - r.top) / z }; }
function snapTargets(t, skip) {
  const xs = [0, t.w / 2, t.w], ys = [0, t.h / 2, t.h];
  for (const r of t.regions) {
    if (r.id === skip || r.hidden) continue;
    xs.push(r.x, r.x + r.w / 2, r.x + r.w); ys.push(r.y, r.y + r.h / 2, r.y + r.h);
  }
  return { xs, ys };
}
function snapVal(vals, targets, thr) {
  let best = null;
  for (const v of vals) for (const tv of targets) { const d = tv - v; if (Math.abs(d) <= thr && (!best || Math.abs(d) < Math.abs(best.d))) best = { d, at: tv }; }
  return best;
}
function grid(v, t, alt) { if (alt || !S.snap) return round(v, 2); const g = +t.grid || 1; return round(Math.round(v / g) * g, 3); }

ov.addEventListener('pointerdown', (e) => {
  const t = tpl(); if (!t || e.button !== 0) return;
  const p = mm(e);
  if (S.mode === 'cards') {
    const c = card(), box = e.target.closest('.box');
    const r = box && t.regions.find((x) => x.id === box.dataset.id);
    e.preventDefault();
    const mv = movableAt(c, p);
    if (mv) {
      ov.setPointerCapture(e.pointerId);
      const pv = c.values['@pos:' + mv.key] || {};
      drag = { type: 'pic', key: mv.key, start: p, orig: { x: +pv.x || 0, y: +pv.y || 0, s: +pv.s || 1 }, moved: false, focusKey: r && r.key };
      ov.style.cursor = 'grabbing';
      return;
    }
    if (r) requestAnimationFrame(() => focusField(r.key));
    return;
  }
  ov.setPointerCapture(e.pointerId);
  if (S.tool !== 'select') {
    const x = grid(p.x, t, e.altKey), y = grid(p.y, t, e.altKey);
    drag = { type: 'draw', x0: x, y0: y, x1: x, y1: y };
    return;
  }
  const h = e.target.closest('.h');
  const box = e.target.closest('.box');
  if (h && region()) {
    drag = { type: 'resize', h: h.dataset.h, start: p, orig: Object.assign({}, region()), moved: false };
  } else if (box) {
    select(box.dataset.id);
    drag = { type: 'move', start: p, orig: Object.assign({}, region()), moved: false };
  } else {
    if (S.sel) { S.sel = null; renderLeft(); renderRight(); requestRender(); }
  }
});
ov.addEventListener('pointermove', (e) => {
  if (!drag) { if (S.mode === 'cards') ov.style.cursor = movableAt(card(), mm(e)) ? 'grab' : ''; return; }
  if (drag.type === 'pic') {
    const p = mm(e), c = card(); if (!c) return;
    const dx = p.x - drag.start.x, dy = p.y - drag.start.y;
    if (!drag.moved && Math.hypot(dx, dy) < 0.6) return;
    drag.moved = true;
    c.values['@pos:' + drag.key] = { x: round(drag.orig.x + dx, 2), y: round(drag.orig.y + dy, 2), s: drag.orig.s };
    requestRender();
    return;
  }
  const t = tpl(), p = mm(e), z = ppm();
  const thr = 6 / z;
  clearGuides();
  if (drag.type === 'draw') {
    drag.x1 = grid(p.x, t, e.altKey); drag.y1 = grid(p.y, t, e.altKey);
    const x = Math.min(drag.x0, drag.x1), y = Math.min(drag.y0, drag.y1), w = Math.abs(drag.x1 - drag.x0), h = Math.abs(drag.y1 - drag.y0);
    ov.insertAdjacentHTML('beforeend', `<div class="drawbox" style="left:${x * z}px;top:${y * z}px;width:${w * z}px;height:${h * z}px"></div>
      <div class="dims" style="left:${(x + w) * z + 8}px;top:${(y + h) * z + 8}px">${fmtLen(w)} × ${fmtLen(h)}</div>`);
    return;
  }
  const r = region(); if (!r) return;
  const o = drag.orig;
  const dx = p.x - drag.start.x, dy = p.y - drag.start.y;
  if (!drag.moved && Math.hypot(dx, dy) * z < 3) return;
  drag.moved = true;
  const tg = snapTargets(t, r.id);
  const guides = [];
  if (drag.type === 'move') {
    let nx = o.x + dx, ny = o.y + dy;
    if (!e.altKey) {
      const sx = snapVal([nx, nx + o.w / 2, nx + o.w], tg.xs, thr);
      const sy = snapVal([ny, ny + o.h / 2, ny + o.h], tg.ys, thr);
      if (sx) { nx += sx.d; guides.push(['x', sx.at]); } else nx = grid(nx, t);
      if (sy) { ny += sy.d; guides.push(['y', sy.at]); } else ny = grid(ny, t);
    }
    if (e.shiftKey) { if (Math.abs(dx) > Math.abs(dy)) ny = o.y; else nx = o.x; }
    r.x = round(nx, 3); r.y = round(ny, 3);
  } else {
    let x0 = o.x, y0 = o.y, x1 = o.x + o.w, y1 = o.y + o.h;
    const hd = drag.h;
    const sn = (v, arr, axis) => {
      if (e.altKey) return round(v, 3);
      const s = snapVal([v], arr, thr);
      if (s) { guides.push([axis, s.at]); return s.at; }
      return grid(v, t);
    };
    if (hd.includes('w')) x0 = sn(o.x + dx, tg.xs, 'x');
    if (hd.includes('e')) x1 = sn(o.x + o.w + dx, tg.xs, 'x');
    if (hd.includes('n')) y0 = sn(o.y + dy, tg.ys, 'y');
    if (hd.includes('s')) y1 = sn(o.y + o.h + dy, tg.ys, 'y');
    if (e.shiftKey && hd.length === 2) { // keep proportions from a corner
      const ar = o.w / o.h; const w = Math.abs(x1 - x0); const h = w / ar;
      if (hd.includes('n')) y0 = y1 - h; else y1 = y0 + h;
    }
    const minS = 1;
    r.x = round(Math.min(x0, x1 - minS), 3); r.y = round(Math.min(y0, y1 - minS), 3);
    r.w = round(Math.max(minS, Math.abs(x1 - x0)), 3); r.h = round(Math.max(minS, Math.abs(y1 - y0)), 3);
  }
  requestRender();
  updatePosFields();
  for (const [axis, at] of guides) {
    ov.insertAdjacentHTML('beforeend', axis === 'x'
      ? `<div class="guide" style="left:${at * z - 0.5}px;top:-40px;width:1px;height:calc(100% + 80px)"></div>`
      : `<div class="guide" style="top:${at * z - 0.5}px;left:-40px;height:1px;width:calc(100% + 80px)"></div>`);
  }
  ov.insertAdjacentHTML('beforeend', `<div class="dims" style="left:${(r.x + r.w) * z + 8}px;top:${(r.y + r.h) * z + 8}px">${drag.type === 'move' ? fmtLen(r.x) + ', ' + fmtLen(r.y) : fmtLen(r.w) + ' × ' + fmtLen(r.h)}</div>`);
});
const endDrag = (e) => {
  if (!drag) return;
  const t = tpl(), d = drag; drag = null;
  clearGuides();
  if (d.type === 'pic') {
    ov.style.cursor = '';
    if (d.moved && card()) { saveCard(card()); thumbsDirty(); syncPosRow(d.key); }
    else if (d.focusKey) requestAnimationFrame(() => focusField(d.focusKey));
    return;
  }
  if (d.type === 'draw') {
    let x = Math.min(d.x0, d.x1), y = Math.min(d.y0, d.y1), w = Math.abs(d.x1 - d.x0), h = Math.abs(d.y1 - d.y0);
    if (w < 2 || h < 2) { // a click: make a sensibly sized box there
      w = S.tool === 'image' ? Math.min(30, t.w * 0.6) : Math.min(35, t.w * 0.6); h = S.tool === 'image' ? 20 : 8;
      x = clamp(x, 0, t.w - w); y = clamp(y, 0, t.h - h);
    }
    const r = newRegion(t, S.tool, x, y, w, h);
    t.regions.push(r);
    S.tool = 'select'; S.sel = r.id;
    commit(); renderLeft(); renderRight(); requestRender();
    setTimeout(() => { const lab = $('#rLabel'); if (lab) { lab.focus(); lab.select(); } }, 30);
    return;
  }
  if (d.moved) { commit(); renderRight(); }
  requestRender();
};
ov.addEventListener('pointerup', endDrag);
ov.addEventListener('pointercancel', endDrag);
ov.addEventListener('dblclick', (e) => {
  if (S.mode !== 'design') return;
  const box = e.target.closest('.box'); if (!box) return;
  select(box.dataset.id);
  setTimeout(() => { const ta = $('#right textarea'); if (ta) ta.focus(); }, 20);
});
function clearGuides() { $$('.guide,.drawbox,.dims', ov).forEach((n) => n.remove()); }
const fmtLen = (mmv) => (U() === 'in' ? round(mmv / 25.4, 2) + ' in' : round(mmv, 1) + ' mm');

// Dropping an image file on the card fills the image box under it.
const stage = $('#stage');
stage.addEventListener('dragover', (e) => {
  if (!e.dataTransfer.types.includes('Files')) return;
  e.preventDefault();
  const r = imageRegionAt(e);
  $$('.box.drag', ov).forEach((b) => b.classList.remove('drag'));
  if (r) { const b = $(`.box[data-id="${r.id}"]`, ov); if (b) b.classList.add('drag'); }
});
stage.addEventListener('dragleave', () => $$('.box.drag', ov).forEach((b) => b.classList.remove('drag')));
stage.addEventListener('drop', async (e) => {
  const files = Array.from(e.dataTransfer.files || []).filter((f) => /^image\//.test(f.type));
  if (!files.length) return;
  e.preventDefault();
  $$('.box.drag', ov).forEach((b) => b.classList.remove('drag'));
  const r = imageRegionAt(e);
  if (!r) { toast('Drop the picture onto an image box.'); return; }
  await setImageFor(r, files[0]);
});
function imageRegionAt(e) {
  const t = tpl(); if (!t) return null;
  const p = mm(e);
  const hits = t.regions.filter((r) => r.kind === 'image' && !r.hidden && p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h);
  const pick = hits.reverse().find((r) => (S.mode === 'cards' ? r.source === 'field' : true));
  return pick || null;
}
async function setImageFor(r, file) {
  try {
    setSave('Uploading…');
    const ref = await storeImage(file);
    if (S.mode === 'cards' && r.source === 'field') {
      const c = card() || newCard(true);
      c.values[r.key] = ref; saveCard(c); renderRight(); thumbsDirty();
    } else {
      r.image.ref = ref; commit(); renderRight();
    }
    requestRender();
  } catch (err) { toast(err.message || 'That picture could not be added.'); setSave(''); }
}

/* zoom bar */
function renderZoomBar() {
  let zb = $('#zoombar');
  if (!zb) { zb = document.createElement('div'); zb.id = 'zoombar'; $('#stageWrap').appendChild(zb); }
  const t = tpl();
  if (!t) { zb.remove(); return; }
  const cs = cardsOf(t);
  zb.innerHTML = `<button class="btn icon ghost" data-z="-" title="Zoom out" aria-label="Zoom out">−</button><span class="z" id="zoomLabel"></span>
    <button class="btn icon ghost" data-z="+" title="Zoom in" aria-label="Zoom in">+</button><button class="btn ghost" data-z="fit">Fit</button>
    ${S.mode === 'design' ? `<button class="btn ghost" data-z="grid" title="Show the grid">${S.showGrid ? 'Hide grid' : 'Grid'}</button>
      ${cs.length ? `<select id="previewSel" title="Fill the design with a card's text"><option value="">Preview: sample text</option>${cs.map((c) => `<option value="${c.id}"${S.previewCard === c.id ? ' selected' : ''}>Preview: ${esc(cardLabel(c, t))}</option>`).join('')}</select>` : ''}` : ''}`;
  $$('[data-z]', zb).forEach((b) => b.onclick = () => {
    const v = b.dataset.z;
    if (v === 'fit') S.zoom = 'fit';
    else if (v === 'grid') { S.showGrid = !S.showGrid; renderZoomBar(); }
    else { const cur = ppm(); S.zoom = clamp(v === '+' ? cur * 1.25 : cur / 1.25, 1, 40); }
    requestRender();
  });
  const ps = $('#previewSel', zb);
  if (ps) ps.onchange = () => { S.previewCard = ps.value; requestRender(); };
  requestRender();
}
let wheelSave = 0;
stage.addEventListener('wheel', (e) => {
  if (!tpl()) return;
  if (!(e.ctrlKey || e.metaKey)) {
    // over a movable picture in Cards mode, the wheel resizes it
    const c = S.mode === 'cards' ? card() : null, mv = c && movableAt(c, mm(e));
    if (!mv) return;
    e.preventDefault();
    const k = '@pos:' + mv.key, pv = c.values[k] || {};
    c.values[k] = { x: +pv.x || 0, y: +pv.y || 0, s: round(clamp((+pv.s || 1) * (e.deltaY < 0 ? 1.05 : 1 / 1.05), 0.3, 3), 3) };
    requestRender(); syncPosRow(mv.key);
    clearTimeout(wheelSave); wheelSave = setTimeout(() => { saveCard(c); thumbsDirty(); }, 350);
    return;
  }
  e.preventDefault();
  S.zoom = clamp(ppm() * (e.deltaY < 0 ? 1.1 : 1 / 1.1), 1, 40); requestRender();
}, { passive: false });
new ResizeObserver(() => { if (S.zoom === 'fit') requestRender(); }).observe(stage);

/* ======================================================= right pane (design) */
const getPath = (o, p) => p.split('.').reduce((a, k) => (a == null ? a : a[k]), o);
function setPath(o, p, v) { const ks = p.split('.'); const last = ks.pop(); const tgt = ks.reduce((a, k) => (a[k] = a[k] && typeof a[k] === 'object' ? a[k] : {}), o); tgt[last] = v; }

function fontOptions(sel) {
  const custom = Array.from(CF.customFonts);
  const opt = (f) => `<option value="${esc(f)}"${f === sel ? ' selected' : ''}>${esc(f)}</option>`;
  const known = new Set([...custom, ...CF.FONTS.map((f) => f[0]), ...CF.SYSTEM_FONTS]);
  return (sel && !known.has(sel) ? `<optgroup label="Missing">${opt(sel)}</optgroup>` : '') +
    (custom.length ? `<optgroup label="Your fonts">${custom.map(opt).join('')}</optgroup>` : '') +
    `<optgroup label="Web fonts">${CF.FONTS.map((f) => opt(f[0])).join('')}</optgroup>` +
    `<optgroup label="System">${CF.SYSTEM_FONTS.map(opt).join('')}</optgroup>`;
}
const pct = (v) => Math.round(+v * 100) + '%';
const rangeHTML = (path, val, min, max, step, show) => `<div class="rng"><input type="range" data-f="${path}" min="${min}" max="${max}" step="${step}" value="${val}"><span class="rv" data-show="${path}">${show(val)}</span></div>`;
const FADE_OPTS = [['none', 'linear-gradient(currentColor,currentColor)', 'Solid'], ['down', 'linear-gradient(to bottom,currentColor,transparent)', 'Fades downward'], ['up', 'linear-gradient(to top,currentColor,transparent)', 'Fades upward'],
  ['right', 'linear-gradient(to right,currentColor,transparent)', 'Fades to the right'], ['left', 'linear-gradient(to left,currentColor,transparent)', 'Fades to the left'],
  ['vband', 'linear-gradient(to bottom,transparent,currentColor 35%,currentColor 65%,transparent)', 'Solid band, fades at top and bottom'], ['hband', 'linear-gradient(to right,transparent,currentColor 35%,currentColor 65%,transparent)', 'Solid band, fades at left and right'],
  ['radial', 'radial-gradient(closest-side,currentColor,transparent)', 'Solid centre, fades outward']].map(([v, g, tip]) => [v, `<span class="fadeic" style="background:${g}"></span>`, tip]);
const FADE_HELP = { down: 'Solid at the top', up: 'Solid at the bottom', right: 'Solid on the left', left: 'Solid on the right', vband: 'Solid in the middle', hband: 'Solid in the middle', radial: 'Solid in the centre' };
const segHTML = (path, opts, cur) => `<div class="seg wide" data-seg="${path}">${opts.map(([v, l, tip]) =>
  `<button type="button" data-v="${v}" class="${String(cur) === String(v) ? 'on' : ''}"${tip ? ` title="${tip}"` : ''}>${l}</button>`).join('')}</div>`;
const numHTML = (path, val, unit, step = 0.5, min = '', extra = '') => `<div class="unit"><input type="number" data-f="${path}"${unit === 'len' ? ' data-u="len"' : ''} value="${unit === 'len' ? toU(val) : val}" step="${unit === 'len' ? (U() === 'in' ? 0.01 : step) : step}"${min !== '' ? ` min="${min}"` : ''}${extra}><span>${unit === 'len' ? U() : unit}</span></div>`;
const colorHTML = (path, val, allowNone) => `<div class="row"><input type="color" list="cfSwatches" data-f="${path}" value="${/^#[0-9a-f]{6}$/i.test(val || '') ? val : '#000000'}" aria-label="Colour">
  <input type="text" data-f="${path}" data-hex value="${esc(val || '')}" placeholder="${allowNone ? 'None' : '#000000'}" spellcheck="false"></div>`;

function rtEditor(id, path, value, rows = 4, placeholder = '') {
  return `<div class="rt"><div class="rtbar" data-for="${id}">
    <button type="button" data-rt="b" title="Bold (${MOD}+B)"><b>B</b></button><button type="button" data-rt="i" title="Italic (${MOD}+I)"><i>I</i></button>
    <button type="button" data-rt="u" title="Underline (${MOD}+U)"><u>U</u></button><button type="button" data-rt="s" title="Strikethrough"><s>S</s></button>
    <button type="button" data-rt="size" title="Size">Size</button><button type="button" data-rt="font" title="Font">Font</button>
    <button type="button" data-rt="color" title="Colour">Colour</button><button type="button" data-rt="sym" title="Insert a symbol">{ }</button>
    <button type="button" data-rt="help" title="How to format text" style="margin-left:auto">?</button></div>
    <textarea id="${id}" ${path ? `data-f="${path}"` : ''} rows="${rows}" spellcheck="true" placeholder="${esc(placeholder)}">${esc(value || '')}</textarea></div>`;
}
// Edits go through insertText where the browser supports it, so Ctrl+Z in the box undoes them
function typeInto(ta, text, s, e) {
  ta.focus(); ta.setSelectionRange(s, e);
  let ok = false;
  try { ok = document.execCommand('insertText', false, text); } catch (_) { ok = false; }
  if (!ok || ta.value.slice(s, s + text.length) !== text) {
    ta.setRangeText(text, s, e, 'end');
    ta.dispatchEvent(new Event('input', { bubbles: true }));
  }
}
function wrapSel(ta, before, after) {
  const s = ta.selectionStart, e = ta.selectionEnd, mid = ta.value.slice(s, e);
  typeInto(ta, before + mid + after, s, e);
  ta.setSelectionRange(s + before.length, s + before.length + mid.length);
}
function insertAt(ta, text) { typeInto(ta, text, ta.selectionStart, ta.selectionEnd); }
function bindRT(root) {
  $$('.rtbar', root).forEach((bar) => {
    const ta = $('#' + bar.dataset.for, root);
    ta.addEventListener('keydown', (e) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      const k = e.key.toLowerCase();
      if (k === 'b') { e.preventDefault(); wrapSel(ta, '**', '**'); }
      if (k === 'i') { e.preventDefault(); wrapSel(ta, '*', '*'); }
      if (k === 'u') { e.preventDefault(); wrapSel(ta, '__', '__'); }
    });
    $$('[data-rt]', bar).forEach((b) => b.onclick = () => {
      const a = b.dataset.rt;
      if (a === 'b') wrapSel(ta, '**', '**');
      else if (a === 'i') wrapSel(ta, '*', '*');
      else if (a === 'u') wrapSel(ta, '__', '__');
      else if (a === 's') wrapSel(ta, '~~', '~~');
      else if (a === 'size') openItems(b, [6, 7, 8, 9, 10, 11, 12, 14, 16, 18, 24, 32].map((n) => ({ label: n + ' pt', action: () => wrapSel(ta, `[size=${n}]`, '[/size]') }))
        .concat(['-', { label: 'A little bigger', hint: '+2', action: () => wrapSel(ta, '[size=+2]', '[/size]') }, { label: 'A little smaller', hint: '−2', action: () => wrapSel(ta, '[size=-2]', '[/size]') }]));
      else if (a === 'font') {
        const all = [...CF.customFonts, ...CF.FONTS.map((f) => f[0]), ...CF.SYSTEM_FONTS];
        openItems(b, all.map((f) => ({ label: f, action: () => wrapSel(ta, `[font=${f}]`, '[/font]') })));
      } else if (a === 'color') {
        const sw = ['#161616', '#5d5a54', '#ffffff', '#d23a3a', '#e0781e', '#e9b824', '#2e9e5b', '#2f6fd6', '#7b3fc4', '#b0306f', '#8a6a3b', '#0f7c8a'];
        openMenu(b, `<div class="swatches">${sw.map((c) => `<button data-c="${c}" style="background:${c}" aria-label="${c}"></button>`).join('')}</div>
          <div class="row" style="padding:0 8px 8px"><input type="color" id="swPick" value="#d23a3a"><button class="btn" id="swUse">Use</button></div>`, (m) => {
          $$('[data-c]', m).forEach((x) => x.onclick = () => { closeMenu(); wrapSel(ta, `[color=${x.dataset.c}]`, '[/color]'); });
          $('#swUse', m).onclick = () => { const c = $('#swPick', m).value; closeMenu(); wrapSel(ta, `[color=${c}]`, '[/color]'); };
        });
      } else if (a === 'sym') symbolMenu(b, (code) => insertAt(ta, `{${code}}`));
      else if (a === 'help') helpDialog();
    });
  });
}
function symbolMenu(anchor, pick) {
  const list = S.symbols.slice();
  const nums = ['1', '2', '3', 'X'];
  openMenu(anchor, `<div class="mh">Your symbols</div>${list.length ? `<div class="symgrid">${list.map((s, i) =>
    `<button data-s="${i}"><canvas width="44" height="44" style="width:22px;height:22px"></canvas>${esc(firstCode(s))}</button>`).join('')}</div>` : '<div class="mh" style="padding-bottom:8px">None yet. Add them under Symbols &amp; fonts.</div>'}
    <div class="mh">Numbers</div><div class="symgrid">${nums.map((n) => `<button data-n="${n}"><canvas width="44" height="44" style="width:22px;height:22px"></canvas>${n}</button>`).join('')}</div>
    <hr><button class="mi" id="symLib">Manage symbols…</button>`, (m) => {
    $$('[data-s]', m).forEach((b) => { drawSymPreview($('canvas', b), list[+b.dataset.s]); b.onclick = () => { closeMenu(); pick(firstCode(list[+b.dataset.s])); }; });
    $$('[data-n]', m).forEach((b) => { drawSymPreview($('canvas', b), { kind: 'badge', shape: 'circle', fill: '#c9c6c0', color: '#1b1b1b', text: b.dataset.n }); b.onclick = () => { closeMenu(); pick(b.dataset.n); }; });
    $('#symLib', m).onclick = () => { closeMenu(); libraryDialog('symbols'); };
  });
}
const firstCode = (s) => String(s.code || '').split(',')[0].trim();
function drawSymPreview(cv, def) {
  const ctx = cv.getContext('2d'); ctx.clearRect(0, 0, cv.width, cv.height);
  const px = cv.height * 0.98;
  CF.drawSymbol(ctx, def, (cv.width - px * 1.02) / 2, cv.height / 2 + px * 0.34, px);
}

function renderRight() {
  const R = $('#right'), t = tpl();
  if (!t) { R.innerHTML = ''; return; }
  if (S.mode === 'cards') return renderCardForm();
  const r = region();
  if (!r) return renderCardSettings();
  const tx = r.text;
  const isText = r.kind === 'text', isImg = r.kind === 'image';
  const lay = curLayout();
  R.innerHTML = `${lay ? `<div class="laynote">${layNoteInner(r)}</div>` : ''}
  <div class="sec"><h3>${{ text: 'Text box', image: 'Image box', shape: 'Shape' }[r.kind]}<span class="grow"></span>
    <button class="btn icon ghost" id="rDup" title="Duplicate (${MOD}+D)" aria-label="Duplicate"><svg width="15" height="15" viewBox="0 0 16 16"><rect x="5" y="5" width="9" height="9" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M11 3.5V3a1 1 0 0 0-1-1H3a1 1 0 0 0-1 1v7a1 1 0 0 0 1 1h.5" fill="none" stroke="currentColor" stroke-width="1.4"/></svg></button>
    <button class="btn icon ghost" id="rDel" title="Delete (Del)" aria-label="Delete"><svg width="15" height="15" viewBox="0 0 16 16"><path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.7 9h5.6l.7-9" fill="none" stroke="currentColor" stroke-width="1.4"/></svg></button></h3>
    <div class="fld"><label class="f" for="rLabel">Name</label><input type="text" id="rLabel" value="${esc(r.label)}"></div>
    ${r.kind !== 'shape' ? `
    <div class="fld"><label class="f">Content</label>${segHTML('source', [['field', 'Per card', 'Each card fills this in'], ['fixed', 'Same on all', 'Identical on every card']], r.source)}</div>
    ${r.source === 'field' ? `<div class="fld"><label class="f" for="rKey">Field key <span class="muted">— used for imports and {{${esc(r.key)}}}</span></label><input type="text" id="rKey" value="${esc(r.key)}" spellcheck="false"></div>` : ''}` : ''}
  </div>
  ${isText ? `<div class="sec">
    ${r.source === 'fixed' ? `<div class="fld"><label class="f">Text</label>${rtEditor('rtContent', 'text.content', tx.content, 4)}</div>`
      : `<div class="fld"><label class="f">Sample text <span class="muted">— shown while designing</span></label>${rtEditor('rtSample', 'text.sample', tx.sample, 3)}</div>
         <div class="fld"><label class="f" for="rDef">Default <span class="muted">— used when a card leaves this blank</span></label><input type="text" id="rDef" data-f="text.def" value="${esc(tx.def)}"></div>
         <label class="check"><input type="checkbox" data-f="hideEmpty"${r.hideEmpty ? ' checked' : ''}> Hide the whole box when a card leaves it blank</label>`}
  </div>
  <div class="sec"><h3>Text style</h3>
    <div class="fld"><label class="f">Font</label><select data-f="text.font">${fontOptions(tx.font)}</select></div>
    <div class="grid2 fld"><div><label class="f">Size</label>${numHTML('text.size', tx.size, 'pt', 0.5, 2)}</div><div><label class="f">Colour</label>${colorHTML('text.color', tx.color)}</div></div>
    <div class="row fld"><div class="seg wide"><button type="button" data-tog="text.bold" class="${tx.bold ? 'on' : ''}"><b>Bold</b></button><button type="button" data-tog="text.italic" class="${tx.italic ? 'on' : ''}"><i>Italic</i></button></div></div>
    <div class="fld"><label class="f">Align</label>${segHTML('text.align', [['left', 'Left'], ['center', 'Centre'], ['right', 'Right'], ['justify', 'Justify']], tx.align)}</div>
    <div class="fld"><label class="f">Effect <span class="muted">— helps text read over art</span></label>${segHTML('text.effect', [['none', 'None'], ['shadow', 'Shadow'], ['outline', 'Outline'], ['glow', 'Glow']], tx.effect || 'none')}</div>
    ${tx.effect && tx.effect !== 'none' ? `<div class="grid2 fld"><div><label class="f">Effect colour</label>${colorHTML('text.effectColor', tx.effectColor || (tx.effect === 'shadow' ? '#000000' : '#ffffff'))}</div>
      <div><label class="f">${tx.effect === 'outline' ? 'Thickness' : 'Spread'}</label>${rangeHTML('text.effectSize', tx.effectSize ?? (tx.effect === 'outline' ? 0.3 : tx.effect === 'glow' ? 0.9 : 0.5), 0, 2, 0.05, (v) => toU(+v) + ' ' + U())}</div></div>` : ''}
    <div class="fld"><label class="f">Vertical</label>${segHTML('text.valign', [['top', 'Top'], ['middle', 'Middle'], ['bottom', 'Bottom']], tx.valign)}</div>
    <div class="grid2 fld"><div><label class="f">Line spacing</label>${numHTML('text.lh', tx.lh, '×', 0.05, 0.6)}</div><div><label class="f">Padding</label>${numHTML('text.pad', tx.pad, 'len', 0.5, 0)}</div></div>
    <label class="check fld"><input type="checkbox" data-f="text.fit"${tx.fit ? ' checked' : ''}> Shrink long text to fit</label>
    ${tx.fit ? `<div class="fld"><label class="f">No smaller than</label>${numHTML('text.min', tx.min, 'pt', 0.5, 2)}</div>` : ''}
    ${S.info[r.id] && S.info[r.id].overflow ? '<p class="warnline">The sample text doesn\'t fit, even at the smallest size.</p>' : ''}
  </div>` : ''}
  ${isImg ? `<div class="sec">
    ${r.source === 'fixed' ? `<div class="fld"><label class="f">Image</label>${imgFieldHTML('rImg', r.image.ref)}</div>`
      : `<div class="fld"><label class="f">Default image <span class="muted">— optional</span></label>${imgFieldHTML('rImg', r.image.ref)}</div>
         <label class="check fld"><input type="checkbox" data-f="hideEmpty"${r.hideEmpty ? ' checked' : ''}> Hide the box when a card has no image</label>`}
    <div class="fld"><label class="f">Fit</label>${segHTML('image.fit', [['cover', 'Fill'], ['contain', 'Fit inside'], ['stretch', 'Stretch']], r.image.fit)}</div>
    <div class="fld cardopts"><label class="f">In Cards mode</label>
      <label class="check"><input type="checkbox" data-f="tintable" data-rerender${r.tintable ? ' checked' : ''}> Each card can tint this picture</label>
      ${r.tintable ? `<div class="sub-fld"><label class="f">Tint style</label>${segHTML('tintMode', [['soft', 'Soft', 'A gentle wash that keeps the picture’s own tones'], ['color', 'Colour', 'Recolours it fully, keeping light and shadow'], ['overlay', 'Rich', 'Deeper, more saturated'], ['multiply', 'Dark', 'Darkens towards the colour'], ['screen', 'Light', 'Lightens towards the colour']], r.tintMode || 'soft')}</div>` : ''}
      <label class="check"><input type="checkbox" data-f="movable" data-rerender${r.movable ? ' checked' : ''}> Each card can move and resize this picture</label>
      ${r.tintable || r.movable ? `<p class="hint">${r.movable ? 'On a card, drag the picture to move it and scroll over it to resize. ' : ''}${r.tintable ? 'Pick each card’s tint in its form.' : ''}</p>` : ''}
    </div>
    ${r.image.fit !== 'stretch' ? `<div class="fld"><div><label class="f">Across</label>${segHTML('image.align', [['left', 'Left'], ['center', 'Centre'], ['right', 'Right']], r.image.align || 'center')}</div>
      <div style="margin-top:10px"><label class="f">Up and down</label>${segHTML('image.valign', [['top', 'Top'], ['middle', 'Middle'], ['bottom', 'Bottom']], r.image.valign || 'middle')}</div></div>
    <p class="hint">${r.image.fit === 'contain' ? 'Where the whole picture sits in the box. For a cut-out character, Bottom keeps their feet on the ground.' : 'Which part of the picture stays in view when it’s cropped.'}</p>` : ''}
  </div>` : ''}
  <div class="sec"><h3>Box</h3>
    <div class="fld"><label class="f">Shape</label>${segHTML('shape', [['rect', 'Square'], ['round', 'Rounded'], ['ellipse', 'Oval']], r.shape)}</div>
    ${r.shape === 'round' ? `<div class="fld"><label class="f">Corner radius</label>${numHTML('radius', r.radius, 'len', 0.5, 0)}</div>` : ''}
    <div class="fld"><label class="f">Fill</label>${colorHTML('fill', r.fill, true)}</div>
    ${r.fill ? `<div class="fld"><label class="f">Fill opacity</label>${rangeHTML('fillA', r.fillA ?? 1, 0, 1, 0.05, pct)}</div>` : ''}
    <div class="grid2 fld"><div><label class="f">Border</label>${colorHTML('stroke', r.stroke, true)}</div><div><label class="f">Border width</label>${numHTML('strokeW', r.strokeW, 'len', 0.1, 0)}</div></div>
  </div>
  <div class="sec"><h3>See-through</h3>
    <div class="fld"><label class="f">Fade</label>${segHTML('fade.type', FADE_OPTS, (r.fade && r.fade.type) || 'none')}</div>
    ${r.fade && r.fade.type && r.fade.type !== 'none' ? `
    <div class="fld"><label class="f">${FADE_HELP[r.fade.type]}, down to</label>${rangeHTML('fade.to', r.fade.to ?? 0, 0, 1, 0.05, pct)}</div>
    <div class="grid2 fld"><div><label class="f">Fade starts</label>${rangeHTML('fade.start', r.fade.start ?? 0, 0, 1, 0.05, pct)}</div><div><label class="f">Fade ends</label>${rangeHTML('fade.end', r.fade.end ?? 1, 0, 1, 0.05, pct)}</div></div>` : ''}
    <div class="fld"><label class="f">Frosted glass <span class="muted">— blurs the art behind the box</span></label>${rangeHTML('blur', r.blur || 0, 0, 3, 0.1, (v) => (+v ? toU(+v) + ' ' + U() : 'Off'))}</div>
    <p class="hint">${r.kind === 'text' ? 'Text stays solid; the fill and border fade.' : r.kind === 'image' ? 'The picture, fill and border fade together.' : 'The fill and border fade together.'}${!r.fill && !(r.stroke && +r.strokeW > 0) && r.kind !== 'image' && !+r.blur ? ' Give the box a fill colour to see it.' : ''}</p>
  </div>
  <div class="sec"><h3>Position</h3>
    <div class="grid2 fld" id="posFields"><div><label class="f">X</label>${numHTML('x', r.x, 'len')}</div><div><label class="f">Y</label>${numHTML('y', r.y, 'len')}</div>
      <div><label class="f">Width</label>${numHTML('w', r.w, 'len', 0.5, 1)}</div><div><label class="f">Height</label>${numHTML('h', r.h, 'len', 0.5, 1)}</div></div>
    <div class="fld"><label class="f">Align to card</label><div class="seg wide" id="alignCard">
      <button type="button" data-a="l" title="Left edge">⇤</button><button type="button" data-a="c" title="Centre across">↔</button><button type="button" data-a="r" title="Right edge">⇥</button>
      <button type="button" data-a="t" title="Top edge">⤒</button><button type="button" data-a="m" title="Centre down">↕</button><button type="button" data-a="b" title="Bottom edge">⤓</button></div></div>
    <div class="row"><button class="btn" id="rFwd">Bring forward</button><button class="btn" id="rBack">Send back</button></div>
  </div>`;
  bindInspector(R, r);
  bindRT(R);
  $$('[data-rerender]', R).forEach((el) => el.addEventListener('change', () => setTimeout(renderRight, 0)));
  if (lay) for (const id of ['rDup', 'rDel', 'rFwd', 'rBack']) { const b = $('#' + id); if (b) { b.disabled = true; b.title = 'Switch to Base to add, delete or reorder boxes'; } }
  $('#rDup').onclick = duplicateRegion;
  $('#rDel').onclick = deleteRegion;
  $('#rFwd').onclick = () => reorder(1);
  $('#rBack').onclick = () => reorder(-1);
  $$('#alignCard button', R).forEach((b) => b.onclick = () => {
    const a = b.dataset.a;
    if (a === 'l') r.x = 0; if (a === 'r') r.x = round(t.w - r.w, 3); if (a === 'c') r.x = round((t.w - r.w) / 2, 3);
    if (a === 't') r.y = 0; if (a === 'b') r.y = round(t.h - r.h, 3); if (a === 'm') r.y = round((t.h - r.h) / 2, 3);
    commit(); updatePosFields(); requestRender();
  });
  const lab = $('#rLabel');
  lab.oninput = () => { r.label = lab.value; renderLeftSoon(); renderOverlay(); };
  lab.onchange = () => {
    r.label = lab.value.trim() || r.label;
    if (r.keyAuto && r.source === 'field') setKey(r, slug(r.label), true);
    commit(); renderLeft(); renderRight();
  };
  const key = $('#rKey');
  if (key) key.onchange = () => { r.keyAuto = false; setKey(r, slug(key.value)); commit(); renderLeft(); renderRight(); };
  if (isImg) bindImgField($('#rImg'), () => r.image.ref, (ref) => { r.image.ref = ref; commit(); renderRight(); requestRender(); });
}
let leftTimer = 0;
const renderLeftSoon = () => { clearTimeout(leftTimer); leftTimer = setTimeout(renderLeft, 200); };
function setKey(r, k, quiet) {
  const t = tpl();
  k = uniqueKey(t, k || 'field', r.id);
  const old = r.key;
  if (k === old) return;
  const stillUsed = t.regions.some((x) => x.id !== r.id && x.key === old);
  for (const c of cardsOf(t)) {
    if (old in c.values) {
      if (!(k in c.values)) c.values[k] = c.values[old];
      if (!stillUsed) delete c.values[old];
      saveCard(c);
    }
  }
  r.key = k;
  if (!quiet) toast(`Field key is now “${k}”`);
}
function bindInspector(root, obj) {
  $$('[data-f]', root).forEach((el) => {
    const path = el.dataset.f;
    const read = () => {
      if (el.type === 'checkbox') return el.checked;
      if (el.type === 'number' || el.type === 'range') { let v = parseFloat(el.value); if (isNaN(v)) return undefined; return el.dataset.u ? fromU(v) : v; }
      return el.value;
    };
    const apply = (final) => {
      let v = read();
      if (v === undefined) return;
      if (el.dataset.hex !== undefined) {
        v = v.trim();
        if (v && !/^#?[0-9a-f]{3}([0-9a-f]{3})?$/i.test(v) && !/^[a-z]+$/i.test(v)) return;
        if (/^[0-9a-f]{6}$/i.test(v)) v = '#' + v;
        const sw = el.parentElement.querySelector('input[type=color]');
        if (sw && /^#[0-9a-f]{6}$/i.test(v)) sw.value = v;
      }
      if (el.type === 'color') { const tx = el.parentElement.querySelector('[data-hex]'); if (tx) tx.value = v; }
      setPath(obj, path, v);
      requestRender();
      if (/^(x|y|w|h)$/.test(path)) renderOverlay();
      commit(final);
      if (final && /^(text\.fit|fill|hideEmpty)$/.test(path)) renderRight();
    };
    el.addEventListener('input', () => apply(false));
    el.addEventListener('change', () => apply(true));
    if (el.type === 'range') {
      const out = root.querySelector(`[data-show="${path}"]`);
      if (out) el.addEventListener('input', () => { const v = +el.value; out.textContent = path === 'blur' ? (v ? toU(v) + ' ' + U() : 'Off') : path === 'text.effectSize' ? toU(v) + ' ' + U() : pct(v); });
    }
  });
  $$('[data-seg]', root).forEach((seg) => $$('button', seg).forEach((b) => b.onclick = () => {
    setPath(obj, seg.dataset.seg, b.dataset.v);
    if (seg.dataset.seg === 'source' && b.dataset.v === 'field' && !obj.key) obj.key = uniqueKey(tpl(), slug(obj.label), obj.id);
    commit(); requestRender(); renderRight(); renderLeft();
  }));
  $$('[data-tog]', root).forEach((b) => b.onclick = () => {
    setPath(obj, b.dataset.tog, !getPath(obj, b.dataset.tog)); b.classList.toggle('on'); commit(); requestRender();
  });
}
function updatePosFields() {
  const r = region(); const pf = $('#posFields'); if (!r || !pf) return;
  $$('input', pf).forEach((i) => { if (document.activeElement !== i) i.value = toU(r[i.dataset.f]); });
}
function renderLayoutSettings(L) {
  const R = $('#right'), t = tpl(), b = real(t);
  const users = cardsOf(b).filter((c) => c.layout === L.id).length;
  const changedBoxes = b.regions.filter((r) => L.regions && L.regions[r.id]);
  R.innerHTML = `<div class="sec"><h3>Layout</h3>
    <div class="fld"><label class="f" for="layName">Name</label><input type="text" id="layName" value="${esc(L.name)}"></div>
    <div class="fld"><label class="f">Card background</label>${colorHTML('bg', t.bg)}</div>
    <p class="hint">${users ? `${users} card${users > 1 ? 's use' : ' uses'} this layout.` : 'No cards use this layout yet. Pick it in a card’s Layout menu.'}</p>
    <div class="row" style="margin-top:12px"><button class="btn" id="layDup">Duplicate</button><button class="btn danger-text" id="layDel">Delete layout</button></div>
  </div>
  <div class="sec"><h3>Changed in this layout</h3>${changedBoxes.length ? `<ul class="layers">${changedBoxes.map((r) => `<li class="layer" data-id="${r.id}"><span class="k">${KIND_TAG[r.kind]}</span><span class="nm">${esc(r.label)}<br><span class="sub">${esc(diffWords(L.regions[r.id]).join(', '))}</span></span></li>`).join('')}</ul>`
      : '<p class="hint">Nothing yet. Click a box on the card and change its colours, font, position, fixed text or picture, or hide it.</p>'}</div>
  <div class="sec"><p class="hint">Every layout shares the same boxes, fields and card size. To add, delete or reorder boxes, or resize the card, switch to Base.</p></div>`;
  bindInspector(R, t);
  const nm = $('#layName', R);
  nm.oninput = () => { L.name = nm.value.trim() || 'Layout'; saveTpl(b); renderLeftSoon(); renderOverlay(); };
  nm.onchange = () => { commit(true); renderLeft(); };
  $('#layDup', R).onclick = newLayout;
  $('#layDel', R).onclick = deleteLayout;
  $$('.layer[data-id]', R).forEach((li) => li.onclick = () => select(li.dataset.id));
}
function renderCardSettings() {
  const R = $('#right'), t = tpl();
  if (curLayout()) return renderLayoutSettings(curLayout());
  const pi = SIZES.findIndex(([, w, h]) => (w === t.w && h === t.h) || (w === t.h && h === t.w));
  R.innerHTML = `<div class="sec"><h3>Card</h3>
    <div class="fld"><label class="f" for="tName">Template name</label><input type="text" id="tName" value="${esc(t.name)}"></div>
    <div class="fld"><label class="f" for="tSize">Size</label><select id="tSize">${SIZES.map(([n, w, h], i) => `<option value="${i}"${i === pi ? ' selected' : ''}>${n} — ${w} × ${h} mm</option>`).join('')}<option value="c"${pi < 0 ? ' selected' : ''}>Custom</option></select></div>
    <div class="grid2 fld"><div><label class="f">Width</label>${numHTML('w', t.w, 'len', 0.5, 10)}</div><div><label class="f">Height</label>${numHTML('h', t.h, 'len', 0.5, 10)}</div></div>
    <div class="fld"><label class="f">Orientation</label><div class="seg wide" id="tOr"><button type="button" data-v="p" class="${t.h >= t.w ? 'on' : ''}">Portrait</button><button type="button" data-v="l" class="${t.w > t.h ? 'on' : ''}">Landscape</button></div></div>
    <div class="grid2 fld"><div><label class="f">Corner radius</label>${numHTML('radius', t.radius, 'len', 0.5, 0)}</div><div><label class="f">Background</label>${colorHTML('bg', t.bg)}</div></div>
  </div>
  <div class="sec"><h3>Grid and units</h3>
    <div class="grid2 fld"><div><label class="f">Grid step</label>${numHTML('grid', t.grid, 'len', 0.5, 0.1)}</div><div><label class="f">Units</label><div class="seg wide" id="unitSeg">${[['mm', 'mm'], ['in', 'in']].map(([v, l]) => `<button type="button" data-v="${v}" class="${U() === v ? 'on' : ''}">${l}</button>`).join('')}</div></div></div>
    <label class="check fld"><input type="checkbox" id="snapChk"${S.snap ? ' checked' : ''}> Snap to the grid and to other boxes</label>
    <p class="hint">Hold Alt while dragging to place freely. Shift keeps a straight line, or the proportions from a corner.</p>
  </div>
  <div class="sec"><h3>Fields cards fill in</h3>${fieldRegions(t).length ? `<ul class="layers">${fieldRegions(t).map((r) => `<li class="layer" data-id="${r.id}"><span class="k">${KIND_TAG[r.kind]}</span><span class="nm">${esc(r.label)}<br><span class="sub">${esc(r.key)}</span></span></li>`).join('')}</ul>`
      : '<p class="hint">None yet. Draw a text or image box: by default it changes per card.</p>'}</div>
  <div class="sec"><h3>Shortcuts</h3><p class="hint">V select · T text · I image · R shape · Del delete · ${MOD}+D duplicate · ${MOD}+Z undo · arrows nudge (Shift for more) · [ ] layer order · double-click a box to edit its text</p></div>  ${layoutsOf(t).length > 1 ? `<div class="sec"><h3>Two-colour cards</h3>
    <p class="hint">A card with a second layout fades from its first colour into the second, left to right, between these two points.</p>
    <div class="grid2 fld"><div><label class="f">Starts at</label>${rangeHTML('blend.from', (t.blend && t.blend.from) ?? 0.28, 0, 1, 0.01, pct)}</div><div><label class="f">Ends at</label>${rangeHTML('blend.to', (t.blend && t.blend.to) ?? 0.72, 0, 1, 0.01, pct)}</div></div>
  </div>` : ''}
`;
  bindInspector(R, t);
  $$('#unitSeg button', R).forEach((b) => b.onclick = () => { S.settings.unit = b.dataset.v; saveSettings(); renderRight(); });
  $('#tName').oninput = (e) => { t.name = e.target.value || 'Untitled'; renderTop(); commit(false); };
  $('#tSize').onchange = (e) => {
    if (e.target.value === 'c') return;
    const [, w, h] = SIZES[+e.target.value]; const land = t.w > t.h;
    resizeCard(land ? h : w, land ? w : h);
  };
  $$('#tOr button', R).forEach((b) => b.onclick = () => {
    const land = b.dataset.v === 'l';
    if (land === t.w > t.h) return;
    resizeCard(t.h, t.w);
  });
  $('#snapChk').onchange = (e) => { S.snap = e.target.checked; };
  $$('.layer[data-id]', R).forEach((li) => li.onclick = () => select(li.dataset.id));
}
function resizeCard(w, h) {
  const t = tpl();
  t.w = w; t.h = h;
  for (const r of t.regions) { r.x = clamp(r.x, 0, Math.max(0, w - 1)); r.y = clamp(r.y, 0, Math.max(0, h - 1)); r.w = Math.min(r.w, w - r.x); r.h = Math.min(r.h, h - r.y); }
  commit(); renderRight(); renderZoomBar(); requestRender();
}

/* region actions */
function baseOnly(what) { toast(`Layouts share one set of boxes. Switch to Base to ${what}; here you can hide a box instead.`); }
function duplicateRegion() {
  if (S.layout) { baseOnly('add boxes'); return; }
  const t = tpl(), r = region(); if (!r) return;
  const c = clone(r); c.id = uid(); c.x = round(Math.min(r.x + 2, t.w - r.w), 3); c.y = round(Math.min(r.y + 2, t.h - r.h), 3);
  c.label = r.label + ' copy';
  if (c.source === 'field') c.key = uniqueKey(t, r.key + '_copy', c.id);
  t.regions.splice(t.regions.indexOf(r) + 1, 0, c);
  S.sel = c.id; commit(); renderAll();
}
function deleteRegion() {
  if (S.layout) { baseOnly('delete boxes'); return; }
  const t = tpl(), r = region(); if (!r) return;
  t.regions = t.regions.filter((x) => x !== r);
  for (const L of t.layouts || []) if (L.regions) delete L.regions[r.id];
  S.sel = null; commit(); renderAll();
  toast(`Deleted ${r.label}`, () => { undo(); if (tpl() && tpl().regions.some((x) => x.id === r.id)) { S.sel = r.id; renderAll(); } });
}
function reorder(d) {
  if (S.layout) { baseOnly('change which box is in front'); return; }
  const t = tpl(), r = region(); if (!r) return;
  const i = t.regions.indexOf(r), j = clamp(i + d, 0, t.regions.length - 1);
  if (i === j) return;
  t.regions.splice(i, 1); t.regions.splice(j, 0, r);
  commit(); renderLeft(); requestRender();
}

/* image fields (used in both panes) */
function imgFieldHTML(id, ref) {
  return `<div class="imgfield" id="${id}"><canvas width="96" height="96" style="width:48px;height:48px"></canvas>
    <div class="act"><div class="row"><button type="button" class="btn" data-up>${ref ? 'Replace' : 'Choose image'}</button>${ref ? '<button type="button" class="btn nf ghost" data-clr>Remove</button>' : ''}</div>
    <span class="muted">or drop a picture here</span></div></div>`;
}
function bindImgField(el, get, set) {
  if (!el) return;
  const cv = $('canvas', el);
  const paint = () => {
    const ctx = cv.getContext('2d'); ctx.clearRect(0, 0, 96, 96);
    const ref = get(); const im = ref && CF.getImage(ref);
    if (im) { const s = Math.min(96 / im.width, 96 / im.height); ctx.drawImage(im.el, (96 - im.width * s) / 2, (96 - im.height * s) / 2, im.width * s, im.height * s); }
    else if (ref) setTimeout(paint, 300);
  };
  paint();
  const take = async (f) => { try { setSave('Uploading…'); set(await storeImage(f)); setSave(savedText()); } catch (err) { toast(err.message || 'That picture could not be added.'); setSave(''); } };
  $('[data-up]', el).onclick = async () => { const [f] = await pickFile('image/*'); if (f) take(f); };
  const clr = $('[data-clr]', el); if (clr) clr.onclick = () => set(null);
  el.ondragover = (e) => { e.preventDefault(); el.classList.add('drag'); };
  el.ondragleave = () => el.classList.remove('drag');
  el.ondrop = (e) => { e.preventDefault(); el.classList.remove('drag'); const f = Array.from(e.dataTransfer.files || []).find((x) => /^image\//.test(x.type)); if (f) take(f); };
}

/* ======================================================= cards */
function newCard(silent) {
  const t = tpl();
  const c = { id: uid(), templateId: t.id, values: {}, created: Date.now(), order: Date.now() };
  const lay = S.mode === 'cards' ? card() && card().layout : S.layout;
  if (lay && layoutById(t, lay)) c.layout = lay;
  S.cards.push(c); saveCard(c);
  S.cardId = c.id;
  if (silent === true) return c;
  if (S.mode !== 'cards') S.mode = 'cards';
  renderAll();
  setTimeout(() => { const f = $('#right textarea'); if (f) f.focus(); }, 30);
  return c;
}
/* copy or move cards into another template: fields go across by name, layouts by name */
function mapLayouts(c, from, to) {
  for (const k of ['layout', 'layout2']) {
    if (c[k] && !layoutById(to, c[k])) { const L = layoutById(from, c[k]); const same = L && layoutsOf(to).find((l) => l.name === L.name); if (same) c[k] = same.id; else delete c[k]; }
  }
}
function fieldCheck(from, to, cards) {
  const used = fieldRegions(from).filter((r) => cards.some((c) => !CF.isEmpty(c.values[r.key])));
  const missing = used.filter((r) => !fieldRegions(to).some((q) => q.key === r.key));
  const lays = [...new Set(cards.flatMap((c) => [c.layout, c.layout2]).filter(Boolean))].map((id) => layoutById(from, id)).filter(Boolean);
  const lostLays = lays.filter((L) => !layoutsOf(to).some((l) => l.name === L.name));
  return { used, missing, lostLays };
}
function copyCardsDialog() {
  const from = baseTpl(); if (!from) return;
  const one = S.mode === 'cards' ? card() : null;
  const all = cardsOf(from).sort((a, b) => (a.order ?? a.created) - (b.order ?? b.created));
  if (!all.length) { toast('This template has no cards yet.'); return; }
  const targets = S.templates.filter((t) => t.id !== from.id).sort((a, b) => (!!a.shelved - !!b.shelved) || a.name.localeCompare(b.name));
  if (!targets.length) { toast('Make another template first.'); return; }
  const picked = () => ($('input[name=ccWhich]:checked', sh)?.value === 'one' && one ? [one] : all);
  const verdict = (t, cs) => { const f = fieldCheck(from, t, cs); return f.missing.length ? `${f.missing.length} field${f.missing.length > 1 ? 's' : ''} missing` : 'all fields match'; };
  // the best match first
  const order = targets.slice().sort((a, b) => fieldCheck(from, a, all).missing.length - fieldCheck(from, b, all).missing.length);
  const sh = openModal('Copy cards to another template', `
    <div class="fld"><label class="f" for="ccTo">Into</label><select id="ccTo"></select></div>
    <div class="fld"><label class="f">Cards</label>
      ${one ? `<label class="check"><input type="radio" name="ccWhich" value="one" checked> Just “${esc(cardLabel(one, from))}”</label>` : ''}
      <label class="check"><input type="radio" name="ccWhich" value="all"${one ? '' : ' checked'}> All ${all.length} card${all.length > 1 ? 's' : ''} on ${esc(from.name)}</label></div>
    <div class="fld"><label class="f">Keep the originals?</label>
      <label class="check"><input type="radio" name="ccMode" value="copy" checked> Copy: the originals stay on ${esc(from.name)}</label>
      <label class="check"><input type="radio" name="ccMode" value="move"> Move them</label></div>
    <div id="ccNote" class="ccnote"></div>`,
  [{ label: 'Cancel', action: closeModal }, { label: 'Copy', primary: true, action: () => run() }]);
  const sel = $('#ccTo', sh), note = $('#ccNote', sh), go = $('footer .primary', sh);
  const fillSel = () => {
    const keep = sel.value, cs = picked();
    sel.innerHTML = order.map((t) => `<option value="${t.id}">${esc(t.name)}${t.shelved ? ' (hidden)' : ''} — ${verdict(t, cs)}</option>`).join('');
    if (keep) sel.value = keep;
  };
  const update = () => {
    const to = S.templates.find((t) => t.id === sel.value), cs = picked(), f = fieldCheck(from, to, cs);
    const mode = $('input[name=ccMode]:checked', sh).value;
    go.textContent = (mode === 'move' ? 'Move ' : 'Copy ') + (cs.length > 1 ? cs.length + ' cards' : 'card');
    note.className = 'ccnote' + (f.missing.length ? ' warn' : ' ok');
    note.innerHTML = (f.missing.length
      ? `<b>Not on ${esc(to.name)}:</b> ${f.missing.map((r) => esc(r.label)).join(', ')}. It stays saved on the card, just not shown there.`
      : `<b>All ${f.used.length} fields match.</b> Everything these cards fill in has a place on ${esc(to.name)}.`)
      + (f.lostLays.length ? `<br>No ${f.lostLays.map((L) => '“' + esc(L.name) + '”').join(', ')} layout there, so those cards use its base look.` : '');
  };
  fillSel(); update();
  sel.onchange = update;
  $$('input[name=ccWhich]', sh).forEach((r) => r.onchange = () => { fillSel(); update(); });
  $$('input[name=ccMode]', sh).forEach((r) => r.onchange = update);
  function run() {
    const to = S.templates.find((t) => t.id === sel.value); if (!to) return;
    const cs = picked(), move = $('input[name=ccMode]:checked', sh).value === 'move';
    let top = Math.max(0, ...cardsOf(to).map((x) => x.order ?? x.created));
    const before = cs.map((c) => clone(c)), made = [];
    for (const c of cs) {
      const n = move ? c : clone(c);
      if (!move) { n.id = uid(); n.created = Date.now(); S.cards.push(n); made.push(n); }
      n.templateId = to.id; n.order = ++top; mapLayouts(n, from, to); saveCard(n);
    }
    closeModal();
    const fromId = from.id, firstId = (move ? cs[0] : made[0]).id;
    S.tplId = to.id; S.settings.lastTpl = to.id; saveSettings(); S.layout = null; S.view = null; S.mode = 'cards'; S.cardId = firstId; hReset();
    renderAll();
    toast(`${move ? 'Moved' : 'Copied'} ${cs.length > 1 ? cs.length + ' cards' : cardLabel(cs[0], to)} to ${to.name}`, () => {
      if (move) before.forEach((b) => { const c = S.cards.find((x) => x.id === b.id); Object.assign(c, b); saveCard(c); });
      else { S.cards = S.cards.filter((x) => !made.includes(x)); made.forEach((n) => Store.del('cards', n.id)); }
      S.tplId = fromId; S.view = null; S.cardId = before[0].id; hReset(); renderAll();
    });
  }
}
function cardMenu(anchor) {
  openItems(anchor, [
    { label: 'Duplicate card', action: duplicateCard },
    { label: 'Copy to another template…', action: copyCardsDialog },
    { label: 'Delete card', danger: true, action: deleteCard },
  ]);
}
function duplicateCard() {
  const c = card(); if (!c) return;
  const n = clone(c); n.id = uid(); n.created = Date.now(); n.order = (c.order ?? c.created) + 0.5;
  S.cards.push(n); saveCard(n); S.cardId = n.id; renderAll(); toast('Duplicated the card');
}
function deleteCard() {
  const c = card(); if (!c) return;
  const cs = cardsOf(tpl()).sort((a, b) => (a.order ?? a.created) - (b.order ?? b.created));
  const i = cs.indexOf(c);
  S.cards = S.cards.filter((x) => x !== c); Store.del('cards', c.id);
  const next = cs[i + 1] || cs[i - 1];
  S.cardId = next ? next.id : null;
  renderAll();
  toast(`Deleted ${cardLabel(c)}`, () => { S.cards.push(c); saveCard(c); S.cardId = c.id; renderAll(); });
}
function stepCard(d) {
  const cs = cardsOf(tpl()).sort((a, b) => (a.order ?? a.created) - (b.order ?? b.created));
  const i = cs.findIndex((c) => c.id === S.cardId);
  const n = cs[clamp(i + d, 0, cs.length - 1)];
  if (n && n.id !== S.cardId) { S.cardId = n.id; renderAll(); }
}
function renderCardForm() {
  const R = $('#right'), t = tpl(), c = card();
  if (!c) {
    R.innerHTML = `<div class="sec"><h3>Card</h3><p class="hint">${cardsOf(t).length ? 'Pick a card on the left.' : 'Make your first card to start filling in fields.'}</p></div>`;
    return;
  }
  const fr = fieldRegions(t);
  R.innerHTML = `<div class="sec"><h3>${esc(cardLabel(c, t))}<span class="grow"></span>
      <button class="btn icon ghost" id="cCopy" title="Copy to another template" aria-label="Copy to another template"><svg width="15" height="15" viewBox="0 0 16 16"><rect x="1.5" y="3" width="6" height="9" rx="1" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M9 7.5h5.5M12 5l2.5 2.5L12 10" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
      <button class="btn icon ghost" id="cDup" title="Duplicate card" aria-label="Duplicate card"><svg width="15" height="15" viewBox="0 0 16 16"><rect x="5" y="5" width="9" height="9" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M11 3.5V3a1 1 0 0 0-1-1H3a1 1 0 0 0-1 1v7a1 1 0 0 0 1 1h.5" fill="none" stroke="currentColor" stroke-width="1.4"/></svg></button>
      <button class="btn icon ghost" id="cDel" title="Delete card" aria-label="Delete card"><svg width="15" height="15" viewBox="0 0 16 16"><path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.7 9h5.6l.7-9" fill="none" stroke="currentColor" stroke-width="1.4"/></svg></button></h3>
    ${S.templates.length > 1 ? `<div class="fld"><label class="f" for="cTpl">Template</label><select id="cTpl">${S.templates.filter((x) => !x.shelved || x.id === c.templateId).map((x) => `<option value="${x.id}"${x.id === c.templateId ? ' selected' : ''}>${esc(x.name)}</option>`).join('')}</select></div>` : ''}
    ${layoutsOf(t).length ? `<div class="fld"><label class="f" for="cLayout">Layout</label><select id="cLayout"><option value="">Base</option>${layoutsOf(t).map((l) => `<option value="${l.id}"${c.layout === l.id ? ' selected' : ''}>${esc(l.name)}</option>`).join('')}</select></div>
      <div class="fld"><label class="f" for="cLayout2">Blend into <span class="muted">— a second colour, left to right</span></label><select id="cLayout2"><option value="">No blend</option>${layoutsOf(t).filter((l) => l.id !== c.layout).map((l) => `<option value="${l.id}"${c.layout2 === l.id ? ' selected' : ''}>${esc(l.name)}</option>`).join('')}</select></div>` : ''}
    ${fr.length ? '' : '<p class="hint">This template has nothing that changes per card. In Design, set a box to “Changes per card”.</p>'}
    ${fr.map((r) => r.kind === 'image'
      ? `<div class="fld" data-key="${esc(r.key)}"><label class="f">${esc(r.label)}${hiddenHere(c, r)}</label>${imgFieldHTML('img_' + r.id, c.values[r.key])}${picExtrasHTML(c, r)}</div>`
      : `<div class="fld" data-key="${esc(r.key)}"><label class="f" for="fld_${r.id}">${esc(r.label)}${hiddenHere(c, r)}${r.text.def ? ` <span class="muted">— blank uses “${esc(r.text.def)}”</span>` : ''}</label>
         ${rtEditor('fld_' + r.id, '', typeof c.values[r.key] === 'string' ? c.values[r.key] : '', Math.min(8, Math.max(1, Math.round(r.h / 6))), r.text.sample || '')}<div class="ovnote" hidden></div></div>`).join('')}
    ${t.regions.filter((r) => r.kind === 'image' && r.source !== 'field' && (r.tintable || r.movable)).map((r) => `<div class="fld" data-key="${esc(r.key)}"><label class="f">${esc(r.label)}</label>${picExtrasHTML(c, r)}</div>`).join('')}
  </div>`;
  bindPicExtras($('#right'), c);
  $('#cDup').onclick = duplicateCard;
  $('#cCopy').onclick = copyCardsDialog;
  $('#cDel').onclick = deleteCard;
  const ct = $('#cTpl');
  if (ct) ct.onchange = () => {
    const to = S.templates.find((x) => x.id === ct.value); if (!to) return;
    const from = baseTpl();
    // fields carry over by key; anything the new template lacks is kept on the card, just not shown
    const gone = fieldRegions(from).filter((r) => !CF.isEmpty(c.values[r.key]) && !fieldRegions(to).some((q) => q.key === r.key)).map((r) => r.label);
    c.templateId = to.id;
    mapLayouts(c, from, to);
    saveCard(c);
    S.tplId = to.id; S.settings.lastTpl = to.id; saveSettings(); S.layout = null; S.view = null; hReset();
    renderAll();
    toast(`Moved ${cardLabel(c, to)} to ${to.name}${gone.length ? `. Not shown there: ${gone.join(', ')}` : ''}`, () => {
      c.templateId = from.id; saveCard(c); S.tplId = from.id; S.view = null; hReset(); renderAll();
    });
  };
  const cl = $('#cLayout');
  if (cl) cl.onchange = () => { if (cl.value) c.layout = cl.value; else delete c.layout; if (c.layout2 === c.layout) delete c.layout2; saveCard(c); requestRender(); thumbsDirty(); renderCardForm(); };
  const cl2 = $('#cLayout2');
  if (cl2) cl2.onchange = () => { if (cl2.value) c.layout2 = cl2.value; else delete c.layout2; saveCard(c); requestRender(); thumbsDirty(); };
  for (const r of fr) {
    if (r.kind === 'image') {
      bindImgField($('#img_' + r.id), () => c.values[r.key], (ref) => { if (ref) c.values[r.key] = ref; else delete c.values[r.key]; saveCard(c); renderCardForm(); requestRender(); thumbsDirty(); });
    } else {
      const ta = $('#fld_' + r.id);
      ta.addEventListener('input', () => {
        c.values[r.key] = ta.value; saveCard(c); requestRender(); thumbsDirty();
        const row = $(`.crow[data-id="${c.id}"] .nm`); if (row) row.firstChild.textContent = cardLabel(c, t);
      });
    }
  }
  bindRT(R);
}
// Per-card picture extras: a tint (@tint:key) and a position/zoom (@pos:key), kept with the card's values
function picExtrasHTML(c, r) {
  let h = '';
  if (r.tintable) {
    const tv = c.values['@tint:' + r.key] || {};
    h += `<div class="pxrow" data-tint="${esc(r.key)}"><label class="f">Tint</label>
      <div class="row"><input type="color" list="cfSwatches" data-tc value="${esc(tv.color || '#6b5aa8')}" title="Tint colour">
      <div class="rng" style="flex:1"><input type="range" data-ta min="0" max="1" step="0.05" value="${+tv.amount || 0}" aria-label="Tint strength"><span class="rv">${+tv.amount ? pct(tv.amount) : 'Off'}</span></div></div></div>`;
  }
  if (r.movable) {
    const pv = c.values['@pos:' + r.key] || {};
    const moved = (+pv.x || 0) || (+pv.y || 0) || (pv.s && +pv.s !== 1);
    h += `<div class="pxrow" data-pos="${esc(r.key)}"><label class="f">Size <span class="muted">— drag the picture on the card to move it</span></label>
      <div class="row"><div class="rng" style="flex:1"><input type="range" data-ps min="0.3" max="3" step="0.01" value="${+pv.s || 1}" aria-label="Picture size"><span class="rv">${pct(+pv.s || 1)}</span></div>
      <button type="button" class="btn small" data-preset${moved ? '' : ' disabled'}>Reset</button></div></div>`;
  }
  return h;
}
function bindPicExtras(root, c) {
  $$('[data-tint]', root).forEach((row) => {
    const k = '@tint:' + row.dataset.tint, col = $('[data-tc]', row), am = $('[data-ta]', row), out = $('.rv', row);
    const apply = (save) => {
      const v = +am.value;
      if (v > 0) c.values[k] = { color: col.value, amount: v }; else delete c.values[k];
      out.textContent = v ? pct(v) : 'Off';
      requestRender();
      if (save) { saveCard(c); thumbsDirty(); }
    };
    col.addEventListener('input', () => { if (!+am.value) am.value = 0.5; apply(false); });
    col.addEventListener('change', () => apply(true));
    am.addEventListener('input', () => apply(false));
    am.addEventListener('change', () => apply(true));
  });
  $$('[data-pos]', root).forEach((row) => {
    const k = '@pos:' + row.dataset.pos, ps = $('[data-ps]', row), out = $('.rv', row), rs = $('[data-preset]', row);
    ps.addEventListener('input', () => {
      const pv = c.values[k] || {};
      c.values[k] = { x: +pv.x || 0, y: +pv.y || 0, s: +ps.value };
      out.textContent = pct(ps.value); rs.disabled = false; requestRender();
    });
    ps.addEventListener('change', () => { saveCard(c); thumbsDirty(); });
    rs.addEventListener('click', () => { delete c.values[k]; ps.value = 1; out.textContent = '100%'; rs.disabled = true; saveCard(c); requestRender(); thumbsDirty(); });
  });
}
function syncPosRow(key) {
  const row = $(`#right [data-pos="${CSS.escape(key)}"]`), c = card(); if (!row || !c) return;
  const pv = c.values['@pos:' + key] || {};
  $('[data-ps]', row).value = +pv.s || 1; $('.rv', row).textContent = pct(+pv.s || 1); $('[data-preset]', row).disabled = false;
}
// the topmost movable picture under a point on this card
function movableAt(c, p) {
  if (!c) return null;
  const tc = tplFor(c);
  for (const r of [...tc.regions].reverse()) {
    if (r.kind !== 'image' || !r.movable || r.hidden) continue;
    if (p.x < r.x || p.x > r.x + r.w || p.y < r.y || p.y > r.y + r.h) continue;
    if (CF.isEmpty(CF.regionValue(r, c.values, false))) continue;
    return r;
  }
  return null;
}
// Draws a card with its layout, or blended across two when it has a second one
const isBlend = (c, t) => !!(c && c.layout2 && c.layout2 !== c.layout && layoutById(t || tpl(), c.layout2));
function drawCard(ctx, c, t, opts) {
  const b = real(t || tpl());
  if (isBlend(c, b)) { syncView(); return CF.renderBlend(ctx, b, c.layout, c.layout2, opts); }
  return CF.renderCard(ctx, tplFor(c, t), opts);
}
async function cardReady(c, t) {
  await readyToDraw(tplFor(c, t), c.values);
  if (isBlend(c, real(t || tpl()))) await readyToDraw(CF.applyLayout(real(t || tpl()), c.layout2), c.values);
}
function cardToCanvas(c, t, dpi) {
  const b = real(t || tpl()), ppm = dpi / 25.4;
  const cv = document.createElement('canvas'); cv.width = Math.round(b.w * ppm); cv.height = Math.round(b.h * ppm);
  drawCard(cv.getContext('2d'), c, t, { pxPerMM: ppm, values: c.values, design: false });
  return cv;
}
const layoutName = (c, t) => {
  const a = layoutById(t, c.layout), b = isBlend(c, t) ? layoutById(t, c.layout2) : null;
  return a || b ? `${a ? a.name : 'Base'}${b ? ' / ' + b.name : ''}` : '';
};
function hiddenHere(c, r) {
  if (!c.layout) return '';
  const e = tplFor(c).regions.find((x) => x.id === r.id);
  return e && e.hidden ? ' <span class="muted">— not shown in this layout</span>' : '';
}
function updateOverflowNotes() {
  const t = tpl(); if (!t) return;
  for (const r of fieldRegions(t)) {
    const box = $(`#right .fld[data-key="${CSS.escape(r.key)}"] .ovnote`); if (!box) continue;
    const ofl = t.regions.some((x) => x.key === r.key && S.info[x.id] && S.info[x.id].overflow);
    box.hidden = !ofl;
    box.className = 'ovnote warnline';
    box.textContent = ofl ? 'Too long for its box, even at the smallest size.' : '';
  }
}
function focusField(key) {
  const f = $(`#right .fld[data-key="${CSS.escape(key)}"]`);
  if (!f) return;
  f.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  const ta = $('textarea', f); if (ta) ta.focus();
  else { const b = $('[data-up]', f); if (b) b.focus(); }
}

/* ======================================================= help */
function helpDialog() {
  const rows = [
    ['**bold**', 'bold'], ['*italic* or _italic_', 'italic'], ['***both***', 'bold italic'], ['__underline__', 'underline'], ['~~strike~~', 'strikethrough'],
    ['[size=12]…[/size]', 'size in points; also [size=+2], [size=80%]'], ['[font=Cinzel]…[/font]', 'any font from the list, or one you uploaded'],
    ['[color=#d23a3a]…[/color]', 'colour, as a hex code or a name such as red'], ['[caps]…[/caps]', 'capitals'], ['[b] [i] [u] [s] … [/]', 'tag forms; [/] closes the last one'],
    ['{-}', 'an em dash (—)'], ['{Power}', 'a symbol from your library, by any of its codes'], ['{2}  {X}', 'a number pip'], ['{{name}}', 'the value of another field on the same card'],
    ['blank line', 'a gap between paragraphs'], ['# Heading', 'larger, bold line (## and ### for smaller)'], ['> Flavour', 'an italic line'],
    ['- item', 'a bullet'], ['---', 'a horizontal rule'], ['[center] at line start', 'align that line; also [right], [left], [justify]'], ['\\*', 'a literal * (works for any character)'],
  ];
  openModal('Formatting text', `<table class="helptbl">${rows.map(([a, b]) => `<tr><td>${esc(a)}</td><td>${esc(b)}</td></tr>`).join('')}</table>
    <p class="muted" style="margin-top:12px">${MOD}+B, ${MOD}+I and ${MOD}+U work in every text box. Styles carry across lines until you close them.</p>`, [{ label: 'Done', primary: true, action: closeModal }]);
}

/* ======================================================= library */
function libraryDialog(tab = 'symbols') {
  let cur = tab, selId = null;
  const sh = openModal('Symbols & fonts', '<div id="libBody"></div>', [{ label: 'Done', primary: true, action: closeModal }], true);
  const body = $('#libBody', sh);
  const draw = () => {
    body.innerHTML = `<div class="seg" style="margin-bottom:16px"><button data-t="symbols" class="${cur === 'symbols' ? 'on' : ''}">Symbols</button><button data-t="fonts" class="${cur === 'fonts' ? 'on' : ''}">Fonts</button></div><div id="libPane"></div>`;
    $$('[data-t]', body).forEach((b) => b.onclick = () => { cur = b.dataset.t; draw(); });
    cur === 'symbols' ? drawSymbols() : drawFonts();
  };
  const drawSymbols = () => {
    const P = $('#libPane', body);
    const s = S.symbols.find((x) => x.id === selId) || null;
    P.innerHTML = `<div class="lib"><div><ul class="liblist">${S.symbols.map((x) => `<li data-id="${x.id}" class="${x.id === selId ? 'on' : ''}"><canvas width="48" height="48" style="width:24px;height:24px"></canvas><span>${esc(x.code)}</span></li>`).join('') || '<li class="muted">No symbols yet</li>'}</ul>
      <div class="row" style="margin-top:10px"><button class="btn" id="symNew">New symbol</button>${S.symbols.length ? '' : '<button class="btn nf" id="symSample">Add six samples</button>'}</div></div>
      <div>${s ? `
        <div class="fld"><label class="f" for="symCode">Codes <span class="muted">— type {Code} in any text; separate alternatives with commas</span></label><input type="text" id="symCode" value="${esc(s.code)}"></div>
        <div class="fld"><label class="f">Made from</label><div class="seg wide" id="symKind"><button data-v="badge" class="${s.kind !== 'image' ? 'on' : ''}">A coloured badge</button><button data-v="image" class="${s.kind === 'image' ? 'on' : ''}">An image</button></div></div>
        ${s.kind === 'image' ? `<div class="fld">${imgFieldHTML('symImg', s.ref)}<p class="hint" id="symRes" style="margin-top:6px">${symResHint(s.ref)}</p></div>` : `
        <div class="fld"><label class="f">Shape</label><div class="seg wide" id="symShape">${['circle', 'square', 'diamond'].map((v) => `<button data-v="${v}" class="${(s.shape || 'circle') === v ? 'on' : ''}">${v[0].toUpperCase() + v.slice(1)}</button>`).join('')}</div></div>
        <div class="grid2 fld"><div><label class="f">Badge colour</label><input type="color" id="symFill" value="${esc(s.fill || '#888888')}"></div><div><label class="f">Letter colour</label><input type="color" id="symColor" value="${esc(s.color || '#ffffff')}"></div></div>
        <div class="fld"><label class="f" for="symText">Letters on the badge</label><input type="text" id="symText" maxlength="3" value="${esc(s.text || '')}"></div>`}
        <div class="row" style="align-items:center"><canvas id="symBig" width="160" height="80" style="width:80px;height:40px;flex:none"></canvas><span class="muted">Looks like this in a line of text</span><button class="btn nf ghost" id="symDel" style="color:var(--acc)">Delete</button></div>`
      : '<p class="hint">Symbols are small badges or pictures you drop into text, such as costs and resource icons. Choose one on the left, or make a new one.</p>'}</div></div>`;
    $$('.liblist li[data-id]', P).forEach((li) => { drawSymPreview($('canvas', li), S.symbols.find((x) => x.id === li.dataset.id)); li.onclick = () => { selId = li.dataset.id; drawSymbols(); }; });
    $('#symNew', P).onclick = () => {
      const n = { id: uid(), code: 'New' + (S.symbols.length + 1), kind: 'badge', shape: 'circle', fill: '#5d5a54', color: '#ffffff', text: 'N' };
      S.symbols.push(n); Store.put('symbols', n); selId = n.id; symbolsChanged(); drawSymbols();
      setTimeout(() => { const c = $('#symCode', P); c && c.select(); }, 20);
    };
    const smp = $('#symSample', P);
    if (smp) smp.onclick = () => { SAMPLE_SYMBOLS.forEach((x) => { const y = Object.assign({}, x, { id: uid() }); S.symbols.push(y); Store.put('symbols', y); }); symbolsChanged(); drawSymbols(); };
    if (!s) return;
    const changed = () => { Store.put('symbols', s); symbolsChanged(); const big = $('#symBig', P); if (big) { const ctx = big.getContext('2d'); ctx.clearRect(0, 0, 160, 80); ctx.font = '400 30px Roboto, Arial'; ctx.fillStyle = getComputedStyle(document.body).color; ctx.fillText('Pay', 0, 52); CF.drawSymbol(ctx, s, 58, 52, 36); ctx.fillText('·', 100, 52); } $$('.liblist li', P).forEach((li) => { const x = S.symbols.find((y) => y.id === li.dataset.id); if (x) { drawSymPreview($('canvas', li), x); $('span', li).textContent = x.code; } }); };
    changed();
    $('#symCode', P).oninput = (e) => { s.code = e.target.value.replace(/[{}]/g, ''); changed(); };
    $$('#symKind button', P).forEach((b) => b.onclick = () => { s.kind = b.dataset.v; changed(); drawSymbols(); });
    $$('#symShape button', P).forEach((b) => b.onclick = () => { s.shape = b.dataset.v; $$('#symShape button', P).forEach((x) => x.classList.toggle('on', x === b)); changed(); });
    const on = (id, k) => { const el = $(id, P); if (el) el.oninput = () => { s[k] = el.value; changed(); }; };
    on('#symFill', 'fill'); on('#symColor', 'color'); on('#symText', 'text');
    bindImgField($('#symImg', P), () => s.ref, (ref) => { s.ref = ref; changed(); drawSymbols(); const h = $('#symRes', P); if (h) { h.textContent = symResHint(ref); CF.whenImagesReady([ref]).then(() => { h.textContent = symResHint(ref); }); } });
    $('#symDel', P).onclick = () => {
      const i = S.symbols.indexOf(s); S.symbols.splice(i, 1); Store.del('symbols', s.id); selId = null; symbolsChanged(); drawSymbols();
      toast(`Deleted the ${firstCode(s)} symbol`, () => { S.symbols.splice(i, 0, s); Store.put('symbols', s); symbolsChanged(); });
    };
  };
  const drawFonts = () => {
    const P = $('#libPane', body);
    const fonts = S.settings.fonts || [];
    P.innerHTML = `<p class="hint" style="margin-bottom:12px">${CF.FONTS.length} web fonts are built in, plus your system's fonts. Upload a .ttf, .otf, .woff or .woff2 file to use your own; it appears under “Your fonts” in every font list.</p>
      <ul class="liblist" style="margin-bottom:12px">${fonts.map((f, i) => `<li><span style="font-family:'${esc(f.family)}';font-size:18px;flex:1">${esc(f.family)} — The quick brown fox</span><button class="btn ghost" data-del="${i}">Remove</button></li>`).join('') || '<li class="muted">No uploaded fonts</li>'}</ul>
      <button class="btn" id="fontUp">Upload a font</button>
      <div style="margin-top:18px;display:grid;grid-template-columns:repeat(auto-fill,minmax(180px,1fr));gap:8px">${CF.FONTS.map(([f]) => `<div style="font-family:'${esc(f)}';font-size:17px;padding:8px 10px;border:1px solid var(--line);border-radius:8px">${esc(f)}</div>`).join('')}</div>`;
    CF.FONTS.forEach(([f]) => CF.ensureFont(f, false, false));
    $('#fontUp', P).onclick = async () => {
      const [file] = await pickFile('.ttf,.otf,.woff,.woff2'); if (!file) return;
      const family = file.name.replace(/\.[^.]+$/, '').replace(/[-_]+(regular|bold|italic|medium)$/i, '').replace(/[-_]+/g, ' ').trim() || 'My font';
      try {
        await CF.addCustomFont(family, await file.arrayBuffer());
        const ref = await Store.keepBlob(file);
        S.settings.fonts = fonts.filter((f) => f.family !== family).concat([{ family, ref }]);
        saveSettings(); drawFonts(); renderRight(); toast(`Added ${family}`);
      } catch { toast('That file could not be read as a font.'); }
    };
    $$('[data-del]', P).forEach((b) => b.onclick = () => { fonts.splice(+b.dataset.del, 1); S.settings.fonts = fonts; saveSettings(); drawFonts(); });
  };
  draw();
}
function symbolsChanged() { CF.setSymbols(expandSymbols(S.symbols)); requestRender(); thumbsDirty(); refreshSwatches(); }
// Colour pickers suggest your symbols' colours: a badge's fill, or the main colour of a picture.
function mainColour(im) {
  const n = 24, c = document.createElement('canvas'); c.width = n; c.height = n;
  const g = c.getContext('2d'); g.drawImage(im.el, 0, 0, n, n);
  const d = g.getImageData(0, 0, n, n).data;
  let r = 0, gg = 0, b = 0, w = 0;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] < 200) continue;
    const mx = Math.max(d[i], d[i + 1], d[i + 2]), mn = Math.min(d[i], d[i + 1], d[i + 2]);
    const l = (mx + mn) / 510, sat = mx ? (mx - mn) / mx : 0;
    if (l > 0.88 || l < 0.1) continue; // skip highlights and deep shadow
    const k = sat * sat * (l > 0.25 && l < 0.75 ? 1 : 0.3); r += d[i] * k; gg += d[i + 1] * k; b += d[i + 2] * k; w += k;
  }
  if (!w) return null;
  const hex = (c) => '#' + c.map((v) => Math.round(clamp(v, 0, 255)).toString(16).padStart(2, '0')).join('');
  const main = [r / w, gg / w, b / w];
  // the same hue, pale enough for black text on top
  const [h, , s] = rgbToHsl(...main);
  return [hex(main), hex(hslToRgb(h, 0.8, Math.max(s, 0.55)))];
}
function rgbToHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, dd = mx - mn;
  if (!dd) return [0, l, 0];
  const s = l > 0.5 ? dd / (2 - mx - mn) : dd / (mx + mn);
  const h = mx === r ? ((g - b) / dd + (g < b ? 6 : 0)) : mx === g ? (b - r) / dd + 2 : (r - g) / dd + 4;
  return [h / 6, l, s];
}
function hslToRgb(h, l, s) {
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
  const f = (t) => { t = (t + 1) % 1; return 255 * (t < 1 / 6 ? p + (q - p) * 6 * t : t < 0.5 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p); };
  return [f(h + 1 / 3), f(h), f(h - 1 / 3)];
}
function refreshSwatches() {
  let dl = $('#cfSwatches');
  if (!dl) { dl = document.createElement('datalist'); dl.id = 'cfSwatches'; document.body.appendChild(dl); }
  const cols = [];
  for (const s of S.symbols) {
    if (s.kind === 'image' && s.ref) {
      const im = CF.getImage(s.ref);
      if (!im) { CF.whenImagesReady([s.ref]).then(() => { if (CF.imageStatus(s.ref) === 'ok') refreshSwatches(); }); continue; }
      try { const c = mainColour(im); if (c) cols.push(...c); } catch (_) { /* unreadable picture */ }
    } else if (s.fill) cols.push(s.fill);
  }
  const html = [...new Set(cols.map((c) => c.toLowerCase()))].map((c) => `<option value="${c}">`).join('');
  if (dl.innerHTML !== html) dl.innerHTML = html;
}
function expandSymbols(list) {
  const out = [];
  for (const s of list) for (const code of String(s.code || '').split(',').map((x) => x.trim()).filter(Boolean)) out.push(Object.assign({}, s, { code }));
  return out;
}
async function loadCustomFonts() {
  for (const f of S.settings.fonts || []) {
    try {
      const buf = await (await CF.refBlob(f.ref)).arrayBuffer();
      await CF.addCustomFont(f.family, buf);
    } catch { /* missing font: text falls back */ }
  }
}
$('#libBtn').onclick = () => libraryDialog('symbols');

/* ======================================================= import rows */
function parseRows(text) {
  text = text.replace(/\r\n?/g, '\n').replace(/\n+$/, '');
  const first = text.split('\n')[0] || '';
  const delim = (first.match(/\t/g) || []).length >= (first.match(/,/g) || []).length && first.includes('\t') ? '\t' : ',';
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
      else cell += c;
    } else if (c === '"' && !cell) q = true;
    else if (c === delim) { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  row.push(cell); rows.push(row);
  return rows.filter((r) => r.some((x) => x.trim()));
}
function importDialog() {
  const t = tpl();
  const fr = fieldRegions(t).filter((r) => r.kind === 'text');
  const sh = openModal('Import cards from rows', `
    <p class="hint" style="margin-bottom:10px">Copy rows from Excel or Google Sheets and paste them here, or choose a CSV file. The first row should be column names; each later row becomes a card.</p>
    <textarea id="impText" rows="7" placeholder="Name&#9;Type&#9;Rules&#10;Wolverine&#9;Character — X-Men&#9;**Action** …"></textarea>
    <div class="row" style="margin:10px 0"><button class="btn nf" id="impFile">Choose a CSV file</button><span class="muted" id="impInfo"></span></div>
    <div id="impMap"></div>`, [
    { label: 'Cancel', action: closeModal },
    { label: 'Import', primary: true, action: () => doImport() },
  ], true);
  const ta = $('#impText', sh);
  let rows = [], map = [];
  const norm = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');
  const refresh = () => {
    rows = parseRows(ta.value);
    const head = rows[0] || [];
    map = head.map((h) => { const n = norm(h); if (layoutsOf(t).length && (n === 'layout' || n === 'frame')) return '__layout'; const m = fr.find((r) => norm(r.key) === n || norm(r.label) === n) || fr.find((r) => n && (norm(r.label).includes(n) || n.includes(norm(r.label)))); return m ? m.key : ''; });
    $('#impInfo', sh).textContent = rows.length > 1 ? `${rows.length - 1} cards found` : '';
    $('#impMap', sh).innerHTML = head.length ? `<table class="maptbl"><tr><th>Column</th><th>First value</th><th>Goes into</th></tr>${head.map((h, i) => `<tr><td>${esc(h)}</td><td class="muted">${esc(String((rows[1] || [])[i] || '').slice(0, 40))}</td>
      <td><select data-col="${i}"><option value="">Leave out</option>${fr.map((r) => `<option value="${esc(r.key)}"${map[i] === r.key ? ' selected' : ''}>${esc(r.label)}</option>`).join('')}${layoutsOf(t).length ? `<option value="__layout"${map[i] === '__layout' ? ' selected' : ''}>Layout (by name)</option>` : ''}</select></td></tr>`).join('')}</table>` : '';
    $$('[data-col]', sh).forEach((s) => s.onchange = () => { map[+s.dataset.col] = s.value; });
  };
  ta.oninput = refresh;
  $('#impFile', sh).onclick = async () => { const [f] = await pickFile('.csv,.tsv,.txt'); if (f) { ta.value = await f.text(); refresh(); } };
  const doImport = () => {
    if (rows.length < 2) { $('#impInfo', sh).textContent = 'Paste a header row and at least one card.'; return; }
    if (!map.some(Boolean)) { $('#impInfo', sh).textContent = 'Choose where at least one column goes.'; return; }
    const made = [], unknown = new Set();
    const base = Date.now();
    rows.slice(1).forEach((row, i) => {
      const c = { id: uid(), templateId: t.id, values: {}, created: base + i, order: base + i };
      map.forEach((k, j) => {
        if (!k || row[j] == null || row[j] === '') return;
        if (k === '__layout') {
          // "Mind" or, for a blend, "Mind/Power"
          const parts = String(row[j]).split(/\s*[\/+&]\s*/).filter(Boolean).slice(0, 2);
          parts.forEach((p, n) => { const L = layoutsOf(t).find((l) => norm(l.name) === norm(p)); if (L) c[n ? 'layout2' : 'layout'] = L.id; else unknown.add(p); });
          return;
        }
        c.values[k] = row[j];
      });
      S.cards.push(c); saveCard(c); made.push(c);
    });
    closeModal();
    S.cardId = made[0].id; S.mode = 'cards'; renderAll();
    toast(`Imported ${made.length} cards${unknown.size ? `. No layout called ${[...unknown].slice(0, 3).join(', ')}, so those use Base` : ''}`, () => { S.cards = S.cards.filter((c) => !made.includes(c)); made.forEach((c) => Store.del('cards', c.id)); S.cardId = null; renderAll(); });
  };
}

/* ======================================================= export */
const lazy = {};
function loadScript(src) {
  if (!lazy[src]) lazy[src] = new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('Could not load ' + src)); document.head.appendChild(s); });
  return lazy[src];
}
async function offerFile(name, blob) {
  if (Store.downloads) {
    try { await Store.downloads.save({ filename: name, data: blob }); toast(`Saved ${name}`); }
    catch (e) { if (e && e.code !== 'declined') toast(e.code === 'too_large' ? 'That file is too large to save here.' : `Couldn't save ${name}.`); }
    return;
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
}
async function readyToDraw(t, values) {
  await CF.whenImagesReady(CF.cardImageRefs(t, values));
  // a first pass asks for every font the text needs, then we wait for them
  CF.renderCard(document.createElement('canvas').getContext('2d'), t, { pxPerMM: 2, values, design: false });
  await CF.fontsSettled();
  CF.clearFontCache();
}
async function cardPng(t, c, dpi) {
  await cardReady(c, t);
  const cv = cardToCanvas(c, t, dpi);
  return new Promise((r) => cv.toBlob(r, 'image/png'));
}
const fileName = (c, t) => (slug(cardLabel(c, t)) || 'card') + '.png';
$('#exportBtn').onclick = (e) => {
  const t = tpl(); if (!t) return;
  const c = card(), n = cardsOf(t).length;
  openItems(e.currentTarget, [
    { head: 'Images' },
    { label: 'This card as PNG', hint: '300 dpi', action: async () => { if (!c || S.mode !== 'cards') { toast('Choose a card in Cards first.'); return; } setSave('Rendering…'); offerFile(fileName(c, t), await cardPng(t, c, 300)); setSave(''); } },
    { label: `All ${n} cards as PNGs`, hint: '.zip', action: exportZip },
    { head: 'Printing' },
    { label: 'Print sheets…', hint: 'PDF', action: printDialog },
    { head: 'Everything' },
    { label: 'Back up templates and cards', hint: '.json', action: exportBackup },
    { label: 'Restore from a backup…', action: importBackup },
  ]);
};
async function exportZip() {
  const t = tpl(); const cs = cardsOf(t).sort((a, b) => (a.order ?? a.created) - (b.order ?? b.created));
  if (!cs.length) { toast('There are no cards to export yet.'); return; }
  try {
    await loadScript('https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js');
    const zip = new window.JSZip(); const used = new Set();
    for (let i = 0; i < cs.length; i++) {
      setSave(`Rendering ${i + 1} of ${cs.length}…`);
      let nm = fileName(cs[i], t); let k = 2; while (used.has(nm)) nm = nm.replace(/(_\d+)?\.png$/, `_${k++}.png`); used.add(nm);
      zip.file(nm, await cardPng(t, cs[i], 300));
    }
    setSave('Packing…');
    offerFile(slug(t.name) + '_cards.zip', await zip.generateAsync({ type: 'blob' }));
  } catch (e) { toast(e.message || 'Export failed.'); }
  setSave('');
}
function printDialog() {
  const t = tpl(); const cs = cardsOf(t);
  if (!cs.length) { toast('There are no cards to print yet.'); return; }
  const sh = openModal('Print sheets', `
    <div class="grid2 fld"><div><label class="f">Paper</label><div class="seg wide" id="pPaper"><button data-v="a4" class="on">A4</button><button data-v="letter">Letter</button></div></div>
      <div><label class="f">Cards</label><div class="seg wide" id="pWhich"><button data-v="all" class="on">All ${cs.length}</button><button data-v="one"${card() ? '' : ' disabled'}>This card</button></div></div></div>
    <div class="grid2 fld"><div><label class="f">Copies of each</label><input type="number" id="pCopies" value="1" min="1" max="60"></div><div><label class="f">Gap between cards (mm)</label><input type="number" id="pGap" value="0" min="0" step="0.5"></div></div>
    <label class="check fld"><input type="checkbox" id="pMarks" checked> Crop marks</label>
    <p class="hint" id="pInfo"></p>
    <p class="muted">Cards print at their true size. Print at 100% (actual size), not “fit to page”.</p>`, [
    { label: 'Cancel', action: closeModal },
    { label: 'Make PDF', primary: true, action: () => makePdf() },
  ]);
  const segs = (id) => $$(`#${id} button`, sh).forEach((b) => b.onclick = () => { if (b.disabled) return; $$(`#${id} button`, sh).forEach((x) => x.classList.toggle('on', x === b)); info(); });
  segs('pPaper'); segs('pWhich');
  const opts = () => ({ paper: $('#pPaper .on', sh).dataset.v, which: $('#pWhich .on', sh).dataset.v, copies: clamp(+$('#pCopies', sh).value || 1, 1, 60), gap: Math.max(0, +$('#pGap', sh).value || 0), marks: $('#pMarks', sh).checked });
  const info = () => {
    const o = opts(); const L = sheetLayout(t, o);
    const n = (o.which === 'one' ? 1 : cs.length) * o.copies;
    $('#pInfo', sh).textContent = L.per ? `${L.cols} × ${L.rows} = ${L.per} cards a page${L.land ? ' (landscape paper)' : ''} · ${Math.ceil(n / L.per)} pages` : 'These cards are too big for the paper.';
  };
  $('#pCopies', sh).oninput = info; $('#pGap', sh).oninput = info; info();
  const makePdf = async () => {
    const o = opts(); const L = sheetLayout(t, o);
    if (!L.per) return;
    closeModal();
    try {
      await loadScript('https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js');
      const list = (o.which === 'one' ? [card()] : cs.slice().sort((a, b) => (a.order ?? a.created) - (b.order ?? b.created))).flatMap((c) => Array(o.copies).fill(c));
      const doc = new window.jspdf.jsPDF({ unit: 'mm', format: o.paper, orientation: L.land ? 'landscape' : 'portrait' });
      const cache = new Map();
      for (let i = 0; i < list.length; i++) {
        const c = list[i], k = i % L.per;
        if (i && !k) doc.addPage(o.paper, L.land ? 'landscape' : 'portrait');
        if (!k && o.marks) cropMarks(doc, L, t);
        setSave(`Rendering ${i + 1} of ${list.length}…`);
        if (!cache.has(c.id)) {
          await cardReady(c, t);
          const cv = cardToCanvas(c, t, 300);
          const flat = document.createElement('canvas'); flat.width = cv.width; flat.height = cv.height;
          const fx = flat.getContext('2d'); fx.fillStyle = '#ffffff'; fx.fillRect(0, 0, flat.width, flat.height); fx.drawImage(cv, 0, 0);
          cache.set(c.id, flat.toDataURL('image/jpeg', 0.93));
        }
        const col = k % L.cols, row = Math.floor(k / L.cols);
        doc.addImage(cache.get(c.id), 'JPEG', L.x0 + col * (t.w + o.gap), L.y0 + row * (t.h + o.gap), t.w, t.h, c.id, 'FAST');
      }
      setSave('Packing…');
      offerFile(slug(t.name) + '_print.pdf', doc.output('blob'));
    } catch (e) { toast(e.message || 'Could not make the PDF.'); }
    setSave('');
  };
}
function sheetLayout(t, o) {
  const P = o.paper === 'letter' ? [215.9, 279.4] : [210, 297];
  const m = 7;
  const fit = (pw, ph) => {
    const cols = Math.floor((pw - 2 * m + o.gap) / (t.w + o.gap)), rows = Math.floor((ph - 2 * m + o.gap) / (t.h + o.gap));
    return { cols: Math.max(0, cols), rows: Math.max(0, rows), per: Math.max(0, cols) * Math.max(0, rows), pw, ph };
  };
  const a = fit(P[0], P[1]), b = fit(P[1], P[0]);
  const L = b.per > a.per ? Object.assign(b, { land: true }) : Object.assign(a, { land: false });
  L.x0 = (L.pw - (L.cols * t.w + (L.cols - 1) * o.gap)) / 2;
  L.y0 = (L.ph - (L.rows * t.h + (L.rows - 1) * o.gap)) / 2;
  L.gap = o.gap;
  return L;
}
function cropMarks(doc, L, t) {
  doc.setDrawColor(120); doc.setLineWidth(0.15);
  const xs = new Set(), ys = new Set();
  for (let c = 0; c < L.cols; c++) { xs.add(L.x0 + c * (t.w + L.gap)); xs.add(L.x0 + c * (t.w + L.gap) + t.w); }
  for (let r = 0; r < L.rows; r++) { ys.add(L.y0 + r * (t.h + L.gap)); ys.add(L.y0 + r * (t.h + L.gap) + t.h); }
  const top = L.y0, bot = L.y0 + L.rows * t.h + (L.rows - 1) * L.gap, left = L.x0, right = L.x0 + L.cols * t.w + (L.cols - 1) * L.gap;
  for (const x of xs) { doc.line(x, Math.max(1, top - 5), x, top - 1); doc.line(x, bot + 1, x, Math.min(L.ph - 1, bot + 5)); }
  for (const y of ys) { doc.line(Math.max(1, left - 5), y, left - 1, y); doc.line(right + 1, y, Math.min(L.pw - 1, right + 5), y); }
}
async function refToData(ref) {
  if (!ref || ref.data) return ref;
  try {
    const b = await CF.refBlob(ref);
    const data = await new Promise((r) => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(b); });
    return { id: ref.asset || ref.local || uid(), data };
  } catch { return ref; }
}
async function exportBackup() {
  setSave('Packing…');
  const out = { app: 'card-foundry', version: 1, saved: new Date().toISOString(), templates: clone(S.templates), cards: clone(S.cards), symbols: clone(S.symbols), settings: clone(S.settings) };
  // put every picture inside the file, so the backup stands on its own
  const fix = async (o, k) => { if (o && o[k] && (o[k].asset || o[k].local || o[k].url)) o[k] = await refToData(o[k]); };
  for (const t of out.templates) {
    for (const r of t.regions) await fix(r.image, 'ref');
    for (const L of t.layouts || []) for (const ov of Object.values(L.regions || {})) if (ov) await fix(ov.image, 'ref');   // pictures a layout swaps in
  }
  for (const c of out.cards) for (const k of Object.keys(c.values)) if (c.values[k] && typeof c.values[k] === 'object') await fix(c.values, k);
  for (const s of out.symbols) await fix(s, 'ref');
  for (const f of out.settings.fonts || []) await fix(f, 'ref');
  setSave('');
  offerFile('card_foundry_backup.json', new Blob([JSON.stringify(out)], { type: 'application/json' }));
}
async function importBackup() {
  const [f] = await pickFile('.json,application/json'); if (!f) return;
  let data;
  try { data = JSON.parse(await f.text()); if (data.app !== 'card-foundry') throw 0; } catch { toast('That file is not a Card Foundry backup.'); return; }
  setSave('Restoring…');
  const up = async (o, k) => {
    if (!o || !o[k] || !o[k].data || (!Store.assets && Store.mode !== 'idb')) return;
    try { const b = await (await fetch(o[k].data)).blob(); o[k] = await Store.keepBlob(b); } catch { /* keep inline */ }
  };
  for (const t of data.templates || []) {
    for (const r of t.regions) await up(r.image, 'ref');
    for (const L of t.layouts || []) for (const ov of Object.values(L.regions || {})) if (ov) await up(ov.image, 'ref');
  }
  for (const c of data.cards || []) for (const k of Object.keys(c.values || {})) if (c.values[k] && typeof c.values[k] === 'object') await up(c.values, k);
  for (const s of data.symbols || []) await up(s, 'ref');
  const merge = (list, incoming, coll) => { for (const x of incoming || []) { const i = list.findIndex((y) => y.id === x.id); if (i >= 0) list[i] = x; else list.push(x); Store.put(coll, x); } };
  merge(S.templates, data.templates, 'templates'); merge(S.cards, data.cards, 'cards'); merge(S.symbols, data.symbols, 'symbols');
  if (data.settings && data.settings.fonts) {
    for (const ff of data.settings.fonts) await up(ff, 'ref');
    S.settings.fonts = (S.settings.fonts || []).filter((x) => !data.settings.fonts.some((y) => y.family === x.family)).concat(data.settings.fonts);
    saveSettings(); loadCustomFonts();
  }
  symbolsChanged();
  if (!tpl() && S.templates[0]) S.tplId = S.templates[0].id;
  renderAll();
  toast(`Restored ${(data.templates || []).length} templates and ${(data.cards || []).length} cards`);
}

/* ======================================================= empty state */
function renderEmpty() {
  const E = $('#empty');
  const on = !S.templates.length;
  E.classList.toggle('on', on);
  if (!on) return;
  const opts = [['blank', 'Blank card', 'An empty poker-size card to draw on.', 63, 88], ['character', 'Character layout', 'Name, cost, art, type line, rules and two stats, ready to adjust.', 63, 88], ['landscape', 'Text and art strip', 'A sideways card with an art strip on the right.', 88, 63]];
  E.innerHTML = `<div class="welcome"><h1>Design a card template, then fill it in</h1>
    <p>Draw boxes on a card and give each one a job: text, an image or a plain shape. Boxes that change per card become the fields you fill in for every card you make. Pick a starting point.</p>
    <div class="starters">${opts.map(([k, n, d, w, h]) => `<button class="starter" data-k="${k}" data-w="${w}" data-h="${h}"><canvas></canvas><b>${n}</b><span>${d}</span></button>`).join('')}</div>
    <p class="muted" style="margin-top:22px">Have a backup file? <a href="#" id="emptyRestore" style="color:var(--acc)">Restore it</a>.</p></div>`;
  $$('.starter', E).forEach((b) => {
    const k = b.dataset.k, w = +b.dataset.w, h = +b.dataset.h;
    const t = makeTemplate('', w, h, k);
    const cv = $('canvas', b); const s = 110 / Math.max(w, h) * 1.6;
    cv.width = w * s * 2; cv.height = h * s * 2; cv.style.width = w * s + 'px'; cv.style.height = h * s + 'px';
    const draw = () => CF.renderCard(cv.getContext('2d'), t, { pxPerMM: s * 2, design: true });
    draw(); setTimeout(draw, 800); setTimeout(draw, 2000);
    b.onclick = () => {
      const nt = makeTemplate({ blank: 'My card', character: 'Character', landscape: 'Sideways card' }[k], w, h, k);
      S.templates.push(nt); saveTpl(nt);
      if (k === 'character' && !S.symbols.length) { SAMPLE_SYMBOLS.forEach((x) => { S.symbols.push(x); Store.put('symbols', x); }); symbolsChanged(); }
      openTemplate(nt.id);
    };
  });
  $('#emptyRestore', E).onclick = (e) => { e.preventDefault(); importBackup(); };
}

/* ======================================================= keyboard */
document.addEventListener('keydown', (e) => {
  const mod = e.ctrlKey || e.metaKey;
  if (e.key === 'Escape') {
    if (!$('#menu').hidden) { closeMenu(); return; }
    if ($('#modal').classList.contains('on')) { closeModal(); return; }
    if (S.mode === 'design') { if (S.tool !== 'select') setTool('select'); else if (S.sel) { S.sel = null; renderAll(); } }
    return;
  }
  if ($('#modal').classList.contains('on') || !tpl()) return;
  if (typing(e.target)) return;
  const k = e.key.toLowerCase();
  if (mod && k === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
  if (mod && k === 'y') { e.preventDefault(); redo(); return; }
  if (mod && k === '0') { e.preventDefault(); S.zoom = 'fit'; requestRender(); return; }
  if (S.mode === 'cards') {
    if (e.key === 'ArrowDown' || e.key === 'ArrowRight') { e.preventDefault(); stepCard(1); }
    if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') { e.preventDefault(); stepCard(-1); }
    return;
  }
  if (mod && k === 'd') { e.preventDefault(); duplicateRegion(); return; }
  if (mod) return;
  if (k === 'v') setTool('select');
  else if (k === 't') setTool('text');
  else if (k === 'i') setTool('image');
  else if (k === 'r') setTool('shape');
  else if ((e.key === 'Delete' || e.key === 'Backspace') && region()) { e.preventDefault(); deleteRegion(); }
  else if (e.key === ']') reorder(1);
  else if (e.key === '[') reorder(-1);
  else if (e.key.startsWith('Arrow') && region()) {
    e.preventDefault();
    const r = region(), st = e.shiftKey ? 5 : Math.min(0.5, +tpl().grid || 0.5);
    if (e.key === 'ArrowLeft') r.x = round(r.x - st, 3); if (e.key === 'ArrowRight') r.x = round(r.x + st, 3);
    if (e.key === 'ArrowUp') r.y = round(r.y - st, 3); if (e.key === 'ArrowDown') r.y = round(r.y + st, 3);
    updatePosFields(); requestRender(); commit(false);
  }
});
window.addEventListener('beforeunload', () => { commit(true); if (Store.pending.size) Store.flush(); });
document.addEventListener('visibilitychange', () => { if (document.hidden && Store.pending.size) Store.flush(); });

/* ======================================================= render all */
function renderAll() {
  renderEmpty();
  renderTop();
  if (!tpl()) { $('#left').innerHTML = ''; $('#right').innerHTML = ''; return; }
  renderLeft(); renderRight(); renderZoomBar();
  const wrap = $('#stageWrap');
  $$('.nav', wrap).forEach((n) => n.remove());
  if (S.mode === 'cards' && cardsOf(tpl()).length > 1) {
    wrap.insertAdjacentHTML('beforeend', '<button class="btn icon nav prev" aria-label="Previous card" title="Previous card (↑)">‹</button><button class="btn icon nav next" aria-label="Next card" title="Next card (↓)">›</button>');
    $('.nav.prev', wrap).onclick = () => stepCard(-1);
    $('.nav.next', wrap).onclick = () => stepCard(1);
  }
  requestRender();
}

/* ======================================================= start */
(async function start() {
  setSave('Loading…');
  const data = await Store.init();
  S.templates = data.templates || []; S.cards = data.cards || []; S.symbols = data.symbols || [];
  if (data.settings) Object.assign(S.settings, data.settings);
  symbolsChanged();
  loadCustomFonts();
  S.tplId = (S.templates.find((t) => t.id === S.settings.lastTpl) || S.templates[0] || {}).id || null;
  if (tpl()) { const cs = cardsOf(tpl()); S.cardId = cs[0] ? cs[0].id : null; }
  hReset();
  renderAll();
  setSave(Store.error ? '' : Store.mode === 'db' ? 'Saved' : 'Saved in this browser');
  if (Store.error) toast(Store.error);
  if (Store.mode !== 'db') loadSiteLibrary();
  window.__cf = { S, Store, renderAll, tpl, card, setMode, select, setTool, undo, redo, commit, newCard, region, H };
})();
}
